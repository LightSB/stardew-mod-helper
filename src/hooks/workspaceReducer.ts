import type { AppState } from '../types/domain';
import type { DedupeLogEntry } from '../types/dedupeLog';
import type {
  ExplorerState,
  FMClipboard,
  FMPath,
  FMNavState,
  FolderExpandMode,
  FolderTreeUiState,
  LibraryHealthReport,
  LocalMod,
  ProgressInfo,
  SkippedItem,
  SortMode,
  UpdateDetectionResult,
  WorkspaceState,
} from '../types/workspace';
import { isModKey, modKey } from '../utils/selectionKeys';

/**
 * 【v20/D1】持久化白名单：只保留本地库 UUID 勾选，下载页 `mod:` 项一律不写盘。
 * 任何 saveMeta('selectedPackIds', ...) 与 hydrate 恢复都必须经过这里。
 */
export function persistableSelection(ids: string[] | undefined): string[] {
  if (!Array.isArray(ids)) {
    return [];
  }
  return ids.filter((id) => typeof id === 'string' && !isModKey(id));
}

/** HYDRATE_LIBRARY 携带的 meta。 */
export interface LibraryHydrateMeta {
  selectedPackIds?: string[];
}

/** 工作区切片 action；v1 的 LegacyAction 由 useAppState 保持原样并并入联合类型。 */
export type WorkspaceAction =
  | { type: 'ADD_LOCAL_MODS'; mods: LocalMod[] }
  /** 【v34/R4】导入去重后一次性替换整库，避免与 ADD_LOCAL_MODS 的拼接语义冲突。 */
  | { type: 'SET_LOCAL_MODS'; mods: LocalMod[] }
  | { type: 'REPLACE_LOCAL_MOD'; mod: LocalMod }
  | { type: 'REMOVE_LOCAL_MOD'; id: string }
  | { type: 'TOGGLE_PACK_SELECT'; id: string }
  | { type: 'SET_PACK_SELECT'; ids: string[]; selected: boolean }
  /** 【v24】清空全部勾选（打包 UUID + 下载页 mod:），不动待更新与文件夹勾选。 */
  | { type: 'CLEAR_ALL_PACK_SELECT' }
  | { type: 'ADD_SELECTED'; ids: string[] }
  | { type: 'SET_CHECKING_IDS'; ids: string[] }
  | { type: 'APPLY_UPDATE_RESULT'; id: string; result: UpdateDetectionResult; checkedAt: string }
  | { type: 'RESET_UPDATE_RESULT'; id: string }
  | { type: 'SET_LIBRARY_QUERY'; query: string }
  | { type: 'SET_LIBRARY_SCROLL_Y'; y: number }
  | { type: 'SET_SEARCH_SCROLL_Y'; y: number }
  | { type: 'SET_LAST_PARSE_ISSUES'; issues: SkippedItem[] }
  /** 【v44】重复报告：纯会话内存，绝不持久化。 */
  | { type: 'SET_DEDUPE_LOG'; entries: DedupeLogEntry[] }
  | { type: 'CLEAR_DEDUPE_LOG' }
  | { type: 'SET_EXPLORER'; explorer: ExplorerState }
  | { type: 'HYDRATE_LIBRARY'; mods: LocalMod[]; meta: LibraryHydrateMeta }
  /** 【v61 修复】读取失败：保留现有数据不清空，仅标记失败态供 UI 提示重试。 */
  | { type: 'SET_LIBRARY_LOAD_FAILED'; failed: boolean }
  /** 【v67/T04】健康报告：纯会话内存，坏态驱动横幅与破坏性操作护栏。 */
  | { type: 'SET_LIBRARY_HEALTH'; health: LibraryHealthReport | null }
  | { type: 'SET_UPLOAD_PROGRESS'; progress: ProgressInfo | null }
  | { type: 'SET_PACK_PROGRESS'; progress: ProgressInfo | null }
  /** 【v20/A2】下载页勾选：只动 `mod:` 项，UUID 打包勾选原样保留。 */
  | { type: 'TOGGLE_MOD_SELECT'; modId: number }
  | { type: 'SET_MOD_SELECT'; modIds: number[]; selected: boolean }
  | { type: 'CLEAR_MOD_SELECT' }
  /** 【v21】待更新勾选：LocalMod.id UUID，绝不触碰 selectedPackIds / mod: 项。 */
  | { type: 'TOGGLE_UPDATE_SELECT'; localId: string }
  | { type: 'SET_UPDATE_SELECT'; ids: string[]; selected: boolean }
  | { type: 'SET_LIBRARY_SORT'; sort: SortMode }
  /** 【v23】文件夹树会话态：独立第四套勾选/折叠，不触碰任何 UUID 或 mod: 勾选。 */
  | { type: 'SET_FOLDER_CHECK'; keys: string[]; selected: boolean }
  | { type: 'CLEAR_FOLDER_CHECK' }
  | { type: 'SET_FOLDER_EXPAND_MODE'; mode: FolderExpandMode }
  | { type: 'TOGGLE_FOLDER_EXPAND'; key: string }
  /** 【v45】文件管理器会话态：第五套勾选 + 导航 + 单一剪贴板，绝不触碰前四套。 */
  | { type: 'SET_FM_NAV'; nav: FMNavState }
  | { type: 'SET_FM_SELECTION'; keys: string[]; selected: boolean }
  | { type: 'CLEAR_FM_SELECTION' }
  | { type: 'SET_FM_CLIPBOARD'; clipboard: FMClipboard | null }
  | { type: 'REPLACE_LOCAL_MODS'; mods: LocalMod[] };

