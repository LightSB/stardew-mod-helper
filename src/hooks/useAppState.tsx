import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import { apiPath, APP_CONFIG, resolveGameId } from '../config';
import * as dbService from '../services/dbService';
import { executeDownloadPlan } from '../services/downloadService';
import { exportLibrary as exportLibraryFile, type ExportFormat } from '../services/exportService';
import { buildDownloadPlan, buildParsedMod, parseModIds } from '../services/modParser';
import {
  fetchFiles,
  fetchGraphqlMod,
  fetchModImages,
  fetchModInfo,
  validateKey,
} from '../services/nexusApi';
import {
  detectAllUpdates,
  detectModUpdate,
  extractNexusModIds,
  UPDATE_MESSAGES,
} from '../services/updateService';
import {
  buildPackFileName,
  findManifestPath,
  packTreeToZip,
  parseManifestText,
  parseModsZip,
  patchManifestName,
} from '../services/zipService';
import type {
  AppState,
  DownloadPlan,
  FontMode,
  HistoryEntry,
  KeyStatus,
  ParsedMod,
  PremiumTier,
  TabKey,
  ThemeMode,
} from '../types/domain';
import type {
  BatchSuffixSummary,
  FolderExpandMode,
  FolderTreeUiState,
  FSTreeNode,
  LocalMod,
  ProgressInfo,
  ProgressTarget,
  SkippedItem,
  SortMode,
  UpdateDetectionResult,
  WriteManifestResult,
  WriteTextFileResult,
} from '../types/workspace';
import { copyText, downloadBlobFile } from '../utils/download';
import { formatError } from '../utils/errors';
import { analyzeModDedupe, compareModVersions, getModDedupeKey } from '../utils/modDedupe';
import { collectOutdatedModIds } from '../utils/outdatedMods';
import { splitSelection } from '../utils/selectionKeys';
import { normalizeGameVersion } from '../utils/version';
import * as fsTree from '../utils/fsTree';
import { matchModsByInputIds } from '../utils/idSelect';
import { useLocalStorage } from './useLocalStorage';
import { useToast } from './useToast';
import {
  createWorkspaceInitialState,
  persistableSelection,
  workspaceReducer,
  type WorkspaceAction,
} from './workspaceReducer';

export interface AppActions {
  setKey(apiKey: string): void;
  clearKey(): void;
  validate(): Promise<void>;
  setIdsInput(value: string): void;
  resolveMods(input?: string): Promise<void>;
  selectFile(modId: number, fileId: number): void;
  toggleChinese(modId: number): void;
  download(modId: number, manualAction?: 'open' | 'copy'): Promise<void>;
  /** 【v20/A2-A4】下载页勾选：只动 `mod:` 命名空间，不触碰 UUID 打包勾选、不持久化。 */
  toggleModSelect(modId: number): void;
  setModSelect(modIds: number[], selected: boolean): void;
  copySelectedModLinks(): Promise<void>;
  /** 【v20/B3-B4】本地库待更新 ID 复制与跳转下载页。 */
  copyOutdatedIds(): Promise<void>;
  goOutdatedToDownload(): Promise<void>;
  /** 【v21】待更新勾选与排序：均为会话内存，三态勾选严格隔离。 */
  toggleUpdateSelect(localId: string): void;
  setUpdateSelect(ids: string[], selected: boolean): void;
  setLibrarySort(sort: SortMode): void;
  /** 【v23】文件夹树：第四套会话勾选/折叠，与三套既有勾选完全隔离。 */
  setFolderCheck(keys: string[], selected: boolean): void;
  clearFolderCheck(): void;
  setFolderExpandMode(mode: FolderExpandMode): void;
  toggleFolderExpand(key: string): void;
  /** 【新增 R27】按历史记录再次下载；默认仅重下该记录文件，不带汉化/前置（Q5） */
  redownload(entry: HistoryEntry, manualAction?: 'open' | 'copy'): Promise<void>;
  setTheme(theme: ThemeMode): void;
  /** 【v24】一键切换内置字体 / 系统字体。 */
  setFontMode(mode: FontMode): void;
  setTab(tab: TabKey): void;
  clearHistory(): void;

  /* ===== v3 工作区保留（上传/勾选/检测/打包/进度） ===== */
  uploadFolderZip(file: File): Promise<void>;
  uploadSingleZips(files: File[]): Promise<void>;
  togglePackSelect(localId: string): void;
  /** 【v15/R2】一次 dispatch + 一次 saveMeta 的批量勾选（Set 去重、跳过不可勾选）。 */
  setPackSelect(ids: string[], selected: boolean): void;
  /** 【v24】清空全部打包/下载页勾选，并同步清空 IndexedDB meta。 */
  clearPackSelection(): void;
  /** 【v15/R1/R1-d】滚动位置仅内存，绝不持久化。 */
  setLibraryScrollY(y: number): void;
  setSearchScrollY(y: number): void;
  removeLocalMod(localId: string): void;
  /** targetLocalIds: undefined=全量；[]=所选为空；非空=仅检测指定 LocalMod.id。 */
  checkUpdates(force?: boolean, targetLocalIds?: string[]): Promise<void>;
  checkOneUpdate(localId: string, force?: boolean): Promise<void>;
  packSelected(): Promise<void>;
  setProgress(target: ProgressTarget, progress: ProgressInfo | null): void;

  /* ===== v4 新增：模组库搜索 / ID 勾选 / 文件树浏览与编辑 ===== */
  setLibraryQuery(query: string): void;
  selectByIds(input: string): void;
  openFolder(modId: string, origin?: 'library' | 'search'): void;
  navigateInto(nodeId: string): void;
  navigateUp(): void;
  closeFolder(): void;
  pickFilesIntoNode(modId: string, parentId: string | null, files: File[]): Promise<void>;
  addFolderIntoNode(modId: string, parentId: string | null, name: string): void;
  renameNode(modId: string, nodeId: string, name: string): void;
  deleteNode(modId: string, nodeId: string): void;
  /** 【v12】唯一改写 manifest 文本并同步 LocalMod 字段的入口；失败不 dispatch、不落库、不 toast。 */
  writeManifest(modId: string, nodeId: string, text: string): Promise<WriteManifestResult>;
  /** 【v17】通用文本文件写入口：原样写回 JSON 文本，不解析也不改任何 manifest 专属字段。 */
  writeTextFile(modId: string, nodeId: string, text: string): Promise<WriteTextFileResult>;
  /** 【v12/R4b】逐模组调用 writeManifest，失败隔离并返回汇总。 */
  appendNameSuffixToAll(suffix: string): Promise<BatchSuffixSummary>;
  /** 【v14】只对勾选模组追加后缀，作用范围外模组零改动。 */
  appendNameSuffixToSelected(suffix: string): Promise<BatchSuffixSummary>;

  /* ===== v4 新增：库管理 / 导出 / 启动恢复 ===== */
  exportLibrary(format: ExportFormat): void;
  clearLocalLibrary(): void;
  hydrateLibrary(): Promise<void>;
  /** 【v16/R2】清空最近一次解析失败清单（面板「关闭」入口）；仅内存，不持久化。 */
  clearParseIssues(): void;
}

type LegacyAction =
  | { type: 'SET_KEY'; value: string }
  | { type: 'CLEAR_KEY' }
  | {
      type: 'SET_KEY_STATUS';
      status: KeyStatus;
      tier: PremiumTier;
      userName: string | null;
      message: string;
    }
  | { type: 'SET_IDS_INPUT'; value: string }
  | { type: 'START_RESOLVE'; ids: number[] }
  | { type: 'FINISH_RESOLVE'; mods: ParsedMod[] }
  | { type: 'MOD_ERROR'; modId: number; error: string | null }
  | { type: 'SELECT_FILE'; modId: number; fileId: number }
  | { type: 'TOGGLE_CHINESE'; modId: number }
  | { type: 'ADD_HISTORY'; entries: HistoryEntry[] }
  | { type: 'CLEAR_HISTORY' }
  | { type: 'SET_THEME'; theme: ThemeMode }
  | { type: 'SET_FONT_MODE'; mode: FontMode }
  | { type: 'SET_TAB'; tab: TabKey };

type ReducerAction = LegacyAction | WorkspaceAction;

const MAX_HISTORY = 200;

const VALID_SORT_MODES: readonly SortMode[] = ['name', 'status', 'folder', 'modId'];

/** localStorage 中的排序值必须过四态白名单，非法一律回退 'name'。 */
function normalizeStoredSort(value: unknown): SortMode {
  return VALID_SORT_MODES.includes(value as SortMode) ? (value as SortMode) : 'name';
}

/** localStorage 中的字体值必须是合法枚举，非法回退系统字体。 */
function normalizeStoredFontMode(value: unknown): FontMode {
  return value === 'custom' ? 'custom' : 'system';
}

/** 【v40】主导航持久化值必须过三态白名单；缺失/非法一律回 download。 */
function normalizeStoredTab(value: unknown): TabKey {
  return value === 'workspace' || value === 'settings' ? value : 'download';
}

/** 【v35】持久化的文件夹展开态：只含展开相关字段，绝不包含 checkedFolderKeys。 */
export interface StoredFolderExpandUi {
  expandMode: FolderExpandMode;
  expandedOverrides: Record<string, boolean>;
}

const VALID_FOLDER_EXPAND_MODES: readonly FolderExpandMode[] = ['default', 'all', 'none'];

