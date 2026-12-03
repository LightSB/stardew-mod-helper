// @vitest-environment jsdom
/**
 * 【v61 紧急修复 · P0】hydrate 失败降级测试：
 * 读取失败绝不清空/覆盖已存数据、meta 失败不连累 mods、可重试、不误报空库。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async () => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (m: unknown) => mocks.saveMod(m),
  saveMods: (m: unknown) => mocks.saveMods(m),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (k: string, v: unknown) => mocks.saveMeta(k, v),
  loadMeta: (k: string) => mocks.loadMeta(k),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (include?: boolean) => mocks.clearAll(include),
  openDB: () => mocks.openDB(),
}));
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }) };
});

function makeMod(id: string): LocalMod {
  return {
    id, name: id, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

interface Captured { actions: AppActions | null; state: AppState | null }
let captured: Captured = { actions: null, state: null };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}

async function mountProvider(): Promise<void> {
  captured = { actions: null, state: null };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(
      ToastProvider, null,
      React.createElement(AppStoreProvider, null, React.createElement(Probe)),
    ));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.loadMeta.mockResolvedValue(undefined);
});
afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  container?.remove();
  container = null;
});

describe('v61 修复 E · hydrate 失败降级（数据零丢失最高优先级）', () => {
  it('loadAllMods 失败：不 dispatch 空库、不清数据，仅标记失败态且可重试', async () => {
    mocks.loadAllMods.mockRejectedValue(new Error('idb down'));
    await mountProvider();
    expect(captured.state?.libraryLoadFailed).toBe(true);
    expect(captured.state?.libraryHydrated).toBe(true);
    expect(captured.state?.localMods).toEqual([]);
    const toastText = mocks.pushToast.mock.calls.map((c) => String(c[0])).join(' | ');
    expect(toastText).toContain('未被删除');
    expect(toastText).not.toContain('本次会话仍可继续上传');

    // 重试：恢复读取后再次 hydrate，失败标记清除且模组正常载入。
    const recovered = [makeMod('m1')];
    mocks.loadAllMods.mockResolvedValue(recovered);
    await act(async () => { await captured.actions!.hydrateLibrary(); });
    expect(captured.state?.libraryLoadFailed).toBe(false);
    expect(captured.state?.localMods).toEqual(recovered);
  });

  it('loadMeta 失败不连累 mods：模组照常展示，勾选退化为 []', async () => {
    const mods = [makeMod('a'), makeMod('b')];
    mocks.loadAllMods.mockResolvedValue(mods);
    mocks.loadMeta.mockRejectedValue(new Error('meta corrupt'));
    await mountProvider();
    expect(captured.state?.libraryLoadFailed).toBe(false);
    expect(captured.state?.localMods).toEqual(mods);
    expect(captured.state?.selectedPackIds).toEqual([]);
  });

  it('mods 与 meta 均正常：勾选按持久化恢复', async () => {
    mocks.loadAllMods.mockResolvedValue([makeMod('a')]);
    mocks.loadMeta.mockResolvedValue(['a', 'mod:123']);
    await mountProvider();
    expect(captured.state?.selectedPackIds).toEqual(['a']);
    expect(captured.state?.libraryLoadFailed).toBe(false);
  });

  it('收敛后的单一真实树原样水合：hydrate 不再二次包父链、不改 fileTree', async () => {
    const realTree = [{
      nodeId: 'd-real', name: '前置', kind: 'dir' as const,
      children: [{ nodeId: 'f', name: 'x.txt', kind: 'file' as const, children: [], size: 1 }],
      size: 0,
    }];
    const mod = { ...makeMod('converged'), sourcePath: '前置/', sourcePathMaterialized: true, fileTree: realTree };
    mocks.loadAllMods.mockResolvedValue([mod]);
    await mountProvider();
    expect(captured.state?.libraryLoadFailed).toBe(false);
    expect(captured.state?.localMods[0].fileTree).toBe(realTree);
    expect(captured.state?.localMods[0].fileTree[0].name).toBe('前置');
    expect(captured.state?.localMods[0].fileTree[0].children[0].children).toHaveLength(0);
  });
});
