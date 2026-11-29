/**
 * v23/T05 纯函数回归：路径归一、真实层级树、三态勾选、范围去重、四态排序、reducer 会话态隔离。
 */
import { describe, expect, it } from 'vitest';
import type { AppState } from '../src/types/domain';
import type { LocalMod, SortMode } from '../src/types/workspace';
import {
  createWorkspaceInitialState,
  workspaceReducer,
} from '../src/hooks/workspaceReducer';
import { formatModFullPath, modPathSegments } from '../src/utils/format';
import {
  buildFolderTree,
  collectDescendantKeys,
  getFolderCheckState,
  resolveCheckModIds,
  UNGROUPED_FOLDER_KEY,
} from '../src/utils/folderTree';
import {
  compareModsBySort,
  compareNodesBySort,
  nextSortMode,
  SORT_LABELS,
  SORT_MODES,
} from '../src/utils/librarySort';

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-a',
    name: 'Mod A',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: ['Nexus:1915'],
    nexusModIds: [1915],
    fileTree: [],
    fileCount: 1,
    totalSize: 0,
    rootFolder: 'ModFolder',
    source: 'folder-zip',
    uniqueId: 'mod.a',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function appState(): AppState {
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
    tab: 'workspace',
    ...createWorkspaceInitialState(),
    folderTreeUi: { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} },
    libraryScrollY: 0,
    librarySearchScrollY: 0,
    lastParseIssues: [],
  };
}

describe('v23/T01 · 路径归一与真实层级树', () => {
  it('P1 group/root 最大重叠去重，树口径剥前导通用段，展示口径保持旧行为', () => {
    const mod = makeMod({ groupPath: 'Mods/②功能', rootFolder: 'Animal Husbandry' });
    expect(modPathSegments(mod, { stripGeneric: true })).toEqual(['②功能', 'Animal Husbandry']);
    expect(modPathSegments(mod)).toEqual(['Mods', '②功能', 'Animal Husbandry']);
    expect(formatModFullPath(mod)).toBe('Mods/②功能/Animal Husbandry');
    expect(modPathSegments({ groupPath: 'Mods/Mods', rootFolder: 'Mods' }, { stripGeneric: true })).toEqual([]);
  });

  it('P2 图二复现：深层子目录挂到父节点下，不再顶层并排', () => {
    const mods = [
      makeMod({ id: 'a', groupPath: 'Mods/②功能', rootFolder: 'Animal Husbandry', name: 'A' }),
      makeMod({ id: 'b', groupPath: 'Mods/②功能', rootFolder: 'BusLocations', name: 'B' }),
      makeMod({ id: 'c', groupPath: 'Mods/②功能/子目录', rootFolder: 'Deep', name: 'C' }),
    ];
    const tree = buildFolderTree(mods);
    expect(tree.roots.map((node) => node.name)).toEqual(['②功能']);
    const parent = tree.roots[0];
    expect(parent.children.map((node) => node.name)).toEqual(['Animal Husbandry', 'BusLocations', '子目录']);
    expect(parent.children[2].children.map((node) => node.name)).toEqual(['Deep']);
    expect(tree.allNodes.every((node) => !['Animal Husbandry', 'BusLocations', 'CustomCaskMod', 'BetterJunimos'].includes(node.name) || node.depth > 0)).toBe(true);
  });

  it('P3 同节点既有子节点又有直属模组：不造虚拟节点，两边都进 subtreeModIds', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'direct', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'child', groupPath: 'Mods/功能/X', rootFolder: 'Y' }),
    ]);
    const parent = tree.byKey.get('folder:功能/X')!;
    expect(parent.mods).toHaveLength(1);
    expect(parent.children).toHaveLength(1);
    expect(parent.subtreeModIds).toEqual(['direct', 'child']);
  });

  it('P4 空路径进入未分组节点', () => {
    const tree = buildFolderTree([makeMod({ id: 'u', groupPath: '', rootFolder: '' })]);
    expect(tree.roots).toEqual([]);
    expect(tree.ungrouped.mods.map((mod) => mod.id)).toEqual(['u']);
    expect(tree.byKey.get(UNGROUPED_FOLDER_KEY)).toBe(tree.ungrouped);
  });
});

describe('v23/T01 · 三态勾选与范围解析', () => {
  it('P5 后代单独勾选 → 父半选；全后代勾选 → 父 checked', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能', rootFolder: 'Y' }),
    ]);
    const parent = tree.roots[0];
    const childX = parent.children[0];
    const childY = parent.children[1];
    expect(getFolderCheckState(parent, new Set([childX.key]))).toBe('indeterminate');
    expect(getFolderCheckState(childX, new Set([childX.key]))).toBe('checked');
    const allKeys = collectDescendantKeys(parent);
    expect(allKeys).toEqual([parent.key, childX.key, childY.key]);
    expect(getFolderCheckState(parent, new Set(allKeys))).toBe('checked');
  });

  it('P6 父子同时勾选时检测范围去重且只含真实模组 id', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能/X', rootFolder: 'Y' }),
    ]);
    const parent = tree.roots[0];
    const child = parent.children[0];
    const ids = resolveCheckModIds(tree, new Set([parent.key, child.key, 'folder:stale']));
    expect(ids).toEqual(['a', 'b']);
  });
});

