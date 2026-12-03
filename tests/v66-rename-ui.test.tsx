// @vitest-environment jsdom
/**
 * 【v66/T02】多选底栏「重命名」入口与全部拒绝路径（页面层）：
 * 底栏组件契约（传入才渲染 / canRename=false 走 onDisabledHint）、点击走 handleRenameSelected，
 * 0 项 / 多项 / 挂载点 / 空名 / 非法字符 / 同名冲突均明确提示且不写库。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FMTaskBar from '../src/components/workspace/FMTaskBar';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { FS_ROOT_ID } from '../src/config';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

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
      checkedFolderKeys: [] as string[], expandMode: 'default' as const,
      expandedOverrides: {} as Record<string, boolean>,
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
    setTab: vi.fn(), setFontMode: vi.fn(), setTheme: vi.fn(), setKey: vi.fn(), clearKey: vi.fn(),
    validate: vi.fn(async () => undefined), clearHistory: vi.fn(), clearLocalLibrary: vi.fn(),
    setIdsInput: vi.fn(), resolveMods: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn(), selectByIds: vi.fn(), fmNavigate: vi.fn(),
    setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    openFolder: vi.fn(), closeFolder: vi.fn(), navigateInto: vi.fn(), navigateUp: vi.fn(),
    uploadFolderZip: vi.fn(async () => undefined), uploadSingleZips: vi.fn(async () => undefined),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), clearPackSelection: vi.fn(),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined), toggleUpdateSelect: vi.fn(),
    setUpdateSelect: vi.fn(), setLibrarySort: vi.fn(),
    setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(), setFolderExpandMode: vi.fn(),
    toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
    clearDedupeLog: vi.fn(), fmToggleSelect: vi.fn(),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      const set = new Set(state.fmSelectedNodeKeys);
      keys.forEach((key) => { if (selected) { set.add(key); } else { set.delete(key); } });
      state.fmSelectedNodeKeys = Array.from(set);
      bump();
    }),
    clearFMSelection: vi.fn(() => { state.fmSelectedNodeKeys = []; bump(); }),
    fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
    fmDeleteSelected: vi.fn(async () => ({ ok: true as const, count: 1 })),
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
  return { ...actual, useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }) };
});

function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeFsRoot(): LocalMod {
  return {
    id: FS_ROOT_ID, role: 'fs-root', name: '全部文件', author: '', version: '', description: '',
    manifest: null, updateKeys: [], nexusModIds: [],
    fileTree: [dir('cat-mods', 'Mods', [dir('n-docs', 'Docs'), dir('n-pics', 'Pics')])],
    fileCount: 2, totalSize: 0, rootFolder: '', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}
function makeIndexMod(): LocalMod {
  return {
    id: 'idx-1', role: 'mod', name: 'Alpha Mod', displayName: '阿尔法模组', author: 'T',
    version: '1.0.0', description: '',
    manifest: { Name: 'Alpha Mod', Author: 'T', Version: '1.0.0', Description: '', UpdateKeys: ['Nexus:2400'], UniqueID: 'alpha' },
    updateKeys: ['Nexus:2400'], nexusModIds: [2400], fileTree: [], fileCount: 1, totalSize: 0,
    rootFolder: 'Alpha', source: 'folder-zip', uniqueId: 'alpha', treeRootId: 'n-docs',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderPage(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(React.createElement(FileManagerPage, { onGoPack: vi.fn() })); });
}
async function renderTaskBar(props: Partial<React.ComponentProps<typeof FMTaskBar>>): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(FMTaskBar, {
      clipboardCount: 0, multiSelectMode: true, canPaste: false, canCompress: false,
      onSelect: vi.fn(), onSort: vi.fn(), onUpload: vi.fn(), onPack: vi.fn(),
      onPaste: vi.fn(), onCompress: vi.fn(), ...props,
    }));
  });
}
async function cleanup(): Promise<void> {
  if (root) { await act(async () => { root!.unmount(); }); root = null; }
  container?.remove(); container = null; document.body.innerHTML = '';
}
async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
  await act(async () => { await Promise.resolve(); });
}
function allByLabel(label: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(`[aria-label="${label}"]`)) as HTMLElement[];
}
function byLabel(label: string): HTMLElement {
  const el = document.querySelector(`[aria-label="${label}"]`);
  expect(el, `找不到 ${label}`).not.toBeNull();
  return el as HTMLElement;
}
async function enterMultiSelect(): Promise<void> {
  await click(allByLabel('选择')[0]);
  expect(byLabel('重命名')).toBeTruthy();
}

beforeEach(() => {
  mocks.state.localMods = [makeFsRoot(), makeIndexMod()];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = {
    path: [{ modId: FS_ROOT_ID, nodeId: 'cat-mods' }], returnPath: null, scrollY: 0,
  };
  mocks.state.fmSelectedNodeKeys = [`${FS_ROOT_ID}::n-docs`];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.dedupeLog = [];
  vi.clearAllMocks();
});
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

describe('v66/T02-A · FMTaskBar 多选底栏重命名格契约', () => {
  it('传入 onRename 才渲染；常态 5 格不变', async () => {
    await renderTaskBar({ onRename: vi.fn() });
    expect(byLabel('重命名')).toBeTruthy();
    await cleanup();
    await renderTaskBar({ multiSelectMode: false, onRename: vi.fn() });
    expect(document.querySelector('[aria-label="重命名"]')).toBeNull();
    expect(allByLabel('选择')).toHaveLength(1);
    expect(allByLabel('排序')).toHaveLength(1);
    expect(allByLabel('上传')).toHaveLength(1);
    expect(allByLabel('打包所选')).toHaveLength(1);
    expect(allByLabel('压缩所选')).toHaveLength(1);
  });

  it('未传 onRename 的旧调用点零破坏；canRename=false 点击走 onDisabledHint', async () => {
    await renderTaskBar({});
    expect(document.querySelector('[aria-label="重命名"]')).toBeNull();
    await cleanup();
    const onRename = vi.fn();
    const onDisabledHint = vi.fn();
    await renderTaskBar({ onRename, onDisabledHint });
    await click(byLabel('重命名'));
    expect(onRename).not.toHaveBeenCalled();
    expect(onDisabledHint).toHaveBeenCalledWith('重命名');
  });
});

describe('v66/T02-B · FileManagerPage 重命名入口与拒绝路径', () => {
  it('点重命名取到的 modId 是 FsRoot，prompt 用当前名作默认值，成功后只调 actions.renameNode', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('Docs Renamed');
    await renderPage();
    await enterMultiSelect();
    await click(byLabel('重命名'));
    expect(prompt).toHaveBeenCalledWith('重命名', 'Docs');
    expect(mocks.actions.renameNode).toHaveBeenCalledWith(FS_ROOT_ID, 'n-docs', 'Docs Renamed');
    expect(mocks.pushToast).toHaveBeenCalledWith('已重命名为「Docs Renamed」', 'success');
    // 绝不改卡片显示名 / manifest / 检测字段。
    expect(mocks.actions.writeManifest).not.toHaveBeenCalled();
    expect(mocks.actions.writeTextFile).not.toHaveBeenCalled();
    expect(mocks.actions.appendNameSuffixToSelected).not.toHaveBeenCalled();
  });

  it('0 项：提示先勾选，不弹 prompt、不写库', async () => {
    mocks.state.fmSelectedNodeKeys = [];
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('X');
    await renderPage();
    await enterMultiSelect();
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('请先勾选要重命名的文件或文件夹', 'info');
    expect(prompt).not.toHaveBeenCalled();
    expect(mocks.actions.renameNode).not.toHaveBeenCalled();
  });

  it('多项：一次只能重命名一个', async () => {
    mocks.state.fmSelectedNodeKeys = [`${FS_ROOT_ID}::n-docs`, `${FS_ROOT_ID}::n-pics`];
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('X');
    await renderPage();
    await enterMultiSelect();
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('一次只能重命名一个文件或文件夹', 'info');
    expect(prompt).not.toHaveBeenCalled();
    expect(mocks.actions.renameNode).not.toHaveBeenCalled();
  });

  it('挂载点（nodeId=null）：该目录不可重命名', async () => {
    // 历史挂载点路径本身即当前目录，会进可见层白名单（与真实节点同样可勾选）。
    mocks.state.fmNav = { path: [{ modId: 'idx-1', nodeId: null }], returnPath: null, scrollY: 0 };
    mocks.state.fmSelectedNodeKeys = ['idx-1::@root'];
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('X');
    await renderPage();
    await enterMultiSelect();
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('该目录不可重命名', 'info');
    expect(prompt).not.toHaveBeenCalled();
    expect(mocks.actions.renameNode).not.toHaveBeenCalled();
  });

  it('取消 / 空名 / 路径分隔符：全部拒绝且不写库', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    await renderPage();
    await enterMultiSelect();

    prompt.mockReturnValueOnce(null);
    await click(byLabel('重命名'));
    expect(mocks.actions.renameNode).not.toHaveBeenCalled();

    prompt.mockReturnValueOnce('   ');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('名称不能为空，已取消重命名', 'info');

    prompt.mockReturnValueOnce('a/b');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('名称不能包含 / 或 \\ 字符', 'info');

    prompt.mockReturnValueOnce('a\\b');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('名称不能包含 / 或 \\ 字符', 'info');
    expect(mocks.actions.renameNode).not.toHaveBeenCalled();
  });

  it('同父目录同名冲突拒绝；大小写不同视为不同名（与 uniqueName 同源）', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    await renderPage();
    await enterMultiSelect();

    prompt.mockReturnValueOnce('Pics');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('该目录下已存在同名文件或文件夹', 'info');
    expect(mocks.actions.renameNode).not.toHaveBeenCalled();

    prompt.mockReturnValueOnce('pics');
    await click(byLabel('重命名'));
    expect(mocks.actions.renameNode).toHaveBeenCalledWith(FS_ROOT_ID, 'n-docs', 'pics');
  });
});
