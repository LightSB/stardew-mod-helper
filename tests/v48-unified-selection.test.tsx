// @vitest-environment jsdom
/**
 * v48/T01+T04 · 统一勾选契约：五命名空间编解码往返、门面只经既有 action 写入、
 * clear('all') 一次清四字段、跨作用域拒绝、useFMSelection 适配器行为逐字不变。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import useFMSelection, { type FMSelectionApi } from '../src/hooks/useFMSelection';
import useUnifiedSelection, { type UnifiedSelectionApi } from '../src/hooks/useUnifiedSelection';
import { persistableSelection } from '../src/hooks/workspaceReducer';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  decodeSelectionKey,
  encodeSelectionKey,
  fromLegacyKey,
  isModKey,
  modKey,
  splitSelection,
  toLegacyKey,
  type UnifiedScope,
} from '../src/utils/selectionKeys';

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
    togglePackSelect: vi.fn((id: string) => {
      state.selectedPackIds = state.selectedPackIds.includes(id)
        ? state.selectedPackIds.filter((item) => item !== id)
        : [...state.selectedPackIds, id];
      bump();
    }),
    setPackSelect: vi.fn((ids: string[], selected: boolean) => {
      state.selectedPackIds = selected
        ? Array.from(new Set([...state.selectedPackIds, ...ids]))
        : state.selectedPackIds.filter((id) => !ids.includes(id));
      bump();
    }),
    clearPackSelection: vi.fn(() => { state.selectedPackIds = []; bump(); }),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined),
    toggleUpdateSelect: vi.fn((id: string) => {
      state.selectedUpdateIds = state.selectedUpdateIds.includes(id)
        ? state.selectedUpdateIds.filter((item) => item !== id)
        : [...state.selectedUpdateIds, id];
      bump();
    }),
    setUpdateSelect: vi.fn((ids: string[], selected: boolean) => {
      state.selectedUpdateIds = selected
        ? Array.from(new Set(ids))
        : state.selectedUpdateIds.filter((id) => !ids.includes(id));
      bump();
    }),
    setLibrarySort: vi.fn(),
    setFolderCheck: vi.fn((keys: string[], selected: boolean) => {
      state.folderTreeUi = {
        ...state.folderTreeUi,
        checkedFolderKeys: selected
          ? Array.from(new Set([...state.folderTreeUi.checkedFolderKeys, ...keys]))
          : state.folderTreeUi.checkedFolderKeys.filter((key) => !keys.includes(key)),
      };
      bump();
    }),
    clearFolderCheck: vi.fn(() => {
      state.folderTreeUi = { ...state.folderTreeUi, checkedFolderKeys: [] };
      bump();
    }),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
    clearDedupeLog: vi.fn(),
    fmToggleSelect: vi.fn((key: string, selected: boolean) => {
      state.fmSelectedNodeKeys = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, key]))
        : state.fmSelectedNodeKeys.filter((item) => item !== key);
      bump();
    }),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      state.fmSelectedNodeKeys = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, ...keys]))
        : state.fmSelectedNodeKeys.filter((item) => !keys.includes(item));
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

function makeMod(): LocalMod {
  const d1: FSTreeNode = {
    nodeId: 'd1', name: 'Docs', kind: 'dir',
    children: [{ nodeId: 'f1', name: 'notes.txt', kind: 'file', children: [], data: new Blob(['x']), size: 1, mime: 'text/plain' }],
    size: 1,
  };
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915], fileTree: [d1],
    fileCount: 1, totalSize: 1024, rootFolder: 'AlphaMod', groupPath: 'Mods', source: 'folder-zip',
    uniqueId: 'alpha', updateStatus: 'outdated', updateInfo: null, checkError: '', note: '',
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
  mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: [], scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.lastParseIssues = [];
  mocks.state.dedupeLog = [];
});

afterEach(async () => { await cleanup(); });

describe('v48/T01 · 五命名空间编解码', () => {
  it('encode → decode → toLegacy 往返；mod:42 / UUID / folder / node 互不冲突', () => {
    const cases: Array<{ scope: UnifiedScope; raw: string; legacy: string }> = [
      { scope: 'local', raw: 'uuid-1', legacy: 'uuid-1' },
      { scope: 'nexus', raw: '42', legacy: 'mod:42' },
      { scope: 'update', raw: 'uuid-2', legacy: 'uuid-2' },
      { scope: 'folder', raw: 'Mods/Alpha', legacy: 'folder:Mods/Alpha' },
      { scope: 'node', raw: 'uuid-1::node-1', legacy: 'uuid-1::node-1' },
    ];
    for (const item of cases) {
      const key = encodeSelectionKey(item.scope, item.raw);
      expect(decodeSelectionKey(key)).toEqual({ scope: item.scope, raw: item.raw });
      expect(toLegacyKey(key)).toBe(item.legacy);
      expect(fromLegacyKey(item.scope, item.legacy)).toBe(key);
    }
    expect(encodeSelectionKey('nexus', '42')).not.toBe(encodeSelectionKey('local', '42'));
    expect(decodeSelectionKey('bogus:x' as never)).toBeNull();
    // v20 既有导出一字未改。
    expect(modKey(42)).toBe('mod:42');
    expect(isModKey('mod:42')).toBe(true);
    expect(splitSelection(['uuid-1', 'mod:42', 'mod:42'])).toEqual({ localIds: ['uuid-1'], modIds: [42] });
  });

  it('持久化格式零变化：persistableSelection 仍只滤掉 mod: 项', () => {
    expect(persistableSelection(['uuid-1', 'mod:42', 'uuid-2'])).toEqual(['uuid-1', 'uuid-2']);
  });
});

describe('v48/T01 · 统一门面', () => {
  it('count 按四字段分别统计，all 为去重后的五类之和，待更新单列', async () => {
    mocks.state.selectedPackIds = ['uuid-1', 'mod:42', 'mod:42'];
    mocks.state.selectedUpdateIds = ['uuid-2', 'uuid-2'];
    mocks.state.folderTreeUi.checkedFolderKeys = ['folder:A', 'folder:B'];
    mocks.state.fmSelectedNodeKeys = ['m1::d1'];
    let api: UnifiedSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useUnifiedSelection();
      return <div />;
    }
    await render(<Probe />);
    expect(api!.count('local')).toBe(1);
    expect(api!.count('nexus')).toBe(1);
    expect(api!.count('update')).toBe(1);
    expect(api!.count('folder')).toBe(2);
    expect(api!.count('node')).toBe(1);
    expect(api!.count('all')).toBe(6);
    expect(api!.isSelected(fromLegacyKey('nexus', 'mod:42'))).toBe(true);
    expect(api!.isSelected(fromLegacyKey('node', 'm1::d1'))).toBe(true);
  });

  it('clear(all) 同批次路由四个既有清 action，mod: 与四字段一次归零', async () => {
    mocks.state.selectedPackIds = ['uuid-1', 'mod:42'];
    mocks.state.selectedUpdateIds = ['uuid-2'];
    mocks.state.folderTreeUi.checkedFolderKeys = ['folder:A'];
    mocks.state.fmSelectedNodeKeys = ['m1::d1'];
    let api: UnifiedSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useUnifiedSelection();
      return <div />;
    }
    await render(<Probe />);
    await act(async () => { api!.clear('all'); });
    expect(mocks.actions.clearPackSelection).toHaveBeenCalledTimes(1);
    expect(mocks.actions.setUpdateSelect).toHaveBeenCalledTimes(1);
    expect(mocks.actions.clearFolderCheck).toHaveBeenCalledTimes(1);
    expect(mocks.actions.clearFMSelection).toHaveBeenCalledTimes(1);
    expect(mocks.state.selectedPackIds).toEqual([]);
    expect(mocks.state.selectedUpdateIds).toEqual([]);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual([]);
    expect(mocks.state.fmSelectedNodeKeys).toEqual([]);
    expect(api!.phase).toBe('idle');
  });

  it('跨作用域 toggle 被忽略并 toast；同作用域 selectAll/invert 只写当前字段', async () => {
    let api: UnifiedSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useUnifiedSelection();
      return <div />;
    }
    await render(<Probe />);
    await act(async () => { api!.enter('node'); });
    await act(async () => { api!.toggle(fromLegacyKey('local', 'uuid-1'), true); });
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalled();
    await act(async () => { api!.selectAll([fromLegacyKey('node', 'm1::d1'), fromLegacyKey('node', 'm1::f1')]); });
    expect(mocks.actions.setFMSelection).toHaveBeenCalledWith(['m1::d1', 'm1::f1'], true);
    await act(async () => { api!.invert([fromLegacyKey('node', 'm1::d1'), fromLegacyKey('node', 'm1::f1')]); });
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledTimes(2);
    expect(mocks.actions.setFolderCheck).not.toHaveBeenCalled();
  });
});

describe('v48/T04 · useFMSelection 适配器兼容', () => {
  it('enter/exit 只调 clearFMSelection；selectAll 批量、invert 逐项，五套零交叉', async () => {
    mocks.state.selectedPackIds = ['pack-1'];
    mocks.state.selectedUpdateIds = ['m1'];
    mocks.state.folderTreeUi.checkedFolderKeys = ['folder-1'];
    let api: FMSelectionApi | null = null;
    function Probe(): React.ReactElement {
      api = useFMSelection();
      return <div />;
    }
    await render(<Probe />);
    expect(api!.phase).toBe('idle');
    await act(async () => { api!.enter(); });
    expect(api!.phase).toBe('selecting');
    await act(async () => { api!.toggle('m1::f1', true); });
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledWith('m1::f1', true);
    await act(async () => { api!.selectAll(['m1::d1']); });
    expect(mocks.actions.setFMSelection).toHaveBeenCalledWith(['m1::d1'], true);
    await act(async () => { api!.invert(['m1::f1']); });
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledTimes(2);
    await act(async () => { api!.exit(); });
    expect(mocks.actions.clearFMSelection).toHaveBeenCalledTimes(1);
    expect(api!.phase).toBe('idle');
    expect(mocks.state.selectedPackIds).toEqual(['pack-1']);
    expect(mocks.state.selectedUpdateIds).toEqual(['m1']);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual(['folder-1']);
  });
});

describe('v48/T04 · 页面一键全清与统一计数', () => {
  it('⋯ → 清空全部勾选：一次清四字段，摘要行单列待更新数', async () => {
    mocks.state.selectedPackIds = ['m1', 'mod:42'];
    mocks.state.selectedUpdateIds = ['m1'];
    mocks.state.folderTreeUi.checkedFolderKeys = ['folder:A'];
    mocks.state.fmSelectedNodeKeys = ['m1::d1'];
    await render(<FileManagerPage onGoPack={vi.fn()} />);
    expect(document.querySelector('.fm-summary')!.textContent).toContain('待更新 1');
    await click(byLabel('更多操作'));
    expect(byLabel('清空全部勾选')).toBeTruthy();
    await click(byLabel('清空全部勾选'));
    expect(mocks.actions.clearPackSelection).toHaveBeenCalledTimes(1);
    expect(mocks.actions.setUpdateSelect).toHaveBeenCalledTimes(1);
    expect(mocks.actions.clearFolderCheck).toHaveBeenCalledTimes(1);
    expect(mocks.actions.clearFMSelection).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.fm-summary')!.textContent).not.toContain('待更新 1');
  });
});
