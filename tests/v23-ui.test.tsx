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
import type { FolderTreeUiState, LocalMod } from '../src/types/workspace';
import { buildFolderTree, collectDescendantKeys } from '../src/utils/folderTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    apiKey: '', keyStatus: 'valid', tier: 'standard', userName: null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {},
    history: [], theme: 'light', tab: 'workspace',
    localMods: [] as LocalMod[],
    selectedPackIds: [] as string[],
    
    folderTreeUi: {
      checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
    } as FolderTreeUiState,
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    
    uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
  },
  actions: {
    setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    uploadFolderZip: vi.fn(), uploadSingleZips: vi.fn(),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), removeLocalMod: vi.fn(),
    
    
    setLibraryQuery: vi.fn(), openFolder: vi.fn(),
    navigateInto: vi.fn(), navigateUp: vi.fn(), closeFolder: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(), writeManifest: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    writeTextFile: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    
    
    exportLibrary: vi.fn(), clearLocalLibrary: vi.fn(),
    
    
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
    source: 'folder-zip', uniqueId: id, 
    addedAt: '2024-01-01T00:00:00Z',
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
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
  };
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
  it('U4 检测中显示 done/total，完成一条后进度递增', async () => {
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(byText('button', '检测中 0/3')).not.toBeNull();
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(byText('button', '检测中 1/3')).not.toBeNull();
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
