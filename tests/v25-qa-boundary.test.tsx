// @vitest-environment jsdom
/**
 * 严过关（QA）独立边界回归 —— v25 三处增量改动。
 * 聚焦 v25-features.test.tsx 未覆盖的边界：
 *  - 真实「逐字符」输入下的防抖去重（现测试为整值分段赋值，非逐字符）；
 *  - 纯空格分隔的多 ID（"1915 2400"，无逗号/换行）；
 *  - 普通关键词 / 单个纯数字不进入 ID 路径；
 *  - folderBackground 在 depth=0~5/溢出/负数/NaN 的取值，以及文字色仍走 --app-text；
 *  - EmptyState 插画按调用点契约：下载页、搜索页、本地库、浏览页四处全部关闭。
 * 本文件只新增测试，不改动任何业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FolderTreeNodeRow from '../src/components/workspace/FolderTreeNodeRow';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import { buildFolderTree } from '../src/utils/folderTree';
import { parseIdListQuery, searchLibrary } from '../src/utils/librarySearch';
import type { AppState } from '../src/types/domain';
import type { FolderTreeUiState, LocalMod, SortMode } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const pushToast = vi.fn();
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
    state, actions, pushToast, bump,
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
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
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
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => {
  await cleanup();
});

describe('QA 边界 · parseIdListQuery 纯函数', () => {
  it('纯空格分隔的两个 ID 也判定为 ID 列表（无逗号/换行）', () => {
    expect(parseIdListQuery('1915 2400')).toEqual([1915, 2400]);
    expect(parseIdListQuery('2400   1915')).toEqual([1915, 2400]);
  });

  it('单个纯数字不误判为 ID 列表，原有 searchLibrary 数字关键词命中保留', () => {
    expect(parseIdListQuery('239')).toBeNull();
    const mod = makeMod('m1', 1915, 'Alpha');
    mod.fileTree = [{
      nodeId: 'n1', name: '239_Bundle', kind: 'file', children: [], size: 1, mime: 'text/plain',
      data: new Blob([]),
    } as LocalMod['fileTree'][number]];
    expect(searchLibrary([mod], { query: '239' }).map((hit) => hit.id)).toEqual(['m1']);
  });

  it('普通关键词与含文字的混合输入均不判定为 ID 列表', () => {
    expect(parseIdListQuery('BusLocations')).toBeNull();
    expect(parseIdListQuery('Alpha 1915')).toBeNull();
    expect(parseIdListQuery('1915abc')).toBeNull();
  });
});

describe('QA 边界 · LibrarySearch 自动选中（v52/A8：副作用已移除）', () => {
  // 【v52/A8】逐字符输入全程不触发 selectByIds，命中树保持稳定展示。
  it('真·逐字符输入 "1915,2400" 全程不触发 selectByIds', async () => {
    mocks.state.localMods = [makeMod('m1', 1915, 'Alpha'), makeMod('m2', 2400, 'Beta')];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    const input = byLabel('搜索模组库') as HTMLInputElement;
    let value = '';
    for (const ch of '1915,2400') {
      value += ch;
      await typeInto(input, value);
    }
    await wait(320);
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Alpha');
    expect(document.body.textContent).toContain('Beta');
  });

  it('普通关键词 / 单个纯数字均不触发 selectByIds、不弹 toast', async () => {
    mocks.state.localMods = [makeMod('m1', 239, 'BusLocations')];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    const input = byLabel('搜索模组库') as HTMLInputElement;
    await typeInto(input, 'BusLocations');
    await wait(320);
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(mocks.pushToast).not.toHaveBeenCalled();
    await typeInto(input, '239');
    await wait(320);
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(mocks.pushToast).not.toHaveBeenCalled();
  });
});

describe('QA 边界 · 文件夹 depth 背景与文字色', () => {
  it('depth 0~5 取对应变量，溢出取最后一档（不循环），非法值回退 0；文字恒用 --app-text', async () => {
    const node = buildFolderTree([makeMod('m1', 1915, 'Alpha', 'Mods/②功能')]).roots[0];
    const cases: Array<[number, string]> = [
      [0, '--folder-bg-0'], [1, '--folder-bg-1'], [2, '--folder-bg-2'],
      [3, '--folder-bg-3'], [4, '--folder-bg-4'], [5, '--folder-bg-5'],
      [7, '--folder-bg-5'], [-2, '--folder-bg-0'], [Number.NaN, '--folder-bg-0'],
    ];
    for (const [depth, expectedVar] of cases) {
      await cleanup();
      await render(React.createElement(FolderTreeNodeRow, {
        node, depth, sort: 'name', checkedKeys: new Set<string>(),
        expandMode: 'none', expandedOverrides: {},
        onToggleCheck: vi.fn(), onToggleExpand: vi.fn(),
      }));
      const section = byLabel(`文件夹 ${node.name}`);
      const style = section.getAttribute('style') ?? '';
      expect(style, `depth=${depth} 应取 ${expectedVar}`).toContain(`background: var(${expectedVar})`);
      expect(style).toContain('color: var(--app-text)');
      expect(section.getAttribute('data-folder-depth')).toBe(String(depth));
    }
  });

  it('浅色/暗色两套 --app-text 与 --folder-bg-0~5 均有定义，层级背景不覆盖文字色', () => {
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf-8');
    const light = css.slice(css.indexOf(':root {'), css.indexOf(':root.dark'));
    const dark = css.slice(css.indexOf(':root.dark'));
    for (const scope of [light, dark]) {
      expect(scope).toContain('--app-text:');
      for (const level of [0, 1, 2, 3, 4, 5]) {
        expect(scope).toContain(`--folder-bg-${level}: linear-gradient`);
      }
    }
  });
});

describe('QA 边界 · EmptyState 调用点插画契约', () => {
  it('下载页、搜索页、本地库、浏览页四处 EmptyState 全部关闭插画', () => {
    const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf-8');
    const calls: Array<readonly [string, string]> = [
      ['src/App.tsx', '粘贴 ID，开始整理模组'],
      ['src/components/workspace/LibrarySearch.tsx', '没有匹配的模组，换个关键词试试'],
      ['src/components/workspace/LocalModLibrary.tsx', '本地模组库还是空的'],
      ['src/components/workspace/FileTreeExplorer.tsx', '此文件夹为空'],
    ];
    for (const [path, title] of calls) {
      const blocks = read(path).match(/<EmptyState\b[\s\S]*?\/>/g) ?? [];
      expect(blocks.length, `${path} 应存在 EmptyState 调用`).toBeGreaterThan(0);
      expect(
        blocks.some((block) => block.includes(title) && block.includes('illustration={false}')),
        `${path} 的「${title}」空态应关闭插画`,
      ).toBe(true);
    }
  });
});
