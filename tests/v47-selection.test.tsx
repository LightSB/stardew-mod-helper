// @vitest-environment jsdom
/**
 * v47 · 选中逻辑重写：多选状态机进入/退出/全选/反选/清空/五套隔离，
 * 以及 FileManagerPage 任务栏 8 项与虚拟根 modId::@root 勾选。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import useFMSelection, { type FMSelectionApi } from '../src/hooks/useFMSelection';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => { version += 1; listeners.forEach((listener) => listener()); };
  const state = {
    apiKey: '', keyStatus: 'valid' as const, tier: 'standard' as const,
    userName: null as string | null, keyMessage: '', idsInput: '', mods: [],
    loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {}, history: [],
    theme: 'light' as const, fontMode: 'system' as const, tab: 'workspace' as const,
    localMods: [] as LocalMod[], selectedPackIds: [] as string[], selectedUpdateIds: [] as string[],
    librarySort: 'name' as const,
    folderTreeUi: { checkedFolderKeys: [] as string[], expandMode: 'default' as const, expandedOverrides: {} },
    librarySearch: { query: '' }, explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[], uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [], dedupeLog: [],
    fmNav: { path: [] as Array<{ modId: string; nodeId: string | null }>, returnPath: null as unknown, scrollY: 0 },
    fmSelectedNodeKeys: [] as string[], fmClipboard: null as unknown,
  };
  const actions = {
    setTab: vi.fn(), setFontMode: vi.fn(), setTheme: vi.fn(), setKey: vi.fn(), clearKey: vi.fn(),
    validate: vi.fn(async () => undefined), clearHistory: vi.fn(), clearLocalLibrary: vi.fn(),
    setIdsInput: vi.fn(), resolveMods: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn((query: string) => { state.librarySearch = { query }; bump(); }),
    selectByIds: vi.fn(), fmNavigate: vi.fn(), setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    openFolder: vi.fn(), closeFolder: vi.fn(), navigateInto: vi.fn(), navigateUp: vi.fn(),
    uploadFolderZip: vi.fn(async () => undefined), uploadSingleZips: vi.fn(async () => undefined),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), clearPackSelection: vi.fn(),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined), toggleUpdateSelect: vi.fn(),
    setUpdateSelect: vi.fn(), setLibrarySort: vi.fn(), setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
    clearDedupeLog: vi.fn(),
    fmToggleSelect: vi.fn((key: string, selected: boolean) => {
      const next = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, key]))
        : state.fmSelectedNodeKeys.filter((item) => item !== key);
      state.fmSelectedNodeKeys = next;
      bump();
    }),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      const next = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, ...keys]))
        : state.fmSelectedNodeKeys.filter((item) => !keys.includes(item));
      state.fmSelectedNodeKeys = next;
      bump();
    }),
    clearFMSelection: vi.fn(() => { state.fmSelectedNodeKeys = []; bump(); }),
    fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
  };
  return {
    state, actions, bump,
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

const pushToast = vi.fn();
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast, toasts: [], dismissToast: vi.fn() }) };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(node: React.ReactElement): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(node); });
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

function allByLabel(label: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(`[aria-label="${label}"]`)) as HTMLElement[];
}

function fileNode(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['x']), size: 1, mime: 'text/plain' };
}

function makeMod(): LocalMod {
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915],
    fileTree: [{ nodeId: 'd1', name: 'Docs', kind: 'dir', children: [], size: 0 }, fileNode('f1', 'notes.txt')],
    fileCount: 2, totalSize: 1024, rootFolder: 'AlphaMod', groupPath: 'Mods', source: 'folder-zip',
    uniqueId: 'alpha', updateStatus: 'latest', updateInfo: null, checkError: '', note: '',
    degraded: false, lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  pushToast.mockClear();
  mocks.state.localMods = [makeMod()];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.lastParseIssues = [];
  mocks.state.dedupeLog = [];
});

afterEach(async () => { await cleanup(); });

describe('v47 · 多选状态机（hook）', () => {
  it('idle → enter → selecting → exit → idle；exit 调 clearFMSelection', async () => {
    let api: FMSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useFMSelection();
      return <div data-phase={api.phase} data-count={api.selectedCount} />;
    }
    await render(<Probe />);
    expect(api!.phase).toBe('idle');
    await act(async () => { api!.enter(); });
    expect(api!.phase).toBe('selecting');
    await act(async () => { api!.toggle('m1::f1', true); });
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledWith('m1::f1', true);
    expect(api!.selectedCount).toBe(1);
    await act(async () => { api!.exit(); });
    expect(api!.phase).toBe('idle');
    expect(mocks.actions.clearFMSelection).toHaveBeenCalledTimes(1);
  });

  it('selectAll 批量写第五套；invert 逐项切换；clear 回 idle', async () => {
    let api: FMSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useFMSelection();
      return <div />;
    }
    await render(<Probe />);
    await act(async () => { api!.enter(); });
    await act(async () => { api!.selectAll(['m1::d1', 'm1::f1']); });
    expect(mocks.actions.setFMSelection).toHaveBeenCalledWith(['m1::d1', 'm1::f1'], true);
    await act(async () => { api!.invert(['m1::d1', 'm1::f1']); });
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledTimes(2);
    await act(async () => { api!.clear(); });
    expect(mocks.actions.clearFMSelection).toHaveBeenCalledTimes(1);
    expect(api!.phase).toBe('idle');
  });

  it('五套勾选零交叉：多选全程不触碰其余四套', async () => {
    mocks.state.selectedPackIds = ['pack-1'];
    mocks.state.selectedUpdateIds = ['m1'];
    mocks.state.folderTreeUi = {
      checkedFolderKeys: ['folder-1'], expandMode: 'default', expandedOverrides: {},
    };
    let api: FMSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useFMSelection();
      return <div />;
    }
    await render(<Probe />);
    await act(async () => { api!.enter(); api!.selectAll(['m1::d1']); });
    await act(async () => { api!.exit(); });
    expect(mocks.state.selectedPackIds).toEqual(['pack-1']);
    expect(mocks.state.selectedUpdateIds).toEqual(['m1']);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual(['folder-1']);
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
    expect(mocks.actions.setUpdateSelect).not.toHaveBeenCalled();
    expect(mocks.actions.setFolderCheck).not.toHaveBeenCalled();
  });
});

describe('v47 · 多选态任务栏与虚拟根勾选', () => {
  it('多选态恢复删除/移动两格（6 项），复制/剪切/粘贴仍不渲染；完成退出清第五套', async () => {
    await render(<FileManagerPage onGoPack={vi.fn()} />);
    expect(document.querySelector('[aria-label="勾选 Docs"]')).toBeNull();
    await click(allByLabel('选择')[allByLabel('选择').length - 1]);
    // 【v58/T03/Q2 · v66】全选/清空仍为单 toggle，删除/移动/重命名仅多选态恢复；复制/剪切/粘贴不恢复。
    for (const label of ['全选', '反选', '压缩', '删除', '移动', '重命名', '完成']) {
      expect(byLabel(label), `多选按钮 ${label}`).toBeTruthy();
    }
    const bar = document.querySelector('.fm-task-bar')!;
    for (const label of ['复制', '剪切', '粘贴到此处']) {
      expect(bar.querySelector(`[aria-label="${label}"]`), `底栏不应有 ${label}`).toBeNull();
    }
    expect(bar.querySelectorAll('button')).toHaveLength(7);
    expect(document.querySelector('[aria-label="清空勾选"]')).toBeNull();
    expect(byLabel('勾选 Docs')).toBeTruthy();
    await click(byLabel('全选'));
    expect(mocks.actions.setFMSelection).toHaveBeenCalledWith(['m1::d1', 'm1::f1'], true);
    await click(byLabel('完成'));
    expect(mocks.actions.clearFMSelection).toHaveBeenCalled();
    expect(document.querySelector('[aria-label="勾选 Docs"]')).toBeNull();
  });

  it('虚拟根允许勾选，key = modId::@root', async () => {
    mocks.state.fmNav = { path: [], returnPath: null, scrollY: 0 };
    await render(<FileManagerPage onGoPack={vi.fn()} />);
    await click(allByLabel('选择')[allByLabel('选择').length - 1]);
    expect(byLabel('勾选 AlphaMod')).toBeTruthy();
    mocks.actions.fmToggleSelect.mockClear();
    await click(byLabel('勾选 AlphaMod'));
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledWith('m1::@root', true);
  });

  it('反选与清空勾选均只写第五套', async () => {
    await render(<FileManagerPage onGoPack={vi.fn()} />);
    await click(byLabel('选择'));
    await click(byLabel('反选'));
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledTimes(2);
    await click(byLabel('清空勾选'));
    expect(mocks.actions.clearFMSelection).toHaveBeenCalled();
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
    expect(mocks.actions.setFolderCheck).not.toHaveBeenCalled();
  });
});
