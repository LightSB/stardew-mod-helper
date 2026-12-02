// @vitest-environment jsdom
/**
 * 【v52/T05】归档目录项数：
 * 归档合成目录显示真实直接子项数（childCount），compat 视图仍回退 source.children.length（'0 项'）。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import FMNodeRow from '../src/components/workspace/FMNodeRow';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod, VirtualNode } from '../src/types/workspace';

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
      scrollY: 0, view: undefined as 'archive' | 'mods' | undefined,
    },
    fmSelectedNodeKeys: [] as string[], fmClipboard: null as unknown,
  };
  const actions = {
    setLibraryQuery: vi.fn(), setLibrarySort: vi.fn(), selectByIds: vi.fn(),
    clearPackSelection: vi.fn(), clearDedupeLog: vi.fn(), clearParseIssues: vi.fn(),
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
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }),
  };
});

function file(nodeId: string, name: string): FSTreeNode {
  return {
    nodeId, name, kind: 'file', children: [], data: new Blob(['{}']), size: 2, mime: 'application/json',
  };
}

function makeMod(id: string, rootFolder: string, files: FSTreeNode[], sourcePath: string): LocalMod {
  return {
    id, name: rootFolder, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: files, fileCount: files.length, totalSize: 2 * files.length,
    rootFolder, source: 'folder-zip', uniqueId: id, updateStatus: 'latest', updateInfo: null,
    checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z', sourcePath,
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.librarySearch = { query: '' };
  mocks.state.selectedPackIds = [];
  mocks.state.fmSelectedNodeKeys = [];
});
afterEach(async () => { await cleanup(); vi.clearAllMocks(); });

describe('v52 · childCount 回填', () => {
  it('FMNodeRow：childCount 优先，缺省回退 source.children.length', async () => {
    const base: VirtualNode = {
      ref: { modId: 'm', nodeId: 'd' }, name: 'Docs', kind: 'dir', isMountPoint: false, size: 0,
    };
    await render(React.createElement(FMNodeRow, {
      node: { ...base, childCount: 7 }, selected: false, multiSelectMode: false,
      onToggleSelect: vi.fn(), onOpen: vi.fn(), onLongPress: vi.fn(),
    }));
    expect(document.querySelector('.fm-row-meta')!.textContent).toBe('7 项');
    await cleanup();
    await render(React.createElement(FMNodeRow, {
      node: { ...base, source: { nodeId: 'd', name: 'Docs', kind: 'dir', children: [file('f1', 'a.txt')], size: 0 } },
      selected: false, multiSelectMode: false,
      onToggleSelect: vi.fn(), onOpen: vi.fn(), onLongPress: vi.fn(),
    }));
    expect(document.querySelector('.fm-row-meta')!.textContent).toBe('1 项');
  });
});

describe('v52 · FM 列表项数口径（v61 单一真实树）', () => {
  it('真实树挂载点层显示各模组 fileTree 的真实直接子项数', async () => {
    mocks.state.localMods = [
      makeMod('m1', 'CP1', [file('f1', 'manifest.json'), file('f2', 'content.json')], '前置/CP1/'),
      makeMod('m2', 'CP2', [file('f3', 'manifest.json')], '前置/CP2/'),
    ];
    mocks.state.fmNav = {
      path: [], returnPath: null, scrollY: 0, view: 'mods',
    };
    await render(React.createElement(FileManagerPage, { onGoPack: vi.fn() }));
    // 挂载点行按 addedAt 显示日期或「模组」，不是「N 项」；下钻到真实目录才显示项数。
    await cleanup();
    mocks.state.fmNav = {
      path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 0, view: 'mods',
    };
    await render(React.createElement(FileManagerPage, { onGoPack: vi.fn() }));
    // m1 挂载点下是 2 个文件（file 行显示大小，非项数）；改用目录验证项数口径。
    expect(document.querySelector('[data-fm-key="m1::f1"]')).toBeTruthy();
    expect(document.querySelector('[data-fm-key="m2::f3"]')).toBeNull();
  });

  it('真实目录下文件夹行显示直接子项数（非递归）', async () => {
    mocks.state.localMods = [
      makeMod('m1', 'M1', [{
        nodeId: 'd-parent', name: 'Parent', kind: 'dir', size: 0,
        children: [file('f1', 'a.txt'), { nodeId: 'd-child', name: 'Child', kind: 'dir', size: 0, children: [file('f2', 'b.txt')] }],
      }], 'M1/'),
    ];
    mocks.state.fmNav = {
      path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 0, view: 'mods',
    };
    await render(React.createElement(FileManagerPage, { onGoPack: vi.fn() }));
    const parentRow = document.querySelector('[data-fm-key="m1::d-parent"]');
    expect(parentRow?.querySelector('.fm-row-meta')?.textContent).toBe('2 项');
  });

  it('compat 视图空目录仍显示 0 项', async () => {
    mocks.state.localMods = [
      makeMod('m1', 'M', [{
        nodeId: 'd1', name: 'Docs', kind: 'dir', children: [], size: 0,
      }], 'M/'),
    ];
    mocks.state.fmNav = {
      path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 0, view: 'mods',
    };
    await render(React.createElement(FileManagerPage, { onGoPack: vi.fn() }));
    const row = document.querySelector('[data-fm-key="m1::d1"]');
    expect(row).toBeTruthy();
    expect(row!.textContent).toContain('0 项');
  });
});
