// @vitest-environment jsdom
/**
 * v21/T05 修正回归：
 * T01 reducer 三态隔离（selectedUpdateIds / selectedPackIds-UUID / mod:）与全局排序；
 * T02 action 层检测结果与复制填入；
 * T03 本地库 chip/高亮与 status 排序；
 * T04 ModCard 标题选中 + 悬浮菜单显示条件/关闭/定位 clamp；
 * T05 批量打开删除项静态检查。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FloatingSelectionMenu from '../src/components/FloatingSelectionMenu';
import LibraryActionsMenu from '../src/components/workspace/LibraryActionsMenu';
import LocalModCard from '../src/components/workspace/LocalModCard';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import ModCard from '../src/components/ModCard';
import { apiPath } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import {
  createWorkspaceInitialState,
  workspaceReducer,
} from '../src/hooks/workspaceReducer';
import { buildParsedMod } from '../src/services/modParser';
import type { AppState, PremiumTier } from '../src/types/domain';
import type { LocalMod, UpdateDetectionResult } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async (_key: string) => ({
    valid: true,
    tier: 'standard' as PremiumTier,
    userName: 'Tester',
    message: '密钥有效',
  })),
  fetchModInfo: vi.fn(async (id: number, _key: string) => ({
    mod_id: id,
    game_id: 1303,
    name: `Mod ${id}`,
    version: '1.0.0',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
    authors: [],
    summary: '',
    description: '',
    picture_url: null,
  })),
  fetchFiles: vi.fn(async (_id: number, _key: string) => [{
    file_id: 100,
    file_name: 'Alpha.zip',
    version: '1.0.0',
    category_name: 'Main Files',
    is_primary: true,
    size_kb: 10,
    uploaded_at: '2024-01-01T00:00:00Z',
  }]),
  fetchModImages: vi.fn(async (_id: number, _key: string, _gameId: number) => []),
  fetchGraphqlMod: vi.fn(async (_id: number, _gameId: number, _key: string) => null),
  fetchChineseTranslations: vi.fn(async (_query: string, _key: string, _count: number) => []),
  translateText: vi.fn(async (_text: string, _lang?: string) => ({
    text: '',
    sourceLang: 'en',
    targetLang: 'zh-CN',
    engine: 'mymemory',
  })),
  detectAllUpdates: vi.fn(
    async (
      mods: LocalMod[],
      _key: string,
      onResult: (id: string, result: UpdateDetectionResult) => void,
      _force?: boolean,
    ): Promise<Record<string, UpdateDetectionResult>> => {
      for (const mod of mods) {
        onResult(mod.id, {
          status: mod.updateStatus === 'outdated' ? 'outdated' : 'latest',
          updateInfo: null,
          checkError: '',
          note: '',
          degraded: false,
        });
      }
      return {};
    },
  ),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  saveMod: vi.fn(async (_mod: LocalMod) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
}));

vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return {
    ...actual,
    validateKey: (key: string) => mocks.validateKey(key),
    fetchModInfo: (id: number, key: string) => mocks.fetchModInfo(id, key),
    fetchFiles: (id: number, key: string) => mocks.fetchFiles(id, key),
    fetchModImages: (id: number, key: string, gameId: number) =>
      mocks.fetchModImages(id, key, gameId),
    fetchGraphqlMod: (id: number, gameId: number, key: string) =>
      mocks.fetchGraphqlMod(id, gameId, key),
    fetchChineseTranslations: (query: string, key: string, count: number) =>
      mocks.fetchChineseTranslations(query, key, count),
  };
});

vi.mock('../src/services/translationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/translationService')>();
  return { ...actual, translateText: (text: string, lang?: string) => mocks.translateText(text, lang) };
});

vi.mock('../src/services/updateService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/updateService')>();
  return {
    ...actual,
    detectAllUpdates: (
      mods: LocalMod[],
      key: string,
      onResult: (id: string, result: UpdateDetectionResult) => void,
      force?: boolean,
    ) => mocks.detectAllUpdates(mods, key, onResult, force),
  };
});

vi.mock('../src/services/dbService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/dbService')>();
  return {
    ...actual,
    loadAllMods: () => mocks.loadAllMods(),
    loadMeta: (key: string) => mocks.loadMeta(key),
    saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
    saveMod: (mod: LocalMod) => mocks.saveMod(mod),
    deleteMod: (id: string) => mocks.deleteMod(id),
    clearAll: () => mocks.clearAll(),
    openDB: () => mocks.openDB(),
  };
});

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
  toasts: string[];
}

let captured: Captured = { actions: null, state: null, toasts: [] };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}

function ToastProbe(): null {
  captured.toasts = useToast().toasts.map((item) => item.message);
  return null;
}

function localMod(id: string, modId: number, status: LocalMod['updateStatus'], name?: string): LocalMod {
  return {
    id,
    name: name ?? `Mod ${modId}`,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [modId],
    fileTree: [],
    fileCount: 1,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: `mod.${modId}`,
    updateStatus: status,
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

function parsedMod(modId: number) {
  return buildParsedMod(modId, {
    mod_id: modId,
    game_id: 1303,
    name: `Mod ${modId}`,
    version: '1.0.0',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
    authors: [],
    summary: '',
    description: '',
    picture_url: null,
  }, []);
}

async function mount(
  children: React.ReactNode[],
  localMods: LocalMod[] = [],
  selectedPackIds: string[] = [],
): Promise<void> {
  captured = { actions: null, state: null, toasts: [] };
  localStorage.clear();
  localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
  mocks.loadAllMods.mockResolvedValue(localMods);
  mocks.loadMeta.mockImplementation(async (key: string) =>
    key === 'selectedPackIds' ? selectedPackIds : undefined,
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppStoreProvider,
          null,
          React.createElement(Probe),
          React.createElement(ToastProbe),
          ...children,
        ),
      ),
    );
  });
  await act(async () => { await captured.actions!.validate(); });
}

async function unmount(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  document.body.innerHTML = '';
}

function byLabel(label: string): HTMLElement {
  const found = document.querySelector(`[aria-label="${label}"]`);
  expect(found, `找不到 ${label}`).not.toBeNull();
  return found as HTMLElement;
}

function findByLabel(label: string): HTMLElement | null {
  return document.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
}

function baseState(overrides: Partial<AppState> = {}): AppState {
  return {
    ...createWorkspaceInitialState(),
    libraryHydrated: true,
    ...overrides,
  } as unknown as AppState;
}

const originalInnerHeight = window.innerHeight;

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: originalInnerHeight,
  });
});

/* ============================================== T01 · reducer 三态隔离 */

