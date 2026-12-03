// @vitest-environment jsdom
/**
 * 【v54/T04】搜索态全选/反选分流 + 任意层级搜索可见 + Q3 命中导航清 query：
 * ① 搜索态全选写第一套 setPackSelect(hitIds,true) + toast（数量 + 前 3 名称）；
 * ② 浏览态全选仍第五套 selection.selectAll、无 setPackSelect；
 * ③ 搜索态反选对第一套做差集；
 * ④ browsing=true 下输入 query 仍渲染搜索树、不渲染文件列表（去 browsing 门控）；
 * ⑤ 命中导航追加 setLibraryQuery('')，path 不动（returnPath 语义零改）。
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
    setLibrarySort: vi.fn(), selectByIds: vi.fn(),
    clearPackSelection: vi.fn(), clearDedupeLog: vi.fn(), clearParseIssues: vi.fn(),
    clearLocalLibrary: vi.fn(), exportLibrary: vi.fn(),
    copyOutdatedIds: vi.fn(async () => undefined), setFolderExpandMode: vi.fn(),
    toggleFolderExpand: vi.fn(), setFolderCheck: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    setSearchScrollY: vi.fn(), setLibraryScrollY: vi.fn(), fmNavigate: vi.fn(),
    fmToggleSelect: vi.fn(), fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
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

function makeMod(id: string, name: string, nexusIds: number[]): LocalMod {
  return {
    id, name, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: nexusIds,
    fileTree: [{ nodeId: `f-${id}`, name: 'manifest.json', kind: 'file', children: [], data: new Blob(['{}']), size: 2 }],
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

function allByLabel(label: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(`[aria-label="${label}"]`)) as HTMLElement[];
}

/** 先进入多选态（底栏「选择」），再返回多选任务栏（含全选/反选）。 */
async function enterMultiSelect(): Promise<void> {
  await click(allByLabel('选择')[0]);
}

beforeEach(() => {
  mocks.state.localMods = [
    makeMod('m1', 'Alpha', [2400]),
    makeMod('m2', 'Beta', [2401]),
    makeMod('m3', 'Gamma', [2402]),
    makeMod('m4', 'Delta', [2403]),
  ];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.librarySort = 'name';
  mocks.state.fmNav = { path: [], returnPath: null, scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.dedupeLog = [];
  vi.clearAllMocks();
});
afterEach(async () => {
  await cleanup();
  vi.clearAllMocks();
});

describe('v54/T04 · 搜索态全选写第一套 + toast', () => {
  it('搜索态点全选：setPackSelect(hitIds,true) + toast 含数量与前 3 名称，不写第五套', async () => {
    // 用 ID 列表让命中集精确可控（3 个真实模组）。
    mocks.state.librarySearch = { query: '2400,2401,2402' };
    await render();
    await enterMultiSelect();
    await click(allByLabel('全选')[0]);
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['m1', 'm2', 'm3'], true);
    expect(mocks.state.selectedPackIds).toEqual(['m1', 'm2', 'm3']);
    const toastArg = mocks.pushToast.mock.calls[0]?.[0] as string;
    expect(toastArg).toContain('已勾选 3 个模组');
    expect(toastArg).toContain('Alpha');
    expect(toastArg).toContain('Beta');
    expect(toastArg).toContain('Gamma');
    // 第五套零写。
    expect(mocks.state.fmSelectedNodeKeys).toEqual([]);
  });

  it('搜索态全选排除 fileCount=0 空模组：toast 数量/名称与 setPackSelect 入参均不含它', async () => {
    // 【QA/v54】QA 独立回归发现的真实偏差：命中集可含 fileCount=0 但名称命中的不可勾选模组，
    // 底层 setPackSelect 会双重过滤 fileCount>0；searchHitIds 必须同口径，否则 toast 二次误导。
    const emptyMod: LocalMod = { ...makeMod('m5', 'AlphaEmpty', [2405]), fileCount: 0 };
    mocks.state.localMods = [
      makeMod('m1', 'Alpha', [2400]),
      makeMod('m2', 'AlphaBeta', [2401]),
      emptyMod, // 名称含 "Alpha"，关键词搜索会命中，但 fileCount=0 不可勾选。
    ];
    mocks.state.librarySearch = { query: 'Alpha' }; // 命中 3 项：m1 / m2 / m5。
    await render();
    await enterMultiSelect();
    await click(allByLabel('全选')[0]);

    // 传给 setPackSelect 的 id 列表只含真正可勾选的 m1/m2，不含空模组 m5。
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['m1', 'm2'], true);
    expect(mocks.state.selectedPackIds).toEqual(['m1', 'm2']);
    // toast 数量与前 3 名称同步排除空模组（名称不含 AlphaEmpty）。
    const toastArg = mocks.pushToast.mock.calls[0]?.[0] as string;
    expect(toastArg).toContain('已勾选 2 个模组');
    expect(toastArg).toContain('Alpha');
    expect(toastArg).toContain('AlphaBeta');
    expect(toastArg).not.toContain('AlphaEmpty');
  });

  it('搜索态反选对第一套做差集，浏览态零串台', async () => {
    mocks.state.librarySearch = { query: '2400,2401,2402' };
    mocks.state.selectedPackIds = ['m1'];
    await render();
    await enterMultiSelect();
    await click(allByLabel('反选')[0]);
    // m1 命中且已选 → 取消；m2/m3 命中未选 → 勾选。
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['m1'], false);
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['m2', 'm3'], true);
    expect(mocks.state.selectedPackIds).toEqual(['m2', 'm3']);
  });

  it('浏览态点全选仍走第五套 selection，不调 setPackSelect', async () => {
    mocks.state.librarySearch = { query: '' };
    mocks.state.fmNav = {
      path: [{ modId: 'm1', nodeId: null }],
      returnPath: null, scrollY: 0,
    };
    await render();
    await enterMultiSelect();
    await click(allByLabel('全选')[0]);
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
    // 浏览态走第五套 selection.selectAll → 经 fmToggleSelect 写 node 作用域；不碰第一套。
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalled();
  });
});

