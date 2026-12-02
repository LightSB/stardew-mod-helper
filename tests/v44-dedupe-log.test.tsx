// @vitest-environment jsdom
/**
 * v44/T04 · 取消去重（纯追加）+ 重复日志结构/路径 + 上传区面板 + 文案变更。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UploadZone from '../src/components/workspace/UploadZone';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod, ModParseOutcome } from '../src/types/workspace';
import { classifyDedupe, modLogPath } from '../src/utils/modDedupe';
import { makePlainFolder, makeV44Mod } from './fixtures/v44PlainFolder';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  openDB: vi.fn(async () => ({})),
  parseModsZip: vi.fn(async () => ({
    mods: [] as LocalMod[], skipped: [], duplicateNames: [], recognizedFolders: [], groups: [],
  })),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));
vi.mock('../src/services/zipService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/zipService')>();
  return { ...actual, parseModsZip: (...args: unknown[]) => mocks.parseModsZip(...(args as [])) };
});

function outcomeWith(mods: LocalMod[]): ModParseOutcome {
  return { mods, skipped: [], duplicateNames: [], recognizedFolders: [], groups: [] };
}

describe('v44 · classifyDedupe 只产日志不改库', () => {
  it('同 UID 不同版本记 newerVersion，两侧路径含 zip 名与本地库标记', () => {
    const existing = makeV44Mod('old', { uniqueId: 'same.mod', version: '1.0', rootFolder: 'Same' });
    const incoming = makeV44Mod('new', { uniqueId: 'same.mod', version: '2.0', rootFolder: 'Same' });
    const log = classifyDedupe([existing], [incoming], 'mods.zip');
    expect(log).toHaveLength(1);
    expect(log[0].kind).toBe('newerVersion');
    expect(log[0].incoming.path).toBe('mods.zip!Same/manifest.json');
    expect(log[0].existing.path).toBe('本地库!Same/manifest.json');
    expect(log[0].hint).toContain('两份均已保留');
    expect(log[0].batchId).toBe(log[0].batchId);
    expect(Number.isNaN(Date.parse(log[0].timestamp))).toBe(false);
    expect(existing.id).toBe('old');
    expect(incoming.id).toBe('new');
  });

  it('本批次内同 key 记 sameName；普通文件夹永不进入去重统计', () => {
    const a = makeV44Mod('a', { uniqueId: 'dup.mod', rootFolder: 'Dup' });
    const b = makeV44Mod('b', { uniqueId: 'dup.mod', rootFolder: 'Dup' });
    const folder = makePlainFolder('plain', { displayName: 'dup.mod' });
    const log = classifyDedupe([], [a, b, folder], 'pack.zip');
    expect(log).toHaveLength(1);
    expect(log[0].kind).toBe('sameName');
    expect(log[0].existing.path).toContain('pack.zip!');
    expect(modLogPath(folder, 'pack.zip')).toContain('pack.zip!');
  });

  it('无重复时日志为空', () => {
    expect(classifyDedupe([makeV44Mod('a')], [makeV44Mod('b')], 'x.zip')).toEqual([]);
  });
});

/* ------------------- 真实 Provider + 上传区面板 ------------------- */
interface Captured {
  actions: AppActions | null;
  state: AppState | null;
  toasts: string[];
}
let captured: Captured = { actions: null, state: null, toasts: [] };
let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}
function ToastProbe(): null {
  captured.toasts = useToast().toasts.map((item) => item.message);
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null, toasts: [] };
  mocks.loadAllMods.mockResolvedValue(mods);
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(
      React.createElement(
        ToastProvider, null,
        React.createElement(
          AppStoreProvider, null,
          React.createElement(Probe),
          React.createElement(ToastProbe),
          React.createElement(UploadZone),
        ),
      ),
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.parseModsZip.mockResolvedValue(outcomeWith([]));
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => { mountedRoot!.unmount(); });
  }
  mountedRoot = null;
  mountedContainer?.remove();
  mountedContainer = null;
  document.body.innerHTML = '';
});

function byLabel(label: string): HTMLElement | null {
  return mountedContainer?.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
}

describe('v44 · 导入纯追加 + 文案 + 重复报告面板', () => {
  it('同 UID 两版本并存、不删旧版本；toast 与 resultText 使用新文案', async () => {
    await mountProvider([makeV44Mod('old', { uniqueId: 'same.mod', version: '1.0', rootFolder: 'Same' })]);
    mocks.parseModsZip.mockResolvedValue(outcomeWith([
      makeV44Mod('fresh', { uniqueId: 'same.mod', version: '2.0', rootFolder: 'Same' }),
      makePlainFolder('assets', { displayName: 'Assets' }),
    ]));

    await act(async () => {
      await captured.actions!.uploadFolderZip(new File(['zip'], 'mods.zip', { type: 'application/zip' }));
    });

    expect(captured.state!.localMods.map((mod) => mod.id)).toEqual(['old', 'fresh', 'assets']);
    expect(mocks.deleteMod).not.toHaveBeenCalled();
    expect(captured.state!.uploadProgress?.resultText).toBe('2 个模组与文件夹');
    expect(captured.toasts.some((text) => text.includes('新增 1 个模组'))).toBe(true);
    expect(captured.toasts.some((text) => text.includes('检测到 1 处重复（详见重复报告）'))).toBe(true);
    expect(captured.toasts.some((text) => text.includes('保留最新版本'))).toBe(false);
  });

  it('面板默认收起，展开显示两侧路径，关闭清空会话日志', async () => {
    await mountProvider([makeV44Mod('old', { uniqueId: 'same.mod', rootFolder: 'Same' })]);
    mocks.parseModsZip.mockResolvedValue(outcomeWith([
      makeV44Mod('fresh', { uniqueId: 'same.mod', rootFolder: 'Same' }),
    ]));
    await act(async () => {
      await captured.actions!.uploadFolderZip(new File(['zip'], 'report.zip', { type: 'application/zip' }));
    });

    expect(byLabel('重复报告')).not.toBeNull();
    expect(mountedContainer!.textContent).not.toContain('现有路径：');
    await act(async () => { byLabel('展开重复报告')!.click(); });
    expect(mountedContainer!.textContent).toContain('现有路径：本地库!Same/manifest.json');
    expect(mountedContainer!.textContent).toContain('新导入路径：report.zip!Same/manifest.json');

    await act(async () => { byLabel('关闭重复报告')!.click(); });
    expect(byLabel('重复报告')).toBeNull();
    expect(captured.state!.dedupeLog).toEqual([]);
  });
});
