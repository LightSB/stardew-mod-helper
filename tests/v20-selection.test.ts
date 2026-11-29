// @vitest-environment jsdom
/**
 * v20/T01 基础设施单测：勾选键命名空间、待更新 ID 提取、批量打开计划与执行器、
 * reducer 三项新分支的隔离语义与持久化白名单。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceInitialState,
  persistableSelection,
  workspaceReducer,
} from '../src/hooks/workspaceReducer';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { collectOutdatedModIds } from '../src/utils/outdatedMods';
import { isModKey, modIdFromKey, modKey, splitSelection } from '../src/utils/selectionKeys';

const UUID_A = 'b3f2c1d4-aaaa-4bbb-8ccc-000000000001';
const UUID_B = 'b3f2c1d4-aaaa-4bbb-8ccc-000000000002';

function baseState(selectedPackIds: string[] = []): AppState {
  return {
    apiKey: '',
    keyStatus: 'unset',
    tier: 'standard',
    userName: null,
    keyMessage: '',
    idsInput: '',
    mods: [],
    loadingIds: [],
    loadErrors: {},
    selectedFiles: {},
    includeChinese: {},
    history: [],
    theme: 'light',
    fontMode: 'system',
    tab: 'download',
    ...createWorkspaceInitialState(),
    libraryScrollY: 0,
    librarySearchScrollY: 0,
    lastParseIssues: [],
    selectedPackIds,
  } as AppState;
}

function localMod(modId: number, status: LocalMod['updateStatus']): LocalMod {
  return {
    id: `local-${modId}`,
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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v20 · selectionKeys 命名空间编解码', () => {
  it('S1 modKey / isModKey / modIdFromKey 正反解一致，非法键返回 null', () => {
    expect(modKey(1915)).toBe('mod:1915');
    expect(isModKey('mod:1915')).toBe(true);
    expect(isModKey(UUID_A)).toBe(false);
    expect(modIdFromKey('mod:1915')).toBe(1915);
    expect(modIdFromKey('mod:0')).toBeNull();
    expect(modIdFromKey('mod:-1')).toBeNull();
    expect(modIdFromKey('mod:abc')).toBeNull();
    expect(modIdFromKey(UUID_A)).toBeNull();
  });

  it('S2 splitSelection 分离 UUID 与 modId，modId 去重保序', () => {
    const split = splitSelection([UUID_A, 'mod:1915', UUID_B, 'mod:2400', 'mod:1915', 'mod:x']);
    expect(split.localIds).toEqual([UUID_A, UUID_B]);
    expect(split.modIds).toEqual([1915, 2400]);
  });

  it('S3 persistableSelection 过滤 mod: 项，UUID 项原样保留；非数组兜底空数组', () => {
    expect(persistableSelection([UUID_A, 'mod:1915', UUID_B])).toEqual([UUID_A, UUID_B]);
    expect(persistableSelection(undefined)).toEqual([]);
  });
});

describe('v20 · collectOutdatedModIds 统一口径', () => {
  it('O1 只取 outdated 的主 nexusModId，去重保序、过滤非法值', () => {
    const mods: LocalMod[] = [
      localMod(1915, 'outdated'),
      localMod(1915, 'outdated'),
      { ...localMod(2400, 'outdated'), nexusModIds: [2400, 9999] },
      localMod(3000, 'latest'),
      { ...localMod(0, 'outdated') },
    ];
    expect(collectOutdatedModIds(mods)).toEqual([1915, 2400]);
    expect(collectOutdatedModIds([])).toEqual([]);
  });
});

describe('v20 · reducer 新分支的命名空间隔离', () => {
  it('R1 TOGGLE_MOD_SELECT 只增删 mod: 项，UUID 打包勾选不受影响', () => {
    const initial = baseState([UUID_A, UUID_B]);
    const added = workspaceReducer(initial, { type: 'TOGGLE_MOD_SELECT', modId: 1915 });
    expect(added.selectedPackIds).toEqual([UUID_A, UUID_B, 'mod:1915']);
    const removed = workspaceReducer(added, { type: 'TOGGLE_MOD_SELECT', modId: 1915 });
    expect(removed.selectedPackIds).toEqual([UUID_A, UUID_B]);
  });

  it('R2 SET_MOD_SELECT 选中去重、取消只移除指定 mod: 项', () => {
    const initial = baseState([UUID_A, 'mod:100']);
    const on = workspaceReducer(initial, { type: 'SET_MOD_SELECT', modIds: [1915, 2400, 1915], selected: true });
    expect(on.selectedPackIds).toEqual([UUID_A, 'mod:100', 'mod:1915', 'mod:2400']);
    const off = workspaceReducer(on, { type: 'SET_MOD_SELECT', modIds: [1915], selected: false });
    expect(off.selectedPackIds).toEqual([UUID_A, 'mod:100', 'mod:2400']);
  });

  it('R3 CLEAR_MOD_SELECT 只清 mod: 项（B2 先清空的安全解释）', () => {
    const initial = baseState([UUID_A, 'mod:1915', UUID_B, 'mod:2400']);
    expect(workspaceReducer(initial, { type: 'CLEAR_MOD_SELECT' }).selectedPackIds)
      .toEqual([UUID_A, UUID_B]);
  });

  it('R4 HYDRATE_LIBRARY 过滤旧数据中的 mod: 项，UUID 项照常恢复', () => {
    const initial = baseState();
    const hydrated = workspaceReducer(initial, {
      type: 'HYDRATE_LIBRARY',
      mods: [],
      meta: { selectedPackIds: [UUID_A, 'mod:1915', UUID_B] },
    });
    expect(hydrated.selectedPackIds).toEqual([UUID_A, UUID_B]);
  });
});