describe('v62根治/T05 · 搜索收紧后命中集与全选语义一致', () => {
  it('只存在于 sourcePath 的分类名不再命中卡片，全选不卷入无关模组', async () => {
    const hidden = { ...makeMod('m5', 'Epsilon', [2405]), sourcePath: '隐藏分类/Epsilon/' };
    mocks.state.localMods = [
      makeMod('m1', 'Alpha', [2400]),
      hidden,
    ];
    mocks.state.librarySearch = { query: '隐藏分类' };
    await render();
    expect(document.body.textContent).not.toContain('Epsilon');
    await enterMultiSelect();
    await click(allByLabel('全选')[0]);
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
  });
});

describe('v54/T04 · 任意层级搜索可见 + Q3 命中导航清 query', () => {
  it('browsing=true 下输入关键词仍渲染搜索树，不渲染文件列表', async () => {
    mocks.state.fmNav = {
      path: [{ modId: 'm1', nodeId: null }],
      returnPath: [{ modId: 'm1', nodeId: null }], scrollY: 0,
    };
    mocks.state.librarySearch = { query: 'Alpha' };
    await render();
    expect(document.querySelector('[aria-label="模组库搜索"]')).not.toBeNull();
    // 文件列表区（section.fm-list-section）在搜索态隐藏。
    expect(document.querySelector('section.fm-list-section')).toBeNull();
  });

  it('清空 query 回原浏览目录（path 不变）', async () => {
    const origin = [{ modId: 'm1', nodeId: null }];
    mocks.state.fmNav = { path: origin, returnPath: null, scrollY: 0 };
    mocks.state.librarySearch = { query: 'Alpha' };
    await render();
    mocks.actions.setLibraryQuery('');
    await act(async () => { await Promise.resolve(); });
    expect(mocks.state.fmNav.path).toEqual(origin);
    expect(document.querySelector('section.fm-list-section')).not.toBeNull();
  });

  it('点击深度命中定位时追加 setLibraryQuery("")，fmNavigate 目标不变', async () => {
    mocks.state.librarySearch = { query: 'manifest.json' };
    await render();
    const deepHit = document.querySelector('[aria-label^="定位到 "]') as HTMLElement | null;
    expect(deepHit).not.toBeNull();
    await click(deepHit!);
    expect(mocks.actions.fmNavigate).toHaveBeenCalled();
    expect(mocks.actions.setLibraryQuery).toHaveBeenCalledWith('');
  });
});