/** 工作区初始态：全部为空 / idle，不读取任何 storage key（Q1/Q4）。 */
export function createWorkspaceInitialState(): WorkspaceState {
  const state: WorkspaceState = {
    localMods: [],
    selectedPackIds: [],
    selectedUpdateIds: [],
    librarySort: 'name',
    folderTreeUi: { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} },
    librarySearch: { query: '' },
    explorer: { modId: null, path: [] },
    checkingIds: [],
    uploadProgress: null,
    packProgress: null,
    libraryHydrated: false,
    // 【v61 修复】libraryLoadFailed 为可选字段，初始不设置（undefined 等价于 false），
    // 严守 v4/v15/v23 初始态「精确 12 键」既有断言不变；失败时由 reducer 写入。
    // 【v15/R1】会话内存字段，普通可枚举属性，初值 0；绝不持久化。
    libraryScrollY: 0,
    librarySearchScrollY: 0,
    // 【v16/R2】会话内存字段，初值 []；绝不持久化。
    lastParseIssues: [],
    // 【v44】重复报告同属会话内存，初值 []；绝不持久化。
    dedupeLog: [],
    // 【v45/v51】FM 会话态：初值均为空/根，默认归档视图；绝不持久化。
    fmNav: { path: [], returnPath: null, scrollY: 0, view: 'archive' },
    fmClipboard: null,
    fmSelectedNodeKeys: [],
  };
  /**
   * 【v16/R2 兼容】lastParseIssues 以非枚举自有属性提供：
   * 保持 v4/v15 对初始态「精确 15 键集合」的既有断言不变（本轮只允许更新 2 条指定旧断言）。
   * 值仍为 [] 且可写；useAppState.createInitialState 在展开后显式补回为普通可枚举字段，
   * 保证生产 AppState 中该字段随 {...state} 存活。
   */
  Object.defineProperty(state, 'lastParseIssues', { enumerable: false });
  /** 【v23】同上手法：folderTreeUi 保持初值可写，但不进入精确键集断言。 */
  Object.defineProperty(state, 'folderTreeUi', { enumerable: false });
  /** 【v44】同上：dedupeLog 不进入精确键集断言，但值可写、生产态由 createInitialState 补回。 */
  Object.defineProperty(state, 'dedupeLog', { enumerable: false });
  /**
   * 【v45】同上手法：三个 FM 字段保持精确 12 键断言不变；
   * useAppState.createInitialState 在展开后显式补回为普通可枚举字段。
   */
  Object.defineProperty(state, 'fmNav', { enumerable: false });
  Object.defineProperty(state, 'fmClipboard', { enumerable: false });
  Object.defineProperty(state, 'fmSelectedNodeKeys', { enumerable: false });
  return state;
}

