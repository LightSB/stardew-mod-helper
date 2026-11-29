// @vitest-environment jsdom
/**
 * v35 回归：文件夹树展开/折叠状态持久化（复用 librarySort 模式）。
 * S1 脏数据归一化纯函数；S2 从 localStorage 初始化并写回；S3 重开恢复；
 * S4 HYDRATE_LIBRARY 保留展开态、清空勾选；S5 勾选隔离与 isFolderExpanded 行为不变。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import {
  AppStoreProvider,
  normalizeStoredFolderExpandUi,
  useApp,
  type AppActions,
} from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { isFolderExpanded } from '../src/utils/folderTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = APP_CONFIG.storageKeys.folderExpandUi;

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async (_key: string) => ({
    valid: true, tier: 'standard' as const, userName: 'Tester', message: '密钥有效',
  })),
  fetchModInfo: vi.fn(async () => null),
  fetchFiles: vi.fn(async () => []),
  fetchModImages: vi.fn(async () => []),
  fetchGraphqlMod: vi.fn(async () => null),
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
    fetchModInfo: (...args: [number, string]) => mocks.fetchModInfo(...args),
    fetchFiles: (...args: [number, string]) => mocks.fetchFiles(...args),
    fetchModImages: (...args: [number, string, number]) => mocks.fetchModImages(...args),
    fetchGraphqlMod: (...args: [number, number, string]) => mocks.fetchGraphqlMod(...args),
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

let captured: { state: AppState | null; actions: AppActions | null } = {
  state: null, actions: null,
};
let root: Root | null = null;

function Probe(): null {
  const app = useApp();
  captured = { state: app.state, actions: app.actions };
  return null;
}

async function mount(storage?: Record<string, string>): Promise<void> {
  captured = { state: null, actions: null };
  localStorage.clear();
  localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
  for (const [key, value] of Object.entries(storage ?? {})) {
    localStorage.setItem(key, value);
  }
  mocks.loadAllMods.mockResolvedValue([]);
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        ToastProvider, null,
        React.createElement(AppStoreProvider, null, React.createElement(Probe)),
      ),
    );
  });
}

async function unmount(): Promise<void> {
  if (root) { await act(async () => { root!.unmount(); }); root = null; }
}

function stored(): { expandMode: string; expandedOverrides: Record<string, unknown> } | null {
  const raw = localStorage.getItem(KEY);
  return raw === null ? null : JSON.parse(raw);
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => {
  await unmount();
  localStorage.clear();
});

describe('v35/S1 · 脏数据归一化纯函数', () => {
  it('expandMode 只收三态白名单，非法回 default', () => {
    expect(normalizeStoredFolderExpandUi({ expandMode: 'all' }).expandMode).toBe('all');
    expect(normalizeStoredFolderExpandUi({ expandMode: 'none' }).expandMode).toBe('none');
    expect(normalizeStoredFolderExpandUi({ expandMode: 'bogus' }).expandMode).toBe('default');
    expect(normalizeStoredFolderExpandUi({ expandMode: null }).expandMode).toBe('default');
  });

  it('expandedOverrides 只保留 string key + boolean value，非对象一律回空', () => {
    expect(normalizeStoredFolderExpandUi({
      expandMode: 'default',
      expandedOverrides: {
        'folder:A': true, 'folder:B': false, 'folder:C': 1, 'folder:D': 'yes', '': true,
      },
    })).toEqual({
      expandMode: 'default',
      expandedOverrides: { 'folder:A': true, 'folder:B': false },
    });
    expect(normalizeStoredFolderExpandUi({ expandedOverrides: ['folder:A'] }).expandedOverrides)
      .toEqual({});
    expect(normalizeStoredFolderExpandUi({ expandedOverrides: null }).expandedOverrides)
      .toEqual({});
    for (const bad of [null, undefined, 42, 'all', ['all']]) {
      expect(normalizeStoredFolderExpandUi(bad)).toEqual({
        expandMode: 'default', expandedOverrides: {},
      });
    }
  });
});

describe('v35/S2-S3 · 初始化 / 写回 / 重开恢复', () => {
  it('从 localStorage 注入展开态；切换模式与单节点折叠都写回，且不写入勾选', async () => {
    await mount({
      [KEY]: JSON.stringify({
        expandMode: 'none',
        expandedOverrides: { 'folder:A': true, 'folder:B': false, 'folder:C': 'dirty' },
      }),
    });
    expect(captured.state!.folderTreeUi).toEqual({
      checkedFolderKeys: [],
      expandMode: 'none',
      expandedOverrides: { 'folder:A': true, 'folder:B': false },
    });
    // 初始化后写回只含展开字段，脏键已被过滤。
    expect(stored()).toEqual({
      expandMode: 'none', expandedOverrides: { 'folder:A': true, 'folder:B': false },
    });

    await act(async () => { captured.actions!.setFolderCheck(['folder:A'], true); });
    expect(captured.state!.folderTreeUi.checkedFolderKeys).toEqual(['folder:A']);
    // 只改勾选不触发写回（引用去重）。
    expect(stored()).toEqual({
      expandMode: 'none', expandedOverrides: { 'folder:A': true, 'folder:B': false },
    });

    await act(async () => { captured.actions!.toggleFolderExpand('folder:C'); });
    expect(stored()!.expandedOverrides['folder:C']).toBe(true); // none 模式下切换为展开

    await act(async () => { captured.actions!.setFolderExpandMode('all'); });
    expect(stored()).toEqual({ expandMode: 'all', expandedOverrides: {} });
  });

  it('卸载后重开（重建 initialState）恢复 expandMode 与 expandedOverrides', async () => {
    await mount({
      [KEY]: JSON.stringify({ expandMode: 'all', expandedOverrides: { 'folder:功能': false } }),
    });
    const rawBeforeReopen = localStorage.getItem(KEY) ?? '';
    expect(JSON.parse(rawBeforeReopen).expandMode).toBe('all');
    await unmount();

    await mount({ [KEY]: rawBeforeReopen });
    expect(captured.state!.folderTreeUi.expandMode).toBe('all');
    expect(captured.state!.folderTreeUi.expandedOverrides).toEqual({ 'folder:功能': false });
    expect(captured.state!.folderTreeUi.checkedFolderKeys).toEqual([]);
  });

  it('localStorage 脏 JSON 回退默认展开态', async () => {
    await mount({ [KEY]: '{not json' });
    expect(captured.state!.folderTreeUi).toEqual({
      checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
    });
  });
});

describe('v35/S4-S5 · 水合保留与交互隔离', () => {
  it('HYDRATE_LIBRARY 清空勾选但保留 expandMode / expandedOverrides', async () => {
    await mount({
      [KEY]: JSON.stringify({ expandMode: 'none', expandedOverrides: { 'folder:A': true } }),
    });
    await act(async () => { captured.actions!.setFolderCheck(['folder:A'], true); });
    expect(captured.state!.folderTreeUi.checkedFolderKeys).toEqual(['folder:A']);

    await act(async () => { await captured.actions!.hydrateLibrary(); });
    expect(captured.state!.folderTreeUi.checkedFolderKeys).toEqual([]);
    expect(captured.state!.folderTreeUi.expandMode).toBe('none');
    expect(captured.state!.folderTreeUi.expandedOverrides).toEqual({ 'folder:A': true });
    expect(stored()).toEqual({ expandMode: 'none', expandedOverrides: { 'folder:A': true } });
  });

  it('isFolderExpanded 仍按原优先级判定：覆盖 > 模式 > 顶层默认', () => {
    const node = { key: 'folder:A/B', depth: 1 } as Parameters<typeof isFolderExpanded>[0];
    expect(isFolderExpanded(node, 'default', {})).toBe(false);
    expect(isFolderExpanded(node, 'all', {})).toBe(true);
    expect(isFolderExpanded(node, 'none', {})).toBe(false);
    expect(isFolderExpanded(node, 'all', { 'folder:A/B': false })).toBe(false);
    expect(isFolderExpanded(node, 'none', { 'folder:A/B': true })).toBe(true);
    const root = { key: 'folder:A', depth: 0 } as Parameters<typeof isFolderExpanded>[0];
    expect(isFolderExpanded(root, 'default', {})).toBe(true);
  });
});
