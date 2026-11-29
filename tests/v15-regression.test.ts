/** v15 旧契约回归：扁平搜索契约、reducer 初值与滚动重置、批量勾选口径、不持久化与已验证逻辑不回退。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWorkspaceInitialState, workspaceReducer } from '../src/hooks/workspaceReducer';
import { buildPackFileName } from '../src/services/zipService';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { formatModFullPath } from '../src/utils/format';
import { searchLibrary } from '../src/utils/librarySearch';

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1',
    name: 'Demo Mod',
    author: 'Tester',
    version: '1.0.0',
    description: 'demo',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1024,
    rootFolder: 'DemoFolder',
    source: 'folder-zip',
    uniqueId: 'demo.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function baseState(mods: LocalMod[] = []): AppState {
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
    localMods: mods,
  };
}

describe('旧契约 · searchLibrary 扁平返回与 formatModFullPath', () => {
  it('searchLibrary 仍返回 LibraryHit[]，旧字段与长度断言不变', () => {
    const mods = [
      makeMod({ id: 'a', name: 'Content Patcher', author: 'Cyan', uniqueId: 'cp' }),
      makeMod({ id: 'b', name: 'SpaceCore', fileCount: 0 }),
    ];
    const all = searchLibrary(mods, { query: '' });
    expect(all).toHaveLength(2);
    expect(all.map((hit) => hit.id)).toEqual(['a', 'b']);
    expect(all[0]).toMatchObject({ key: 'a', kind: 'local', id: 'a', selectable: true });
    expect(all[1].selectable).toBe(false);
    expect(searchLibrary(mods, { query: 'cyan' }).map((h) => h.id)).toEqual([
      'a',
    ]);
    expect(searchLibrary(mods, { query: 'Nope' })).toEqual([]);
  });


  it('buildPackFileName 传旧日期参数仍可编译并固定返回 Mods.zip', () => {
    expect(buildPackFileName(new Date('2026-06-01T12:34:56Z'))).toBe('Mods.zip');
  });
});

describe('旧契约 · 工作区 reducer 与滚动内存字段', () => {
  it('初始态两滚动字段为 0，HYDRATE_LIBRARY 重置为 0', () => {
    const initial = createWorkspaceInitialState();
    expect(initial.libraryScrollY).toBe(0);
    expect(initial.librarySearchScrollY).toBe(0);
    let state = workspaceReducer(baseState(), { type: 'SET_LIBRARY_SCROLL_Y', y: 320 });
    state = workspaceReducer(state, { type: 'SET_SEARCH_SCROLL_Y', y: 222 });
    expect(state.libraryScrollY).toBe(320);
    expect(state.librarySearchScrollY).toBe(222);
    state = workspaceReducer(state, {
      type: 'HYDRATE_LIBRARY',
      mods: [],
      meta: { selectedPackIds: ['x'] },
    });
    expect(state.libraryScrollY).toBe(0);
    expect(state.librarySearchScrollY).toBe(0);
    expect(state.selectedPackIds).toEqual(['x']);
  });

  it('SET_PACK_SELECT 去重、跳过空文件模组；取消不做 valid 过滤', () => {
    const mods = [
      makeMod({ id: 'a' }),
      makeMod({ id: 'b' }),
      makeMod({ id: 'empty', fileCount: 0 }),
    ];
    let state = baseState(mods);
    state = workspaceReducer(state, {
      type: 'SET_PACK_SELECT',
      ids: ['a', 'b', 'empty', 'a'],
      selected: true,
    });
    expect(state.selectedPackIds).toEqual(['a', 'b']);
    state = workspaceReducer(state, { type: 'SET_PACK_SELECT', ids: ['a'], selected: false });
    expect(state.selectedPackIds).toEqual(['b']);
    // 取消动作对已不在 localMods 中的 id 仍生效（不做 valid 过滤）。
    state = workspaceReducer(state, { type: 'SET_PACK_SELECT', ids: ['b'], selected: false });
    expect(state.selectedPackIds).toEqual([]);
  });

  it('TOGGLE_PACK_SELECT / ADD_SELECTED 旧行为不变', () => {
    const state = baseState([makeMod({ id: 'a' }), makeMod({ id: 'b', fileCount: 0 })]);
    expect(workspaceReducer(state, { type: 'TOGGLE_PACK_SELECT', id: 'b' })).toBe(state);
    const toggled = workspaceReducer(state, { type: 'TOGGLE_PACK_SELECT', id: 'a' });
    expect(toggled.selectedPackIds).toEqual(['a']);
    const added = workspaceReducer(toggled, { type: 'ADD_SELECTED', ids: ['a', 'z'] });
    expect(added.selectedPackIds).toEqual(['a', 'z']);
  });
});

describe('旧契约 · 已验证逻辑与隐私铁律不回退', () => {
  const readSource = (relative: string): string =>
    readFileSync(join(process.cwd(), relative), 'utf8');

  it('滚动字段不入持久化路径；closeFolder 不写滚动；openFolder 有面包屑守卫', () => {
    const appState = readSource('src/hooks/useAppState.tsx');
    const reducer = readSource('src/hooks/workspaceReducer.ts');
    expect(appState).toContain('stateRef.current.explorer.modId === null');
    expect(appState).toContain("origin: 'library' | 'search' = 'library'");
    expect(appState).not.toContain('saveMeta(\'libraryScrollY\'');
    expect(appState).not.toContain('saveMeta(\'librarySearchScrollY\'');
    expect(reducer).not.toContain('localStorage');
    expect(reducer).not.toContain('IndexedDB');
  });

  it('本地库以真实文件夹树渲染卡片；writeManifest / Portal / 图片 MIME 入口仍在', () => {
    const library = readSource('src/components/workspace/LocalModLibrary.tsx');
    const treeRow = readSource('src/components/workspace/FolderTreeNodeRow.tsx');
    expect(library).not.toContain('groupLibraryHits');
    expect(library).toContain('FolderTreeNodeRow');
    expect(treeRow).toContain('browseOrigin={browseOrigin}');
    expect(treeRow).toContain('<LocalModCard');
    const appState = readSource('src/hooks/useAppState.tsx');
    expect(appState).toContain('writeManifest');
    const explorer = readSource('src/components/workspace/FileTreeExplorer.tsx');
    expect(explorer).toContain('isImageFile');
    expect(explorer).toContain('Portal');
  });

  it('零新增依赖：package.json 依赖集合与基线一致', () => {
    const pkg = JSON.parse(readSource('package.json')) as {
      dependencies: Record<string, unknown>;
      devDependencies: Record<string, unknown>;
    };
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      '@zip.js/zip.js', 'react', 'react-dom',
    ]);
    expect(Object.keys(pkg.devDependencies)).toContain('vitest');
    expect(Object.keys(pkg.devDependencies)).not.toContain('@testing-library/react');
  });
});
