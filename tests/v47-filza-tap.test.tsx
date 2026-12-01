// @vitest-environment jsdom
/**
 * v47 · 彻底 Filza 化 + 点不动修复：
 * 旧按钮区清除 / 导入模态 / 报告常驻无双份 / ID 勾选跟随搜索展开 / 遮罩关闭 /
 * ⓘ 长按不双触发 / 勾选不冒泡 / disabled 可点 + toast / z-index 规范。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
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
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [] as unknown[], dedupeLog: [] as unknown[],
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
      const next = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, key]))
        : state.fmSelectedNodeKeys.filter((item) => item !== key);
      state.fmSelectedNodeKeys = next;
      bump();
    }),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      const next = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, ...keys]))
        : state.fmSelectedNodeKeys.filter((item) => !keys.includes(item));
      state.fmSelectedNodeKeys = next;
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

function touchEvent(type: string, touches: Array<{ clientX: number; clientY: number }>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: unknown[];
    changedTouches: unknown[];
  };
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  return event;
}

/** 【v57/BugFix】ⓘ 与长按菜单均已移除：helper 仅用于验证长按不弹面板。 */
async function longPressRow(key: string): Promise<void> {
  vi.useFakeTimers();
  const row = document.querySelector(`[data-fm-key="${key}"]`)!;
  await act(async () => { row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }])); });
  await act(async () => { vi.advanceTimersByTime(500); });
  await flush();
  vi.useRealTimers();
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
  mocks.state.localMods = [makeMod()];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: [], scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.lastParseIssues = [];
  mocks.state.dedupeLog = [];
});

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});

describe('v47 · 旧按钮区清除与导入模态', () => {
  it('旧 secondary-btn 整段不再渲染', async () => {
    await render();
    expect(document.querySelector('.fm-list-actions')).toBeNull();
    for (const label of ['+ 文件', '+ 文件夹', '添加文件到当前目录']) {
      expect(document.querySelector(`[aria-label="${label}"]`)).toBeNull();
    }
    expect(byLabel('返回上级目录')).toBeTruthy();
  });

  it('任务栏「上传」打开 Portal 导入模态，保留 UploadZone 文案与 testid；点空白关闭', async () => {
    await render();
    expect(document.querySelector('[data-testid="fm-import-dialog"]')).toBeNull();
    await click(allByLabel('上传')[0]);
    await flush();
    const dialog = document.querySelector('[data-testid="fm-import-dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.textContent).toContain('导入模组压缩包（可多选）');
    expect(document.querySelector('[data-testid="upload-primary-btn"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="upload-files-input"]')).toBeTruthy();
    await click(dialog!); // 点遮罩空白关闭
    await flush();
    expect(document.querySelector('[data-testid="fm-import-dialog"]')).toBeNull();
  });

  it('【v54/A3】报告常驻卡已移除（0 份）：解析失败明细仍常驻、无双份，模态开关不影响', async () => {
    mocks.state.lastParseIssues = [{ name: 'Bad', reason: '解析失败' }];
    mocks.state.dedupeLog = [{
      kind: 'uid', batchId: 'b1', timestamp: '2024-01-01T00:00:00Z',
      incoming: { name: 'A', version: '1', path: 'a.zip!A' },
      existing: { name: 'A', version: '1', path: 'b.zip!A' }, hint: '唯一 ID 重复',
    }];
    await render();
    expect(document.querySelectorAll('[aria-label="解析失败明细"]').length).toBe(1);
    // v54/T04：重复报告常驻卡删除，只留 ⋯ 菜单入口 → 常驻 0 份。
    expect(document.querySelectorAll('[aria-label="重复报告"]').length).toBe(0);
    await click(allByLabel('上传')[0]);
    await flush();
    expect(document.querySelectorAll('[aria-label="解析失败明细"]').length).toBe(1);
    expect(document.querySelectorAll('[aria-label="重复报告"]').length).toBe(0);
    await click(document.querySelector('[data-testid="fm-import-dialog"]')!);
    await flush();
    expect(document.querySelectorAll('[aria-label="解析失败明细"]').length).toBe(1);
    expect(document.querySelectorAll('[aria-label="重复报告"]').length).toBe(0);
  });
});

describe('v47 · 搜索面板（v52/A3：ID 勾选卡片恒不存在）', () => {
  it('卡片恒不出现；顶部「展开搜索」仍可展开并保留「收起搜索」锚点', async () => {
    await render();
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).toBeNull();
    await click(byLabel('展开搜索'));
    await flush();
    expect(byLabel('收起搜索')).toBeTruthy();
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).toBeNull();

    await cleanup();
    localStorage.setItem(APP_CONFIG.storageKeys.showIds, 'true');
    await render();
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).toBeNull();
    await click(byLabel('展开搜索'));
    await flush();
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).toBeNull();
  });
});

describe('v47 · 点不动 / 手势健壮性', () => {
  it('z-index 规范：TaskBar z-30、NavBar z-30，模态遮罩 z-50', async () => {
    await render();
    expect(document.querySelector('.fm-task-bar')!.className).toContain('z-30');
    expect(document.querySelector('.fm-nav-bar')!.className).toContain('z-30');
    await click(allByLabel('上传')[0]);
    await flush();
    expect(document.querySelector('.fm-import-modal')!.className).toContain('z-50');
  });

  it('【v57/BugFix】长按不弹菜单、无 z-50 遮罩，点空白不影响页面', async () => {
    vi.useFakeTimers();
    await render();
    const row = document.querySelector('[data-fm-key="m1::d1"]')!;
    await act(async () => { row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }])); });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();
    expect(document.querySelector('.fm-node-menu')).toBeNull();
    await click(document.body);
    await flush();
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();
    vi.useRealTimers();
  });

  it('【v57/BugFix】ⓘ 与长按菜单均已移除，长按 touch 不弹任何面板', async () => {
    await render();
    expect(document.querySelector('[aria-label^="信息 "]')).toBeNull();
    await longPressRow('m1::d1');
    expect(document.querySelectorAll('[aria-label="操作 Docs"]').length).toBe(0);
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(0);
  });

  it('勾选框 stopPropagation：勾选不打开文件夹', async () => {
    await render();
    await click(byLabel('选择'));
    mocks.actions.fmNavigate.mockClear();
    await click(byLabel('勾选 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledWith('m1::d1', true);
  });

  it('disabled 按钮仍可点并给出 toast，不吞事件（底栏粘贴已移除，改由压缩所选验证机制）', async () => {
    await render();
    expect(document.querySelector('.fm-task-bar [aria-label="粘贴到此处"]')).toBeNull();
    const compress = byLabel('压缩所选');
    expect(compress.getAttribute('aria-disabled')).toBe('true');
    await click(compress);
    expect(mocks.actions.fmCompress).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith('请先勾选要压缩的文件或文件夹', 'info');
  });

  it('更多操作内的「检查更新」派发真实检查事件', async () => {
    await render();
    // 【v48/T03 唯一适配】条目从常驻横条移入 ⋯ 面板，先展开再点击，断言目标逐字不变。
    await click(byLabel('更多操作'));
    expect(byLabel('检查更新')).toBeTruthy();
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    await click(byLabel('检查更新'));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'sdmh:check-update' }));
    expect(pushToast).toHaveBeenCalledWith('正在检查更新…', 'info');
    expect(document.querySelector('[data-testid="fm-more-panel"]')).toBeNull();
    dispatch.mockRestore();
  });
});
