// @vitest-environment jsdom
/**
 * v38 · 多包导入逐包落库回归：
 *  1. 每解析完一个包就 dedupe + saveMod + dispatch，不再累积全部包的 Blob 后一次性落库；
 *  2. 解析完的包 outcome.mods 中间数组被立即清空释放；
 *  3. 跨包去重语义不变（同 uniqueId 保留最高版本）；
 *  4. 四套勾选命名空间相互隔离，selectedPackIds 不被其他勾选污染。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod, ModParseOutcome } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  openDB: vi.fn(async () => ({})),
  parseModsZip: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));
vi.mock('../src/services/zipService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/zipService')>();
  return { ...actual, parseModsZip: (...args: unknown[]) => mocks.parseModsZip(...(args as [])) };
});

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1024,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function outcomeWith(mods: LocalMod[]): ModParseOutcome {
  return { mods, skipped: [], duplicateNames: [], recognizedFolders: [], groups: [] };
}

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}

let captured: Captured = { actions: null, state: null };
let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(
      React.createElement(
        ToastProvider, null,
        React.createElement(AppStoreProvider, null, React.createElement(Probe)),
      ),
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => {
      mountedRoot!.unmount();
    });
  }
  mountedRoot = null;
  mountedContainer?.remove();
  mountedContainer = null;
  document.body.innerHTML = '';
});

describe('v38 · 多包导入逐包落库', () => {
  it('每包解析完就 saveMod + dispatch，不等全部包；中间数组被清空释放', async () => {
    await mountProvider([]);
    const events: string[] = [];
    mocks.saveMod.mockImplementation(async (mod: unknown) => {
      events.push(`save:${(mod as LocalMod).id}`);
    });

    const outcome1 = outcomeWith([makeMod('v1', { uniqueId: 'same.mod', version: '1.0' })]);
    const outcome2 = outcomeWith([
      makeMod('v2', { uniqueId: 'same.mod', version: '2.0' }),
      makeMod('other', { uniqueId: 'other.mod' }),
    ]);
    mocks.parseModsZip
      .mockImplementationOnce(async () => {
        events.push('parse:1');
        return outcome1;
      })
      .mockImplementationOnce(async () => {
        events.push('parse:2');
        return outcome2;
      });

    const files = [
      new File(['a'], 'a.zip', { type: 'application/zip' }),
      new File(['b'], 'b.zip', { type: 'application/zip' }),
    ];
    await act(async () => {
      await captured.actions!.uploadSingleZips(files);
    });

    // 第一包解析完立即落库（save:v1 在 parse:2 之前），证明不再累积到全部解析完。
    expect(events).toEqual(['parse:1', 'save:v1', 'parse:2', 'save:v2', 'save:other']);
    // 两个 outcome.mods 中间数组都被清空释放，真实 Blob 仅由 LocalMod.fileTree 持有。
    expect(outcome1.mods).toHaveLength(0);
    expect(outcome2.mods).toHaveLength(0);
    // 跨包去重保留最高版本。
    expect(captured.state!.localMods.map((mod) => mod.id).sort()).toEqual(['other', 'v2']);
    expect(mocks.deleteMod).toHaveBeenCalledWith('v1');
    expect(captured.state!.uploadProgress?.resultText).toBe('2 个模组');
  });

  it('四套勾选隔离：上传后 selectedPackIds 不被 mod:/selectedUpdateIds/checkedFolderKeys 污染', async () => {
    await mountProvider([]);
    await act(async () => {
      captured.actions!.setModSelect([123], true);
      captured.actions!.setUpdateSelect(['some-local-id'], true);
      captured.actions!.setFolderCheck(['folder:Pack'], true);
    });
    const before = {
      pack: [...captured.state!.selectedPackIds],
      update: [...captured.state!.selectedUpdateIds],
      folder: [...captured.state!.folderTreeUi.checkedFolderKeys],
    };

    mocks.parseModsZip.mockResolvedValueOnce(
      outcomeWith([makeMod('fresh', { uniqueId: 'fresh.mod' })]),
    );
    await act(async () => {
      await captured.actions!.uploadSingleZips([
        new File(['z'], 'z.zip', { type: 'application/zip' }),
      ]);
    });

    // selectedPackIds（含 splitSelection 统一管理的 mod: 键）整体不变，未被上传流程改写。
    expect(captured.state!.selectedPackIds).toEqual(before.pack);
    // 另外两套勾选完全不变。
    expect(captured.state!.selectedUpdateIds).toEqual(before.update);
    expect(captured.state!.folderTreeUi.checkedFolderKeys).toEqual(before.folder);
    // 持久化只写 selectedPackIds，值不变。
    const packMetaCalls = mocks.saveMeta.mock.calls.filter(([key]) => key === 'selectedPackIds');
    expect(packMetaCalls.length).toBeGreaterThan(0);
    expect(packMetaCalls[packMetaCalls.length - 1][1]).toEqual([]);
  });
});