/** 默认展开态常量：避免每次渲染创建新对象导致 useLocalStorage 的 removeValue 依赖抖动。 */
const DEFAULT_FOLDER_EXPAND_UI: StoredFolderExpandUi = {
  expandMode: 'default',
  expandedOverrides: {},
};

/**
 * 【v35】展开态脏数据归一化：expandMode 只收三态白名单；
 * expandedOverrides 只保留 string key + boolean value 的条目，数组/非对象一律回空。
 * 纯函数零副作用，初始化与测试共用同一口径。
 */
export function normalizeStoredFolderExpandUi(value: unknown): StoredFolderExpandUi {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { expandMode: 'default', expandedOverrides: {} };
  }
  const source = value as Record<string, unknown>;
  const expandMode: FolderExpandMode = VALID_FOLDER_EXPAND_MODES.includes(
    source.expandMode as FolderExpandMode,
  )
    ? (source.expandMode as FolderExpandMode)
    : 'default';
  const rawOverrides = source.expandedOverrides;
  const expandedOverrides: Record<string, boolean> = {};
  if (rawOverrides !== null && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)) {
    for (const [key, flag] of Object.entries(rawOverrides as Record<string, unknown>)) {
      if (typeof key === 'string' && key.length > 0 && typeof flag === 'boolean') {
        expandedOverrides[key] = flag;
      }
    }
  }
  return { expandMode, expandedOverrides };
}

/** 【R67/Q7】只在「一个都没识别到」时给一条友好提示；有结果不弹，以模组库列表为准。 */
function pushManifestToasts(
  modCount: number,
  pushToast: (message: string, type?: 'success' | 'error' | 'info') => void,
): void {
  if (modCount === 0) {
    pushToast('未在压缩包中识别到模组，请确认 zip 内含 manifest.json', 'info');
  }
}

function createInitialState(
  apiKey: string,
  history: HistoryEntry[],
  theme: ThemeMode,
  lastIds: string,
  librarySort: SortMode = 'name',
  fontMode: FontMode = 'system',
  storedFolderExpandUi: StoredFolderExpandUi = DEFAULT_FOLDER_EXPAND_UI,
  storedTab: TabKey = 'download',
): AppState {
  const folderExpandUi = normalizeStoredFolderExpandUi(storedFolderExpandUi);
  return {
    apiKey,
    keyStatus: 'unset',
    tier: 'standard',
    userName: null,
    keyMessage: apiKey.length > 0 ? '密钥已保存在本机，将自动识别' : '',
    idsInput: lastIds,
    mods: [],
    loadingIds: [],
    loadErrors: {},
    selectedFiles: {},
    includeChinese: {},
    history: Array.isArray(history) ? history.slice(0, MAX_HISTORY) : [],
    theme: theme === 'dark' ? 'dark' : 'light',
    fontMode: normalizeStoredFontMode(fontMode),
    tab: normalizeStoredTab(storedTab),
    ...createWorkspaceInitialState(),
    // 【v15/R1】两滚动字段显式声明为 0（会话内存，绝不持久化）。
    libraryScrollY: 0,
    librarySearchScrollY: 0,
    // 【v16/R2】上游为非枚举会话字段，展开会丢失，此处显式补回为普通可枚举字段。
    lastParseIssues: [],
    // 【v23/v35】同上：folderTreeUi 在生产态恢复为普通可枚举字段；
    // 展开态由持久化入参注入，勾选态仍恒为空（勾选永不持久化）。
    folderTreeUi: {
      checkedFolderKeys: [],
      expandMode: folderExpandUi.expandMode,
      expandedOverrides: folderExpandUi.expandedOverrides,
    } as FolderTreeUiState,
    // 【v24】持久化排序覆盖工作区初值；默认仍是 'name'。
    librarySort: normalizeStoredSort(librarySort),
  };
}

function reducer(state: AppState, action: ReducerAction): AppState {
  switch (action.type) {
    case 'SET_KEY':
      return {
        ...state,
        apiKey: action.value,
        keyStatus: 'unset',
        tier: 'standard',
        userName: null,
        keyMessage: action.value.length > 0 ? '密钥已更新，将自动识别' : '',
      };
    case 'CLEAR_KEY':
      return {
        ...state,
        apiKey: '',
        keyStatus: 'unset',
        tier: 'standard',
        userName: null,
        keyMessage: '',
      };
    case 'SET_KEY_STATUS':
      return {
        ...state,
        keyStatus: action.status,
        tier: action.tier,
        userName: action.userName,
        keyMessage: action.message,
      };
    case 'SET_IDS_INPUT':
      return { ...state, idsInput: action.value };
    case 'START_RESOLVE':
      return {
        ...state,
        loadingIds: action.ids,
        loadErrors: {},
        mods: [],
        selectedFiles: {},
        includeChinese: {},
      };
    case 'FINISH_RESOLVE': {
      const selectedFiles: Record<number, number> = {};
      const includeChinese: Record<number, boolean> = {};
      for (const mod of action.mods) {
        if (mod.mainFile) {
          selectedFiles[mod.modId] = mod.mainFile.file_id;
        }
        includeChinese[mod.modId] = false;
      }
      return {
        ...state,
        loadingIds: [],
        mods: action.mods,
        selectedFiles,
        includeChinese,
      };
    }
    case 'MOD_ERROR': {
      const loadErrors = { ...state.loadErrors };
      if (action.error) {
        loadErrors[action.modId] = action.error;
      } else {
        delete loadErrors[action.modId];
      }
      return { ...state, loadErrors };
    }
    case 'SELECT_FILE':
      return {
        ...state,
        selectedFiles: { ...state.selectedFiles, [action.modId]: action.fileId },
      };
    case 'TOGGLE_CHINESE':
      return {
        ...state,
        includeChinese: {
          ...state.includeChinese,
          [action.modId]: !state.includeChinese[action.modId],
        },
      };
    case 'ADD_HISTORY':
      return { ...state, history: [...action.entries, ...state.history].slice(0, MAX_HISTORY) };
    case 'CLEAR_HISTORY':
      return { ...state, history: [] };
    case 'SET_THEME':
      return { ...state, theme: action.theme };
    case 'SET_FONT_MODE':
      return { ...state, fontMode: action.mode };
    case 'SET_TAB':
      return { ...state, tab: action.tab };
    default:
      return workspaceReducer(state, action);
  }
}

interface AppStoreValue {
  state: AppState;
  actions: AppActions;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [storedKey, setStoredKey, removeStoredKey] = useLocalStorage<string>(
    APP_CONFIG.storageKeys.apiKey,
    '',
  );
  const [storedHistory, setStoredHistory] = useLocalStorage<HistoryEntry[]>(
    APP_CONFIG.storageKeys.history,
    [],
  );
  const [storedTheme, setStoredTheme] = useLocalStorage<ThemeMode>(
    APP_CONFIG.storageKeys.theme,
    'light',
  );
  const [storedLastIds, setStoredLastIds] = useLocalStorage<string>(APP_CONFIG.storageKeys.lastIds, '');
  const [storedLibrarySort, setStoredLibrarySort] = useLocalStorage<SortMode>(
    APP_CONFIG.storageKeys.librarySort,
    'name',
  );
  const [storedFontMode, setStoredFontMode] = useLocalStorage<FontMode>(
    APP_CONFIG.storageKeys.fontMode,
    'system',
  );
  const [storedTab, setStoredTab] = useLocalStorage<TabKey>(APP_CONFIG.storageKeys.tab, 'download');
  // 【v35】文件夹展开态：与 librarySort 同一套 useLocalStorage → init → effect 写回模式。
  const [storedFolderExpandUi, setStoredFolderExpandUi] =
    useLocalStorage<StoredFolderExpandUi>(
      APP_CONFIG.storageKeys.folderExpandUi,
      DEFAULT_FOLDER_EXPAND_UI,
    );

