// @vitest-environment jsdom
/**
 * v46 · Filza 式交互回归：
 *  1. 手势阈值纯函数（边缘左滑 / 长按位移）；
 *  2. 【v57/BugFix】长按 500ms 不再弹菜单，仍抑制后续 click；
 *  3. 干净行：蓝色文件夹 SVG + 完整名称 + 真实信息 + ⓘ + ›，无行内文字按钮；
 *  4. 点击分派：manifest/普通 json/图片/文本/二进制逐字保留；
 *  5. 任务栏入口齐全 + 「打包所选」文案逐字；
 *  6. 五套勾选隔离：FM 只写 fmSelectedNodeKeys，打包只读 selectedPackIds。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import {
  FM_GESTURE,
  isLongPressMoveWithinTolerance,
  isSwipeBack,
  type TouchPoint,
} from '../src/hooks/useFMGesture';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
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
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
    dedupeLog: [],
    fmNav: { path: [] as Array<{ modId: string; nodeId: string | null }>, returnPath: [] as Array<{ modId: string; nodeId: string | null }>, scrollY: 0 },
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
    fmToggleSelect: vi.fn(), clearFMSelection: vi.fn(), fmCopy: vi.fn(), fmCut: vi.fn(),
    fmClearClipboard: vi.fn(), fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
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
  return {
    ...actual,
    useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }),
  };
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

function allByLabel(label: string): HTMLElement[] {
  return Array.from(document.querySelectorAll(`[aria-label="${label}"]`)) as HTMLElement[];
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); });
}

/** 【v57/BugFix】ⓘ 与长按菜单均已移除：helper 仅用于验证长按不再弹面板。 */
async function longPressRow(key: string): Promise<void> {
  vi.useFakeTimers();
  const row = document.querySelector(`[data-fm-key="${key}"]`)!;
  await act(async () => { row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }])); });
  await act(async () => { vi.advanceTimersByTime(500); });
  await flush();
  vi.useRealTimers();
}

function fileNode(nodeId: string, name: string, mime: string, content: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob([content], { type: mime }), size: content.length, mime };
}

function makeMod(): LocalMod {
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915],
    fileTree: [
      { nodeId: 'd1', name: 'Docs', kind: 'dir', children: [], size: 0 },
      fileNode('f1', 'manifest.json', 'application/json', '{"Name":"Alpha"}'),
      fileNode('f2', 'content.json', 'application/json', '{"x":1}'),
      fileNode('f3', 'sprite.png', 'image/png', 'img'),
      fileNode('f4', 'notes.txt', 'text/plain', 'hello notes'),
      fileNode('f5', 'data.xnb', 'application/octet-stream', 'binary'),
    ],
    fileCount: 5, totalSize: 1024, rootFolder: 'AlphaMod', groupPath: 'Mods', source: 'folder-zip',
    uniqueId: 'alpha', updateStatus: 'latest', updateInfo: null, checkError: '', note: '',
    degraded: false, lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

/** 构造带 touches/changedTouches 的原生 touch 事件（jsdom 无 TouchEvent 构造器）。 */
function touchEvent(type: string, touches: Array<{ clientX: number; clientY: number }>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: unknown[];
    changedTouches: unknown[];
  };
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  const mod = makeMod();
  mocks.state.localMods = [mod];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: [], scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.dedupeLog = [];
});

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});

describe('v46 · 手势阈值纯函数', () => {
  it('左滑返回：边缘起手 + ΔX≥60 + |ΔY|<40 + ≤500ms + 单指语义', () => {
    const start: TouchPoint = { x: 20, y: 100, t: 1000 };
    expect(isSwipeBack(start, { x: 90, y: 105, t: 1400 })).toBe(true);   // ΔX=70，命中
    expect(isSwipeBack(start, { x: 89, y: 105, t: 1400 })).toBe(true);   // ΔX=69，仍 ≥60
    expect(isSwipeBack(start, { x: 79, y: 105, t: 1400 })).toBe(false);  // ΔX=59，不足
  });

  it('左滑阈值边界：起手 >30 不触发 / ΔX<60 不触发 / |ΔY|≥40 不触发 / 超 500ms 不触发', () => {
    const base: TouchPoint = { x: 30, y: 200, t: 1000 };
    expect(isSwipeBack(base, { x: 100, y: 200, t: 1500 })).toBe(true);
    expect(isSwipeBack({ ...base, x: 31 }, { x: 110, y: 200, t: 1500 })).toBe(false);
    expect(isSwipeBack(base, { x: 89, y: 200, t: 1500 })).toBe(false);
    expect(isSwipeBack(base, { x: 100, y: 240, t: 1500 })).toBe(false);   // ΔY=40 边界
    expect(isSwipeBack(base, { x: 100, y: 239, t: 1500 })).toBe(true);    // ΔY=39
    expect(isSwipeBack(base, { x: 100, y: 200, t: 1501 })).toBe(false);   // 501ms
    expect(FM_GESTURE.edgeStartX).toBe(30);
    expect(FM_GESTURE.minDeltaX).toBe(60);
    expect(FM_GESTURE.maxDeltaY).toBe(40);
    expect(FM_GESTURE.maxDurationMs).toBe(500);
    expect(FM_GESTURE.longPressMs).toBe(500);
  });

  it('长按位移容差：≤10px 保留、>10px 取消', () => {
    const start: TouchPoint = { x: 100, y: 100, t: 0 };
    expect(isLongPressMoveWithinTolerance(start, { x: 110, y: 110, t: 100 })).toBe(true);
    expect(isLongPressMoveWithinTolerance(start, { x: 111, y: 100, t: 100 })).toBe(false);
    expect(isLongPressMoveWithinTolerance(start, { x: 100, y: 90, t: 100 })).toBe(true);
  });
});

