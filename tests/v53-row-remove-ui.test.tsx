// @vitest-environment jsdom
/**
 * v53/T03+T04 · 行内左滑移除 UI：露出 / 确认 / 取消 / 合成目录 / 文件行 /
 * 纵向滚动 / 边缘返回 / 长按隔离 / 手势禁用；并锁住 REMOVE_LOCAL_MOD 既有清理语义。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { createWorkspaceInitialState, workspaceReducer } from '../src/hooks/workspaceReducer';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod, VirtualNode } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const gestureMocks = vi.hoisted(() => ({ options: null as unknown, value: null as unknown }));
vi.mock('../src/hooks/useFMGesture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useFMGesture')>();
  return {
    ...actual,
    default: (options: unknown) => {
      gestureMocks.options = options;
      const value = actual.default(options as Parameters<typeof actual.default>[0]);
      gestureMocks.value = value;
      return value;
    },
  };
});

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
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0,
    lastParseIssues: [], dedupeLog: [],
    fmNav: {
      path: [] as Array<{ modId: string; nodeId: string | null }>,
      returnPath: [] as Array<{ modId: string; nodeId: string | null }>,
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
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), clearPackSelection: vi.fn(),
    removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined), toggleUpdateSelect: vi.fn(), setUpdateSelect: vi.fn(),
    setLibrarySort: vi.fn(), setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
    clearDedupeLog: vi.fn(),
    fmToggleSelect: vi.fn(), setFMSelection: vi.fn(), clearFMSelection: vi.fn(),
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
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }) };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(): LocalMod {
  const deep: FSTreeNode = {
    nodeId: 'd2', name: 'Deep', kind: 'dir', size: 0,
    children: [{ nodeId: 'f2', name: 'inner.txt', kind: 'file', children: [], data: new Blob(['x']), size: 1 }],
  };
  const notes: FSTreeNode = {
    nodeId: 'f1', name: 'note.txt', kind: 'file', children: [], data: new Blob(['n']), size: 1,
  };
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915],
    fileTree: [{ nodeId: 'd1', name: 'Docs', kind: 'dir', size: 0, children: [deep, notes] }],
    fileCount: 2, totalSize: 2, rootFolder: 'AlphaMod', source: 'folder-zip',
    uniqueId: 'alpha', updateStatus: 'latest', updateInfo: null, checkError: '',
    lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

async function renderPage(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(FileManagerPage, { onGoPack: vi.fn() }));
  });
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

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
  await flush();
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function touchEvent(type: string, touches: Array<{ clientX: number; clientY: number }>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: unknown[];
    changedTouches: unknown[];
  };
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  return event;
}

async function swipe(key: string, fromX: number, toX: number, fromY = 100, toY = 100): Promise<void> {
  const row = document.querySelector(`[data-fm-key="${key}"]`)!;
  await act(async () => { row.dispatchEvent(touchEvent('touchstart', [{ clientX: fromX, clientY: fromY }])); });
  await act(async () => { row.dispatchEvent(touchEvent('touchend', [{ clientX: toX, clientY: toY }])); });
  await flush();
}

function removeButton(key: string): HTMLElement | null {
  return document.querySelector(`[data-fm-key="${key}"] .fm-row-remove`);
}

interface GestureOptionsLike {
  enabled: boolean;
  onRowRemoveSwipe?: (node: VirtualNode) => void;
}

function options(): GestureOptionsLike {
  return gestureMocks.options as GestureOptionsLike;
}

beforeEach(() => {
  vi.clearAllMocks();
  gestureMocks.options = null;
  gestureMocks.value = null;
  mocks.pushToast = vi.fn();
  mocks.state.localMods = [makeMod()];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default' as const, expandedOverrides: {} };
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = {
    path: [{ modId: 'm1', nodeId: null }, { modId: 'm1', nodeId: 'd1' }],
    returnPath: [{ modId: 'm1', nodeId: null }],
    scrollY: 0,
  };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.dedupeLog = [];
  mocks.state.lastParseIssues = [];
});

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v53/T03+T04 · 行内左滑移除（v55/T01 已下线：不露抽屉、不打开、仅吞 click）', () => {
  it('① 文件夹行左滑：不露移除抽屉、不打开文件夹、不弹菜单', async () => {
    await renderPage();
    await swipe('m1::d2', 100, 30);
    expect(removeButton('m1::d2')).toBeNull();
    expect(document.querySelector('.fm-row-remove')).toBeNull();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-label="操作 Deep"]')).toBeNull();
  });

  it('② 左滑仅吞掉抬手 click：首次点行不开文件夹、零删除；再次点击恢复正常', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await renderPage();
    await swipe('m1::d2', 100, 30);
    await click(byLabel('进入文件夹 Deep'));
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
    expect(mocks.actions.removeLocalMod).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    // suppressClick 吞一次后复位，下一次主动点击正常打开。
    await click(byLabel('进入文件夹 Deep'));
    expect(mocks.actions.fmNavigate).toHaveBeenCalledTimes(1);
  });

  it('③ 左滑不触发任何删除流程（无 confirm、无 removeLocalMod、无抽屉）', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await renderPage();
    await swipe('m1::d2', 100, 30);
    await swipe('m1::f1', 100, 30);
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.actions.removeLocalMod).not.toHaveBeenCalled();
    expect(mocks.pushToast).not.toHaveBeenCalledWith('合成目录只读，无法移除模组', 'info');
    expect(document.querySelector('.fm-row-remove')).toBeNull();
  });

  it('④ 手势接口不再暴露 onRowRemoveSwipe：合成目录左滑无删除回调、无抽屉、无只读移除 toast', async () => {
    await renderPage();
    expect(options().onRowRemoveSwipe).toBeUndefined();
    const synthetic: VirtualNode = {
      ref: { modId: '__archive__', nodeId: 'a/b' },
      name: 'b', kind: 'dir', isMountPoint: false, isSynthetic: true, size: 0,
    };
    // 兼容旧调用形态：接口已移除该回调，?. 调用为 no-op。
    options().onRowRemoveSwipe?.(synthetic);
    await flush();
    expect(document.querySelector('.fm-row-remove')).toBeNull();
    expect(mocks.pushToast).not.toHaveBeenCalledWith('合成目录只读，无法移除模组', 'info');
    expect(mocks.actions.removeLocalMod).not.toHaveBeenCalled();
  });

  it('⑤ 文件行左滑无动作', async () => {
    await renderPage();
    await swipe('m1::f1', 100, 30);
    expect(document.querySelector('.fm-row-remove')).toBeNull();
    expect(mocks.actions.removeLocalMod).not.toHaveBeenCalled();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
  });

  it('⑥ 纵向滑动 >40px 不露出，走正常滚动', async () => {
    await renderPage();
    await swipe('m1::d2', 100, 90, 100, 150);
    expect(document.querySelector('.fm-row-remove')).toBeNull();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
  });

  it('⑦ 左边缘右滑仍返回上一层且不露出', async () => {
    await renderPage();
    await swipe('m1::d2', 15, 95);
    expect(mocks.actions.fmNavigate).toHaveBeenCalledWith([{ modId: 'm1', nodeId: null }]);
    expect(document.querySelector('.fm-row-remove')).toBeNull();
  });

  it('⑧ 【v57/BugFix】长按不弹菜单，手势禁用态仍不受影响', async () => {
    vi.useFakeTimers();
    await renderPage();
    const row = document.querySelector('[data-fm-key="m1::d2"]')!;
    await act(async () => { row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }])); });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    expect(document.querySelector('[aria-label="操作 Deep"]')).toBeNull();
    vi.useRealTimers();
  });

  it('⑨ 多选 / 搜索时手势禁用（长按菜单已移除，无菜单态）', async () => {
    await renderPage();
    expect(options().enabled).toBe(true);
    await click(byLabel('选择'));
    expect(options().enabled).toBe(false);
    await click(byLabel('完成'));
    await act(async () => { mocks.actions.setLibraryQuery('zzz'); });
    await flush();
    expect(options().enabled).toBe(false);
    await cleanup();

    vi.useFakeTimers();
    await renderPage();
    // 【v54/Q2 连带适配】搜索态优先：列表容器被隐藏（!searchMode 才渲染），
    // 无 [data-fm-key] 行可 touch——搜索态手势天然禁用。核心 enabled===false 断言保留。
    // （原测试假设"搜索态仍渲染文件行"，该假设被 Q2「搜索结果独占」主动推翻，非行为回归。）
    expect(document.querySelector('section.fm-list-section')).toBeNull();
    expect(document.querySelector('[data-fm-key="m1::d2"]')).toBeNull();
    expect(options().enabled).toBe(false);
  });

  it('⑩ 既有 REMOVE_LOCAL_MOD 的五套勾选 / 剪贴板 / 导航清理逐字照常', () => {
    const base = createWorkspaceInitialState();
    const seeded = {
      ...base,
      localMods: [makeMod()],
      selectedPackIds: ['m1'],
      selectedUpdateIds: ['m1'],
      checkingIds: ['m1'],
      explorer: { modId: 'm1', path: ['d1'] },
      fmSelectedNodeKeys: ['m1::d1', 'other::d9'],
      fmClipboard: { items: [{ modId: 'm1', nodeId: 'd1' }, { modId: 'other', nodeId: null }] },
      fmNav: { path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 12, view: 'archive' as const },
    };
    const next = workspaceReducer(seeded, { type: 'REMOVE_LOCAL_MOD', id: 'm1' });
    expect(next.localMods).toEqual([]);
    expect(next.selectedPackIds).toEqual([]);
    expect(next.selectedUpdateIds).toEqual([]);
    expect(next.checkingIds).toEqual([]);
    expect(next.explorer).toEqual({ modId: null, path: [] });
    expect(next.fmSelectedNodeKeys).toEqual(['other::d9']);
    expect(next.fmClipboard).toEqual({ items: [{ modId: 'other', nodeId: null }] });
    expect(next.fmNav).toEqual({ path: [], returnPath: null, scrollY: 12, view: 'archive' });
  });
});
