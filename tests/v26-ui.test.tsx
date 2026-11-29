// @vitest-environment jsdom
/**
 * v26/A–C UI 回归：
 * A 文件夹标题方括号计数 + 三态按实际模组覆盖；
 * B 搜索页命中模组真实层级树、模组节点文件夹名与点击浏览；
 * C 浏览页两行标题（父文件夹名 + 模组显示名）。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import FolderTreeNodeRow from '../src/components/workspace/FolderTreeNodeRow';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { buildFolderTree } from '../src/utils/folderTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const state = {
    apiKey: '', keyStatus: 'valid', tier: 'standard', userName: null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {},
    history: [], theme: 'light', fontMode: 'system', tab: 'workspace',
    localMods: [] as LocalMod[],
    selectedPackIds: [] as string[],
    selectedUpdateIds: [] as string[],
    librarySort: 'name' as const,
    folderTreeUi: {
      checkedFolderKeys: [] as string[], expandMode: 'default' as const, expandedOverrides: {},
    },
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[],
    uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
  };
  const noop = vi.fn(() => undefined);
  const actions = {
    setLibraryScrollY: noop, setSearchScrollY: noop, setLibraryQuery: noop,
    selectByIds: noop, openFolder: vi.fn(), setPackSelect: vi.fn(), togglePackSelect: vi.fn(),
    setFolderCheck: vi.fn(), clearFolderCheck: noop, toggleFolderExpand: noop,
    setFolderExpandMode: noop, setLibrarySort: noop, checkUpdates: vi.fn(async () => undefined),
    closeFolder: noop, navigateInto: noop, navigateUp: noop,
    exportLibrary: noop, clearLocalLibrary: noop, clearPackSelection: noop,
    checkOneUpdate: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    toggleUpdateSelect: noop, setUpdateSelect: noop,
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    removeLocalMod: noop, uploadFolderZip: vi.fn(async () => undefined),
    uploadSingleZips: vi.fn(async () => undefined), addFolderIntoNode: noop,
    renameNode: noop, deleteNode: noop, pickFilesIntoNode: vi.fn(async () => undefined),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    setKey: noop, clearKey: noop, validate: vi.fn(async () => undefined),
    setIdsInput: noop, resolveMods: vi.fn(async () => undefined),
    toggleChinese: noop, selectFile: noop, download: vi.fn(async () => undefined),
    redownload: vi.fn(async () => undefined), toggleModSelect: noop, setModSelect: noop,
    copySelectedModLinks: vi.fn(async () => undefined), goOutdatedToDownload: vi.fn(async () => undefined),
    setTheme: noop, setFontMode: noop, setTab: noop, clearHistory: noop,
    packSelected: vi.fn(async () => undefined), setProgress: noop,
    hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: noop,
  };
  return {
    state, actions, bump,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getVersion: (): number => version,
  };
});

vi.mock('../src/hooks/useAppState', async () => {
  const ReactModule = await import('react');
  return {
    useApp: () => {
      ReactModule.useSyncExternalStore(mocks.subscribe, mocks.getVersion, mocks.getVersion);
      return { state: mocks.state as unknown as AppState, actions: mocks.actions };
    },
  };
});

vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }),
  ToastProvider: ({ children }: { children: React.ReactNode }) => children,
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1', name: 'Display Name', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1024,
    rootFolder: 'RootFolder', groupPath: 'Mods', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

async function render(element: React.ReactElement): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(element); });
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

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
  };
  mocks.state.explorer = { modId: null, path: [] };
  mocks.state.checkingIds = [];
});

afterEach(async () => { await cleanup(); });

describe('v26/A1 · 文件夹标题计数', () => {
  it('多模组显示方括号计数，单模组完全不显示计数', async () => {
    const mods = [
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能', rootFolder: 'Y' }),
    ];
    const tree = buildFolderTree(mods);
    await render(React.createElement(FolderTreeNodeRow, {
      node: tree.roots[0], depth: 0, sort: 'name', checkedKeys: new Set<string>(),
      expandMode: 'none', expandedOverrides: {}, onToggleCheck: vi.fn(), onToggleExpand: vi.fn(),
    }));
    const section = byLabel('文件夹 功能');
    expect(section.textContent).toContain('[2 个模组]');
    expect(section.textContent).not.toContain('（');

    await cleanup();
    const single = buildFolderTree([makeMod({ id: 'a', groupPath: 'Mods/ solo', rootFolder: 'X' })]).roots[0];
    await render(React.createElement(FolderTreeNodeRow, {
      node: single, depth: 0, sort: 'name', checkedKeys: new Set<string>(),
      expandMode: 'none', expandedOverrides: {}, onToggleCheck: vi.fn(), onToggleExpand: vi.fn(),
    }));
    const singleSection = byLabel(`文件夹 ${single.name}`);
    expect(singleSection.textContent).toContain(single.name);
    expect(singleSection.textContent).not.toContain('[');
    expect(singleSection.textContent).not.toContain('个模组');
  });
});

describe('v26/A2 · 本地库三态与全选/取消语义', () => {
  it('两个子文件夹都勾选后父立即变 checked；再点父清空整棵子树', async () => {
    const mods = [
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能', rootFolder: 'Y' }),
    ];
    mocks.state.localMods = mods;
    const tree = buildFolderTree(mods);
    const parent = tree.roots[0];
    const childX = parent.children[0];
    const childY = parent.children[1];

    mocks.state.folderTreeUi.checkedFolderKeys = [childX.key, childY.key];
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const parentBox = byLabel(`勾选文件夹 ${parent.name}`) as HTMLInputElement;
    expect(parentBox.dataset.checkState).toBe('checked');
    expect(parentBox.checked).toBe(true);

    await click(parentBox);
    expect(mocks.actions.setFolderCheck).toHaveBeenCalledWith(
      [parent.key, childX.key, childY.key], false,
    );

    mocks.state.folderTreeUi.checkedFolderKeys = [childX.key];
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect((byLabel(`勾选文件夹 ${parent.name}`) as HTMLInputElement).dataset.checkState)
      .toBe('indeterminate');
  });
});

describe('v26/B · 搜索页层级树与模组节点', () => {
  it('按命中模组建多层树、显示文件夹名、点击模组进浏览，无浏览按钮与目录文字', async () => {
    const mod = makeMod({
      id: 'deep', name: 'ZZZ Display Only', groupPath: 'Mods/②功能/子目录', rootFolder: 'DeepFolder',
      fileCount: 3, totalSize: 4096,
    });
    mocks.state.localMods = [mod];
    mocks.state.selectedPackIds = [];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));

    expect(byLabel('整体勾选 ②功能')).toBeTruthy();
    expect(document.body.textContent).not.toContain('ZZZ Display Only');
    expect(document.body.textContent).not.toContain('目录 ');
    expect(Array.from(document.querySelectorAll('button')).some(
      (button) => (button.textContent ?? '').trim() === '浏览',
    )).toBe(false);

    await click(byLabel('展开 ②功能'));
    await click(byLabel('展开 子目录'));
    const open = byLabel('浏览 DeepFolder');
    expect(open).toBeTruthy();
    await click(open);
    expect(mocks.actions.openFolder).toHaveBeenCalledWith('deep', 'search');

    const subBox = byLabel('整体勾选 子目录') as HTMLInputElement;
    expect(subBox.dataset.checkState).toBe('unchecked');
    await click(subBox);
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['deep'], true);

    mocks.state.selectedPackIds = ['deep'];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    expect((byLabel('整体勾选 子目录') as HTMLInputElement).dataset.checkState).toBe('checked');
    await click(byLabel('整体勾选 子目录'));
    expect(mocks.actions.setPackSelect).toHaveBeenLastCalledWith(['deep'], false);
  });
});

describe('v26/C · 浏览页两行标题', () => {
  it('主标题取 rootFolder，副标题取 mod.name；rootFolder 为空取 groupPath 末段', async () => {
    const mod = makeMod({ id: 'm1', rootFolder: 'RealFolder', groupPath: 'Mods/Group', name: 'Display Name' });
    mocks.state.localMods = [mod];
    mocks.state.explorer = { modId: 'm1', path: [] };
    await render(React.createElement(FileTreeExplorer));
    expect(document.querySelector('[data-testid="explorer-folder-title"]')?.textContent).toBe('RealFolder');
    expect(document.querySelector('[data-testid="explorer-mod-name"]')?.textContent).toBe('Display Name');
    expect(document.body.textContent).toContain('关闭浏览');

    await cleanup();
    mocks.state.localMods = [{ ...mod, rootFolder: '', groupPath: 'Mods/FallbackGroup' }];
    await render(React.createElement(FileTreeExplorer));
    expect(document.querySelector('[data-testid="explorer-folder-title"]')?.textContent).toBe('FallbackGroup');
  });
});
