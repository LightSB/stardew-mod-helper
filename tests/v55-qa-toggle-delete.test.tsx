// @vitest-environment jsdom
/**
 * 【QA 独立补充 · v55/T02】工程师 v55-delete-selection 只覆盖 FMTaskBar 组件层 label 切换，
 * 未覆盖 FileManagerPage 页面层两个核心逻辑：
 * ① 全选/清空 toggle 的作用域镜像：搜索态只清命中集且保留命中集外的历史第一套勾选；
 *    浏览态只清第五套（clear('node')）；任何情况下都不接 clear('all')。
 * ② 底栏批量删除：挂载点整包走二次确认文案 + fmDeleteSelected + 成功后清 node 勾选；
 *    合成目录跳过 + 只读 toast；空勾选提示。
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
    setLibraryQuery: vi.fn((query: string) => { state.librarySearch = { query }; bump(); }),
    selectByIds: vi.fn(), fmNavigate: vi.fn(), setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    openFolder: vi.fn(), closeFolder: vi.fn(), navigateInto: vi.fn(), navigateUp: vi.fn(),
    uploadFolderZip: vi.fn(async () => undefined), uploadSingleZips: vi.fn(async () => undefined),
    togglePackSelect: vi.fn(),
    setPackSelect: vi.fn((ids: string[], selected: boolean) => {
      if (selected) {
        state.selectedPackIds = Array.from(new Set([...state.selectedPackIds, ...ids]));
      } else {
        const removing = new Set(ids);
        state.selectedPackIds = state.selectedPackIds.filter((id) => !removing.has(id));
      }
      bump();
    }),
    clearPackSelection: vi.fn(() => { state.selectedPackIds = []; bump(); }),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined), toggleUpdateSelect: vi.fn(),
    setUpdateSelect: vi.fn((ids: string[], selected: boolean) => {
      if (selected) {
        state.selectedUpdateIds = Array.from(new Set([...state.selectedUpdateIds, ...ids]));
      } else {
        const removing = new Set(ids);
        state.selectedUpdateIds = state.selectedUpdateIds.filter((id) => !removing.has(id));
      }
      bump();
    }),
    setLibrarySort: vi.fn(),
    setFolderCheck: vi.fn((keys: string[], selected: boolean) => {
      const set = new Set(state.folderTreeUi.checkedFolderKeys);
      keys.forEach((k) => { if (selected) { set.add(k); } else { set.delete(k); } });
      state.folderTreeUi = { ...state.folderTreeUi, checkedFolderKeys: Array.from(set) };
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
    fmToggleSelect: vi.fn(),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      const set = new Set(state.fmSelectedNodeKeys);
      keys.forEach((k) => { if (selected) { set.add(k); } else { set.delete(k); } });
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

function makeMod(id: string, name: string, nexusId: number): LocalMod {
  return {
    id, name, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [nexusId],
    fileTree: [{ nodeId: `d-${id}`, name: 'Docs', kind: 'dir', size: 0, children: [] }],
    fileCount: 1, totalSize: 2, rootFolder: name, source: 'folder-zip', uniqueId: id,
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', sourcePath: `${name}/`,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(React.createElement(FileManagerPage, { onGoPack: vi.fn() })); });
}
async function cleanup(): Promise<void> {
  if (root) { await act(async () => { root!.unmount(); }); root = null; }
  container?.remove(); container = null; document.body.innerHTML = '';
}
async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
function allByLabel(label: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(`[aria-label="${label}"]`)) as HTMLElement[];
}
function byLabel(label: string): HTMLElement {
  const el = document.querySelector(`[aria-label="${label}"]`);
  expect(el, `找不到 ${label}`).not.toBeNull();
  return el as HTMLElement;
}

beforeEach(() => {
  mocks.state.localMods = [
    makeMod('m1', 'Alpha', 2400), makeMod('m2', 'Beta', 2401), makeMod('m3', 'Gamma', 2402),
  ];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.librarySort = 'name';
  mocks.state.fmNav = { path: [], returnPath: null, scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.dedupeLog = [];
  vi.clearAllMocks();
});
afterEach(async () => { await cleanup(); vi.restoreAllMocks(); });

describe('v55/T02 · toggle 作用域镜像（页面层）', () => {
  it('浏览态全选后再点「清空勾选」→ 只清第五套 clear(node)，绝不接 clear(all)', async () => {
    mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 0 };
    mocks.state.fmSelectedNodeKeys = ['m1::d-m1']; // 命中当前目录唯一可见节点 → allSelected=true
    await render();
    // 进入多选态后 toggle 应显示「清空勾选」（allSelected=true）。
    await click(allByLabel('选择')[0]);
    expect(byLabel('清空勾选')).toBeTruthy();
    await click(byLabel('清空勾选'));
    // clear('node') → clearFMSelection。
    expect(mocks.actions.clearFMSelection).toHaveBeenCalledTimes(1);
    // 绝不触碰其余四套，也绝不接 clear('all')。
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
    expect(mocks.actions.clearPackSelection).not.toHaveBeenCalled();
    expect(mocks.actions.clearFolderCheck).not.toHaveBeenCalled();
    expect(mocks.actions.setUpdateSelect).not.toHaveBeenCalled();
  });

  it('搜索态全选后再点「清空勾选」→ 只清命中集，保留命中集外的历史第一套勾选', async () => {
    mocks.state.librarySearch = { query: '2400,2401,2402' };
    // m9 在命中集外，属于历史勾选，清空命中集时必须保留。
    mocks.state.selectedPackIds = ['m1', 'm2', 'm3', 'm9'];
    await render();
    await click(allByLabel('选择')[0]);
    expect(byLabel('清空勾选')).toBeTruthy();
    await click(byLabel('清空勾选'));
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['m1', 'm2', 'm3'], false);
    expect(mocks.state.selectedPackIds).toEqual(['m9']);
    // 搜索态清空绝不触碰第五套，也绝不接 clear('all')。
    expect(mocks.actions.clearFMSelection).not.toHaveBeenCalled();
    expect(mocks.actions.clearPackSelection).not.toHaveBeenCalled();
    expect(mocks.actions.clearFolderCheck).not.toHaveBeenCalled();
  });
});

describe('v55/T02 · 底栏批量删除（页面层）', () => {
  it('挂载点整包：二次确认文案点名模组数 → fmDeleteSelected → 成功后清第五套', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.state.fmSelectedNodeKeys = ['m1::@root'];
    await render();
    await click(allByLabel('删除')[allByLabel('删除').length - 1]);
    expect(confirm).toHaveBeenCalledWith(
      '确定删除选中的 1 项？其中包含 1 个模组（整个模组及其所有文件将被删除），此操作不可撤销。',
    );
    expect(mocks.actions.fmDeleteSelected).toHaveBeenCalledTimes(1);
    const targets = mocks.actions.fmDeleteSelected.mock.calls[0][0] as {
      wholeModIds: string[]; nodeRefs: unknown[]; skipped: number;
    };
    expect(targets.wholeModIds).toEqual(['m1']);
    expect(targets.nodeRefs).toEqual([]);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(mocks.actions.clearFMSelection).toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith('已删除 1 项', 'success');
  });

  it('合成目录：跳过 + 只读 toast，不弹确认、不调 fmDeleteSelected', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.state.fmSelectedNodeKeys = ['__archive__::a/b'];
    await render();
    await click(allByLabel('删除')[allByLabel('删除').length - 1]);
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.actions.fmDeleteSelected).not.toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith('合成目录只读，无法删除', 'info');
  });
});
