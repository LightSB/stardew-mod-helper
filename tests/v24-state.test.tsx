// @vitest-environment jsdom
/**
 * v24 状态层专项回归：
 * S1 clearPackSelection 清空 UUID + mod: 勾选、同步 IndexedDB、不动待更新与文件夹态；
 * S2 CLEAR_ALL_PACK_SELECT reducer 纯函数；
 * S3 librarySort 从 localStorage 初始化 / 写回 / 非法回退 / hydrate 保留；
 * S6 fontMode 从 localStorage 初始化 / 写回 html[data-font] / 非法回退。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import { createWorkspaceInitialState, workspaceReducer } from '../src/hooks/workspaceReducer';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async (_key: string) => ({
    valid: true, tier: 'standard' as const, userName: 'Tester', message: '密钥有效',
  })),
  fetchModInfo: vi.fn(async (_id: number, _key: string) => null),
  fetchFiles: vi.fn(async (_id: number, _key: string) => []),
  fetchModImages: vi.fn(async (_id: number, _key: string, _gameId: number) => []),
  fetchGraphqlMod: vi.fn(async (_id: number, _gameId: number, _key: string) => null),
  detectAllUpdates: vi.fn(async () => ({})),
  detectModUpdate: vi.fn(async () => ({
    status: 'latest' as const, updateInfo: null, checkError: '', note: '', degraded: false,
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
    fetchModImages: (id: number, key: string, gameId: number) => mocks.fetchModImages(id, key, gameId),
    fetchGraphqlMod: (id: number, gameId: number, key: string) =>
      mocks.fetchGraphqlMod(id, gameId, key),
  };
});

vi.mock('../src/services/updateService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/updateService')>();
  return {
    ...actual,
    detectAllUpdates: () => mocks.detectAllUpdates(),
    detectModUpdate: () => mocks.detectModUpdate(),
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

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

function ToastProbe(): null {
  captured.toasts = useToast().toasts.map((item) => item.message);
  return null;
}

async function mount(options: {
  storage?: Record<string, string>;
  selectedPackIds?: string[];
} = {}): Promise<void> {
  captured = { actions: null, state: null, toasts: [] };
  localStorage.clear();
  localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
  for (const [key, value] of Object.entries(options.storage ?? {})) {
    localStorage.setItem(key, value);
  }
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.loadMeta.mockImplementation(async (key: string) =>
    key === 'selectedPackIds' ? (options.selectedPackIds ?? []) : undefined,
  );
  const container = document.createElement('div');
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
        ),
      ),
    );
  });
}

async function unmount(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
}

afterEach(async () => {
  await unmount();
  vi.clearAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.font;
});

describe('v24/R2 · 清空勾选 action', () => {
  it('S1 clearPackSelection 清空全部 selectedPackIds，写空 IndexedDB，不动待更新与文件夹态', async () => {
    await mount({ selectedPackIds: ['uuid-1', 'mod:1915'] });
    // hydrate 按设计过滤 mod: 会话勾选，仅保留持久化的 UUID。
    expect(captured.state!.selectedPackIds).toEqual(['uuid-1']);

    await act(async () => { captured.actions!.setUpdateSelect(['uuid-u'], true); });
    await act(async () => { captured.actions!.toggleModSelect(1915); });
    expect(captured.state!.selectedPackIds).toEqual(['uuid-1', 'mod:1915']);

    await act(async () => { captured.actions!.clearPackSelection(); });

    expect(captured.state!.selectedPackIds).toEqual([]);
    expect(captured.state!.selectedUpdateIds).toEqual(['uuid-u']);
    expect(captured.state!.folderTreeUi).toEqual({
      checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
    });
    expect(mocks.saveMeta).toHaveBeenCalledWith('selectedPackIds', []);
    expect(captured.toasts.join(' | ')).toContain('已清空 2 个勾选');
  });

  it('S2 CLEAR_ALL_PACK_SELECT reducer 只清打包/下载页勾选', () => {
    const before = {
      ...createWorkspaceInitialState(),
      selectedPackIds: ['uuid-1', 'mod:1915'],
      selectedUpdateIds: ['uuid-u'],
      librarySort: 'modId',
      folderTreeUi: {
        checkedFolderKeys: ['folder:A'], expandMode: 'all', expandedOverrides: { 'folder:B': true },
      },
    } as unknown as AppState;
    const after = workspaceReducer(before, { type: 'CLEAR_ALL_PACK_SELECT' });
    expect(after.selectedPackIds).toEqual([]);
    expect(after.selectedUpdateIds).toEqual(['uuid-u']);
    expect(after.librarySort).toBe('modId');
    expect(after.folderTreeUi).toEqual(before.folderTreeUi);
  });
});

describe('v24/R3 · librarySort 持久化', () => {
  it('S3 从 localStorage 初始化（含 hydrate 后保留），切换写回，非法值回退 name', async () => {
    await mount({
      storage: { [APP_CONFIG.storageKeys.librarySort]: JSON.stringify('modId') },
    });
    expect(captured.state!.librarySort).toBe('modId');
    await act(async () => { captured.actions!.setLibrarySort('folder'); });
    expect(captured.state!.librarySort).toBe('folder');
    expect(JSON.parse(localStorage.getItem(APP_CONFIG.storageKeys.librarySort) ?? 'null'))
      .toBe('folder');
    await unmount();

    await mount({
      storage: { [APP_CONFIG.storageKeys.librarySort]: JSON.stringify('bogus') },
    });
    expect(captured.state!.librarySort).toBe('name');
  });
});

describe('v24/R6 · fontMode 状态与持久化', () => {
  it('S4 从 localStorage 初始化，写回 html[data-font]，非法值回退 system', async () => {
    await mount({
      storage: { [APP_CONFIG.storageKeys.fontMode]: JSON.stringify('custom') },
    });
    expect(captured.state!.fontMode).toBe('custom');
    expect(document.documentElement.dataset.font).toBe('custom');

    await act(async () => { captured.actions!.setFontMode('system'); });
    expect(captured.state!.fontMode).toBe('system');
    expect(document.documentElement.dataset.font).toBe('system');
    expect(JSON.parse(localStorage.getItem(APP_CONFIG.storageKeys.fontMode) ?? 'null'))
      .toBe('system');
    expect(captured.toasts.join(' | ')).toContain('已切换到系统字体');
    await unmount();

    await mount({
      storage: { [APP_CONFIG.storageKeys.fontMode]: JSON.stringify('bogus') },
    });
    expect(captured.state!.fontMode).toBe('system');
    expect(document.documentElement.dataset.font).toBe('system');
  });
});
