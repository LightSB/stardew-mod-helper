// @vitest-environment jsdom
/**
 * v20/T02 + v21/T02 action 层测试：download open/copy 整段分流与跳过 key/fileId 校验、
 * checkUpdates 写入独立 selectedUpdateIds + 全局排序（不再写 mod:）、B3/B4 待更新联动、
 * 下载页手动勾选与复制降级。批量打开已在 v21 彻底删除，相关断言移除。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod, UpdateDetectionResult } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Meta {
  mod_id: number;
  game_id: number;
  name: string;
  version: string;
  created_at: string;
  updated_at: string;
  authors: Array<{ user_id: number; name: string }>;
  summary: string;
  description: string;
  picture_url: null;
}

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async (_key: string) => ({
    valid: true,
    tier: 'standard' as const,
    userName: 'Tester',
    message: '密钥有效',
  })),
  fetchModInfo: vi.fn(async (id: number, _key: string) => ({
    mod_id: id,
    game_id: 1303,
    name: 'Alpha Mod',
    version: '1.0.0',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
    authors: [{ user_id: 1, name: 'Tester' }],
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
    fetchModImages: (id: number, key: string, gameId: number) => mocks.fetchModImages(id, key, gameId),
    fetchGraphqlMod: (id: number, gameId: number, key: string) =>
      mocks.fetchGraphqlMod(id, gameId, key),
  };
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

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}

function ToastProbe(): null {
  captured.toasts = useToast().toasts.map((item) => item.message);
  return null;
}

function localMod(id: string, modId: number, status: LocalMod['updateStatus']): LocalMod {
  return {
    id,
    name: `Mod ${modId}`,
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

async function mountProvider(options: {
  localMods?: LocalMod[];
  selectedPackIds?: string[];
} = {}): Promise<void> {
  captured = { actions: null, state: null, toasts: [] };
  localStorage.clear();
  localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
  mocks.loadAllMods.mockResolvedValue(options.localMods ?? []);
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
  await act(async () => {
    await captured.actions!.validate();
  });
}

async function unmountProvider(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
}

beforeEach(() => {
  mocks.fetchFiles.mockResolvedValue([{
    file_id: 100,
    file_name: 'Alpha.zip',
    version: '1.0.0',
    category_name: 'Main Files',
    is_primary: true,
    size_kb: 10,
    uploaded_at: '2024-01-01T00:00:00Z',
  }]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v20/A1 · download open/copy 整段分流', () => {
  it('A1-1 open 在未选文件、且清掉 key 后仍直接打开 modPage，不走下载计划', async () => {
    await mountProvider();
    mocks.fetchFiles.mockResolvedValueOnce([]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });
    expect(captured.state!.selectedFiles[1915]).toBeUndefined();

    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    await act(async () => { captured.actions!.clearKey(); });
    expect(captured.state!.keyStatus).toBe('unset');

    await act(async () => { await captured.actions!.download(1915, 'open'); });

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(apiPath.modPage(1915), '_blank', 'noopener');
    expect(captured.toasts).not.toContain('请先选择要下载的文件');
    expect(captured.toasts).not.toContain('请先校验 API Key');
    await unmountProvider();
  });

  it('A1-2 copy 复制 modPage 主页链接（非带 file_id 的 filePage），不校验 fileId', async () => {
    await mountProvider();
    await act(async () => { await captured.actions!.resolveMods('1915'); });
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });

    await act(async () => { await captured.actions!.download(1915, 'copy'); });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(apiPath.modPage(1915));
    expect(writeText.mock.calls[0][0]).not.toContain('file_id');
    expect(captured.toasts).not.toContain('请先选择要下载的文件');
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmountProvider();
  });

  it('A1-3 真实下载分支仍校验 fileId：无文件时不发起任何下载', async () => {
    await mountProvider();
    mocks.fetchFiles.mockResolvedValueOnce([]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });

    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    await act(async () => { await captured.actions!.download(1915); });

    expect(captured.toasts).toContain('请先选择要下载的文件');
    expect(open).not.toHaveBeenCalled();
    await unmountProvider();
  });
});

describe('v21/B2-B4 · 更新检测联动（selectedUpdateIds 三态隔离）', () => {
  const outdated = () => localMod('local-1', 1915, 'outdated');
  const latest = () => localMod('local-2', 2400, 'latest');

  it('B2 检测完成后写入 selectedUpdateIds + 切 status 排序，完全不碰 selectedPackIds（含 mod: 与 UUID）', async () => {
    await mountProvider({ localMods: [outdated(), latest()], selectedPackIds: ['uuid-pack'] });
    await act(async () => { await captured.actions!.checkUpdates(false); });

    const selected = captured.state!.selectedPackIds;
    expect(selected).toEqual(['uuid-pack']);
    expect(selected).not.toContain('mod:1915');
    expect(selected).not.toContain('mod:2400');
    expect(captured.state!.selectedUpdateIds).toEqual(['local-1']);
    expect(captured.state!.librarySort).toBe('status');
    expect(captured.toasts.join(' | ')).toContain('检测完成：1 个有新版本，已自动勾选');
    await unmountProvider();
  });

  it('B3 复制待更新 ID 为纯数字、每行一个，并同步填入 idsInput（不跳转、不识别）', async () => {
    await mountProvider({
      localMods: [outdated(), localMod('local-3', 3000, 'outdated'), latest()],
    });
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
    await unmountProvider();
  });

  it('B4 跨页跳转显式传参识别待更新 ID，部分失败不阻塞，三套勾选互不污染', async () => {
    await mountProvider({ localMods: [outdated()], selectedPackIds: ['uuid-pack'] });
    await act(async () => { await captured.actions!.checkUpdates(false); });
    mocks.fetchModInfo.mockImplementationOnce(async () => { throw new Error('network down'); });

    await act(async () => { await captured.actions!.goOutdatedToDownload(); });

    expect(captured.state!.tab).toBe('download');
    expect(captured.state!.idsInput).toBe('1915');
    expect(captured.toasts.join(' | ')).toContain('已加载 0 个模组');
    // 检测只写 selectedUpdateIds；下载页 mod: 勾选仍为空，打包 UUID 原样保留。
    expect(captured.state!.selectedPackIds).toEqual(['uuid-pack']);
    expect(captured.state!.selectedUpdateIds).toEqual(['local-1']);

    mocks.fetchModInfo.mockImplementation(async (id: number): Promise<Meta> => ({
      mod_id: id,
      game_id: 1303,
      name: 'Alpha Mod',
      version: '1.0.0',
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-02T00:00:00Z',
      authors: [{ user_id: 1, name: 'Tester' }],
      summary: '',
      description: '',
      picture_url: null,
    }));
    await unmountProvider();
  });

  it('B4 成功识别后检测不自动写 mod:；用户手动勾选后可复制链接；无待更新则停留并提示', async () => {
    await mountProvider({ localMods: [outdated()], selectedPackIds: ['uuid-pack'] });
    await act(async () => { await captured.actions!.checkUpdates(false); });
    await act(async () => { await captured.actions!.goOutdatedToDownload(); });

    expect(captured.state!.mods.map((mod) => mod.modId)).toContain(1915);
    // v21：检测只写 selectedUpdateIds，下载页勾选回归为纯用户手动行为。
    expect(captured.state!.selectedPackIds).not.toContain('mod:1915');
    await act(async () => { captured.actions!.toggleModSelect(1915); });
    expect(captured.state!.selectedPackIds).toContain('mod:1915');

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    await act(async () => { await captured.actions!.copySelectedModLinks(); });
    expect(writeText).toHaveBeenCalledWith(apiPath.modPage(1915));
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmountProvider();

    await mountProvider({ localMods: [latest()] });
    const before = captured.state!.tab;
    await act(async () => { await captured.actions!.goOutdatedToDownload(); });
    expect(captured.state!.tab).toBe(before);
    expect(captured.toasts).toContain('没有待更新的模组');
    await unmountProvider();
  });

  it('D1 持久化白名单：手动 mod: 勾选写盘时被过滤，UUID 打包勾选保留', async () => {
    await mountProvider({ localMods: [outdated()], selectedPackIds: ['uuid-pack'] });
    await act(async () => { captured.actions!.toggleModSelect(1915); });
    expect(captured.state!.selectedPackIds).toEqual(expect.arrayContaining(['uuid-pack', 'mod:1915']));
    mocks.saveMeta.mockClear();

    await act(async () => { captured.actions!.setPackSelect(['uuid-pack'], true); });

    const call = mocks.saveMeta.mock.calls.find((args) => args[0] === 'selectedPackIds');
    expect(call).toBeDefined();
    expect(call![1]).toEqual(['uuid-pack']);
    expect(JSON.stringify(call![1])).not.toContain('mod:');
    await unmountProvider();
  });

  it('A3 降级：复制全部勾选主页链接，换行分隔（下载页勾选需手动触发）', async () => {
    await mountProvider({ localMods: [outdated()] });
    await act(async () => { captured.actions!.toggleModSelect(1915); });
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });

    await act(async () => { await captured.actions!.copySelectedModLinks(); });

    expect(writeText).toHaveBeenCalledWith(`${apiPath.modPage(1915)}`);
    expect(captured.toasts.join(' | ')).toContain('已复制 1 条主页链接到剪贴板');
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmountProvider();
  });
});