  const [state, dispatch] = useReducer(
    reducer,
    createInitialState(
      storedKey,
      storedHistory,
      storedTheme,
      storedLastIds,
      normalizeStoredSort(storedLibrarySort),
      normalizeStoredFontMode(storedFontMode),
      normalizeStoredFolderExpandUi(storedFolderExpandUi),
      normalizeStoredTab(storedTab),
    ),
  );
  const { pushToast } = useToast();
  // 异步编排读取「最新一次渲染」的 state，避免长流程中的闭包过期。
  const stateRef = useRef(state);
  stateRef.current = state;
  /** 【v37/A6】同操作 in-flight 去重：resolve 与检测各一把锁，完成后释放，可正常再次点击。 */
  const resolveInFlightRef = useRef<Promise<void> | null>(null);
  const detectionInFlightRef = useRef<Promise<void> | null>(null);
  const hydratedOnceRef = useRef(false);
  /** 【新增 R65/Q1】启动静默校验去重：记录已校验过的 key；setKey/clearKey 时清空 */
  const validatedKeyRef = useRef('');
  /** 【新增 R65/Q1】启动自动校验一次性幂等标记 */
  const autoValidatedOnceRef = useRef(false);
  /** 【v35】展开态写回去重：只在 expandMode / expandedOverrides 引用变化时写 localStorage。 */
  const folderExpandWriteRef = useRef<StoredFolderExpandUi | null>(null);
  // apiKey 由 setKey / clearKey 直接读写，避免清除后又被 effect 写回空字符串
  useEffect(() => {
    setStoredHistory(state.history.slice(0, MAX_HISTORY));
  }, [setStoredHistory, state.history]);
  useEffect(() => {
    setStoredTheme(state.theme);
  }, [setStoredTheme, state.theme]);
  useEffect(() => {
    setStoredLastIds(state.idsInput);
  }, [setStoredLastIds, state.idsInput]);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
  }, [state.theme]);
  // 【v24】排序/字体持久化：写入 localStorage；字体同时落到 html[data-font] 供 CSS 选择。
  useEffect(() => {
    setStoredLibrarySort(state.librarySort);
  }, [setStoredLibrarySort, state.librarySort]);
  useEffect(() => {
    setStoredFontMode(state.fontMode);
    document.documentElement.dataset.font = state.fontMode;
  }, [setStoredFontMode, state.fontMode]);
  // 【v40】主导航页持久化：切换 Tab 后刷新仍回到原页；无存储/非法值由 createInitialState 回 download。
  useEffect(() => {
    setStoredTab(state.tab);
  }, [setStoredTab, state.tab]);
  // 【v35】展开态持久化：只写 expandMode + expandedOverrides，勾选态不落盘。
  // ref 去重避免 SET_FOLDER_CHECK 等只改勾选的动作触发无谓写入。
  useEffect(() => {
    const next: StoredFolderExpandUi = {
      expandMode: state.folderTreeUi.expandMode,
      expandedOverrides: state.folderTreeUi.expandedOverrides,
    };
    const previous = folderExpandWriteRef.current;
    if (
      previous !== null &&
      previous.expandMode === next.expandMode &&
      previous.expandedOverrides === next.expandedOverrides
    ) {
      return;
    }
    folderExpandWriteRef.current = next;
    setStoredFolderExpandUi(next);
  }, [
    setStoredFolderExpandUi,
    state.folderTreeUi.expandMode,
    state.folderTreeUi.expandedOverrides,
  ]);

  const setKey = useCallback(
    (apiKey: string): void => {
      validatedKeyRef.current = '';
      dispatch({ type: 'SET_KEY', value: apiKey });
      setStoredKey(apiKey);
    },
    [setStoredKey],
  );

  const clearKey = useCallback((): void => {
    validatedKeyRef.current = '';
    dispatch({ type: 'CLEAR_KEY' });
    removeStoredKey();
    pushToast('已从本机清除 API Key', 'info');
  }, [pushToast, removeStoredKey]);

  const validate = useCallback(async (): Promise<void> => {
    const key = state.apiKey.trim();
    if (key.length === 0) {
      pushToast('请先填写 API Key', 'error');
      return;
    }
    // 用户主动校验：与启动静默校验共用 provider 级去重 ref
    validatedKeyRef.current = key;
    dispatch({
      type: 'SET_KEY_STATUS',
      status: 'checking',
      tier: 'standard',
      userName: null,
      message: '正在识别…',
    });
    try {
      const result = await validateKey(key);
      if (result.valid) {
        dispatch({
          type: 'SET_KEY_STATUS',
          status: 'valid',
          tier: result.tier,
          userName: result.userName,
          message: result.message,
        });
        pushToast(result.message, 'success');
      } else {
        dispatch({
          type: 'SET_KEY_STATUS',
          status: 'invalid',
          tier: 'standard',
          userName: null,
          message: result.message,
        });
        pushToast(result.message, 'error');
      }
    } catch (error) {
      const message = formatError(error);
      dispatch({
        type: 'SET_KEY_STATUS',
        status: 'error',
        tier: 'standard',
        userName: null,
        message,
      });
      pushToast(message, 'error');
    }
  }, [pushToast, state.apiKey]);

  /**
   * 【新增 R65/Q1】启动静默校验：稳定依赖 []，key 从参数传入、状态从 stateRef 读取；
   * 只 dispatch 更新状态行，全程零 pushToast。
   */
  const validateSilent = useCallback(async (key: string): Promise<void> => {
    if (stateRef.current.keyStatus !== 'unset') {
      return;
    }
    if (validatedKeyRef.current === key) {
      return;
    }
    validatedKeyRef.current = key;
    dispatch({
      type: 'SET_KEY_STATUS',
      status: 'checking',
      tier: 'standard',
      userName: null,
      message: '正在识别…',
    });
    try {
      const result = await validateKey(key);
      dispatch({
        type: 'SET_KEY_STATUS',
        status: result.valid ? 'valid' : 'invalid',
        tier: result.valid ? result.tier : 'standard',
        userName: result.valid ? result.userName : null,
        message: result.message,
      });
    } catch (error) {
      dispatch({
        type: 'SET_KEY_STATUS',
        status: 'error',
        tier: 'standard',
        userName: null,
        message: formatError(error),
      });
    }
  }, []);

  const setIdsInput = useCallback((value: string): void => {
    dispatch({ type: 'SET_IDS_INPUT', value });
  }, []);

  const runResolveMods = useCallback(
    async (input?: string): Promise<void> => {
      const ids = parseModIds(input ?? state.idsInput);
      if (ids.length === 0) {
        pushToast('未识别到有效的模组 ID', 'error');
        return;
      }
      if (state.apiKey.trim().length === 0) {
        pushToast('请先配置 API Key', 'error');
        return;
      }
      if (state.keyStatus !== 'valid') {
        pushToast('API Key 尚未通过校验，请先校验', 'error');
        return;
      }

      dispatch({ type: 'START_RESOLVE', ids });
      const settled = await Promise.allSettled(
        ids.map(async (id): Promise<ParsedMod> => {
          // v8：先拿 meta.game_id（动态优先），再并发取 files / images / GraphQL 详情。
          const meta = await fetchModInfo(id, state.apiKey);
          const gameId = resolveGameId(meta?.game_id);
          const [files, images, graphql] = await Promise.all([
            fetchFiles(id, state.apiKey),
            fetchModImages(id, state.apiKey, gameId),
            fetchGraphqlMod(id, gameId, state.apiKey),
          ]);
          return buildParsedMod(id, meta, files, images, graphql);
        }),
      );

      const loaded: ParsedMod[] = [];
      let failed = 0;
      settled.forEach((entry, index) => {
        if (entry.status === 'fulfilled') {
          loaded.push(entry.value);
          dispatch({ type: 'MOD_ERROR', modId: ids[index], error: null });
        } else {
          failed += 1;
          dispatch({ type: 'MOD_ERROR', modId: ids[index], error: formatError(entry.reason) });
        }
      });
      dispatch({ type: 'FINISH_RESOLVE', mods: loaded });
      pushToast(
        failed === 0
          ? `已加载 ${loaded.length} 个模组`
          : `已加载 ${loaded.length} 个模组，${failed} 个失败`,
        failed === 0 ? 'success' : 'info',
      );
    },
    [pushToast, state.apiKey, state.idsInput, state.keyStatus],
  );

  /** 【v37/A6】双击解析只发一轮请求；上一轮结束后可再次触发。 */
  const resolveMods = useCallback((input?: string): Promise<void> => {
    const inFlight = resolveInFlightRef.current;
    if (inFlight) {
      return inFlight;
    }
    const running = runResolveMods(input).finally(() => {
      if (resolveInFlightRef.current === running) {
        resolveInFlightRef.current = null;
      }
    });
    resolveInFlightRef.current = running;
    return running;
  }, [runResolveMods]);

  const selectFile = useCallback((modId: number, fileId: number): void => {
    dispatch({ type: 'SELECT_FILE', modId, fileId });
  }, []);

  const toggleChinese = useCallback((modId: number): void => {
    dispatch({ type: 'TOGGLE_CHINESE', modId });
  }, []);

  /**
   * 内部 helper：执行计划 → 写历史 → Toast。
   * 由 download() 与 redownload() 共用；仅为纯抽取，不改变 v1 行为。
   */
  const runPlanAndRecord = useCallback(
    async (plan: DownloadPlan, mod: ParsedMod): Promise<void> => {
      if (plan.items.length === 0) {
        pushToast('没有可下载的文件', 'error');
        return;
      }
      if (plan.action === 'direct') {
        pushToast('请在弹窗中允许多个下载', 'info');
      }

      const results = await executeDownloadPlan(plan, state.apiKey);
      const now = Date.now();
      const entries: HistoryEntry[] = results
        .filter((result) => result.ok)
        .map((result, index) => ({
          id: `${result.item.modId}:${result.item.file.file_id}:${now + index}`,
          modId: result.item.modId,
          modName: mod.meta.name,
          fileId: result.item.file.file_id,
          fileName: result.item.file.file_name,
          version: result.item.file.version,
          tier: plan.tier,
          action: plan.action,
          downloadedAt: new Date().toISOString(),
          chinese: mod.chineseFiles.map((file) => file.file_name),
          prerequisites: mod.prerequisites.map((prerequisite) => prerequisite.name),
          gameVersion: normalizeGameVersion(result.item.file.game_version),
        }));
      if (entries.length > 0) {
        dispatch({ type: 'ADD_HISTORY', entries });
      }

      const failures = results.filter((result) => !result.ok);
      if (failures.length > 0) {
        pushToast(`${failures.length} 项失败：${failures[0].error ?? '未知错误'}`, 'error');
      } else if (plan.action === 'copy') {
        pushToast('已复制文件页链接到剪贴板', 'success');
      } else if (plan.action === 'open') {
        pushToast('已打开 N 网文件页', 'success');
      } else {
        pushToast('已开始下载，请留意浏览器下载列表', 'success');
      }
    },
    [pushToast, state.apiKey],
  );

  const download = useCallback(
    async (modId: number, manualAction?: 'open' | 'copy'): Promise<void> => {
      const mod = state.mods.find((item) => item.modId === modId);
      if (!mod) {
        pushToast('未找到该模组', 'error');
        return;
      }

      /**
       * 【v20/A1 + D5】open/copy 是纯本地操作：不需要 fileId、不校验 API Key、
       * 更不走 buildDownloadPlan（它产出的是带 file_id 的 filePage）。
       * 必须在所有校验之前整段分流，直接打开/复制统一的 modPage。
       */
      const pageUrl = apiPath.modPage(modId);
      if (manualAction === 'open') {
        try {
          const opened = window.open(pageUrl, '_blank', 'noopener');
          if (!opened) {
            pushToast('弹窗被拦截，请允许弹窗或使用「复制链接」', 'info');
          } else {
            pushToast('已打开 N 网模组主页', 'success');
          }
        } catch {
          pushToast('打开失败，请允许弹窗或使用「复制链接」', 'error');
        }
        return;
      }
      if (manualAction === 'copy') {
        const copied = await copyText(pageUrl);
        pushToast(
          copied ? '已复制模组主页链接到剪贴板' : '复制失败，请重试',
          copied ? 'success' : 'error',
        );
        return;
      }

      // 真正的下载分支：key 校验与 fileId 校验仍保留在此处。
      if (state.keyStatus !== 'valid') {
        pushToast('请先校验 API Key', 'error');
        return;
      }
      const fileId = state.selectedFiles[modId] ?? mod.mainFile?.file_id ?? 0;
      if (fileId === 0) {
        pushToast('请先选择要下载的文件', 'error');
        return;
      }

      const plan = buildDownloadPlan(
        mod,
        fileId,
        state.includeChinese[modId] ?? false,
        state.tier,
      );
      await runPlanAndRecord(plan, mod);
    },
    [
      pushToast,
      state.keyStatus,
      state.mods,
      state.selectedFiles,
      state.includeChinese,
      state.tier,
      runPlanAndRecord,
    ],
  );

  const redownload = useCallback(
    async (entry: HistoryEntry, manualAction?: 'open' | 'copy'): Promise<void> => {
      if (state.keyStatus !== 'valid') {
        pushToast('请先配置并校验 API Key 后再下载', 'error');
        return;
      }
      let mod = state.mods.find((item) => item.modId === entry.modId);
      if (!mod) {
        // v8：与 resolveMods 同构，补取 GraphQL 详情以还原 aboutText / 结构化前置。
        const meta = await fetchModInfo(entry.modId, state.apiKey);
        const gameId = resolveGameId(meta?.game_id);
        const [files, images, graphql] = await Promise.all([
          fetchFiles(entry.modId, state.apiKey),
          fetchModImages(entry.modId, state.apiKey, gameId),
          fetchGraphqlMod(entry.modId, gameId, state.apiKey),
        ]);
        mod = buildParsedMod(entry.modId, meta, files, images, graphql);
      }
      const plan = buildDownloadPlan(mod, entry.fileId, false, state.tier, manualAction);
      await runPlanAndRecord(plan, mod);
    },
    [state.keyStatus, state.mods, state.apiKey, state.tier, runPlanAndRecord, pushToast],
  );

  const setTheme = useCallback((theme: ThemeMode): void => {
    dispatch({ type: 'SET_THEME', theme });
  }, []);

  /** 【v24】字体切换：dispatch + toast；localStorage/html dataset 由 provider effect 统一落地。 */
  const setFontMode = useCallback((mode: FontMode): void => {
    dispatch({ type: 'SET_FONT_MODE', mode });
    pushToast(mode === 'custom' ? '已切换到犬神志字体' : '已切换到系统字体', 'success');
  }, [pushToast]);

  const setTab = useCallback((tab: TabKey): void => {
    dispatch({ type: 'SET_TAB', tab });
  }, []);

  const clearHistory = useCallback((): void => {
    dispatch({ type: 'CLEAR_HISTORY' });
    pushToast('已清空下载历史', 'info');
  }, [pushToast]);

  /* ===== v3 工作区 actions（v4 增加 IndexedDB 落库） ===== */

  const uploadFolderZip = useCallback(
    async (file: File): Promise<void> => {
      if (state.uploadProgress && state.uploadProgress.phase !== 'done') {
        pushToast('正在处理上一个文件，请稍候', 'info');
        return;
      }
      if (
        file.size > APP_CONFIG.upload.hardLimitBytes &&
        !window.confirm('文件超过 300MB，解压占用内存较多，请保持 App 在前台；导入时间较长。确定继续吗？')
      ) {
        return;
      }
      if (file.size > APP_CONFIG.upload.softLimitBytes) {
        pushToast('文件较大，处理需要一点时间，请保持 App 在前台；分包导入更稳', 'info');
      }
      // 【v16/R2】确认有效文件后先清空上一次的失败清单（仅内存）。
      dispatch({ type: 'SET_LAST_PARSE_ISSUES', issues: [] });
      dispatch({
        type: 'SET_UPLOAD_PROGRESS',
        progress: { phase: 'reading', current: 0, total: file.size, message: '正在读取 zip' },
      });
      try {
        const outcome = await parseModsZip(file, 'folder-zip', (progress) =>
          dispatch({ type: 'SET_UPLOAD_PROGRESS', progress }),
        );
        // 【v34/R4】与库内同 key 模组按最新版本合并：旧版本下架并清 IndexedDB。
        const dedupe = analyzeModDedupe(stateRef.current.localMods, outcome.mods);
        pushManifestToasts(dedupe.changedCount, pushToast);
        if (dedupe.changedCount > 0) {
          for (const old of dedupe.replaced) {
            void dbService.deleteMod(old.id).catch(() => undefined);
          }
          dispatch({ type: 'SET_LOCAL_MODS', mods: dedupe.mods });
          for (const mod of dedupe.changed) {
            void dbService.saveMod(mod).catch(() => pushToast('本地保存失败，刷新后可能丢失', 'info'));
          }
          void dbService
            .saveMeta('selectedPackIds', persistableSelection(stateRef.current.selectedPackIds))
            .catch(() => undefined);
          void dbService.saveMeta('schemaVersion', 4).catch(() => undefined);
        }
        if (dedupe.upgradedCount > 0) {
          pushToast(`已更新 ${dedupe.upgradedCount} 个模组，保留最新版本`, 'info');
        }
        if (outcome.duplicateNames.length > 0) {
          pushToast(`检测到 ${outcome.duplicateNames.length} 个重复模组，已保留最新版本`, 'info');
        }
        if (outcome.skipped.length > 0) {
          // 【v16/R2】失败项写入会话态，面板持久展示；toast 仅引导，3 秒自动消失。
          dispatch({ type: 'SET_LAST_PARSE_ISSUES', issues: outcome.skipped });
          pushToast(`${outcome.skipped.length} 个文件无法解析，详情见上传区下方`, 'error');
        }
        dispatch({
          type: 'SET_UPLOAD_PROGRESS',
          progress: {
            phase: 'done',
            current: file.size,
            total: file.size,
            message: '导入完成',
            resultText: `${dedupe.changedCount} 个模组`,
          },
        });
      } catch (error) {
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
        pushToast(formatError(error), 'error');
      }
    },
    [pushToast, state.uploadProgress],
  );

  const uploadSingleZips = useCallback(
    async (files: File[]): Promise<void> => {
      if (state.uploadProgress && state.uploadProgress.phase !== 'done') {
        pushToast('正在处理上一个文件，请稍候', 'info');
        return;
      }
      const candidates: File[] = [];
      for (const file of files) {
        if (
          file.size > APP_CONFIG.upload.hardLimitBytes &&
          !window.confirm(`${file.name} 超过 300MB，解压占用内存较多，请保持 App 在前台；导入时间较长。确定继续吗？`)
        ) {
          continue;
        }
        candidates.push(file);
      }
      if (candidates.length === 0) {
        return;
      }
      if (candidates.some((file) => file.size > APP_CONFIG.upload.softLimitBytes)) {
        pushToast('文件较大，处理需要一点时间，请保持 App 在前台；分包导入更稳', 'info');
      }
      // 【v16/R2】确认候选文件后先清空上一次的失败清单（仅内存）。
      dispatch({ type: 'SET_LAST_PARSE_ISSUES', issues: [] });
      const totalBytes = candidates.reduce((sum, file) => sum + file.size, 0);
      dispatch({
        type: 'SET_UPLOAD_PROGRESS',
        progress: { phase: 'reading', current: 0, total: totalBytes, message: '正在读取 zip' },
      });
      const skipped: SkippedItem[] = [];
      const duplicateNames: string[] = [];
      // 【v38 OOM 修复】逐包落库：每解析完一个包就立即 dedupe + 落库 + 释放该包中间数组，
      // 不再把所有包的 Blob 累积在 mods 里直到全部解析完。workingMods 是跨包去重的工作副本，
      // 逐包推进；与旧版「全量解析后一次性 analyzeModDedupe(stateRef.current.localMods, mods)」等价。
      // finalStats 用「初始库 + 各包 winner」复算一次，与旧版全量 dedupe 的统计口径完全等价；
      // 逐包落库只负责内存削峰，不直接接触 resultText / toast 的计数。
      const initialMods: LocalMod[] = stateRef.current.localMods;
      let workingMods: LocalMod[] = initialMods;
      const winnerByKey = new Map<string, LocalMod>();
      let anyChanged = false;
      let doneBytes = 0;
      try {
        for (const file of candidates) {
          try {
            const outcome = await parseModsZip(file, 'single-zip', (progress) =>
              dispatch({
                type: 'SET_UPLOAD_PROGRESS',
                progress: {
                  ...progress,
                  current: doneBytes + progress.current,
                  total: totalBytes,
                },
              }),
            );
            // 每解析完一个包立即与当前库去重并落库：Blob 随 dedupe.mods / dispatch / saveMod
            // 交给库持有，本包 outcome.mods 数组随即释放，峰值不再随包数线性累积。
            const dedupe = analyzeModDedupe(workingMods, outcome.mods);
            if (dedupe.changedCount > 0) {
              anyChanged = true;
              for (const old of dedupe.replaced) {
                void dbService.deleteMod(old.id).catch(() => undefined);
              }
              workingMods = dedupe.mods;
              dispatch({ type: 'SET_LOCAL_MODS', mods: dedupe.mods });
              for (const mod of dedupe.changed) {
                void dbService.saveMod(mod).catch(() => pushToast('本地保存失败，刷新后可能丢失', 'info'));
              }
            }
            // 按 key 收敛各包 winner（与 analyzeModDedupe 内部同口径：版本 >= 保留后导入者），
            // 仅持有最终进库的 LocalMod 引用，不额外复制任何 Blob。
            for (const mod of outcome.mods) {
              const key = getModDedupeKey(mod);
              const previous = winnerByKey.get(key);
              if (previous === undefined || compareModVersions(mod.version, previous.version) >= 0) {
                winnerByKey.set(key, mod);
              }
            }
            skipped.push(...outcome.skipped);
            duplicateNames.push(...outcome.duplicateNames);
            // 立即释放本包中间数组引用（真实 Blob 已由 LocalMod.fileTree 持有）。
            outcome.mods.length = 0;
          } catch (error) {
            skipped.push({ name: file.name, reason: formatError(error) });
          }
          doneBytes += file.size;
        }
        // 勾选命名空间只在有变化时持久化一次，值与文案均与旧版一致（selectedPackIds 不被改写）。
        if (anyChanged) {
          void dbService
            .saveMeta('selectedPackIds', persistableSelection(stateRef.current.selectedPackIds))
            .catch(() => undefined);
          void dbService.saveMeta('schemaVersion', 4).catch(() => undefined);
        }
        // 统计口径与旧版「全量 mods 一次性 analyzeModDedupe」完全等价：
        // changedCount 按 key 收敛后计一次，跨包重复导入同一 key 不重复计数。
        const finalStats = analyzeModDedupe(initialMods, Array.from(winnerByKey.values()));
        const totalChangedCount = finalStats.changedCount;
        const totalUpgradedCount = finalStats.upgradedCount;
        // toast 汇总后一次输出，文案与次数与旧版完全一致。
        pushManifestToasts(totalChangedCount, pushToast);
        if (totalUpgradedCount > 0) {
          pushToast(`已更新 ${totalUpgradedCount} 个模组，保留最新版本`, 'info');
        }
        if (duplicateNames.length > 0) {
          pushToast(`检测到 ${duplicateNames.length} 个重复模组，已保留最新版本`, 'info');
        }
        if (skipped.length > 0) {
          // 【v16/R2】失败项写入会话态，面板持久展示；toast 仅引导，3 秒自动消失。
          dispatch({ type: 'SET_LAST_PARSE_ISSUES', issues: skipped });
          pushToast(`${skipped.length} 个文件无法解析，详情见上传区下方`, 'error');
        }
        dispatch({
          type: 'SET_UPLOAD_PROGRESS',
          progress: {
            phase: 'done',
            current: totalBytes,
            total: totalBytes,
            message: '导入完成',
            resultText: `${totalChangedCount} 个模组`,
          },
        });
      } catch (error) {
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
        pushToast(formatError(error), 'error');
      }
    },
    [pushToast, state.uploadProgress],
  );

  const togglePackSelect = useCallback((localId: string): void => {
    dispatch({ type: 'TOGGLE_PACK_SELECT', id: localId });
    const current = stateRef.current;
    if (!current.localMods.some((mod) => mod.id === localId && mod.fileCount > 0)) {
      return;
    }
    const next = current.selectedPackIds.includes(localId)
      ? current.selectedPackIds.filter((id) => id !== localId)
      : [...current.selectedPackIds, localId];
    void dbService.saveMeta('selectedPackIds', persistableSelection(next)).catch(() => undefined);
  }, []);

  /** 【v15/R2】整体勾选：一次 dispatch + 一次 saveMeta；选中跳过空文件并去重，取消不做 valid 过滤。 */
  const setPackSelect = useCallback((ids: string[], selected: boolean): void => {
    const current = stateRef.current;
    const candidates = Array.isArray(ids) ? ids : [];
    let next: string[];
    if (selected) {
      const validIds = candidates.filter((id) =>
        current.localMods.some((mod) => mod.id === id && mod.fileCount > 0),
      );
      next = Array.from(new Set([...current.selectedPackIds, ...validIds]));
    } else {
      const removing = new Set(candidates);
      next = current.selectedPackIds.filter((id) => !removing.has(id));
    }
    dispatch({ type: 'SET_PACK_SELECT', ids: candidates, selected });
    void dbService.saveMeta('selectedPackIds', persistableSelection(next)).catch(() => undefined);
  }, []);

  /** 【v24】清空 selectedPackIds（UUID + mod:），不动 selectedUpdateIds / folderTreeUi。 */
  const clearPackSelection = useCallback((): void => {
    const count = stateRef.current.selectedPackIds.length;
    dispatch({ type: 'CLEAR_ALL_PACK_SELECT' });
    void dbService.saveMeta('selectedPackIds', []).catch(() => undefined);
    pushToast(`已清空 ${count} 个勾选`, 'success');
  }, [pushToast]);

  /** 【v15/R1/R1-d】滚动位置写入仅内存，不写 localStorage / IndexedDB。 */
  const setLibraryScrollY = useCallback((y: number): void => {
    dispatch({ type: 'SET_LIBRARY_SCROLL_Y', y: Math.max(0, Number.isFinite(y) ? y : 0) });
  }, []);

  const setSearchScrollY = useCallback((y: number): void => {
    dispatch({ type: 'SET_SEARCH_SCROLL_Y', y: Math.max(0, Number.isFinite(y) ? y : 0) });
  }, []);

  /** 【v16/R2】清空失败清单：仅 dispatch 内存态，不触发 saveMeta / saveMod。 */
  const clearParseIssues = useCallback((): void => {
    dispatch({ type: 'SET_LAST_PARSE_ISSUES', issues: [] });
  }, []);

  const removeLocalMod = useCallback((localId: string): void => {
    dispatch({ type: 'REMOVE_LOCAL_MOD', id: localId });
    void dbService.deleteMod(localId).catch(() => undefined);
    const next = stateRef.current.selectedPackIds.filter((id) => id !== localId);
    void dbService.saveMeta('selectedPackIds', persistableSelection(next)).catch(() => undefined);
  }, []);

  const runCheckUpdates = useCallback(
    async (force = false, targetLocalIds?: string[]): Promise<void> => {
      if (state.keyStatus !== 'valid') {
        pushToast('请先校验 API Key 后再检测更新', 'error');
        return;
      }
      const allMods = stateRef.current.localMods;
      if (allMods.length === 0) {
        pushToast('模组库为空，请先上传模组', 'info');
        return;
      }

      // undefined = 全量；[] = 勾选范围为空（明确提示，绝不误触发全量）；非空 = 仅检测范围。
      let scopeMods = allMods;
      if (Array.isArray(targetLocalIds)) {
        const wanted = new Set(targetLocalIds.filter((id) => typeof id === 'string' && id.length > 0));
        scopeMods = allMods.filter((mod) => wanted.has(mod.id));
        if (scopeMods.length === 0) {
          pushToast('所选文件夹暂无模组', 'info');
          return;
        }
      }
      const folderCount = stateRef.current.folderTreeUi?.checkedFolderKeys?.length ?? 0;
      const scopePrefix = Array.isArray(targetLocalIds) && folderCount > 0
        ? `（所选 ${folderCount} 个文件夹）`
        : '';

      const checkedAt = new Date().toISOString();
      dispatch({ type: 'SET_CHECKING_IDS', ids: scopeMods.map((mod) => mod.id) });
      const runResults: Record<string, UpdateDetectionResult> = {};
      let degradedCount = 0;
      try {
        await detectAllUpdates(
          scopeMods,
          state.apiKey,
          (id, result: UpdateDetectionResult) => {
            runResults[id] = result;
            dispatch({ type: 'APPLY_UPDATE_RESULT', id, result, checkedAt });
            const current = stateRef.current.localMods.find((mod) => mod.id === id);
            if (current) {
              void dbService
                .saveMod({
                  ...current,
                  updateStatus: result.status,
                  updateInfo: result.updateInfo,
                  checkError: result.checkError,
                  note: result.note,
                  degraded: result.degraded,
                  lastCheckedAt: checkedAt,
                })
                .catch(() => undefined);
            }
            if (result.status !== 'outdated' && result.degraded === true) {
              degradedCount += 1;
            }
          },
          force,
          { scopeCount: Array.isArray(targetLocalIds) ? folderCount : undefined },
        );
        /**
         * 【v21/v23】只写 selectedUpdateIds（LocalMod.id UUID），彻底不碰 mod: / 打包勾选。
         * 以本次 runResults 为准；mock 的 detectAllUpdates 返回 {} 也能正确自动勾选。
         */
        const outdatedLocalIds = Object.keys(runResults).filter(
          (id) => runResults[id]?.status === 'outdated',
        );
        if (outdatedLocalIds.length > 0) {
          dispatch({ type: 'SET_UPDATE_SELECT', ids: outdatedLocalIds, selected: true });
          dispatch({ type: 'SET_LIBRARY_SORT', sort: 'status' });
        }
        pushToast(
          outdatedLocalIds.length > 0
            ? `检测完成${scopePrefix}：${outdatedLocalIds.length} 个有新版本，已自动勾选`
            : `检测完成${scopePrefix}：0 个有新版本${
              degradedCount > 0 ? '（部分未获取到线上版本）' : ''
            }`,
          outdatedLocalIds.length > 0 ? 'info' : 'success',
        );
      } catch (error) {
        pushToast(formatError(error), 'error');
      } finally {
        dispatch({ type: 'SET_CHECKING_IDS', ids: [] });
      }
    },
    [pushToast, state.apiKey, state.keyStatus, state.localMods],
  );

  /** 【v37/A6】全量/范围检测共享一把 in-flight 锁，避免 checkingIds 生命周期交叉。 */
  const checkUpdates = useCallback((force = false, targetLocalIds?: string[]): Promise<void> => {
    const inFlight = detectionInFlightRef.current;
    if (inFlight) {
      return inFlight;
    }
    const running = runCheckUpdates(force, targetLocalIds).finally(() => {
      if (detectionInFlightRef.current === running) {
        detectionInFlightRef.current = null;
      }
    });
    detectionInFlightRef.current = running;
    return running;
  }, [runCheckUpdates]);

  /* ===================== v20：下载页勾选 / 批量打开 / 待更新联动 ===================== */

  /** 【A2】单个模组勾选：仅 dispatch，不写任何 storage。 */
  const toggleModSelect = useCallback((modId: number): void => {
    dispatch({ type: 'TOGGLE_MOD_SELECT', modId });
  }, []);

  /** 【A4】全选/取消全选传入的已加载模组 modId 列表。 */
  const setModSelect = useCallback((modIds: number[], selected: boolean): void => {
    dispatch({ type: 'SET_MOD_SELECT', modIds, selected });
  }, []);

  /** 【A3 降级】复制全部勾选模组的主页链接，换行分隔。 */
  const copySelectedModLinks = useCallback(async (): Promise<void> => {
    const { modIds } = splitSelection(stateRef.current.selectedPackIds);
    if (modIds.length === 0) {
      pushToast('请先勾选要复制的模组', 'info');
      return;
    }
    const links = modIds.map((id) => apiPath.modPage(id));
    const copied = await copyText(links.join('\n'));
    pushToast(
      copied ? `已复制 ${links.length} 条主页链接到剪贴板` : '复制失败，请重试',
      copied ? 'success' : 'error',
    );
  }, [pushToast]);

  /** 【B3】复制待更新 ID：纯数字、每行一个。 */
  const copyOutdatedIds = useCallback(async (): Promise<void> => {
    const ids = collectOutdatedModIds(stateRef.current.localMods);
    if (ids.length === 0) {
      pushToast('没有待更新的模组', 'info');
      return;
    }
    const text = ids.join('\n');
    const copied = await copyText(text);
    // 【v21】复制同时填入下载页输入框；不切 tab、不识别。
    setIdsInput(text);
    pushToast(
      copied ? `已复制 ${ids.length} 个待更新 ID，已填入下载页输入框` : '复制失败，请重试',
      copied ? 'success' : 'error',
    );
  }, [pushToast]);

  /** 【v21】待更新卡片 chip 切换：仅内存，且仅 outdated 可勾选（reducer 守卫）。 */
  const toggleUpdateSelect = useCallback((localId: string): void => {
    dispatch({ type: 'TOGGLE_UPDATE_SELECT', localId });
  }, []);

  /** 【v21】全量替换或移除待更新勾选，不触碰其它两套勾选。 */
  const setUpdateSelect = useCallback((ids: string[], selected: boolean): void => {
    dispatch({ type: 'SET_UPDATE_SELECT', ids, selected });
  }, []);

  /** 【v21】本地库排序模式：会话内存。 */
  const setLibrarySort = useCallback((sort: SortMode): void => {
    dispatch({ type: 'SET_LIBRARY_SORT', sort });
  }, []);

  /** 【v23】文件夹树勾选/折叠：只写 folderTreeUi，四套勾选严格隔离。 */
  const setFolderCheck = useCallback((keys: string[], selected: boolean): void => {
    dispatch({ type: 'SET_FOLDER_CHECK', keys, selected });
  }, []);

  const clearFolderCheck = useCallback((): void => {
    dispatch({ type: 'CLEAR_FOLDER_CHECK' });
  }, []);

  const setFolderExpandMode = useCallback((mode: FolderExpandMode): void => {
    dispatch({ type: 'SET_FOLDER_EXPAND_MODE', mode });
  }, []);

  const toggleFolderExpand = useCallback((key: string): void => {
    dispatch({ type: 'TOGGLE_FOLDER_EXPAND', key });
  }, []);

  /** 【B4】待更新 ID 带到下载页：显式传参给 resolveMods，不依赖刚 dispatch 的 idsInput。 */
  const goOutdatedToDownload = useCallback(async (): Promise<void> => {
    const ids = collectOutdatedModIds(stateRef.current.localMods);
    if (ids.length === 0) {
      pushToast('没有待更新的模组', 'info');
      return;
    }
    const text = ids.join('\n');
    setIdsInput(text);
    setTab('download');
    await resolveMods(text);
  }, [pushToast, resolveMods, setIdsInput, setTab]);

  const runCheckOneUpdate = useCallback(
    async (localId: string, force = false): Promise<void> => {
      if (state.keyStatus !== 'valid') {
        pushToast('请先校验 API Key 后再检测更新', 'error');
        return;
      }
      const mod = state.localMods.find((item) => item.id === localId);
      if (!mod) {
        pushToast('未找到该模组', 'error');
        return;
      }
      if (force) {
        dispatch({ type: 'RESET_UPDATE_RESULT', id: localId });
      }
      dispatch({ type: 'SET_CHECKING_IDS', ids: [localId] });
      try {
        const result = await detectModUpdate(mod, state.apiKey, mod.gameId ?? APP_CONFIG.gameId);
        const checkedAt = new Date().toISOString();
        dispatch({ type: 'APPLY_UPDATE_RESULT', id: localId, result, checkedAt });
        void dbService
          .saveMod({
            ...mod,
            updateStatus: result.status,
            updateInfo: result.updateInfo,
            checkError: result.checkError,
            note: result.note,
            degraded: result.degraded,
            lastCheckedAt: checkedAt,
          })
          .catch(() => undefined);
        if (result.status === 'outdated') {
          pushToast(`发现新版本 ${result.updateInfo?.version ?? ''}`, 'info');
        } else if (result.degraded === true) {
          pushToast(result.note || UPDATE_MESSAGES.noFiles, 'info');
        } else {
          pushToast('已是最新版', 'success');
        }
      } catch {
        const note = UPDATE_MESSAGES.noFiles;
        const result: UpdateDetectionResult = {
          status: 'latest',
          updateInfo: null,
          checkError: note,
          note,
          degraded: true,
        };
        dispatch({
          type: 'APPLY_UPDATE_RESULT',
          id: localId,
          result,
          checkedAt: new Date().toISOString(),
        });
        pushToast(note, 'info');
      } finally {
        dispatch({ type: 'SET_CHECKING_IDS', ids: [] });
      }
    },
    [pushToast, state.apiKey, state.keyStatus, state.localMods],
  );

  /** 【v37/A6】单模组检测与批量检测共用锁，双击不会重复发请求或互相清空 checkingIds。 */
  const checkOneUpdate = useCallback((localId: string, force = false): Promise<void> => {
    const inFlight = detectionInFlightRef.current;
    if (inFlight) {
      return inFlight;
    }
    const running = runCheckOneUpdate(localId, force).finally(() => {
      if (detectionInFlightRef.current === running) {
        detectionInFlightRef.current = null;
      }
    });
    detectionInFlightRef.current = running;
    return running;
  }, [runCheckOneUpdate]);

  const packSelected = useCallback(async (): Promise<void> => {
    const selected = new Set(state.selectedPackIds);
    const mods = state.localMods.filter(
      (mod) => selected.has(mod.id) && mod.fileTree.some((node) => node.kind === 'file'),
    );
    if (mods.length === 0) {
      pushToast('请先勾选要打包的模组', 'error');
      return;
    }
    const totalFiles = mods.reduce(
      (sum, mod) => sum + fsTree.computeStats(mod.fileTree).fileCount,
      0,
    );
    dispatch({
      type: 'SET_PACK_PROGRESS',
      progress: { phase: 'packing', current: 0, total: totalFiles, message: '准备打包' },
    });
    try {
      const blob = await packTreeToZip(mods, (progress) =>
        dispatch({ type: 'SET_PACK_PROGRESS', progress }),
      );
      // 【v37/A5】改用统一下载通道：iOS 优先 Web Share，objectURL 生命周期由它管理。
      await downloadBlobFile(blob, buildPackFileName(), 'application/zip');
      dispatch({
        type: 'SET_PACK_PROGRESS',
        progress: { phase: 'done', current: 1, total: 1, message: '打包完成' },
      });
      pushToast('已打包：解压后把文件夹放进游戏的 Mods 目录即可使用', 'success');
    } catch (error) {
      dispatch({ type: 'SET_PACK_PROGRESS', progress: null });
      pushToast(formatError(error), 'error');
    }
  }, [pushToast, state.localMods, state.selectedPackIds]);

  const setProgress = useCallback((target: ProgressTarget, progress: ProgressInfo | null): void => {
    if (target === 'upload') {
      dispatch({ type: 'SET_UPLOAD_PROGRESS', progress });
    } else if (target === 'pack') {
      dispatch({ type: 'SET_PACK_PROGRESS', progress });
    }
  }, []);

  /* ===== v4：库搜索 / ID 勾选 / 文件树浏览与编辑 ===== */

  const setLibraryQuery = useCallback((query: string): void => {
    dispatch({ type: 'SET_LIBRARY_QUERY', query });
  }, []);

  const selectByIds = useCallback(
    (input: string): void => {
      const ids = parseModIds(input);
      if (ids.length === 0) {
        pushToast('未识别到有效的模组 ID', 'error');
        return;
      }
      const { matchedIds, unmatchedIds } = matchModsByInputIds(stateRef.current.localMods, ids);
      if (matchedIds.length === 0) {
        pushToast('未在模组库中找到匹配的模组', 'info');
        return;
      }
      dispatch({ type: 'ADD_SELECTED', ids: matchedIds });
      const next = Array.from(new Set([...stateRef.current.selectedPackIds, ...matchedIds]));
      void dbService.saveMeta('selectedPackIds', persistableSelection(next)).catch(() => undefined);
      pushToast(
        `已自动勾选 ${matchedIds.length} 个模组${
          unmatchedIds.length > 0 ? `；未匹配 ID：${unmatchedIds.join('、')}` : ''
        }`,
        unmatchedIds.length > 0 ? 'info' : 'success',
      );
    },
    [pushToast],
  );

  /** 树编辑统一出口：纯函数出新树 → 重算统计 → 标脏 → reducer + IDB 落库。 */
  const editTree = useCallback(
    (modId: string, mutate: (tree: FSTreeNode[]) => FSTreeNode[]): void => {
      const mod = stateRef.current.localMods.find((item) => item.id === modId);
      if (!mod) {
        pushToast('未找到该模组', 'error');
        return;
      }
      const fileTree = mutate(mod.fileTree);
      const stats = fsTree.computeStats(fileTree);
      const updated: LocalMod = {
        ...mod,
        fileTree,
        fileCount: stats.fileCount,
        totalSize: stats.totalSize,
      };
      dispatch({ type: 'REPLACE_LOCAL_MOD', mod: updated });
      void dbService.saveMod(updated).catch(() => pushToast('本地保存失败，刷新后可能丢失', 'info'));
    },
    [pushToast],
  );

  /**
   * 【v15/R1】仅从列表进入（explorer.modId === null）才记录当前滚动位置；
   * 浏览态内导航、面包屑回根因 modId 非 null 均不覆盖存档。closeFolder 也不写滚动。
   */
  const openFolder = useCallback((modId: string, origin: 'library' | 'search' = 'library'): void => {
    if (stateRef.current.explorer.modId === null) {
      const y = Math.max(0, typeof window === 'undefined' ? 0 : window.scrollY);
      if (origin === 'search') {
        dispatch({ type: 'SET_SEARCH_SCROLL_Y', y });
      } else {
        dispatch({ type: 'SET_LIBRARY_SCROLL_Y', y });
      }
    }
    dispatch({ type: 'SET_EXPLORER', explorer: { modId, path: [] } });
  }, []);

  /** nodeId 若已在当前路径中则截断到该级（面包屑跳转），否则追加（进入子目录）。 */
  const navigateInto = useCallback(
    (nodeId: string): void => {
      const { modId, path } = stateRef.current.explorer;
      if (!modId) {
        return;
      }
      const mod = stateRef.current.localMods.find((item) => item.id === modId);
      const node = mod ? fsTree.findNode(mod.fileTree, nodeId) : null;
      if (!node || node.kind !== 'dir') {
        return;
      }
      const index = path.indexOf(nodeId);
      const nextPath = index >= 0 ? path.slice(0, index + 1) : [...path, nodeId];
      dispatch({ type: 'SET_EXPLORER', explorer: { modId, path: nextPath } });
    },
    [],
  );

  const navigateUp = useCallback((): void => {
    const { modId, path } = stateRef.current.explorer;
    if (!modId || path.length === 0) {
      return;
    }
    dispatch({ type: 'SET_EXPLORER', explorer: { modId, path: path.slice(0, -1) } });
  }, []);

  const closeFolder = useCallback((): void => {
    dispatch({ type: 'SET_EXPLORER', explorer: { modId: null, path: [] } });
  }, []);

  const pickFilesIntoNode = useCallback(
    async (modId: string, parentId: string | null, files: File[]): Promise<void> => {
      try {
        const candidates = Array.isArray(files) ? files.filter((file) => file && file.size >= 0) : [];
        if (candidates.length === 0) {
          return;
        }
        const nodes: FSTreeNode[] = [];
        for (const file of candidates) {
          const bytes = await fsTree.blobToBytes(file);
          const mime = file.type || fsTree.guessMime(file.name);
          const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
          nodes.push({
            nodeId: fsTree.makeNodeId(),
            name: fsTree.safeNodeName(file.name, '未命名文件'),
            kind: 'file',
            children: [],
            data: blob,
            size: blob.size,
            mime,
          });
        }
        editTree(modId, (tree) =>
          nodes.reduce((acc, node) => fsTree.insertFile(acc, parentId, node), tree),
        );
      } catch (error) {
        // 【v37/A8】大文件 Blob 读取失败时给出可读提示，绝不产生 unhandled rejection。
        pushToast(`添加文件失败：${formatError(error)}`, 'error');
      }
    },
    [editTree, pushToast],
  );

  const addFolderIntoNode = useCallback(
    (modId: string, parentId: string | null, name: string): void => {
      const node: FSTreeNode = {
        nodeId: fsTree.makeNodeId(),
        name: fsTree.safeNodeName(name, '新建文件夹'),
        kind: 'dir',
        children: [],
        size: 0,
      };
      editTree(modId, (tree) => fsTree.insertFolder(tree, parentId, node));
    },
    [editTree],
  );

  const renameNode = useCallback(
    (modId: string, nodeId: string, name: string): void => {
      editTree(modId, (tree) => fsTree.renameNode(tree, nodeId, name));
    },
    [editTree],
  );

  const deleteNode = useCallback(
    (modId: string, nodeId: string): void => {
      const { modId: browsingId, path } = stateRef.current.explorer;
      if (browsingId === modId && path.includes(nodeId)) {
        const index = path.indexOf(nodeId);
        dispatch({
          type: 'SET_EXPLORER',
          explorer: { modId, path: path.slice(0, index) },
        });
      }
      editTree(modId, (tree) => fsTree.deleteNode(tree, nodeId));
    },
    [editTree],
  );

  /**
   * 【v12 统一入口】R2a / R4a / R4b 共用的唯一 manifest 写入路径。
   * 顺序固定：取模组 → 取节点 → parseManifestText 校验 → 写 Blob → 字段与原文规则
   * → await saveMod 成功后才 dispatch。任何失败都不 dispatch、不落库，且不在此处 toast。
   * 【v18】校验口径来自 parseJsoncManifest（由 parseManifestText 委托），本函数逻辑零改动。
   */
  const writeManifest = useCallback(
    async (modId: string, nodeId: string, text: string): Promise<WriteManifestResult> => {
      const mod = stateRef.current.localMods.find((item) => item.id === modId);
      if (!mod) {
        return { ok: false, reason: 'MOD_NOT_FOUND', message: '未找到该模组' };
      }
      const node = fsTree.findNode(mod.fileTree, nodeId);
      if (!node || node.kind !== 'file') {
        return { ok: false, reason: 'MANIFEST_NODE_NOT_FOUND', message: '未找到 manifest.json 文件' };
      }
      const parsed = parseManifestText(text);
      if (!parsed.ok) {
        return parsed.reason === 'INVALID_JSON'
          ? { ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试' }
          : { ok: false, reason: 'NOT_JSON_OBJECT', message: 'manifest.json 必须是 JSON 对象' };
      }

      const manifest = parsed.manifest;
      const fileTree = fsTree.writeTextToNode(
        mod.fileTree,
        nodeId,
        new Blob([text], { type: node.mime || 'application/json' }),
      );
      const stats = fsTree.computeStats(fileTree);
      const name = manifest.Name || mod.name;
      const updateKeys = manifest.UpdateKeys;

      // originalName O1–O3：首次改写存原名；还原则清空；其余原样保留。
      let originalName = mod.originalName;
      if (originalName !== undefined && name === originalName) {
        originalName = undefined;
      } else if (originalName === undefined && name !== mod.name) {
        originalName = mod.name;
      }

      const nextMod: LocalMod = {
        ...mod,
        fileTree,
        fileCount: stats.fileCount,
        totalSize: stats.totalSize,
        manifest,
        name,
        author: manifest.Author,
        version: manifest.Version,
        description: manifest.Description,
        updateKeys,
        nexusModIds: extractNexusModIds(updateKeys),
        uniqueId: manifest.UniqueID,
        lastCheckedAt: null,
        updateStatus: 'latest',
        updateInfo: null,
        checkError: '',
        note: '',
        degraded: false,
        originalName,
      };

      try {
        await dbService.saveMod(nextMod);
      } catch {
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }
      dispatch({ type: 'REPLACE_LOCAL_MOD', mod: nextMod });
      return { ok: true, mod: nextMod };
    },
    [],
  );

  /**
   * 【v17 通用写入口】普通 json（content.json 等）的唯一写回路径，与 writeManifest 并存且互不干扰。
   * 顺序固定：取模组 → 取文件节点 → JSON.parse 合法性校验（允许数组/标量，不强制对象）
   * → 原样写 Blob → 只更新文件与通用脏标记 → await saveMod 成功后才 dispatch。
   * 其余字段一律沿用 mod 原值，绝不把普通 json 的键解析进模组状态；失败不 dispatch、不落库，也不 toast。
   */
  const writeTextFile = useCallback(
    async (modId: string, nodeId: string, text: string): Promise<WriteTextFileResult> => {
      const mod = stateRef.current.localMods.find((item) => item.id === modId);
      if (!mod) {
        return { ok: false, reason: 'MOD_NOT_FOUND', message: '未找到该模组' };
      }
      const node = fsTree.findNode(mod.fileTree, nodeId);
      if (!node || node.kind !== 'file') {
        return { ok: false, reason: 'NODE_NOT_FOUND', message: '未找到该文件' };
      }
      try {
        JSON.parse(text);
      } catch {
        return { ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试' };
      }

      const fileTree = fsTree.writeTextToNode(
        mod.fileTree,
        nodeId,
        new Blob([text], { type: node.mime || 'application/json' }),
      );
      const stats = fsTree.computeStats(fileTree);
      const nextMod: LocalMod = {
        ...mod,
        fileTree,
        fileCount: stats.fileCount,
        totalSize: stats.totalSize,
        lastCheckedAt: null,
        updateStatus: 'latest',
        updateInfo: null,
        checkError: '',
      };

      try {
        await dbService.saveMod(nextMod);
      } catch {
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }
      dispatch({ type: 'REPLACE_LOCAL_MOD', mod: nextMod });
      return { ok: true, mod: nextMod };
    },
    [],
  );

  /** 【v12/R4b】全部本地模组：对外行为保持不变；共用实现声明于下方，回调执行时已初始化。 */
  const appendNameSuffixToAll = useCallback(
    async (suffix: string): Promise<BatchSuffixSummary> => appendNameSuffixTo(suffix),
    // 共用实现在下方声明，不能在依赖数组中引用（渲染期 TDZ）；writeManifest 依赖恒定。
    [writeManifest],
  );

  /**
   * 【v12/R4b → v14】批量追加后缀的共用实现：空输入零写入；逐模组 try/catch 隔离，单个失败不影响其余。
   * ids 为 undefined 表示全部本地模组；否则只处理 id 落在集合中的模组。
   * trim / endsWith 幂等 / patchManifestName / writeManifest / 汇总口径与 v12 完全一致。
   */
  const appendNameSuffixTo = useCallback(
    async (suffix: string, ids?: ReadonlySet<string>): Promise<BatchSuffixSummary> => {
      const mods = [...stateRef.current.localMods].filter(
        (mod) => ids === undefined || ids.has(mod.id),
      );
      const trimmed = suffix.trim();
      const summary: BatchSuffixSummary = { total: mods.length, updated: 0, skipped: 0, failed: 0 };
      if (trimmed.length === 0) {
        return summary;
      }
      for (const mod of mods) {
        try {
          const name = String(mod.name ?? '').trim();
          if (name.endsWith(trimmed)) {
            summary.skipped += 1;
            continue;
          }
          const lookup = findManifestPath(mod.fileTree);
          if (!lookup.node || !lookup.node.data) {
            summary.failed += 1;
            continue;
          }
          const originalText = await fsTree.readBlobText(lookup.node.data);
          const patched = patchManifestName(originalText, `${name} ${trimmed}`);
          const result = await writeManifest(mod.id, lookup.node.nodeId, patched);
          if (result.ok) {
            summary.updated += 1;
          } else {
            summary.failed += 1;
          }
        } catch {
          summary.failed += 1;
        }
      }
      return summary;
    },
    [writeManifest],
  );

  /** 【v14】只对当前勾选（selectedPackIds）的模组追加后缀。 */
  const appendNameSuffixToSelected = useCallback(
    async (suffix: string): Promise<BatchSuffixSummary> =>
      appendNameSuffixTo(suffix, new Set(stateRef.current.selectedPackIds)),
    [appendNameSuffixTo],
  );

  /* ===== v4：库管理 / 导出 / 启动恢复 ===== */

  const exportLibrary = useCallback(
    (format: ExportFormat): void => {
      const { localMods } = stateRef.current;
      const ok = exportLibraryFile(localMods, format);
      pushToast(
        ok ? `已导出库清单（${format.toUpperCase()}）` : '模组库为空，无法导出清单',
        ok ? 'success' : 'info',
      );
    },
    [pushToast],
  );

  const clearLocalLibrary = useCallback((): void => {
    if (!window.confirm('确定清空本地模组库？此操作不可撤销。')) {
      return;
    }
    void dbService
      .clearAll(true)
      .then(() => {
        dispatch({
          type: 'HYDRATE_LIBRARY',
          mods: [],
          meta: { selectedPackIds: [] },
        });
        pushToast('已清空本地模组库', 'info');
      })
      .catch(() => pushToast('清空失败，请稍后重试', 'error'));
  }, [pushToast]);

  const hydrateLibrary = useCallback(async (): Promise<void> => {
    try {
      const [mods, selectedPackIds] = await Promise.all([
        dbService.loadAllMods(),
        dbService.loadMeta<string[]>('selectedPackIds'),
      ]);
      dispatch({ type: 'HYDRATE_LIBRARY', mods, meta: { selectedPackIds: persistableSelection(selectedPackIds) } });
    } catch {
      // 隐私模式 / 配额失败：不白屏、不弹错误遮罩，仍可继续上传新模组。
      dispatch({ type: 'HYDRATE_LIBRARY', mods: [], meta: {} });
      pushToast('本地库读取失败，本次会话仍可继续上传模组', 'info');
    }
  }, [pushToast]);

  // 启动恢复：只调用一次；失败已在 hydrateLibrary 内部吞掉。
  useEffect(() => {
    if (hydratedOnceRef.current) {
      return;
    }
    hydratedOnceRef.current = true;
    void hydrateLibrary();
  }, [hydrateLibrary]);

  // 【新增 R65/Q1】启动一次性静默校验：空依赖，不把 validate/validateSilent 放依赖数组
  useEffect(() => {
    if (autoValidatedOnceRef.current) {
      return;
    }
    autoValidatedOnceRef.current = true;
    const key = stateRef.current.apiKey.trim();
    if (!key || stateRef.current.keyStatus !== 'unset') {
      return;
    }
    void validateSilent(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps —— 刻意空依赖
  }, []);

  const actions = useMemo<AppActions>(
    () => ({
      setKey,
      clearKey,
      validate,
      setIdsInput,
      resolveMods,
      selectFile,
      toggleChinese,
      download,
      redownload,
      setTheme,
      setFontMode,
      setTab,
      clearHistory,
      uploadFolderZip,
      uploadSingleZips,
      togglePackSelect,
      setPackSelect,
      clearPackSelection,
      setLibraryScrollY,
      setSearchScrollY,
      removeLocalMod,
      checkUpdates,
      toggleModSelect,
      setModSelect,
      copySelectedModLinks,
      copyOutdatedIds,
      goOutdatedToDownload,
      toggleUpdateSelect,
      setUpdateSelect,
      setLibrarySort,
      setFolderCheck,
      clearFolderCheck,
      setFolderExpandMode,
      toggleFolderExpand,
      checkOneUpdate,
      packSelected,
      setProgress,
      setLibraryQuery,
      selectByIds,
      openFolder,
      navigateInto,
      navigateUp,
      closeFolder,
      pickFilesIntoNode,
      addFolderIntoNode,
      renameNode,
      deleteNode,
      writeManifest,
      writeTextFile,
      appendNameSuffixToAll,
      appendNameSuffixToSelected,
      exportLibrary,
      clearLocalLibrary,
      hydrateLibrary,
      clearParseIssues,
    }),
    [
      setKey,
      clearKey,
      validate,
      setIdsInput,
      resolveMods,
      selectFile,
      toggleChinese,
      download,
      redownload,
      setTheme,
      setFontMode,
      setTab,
      clearHistory,
      uploadFolderZip,
      uploadSingleZips,
      togglePackSelect,
      setPackSelect,
      clearPackSelection,
      setLibraryScrollY,
      setSearchScrollY,
      removeLocalMod,
      checkUpdates,
      toggleModSelect,
      setModSelect,
      copySelectedModLinks,
      copyOutdatedIds,
      goOutdatedToDownload,
      toggleUpdateSelect,
      setUpdateSelect,
      setLibrarySort,
      setFolderCheck,
      clearFolderCheck,
      setFolderExpandMode,
      toggleFolderExpand,
      checkOneUpdate,
      packSelected,
      setProgress,
      setLibraryQuery,
      selectByIds,
      openFolder,
      navigateInto,
      navigateUp,
      closeFolder,
      pickFilesIntoNode,
      addFolderIntoNode,
      renameNode,
      deleteNode,
      writeManifest,
      writeTextFile,
      appendNameSuffixToAll,
      appendNameSuffixToSelected,
      exportLibrary,
      clearLocalLibrary,
      hydrateLibrary,
      clearParseIssues,
    ],
  );

  const value = useMemo<AppStoreValue>(() => ({ state, actions }), [state, actions]);
  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useApp(): { state: AppState; actions: AppActions } {
  const context = useContext(AppStoreContext);
  if (!context) {
    throw new Error('useApp 必须在 AppStoreProvider 内使用');
  }
  return context;
}