describe('v21/T01 · reducer 三态隔离与全局排序', () => {
  it('R1 初始态含 selectedUpdateIds=[] 与 librarySort=name', () => {
    const initial = createWorkspaceInitialState();
    expect(initial.selectedUpdateIds).toEqual([]);
    expect(initial.librarySort).toBe('name');
  });

  it('R2 SET_UPDATE_SELECT(true) 全量替换并去重，绝不触碰 selectedPackIds', () => {
    const mod = localMod('uuid-1', 1915, 'outdated');
    const before = baseState({
      localMods: [mod],
      selectedPackIds: ['uuid-pack', 'mod:1915'],
      selectedUpdateIds: ['stale-id'],
    });
    const after = workspaceReducer(before, {
      type: 'SET_UPDATE_SELECT',
      ids: ['uuid-1', 'uuid-1'],
      selected: true,
    });
    expect(after.selectedUpdateIds).toEqual(['uuid-1']);
    expect(after.selectedPackIds).toEqual(['uuid-pack', 'mod:1915']);
    expect(before.selectedUpdateIds).toEqual(['stale-id']);
  });

  it('R3 SET_UPDATE_SELECT(false) 仅移除给定 id，保留其余待更新勾选', () => {
    const before = baseState({ selectedUpdateIds: ['uuid-1', 'uuid-2', 'uuid-3'] });
    const after = workspaceReducer(before, {
      type: 'SET_UPDATE_SELECT',
      ids: ['uuid-2'],
      selected: false,
    });
    expect(after.selectedUpdateIds).toEqual(['uuid-1', 'uuid-3']);
    expect(before.selectedUpdateIds).toEqual(['uuid-1', 'uuid-2', 'uuid-3']);
  });

  it('R4 TOGGLE_UPDATE_SELECT 仅对 outdated 生效，latest / 不存在 id 返回原 state', () => {
    const outdated = localMod('uuid-o', 1915, 'outdated');
    const latest = localMod('uuid-l', 2400, 'latest');
    const state = baseState({ localMods: [outdated, latest] });

    const on = workspaceReducer(state, { type: 'TOGGLE_UPDATE_SELECT', localId: 'uuid-o' });
    expect(on.selectedUpdateIds).toEqual(['uuid-o']);
    const off = workspaceReducer(on, { type: 'TOGGLE_UPDATE_SELECT', localId: 'uuid-o' });
    expect(off.selectedUpdateIds).toEqual([]);

    expect(workspaceReducer(state, { type: 'TOGGLE_UPDATE_SELECT', localId: 'uuid-l' })).toBe(state);
    expect(workspaceReducer(state, { type: 'TOGGLE_UPDATE_SELECT', localId: 'missing' })).toBe(state);
  });

  it('R5 SET_LIBRARY_SORT 只接受 name / status，非法值忽略', () => {
    const state = baseState();
    expect(workspaceReducer(state, { type: 'SET_LIBRARY_SORT', sort: 'status' }).librarySort)
      .toBe('status');
    const invalid = workspaceReducer(state, {
      type: 'SET_LIBRARY_SORT',
      sort: 'unknown' as unknown as 'name',
    });
    expect(invalid).toBe(state);
  });

  it('R6 REMOVE_LOCAL_MOD 清理 selectedUpdateIds，不动打包与下载页勾选', () => {
    const before = baseState({
      localMods: [localMod('uuid-o', 1915, 'outdated')],
      selectedPackIds: ['uuid-o', 'mod:1915'],
      selectedUpdateIds: ['uuid-o', 'uuid-other'],
    });
    const after = workspaceReducer(before, { type: 'REMOVE_LOCAL_MOD', id: 'uuid-o' });
    expect(after.selectedUpdateIds).toEqual(['uuid-other']);
    expect(after.selectedPackIds).toEqual(['mod:1915']);
  });

  it('R7 HYDRATE_LIBRARY 重置待更新勾选并过滤 mod: 项，但保留 v24 持久化的排序', () => {
    const before = baseState({
      selectedPackIds: ['uuid-pack', 'mod:1915'],
      selectedUpdateIds: ['uuid-o'],
      librarySort: 'status',
    });
    const after = workspaceReducer(before, {
      type: 'HYDRATE_LIBRARY',
      mods: [],
      meta: { selectedPackIds: ['uuid-pack', 'mod:1915'] },
    });
    expect(after.selectedUpdateIds).toEqual([]);
    // v24：librarySort 已提升为持久化态，hydrate 不再覆盖为 'name'。
    expect(after.librarySort).toBe('status');
    expect(after.selectedPackIds).toEqual(['uuid-pack']);
  });
});

