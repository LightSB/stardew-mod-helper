// @vitest-environment jsdom
/**
 * v33 回归：
 *  1. 本地库打包选中与文件夹三态联动、文件夹内置顶，检测范围仍只认 checkedFolderKeys；
 *  2. iOS 输入字号 JS 兜底（inline 16px + focusin + 动态节点）；
 *  3. 搜索页标题去掉重复的 [N 个模组]，本地库计数保留。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { buildFolderTree, collectDescendantKeys } from '../src/utils/folderTree';
import { sortSelectedModsFirst } from '../src/utils/librarySort';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const noop = vi.fn(() => undefined);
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
}));

let libraryRoot: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(id: string, name: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1024,
    rootFolder: name, groupPath: 'Mods/功能', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

async function renderLibrary(): Promise<void> {
  if (!libraryRoot) {
    container = document.createElement('div');
    document.body.appendChild(container);
    libraryRoot = createRoot(container);
  }
  await act(async () => { libraryRoot!.render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() })); });
}

async function cleanup(): Promise<void> {
  if (libraryRoot) {
    await act(async () => { libraryRoot!.unmount(); });
    libraryRoot = null;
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
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySort = 'name';
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
  };
  mocks.state.explorer = { modId: null, path: [] };
  mocks.state.checkingIds = [];
});

afterEach(async () => { await cleanup(); });

describe('v33/R1 · 打包选中反映到文件夹树且置顶', () => {
  const mods = () => [makeMod('a', 'Alpha'), makeMod('b', 'Bravo')];

  it('按 ID 勾选后所在文件夹 indeterminate，全选 checked，取消后 unchecked', async () => {
    mocks.state.localMods = mods();
    const node = buildFolderTree(mocks.state.localMods).roots[0];

    mocks.state.selectedPackIds = ['a'];
    await renderLibrary();
    let box = byLabel(`勾选文件夹 ${node.name}`) as HTMLInputElement;
    expect(box.dataset.checkState).toBe('indeterminate');
    expect(box.indeterminate).toBe(true);

    await cleanup();
    mocks.state.selectedPackIds = ['a', 'b'];
    await renderLibrary();
    box = byLabel(`勾选文件夹 ${node.name}`) as HTMLInputElement;
    expect(box.dataset.checkState).toBe('checked');
    expect(box.checked).toBe(true);

    await cleanup();
    mocks.state.selectedPackIds = [];
    await renderLibrary();
    box = byLabel(`勾选文件夹 ${node.name}`) as HTMLInputElement;
    expect(box.dataset.checkState).toBe('unchecked');
    expect(box.indeterminate).toBe(false);
  });

  it('已选中模组在文件夹内置顶，组内仍按当前排序键稳定排序', async () => {
    mocks.state.localMods = [
      makeMod('a', 'Alpha', { rootFolder: 'SameRoot' }),
      makeMod('b', 'Bravo', { rootFolder: 'SameRoot' }),
      makeMod('c', 'Charlie', { rootFolder: 'SameRoot' }),
    ];
    mocks.state.selectedPackIds = ['c', 'b'];
    mocks.state.folderTreeUi = {
      checkedFolderKeys: [], expandMode: 'all', expandedOverrides: {},
    };
    await renderLibrary();
    const names = Array.from(document.querySelectorAll('article[aria-label^="本地模组 "]'))
      .map((item) => item.getAttribute('aria-label'));
    expect(names).toEqual([
      '本地模组 Bravo', '本地模组 Charlie', '本地模组 Alpha',
    ]);

    await cleanup();
    mocks.state.librarySort = 'status';
    mocks.state.localMods = [
      makeMod('a', 'Alpha', { rootFolder: 'SameRoot', updateStatus: 'latest' }),
      makeMod('b', 'Bravo', { rootFolder: 'SameRoot', updateStatus: 'outdated' }),
      makeMod('c', 'Charlie', { rootFolder: 'SameRoot', updateStatus: 'latest' }),
    ];
    await renderLibrary();
    const byStatus = Array.from(document.querySelectorAll('article[aria-label^="本地模组 "]'))
      .map((item) => item.getAttribute('aria-label'));
    expect(byStatus).toEqual([
      '本地模组 Bravo', '本地模组 Charlie', '本地模组 Alpha',
    ]);
  });

  it('sortSelectedModsFirst 为稳定分区，不修改原数组', () => {
    const input = [
      makeMod('a', 'A'), makeMod('b', 'B'), makeMod('c', 'C'), makeMod('d', 'D'),
    ];
    const result = sortSelectedModsFirst(input, new Set(['b', 'd']));
    expect(result.map((mod) => mod.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(input.map((mod) => mod.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('检测范围仍只来自 checkedFolderKeys；文件夹勾选框点击语义不变', async () => {
    mocks.state.localMods = mods();
    const node = buildFolderTree(mocks.state.localMods).roots[0];
    mocks.state.folderTreeUi = {
      checkedFolderKeys: [node.key], expandMode: 'all', expandedOverrides: {},
    };
    mocks.state.selectedPackIds = ['a', 'b'];
    await renderLibrary();

    const detect = Array.from(document.querySelectorAll('button'))
      .find((button) => (button.textContent ?? '').includes('检测所选'));
    expect(detect).toBeTruthy();
    await click(detect!);
    expect(mocks.actions.checkUpdates).toHaveBeenCalledWith(false, ['a', 'b']);

    const box = byLabel(`勾选文件夹 ${node.name}`) as HTMLInputElement;
    expect(box.dataset.checkState).toBe('checked');
    await click(box);
    expect(mocks.actions.setFolderCheck).toHaveBeenCalledWith(
      collectDescendantKeys(node), false,
    );
    expect(mocks.state.selectedUpdateIds).toEqual([]);
  });
});

describe('v33/R2 · iOS 字号方案改为「仅聚焦放大」', () => {
  it('永久 inline 16px 的 JS 兜底已彻底下线，入口不再调用/写 inline 字号', () => {
    const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf-8');
    expect(main).not.toContain('iosInputZoomGuard');
    expect(main).not.toContain('installIosInputZoomGuard');
    expect(main).not.toContain('style.fontSize');
    expect(() => readFileSync(
      join(process.cwd(), 'src/utils/iosInputZoomGuard.ts'), 'utf-8',
    )).toThrow();
  });

  it('保留 CSS :focus 与 viewport 兜底，平时不再全局强制 16px', () => {
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf-8');
    expect(css).toContain('textarea:focus');
    expect(css).toContain('select:focus');
    expect(css).not.toMatch(/^select\s*\{/m);
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf-8');
    expect(html).toContain('maximum-scale=1');
    expect(html).toContain('user-scalable=no');
  });
});

describe('v33/R3 · 搜索页模组数去重', () => {
  it('搜索页标题只留文件夹名，右侧统计保留；本地库计数不受影响', () => {
    const search = readFileSync(
      join(process.cwd(), 'src/components/workspace/LibrarySearch.tsx'), 'utf-8',
    );
    expect(search).not.toMatch(/data-testid="folder-title"[\s\S]{0,320}?个模组/);
    expect(search).toContain('个子模组 · {stats.fileCount} 个文件');
    const row = readFileSync(
      join(process.cwd(), 'src/components/workspace/FolderTreeNodeRow.tsx'), 'utf-8',
    );
    expect(row).toContain('[{node.subtreeModIds.length} 个模组]');
  });
});
