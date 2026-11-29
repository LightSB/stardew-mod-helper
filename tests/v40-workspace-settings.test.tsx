// @vitest-environment jsdom
/**
 * v40 · 合并工作区 + 三页导航 + 设置页回归：
 *  1. TabBar 三项顺序；下载页只读密钥条文案与跳转；
 *  2. 设置页外观/密钥/数据管理/关于分组，导出格式偏好落盘；
 *  3. 工作区两段，搜索框内嵌模组库；关键词只裁剪显示，多 ID 才自动选中；
 *  4. 过滤态浏览标记 search，关闭后原过滤词保留。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import SettingsPanel from '../src/components/SettingsPanel';
import StatusBar from '../src/components/StatusBar';
import TabBar from '../src/components/TabBar';
import WorkspacePanel from '../src/components/workspace/WorkspacePanel';
import { APP_CONFIG } from '../src/config';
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
    tab: 'download' as 'download' | 'workspace' | 'settings',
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

describe('v40 · 三页导航与下载页只读密钥条', () => {
  it('主导航顺序为 下载 / 工作区 / 设置，默认状态仍可渲染', async () => {
    await render(React.createElement(TabBar));
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      '切换到下载', '切换到工作区', '切换到设置',
    ]);
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      '下载', '工作区', '设置',
    ]);
    await click(tabs[2]);
    expect(mocks.actions.setTab).toHaveBeenCalledWith('settings');
  });

  it('下载页只读条文案逐字固定，点击只跳设置不写存储/不校验', async () => {
    mocks.state.keyStatus = 'valid';
    await render(React.createElement(App));
    expect(document.body.textContent).toContain('密钥已就绪');
    expect(document.body.textContent).not.toContain('N 网 API Key');
    await click(byLabel('前往设置配置密钥'));
    expect(mocks.actions.setTab).toHaveBeenCalledWith('settings');
    expect(mocks.actions.setKey).not.toHaveBeenCalled();
    expect(mocks.actions.validate).not.toHaveBeenCalled();
    await cleanup();

    mocks.state.keyStatus = 'unset';
    await render(React.createElement(App));
    expect(document.body.textContent).toContain('密钥未配置或校验失败 · 前往设置');
  });

  it('状态栏保留标题与只读徽标，点击进设置', async () => {
    mocks.state.keyStatus = 'valid';
    await render(React.createElement(StatusBar));
    expect(document.body.textContent).toContain('星露谷模组下载助手');
    const badge = byLabel('密钥状态：密钥已验证，前往设置');
    await click(badge);
    expect(mocks.actions.setTab).toHaveBeenCalledWith('settings');
  });
});

describe('v40 · 设置页分组', () => {
  it('外观/密钥/数据管理/关于齐全，偏好写入 localStorage，清空入口复用原 actions', async () => {
    await render(React.createElement(SettingsPanel));
    for (const title of ['外观', '账户与密钥', '数据管理', '关于']) {
      expect(document.querySelector(`[aria-label="${title}"]`)).not.toBeNull();
    }
    expect(document.body.textContent).toContain('N 网 API Key');
    expect(document.body.textContent).toContain(`版本 ${APP_CONFIG.applicationVersion}`);
    expect(document.body.textContent).toContain('不会上传到任何服务器');

    await click(byLabel('切换到犬神志字体'));
    expect(mocks.actions.setFontMode).toHaveBeenCalledWith('custom');
    await click(byLabel('切换到深色主题'));
    expect(mocks.actions.setTheme).toHaveBeenCalledWith('dark');
    await click(byLabel('默认导出格式 JSON'));
    expect(JSON.parse(localStorage.getItem(APP_CONFIG.storageKeys.libraryExportFormat) ?? 'null'))
      .toBe('json');
    await click(byLabel('清空下载历史'));
    expect(mocks.actions.clearHistory).toHaveBeenCalledTimes(1);
    await click(byLabel('清空本地库'));
    expect(mocks.actions.clearLocalLibrary).toHaveBeenCalledTimes(1);
  });
});

describe('v40 · 合并工作区：过滤只裁剪显示', () => {
  it('两段导航 + 顶部过滤框；关键词不写勾选，多 ID 不在此测试触发', async () => {
    await render(React.createElement(WorkspacePanel));
    const segmentTabs = Array.from(document.querySelectorAll('[aria-label="工作区分段"] [role="tab"]'));
    expect(segmentTabs.map((tab) => tab.textContent?.trim())).toEqual(['模组库', '打包所选']);
    expect(segmentTabs.map((tab) => tab.textContent?.trim())).not.toContain('模组库搜索');

    const input = byLabel('搜索模组库') as HTMLInputElement;
    await typeInto(input, 'Alpha');
    expect(document.body.textContent).toContain('Alpha');
    expect(document.body.textContent).not.toContain('Beta');
    expect(mocks.actions.selectByIds).not.toHaveBeenCalled();
    expect(mocks.state.selectedPackIds).toEqual([]);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual([]);
    expect(mocks.state.selectedUpdateIds).toEqual([]);

    await click(byLabel('清空搜索'));
    expect(mocks.state.librarySearch.query).toBe('');
    expect(document.body.textContent).toContain('Beta');
  });

  it('过滤态进入浏览标记 search，过滤词保持原样', async () => {
    await act(async () => {
      mocks.actions.setLibraryQuery('Alpha');
    });
    await render(React.createElement(WorkspacePanel));
    await click(byLabel('进入浏览 Alpha'));
    expect(mocks.actions.openFolder).toHaveBeenCalledWith('m1', 'search');
    expect(mocks.state.librarySearch.query).toBe('Alpha');
  });
});
