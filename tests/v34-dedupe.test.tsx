// @vitest-environment jsdom
/**
 * v34/R4 回归：重复导入相同模组文件夹只保留最新版本。
 * 纯函数覆盖 key/版本比较边界；真实 Provider 覆盖两条上传路径的 deleteMod / resultText / toast。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod, ModParseOutcome } from '../src/types/workspace';
import {
  analyzeModDedupe,
  compareModVersions,
  dedupeModsByNewestVersion,
  getModDedupeKey,
} from '../src/utils/modDedupe';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  openDB: vi.fn(async () => ({})),
  parseModsZip: vi.fn(async () => ({
    mods: [] as LocalMod[], skipped: [], duplicateNames: [], recognizedFolders: [], groups: [],
  })),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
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
    id, name: id, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1024,
    rootFolder: id, source: 'folder-zip', uniqueId: '', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function outcomeWith(mods: LocalMod[]): ModParseOutcome {
  return { mods, skipped: [], duplicateNames: [], recognizedFolders: [], groups: [] };
}

describe('v34/R4 · 版本比较与 key 口径', () => {
  it('数字段逐段比较：2.0 > 1.19.0，1.10 > 1.9，1.3-28434 > 1.3', () => {
    expect(compareModVersions('2.0', '1.19.0')).toBe(1);
    expect(compareModVersions('1.10', '1.9')).toBe(1);
    expect(compareModVersions('1.3-28434', '1.3')).toBe(1);
    expect(compareModVersions('1.19.0', '2.0')).toBe(-1);
    expect(compareModVersions('1.2', '1.2b')).toBe(1);
    expect(compareModVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareModVersions('', '0.0.1')).toBe(-1);
    expect(compareModVersions('1.0', '')).toBe(1);
    expect(compareModVersions(undefined, undefined)).toBe(0);
  });

  it('key 优先 uniqueId，否则用规范化 rootFolder', () => {
    expect(getModDedupeKey(makeMod('a', { uniqueId: ' ABC.Mod ', rootFolder: 'X' })))
      .toBe('uid:abc.mod');
    expect(getModDedupeKey(makeMod('b', { uniqueId: '', rootFolder: 'Mods/C,P' })))
      .toBe('folder:c,p');
    expect(getModDedupeKey(makeMod('c', { uniqueId: '', rootFolder: '', name: '' })))
      .toBe('folder:id:c');
  });
});

describe('v34/R4 · dedupeModsByNewestVersion 合并语义', () => {
  it('同 uniqueId 只保留最高版本；同版本保留后导入的新数据', () => {
    const existing = [
      makeMod('old', { uniqueId: 'same.mod', version: '1.0.0' }),
      makeMod('keep', { uniqueId: 'other.mod', version: '3.0' }),
    ];
    const incoming = [
      makeMod('new', { uniqueId: 'same.mod', version: '2.0' }),
      makeMod('new2', { uniqueId: 'same.mod', version: '1.5' }),
    ];
    const result = analyzeModDedupe(existing, incoming);
    expect(result.mods.map((mod) => mod.id)).toEqual(['new', 'keep']);
    expect(result.replaced.map((mod) => mod.id)).toEqual(['old']);
    expect(result.changed.map((mod) => mod.id)).toEqual(['new']);
    expect(result.changedCount).toBe(1);
    expect(result.upgradedCount).toBe(1);

    const tie = analyzeModDedupe(
      [makeMod('old', { uniqueId: 'same.mod', version: '2.0' })],
      [makeMod('fresh', { uniqueId: 'same.mod', version: '2.0' })],
    );
    expect(tie.mods.map((mod) => mod.id)).toEqual(['fresh']);
    expect(tie.upgradedCount).toBe(0);
  });

  it('无 uniqueId 时按 rootFolder 去重；无关模组原样追加', () => {
    const existing = [makeMod('old', { rootFolder: 'Crop' })];
    const incoming = [
      makeMod('new', { rootFolder: 'Crop', version: '1.1' }),
      makeMod('other', { rootFolder: 'Other' }),
    ];
    const result = analyzeModDedupe(existing, incoming);
    expect(result.mods.map((mod) => mod.id)).toEqual(['new', 'other']);
    expect(result.replaced.map((mod) => mod.id)).toEqual(['old']);
    expect(result.changedCount).toBe(2);
  });

  it('无重复时结果 = existing + incoming，纯函数不修改入参', () => {
    const existing = [makeMod('a')];
    const incoming = [makeMod('b'), makeMod('c')];
    expect(dedupeModsByNewestVersion(existing, incoming).map((mod) => mod.id))
      .toEqual(['a', 'b', 'c']);
    expect(existing.map((mod) => mod.id)).toEqual(['a']);
    expect(incoming.map((mod) => mod.id)).toEqual(['b', 'c']);
  });
});

/* ------------------------- 真实 Provider 集成 ------------------------- */

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
  toasts: string[];
}

