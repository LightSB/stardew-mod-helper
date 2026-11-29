// @vitest-environment jsdom
/**
 * v37 UI 集成回归：
 * A3 degraded 状态行显示「检测未完成」；A6 检测/解析 in-flight 去重；
 * A7 Toast timer 卸载全清理；A8 添加文件失败有 toast 且不 unhandled。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async () => ({
    valid: true, tier: 'standard' as const, userName: 'Tester', message: 'ok',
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
  loadMeta: vi.fn(async () => undefined as unknown),
  saveMeta: vi.fn(async () => undefined),
  saveMod: vi.fn(async () => undefined),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
  blobToBytes: vi.fn(async () => new Uint8Array()),
}));

vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return {
    ...actual,
    validateKey: () => mocks.validateKey(),
    fetchModInfo: () => mocks.fetchModInfo(),
    fetchFiles: () => mocks.fetchFiles(),
    fetchModImages: () => mocks.fetchModImages(),
    fetchGraphqlMod: () => mocks.fetchGraphqlMod(),
  };
});
vi.mock('../src/services/updateService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/updateService')>();
  return {
    ...actual,
    detectAllUpdates: (...args: unknown[]) => mocks.detectAllUpdates(...(args as [])),
    detectModUpdate: (...args: unknown[]) => mocks.detectModUpdate(...(args as [])),
  };
});
vi.mock('../src/services/dbService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/dbService')>();
  return {
    ...actual,
    loadAllMods: () => mocks.loadAllMods(),
    loadMeta: () => mocks.loadMeta(),
    saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
    saveMod: () => mocks.saveMod(),
    deleteMod: () => mocks.deleteMod(),
    clearAll: () => mocks.clearAll(),
    openDB: () => mocks.openDB(),
  };
});
vi.mock('../src/utils/fsTree', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/fsTree')>();
  return { ...actual, blobToBytes: (blob: Blob) => mocks.blobToBytes(blob) };
});

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1', name: 'Mod', version: '1.0.0', author: '', description: '',
    manifest: { Name: 'Mod', Author: '', Version: '1.0.0', Description: '', UpdateKeys: [], UniqueID: 'm' },
    updateKeys: [], nexusModIds: [1915], fileTree: [], fileCount: 1, totalSize: 1,
    rootFolder: 'Mod', source: 'folder-zip', uniqueId: 'm', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: '2026-01-01T00:00:00Z',
    addedAt: '2026-01-01T00:00:00Z', ...overrides,
  };
}

/* ------------------------------- A7 ------------------------------- */

describe('v37/A7 · Toast timer 卸载清理', () => {
  it('多次 toast（含 filter 换数组后）卸载时全部 clearTimeout', async () => {
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    let pusher: ((message: string) => void) | null = null;
    function Probe(): null {
      pusher = useToast().pushToast;
      return null;
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(ToastProvider, null, React.createElement(Probe)));
    });
    const before = clearSpy.mock.calls.length;
    await act(async () => {
      pusher!('first');
      pusher!('second');
      pusher!('third');
    });
    await act(async () => { root.unmount(); });
    // 3 个 timer 全部清理（旧实现只会清理挂载时数组的第一个）。
    expect(clearSpy.mock.calls.length - before).toBeGreaterThanOrEqual(3);
    container.remove();
    clearSpy.mockRestore();
  });
});

/* ---------------------------- A6 / A8 Provider ---------------------------- */

interface Captured { state: AppState | null; actions: AppActions | null; toasts: string[] }
let captured: Captured = { state: null, actions: null, toasts: [] };
let root: Root | null = null;

function Probe(): null {
  const app = useApp();
  captured.state = app.state;
  captured.actions = app.actions;
  return null;
}
function ToastProbe(): null {
  captured.toasts = useToast().toasts.map((item) => item.message);
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { state: null, actions: null, toasts: [] };
  localStorage.clear();
  localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
  mocks.loadAllMods.mockResolvedValue(mods);
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        ToastProvider, null,
        React.createElement(
          AppStoreProvider, null,
          React.createElement(Probe),
          React.createElement(ToastProbe),
        ),
      ),
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.validateKey.mockResolvedValue({
    valid: true, tier: 'standard', userName: 'Tester', message: 'ok',
  });
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.detectAllUpdates.mockResolvedValue({});
  mocks.blobToBytes.mockResolvedValue(new Uint8Array());
});

afterEach(async () => {
  if (root) { await act(async () => { root!.unmount(); }); root = null; }
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('v37/A6 · in-flight 去重', () => {
  it('并发 checkUpdates 只发一轮；完成后可再次触发', async () => {
    await mountProvider([makeMod()]);
    expect(captured.state!.keyStatus).toBe('valid');

    let release!: () => void;
    mocks.detectAllUpdates.mockImplementation(() => new Promise((resolve) => {
      release = () => resolve({});
    }));

    // 同步 act 启动，避免 async act 等待 pending 的 in-flight Promise 而超时。
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = captured.actions!.checkUpdates(false);
      second = captured.actions!.checkUpdates(false);
    });
    expect(mocks.detectAllUpdates).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);

    // 释放第一次 in-flight，并等待其 finally 清空锁。
    release();
    await act(async () => { await Promise.all([first, second]); });

    // 首次完成后重置 mock 为立即 resolve，验证上一轮结束后可再次触发。
    mocks.detectAllUpdates.mockResolvedValue({});
    await act(async () => { await captured.actions!.checkUpdates(false); });
    expect(mocks.detectAllUpdates).toHaveBeenCalledTimes(2);
  });
});

describe('v37/A8 · 添加文件失败提示', () => {
  it('blobToBytes 失败时不抛、有可读 toast', async () => {
    await mountProvider([makeMod()]);
    mocks.blobToBytes.mockRejectedValueOnce(new Error('detached blob'));
    await act(async () => {
      await expect(captured.actions!.pickFilesIntoNode('m1', null, [
        new File(['x'], 'a.txt'),
      ])).resolves.toBeUndefined();
    });
    expect(captured.toasts.join(' | ')).toContain('添加文件失败');
  });
});
