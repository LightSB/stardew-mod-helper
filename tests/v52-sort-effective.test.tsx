// @vitest-environment jsdom
/**
 * 【v52/T03】排序真正生效：
 * ① 四模式产生四种不同顺序；② dir 恒在 file 前；③ 旧夹具缺键回退名称；
 * ④ 底栏与 ⋯ 两入口 dispatch 正确模式并 toast SORT_LABELS；⑤ 搜索树传 sort 后顺序变化。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import type { AppState } from '../src/types/domain';
import type { LocalMod, SortMode, VirtualNode } from '../src/types/workspace';
import {
  compareVirtualNodesBySort,
  decorateVirtualNodesForSort,
  SORT_LABELS,
} from '../src/utils/librarySort';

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
    librarySort: 'name' as SortMode,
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
    setLibrarySort: vi.fn((sort: SortMode) => { state.librarySort = sort; bump(); }),
    selectByIds: vi.fn(), clearPackSelection: vi.fn(), clearDedupeLog: vi.fn(),
    clearParseIssues: vi.fn(), clearLocalLibrary: vi.fn(), exportLibrary: vi.fn(),
    copyOutdatedIds: vi.fn(async () => undefined), setFolderExpandMode: vi.fn(),
    toggleFolderExpand: vi.fn(), setFolderCheck: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    setSearchScrollY: vi.fn(), setLibraryScrollY: vi.fn(), fmNavigate: vi.fn(),
    fmToggleSelect: vi.fn(), fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), openFolder: vi.fn(),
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

function makeMod(id: string, rootFolder: string, nexusModIds: number[], status: 'latest' | 'outdated' = 'latest'): LocalMod {
  return {
    id, name: rootFolder, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds,
    fileTree: [{ nodeId: `f-${id}`, name: 'manifest.json', kind: 'file', children: [], data: new Blob(['{}']), size: 2 }],
    fileCount: 1, totalSize: 2, rootFolder, source: 'folder-zip', uniqueId: id,
    updateStatus: status, updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', sourcePath: `${rootFolder}/`,
  };
}

function decoratedNode(name: string, rank: number, folderPath: string, modId: number): VirtualNode {
  return {
    ref: { modId: 'm', nodeId: name }, name, kind: 'dir', isMountPoint: false, size: 0,
    sortStatusRank: rank, sortFolderPath: folderPath, sortModId: modId,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(component: React.ReactElement): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(component); });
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.localMods = [makeMod('m1', 'Alpha', [2400])];
  mocks.state.librarySort = 'name';
  mocks.state.librarySearch = { query: '' };
  mocks.state.selectedPackIds = [];
  mocks.state.fmNav = { path: [], returnPath: null, scrollY: 0 };
  mocks.state.dedupeLog = [];
});
afterEach(async () => {
  await cleanup();
  vi.clearAllMocks();
});

describe('v52 · 四模式比较器', () => {
  const nodes = [
    decoratedNode('A', 1, 'z/1', 3000),
    decoratedNode('B', 0, 'x/2', 2000),
    decoratedNode('C', 1, 'y/3', 1000),
  ];

  it('① status / folder / modId 与 name 四组顺序互不相同', () => {
    const order = (mode: SortMode): string[] =>
      [...nodes].sort((a, b) => compareVirtualNodesBySort(a, b, mode)).map((node) => node.name);
    expect(order('name')).toEqual(['A', 'B', 'C']);
    expect(order('status')).toEqual(['B', 'A', 'C']);
    expect(order('folder')).toEqual(['B', 'C', 'A']);
    expect(order('modId')).toEqual(['C', 'B', 'A']);
  });

  it('② dir 恒在 file 前（即使文件名字母更小）', () => {
    const file: VirtualNode = { ...decoratedNode('0', 0, 'a/0', 1), kind: 'file' };
    const ordered = [...nodes, file].sort((a, b) => compareVirtualNodesBySort(a, b, 'status'));
    expect(ordered[ordered.length - 1].name).toBe('0');
  });

  it('③ 旧夹具无键时一律回退名称排序', () => {
    const legacy = [
      { ref: { modId: 'm', nodeId: 'c' }, name: 'c', kind: 'dir' as const, isMountPoint: false, size: 0 },
      { ref: { modId: 'm', nodeId: 'a' }, name: 'a', kind: 'dir' as const, isMountPoint: false, size: 0 },
      { ref: { modId: 'm', nodeId: 'b' }, name: 'b', kind: 'dir' as const, isMountPoint: false, size: 0 },
    ];
    for (const mode of ['name', 'status', 'folder', 'modId'] as SortMode[]) {
      expect([...legacy].sort((a, b) => compareVirtualNodesBySort(a, b, mode)).map((n) => n.name))
        .toEqual(['a', 'b', 'c']);
    }
  });

  it('decorate 从 mods 派生 status / folder / modId 键', () => {
    const mount: VirtualNode = {
      ref: { modId: 'm1', nodeId: null }, name: 'Alpha', kind: 'dir', isMountPoint: true, size: 0,
      mod: makeMod('m1', 'Alpha', [2400], 'outdated'),
    };
    const [decorated] = decorateVirtualNodesForSort(
      [mount], [makeMod('m1', 'Alpha', [2400], 'outdated')], null, false,
    );
    expect(decorated.sortStatusRank).toBe(0);
    expect(decorated.sortModId).toBe(2400);
    expect(decorated.sortFolderPath).toBe('Alpha');
  });
});

describe('v52 · FM 两入口共享 handleToggleSort', () => {
  it('④ 底栏与 ⋯ 菜单 dispatch 下一模式并 toast SORT_LABELS 文案', async () => {
    await render(React.createElement(FileManagerPage, { onGoPack: vi.fn() }));
    await click(byLabel('排序'));
    expect(mocks.actions.setLibrarySort).toHaveBeenLastCalledWith('status');
    expect(mocks.pushToast).toHaveBeenLastCalledWith(`已切换排序：${SORT_LABELS.status}`, 'info');

    await click(byLabel('更多操作'));
    const row = Array.from(document.querySelectorAll('[role="menuitem"]'))
      .find((item) => item.querySelector('.whitespace-nowrap')?.textContent === '排序切换')!;
    await click(row);
    expect(mocks.actions.setLibrarySort).toHaveBeenLastCalledWith('folder');
    expect(mocks.pushToast).toHaveBeenLastCalledWith(`已切换排序：${SORT_LABELS.folder}`, 'info');
  });
});

describe('v52 · 搜索树 sort', () => {
  it('⑤ 传 sort=modId 后命中模组顺序与 name 不同', async () => {
    mocks.state.localMods = [
      makeMod('m1', 'Alpha', [9999]),
      makeMod('m2', 'Beta', [1915]),
    ];
    const labels = (): string[] => Array.from(
      document.querySelectorAll('[data-testid="mod-folder-label"]'),
    ).map((item) => item.textContent ?? '');
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn(), sort: 'name' }));
    expect(labels()).toEqual(['Alpha', 'Beta']);
    await cleanup();
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn(), sort: 'modId' }));
    expect(labels()).toEqual(['Beta', 'Alpha']);
  });
});
