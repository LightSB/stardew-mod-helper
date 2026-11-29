// @vitest-environment jsdom
/**
 * 严过关（QA）独立边界回归 —— selectByIds 真实 action 层。
 * v25-features.test.tsx 把 selectByIds mock 成 vi.fn()，无法验证：
 *  - 命中模组是否真正进入 selectedPackIds；
 *  - 未匹配 ID 的 toast 文案是否如需求提示；
 *  - 全不匹配时的兜底提示。
 * 本文件用真实 AppStoreProvider + mock 存储层覆盖这条链路，不改业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  saveMod: vi.fn(async (_mod: LocalMod) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
  validateKey: vi.fn(async (_key: string) => ({
    valid: true, tier: 'standard' as const, userName: 'Tester', message: 'ok',
  })),
  fetchModInfo: vi.fn(async (id: number) => ({
    mod_id: id, game_id: 1303, name: 'X', version: '1.0.0',
    created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-02T00:00:00Z',
    authors: [], summary: '', description: '', picture_url: null,
  })),
  fetchFiles: vi.fn(async () => []),
  fetchModImages: vi.fn(async () => []),
  fetchGraphqlMod: vi.fn(async () => null),
  detectAllUpdates: vi.fn(async () => ({})),
  detectModUpdate: vi.fn(async () => ({ status: 'latest' })),
}));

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
vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return {
    ...actual,
    validateKey: (key: string) => mocks.validateKey(key),
    fetchModInfo: (id: number, key: string) => mocks.fetchModInfo(id, key),
    fetchFiles: (id: number, key: string) => mocks.fetchFiles(id, key),
    fetchModImages: (id: number, key: string, gameId: number) => mocks.fetchModImages(id, key, gameId),
    fetchGraphqlMod: (id: number, gameId: number, key: string) => mocks.fetchGraphqlMod(id, gameId, key),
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

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
  toasts: string[];
}
let captured: Captured = { actions: null, state: null, toasts: [] };
let root: Root | null = null;

function Probe(): null {
  const { actions, state } = useApp();
  captured.actions = actions;
  captured.state = state;
  return null;
}
function ToastProbe(): null {
  captured.toasts = useToast().toasts.map((item) => item.message);
  return null;
}
function localMod(id: string, nexusId: number): LocalMod {
  return {
    id, name: `Mod ${nexusId}`, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [nexusId], fileTree: [],
    fileCount: 1, totalSize: 0, rootFolder: '', source: 'folder-zip',
    uniqueId: `mod.${nexusId}`, updateStatus: 'latest', updateInfo: null,
    checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}
async function mountProvider(mods: LocalMod[], selectedPackIds: string[] = []): Promise<void> {
  captured = { actions: null, state: null, toasts: [] };
  localStorage.clear();
  mocks.loadAllMods.mockResolvedValue(mods);
  mocks.loadMeta.mockImplementation(async (key: string) =>
    key === 'selectedPackIds' ? selectedPackIds : undefined);
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(ToastProvider, null,
      React.createElement(AppStoreProvider, null,
        React.createElement(Probe), React.createElement(ToastProbe))));
  });
  // flush hydrateLibrary 的异步 dispatch
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function unmountProvider(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
}

afterEach(async () => {
  await unmountProvider();
  vi.clearAllMocks();
});

describe('QA 边界 · selectByIds 真实写入与未匹配提示', () => {
  it('命中模组进入 selectedPackIds；未匹配 ID 出现在 toast；持久化一次', async () => {
    await mountProvider([
      localMod('m1', 1915), localMod('m2', 2400), localMod('m3', 9999),
    ]);
    expect(captured.state!.localMods.length).toBe(3);
    await act(async () => { captured.actions!.selectByIds('1915, 2400, 88888'); });
    expect(captured.state!.selectedPackIds).toEqual(expect.arrayContaining(['m1', 'm2']));
    expect(captured.state!.selectedPackIds).not.toContain('m3');
    expect(captured.toasts.some(
      (text) => text.includes('已自动勾选 2 个模组') && text.includes('未匹配 ID：88888'),
    )).toBe(true);
    expect(mocks.saveMeta).toHaveBeenCalledWith('selectedPackIds', expect.anything());
  });

  it('全部未匹配时给出明确提示且不改动既有勾选', async () => {
    await mountProvider([localMod('m3', 9999)], ['m3']);
    await act(async () => { captured.actions!.selectByIds('1915, 2400'); });
    expect(captured.state!.selectedPackIds).toEqual(['m3']);
    expect(captured.toasts).toContain('未在模组库中找到匹配的模组');
  });
});