/* ============================================== T02 · action 层 */

describe('v21/T02 · 检测与复制 action', () => {
  it('A1 checkUpdates 全量写 outdated 的 LocalMod.id 并切 status；selectedPackIds 不变', async () => {
    const outdated = localMod('local-o', 1915, 'outdated');
    const latest = localMod('local-l', 2400, 'latest');
    await mount([], [outdated, latest], ['uuid-pack']);
    await act(async () => { await captured.actions!.checkUpdates(false); });

    expect(captured.state!.selectedUpdateIds).toEqual(['local-o']);
    expect(captured.state!.librarySort).toBe('status');
    expect(captured.state!.selectedPackIds).toEqual(['uuid-pack']);
    expect(captured.toasts.join(' | ')).toContain('检测完成：1 个有新版本，已自动勾选');
    await unmount();
  });

  it('A2 copyOutdatedIds 复制同时填入 idsInput，不跳 tab、不识别', async () => {
    await mount([], [
      localMod('local-o', 1915, 'outdated'),
      localMod('local-o2', 3000, 'outdated'),
      localMod('local-l', 2400, 'latest'),
    ]);
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });

    await act(async () => { await captured.actions!.copyOutdatedIds(); });

    expect(writeText).toHaveBeenCalledWith('1915\n3000');
    expect(captured.state!.idsInput).toBe('1915\n3000');
    expect(captured.state!.tab).toBe('download');
    expect(captured.state!.mods).toHaveLength(0);
    expect(captured.toasts.join(' | ')).toContain('已复制 2 个待更新 ID，已填入下载页输入框');
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmount();
  });

  it('A3 手动切换待更新 chip 与全局排序 action 均不污染其它两套勾选', async () => {
    await mount([], [localMod('local-o', 1915, 'outdated')], ['uuid-pack']);
    await act(async () => { captured.actions!.toggleUpdateSelect('local-o'); });
    expect(captured.state!.selectedUpdateIds).toEqual(['local-o']);
    expect(captured.state!.selectedPackIds).toEqual(['uuid-pack']);

    await act(async () => { captured.actions!.setLibrarySort('name'); });
    expect(captured.state!.librarySort).toBe('name');
    await act(async () => { captured.actions!.setLibrarySort('status'); });
    expect(captured.state!.librarySort).toBe('status');

    await act(async () => { captured.actions!.setUpdateSelect([], true); });
    expect(captured.state!.selectedUpdateIds).toEqual([]);
    expect(captured.state!.selectedPackIds).toEqual(['uuid-pack']);
    await unmount();
  });
});