let captured: Captured = { actions: null, state: null, toasts: [] };
let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}
function ToastProbe(): null {
  const { toasts } = useToast();
  captured.toasts = toasts.map((item) => item.message);
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null, toasts: [] };
  mocks.loadAllMods.mockResolvedValue(mods);
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(
      React.createElement(
        ToastProvider, null,
        React.createElement(
          AppStoreProvider, null,
          React.createElement(Probe),
          React.createElement(ToastProbe),
        ),
      ),
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.parseModsZip.mockResolvedValue(outcomeWith([]));
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => { mountedRoot!.unmount(); });
  }
  mountedRoot = null;
  mountedContainer?.remove();
  mountedContainer = null;
  document.body.innerHTML = '';
});

async function upload(method: 'uploadFolderZip' | 'uploadSingleZips', incoming: LocalMod[]): Promise<void> {
  mocks.parseModsZip.mockResolvedValue(outcomeWith(incoming));
  const file = new File(['zip'], 'mods.zip', { type: 'application/zip' });
  await act(async () => {
    if (method === 'uploadFolderZip') {
      await captured.actions!.uploadFolderZip(file);
    } else {
      await captured.actions!.uploadSingleZips([file]);
    }
  });
}

describe('【v44 更新】v34/R4 · 两条导入路径改为纯追加 + 重复日志', () => {
  for (const method of ['uploadFolderZip', 'uploadSingleZips'] as const) {
    it(`${method}：同 UniqueID 两版本并存，deleteMod 不再调用，重复日志给出两侧路径`, async () => {
      await mountProvider([makeMod('old', { uniqueId: 'same.mod', version: '1.0.0', rootFolder: 'Same' })]);
      const incoming = [makeMod('fresh', { uniqueId: 'same.mod', version: '2.0', rootFolder: 'Same' })];
      await upload(method, incoming);

      expect(captured.state!.localMods.map((mod) => mod.id)).toEqual(['old', 'fresh']);
      expect(mocks.deleteMod).not.toHaveBeenCalled();
      // 【v58/Q5】导入改为 saveMods 单事务（数组参数）。
      expect(mocks.saveMods).toHaveBeenCalledWith([expect.objectContaining({ id: 'fresh' })]);
      expect(captured.state!.uploadProgress?.resultText).toBe('1 个模组与文件夹');
      expect(captured.toasts.some((text) => text.includes('新增 1 个模组'))).toBe(true);
      expect(captured.toasts.some((text) => text.includes('检测到 1 处重复（详见重复报告）'))).toBe(true);
      expect(captured.state!.dedupeLog).toHaveLength(1);
      expect(captured.state!.dedupeLog[0].existing.path).toContain('本地库!');
      expect(captured.state!.dedupeLog[0].incoming.path).toContain('mods.zip!');
    });
  }

  it('与库内无重复时保持追加语义，resultText 为实际新增数', async () => {
    await mountProvider([makeMod('a')]);
    await upload('uploadFolderZip', [makeMod('b'), makeMod('c')]);
    expect(captured.state!.localMods.map((mod) => mod.id)).toEqual(['a', 'b', 'c']);
    expect(captured.state!.uploadProgress?.resultText).toBe('2 个模组与文件夹');
    expect(captured.state!.dedupeLog).toEqual([]);
    expect(mocks.deleteMod).not.toHaveBeenCalled();
  });
});
