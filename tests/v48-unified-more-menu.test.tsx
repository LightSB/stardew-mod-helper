// @vitest-environment jsdom
/**
 * v48/T02+T03 · 右上角 ⋯ 统一菜单：唯一入口、旧两处条目齐全、外锚定位/关闭/不吞点击、
 * 底部常态 7 格、切页与搜索态自动关面板。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => { version += 1; listeners.forEach((listener) => listener()); };
  const state = {
    apiKey: '', keyStatus: 'valid' as const, tier: 'standard' as const,
    userName: null as string | null, keyMessage: '', idsInput: '', mods: [],
    loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {}, history: [],
    theme: 'light' as const, fontMode: 'system' as const, tab: 'workspace' as const,
    localMods: [] as LocalMod[], selectedPackIds: [] as string[], selectedUpdateIds: [] as string[],
    librarySort: 'name' as const,
    folderTreeUi: { checkedFolderKeys: [] as string[], expandMode: 'default' as const, expandedOverrides: {} },
    librarySearch: { query: '' }, explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[], uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [], dedupeLog: [],
    fmNav: { path: [] as Array<{ modId: string; nodeId: string | null }>, returnPath: null as unknown, scrollY: 0 },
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
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), clearPackSelection: vi.fn(),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined), toggleUpdateSelect: vi.fn(),
    setUpdateSelect: vi.fn(), setLibrarySort: vi.fn(), setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
    clearDedupeLog: vi.fn(),
    fmToggleSelect: vi.fn((key: string, selected: boolean) => {
      state.fmSelectedNodeKeys = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, key]))
        : state.fmSelectedNodeKeys.filter((item) => item !== key);
      bump();
    }),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      state.fmSelectedNodeKeys = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, ...keys]))
        : state.fmSelectedNodeKeys.filter((item) => !keys.includes(item));
      bump();
    }),
    clearFMSelection: vi.fn(() => { state.fmSelectedNodeKeys = []; bump(); }),
    fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
  };
  return {
    state, actions, bump,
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

const pushToast = vi.fn();
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast, toasts: [], dismissToast: vi.fn() }) };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const onGoPack = vi.fn();

async function render(): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(React.createElement(FileManagerPage, { onGoPack })); });
}

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  document.body.style.overflow = '';
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function allByLabel(label: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(`[aria-label="${label}"]`)) as HTMLElement[];
}

function makeMod(): LocalMod {
  const d1: FSTreeNode = {
    nodeId: 'd1', name: 'Docs', kind: 'dir',
    children: [{ nodeId: 'f1', name: 'notes.txt', kind: 'file', children: [], data: new Blob(['x']), size: 1, mime: 'text/plain' }],
    size: 1,
  };
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915], fileTree: [d1],
    fileCount: 1, totalSize: 1024, rootFolder: 'AlphaMod', groupPath: 'Mods', source: 'folder-zip',
    uniqueId: 'alpha', updateStatus: 'latest', updateInfo: null, checkError: '', note: '',
    degraded: false, lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  pushToast.mockClear();
  document.body.style.overflow = '';
  mocks.state.localMods = [makeMod()];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.librarySearch = { query: '' };
  mocks.state.tab = 'workspace';
  mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: [], scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.lastParseIssues = [];
  mocks.state.dedupeLog = [];
});

afterEach(async () => { await cleanup(); });

describe('v48/T02 · ⋯ 是唯一入口', () => {
  it('FM 页面只有一个「更多操作」触发器；横条 fm-more-anchor 已删除', async () => {
    await render();
    expect(allByLabel('更多操作').length).toBe(1);
    expect(byLabel('更多操作').getAttribute('aria-expanded')).toBe('false');
    expect(byLabel('更多操作').getAttribute('aria-haspopup')).toBe('menu');
    expect(byLabel('更多操作').getAttribute('aria-controls')).toBe('fm-more-panel');
    expect(document.querySelector('.fm-more-anchor')).toBeNull();
  });

  it('一次点击展开唯一面板，旧两处全部条目都可达，面板 z-50 且无遮罩', async () => {
    await render();
    await click(byLabel('更多操作'));
    const panel = document.querySelector('[data-testid="fm-more-panel"]');
    expect(panel).toBeTruthy();
    expect(document.querySelectorAll('[role="menu"][aria-label="更多操作菜单"]').length).toBe(1);
    expect(panel!.className).toContain('z-50');
    expect(document.querySelector('.modal-mask')).toBeNull();
    expect(byLabel('更多操作').getAttribute('aria-expanded')).toBe('true');
    for (const label of [
      '检查更新', '关闭浏览', '添加文件', '新建文件夹',
      '检测全部', '检测所选', '复制待更新 ID', '重复报告',
      '导出格式 MD', '导出格式 JSON', '导出格式 CSV',
    ]) {
      expect(byLabel(label), `菜单条目 ${label}`).toBeTruthy();
    }
    // 【v56/BugFix】「全部展开 / 全部折叠」入口已移除；底层 expandMode 能力保留。
    expect(document.querySelector('[aria-label="全部展开"]')).toBeNull();
    expect(document.querySelector('[aria-label="全部折叠"]')).toBeNull();
    expect(panel!.textContent).not.toContain('全部展开');
    expect(panel!.textContent).not.toContain('全部折叠');
    // 【v52/A4】「按 ID 勾选」行已移除；其余 5 项沿用旧 MenuRow 纯文案契约逐条核验。
    for (const title of [
      '排序切换', '导出清单', '清空本地库', '批量追加名称后缀', '只改勾选模组名称',
    ]) {
      expect(panel!.textContent, `菜单条目 ${title}`).toContain(title);
    }
  });

  it('⋯ 可关闭且不双翻转；点面板外与 Escape 均关闭并恢复 body overflow', async () => {
    await render();
    const more = byLabel('更多操作');
    await click(more);
    expect(document.body.style.overflow).toBe('hidden');
    await click(more);
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');

    await click(more);
    await act(async () => { document.body.click(); });
    await flush();
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');

    await click(more);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('锚点 rect 定位夹紧到安全区与视口，swipe 关闭后不吞点击', async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 667 });
    try {
      await render();
      const more = byLabel('更多操作');
      more.getBoundingClientRect = () => ({
        top: 620, bottom: 660, left: 300, right: 340, width: 40, height: 40,
        x: 300, y: 620, toJSON: () => ({}),
      });
      await click(more);
      const panel = document.querySelector('[data-testid="fm-more-panel"]') as HTMLElement;
      expect(panel).toBeTruthy();
      expect(Number.parseFloat(panel.style.top)).toBeGreaterThanOrEqual(56);
      const left = Number.parseFloat(panel.style.left);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left).toBeLessThanOrEqual(375 - 256 - 8);

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      await flush();
      mocks.actions.fmNavigate.mockClear();
      await click(byLabel('进入文件夹 Docs'));
      expect(mocks.actions.fmNavigate).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
    }
  });

  it('切 tab / 搜索态变化自动卸载面板', async () => {
    await render();
    await click(byLabel('更多操作'));
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeTruthy();
    await act(async () => { mocks.state.tab = 'download'; mocks.bump(); await Promise.resolve(); });
    await flush();
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();

    await click(byLabel('更多操作'));
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeTruthy();
    await act(async () => {
      mocks.state.librarySearch = { query: 'alpha' };
      mocks.bump();
      await Promise.resolve();
    });
    await flush();
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();
  });

  it('菜单内「检查更新」派发真实事件后关闭面板', async () => {
    await render();
    await click(byLabel('更多操作'));
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    await click(byLabel('检查更新'));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'sdmh:check-update' }));
    expect(pushToast).toHaveBeenCalledWith('正在检查更新…', 'info');
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();
    dispatch.mockRestore();
  });
});

describe('v48/T03 · 底部任务栏收敛', () => {
  // 【v56/BugFix】常态栏 5 格（去粘贴/删除）；多选栏 4 格（去复制/剪切/移动/删除）。
  it('常态 5 格均分，多选态 7 格（恢复删除/移动/重命名），复制/剪切仍不渲染', async () => {
    await render();
    const bar = document.querySelector('.fm-task-bar')!;
    expect(bar.getAttribute('aria-label')).toBe('文件管理任务栏');
    expect(bar.querySelectorAll('button').length).toBe(5);
    expect(bar.textContent).not.toContain('更多操作');
    for (const label of ['粘贴到此处', '删除']) {
      expect(bar.querySelector(`[aria-label="${label}"]`), `常态栏不应有 ${label}`).toBeNull();
    }

    await click(allByLabel('选择')[allByLabel('选择').length - 1]);
    await flush();
    const multiBar = document.querySelector('.fm-task-bar')!;
    expect(multiBar.getAttribute('aria-label')).toBe('文件管理多选任务栏');
    expect(multiBar.querySelectorAll('button').length).toBe(7);
    expect(multiBar.querySelector('[aria-label="删除"]')).toBeTruthy();
    expect(multiBar.querySelector('[aria-label="移动"]')).toBeTruthy();
    expect(multiBar.querySelector('[aria-label="重命名"]')).toBeTruthy();
    for (const label of ['复制', '剪切']) {
      expect(multiBar.querySelector(`[aria-label="${label}"]`), `多选栏不应有 ${label}`).toBeNull();
    }
  });
});