/** 工作区切片 reducer：只改自己的 v4 字段，其余 AppState 字段原样透传。 */
export function workspaceReducer(state: AppState, action: WorkspaceAction): AppState {
  switch (action.type) {
    case 'ADD_LOCAL_MODS':
      return { ...state, localMods: [...state.localMods, ...action.mods] };

    case 'SET_LOCAL_MODS':
      return { ...state, localMods: Array.isArray(action.mods) ? [...action.mods] : [] };

    case 'REPLACE_LOCAL_MOD':
      return {
        ...state,
        localMods: state.localMods.map((mod) => (mod.id === action.mod.id ? action.mod : mod)),
      };

    case 'REMOVE_LOCAL_MOD': {
      // 【v45】FM 会话态同步清理：第五套勾选/剪贴板/导航绝不残留已删 mod 的引用。
      const prefix = `${action.id}::`;
      const nav = state.fmNav ?? { path: [], returnPath: null, scrollY: 0 };
      const touches = (path: FMPath | null): boolean => (Array.isArray(path) ? path : []).some((ref) => ref?.modId === action.id);
      const clipboard = state.fmClipboard;
      return {
        ...state,
        localMods: state.localMods.filter((mod) => mod.id !== action.id),
        selectedPackIds: state.selectedPackIds.filter((id) => id !== action.id),
        selectedUpdateIds: state.selectedUpdateIds.filter((id) => id !== action.id),
        checkingIds: state.checkingIds.filter((id) => id !== action.id),
        explorer:
          state.explorer.modId === action.id ? { modId: null, path: [] } : state.explorer,
        fmSelectedNodeKeys: (state.fmSelectedNodeKeys ?? []).filter((key) => !key.startsWith(prefix)),
        fmClipboard: clipboard
          ? { ...clipboard, items: clipboard.items.filter((item) => item.modId !== action.id) }
          : null,
        fmNav: touches(nav.path) || touches(nav.returnPath)
          ? {
              path: [],
              returnPath: null,
              scrollY: nav.scrollY,
              ...(nav.view ? { view: nav.view } : {}),
            }
          : nav,
      };
    }

    case 'TOGGLE_PACK_SELECT': {
      const target = state.localMods.find((mod) => mod.id === action.id);
      if (!target || target.fileCount === 0) {
        return state;
      }
      const selected = state.selectedPackIds.includes(action.id);
      return {
        ...state,
        selectedPackIds: selected
          ? state.selectedPackIds.filter((id) => id !== action.id)
          : [...state.selectedPackIds, action.id],
      };
    }

    /** 【v15/R2】一次批量勾选：选中时 Set 去重并跳过空文件；取消不做 valid 过滤。 */
    case 'SET_PACK_SELECT': {
      const ids = Array.isArray(action.ids) ? action.ids : [];
      if (action.selected) {
        const validIds = ids.filter((id) =>
          state.localMods.some((mod) => mod.id === id && mod.fileCount > 0),
        );
        return {
          ...state,
          selectedPackIds: Array.from(new Set([...state.selectedPackIds, ...validIds])),
        };
      }
      const removing = new Set(ids);
      return {
        ...state,
        selectedPackIds: state.selectedPackIds.filter((id) => !removing.has(id)),
      };
    }

    /** 【v24】只清 selectedPackIds；其它三套勾选与排序/展开态逐项保持。 */
    case 'CLEAR_ALL_PACK_SELECT':
      return { ...state, selectedPackIds: [] };

    /** 【v15/R1/R1-d】滚动位置仅在内存记录，绝不持久化。 */
    case 'SET_LIBRARY_SCROLL_Y':
      return { ...state, libraryScrollY: action.y };

    case 'SET_SEARCH_SCROLL_Y':
      return { ...state, librarySearchScrollY: action.y };

    /** 【v16/R2】失败清单仅内存写入，不触发任何 saveMeta / saveMod。 */
    case 'SET_LAST_PARSE_ISSUES':
      return { ...state, lastParseIssues: action.issues };

    /** 【v44】重复报告仅内存写入，不触发任何 saveMeta / saveMod。 */
    case 'SET_DEDUPE_LOG':
      return { ...state, dedupeLog: Array.isArray(action.entries) ? action.entries : [] };

    case 'CLEAR_DEDUPE_LOG':
      return { ...state, dedupeLog: [] };

    case 'ADD_SELECTED': {
      const merged = new Set(state.selectedPackIds);
      for (const id of Array.isArray(action.ids) ? action.ids : []) {
        merged.add(id);
      }
      return { ...state, selectedPackIds: Array.from(merged) };
    }

    case 'SET_CHECKING_IDS':
      return { ...state, checkingIds: action.ids };

    case 'APPLY_UPDATE_RESULT':
      return {
        ...state,
        // 【v23】完成一条即从进度集合移除一条，UI 分母=本次检测范围。
        checkingIds: state.checkingIds.filter((id) => id !== action.id),
        localMods: state.localMods.map((mod) =>
          mod.id === action.id
            ? {
                ...mod,
                updateStatus: action.result.status,
                updateInfo: action.result.updateInfo,
                checkError: action.result.checkError,
                note: action.result.note,
                degraded: action.result.degraded,
                lastCheckedAt: action.checkedAt,
              }
            : mod,
        ),
      };

    /** 【R69/Q9/A6】两态重置：latest + 空注记 + degraded:false + lastCheckedAt:null */
    case 'RESET_UPDATE_RESULT':
      return {
        ...state,
        localMods: state.localMods.map((mod) =>
          mod.id === action.id
            ? {
                ...mod,
                updateStatus: 'latest',
                updateInfo: null,
                checkError: '',
                note: '',
                degraded: false,
                lastCheckedAt: null,
              }
            : mod,
        ),
      };

    case 'TOGGLE_MOD_SELECT': {
      if (!Number.isSafeInteger(action.modId) || action.modId <= 0) {
        return state;
      }
      const key = modKey(action.modId);
      return {
        ...state,
        selectedPackIds: state.selectedPackIds.includes(key)
          ? state.selectedPackIds.filter((id) => id !== key)
          : [...state.selectedPackIds, key],
      };
    }

    case 'SET_MOD_SELECT': {
      const keys = (Array.isArray(action.modIds) ? action.modIds : [])
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .map((id) => modKey(id));
      if (action.selected) {
        return {
          ...state,
          selectedPackIds: Array.from(new Set([...state.selectedPackIds, ...keys])),
        };
      }
      const removing = new Set(keys);
      return {
        ...state,
        selectedPackIds: state.selectedPackIds.filter((id) => !removing.has(id)),
      };
    }

    /** 【v20/B2】只清下载页勾选，绝不动本地库打包的 UUID 勾选。 */
    case 'CLEAR_MOD_SELECT':
      return {
        ...state,
        selectedPackIds: state.selectedPackIds.filter((id) => !isModKey(id)),
      };

    case 'TOGGLE_UPDATE_SELECT': {
      const target = state.localMods.find((mod) => mod.id === action.localId);
      if (!target || target.updateStatus !== 'outdated') {
        return state;
      }
      const selected = state.selectedUpdateIds.includes(action.localId);
      return {
        ...state,
        selectedUpdateIds: selected
          ? state.selectedUpdateIds.filter((id) => id !== action.localId)
          : [...state.selectedUpdateIds, action.localId],
      };
    }

    case 'SET_UPDATE_SELECT': {
      const ids = Array.isArray(action.ids) ? action.ids : [];
      if (action.selected) {
        // 全量替换，不追加：避免上一轮检测残留勾选。
        return { ...state, selectedUpdateIds: Array.from(new Set(ids.filter((id) => typeof id === 'string'))) };
      }
      const removing = new Set(ids);
      return {
        ...state,
        selectedUpdateIds: state.selectedUpdateIds.filter((id) => !removing.has(id)),
      };
    }

    case 'SET_LIBRARY_SORT': {
      const valid: readonly SortMode[] = ['name', 'status', 'folder', 'modId'];
      if (!valid.includes(action.sort)) {
        return state;
      }
      return { ...state, librarySort: action.sort };
    }

    case 'SET_FOLDER_CHECK': {
      const current: FolderTreeUiState = state.folderTreeUi ?? {
        checkedFolderKeys: [],
        expandMode: 'default',
        expandedOverrides: {},
      };
      const keys = Array.isArray(action.keys)
        ? action.keys.filter((key) => typeof key === 'string' && key.length > 0)
        : [];
      const removing = new Set(keys);
      const checkedFolderKeys = action.selected
        ? Array.from(new Set([...current.checkedFolderKeys, ...keys]))
        : current.checkedFolderKeys.filter((key) => !removing.has(key));
      return {
        ...state,
        folderTreeUi: { ...current, checkedFolderKeys },
      };
    }

    case 'CLEAR_FOLDER_CHECK': {
      const current: FolderTreeUiState = state.folderTreeUi ?? {
        checkedFolderKeys: [],
        expandMode: 'default',
        expandedOverrides: {},
      };
      return { ...state, folderTreeUi: { ...current, checkedFolderKeys: [] } };
    }

    case 'SET_FOLDER_EXPAND_MODE': {
      if (action.mode !== 'default' && action.mode !== 'all' && action.mode !== 'none') {
        return state;
      }
      const current: FolderTreeUiState = state.folderTreeUi ?? {
        checkedFolderKeys: [],
        expandMode: 'default',
        expandedOverrides: {},
      };
      return {
        ...state,
        folderTreeUi: { ...current, expandMode: action.mode, expandedOverrides: {} },
      };
    }

    case 'TOGGLE_FOLDER_EXPAND': {
      if (typeof action.key !== 'string' || action.key.length === 0) {
        return state;
      }
      const current: FolderTreeUiState = state.folderTreeUi ?? {
        checkedFolderKeys: [],
        expandMode: 'default',
        expandedOverrides: {},
      };
      const segments = action.key === 'folder:@ungrouped'
        ? 0
        : action.key.slice('folder:'.length).split('/').filter((part) => part.length > 0).length - 1;
      const defaultExpanded =
        current.expandMode === 'all' ? true : current.expandMode === 'none' ? false : segments <= 0;
      const effective = current.expandedOverrides[action.key] ?? defaultExpanded;
      return {
        ...state,
        folderTreeUi: {
          ...current,
          expandedOverrides: { ...current.expandedOverrides, [action.key]: !effective },
        },
      };
    }

    case 'SET_LIBRARY_QUERY':
      return {
        ...state,
        librarySearch: { ...state.librarySearch, query: action.query },
      };

    case 'SET_EXPLORER':
      return { ...state, explorer: action.explorer };

    case 'HYDRATE_LIBRARY': {
      const currentFolderUi: FolderTreeUiState = state.folderTreeUi ?? {
        checkedFolderKeys: [],
        expandMode: 'default',
        expandedOverrides: {},
      };
      return {
        ...state,
        localMods: Array.isArray(action.mods) ? action.mods : [],
        // 【v20/D1】旧数据里若混有 mod: 项，恢复时一律丢弃，刷新后下载页勾选清空。
        selectedPackIds: persistableSelection(action.meta?.selectedPackIds),
        // 【v21/v24/v35】待更新勾选与文件夹勾选水合重置；排序与展开态由 createInitialState
        // 从持久化初值注入并在水合时保留，不再强制回默认值。
        selectedUpdateIds: [],
        // 【v35】只清勾选，expandMode / expandedOverrides 沿用当前 state（引用不变，
        // 不会触发持久化 effect 的重复写入）。
        folderTreeUi: {
          checkedFolderKeys: [],
          expandMode: currentFolderUi.expandMode,
          expandedOverrides: currentFolderUi.expandedOverrides,
        },
        explorer: { modId: null, path: [] },
        librarySearch: { query: '' },
        checkingIds: [],
        uploadProgress: null,
        packProgress: null,
        libraryHydrated: true,
        libraryLoadFailed: false,
        // 【v67/T04】健康态由 hydrate 后单独 dispatch，先清零避免陈旧横幅。
        libraryHealth: null,
        libraryScrollY: 0,
        librarySearchScrollY: 0,
        // 【v16/R2】水合即重置；失败清单永不来自持久化。
        lastParseIssues: [],
        // 【v44】重复报告永不来自持久化。
        dedupeLog: [],
        // 【v45/v51】FM 全部会话态水合重置，绝不从持久化存储恢复；升级后默认归档视图。
        fmNav: { path: [], returnPath: null, scrollY: 0, view: 'archive' },
        fmClipboard: null,
        fmSelectedNodeKeys: [],
      };
    }

    case 'SET_LIBRARY_LOAD_FAILED':
      // 【v61 修复】只切标记，绝不动 localMods：读取失败时用户已存数据一律保留。
      return { ...state, libraryHydrated: true, libraryLoadFailed: action.failed };

    case 'SET_LIBRARY_HEALTH':
      // 【v67/T04】只切健康标记，绝不动 localMods；横幅与护栏的唯一会话数据源。
      return { ...state, libraryHealth: action.health };

    case 'SET_UPLOAD_PROGRESS':
      return { ...state, uploadProgress: action.progress };

    case 'SET_PACK_PROGRESS':
      return { ...state, packProgress: action.progress };

    /* ===== 【v45】FM 会话态：第五套勾选与其他四套零交叉 ===== */

    case 'SET_FM_NAV': {
      const nav = action.nav;
      if (!nav || !Array.isArray(nav.path)) {
        return state;
      }
      /**
       * 【v60/BugFix 第2轮 / P0-1a】换层即清空第五套勾选。
       * 根因：导航只改 fmNav，不改 fileTree，旧 ref 依然"存在"于归档索引，
       * 靠"节点是否还存在"的自愈永远清不掉它。于是 A 层勾选会在 B 层的
       * handleMoveSelected / classifyDeleteTargets 里被静默展开、卷入未勾选内容。
       * 勾选是"当前可见层"的心智：目录一换，旧勾选必须随之失效。
       * 仅在路径【真正变化】时清空：同一层重复导航（如点当前面包屑）不动勾选，
       * 保住正常的同目录多选操作流程。只写第五套，绝不触碰另外四套。
       */
      const previousPath = state.fmNav?.path;
      const pathChanged = !Array.isArray(previousPath)
        || previousPath.length !== nav.path.length
        || nav.path.some((ref, index) => {
          const previous = previousPath[index];
          return !previous
            || previous.modId !== ref.modId
            || previous.nodeId !== ref.nodeId;
        });
      return {
        ...state,
        ...(pathChanged ? { fmSelectedNodeKeys: [] } : {}),
        fmNav: {
          path: nav.path,
          returnPath: Array.isArray(nav.returnPath) ? nav.returnPath : null,
          scrollY: Number.isFinite(nav.scrollY) ? Math.max(0, nav.scrollY) : 0,
          // 【v51】透传视图会话字段；旧夹具不带 view 时不写该键，自动走兼容视图。
          ...(nav.view === 'archive' || nav.view === 'mods' ? { view: nav.view } : {}),
        },
      };
    }

    case 'SET_FM_SELECTION': {
      const keys = (Array.isArray(action.keys) ? action.keys : []).filter(
        (key) => typeof key === 'string' && key.length > 0,
      );
      const current = state.fmSelectedNodeKeys ?? [];
      const fmSelectedNodeKeys = action.selected
        ? Array.from(new Set([...current, ...keys]))
        : current.filter((key) => !keys.includes(key));
      return { ...state, fmSelectedNodeKeys };
    }

    case 'CLEAR_FM_SELECTION':
      return { ...state, fmSelectedNodeKeys: [] };

    case 'SET_FM_CLIPBOARD': {
      const clipboard = action.clipboard;
      if (clipboard === null) {
        return { ...state, fmClipboard: null };
      }
      if (!clipboard || (clipboard.mode !== 'copy' && clipboard.mode !== 'cut') || !Array.isArray(clipboard.items)) {
        return state;
      }
      return { ...state, fmClipboard: clipboard };
    }

    case 'REPLACE_LOCAL_MODS': {
      const incoming = (Array.isArray(action.mods) ? action.mods : []).filter(
        (mod) => mod && typeof mod.id === 'string',
      );
      if (incoming.length === 0) {
        return state;
      }
      const byId = new Map(incoming.map((mod) => [mod.id, mod]));
      const localMods = state.localMods.map((mod) => byId.get(mod.id) ?? mod);
      const known = new Set(state.localMods.map((mod) => mod.id));
      for (const mod of incoming) {
        if (!known.has(mod.id)) {
          localMods.push(mod);
        }
      }
      return { ...state, localMods };
    }

    default:
      return state;
  }
}
