// @vitest-environment jsdom
/**
 * 【v52/T04】重复报告记事本式新页：
 * ① ⋯ 与常驻卡两入口打开同一唯一页面；② 分组 / 序号 / 类型文案 / 路径分行；
 * ③ 「返回」只关页不清日志；④ 「清空报告」清日志并关页；⑤ 常驻卡仍恰好 1 份。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { DUPE_KIND_LABELS, type DedupeLogEntry } from '../src/types/dedupeLog';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => { version += 1; listeners.forEach((listener) => listener()); };
  const pushToast = vi.fn();
  const log: DedupeLogEntry[] = [
    {
      kind: 'uid', batchId: 'b1', timestamp: '2024-01-01T00:00:00Z',
      incoming: { name: 'A', version: '2', path: '前置/内容/A.zip!A/manifest.json' },
      existing: { name: 'A', version: '1', path: 'Mods/A/manifest.json' },
      hint: '唯一 ID 重复',
    },
    {
      kind: 'sameName', batchId: 'b1', timestamp: '2024-01-01T00:00:01Z',
      incoming: { name: 'B', version: '1', path: '前置/B.zip!B/manifest.json' },
      existing: { name: 'B', version: '1', path: 'Mods/B/manifest.json' },
      hint: '名称重复',
    },
    {
      kind: 'folderKey', batchId: 'b2', timestamp: '2024-01-02T00:00:00Z',
      incoming: { name: 'C', version: '1', path: '前置/C/manifest.json' },
      existing: { name: 'C', version: '1', path: 'Mods/C/manifest.json' },
      hint: '文件夹重复',
    },
  ];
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
    dedupeLog: log as DedupeLogEntry[],
    fmNav: {
      path: [] as Array<{ modId: string; nodeId: string | null }>,
      returnPath: null as Array<{ modId: string; nodeId: string | null }> | null,
      scrollY: 0,
    },
    fmSelectedNodeKeys: [] as string[], fmClipboard: null as unknown,
  };
  const actions = {
    setLibraryQuery: vi.fn(), setLibrarySort: vi.fn(), selectByIds: vi.fn(),
    clearPackSelection: vi.fn(), clearDedupeLog: vi.fn(() => { state.dedupeLog = []; bump(); }),
    clearParseIssues: vi.fn(), clearLocalLibrary: vi.fn(), exportLibrary: vi.fn(),
    copyOutdatedIds: vi.fn(async () => undefined), setFolderExpandMode: vi.fn(),
    toggleFolderExpand: vi.fn(), setFolderCheck: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    setSearchScrollY: vi.fn(), setLibraryScrollY: vi.fn(), fmNavigate: vi.fn(),
    fmToggleSelect: vi.fn(), fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
  };
  return {
    state, actions, pushToast, log, bump,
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

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function page(): HTMLElement | null {
  return document.querySelector('[aria-label="重复报告浏览"]');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.dedupeLog = [...mocks.log];
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = { path: [], returnPath: null, scrollY: 0 };
});
afterEach(async () => {
  await cleanup();
  vi.clearAllMocks();
});

describe('v52 · 重复报告两入口统一', () => {
  it('⑤ 【v54/A2】常驻卡已移除（0 份），⋯ 菜单入口保留，新页尚未打开', async () => {
    await render();
    // v54/T04：常驻卡删除，页面重复报告提示去除，只留 ⋯ 菜单入口。
    expect(document.querySelectorAll('[aria-label="重复报告"]')).toHaveLength(0);
    await click(byLabel('更多操作'));
    expect(document.querySelector('[role="menuitem"][aria-label="重复报告"]')).toBeTruthy();
    expect(page()).toBeNull();
  });

  it('① ⋯ 菜单入口打开唯一全屏页；② 分组 / 序号 / 文案 / 路径分行可见', async () => {
    await render();
    await click(byLabel('更多操作'));
    const menuItem = document.querySelector('[role="menuitem"][aria-label="重复报告"]')!;
    expect(menuItem).toBeTruthy();
    await click(menuItem);
    expect(document.querySelectorAll('[aria-label="重复报告浏览"]')).toHaveLength(1);
    const text = page()!.textContent ?? '';
    expect(text).toContain('共 3 处');
    expect(text).toContain('批次 b1');
    expect(text).toContain('批次 b2');
    expect(text).toContain(DUPE_KIND_LABELS.uid);
    expect(text).toContain('1. ');
    expect(text).toContain('前置/内容/A.zip!A/manifest.json');
    expect(text).toContain('Mods/A/manifest.json');
    // 两侧路径各自一行，均 break-all
    expect(page()!.querySelectorAll('p.break-all.font-mono').length).toBeGreaterThanOrEqual(2);
  });

  it('① 【v54/A2】⋯ 菜单「重复报告」打开唯一页面（常驻卡已移除）', async () => {
    await render();
    await click(byLabel('更多操作'));
    await click(document.querySelector('[role="menuitem"][aria-label="重复报告"]')!);
    expect(document.querySelectorAll('[aria-label="重复报告浏览"]')).toHaveLength(1);
    // 打开页面后 ⋯ 入口仍唯一；常驻卡 0 份。
    expect(document.querySelectorAll('[aria-label="重复报告"]')).toHaveLength(0);
  });
});

describe('v52 · 报告语义三分', () => {
  it('③ 【v54/A2】「返回」只关页，不清 dedupeLog', async () => {
    await render();
    await click(byLabel('更多操作'));
    await click(document.querySelector('[role="menuitem"][aria-label="重复报告"]')!);
    await click(byLabel('关闭重复报告页面'));
    expect(page()).toBeNull();
    expect(mocks.actions.clearDedupeLog).not.toHaveBeenCalled();
    expect(mocks.state.dedupeLog).toHaveLength(3);
  });

  it('④ 【v54/A2】「清空报告」清日志并关页', async () => {
    await render();
    await click(byLabel('更多操作'));
    await click(document.querySelector('[role="menuitem"][aria-label="重复报告"]')!);
    await click(byLabel('清空重复报告'));
    expect(page()).toBeNull();
    expect(mocks.actions.clearDedupeLog).toHaveBeenCalledTimes(1);
    expect(mocks.state.dedupeLog).toEqual([]);
  });
});
