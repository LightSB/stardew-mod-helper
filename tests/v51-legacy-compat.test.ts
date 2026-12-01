/**
 * 【v51/T05】存量兼容：零迁移、零改库。
 * normalizeLocalMod 可选字段逐字透传；无 sourcePath 的 G1 兜底不吞层；
 * 初始 / HYDRATE 的 fmNav.view='archive' 且不持久化；旧 nav 不带 view 时兼容。
 */
import { describe, expect, it } from 'vitest';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  buildArchiveIndex,
  collectArchiveFiles,
  deriveSourcePath,
  listArchiveChildren,
} from '../src/utils/archiveTree';
import { normalizeLocalMod } from '../src/utils/normalizeLocalMod';
import { persistableSelection, workspaceReducer } from '../src/hooks/workspaceReducer';

function file(name: string): FSTreeNode {
  return { nodeId: `f-${name}`, name, kind: 'file', children: [], data: new Blob([name]), size: name.length };
}

function legacyMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'legacy-1', name: '前置', author: '', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [file('inside.txt')],
    fileCount: 1, totalSize: 10, rootFolder: '前置', source: 'folder-zip',
    uniqueId: '', updateStatus: 'latest', updateInfo: null, checkError: '',
    lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function baseState(): AppState {
  return {
    apiKey: '', keyStatus: 'unset', tier: 'standard', userName: null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {},
    includeChinese: {}, history: [], theme: 'light', fontMode: 'system', tab: 'workspace',
    localMods: [], selectedPackIds: [], selectedUpdateIds: [], librarySort: 'name',
    folderTreeUi: { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} },
    librarySearch: { query: '' }, explorer: { modId: null, path: [] }, checkingIds: [],
    uploadProgress: null, packProgress: null, libraryHydrated: false,
    libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [], dedupeLog: [],
    fmNav: { path: [], returnPath: null, scrollY: 0 }, fmClipboard: null,
    fmSelectedNodeKeys: [],
  } as AppState;
}

describe('v51/T05 · normalizeLocalMod 零改与字段透传', () => {
  it('v44 可选字段逐字透传；更早记录缺字段仍归一化成功', () => {
    const raw = {
      id: 'm1', name: '前置', rootFolder: '前置',
      groupPath: '前置', sourcePath: '前置/SomeMod/', isPlainFolder: false,
      displayName: 'SomeMod', note: '注记',
      fileTree: [{ nodeId: 'f1', name: 'a.txt', kind: 'file', children: [], size: 4 }],
    };
    const normalized = normalizeLocalMod(raw);
    expect(normalized.sourcePath).toBe('前置/SomeMod/');
    expect(normalized.groupPath).toBe('前置');
    expect(normalized.displayName).toBe('SomeMod');
    expect(normalized.note).toBe('注记');
    expect(normalized.isPlainFolder).toBeUndefined();

    const older = normalizeLocalMod({ id: 'old', name: 'old', rootFolder: 'old' });
    expect(older.sourcePath).toBeUndefined();
    expect(older.groupPath).toBeUndefined();
    expect(normalizeLocalMod({ ...raw, sourcePath: 42 }).sourcePath).toBeUndefined();
  });

  it('G1 兜底：groupPath + rootFolder 原样拼接，真实重复段不吞层', () => {
    const mod = legacyMod({ groupPath: '前置' });
    expect(deriveSourcePath(mod)).toBe('前置/前置');
    const index = buildArchiveIndex([mod]);
    expect(listArchiveChildren(index, ['前置']).map((node) => node.name)).toEqual(['前置']);
    expect(listArchiveChildren(index, ['前置', '前置']).map((node) => node.name)).toEqual(['inside.txt']);
    expect(collectArchiveFiles([mod], ['前置/前置']).map((item) => item.path)).toEqual(['前置/inside.txt']);

    const root = legacyMod({ groupPath: '', rootFolder: '', sourcePath: '__root__/' });
    expect(deriveSourcePath(root)).toBe('');
    expect(listArchiveChildren(buildArchiveIndex([root]), []).map((node) => node.name)).toEqual(['inside.txt']);
  });
});

describe('v51/T05 · 视图会话态零持久化', () => {
  it('初始态 / HYDRATE 均为归档视图；view 不进持久化白名单', () => {
    const initial = workspaceReducer(baseState(), { type: 'HYDRATE_LIBRARY', mods: [], meta: {} });
    expect(initial.fmNav).toMatchObject({ path: [], returnPath: null, scrollY: 0, view: 'archive' });
    expect(persistableSelection(['uuid-1', 'mod:123'])).toEqual(['uuid-1']);
  });

  it('SET_FM_NAV 透传 view；旧 nav 不带 view 时不新增字段', () => {
    const switched = workspaceReducer(baseState(), {
      type: 'SET_FM_NAV',
      nav: { path: [{ modId: 'm1', nodeId: null }], returnPath: null, scrollY: 7, view: 'mods' },
    });
    expect(switched.fmNav.view).toBe('mods');
    expect(switched.fmNav.scrollY).toBe(7);

    const legacy = workspaceReducer(baseState(), {
      type: 'SET_FM_NAV',
      nav: { path: [], returnPath: null, scrollY: 0 },
    });
    expect(Object.prototype.hasOwnProperty.call(legacy.fmNav, 'view')).toBe(false);
  });

  it('删除模组重置导航时保留 view，不把用户切回兼容视图', () => {
    const state = baseState();
    state.fmNav = { path: [{ modId: 'gone', nodeId: null }], returnPath: null, scrollY: 5, view: 'archive' };
    const next = workspaceReducer(state, { type: 'REMOVE_LOCAL_MOD', id: 'gone' });
    expect(next.fmNav).toMatchObject({ path: [], returnPath: null, scrollY: 5, view: 'archive' });
  });
});
