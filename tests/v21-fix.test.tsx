// @vitest-environment jsdom
/**
 * v21/T04 修正回归：ModCard 标题选中 + 悬浮菜单显示条件/关闭/定位 clamp。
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
import type { LocalMod } from '../src/types/workspace';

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
/* ============================================== T02 · action 层 */
/* ============================================== T03 · 本地库 UI */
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
