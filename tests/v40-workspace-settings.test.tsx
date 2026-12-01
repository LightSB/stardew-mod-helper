// @vitest-environment jsdom
/**
 * v40 · 三段独立工作区 + 两页导航回归：
 *  1. TabBar 两项顺序；下载页首屏 ApiKeyPanel；StatusBar 字体/主题按钮；
 *  2. 工作区三段：本地模组库 / 模组库搜索 / 打包所选；
 *  3. 搜索段关键词只裁剪显示，不写勾选；浏览标记 search，过滤词保留。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import StatusBar from '../src/components/StatusBar';
import TabBar from '../src/components/TabBar';
import WorkspacePanel from '../src/components/workspace/WorkspacePanel';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const state = {
    apiKey: '', keyStatus: 'unset' as 'unset' | 'valid', tier: 'standard' as const,
    userName: null as string | null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {},
    history: [], theme: 'light' as 'light' | 'dark', fontMode: 'system' as 'system' | 'custom',
    tab: 'download' as 'download' | 'workspace',
    localMods: [] as LocalMod[], selectedPackIds: [] as string[], selectedUpdateIds: [] as string[],
    librarySort: 'name' as const,
    folderTreeUi: { checkedFolderKeys: [] as string[], expandMode: 'all' as const, expandedOverrides: {} },
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [], uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
  };
  const actions = {
    setTab: vi.fn(), setFontMode: vi.fn(), setTheme: vi.fn(),
    setKey: vi.fn(), clearKey: vi.fn(), validate: vi.fn(async () => undefined),
    clearHistory: vi.fn(), clearLocalLibrary: vi.fn(),
    setIdsInput: vi.fn(), resolveMods: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn((query: string) => {
      state.librarySearch = { query };
      bump();
    }),
    selectByIds: vi.fn(),
    fmNavigate: vi.fn(),
    setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    openFolder: vi.fn(), closeFolder: vi.fn(), navigateInto: vi.fn(), navigateUp: vi.fn(),
    uploadFolderZip: vi.fn(async () => undefined), uploadSingleZips: vi.fn(async () => undefined),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), clearPackSelection: vi.fn(),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(),
    toggleModSelect: vi.fn(), setModSelect: vi.fn(), copySelectedModLinks: vi.fn(async () => undefined),
    copyOutdatedIds: vi.fn(async () => undefined), goOutdatedToDownload: vi.fn(async () => undefined),
    toggleUpdateSelect: vi.fn(), setUpdateSelect: vi.fn(), setLibrarySort: vi.fn(),
    setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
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

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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
  await act(async () => { (element as HTMLElement).click(); });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function makeMod(id: string, name: string): LocalMod {
  return {
    id, name, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915], fileTree: [], fileCount: 1,
    totalSize: 1024, rootFolder: name, groupPath: 'Mods', source: 'folder-zip',
    uniqueId: id, updateStatus: 'latest', updateInfo: null, checkError: '', note: '',
    degraded: false, lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.state.tab = 'download';
  mocks.state.keyStatus = 'unset';
  mocks.state.theme = 'light';
  mocks.state.fontMode = 'system';
  mocks.state.localMods = [makeMod('m1', 'Alpha'), makeMod('m2', 'Beta')];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'all', expandedOverrides: {},
  };
  mocks.state.librarySearch = { query: '' };
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => { await cleanup(); });

describe('v40 · 两页导航与下载页密钥卡片', () => {
  it('主导航顺序为 下载 / 工作区，默认状态仍可渲染', async () => {
    await render(React.createElement(TabBar));
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      '切换到下载', '切换到工作区',
    ]);
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      '下载', '工作区',
    ]);
    await click(tabs[1]);
    expect(mocks.actions.setTab).toHaveBeenCalledWith('workspace');
  });

  it('下载页首屏直接渲染 ApiKeyPanel，无只读密钥条/设置跳转', async () => {
    mocks.state.keyStatus = 'valid';
    await render(React.createElement(App));
    expect(document.body.textContent).toContain('N 网 API Key');
    expect(document.body.textContent).not.toContain('密钥未配置或校验失败 · 前往设置');
    expect(document.querySelector('[aria-label="前往设置配置密钥"]')).toBeNull();
    expect(mocks.actions.setTab).not.toHaveBeenCalled();
  });

  it('StatusBar 保留标题、字体「文」与主题按钮，无密钥胶囊', async () => {
    mocks.state.keyStatus = 'valid';
    await render(React.createElement(StatusBar));
    expect(document.body.textContent).toContain('星露谷模组下载助手');
    expect(byLabel('切换到犬神志字体')).toBeTruthy();
    expect(byLabel('切换到深色主题')).toBeTruthy();
    expect(document.querySelector('[aria-label^="密钥状态"]')).toBeNull();
    await click(byLabel('切换到犬神志字体'));
    expect(mocks.actions.setFontMode).toHaveBeenCalledWith('custom');
    await click(byLabel('切换到深色主题'));
    expect(mocks.actions.setTheme).toHaveBeenCalledWith('dark');
    expect(mocks.actions.setTab).not.toHaveBeenCalled();
  });
});

describe('v40 · 统一文件管理器工作区（v45 三段收敛）', () => {
  it('工作区为单一文件管理器；「打包所选」由工具栏唤起独立浮层', async () => {
    await render(React.createElement(WorkspacePanel));
    expect(document.querySelector('[aria-label="文件管理器"]')).toBeTruthy();
    expect(byLabel('搜索模组库')).toBeTruthy();
    expect(document.querySelector('[aria-label="工作区分段"]')).toBeNull();

    const packButton = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '打包所选',
    );
    expect(packButton).toBeTruthy();
    await click(packButton!);
    expect(document.querySelector('[aria-label="打包所选浮层"]')).toBeTruthy();
  });

  it('关键词只裁剪显示，不写勾选、不触发多 ID 自动选中', async () => {
    await render(React.createElement(WorkspacePanel));

    const input = byLabel('搜索模组库') as HTMLInputElement;
    await typeInto(input, 'Alpha');
    expect(document.body.textContent).not.toContain('Beta');
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(mocks.state.selectedPackIds).toEqual([]);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual([]);
    expect(mocks.state.selectedUpdateIds).toEqual([]);
  });

  it('【v54/A4】搜索结果进入浏览：导航后退出搜索态，过滤词清空（Q3）', async () => {
    await act(async () => {
      mocks.actions.setLibraryQuery('Alpha');
    });
    await render(React.createElement(WorkspacePanel));

    const expand = document.querySelector('[aria-label^="展开 "]') as HTMLElement;
    if (expand) await click(expand);
    const browse = document.querySelector('[aria-label^="浏览 "]') as HTMLElement;
    expect(browse).not.toBeNull();
    await click(browse);
    // fmNavigate 目标断言零改；Q3 追加清 query 期望（导航即退出搜索态）。
    expect(mocks.actions.fmNavigate).toHaveBeenCalledWith([{ modId: 'm1', nodeId: null }]);
    expect(mocks.actions.setLibraryQuery).toHaveBeenCalledWith('');
    expect(mocks.state.librarySearch.query).toBe('');
  });
});
