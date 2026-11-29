// @vitest-environment jsdom
/**
 * v23/T05 组件回归：层级树渲染、父子级联/半选、检测范围、四态排序、更多操作展开行、搜索态边界。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import type { AppState } from '../src/types/domain';
import type { FolderTreeUiState, LocalMod, SortMode } from '../src/types/workspace';
import { buildFolderTree, collectDescendantKeys } from '../src/utils/folderTree';
import { SORT_LABELS } from '../src/utils/librarySort';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    apiKey: '', keyStatus: 'valid', tier: 'standard', userName: null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {},
    history: [], theme: 'light', tab: 'workspace',
    localMods: [] as LocalMod[],
    selectedPackIds: [] as string[],
    selectedUpdateIds: [] as string[],
    librarySort: 'name' as SortMode,
    folderTreeUi: {
      checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
    } as FolderTreeUiState,
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[],
    uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
  },
  actions: {
    setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    uploadFolderZip: vi.fn(), uploadSingleZips: vi.fn(),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), removeLocalMod: vi.fn(),
    checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn(), openFolder: vi.fn(),
    navigateInto: vi.fn(), navigateUp: vi.fn(), closeFolder: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(), writeManifest: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    writeTextFile: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), clearLocalLibrary: vi.fn(),
    copyOutdatedIds: vi.fn(async () => undefined),
    toggleUpdateSelect: vi.fn(), setUpdateSelect: vi.fn(),
    setLibrarySort: vi.fn((sort: SortMode) => { mocks.state.librarySort = sort; }),
    setFolderCheck: vi.fn((keys: string[], selected: boolean) => {
      const current = new Set(mocks.state.folderTreeUi.checkedFolderKeys);
      for (const key of keys) {
        if (selected) current.add(key); else current.delete(key);
      }
      mocks.state.folderTreeUi = {
        ...mocks.state.folderTreeUi,
        checkedFolderKeys: Array.from(current),
      };
    }),
    clearFolderCheck: vi.fn(() => {
      mocks.state.folderTreeUi = { ...mocks.state.folderTreeUi, checkedFolderKeys: [] };
    }),
    setFolderExpandMode: vi.fn((mode: 'default' | 'all' | 'none') => {
      mocks.state.folderTreeUi = {
        ...mocks.state.folderTreeUi, expandMode: mode, expandedOverrides: {},
      };
    }),
    toggleFolderExpand: vi.fn(),
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({ state: mocks.state as unknown as AppState, actions: mocks.actions }),
}));
vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(id: string, groupPath: string, rootFolder: string, name: string): LocalMod {
  return {
    id, name, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [Number(id.replace(/\D/g, '')) || 1],
    fileTree: [], fileCount: 1, totalSize: 0, rootFolder, groupPath,
    source: 'folder-zip', uniqueId: id, updateStatus: 'latest', updateInfo: null,
    checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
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

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function pressEscape(): Promise<void> {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function byText(selector: string, text: string): HTMLElement {
  const element = Array.from(document.querySelectorAll(selector))
    .find((node) => (node.textContent ?? '').includes(text));
  expect(element, `找不到 ${text}`).not.toBeNull();
  return element as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.localMods = [
    makeMod('m1', 'Mods/②功能', 'Animal Husbandry', 'A'),
    makeMod('m2', 'Mods/②功能', 'BusLocations', 'B'),
    makeMod('m3', 'Mods/②功能/子目录', 'Deep', 'C'),
  ];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySort = 'name';
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
  };
  mocks.state.checkingIds = [];
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => {
  await cleanup();
});

describe('v23/T04 · 层级文件夹树 UI', () => {
  it('U1 深层路径挂到父节点下，不顶层并排', async () => {
    mocks.state.folderTreeUi = { ...mocks.state.folderTreeUi, expandMode: 'all' };
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const parent = document.querySelector('[aria-label="文件夹 ②功能"]');
    expect(parent).not.toBeNull();
    expect(parent!.querySelector('[aria-label="文件夹 Animal Husbandry"]')).not.toBeNull();
    expect(parent!.querySelector('[aria-label="文件夹 子目录"]')).not.toBeNull();
    expect(parent!.querySelector('[aria-label="文件夹 Deep"]')).not.toBeNull();
  });

  it('U2 父勾选下发整棵子树 key；后代单独勾选出现半选', async () => {
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const tree = buildFolderTree(mocks.state.localMods);
    const parent = tree.roots[0];
    await click(byLabel(`勾选文件夹 ${parent.name}`));
    expect(mocks.actions.setFolderCheck).toHaveBeenCalledWith(collectDescendantKeys(parent), true);

    const child = parent.children[0];
    mocks.state.folderTreeUi = {
      ...mocks.state.folderTreeUi,
      checkedFolderKeys: [child.key],
    };
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const parentCheckbox = byLabel(`勾选文件夹 ${parent.name}`) as HTMLInputElement;
    expect(parentCheckbox.dataset.checkState).toBe('indeterminate');
    expect((byLabel('勾选文件夹 Animal Husbandry') as HTMLInputElement).checked).toBe(true);
    expect((byLabel('勾选文件夹 子目录') as HTMLInputElement).dataset.checkState).toBe('unchecked');
  });

  it('U3 0 勾选检测全部；≥1 勾选只传所选模组 id', async () => {
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await click(byText('button', '检测全部'));
    expect(mocks.actions.checkUpdates).toHaveBeenCalledWith(false);

    const tree = buildFolderTree(mocks.state.localMods);
    const parent = tree.roots[0];
    mocks.state.folderTreeUi = {
      ...mocks.state.folderTreeUi,
      checkedFolderKeys: [parent.key],
    };
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    // v24：按钮文案缩短为「检测所选（N）」，N = 勾选文件夹数。
    await click(byText('button', '检测所选（1）'));
    expect(mocks.actions.checkUpdates).toHaveBeenLastCalledWith(false, parent.subtreeModIds);
  });

  it('U4 检测中显示 done/total，完成一条后进度递增', async () => {
    mocks.state.checkingIds = ['m1', 'm2', 'm3'];
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(byText('button', '检测中 0/3')).not.toBeNull();
    mocks.state.checkingIds = ['m2', 'm3'];
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(byText('button', '检测中 1/3')).not.toBeNull();
  });
});

describe('v23/T04 · 四态排序与更多操作', () => {
  it('U5 同一排序按钮四态轮换，菜单文案按 SORT_LABELS 更新', async () => {
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const expected: SortMode[] = ['status', 'folder', 'modId', 'name'];
    for (const mode of expected) {
      await click(byLabel('更多操作'));
      await click(byText('[role="menuitem"]', '排序切换'));
      expect(mocks.actions.setLibrarySort).toHaveBeenLastCalledWith(mode);
      await cleanup();
      await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
      await click(byLabel('更多操作'));
      expect(byText('[role="menuitem"]', SORT_LABELS[mode])).not.toBeNull();
      await pressEscape();
    }
  });

  it('U6 更多操作新增全部展开/折叠两行，且只写展开态', async () => {
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await click(byLabel('更多操作'));
    await click(byLabel('全部展开'));
    expect(mocks.actions.setFolderExpandMode).toHaveBeenCalledWith('all');
    expect(mocks.actions.setFolderCheck).not.toHaveBeenCalled();

    await click(byLabel('更多操作'));
    await click(byLabel('全部折叠'));
    expect(mocks.actions.setFolderExpandMode).toHaveBeenLastCalledWith('none');
  });
});

describe('v23/T04 · 搜索态边界', () => {
  it('U7 【v26/B 更新】LibrarySearch 改走命中模组文件夹树，不再平铺分组', async () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/workspace/LibrarySearch.tsx'), 'utf-8',
    );
    expect(source).toContain('buildFolderTree');
    expect(source).not.toContain('groupLibraryHits');
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    expect(document.querySelector('[aria-label^="文件夹单元 "]')).not.toBeNull();
  });
});