/* ============================================== T03 · 本地库 UI */

describe('v21/T03 · 本地库标题方框 / 排序 UI', () => {
  it('U1 检测后 outdated 自动勾选：名称带方框提示，卡片不再整体高亮，状态行无切换 chip', async () => {
    await mount(
      [React.createElement(LocalModCard, { mod: localMod('local-o', 1915, 'outdated', 'Better Junimos') })],
      [localMod('local-o', 1915, 'outdated', 'Better Junimos')],
    );
    await act(async () => { await captured.actions!.checkUpdates(false); });

    expect(captured.state!.selectedUpdateIds).toContain('local-o');
    const article = document.querySelector('article[aria-label="本地模组 Better Junimos"]');
    expect(article).not.toBeNull();
    expect(article!.className).not.toContain('ring-brand-500');
    expect(article!.className).not.toContain('border-brand-500');
    // 状态行的「待更新已勾选」chip 已移除。
    expect(findByLabel('待更新勾选 Better Junimos')).toBeNull();
    expect(document.body.textContent).not.toContain('待更新已勾选');

    // 提示改为：给模组标题的名称加细线浅色方框。
    const nameButton = byLabel('进入浏览 Better Junimos');
    const nameSpan = nameButton.querySelector('span');
    expect(nameSpan).not.toBeNull();
    expect(nameSpan!.className).toContain('border');
    expect(nameSpan!.className).toContain('border-brand-500/40');
    expect(nameSpan!.className).not.toContain('border-2');
    expect(nameSpan!.className).toContain('line-clamp-3');
    expect(nameSpan!.className).toContain('text-[13px]');
    // 名称不再带 📁 前缀，只显示模组名。
    expect(nameSpan!.textContent).toBe('Better Junimos');
    expect(nameSpan!.textContent).not.toContain('📁');
    // 点击名称仍是进入浏览，方框只作提示不改变 onClick。
    await act(async () => { nameButton.click(); });
    expect(captured.state!.explorer.modId).toBe('local-o');
    await unmount();
  });

  it('U1c 状态行不换行：长版本号下三段仍同一行，ID 固定在最右且只显示数字', async () => {
    const longVersion = localMod('local-long', 520, 'outdated', 'Long Version Mod');
    longVersion.version = '3.21.4-with-a-very-long-suffix-build-2026-11-28';
    longVersion.updateInfo = {
      modId: 520,
      version: '3.21.4-with-a-very-long-suffix',
      fileId: 1,
      uploadedAt: '2026-11-28T00:00:00Z',
    };
    await mount([React.createElement(LocalModCard, { mod: longVersion })], [longVersion]);
    await act(async () => { await captured.actions!.checkUpdates(false); });

    const article = document.querySelector('article[aria-label="本地模组 Long Version Mod"]');
    expect(article).not.toBeNull();
    // 状态行容器强制不换行（不再 flex-wrap）。
    const statusRow = Array.from(article!.querySelectorAll('div'))
      .find((node) => node.className.includes('flex-nowrap') && node.className.includes('items-center'));
    expect(statusRow).toBeDefined();
    expect(statusRow!.className).not.toContain('flex-wrap');
    expect(statusRow!.className).toContain('flex-nowrap');

    // 状态 chip / 当前版本 / ID 都在同一容器，且 ID 按钮 shrink-0 + ml-auto 固定最右。
    const versionChip = Array.from(statusRow!.querySelectorAll('span'))
      .find((node) => (node.textContent ?? '').includes('当前版本'));
    expect(versionChip).toBeDefined();
    expect(versionChip!.className).toContain('truncate');
    expect(versionChip!.className).toContain('min-w-0');
    const idButton = byLabel('在 N 网查看模组 520') as HTMLButtonElement;
    expect(statusRow!.contains(idButton)).toBe(true);
    expect(idButton.className).toContain('ml-auto');
    expect(idButton.className).toContain('shrink-0');
    // ID 按钮文案改为只显示数字，不再有 "ID " 与 "↗"。
    expect(idButton.textContent!.trim()).toBe('520');
    expect(idButton.textContent).not.toContain('ID');
    expect(idButton.textContent).not.toContain('↗');
    // 点击仍打开 N 网主页（功能不变）。
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    await act(async () => { idButton.click(); });
    expect(open).toHaveBeenCalledWith(apiPath.modPage(520), '_blank', 'noopener');
    await unmount();
  });

  it('U1b 复制待更新 ID 已移入更多操作菜单：副标题显示数量、0 时禁用、点击先关菜单再回调', async () => {
    const baseProps = {
      sort: 'name' as const,
      exportFormat: 'md' as const,
      showIds: false,
      onToggleSort: vi.fn(),
      onToggleIds: vi.fn(),
      onExportFormatChange: vi.fn(),
      onExport: vi.fn(),
      onClear: vi.fn(),
    };

    // 未传回调时不渲染该行（旧 DOM 契约不变）。
    await mount([React.createElement(LibraryActionsMenu, baseProps)]);
    await act(async () => { byLabel('更多操作').click(); });
    expect(findByLabel('复制待更新 ID')).toBeNull();
    await unmount();

    // 0 个待更新：菜单项禁用，副标题为「暂无待更新模组」。
    await mount([React.createElement(LibraryActionsMenu, {
      ...baseProps,
      onCopyOutdatedIds: vi.fn(),
      outdatedCount: 0,
    })]);
    await act(async () => { byLabel('更多操作').click(); });
    const disabledRow = byLabel('复制待更新 ID') as HTMLButtonElement;
    expect(disabledRow.disabled).toBe(true);
    expect(disabledRow.textContent).toContain('暂无待更新模组');
    await unmount();

    // 有待更新：副标题显示数量，点击后关菜单并触发回调（复制由 useAppState action 完成）。
    const onCopy = vi.fn();
    await mount([React.createElement(LibraryActionsMenu, {
      ...baseProps,
      onCopyOutdatedIds: onCopy,
      outdatedCount: 3,
    })]);
    await act(async () => { byLabel('更多操作').click(); });
    const row = byLabel('复制待更新 ID') as HTMLButtonElement;
    expect(row.disabled).toBe(false);
    expect(row.textContent).toContain('3 个模组有新版本');
    await act(async () => { row.click(); });
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"][aria-label="更多操作菜单"]')).toBeNull();
    await unmount();
  });

  it('U2 检测完成后 outdated 排在最前（librarySort 提升为全局态）', async () => {
    const mods = [
      localMod('local-a', 100, 'latest', 'Alpha'),
      localMod('local-o', 1915, 'outdated', 'Zulu'),
      localMod('local-b', 200, 'latest', 'Beta'),
    ];
    await mount([React.createElement(LocalModLibrary, { onGoPack: vi.fn() })], mods);

    let names = Array.from(document.querySelectorAll('article[aria-label^="本地模组 "]'))
      .map((node) => node.getAttribute('aria-label'));
    expect(names[0]).toContain('Alpha');

    await act(async () => { await captured.actions!.checkUpdates(false); });
    names = Array.from(document.querySelectorAll('article[aria-label^="本地模组 "]'))
      .map((node) => node.getAttribute('aria-label'));
    expect(names[0]).toContain('Zulu');
    expect(captured.state!.librarySort).toBe('status');
    await unmount();
  });
});

