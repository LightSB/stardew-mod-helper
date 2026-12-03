// @vitest-environment jsdom
/**
 * 【v52/T02】UI 减项与顶部清空联动：
 * ① ID 卡片 / 菜单行 / 底部搜索格全消失；② 粘贴 ID 只命中显示不勾选；
 * ③ 顶部「清空」只清 selectedPackIds；④ 勾选为 0 时不弹 toast（Q8）。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => { version += 1; listeners.forEach((listener) => listener()); };
  const pushToast = vi.fn();
  const state = {
    apiKey: '', keyStatus: 'valid' as const, tier: 'standard' as const,
    userName: null as string | null, keyMessage: '', idsInput: '', mods: [],
    loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {}, history: [],
    theme: 'light' as const, fontMode: 'system' as const, tab: 'workspace' as const,
    localMods: [] as LocalMod[], selectedPackIds: [] as string[], selectedUpdateIds: [] as string[],
    librarySort: 'name' as const,
    folderTreeUi: {
      checkedFolderKeys: [] as string[], expandMode: 'default' as const, expandedOverrides: {} as Record<string, boolean>,
    },
    librarySearch: { query: '' }, explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[], uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
    dedupeLog: [] as unknown[],
    fmNav: {
      path: [] as Array<{ modId: string; nodeId: string | null }>,
      returnPath: null as Array<{ modId: string; nodeId: string | null }> | null,
      scrollY: 0,
    },
    fmSelectedNodeKeys: [] as string[], fmClipboard: null as unknown,
  };
  const actions = {
    setLibraryQuery: vi.fn((query: string) => { state.librarySearch = { query }; bump(); }),
    selectByIds: vi.fn(),
    clearPackSelection: vi.fn(() => { state.selectedPackIds = []; bump(); pushToast('已清空 1 个勾选'); }),
    setLibrarySort: vi.fn(), clearDedupeLog: vi.fn(), clearParseIssues: vi.fn(),
    clearLocalLibrary: vi.fn(), exportLibrary: vi.fn(), copyOutdatedIds: vi.fn(async () => undefined),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(), setFolderCheck: vi.fn(),
    checkUpdates: vi.fn(async () => undefined), setSearchScrollY: vi.fn(), setLibraryScrollY: vi.fn(),
    fmNavigate: vi.fn(), fmToggleSelect: vi.fn(), fmCopy: vi.fn(), fmCut: vi.fn(),
    fmClearClipboard: vi.fn(), fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
  };
  return {
    state, actions, pushToast, bump,
    subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getVersion: (): number => version,
  };
});

vi.mock('../src/hooks/useAppState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useAppState')>();
  const ReactModule = await import('react');
  return {
    ...actual,
    useApp: () => {
      ReactModule.useSyncExternalStore(mocks.subscribe, mocks.getVersion, mocks.getVersion);
      return { state: mocks.state as unknown as AppState, actions: mocks.actions };
    },
  };
});
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});

function makeMod(id: string, rootFolder: string, nexusModIds: number[]): LocalMod {
  return {
    id, name: rootFolder, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds,
    fileTree: [{ nodeId: `f-${id}`, name: 'manifest.json', kind: 'file', children: [], data: new Blob(['{}']), size: 2 }],
    fileCount: 1, totalSize: 2, rootFolder, source: 'folder-zip', uniqueId: id,
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', sourcePath: `${rootFolder}/`,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function resetState(): void {
  mocks.state.localMods = [makeMod('m1', 'Alpha', [2400])];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
  };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = { path: [], returnPath: null, scrollY: 0 };
  mocks.state.dedupeLog = [];
  vi.clearAllMocks();
}

async function render(): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(React.createElement(FileManagerPage, { onGoPack: vi.fn() })); });
}

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

beforeEach(resetState);
afterEach(async () => {
  await cleanup();
  vi.clearAllMocks();
});

describe('v52 · UI 减项', () => {
  it('① ID 卡片 / 菜单行 / 底部搜索格全部不存在', async () => {
    await render();
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).toBeNull();
    const bar = document.querySelector('.fm-task-bar')!;
    // 【v56/BugFix】常态栏去除「粘贴/删除」：7 → 5 格。
    expect(bar.querySelectorAll('button')).toHaveLength(5);
    expect(bar.textContent).not.toContain('搜索');
    await click(byLabel('更多操作'));
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain('按 ID 勾选');
  });

  it('② 粘贴 ID 只命中显示，不调 selectByIds、不写 selectedPackIds', async () => {
    mocks.state.librarySearch = { query: '2400,8888' };
    await render();
    expect(document.body.textContent).toContain('Alpha');
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(mocks.state.selectedPackIds).toEqual([]);
  });
});

describe('v62根治/T05 · sourcePath 纯元数据不产生可见命中', () => {
  it('输入只存在于 sourcePath 的分类名：卡片不出现，清空仍安全', async () => {
    mocks.state.localMods = [{ ...makeMod('m1', 'Alpha', [2400]), sourcePath: '隐藏分类/Alpha/' }];
    mocks.state.librarySearch = { query: '隐藏分类' };
    await render();
    expect(document.body.textContent).not.toContain('Alpha');
    await click(byLabel('清空搜索'));
    expect(mocks.state.librarySearch.query).toBe('');
    expect(document.body.textContent).toContain('Alpha');
  });
});

describe('v52 · 顶部清空联动', () => {
  it('③ 清空文本与打包勾选同清，其余四套逐项不变', async () => {
    mocks.state.librarySearch = { query: '2400' };
    mocks.state.selectedPackIds = ['m1'];
    mocks.state.selectedUpdateIds = ['u1'];
    mocks.state.folderTreeUi = {
      checkedFolderKeys: ['folder:Alpha'], expandMode: 'default', expandedOverrides: {},
    };
    mocks.state.fmSelectedNodeKeys = ['m1::f-m1'];
    await render();
    const before = {
      update: [...mocks.state.selectedUpdateIds],
      folder: [...mocks.state.folderTreeUi.checkedFolderKeys],
      fm: [...mocks.state.fmSelectedNodeKeys],
    };
    await click(byLabel('清空搜索'));
    expect(mocks.state.librarySearch.query).toBe('');
    expect(mocks.state.selectedPackIds).toEqual([]);
    expect(mocks.actions.clearPackSelection).toHaveBeenCalledTimes(1);
    expect(mocks.state.selectedUpdateIds).toEqual(before.update);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual(before.folder);
    expect(mocks.state.fmSelectedNodeKeys).toEqual(before.fm);
  });

  it('④ 勾选数为 0 时清空不调 clearPackSelection、不弹 toast', async () => {
    mocks.state.librarySearch = { query: '2400' };
    await render();
    await click(byLabel('清空搜索'));
    expect(mocks.state.librarySearch.query).toBe('');
    expect(mocks.actions.clearPackSelection).not.toHaveBeenCalled();
    expect(mocks.pushToast).not.toHaveBeenCalled();
  });
});