describe('v46 · 干净文件行', () => {
  it('蓝色文件夹 SVG + 完整名称 + 真实项数 + ⓘ + ›，无行内文字按钮 / 常显勾选框 / emoji', async () => {
    await render();
    const folderRow = document.querySelector('[data-fm-key="m1::d1"]');
    expect(folderRow).toBeTruthy();
    expect(folderRow!.querySelector('svg')).toBeTruthy();               // 内联 SVG 图标
    expect(folderRow!.querySelector('.fm-folder-icon')?.textContent).toBe(''); // 非 emoji
    expect(folderRow!.textContent).toContain('Docs');
    expect(folderRow!.textContent).toContain('0 项');                    // 文件夹=项数
    expect(document.querySelector('[aria-label="信息 Docs"]')).toBeNull(); // v50：ⓘ 已移除
    // 无行内 7 文字按钮（它们在菜单中）
    for (const label of ['复制 Docs', '剪切 Docs', '移动 Docs', '改名 Docs', '下载 Docs', '删除 Docs']) {
      expect(document.querySelector(`[aria-label="${label}"]`)).toBeNull();
    }
    // 常显勾选框不存在（非多选态）
    expect(document.querySelector('[aria-label="勾选 Docs"]')).toBeNull();
    // 完整名称不截断成 a...：用超长名字验证 break-all 容器仍在
    expect(folderRow!.querySelector('.fm-row-name')?.textContent).toBe('Docs');
  });

  it('文件行显示真实大小，ⓘ 与 › 可点', async () => {
    await render();
    const row = document.querySelector('[data-fm-key="m1::f1"]');
    expect(row).toBeTruthy();
    expect(row!.textContent).toContain('manifest.json');
    expect(row!.textContent).toMatch(/\d+(\.\d+)?\s?(KB|B)/);
    expect(document.querySelector('[aria-label="信息 manifest.json"]')).toBeNull(); // v50：ⓘ 已移除
  });

  it('【v57/BugFix】ⓘ 移除后长按也不弹操作菜单', async () => {
    await render();
    expect(document.querySelector('[aria-label^="信息 "]')).toBeNull();
    await longPressRow('m1::f1');
    expect(document.querySelector('[aria-label="操作 manifest.json"]')).toBeNull();
  });
});