/* ============================================== T04 · 下载页 UI */

describe('v21/T04 · 标题勾选与悬浮菜单', () => {
  it('U3 点击标题切换 mod: 勾选，点击 N 网链接不触发选中（h3 兄弟节点）', async () => {
    await mount([React.createElement(ModCard, { mod: parsedMod(1915) })]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });

    const title = byLabel('选择模组 1915 以便复制链接');
    await act(async () => { title.click(); });
    expect(captured.state!.selectedPackIds).toContain('mod:1915');
    expect(title.getAttribute('aria-pressed')).toBe('true');

    const h3 = title.closest('h3');
    const link = byLabel('在 N 网查看 Mod 1915');
    expect(h3).not.toBeNull();
    expect(h3!.contains(link)).toBe(false);
    expect(h3!.parentElement).toBe(link.parentElement);
    await unmount();
  });

  it('U4 悬浮菜单仅在下载页且有已加载模组时显示；Esc 与外部点击关闭', async () => {
    await mount([React.createElement(FloatingSelectionMenu)]);
    expect(findByLabel('已选模组操作')).toBeNull();

    await act(async () => { await captured.actions!.resolveMods('1915'); });
    expect(findByLabel('已选模组操作')).not.toBeNull();

    await act(async () => { byLabel('已选模组操作').click(); });
    expect(document.querySelector('[role="menu"][aria-label="已选模组操作菜单"]')).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="menu"][aria-label="已选模组操作菜单"]')).toBeNull();

    await act(async () => { byLabel('已选模组操作').click(); });
    expect(document.querySelector('[role="menu"][aria-label="已选模组操作菜单"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector('[role="menu"][aria-label="已选模组操作菜单"]')).toBeNull();

    await act(async () => { captured.actions!.setTab('workspace'); });
    expect(findByLabel('已选模组操作')).toBeNull();
    await unmount();
  });

  it('U5 悬浮菜单顶部位置按视口 clamp 到安全区', async () => {
    await mount([React.createElement(FloatingSelectionMenu)]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });
    // mount 后再改视口高度，确保 updatePosition 在点击时读到的是小屏值。
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: 200,
    });

    await act(async () => { byLabel('已选模组操作').click(); });
    const trigger = byLabel('已选模组操作');
    // 200 - SAFE_BOTTOM(76) - MENU_HEIGHT(184) < SAFE_TOP(56) → clamp 到 56。
    expect(trigger.parentElement!.style.top).toBe('56px');
    await unmount();
  });

  it('U6 菜单三项齐备：全选 / 取消全选 / 复制已选链接', async () => {
    await mount([React.createElement(FloatingSelectionMenu)]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });
    await act(async () => { byLabel('已选模组操作').click(); });

    expect(byLabel('全选当前已加载模组')).not.toBeNull();
    expect(byLabel('取消全选当前已加载模组')).not.toBeNull();
    expect(byLabel('复制已选链接')).not.toBeNull();

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    await act(async () => { byLabel('全选当前已加载模组').click(); });

    await act(async () => { byLabel('已选模组操作').click(); });
    await act(async () => { byLabel('复制已选链接').click(); });
    expect(writeText).toHaveBeenCalledWith(apiPath.modPage(1915));
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmount();
  });
});

