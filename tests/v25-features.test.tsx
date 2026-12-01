// @vitest-environment jsdom
/**
 * v25 增量需求回归：
 * R1 文件夹树层级浅色渐变背景 + 去 emoji；
 * R2 EmptyState 插画可关闭（本地库空态隐藏）；
 * R3 库搜索粘贴多个 ID 自动选中 + 命中集展示 + 防抖去重。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EmptyState from '../src/components/ui/EmptyState';
import FolderTreeNodeRow from '../src/components/workspace/FolderTreeNodeRow';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import { buildFolderTree } from '../src/utils/folderTree';
import { parseIdListQuery, searchLibraryByIds } from '../src/utils/librarySearch';
import type { AppState } from '../src/types/domain';
import type { FolderTreeUiState, LocalMod, SortMode } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** mock useApp：state 变化通过外部 store 通知 React，确保组件可以真正重渲染。 */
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
  };
  const actions = {
    setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    uploadFolderZip: vi.fn(async () => undefined), uploadSingleZips: vi.fn(async () => undefined),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), removeLocalMod: vi.fn(),
    checkUpdates: vi.fn(async () => undefined), checkOneUpdate: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn((query: string) => {
      state.librarySearch = { query };
      bump();
    }),
    selectByIds: vi.fn(), openFolder: vi.fn(),
    navigateInto: vi.fn(), navigateUp: vi.fn(), closeFolder: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    writeTextFile: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), clearLocalLibrary: vi.fn(),
    copyOutdatedIds: vi.fn(async () => undefined),
    toggleUpdateSelect: vi.fn(), setUpdateSelect: vi.fn(),
    setLibrarySort: vi.fn(), setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    clearPackSelection: vi.fn(),
  };
  return {
    state,
    actions,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getVersion: (): number => version,
    bump,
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

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(id: string, nexusId: number, name: string, groupPath = ''): LocalMod {
  return {
    id, name, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [nexusId], fileTree: [],
    fileCount: 1, totalSize: 1024, rootFolder: name, groupPath,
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

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 aria-label=${label}`).not.toBeNull();
  return element as HTMLElement;
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function wait(ms: number): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.libraryHydrated = true;
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => {
  await cleanup();
});

describe('v25/R1 · parseIdListQuery 识别 ID 列表', () => {
  it('多 ID / 逗号 / 空格 / 换行 / N 网链接解析为升序去重 ID', () => {
    expect(parseIdListQuery('1915, 2400')).toEqual([1915, 2400]);
    expect(parseIdListQuery('2400 1915\n2400')).toEqual([1915, 2400]);
    expect(parseIdListQuery('https://www.nexusmods.com/stardewvalley/mods/1915, 2400')).toEqual([1915, 2400]);
    expect(parseIdListQuery('nexusmods.com/stardewvalley/mods/1915')).toEqual([1915]);
  });

  it('普通关键词与混合文本不误判，空串返回 null', () => {
    expect(parseIdListQuery('BusLocations')).toBeNull();
    expect(parseIdListQuery('239 Special')).toBeNull();
    expect(parseIdListQuery('Mods/1915')).toBeNull();
    expect(parseIdListQuery('')).toBeNull();
    expect(parseIdListQuery('   ')).toBeNull();
    // 单个纯数字继续走原有关键词搜索，保持 fileTree 数字命中行为不变。
    expect(parseIdListQuery('239')).toBeNull();
  });
});

describe('v25/R1 · searchLibraryByIds 按 ID 命中集展示', () => {
  it('只返回 nexusModIds 命中的本地模组，顺序稳定', () => {
    const mods = [
      makeMod('m1', 1915, 'Alpha'),
      makeMod('m2', 2400, 'Beta'),
      makeMod('m3', 9999, 'Gamma'),
    ];
    expect(searchLibraryByIds(mods, [1915, 2400]).map((hit) => hit.id)).toEqual(['m1', 'm2']);
  });
});

describe('v25/R1 · 文件夹树层级浅色背景与去 emoji', () => {
  it('名称不含 📁、容器标记 depth，CSS 定义浅色与暗色层级变量', async () => {
    const node = buildFolderTree([makeMod('m1', 1915, 'Alpha', 'Mods/②功能')]).roots[0];
    await render(React.createElement(FolderTreeNodeRow, {
      node,
      depth: 2,
      sort: 'name',
      checkedKeys: new Set<string>(),
      expandMode: 'none',
      expandedOverrides: {},
      onToggleCheck: vi.fn(),
      onToggleExpand: vi.fn(),
    }));
    const section = byLabel(`文件夹 ${node.name}`);
    expect(section.getAttribute('data-folder-depth')).toBe('2');
    // v26/A1：计数改方括号，且单模组文件夹不再显示计数。
    expect(section.textContent).toContain(node.name);
    expect(section.textContent).not.toContain(`${node.name}（${node.subtreeModIds.length} 个模组）`);
    expect(section.textContent).not.toContain('[');
    expect(section.textContent).not.toContain('📁');

    const source = readFileSync(
      join(process.cwd(), 'src/components/workspace/FolderTreeNodeRow.tsx'), 'utf-8',
    );
    expect(source).toContain('folderBackground(depth)');
    expect(source).not.toContain('📁');
    expect(source).toContain('contentVisibility');

    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf-8');
    for (const level of [0, 1, 2, 3, 4, 5]) {
      expect(css).toContain(`--folder-bg-${level}: linear-gradient`);
    }
    expect(css).toContain(':root.dark');
    expect(css.match(/--folder-bg-0:/g)?.length).toBe(2);
  });
});

describe('v25/R2 · 空态插画已彻底下线', () => {
  it('无论 illustration 传 true/false/不传，都不渲染 SVG，文案仍在', async () => {
    await render(React.createElement(EmptyState, { title: 'x' }));
    expect(document.body.textContent).toContain('x');
    expect(document.querySelector('svg')).toBeNull();
    await cleanup();
    await render(React.createElement(EmptyState, { title: 'x', illustration: true }));
    expect(document.querySelector('svg')).toBeNull();
    await cleanup();
    await render(React.createElement(EmptyState, { title: 'x', illustration: false }));
    expect(document.querySelector('svg')).toBeNull();
  });

  it('本地模组库空态不渲染插画', async () => {
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(document.body.textContent).toContain('本地模组库还是空的');
    expect(document.querySelector('svg')).toBeNull();
  });
});

describe('v25/R3 · 库搜索粘贴 ID 自动选中', () => {
  // 【v52/A7】粘贴 ID 只命中显示，不再调用 selectByIds 自动勾选。
  it('粘贴多个 ID 后不自动 selectByIds，且只展示命中模组', async () => {
    mocks.state.localMods = [
      makeMod('m1', 1915, 'Alpha'),
      makeMod('m2', 2400, 'Beta'),
      makeMod('m3', 9999, 'Gamma'),
    ];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    await typeInto(byLabel('搜索模组库') as HTMLInputElement, '1915, 2400');
    expect(mocks.state.librarySearch.query).toBe('1915, 2400');
    await wait(320);
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Alpha');
    expect(document.body.textContent).toContain('Beta');
    expect(document.body.textContent).not.toContain('Gamma');
  });

  it('普通关键词不走 ID 路径，不调用 selectByIds', async () => {
    mocks.state.localMods = [
      makeMod('m1', 1915, 'BusLocations'),
      makeMod('m2', 2400, 'Beta'),
    ];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    await typeInto(byLabel('搜索模组库') as HTMLInputElement, 'BusLocations');
    await wait(320);
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('BusLocations');
    expect(document.body.textContent).not.toContain('Beta');
  });

  // 【v52/A7】逐字符输入全程不触发 selectByIds，命中树只展示一次。
  it('逐字符输入同一 ID 集合全程不触发 selectByIds', async () => {
    mocks.state.localMods = [
      makeMod('m1', 1915, 'Alpha'),
      makeMod('m2', 2400, 'Beta'),
    ];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    const input = byLabel('搜索模组库') as HTMLInputElement;
    await typeInto(input, '1915');
    await typeInto(input, '1915,');
    await typeInto(input, '1915,2400');
    await wait(320);
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Alpha');
    expect(document.body.textContent).toContain('Beta');
  });
});