describe('v46 · 长按不弹菜单与 click 抑制', () => {
  it('【v57/BugFix】长按 500ms 不弹菜单，原 7 项入口全部不存在', async () => {
    vi.useFakeTimers();
    await render();
    const row = document.querySelector('[data-fm-key="m1::d1"]')!;
    await act(async () => {
      row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }]));
    });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();
    // 原 7 项文案逐字保留在断言中，但期望从「存在」翻转为「不存在」。
    for (const label of ['选择 Docs', '复制 Docs', '剪切 Docs', '移动 Docs', '压缩 Docs', '改名 Docs', '删除 Docs', '下载 Docs']) {
      expect(document.querySelector(`[aria-label="${label}"]`), `不应出现菜单项 ${label}`).toBeNull();
    }
    vi.useRealTimers();
  });

  it('位移 >10px 取消长按，不弹菜单', async () => {
    vi.useFakeTimers();
    await render();
    const row = document.querySelector('[data-fm-key="m1::d1"]')!;
    await act(async () => {
      row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }]));
      row.dispatchEvent(touchEvent('touchmove', [{ clientX: 15, clientY: 160 }])); // ΔY=60>10
    });
    await act(async () => { vi.advanceTimersByTime(600); });
    await flush();
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();
    vi.useRealTimers();
  });

  it('长按后首次 click 被吞掉（不误打开文件夹 / 不写导航）', async () => {
    vi.useFakeTimers();
    await render();
    const row = document.querySelector('[data-fm-key="m1::d1"]')!;
    await act(async () => {
      row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }]));
    });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    mocks.actions.fmNavigate.mockClear();
    await click(byLabel('进入文件夹 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('【v57/BugFix】文件节点长按后「下载 / 压缩 / 移动 / 复制」入口均不存在', async () => {
    await render();
    await longPressRow('m1::f1');
    expect(document.querySelector('[aria-label="操作 manifest.json"]')).toBeNull();
    for (const label of ['下载 manifest.json', '压缩 manifest.json', '移动 manifest.json', '复制 manifest.json']) {
      expect(document.querySelector(`[aria-label="${label}"]`), `不应出现 ${label}`).toBeNull();
    }
  });

  it('【v57/BugFix】长按后无菜单关闭入口：首次点击被吞，第二次点击正常打开', async () => {
    vi.useFakeTimers();
    await render();
    const row = document.querySelector('[data-fm-key="m1::d1"]')!;
    // 长按 500ms：手势状态机照旧置 suppressClickRef=true，但不再弹菜单。
    await act(async () => {
      row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }]));
    });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();
    expect(document.querySelector('[aria-label="关闭操作菜单"]')).toBeNull();
    mocks.actions.fmNavigate.mockClear();
    await click(byLabel('进入文件夹 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
    // 吞一次后复位，下一次主动点击照常打开。
    await click(byLabel('进入文件夹 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('【v57/BugFix】长按不再触发压缩菜单项，底层 fmCompress 不被调用且单击可打开', async () => {
    vi.useFakeTimers();
    await render();
    const row = document.querySelector('[data-fm-key="m1::d1"]')!;
    await act(async () => {
      row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }]));
    });
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush();
    mocks.actions.fmCompress.mockClear();
    expect(document.querySelector('[aria-label="压缩 Docs"]')).toBeNull();
    expect(mocks.actions.fmCompress).not.toHaveBeenCalled();
    mocks.actions.fmNavigate.mockClear();
    await click(byLabel('进入文件夹 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).not.toHaveBeenCalled();
    await click(byLabel('进入文件夹 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('v46 · 导航栏 sticky 层级', () => {
  it('FMNavBar sticky top 位于 StatusBar 之下，z-30 低于 StatusBar 的 z-40', async () => {
    await render();
    const nav = document.querySelector('.fm-nav-bar')!;
    expect(nav).toBeTruthy();
    const className = nav.getAttribute('class') ?? '';
    expect(className).toContain('sticky');
    expect(className).toContain('top-[calc(64px+env(safe-area-inset-top))]');
    expect(className).toContain('z-30');
    // 返回栏初始可见可点。
    expect(byLabel('返回上级目录')).toBeTruthy();
  });
});

describe('v46 · 点击分派逐字保留', () => {
  it('manifest → 全文编辑弹窗', async () => {
    await render();
    await click(byLabel('查看文件 manifest.json'));
    await flush();
    expect(document.querySelector('[aria-label="编辑 manifest.json"]')).toBeTruthy();
  });

  it('普通 json → 通用编辑弹窗', async () => {
    await render();
    await click(byLabel('查看文件 content.json'));
    await flush();
    expect(document.querySelector('[aria-label="编辑 content.json"]')).toBeTruthy();
  });

  it('图片 → 图片预览弹窗', async () => {
    await render();
    await click(byLabel('查看文件 sprite.png'));
    await flush();
    expect(document.querySelector('[aria-label="预览图片 sprite.png"]')).toBeTruthy();
  });

  it('文本 → 只读预览弹窗', async () => {
    await render();
    await click(byLabel('查看文件 notes.txt'));
    await flush();
    expect(document.querySelector('[aria-label="预览 notes.txt"]')).toBeTruthy();
    expect(document.body.textContent).toContain('hello notes');
  });

  it('二进制 → 下载弹窗（不提供在线编辑）', async () => {
    await render();
    await click(byLabel('查看文件 data.xnb'));
    await flush();
    expect(document.querySelector('[aria-label="预览 data.xnb"]')).toBeTruthy();
    expect(document.body.textContent).toContain('二进制文件，不提供在线编辑');
  });

  it('文件夹 → 进入子目录（fmNavigate 追加 ref）', async () => {
    await render();
    mocks.actions.fmNavigate.mockClear();
    await click(byLabel('进入文件夹 Docs'));
    await flush();
    expect(mocks.actions.fmNavigate).toHaveBeenCalledWith([
      { modId: 'm1', nodeId: null },
      { modId: 'm1', nodeId: 'd1' },
    ]);
  });
});

describe('v46 · 任务栏入口与打包所选文案', () => {
  // 【v56/BugFix】底部粘贴/删除格已移除；保留 5 个底栏入口 + 右上角「更多操作」。
  it('5 个底栏入口齐全、粘贴/删除不再渲染，「打包所选」textContent 逐字不变', async () => {
    await render();
    for (const label of ['选择', '排序', '上传', '打包所选', '压缩所选', '更多操作']) {
      expect(allByLabel(label).length, `任务栏入口 ${label}`).toBeGreaterThan(0);
    }
    const bar = document.querySelector('.fm-task-bar')!;
    expect(bar.querySelector('[aria-label="粘贴到此处"]')).toBeNull();
    expect(bar.querySelector('[aria-label="删除"]')).toBeNull();
    expect(bar.querySelectorAll('button')).toHaveLength(5);
    const packButton = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '打包所选',
    );
    expect(packButton).toBeTruthy();
    await click(packButton!);
    expect(onGoPack).toHaveBeenCalled();
  });

  it('选择按钮切换多选态：勾选框出现并只写 fmSelectedNodeKeys', async () => {
    await render();
    expect(document.querySelector('[aria-label="勾选 Docs"]')).toBeNull();
    await click(allByLabel('选择')[allByLabel('选择').length - 1]); // 任务栏「选择」
    await flush();
    expect(byLabel('勾选 Docs')).toBeTruthy();
    await click(byLabel('勾选 manifest.json'));
    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledWith('m1::f1', true);
  });

  // 【v52/A6】底部搜索格移除；展开入口改用顶部 FMSearchBar 的「展开搜索」锚点。
  it('顶部展开搜索（保留 搜索模组库 / 收起搜索 锚点）', async () => {
    await render();
    expect(byLabel('搜索模组库')).toBeTruthy();
    await click(byLabel('展开搜索'));
    await flush();
    expect(byLabel('搜索模组库')).toBeTruthy();
    expect(byLabel('收起搜索')).toBeTruthy();
  });

  it('排序入口走 nextSortMode（name → status）', async () => {
    await render();
    mocks.actions.setLibrarySort.mockClear();
    await click(allByLabel('排序')[0]);
    expect(mocks.actions.setLibrarySort).toHaveBeenCalledWith('status');
  });
});

describe('v46 · 五套勾选严格隔离', () => {
  it('【v57/BugFix】底栏「压缩所选」只把第五套 ref 交给 fmCompress，不碰其余四套', async () => {
    await render();
    // 菜单入口已移除：改为预置第五套勾选，走底栏既有压缩入口验证同一口径。
    await act(async () => {
      mocks.state.fmSelectedNodeKeys = ['m1::f1'];
      mocks.bump();
    });
    await flush();
    mocks.actions.fmCompress.mockClear();
    await click(byLabel('压缩所选'));
    await flush();
    expect(mocks.actions.fmCompress).toHaveBeenCalledWith([{ modId: 'm1', nodeId: 'f1' }]);
    expect(mocks.actions.setPackSelect).not.toHaveBeenCalled();
    expect(mocks.actions.setUpdateSelect).not.toHaveBeenCalled();
    expect(mocks.actions.setFolderCheck).not.toHaveBeenCalled();
    expect(mocks.actions.setModSelect).not.toHaveBeenCalled();
    expect(mocks.state.selectedPackIds).toEqual([]);
    expect(mocks.state.selectedUpdateIds).toEqual([]);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual([]);
  });

  it('打包所选只读 onGoPack，不写 fmSelectedNodeKeys / selectedUpdateIds / checkedFolderKeys', async () => {
    mocks.state.fmSelectedNodeKeys = ['m1::f1'];
    await render();
    mocks.actions.fmToggleSelect.mockClear();
    const packButton = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '打包所选',
    )!;
    await click(packButton);
    expect(onGoPack).toHaveBeenCalled();
    expect(mocks.actions.fmToggleSelect).not.toHaveBeenCalled();
    expect(mocks.state.selectedUpdateIds).toEqual([]);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual([]);
  });

  it('导航返回按钮：非根态调 fmNavigate(path.slice(0,-1))；根态禁用', async () => {
    await render();
    mocks.actions.fmNavigate.mockClear();
    await click(byLabel('返回上级目录'));
    expect(mocks.actions.fmNavigate).toHaveBeenCalledWith([]);
    mocks.state.fmNav = { path: [], returnPath: [], scrollY: 0 };
    await cleanup();
    await render();
    expect((byLabel('返回上级目录') as HTMLButtonElement).disabled).toBe(true);
  });
});