/* ============================================== T05 · 删除项静态检查 */

describe('v21/T05 · 批量打开删除项静态回归', () => {
  const src = (relative: string): string => readFileSync(join(process.cwd(), 'src', relative), 'utf-8');

  it('S1 BatchActionBar.tsx 与 utils/batchOpen.ts 已删除', () => {
    expect(existsSync(join(process.cwd(), 'src/components/BatchActionBar.tsx'))).toBe(false);
    expect(existsSync(join(process.cwd(), 'src/utils/batchOpen.ts'))).toBe(false);
  });

  it('S2 src 内无批量打开符号与配置', () => {
    expect(src('hooks/useAppState.tsx')).not.toContain('batchOpenSelected');
    expect(src('hooks/useAppState.tsx')).not.toContain('buildBatchOpenPlan');
    expect(src('hooks/useAppState.tsx')).not.toContain('runBatchOpen');
    expect(src('config/index.ts')).not.toContain('batchOpen');
  });

  it('S3 ModCard 无旧 checkbox，标题 button 与 N 网链接保持兄弟结构', () => {
    const card = src('components/ModCard.tsx');
    expect(card).not.toContain('选择此模组（批量打开）');
    expect(card).toContain('选择模组 ${mod.modId} 以便复制链接');
    expect(card).toContain('aria-pressed={state.selectedPackIds.includes(modKey(mod.modId))}');
  });

  it('S4 FloatingSelectionMenu 使用 Portal 且文案改为「复制已选链接」', () => {
    const menu = src('components/FloatingSelectionMenu.tsx');
    expect(menu).toContain("from './ui/Portal'");
    expect(menu).toContain('aria-haspopup="menu"');
    expect(menu).toContain('Escape');
    expect(menu).toContain('复制已选链接');
    expect(menu).not.toContain('复制全部模组链接');
  });

  it('S5 OutdatedActions 组件与「去下载页」按钮已删除；复制 ID 移入更多操作菜单', () => {
    expect(existsSync(join(process.cwd(), 'src/components/workspace/OutdatedActions.tsx'))).toBe(false);
    const library = src('components/workspace/LocalModLibrary.tsx');
    expect(library).not.toContain('OutdatedActions');
    expect(library).not.toContain('去下载页');
    expect(library).toContain('grid grid-cols-3 gap-2');
    expect(library).toContain('onCopyOutdatedIds');
    const actions = src('components/workspace/LibraryActionsMenu.tsx');
    expect(actions).toContain('onCopyOutdatedIds');
    expect(actions).toContain('复制待更新 ID');
    // 卡片不再有切换 chip 与整体高亮；方框落在名称 span 上。
    const card = src('components/workspace/LocalModCard.tsx');
    expect(card).not.toContain('待更新勾选');
    expect(card).not.toContain('ring-brand-500');
    expect(card).toContain('border-brand-500');
  });

  it('S6 卡片文案与样式微调：状态行不换行、去打包/📁/翻译名称/ID↗ 文案清除', () => {
    const card = src('components/workspace/LocalModCard.tsx');
    // 图一：状态行 flex-nowrap + 前两段可收缩截断。
    expect(card).toContain('flex flex-nowrap items-center gap-1');
    expect(card).toContain('min-w-0 truncate');
    // 图二 7 项。
    expect(card).not.toMatch(/\n\s*打包\n/); // label 内不再有独立「打包」文字
    expect(card).not.toContain("'翻译名称'");
    expect(card).toContain("'翻译'");
    expect(card).not.toContain('ID {primaryModId} ↗');
    expect(card).toContain('{primaryModId}');
    expect(card).not.toContain('border-2 border-brand-500');
    expect(card).toContain('border border-brand-500/40');
    expect(card).not.toContain('📁');
    expect(card).toContain('line-clamp-3');
    expect(card).toContain('text-[13px]');
  });
});