describe('v23/T01 · 四态排序', () => {
  it('P7 同一按钮四态轮换并回到名称', () => {
    expect(SORT_MODES).toEqual(['name', 'status', 'folder', 'modId']);
    const visited = [SORT_LABELS.name];
    let mode: SortMode = 'name';
    for (let index = 0; index < 4; index += 1) {
      mode = nextSortMode(mode);
      visited.push(SORT_LABELS[mode]);
    }
    expect(visited).toEqual(['名称 A–Z', '状态优先', '文件夹', 'Nexus ID', '名称 A–Z']);
  });

  it('P8 folder 按 rootFolder，modId 取最小值，status 让 outdated 在前', () => {
    const latestZ = makeMod({ id: 'z', name: 'AAA', rootFolder: 'Zulu', nexusModIds: [999], updateStatus: 'latest' });
    const outdatedA = makeMod({ id: 'a', name: 'ZZZ', rootFolder: 'Alpha', nexusModIds: [1, 7], updateStatus: 'outdated' });
    expect(compareModsBySort(outdatedA, latestZ, 'folder')).toBeLessThan(0);
    expect(compareModsBySort(outdatedA, latestZ, 'modId')).toBeLessThan(0);
    expect(compareModsBySort(outdatedA, latestZ, 'status')).toBeLessThan(0);
    expect(compareModsBySort(latestZ, outdatedA, 'name')).toBeLessThan(0);
  });

  it('P9 节点 folder 模式按节点名；其余模式按子树最小代表', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'z', name: 'Zulu', groupPath: 'Mods/Alpha', rootFolder: 'Z' }),
      makeMod({ id: 'a', name: 'Alpha', groupPath: 'Mods/Zulu', rootFolder: 'A' }),
    ]);
    const [alpha, zulu] = tree.roots;
    expect(compareNodesBySort(alpha, zulu, 'folder')).toBeLessThan(0);
    // 非 folder 模式用子树代表模组比较：Alpha 节点代表 Zulu，Zulu 节点代表 Alpha。
    expect(compareNodesBySort(alpha, zulu, 'name')).toBeGreaterThan(0);
  });
});

describe('v23/T02 · reducer 会话态隔离', () => {
  it('P10 folderTreeUi 非枚举初值不影响精确键集，生产 actions 仍可读写', () => {
    const initial = createWorkspaceInitialState();
    expect(Object.keys(initial)).toHaveLength(12);
    expect(Object.prototype.propertyIsEnumerable.call(initial, 'folderTreeUi')).toBe(false);
    expect(initial.folderTreeUi).toEqual({ checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} });
  });

  it('P11 勾选文件夹绝不污染 selectedPackIds / selectedUpdateIds', () => {
    let state = appState();
    state = { ...state, selectedPackIds: ['uuid-1', 'mod:1915'], selectedUpdateIds: ['uuid-2'] };
    const next = workspaceReducer(state, {
      type: 'SET_FOLDER_CHECK',
      keys: ['folder:功能', 'folder:功能', 'folder:功能/X'],
      selected: true,
    });
    expect(next.folderTreeUi.checkedFolderKeys).toEqual(['folder:功能', 'folder:功能/X']);
    expect(next.selectedPackIds).toEqual(['uuid-1', 'mod:1915']);
    expect(next.selectedUpdateIds).toEqual(['uuid-2']);
    const removed = workspaceReducer(next, {
      type: 'SET_FOLDER_CHECK', keys: ['folder:功能'], selected: false,
    });
    expect(removed.folderTreeUi.checkedFolderKeys).toEqual(['folder:功能/X']);
    const cleared = workspaceReducer(removed, { type: 'CLEAR_FOLDER_CHECK' });
    expect(cleared.folderTreeUi.checkedFolderKeys).toEqual([]);
    expect(cleared.folderTreeUi.expandMode).toBe('default');
  });

  it('P12 展开模式清空 overrides；单节点切换按当前有效状态取反', () => {
    let state = appState();
    // 顶层默认展开：首次点击写 false；深层默认折叠：首次点击写 true。
    state = workspaceReducer(state, { type: 'TOGGLE_FOLDER_EXPAND', key: 'folder:A' });
    expect(state.folderTreeUi.expandedOverrides['folder:A']).toBe(false);
    state = workspaceReducer(state, { type: 'TOGGLE_FOLDER_EXPAND', key: 'folder:A' });
    expect(state.folderTreeUi.expandedOverrides['folder:A']).toBe(true);
    state = workspaceReducer(state, { type: 'SET_FOLDER_EXPAND_MODE', mode: 'all' });
    expect(state.folderTreeUi).toEqual({
      checkedFolderKeys: [], expandMode: 'all', expandedOverrides: {},
    });
  });

  it('P13 四态排序合法、非法值忽略；结果显示完成一条即出进度集合', () => {
    let state = appState();
    for (const sort of SORT_MODES) {
      state = workspaceReducer(state, { type: 'SET_LIBRARY_SORT', sort });
      expect(state.librarySort).toBe(sort);
    }
    expect(workspaceReducer(state, { type: 'SET_LIBRARY_SORT', sort: 'unknown' as never })).toBe(state);
    state = { ...state, checkingIds: ['a', 'b'] };
    state = workspaceReducer(state, {
      type: 'APPLY_UPDATE_RESULT',
      id: 'a',
      result: { status: 'latest', updateInfo: null, checkError: '', note: '', degraded: false },
      checkedAt: '2024-01-01T00:00:00Z',
    });
    expect(state.checkingIds).toEqual(['b']);
    state = workspaceReducer(state, { type: 'HYDRATE_LIBRARY', mods: [], meta: {} });
    expect(state.folderTreeUi).toEqual({ checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} });
    // v24：排序为持久化态，hydrate 保留当前值（此处为循环最后一个 SORT_MODES = 'modId'）。
    expect(state.librarySort).toBe('modId');
  });
});
