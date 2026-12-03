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
import { apiPath, APP_CONFIG, FS_ROOT_ID, resolveGameId } from '../config';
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
import type { DedupeLogEntry } from '../types/dedupeLog';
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
  FMClipboardItem,
  FMPath,
  FMNavState,
  LibraryHealthReport,
  FMMoveBatchResult,
  FMOpResult,
  FolderExpandMode,
  FolderTreeUiState,
  FSTreeNode,
  LocalMod,
  MoveFailure,
  NodeRef,
  ProgressInfo,
  ProgressTarget,
  SkippedItem,
  SortMode,
  UpdateDetectionResult,
  WriteManifestResult,
  WriteTextFileResult,
} from '../types/workspace';
import { isRealMod } from '../types/workspace';
import { copyText, downloadBlobFile } from '../utils/download';
import {
  getFsRoot,
  isInSubtree,
  mountPointName,
  pathDisplayNames,
  uniqueName,
} from '../utils/virtualFS';
import { mergeByPath, syncIndexStats } from '../utils/unifiedTreeMigration';
import {
  inspectLibrary,
  isImportPersistable,
  type UnifiedTreeHealMeta,
} from '../utils/unifiedTreeSelfHeal';
import { formatError } from '../utils/errors';
import type { DeleteClassification } from '../utils/fmDeleteTargets';
import { classifyDedupe } from '../utils/modDedupe';
import { collectOutdatedModIds } from '../utils/outdatedMods';
import { splitSelection } from '../utils/selectionKeys';
import { normalizeGameVersion } from '../utils/version';
import * as fsTree from '../utils/fsTree';
import { buildPackPlan } from '../utils/packSelection';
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
  /** 【v67/T02】从独立安全快照回退自愈结果（只 put 快照中的 id，零 delete）。 */
  rollbackLibraryHeal(): Promise<void>;
  /** 【v16/R2】清空最近一次解析失败清单（面板「关闭」入口）；仅内存，不持久化。 */
  clearParseIssues(): void;
  /** 【v44】清空重复报告（面板「关闭」入口）；仅内存，不持久化。 */
  clearDedupeLog(): void;

  /* ===== 【v45】Filza 式应用内文件管理器：第五套会话态 ===== */
  fmNavigate(path: FMPath): void;
  fmToggleSelect(key: string, selected: boolean): void;
  /** 【v47/T02】批量写第五套勾选：复用 reducer 既有 SET_FM_SELECTION，不新增 reducer action。 */
  setFMSelection(keys: string[], selected: boolean): void;
  /** 【v45/P1】一次性清空全部 FM 勾选，不触碰其它四套勾选。 */
  clearFMSelection(): void;
  fmCopy(items: FMClipboardItem[]): void;
  fmCut(items: FMClipboardItem[]): void;
  fmClearClipboard(): void;
  /** 【v61/T03】第三参仅为旧调用兼容占位，操作一律按真实 NodeRef 进行。 */
  fmMove(source: NodeRef, targetDir: NodeRef, _legacyIndex?: unknown): Promise<FMOpResult>;
  /** 【v59/T02 / v61/T03】批量移动：单次快照 + 唯一工作副本 + 单事务 + 单 dispatch。 */
  fmMoveBatch(
    sources: NodeRef[],
    targetDir: NodeRef,
    _legacyIndex?: unknown,
  ): Promise<FMMoveBatchResult>;
  fmPaste(targetDir: NodeRef): Promise<FMOpResult>;
  /** 【v55/T02】底部删除：nodeRefs 逐树删节点、wholeModIds 整包删，单事务落库后清 node 勾选。 */
  fmDeleteSelected(targets: DeleteClassification): Promise<FMOpResult>;
  fmCompress(refs: NodeRef[]): Promise<void>;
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

/** 【v45】树变更后重算统计，其他 LocalMod 字段原样沿用。 */
function withUpdatedStats(mod: LocalMod, fileTree: FSTreeNode[]): LocalMod {
  const stats = fsTree.computeStats(fileTree);
  return { ...mod, fileTree, fileCount: stats.fileCount, totalSize: stats.totalSize };
}

/**
 * 【v67/T03】导入前从 DB 现读 FsRoot，不依赖可能尚未水合的 stateRef。
 * 缺省/失败返回 null，调用方回退到 state；老测试对 dbService 的部分 mock 零影响。
 */
async function readDbFsRoot(): Promise<LocalMod | null> {
  try {
    const reader = (dbService as unknown as {
      getFsRootMod?: () => Promise<LocalMod | null>;
    }).getFsRootMod;
    if (typeof reader !== 'function') {
      return null;
    }
    return await reader();
  } catch {
    return null;
  }
}

/** 【v67/T02】读取自愈 meta；dbService 部分 mock 环境下安全降级为 undefined。 */
async function readHealMeta(): Promise<UnifiedTreeHealMeta | undefined> {
  try {
    const reader = (dbService as unknown as {
      loadUnifiedTreeHealMeta?: () => Promise<UnifiedTreeHealMeta | undefined>;
    }).loadUnifiedTreeHealMeta;
    if (typeof reader !== 'function') {
      return undefined;
    }
    return await reader();
  } catch {
    return undefined;
  }
}

/** 【v50/T04】粘贴解析结果：mount=true 表示 nodeId===null 的整包挂载点，走独立分支。 */
interface FMPasteEntry {
  item: FMClipboardItem;
  node: FSTreeNode;
  mount: boolean;
}

function createInitialState(
  apiKey: string,
  history: HistoryEntry[],
  theme: ThemeMode,
  lastIds: string,
  librarySort: SortMode = 'name',
  fontMode: FontMode = 'system',
  storedFolderExpandUi: StoredFolderExpandUi = DEFAULT_FOLDER_EXPAND_UI,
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
    tab: 'download',
    ...createWorkspaceInitialState(),
    // 【v15/R1】两滚动字段显式声明为 0（会话内存，绝不持久化）。
    libraryScrollY: 0,
    librarySearchScrollY: 0,
    // 【v16/R2】上游为非枚举会话字段，展开会丢失，此处显式补回为普通可枚举字段。
    lastParseIssues: [],
    // 【v44】重复报告同为会话态，展开后显式补回为普通可枚举字段。
    dedupeLog: [],
    // 【v61/T04】单一真实树：不再有归档视图切换，view 字段仅作旧会话兼容。
    fmNav: { path: [], returnPath: null, scrollY: 0, view: 'mods' },
    fmClipboard: null,
    fmSelectedNodeKeys: [],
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
    ),
  );
  const { pushToast } = useToast();
  // 异步编排读取「最新一次渲染」的 state，避免长流程中的闭包过期。
  const stateRef = useRef(state);
  stateRef.current = state;
  /** 【v67/T04】发布健康报告：纯会话内存，绝不持久化、绝不动 localMods。 */
  const publishHealth = useCallback(
    (mods: LocalMod[], meta?: Partial<LibraryHealthReport>): void => {
      const base = inspectLibrary(mods);
      dispatch({ type: 'SET_LIBRARY_HEALTH', health: { ...base, ...(meta ?? {}) } });
    },
    [],
  );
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
        // 【v64/T02】落库一律 1 FsRoot + N 索引；多次导入并入同一棵全局树。
        let incoming = outcome.mods;
        if (outcome.fsRoot) {
          // 【v67/T03】DB 现读优先：state 尚未水合时不用固定 id 覆写老 FsRoot。
          const dbRoot = await readDbFsRoot();
          const existingRoot = dbRoot ?? getFsRoot(stateRef.current.localMods);
          const tree = existingRoot
            ? mergeByPath(existingRoot.fileTree, [outcome.fsRoot.fileTree]).tree
            : outcome.fsRoot.fileTree;
          const root = existingRoot ? withUpdatedStats(existingRoot, tree) : outcome.fsRoot;
          // 【v67/T03】不变量：索引非空 ⇒ FsRoot 树非空；违反则整批索引不落库。
          if (!isImportPersistable(root, outcome.indexMods)) {
            outcome.skipped.push({
              name: file.name,
              reason: '文件树为空，未落库索引；请重新上传原 zip',
            });
            incoming = [];
          } else {
            incoming = [root, ...(outcome.indexMods ?? [])];
          }
        }
        const countForToast = outcome.fsRoot && incoming.length > 0
          ? (outcome.indexMods?.length ?? 0)
          : incoming.length;
        // 【v44】纯追加：同文件夹多版本并存，不再删除旧版本；重复只产出会话日志。
        const dedupeLog = classifyDedupe(stateRef.current.localMods, incoming, file.name);
        pushManifestToasts(countForToast, pushToast);
        if (incoming.length > 0) {
          // 传副本：reducer 在后续渲染期才消费 action，绝不能让本包清空数组影响入列引用。
          dispatch({ type: 'ADD_LOCAL_MODS', mods: [...incoming] });
          // 【v58/T05】一次 saveMods 单事务落库（替代逐个 fire-and-forget saveMod）；
          // 【v67/T03】写失败立即标记为待恢复，杜绝内存里孤儿索引被当成健康库。
          void dbService.saveMods([...incoming]).then(
            () => publishHealth([...stateRef.current.localMods, ...incoming]),
            () => {
              pushToast('本地保存失败，刷新后可能丢失', 'info');
              publishHealth(stateRef.current.localMods, { needsHeal: true });
            },
          );
        }
        dispatch({ type: 'SET_DEDUPE_LOG', entries: dedupeLog });
        const addedMods = incoming.filter(isRealMod).length;
        if (addedMods > 0) {
          pushToast(`新增 ${addedMods} 个模组`, 'info');
        }
        if (dedupeLog.length > 0) {
          pushToast(`检测到 ${dedupeLog.length} 处重复（详见重复报告）`, 'info');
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
            resultText: `${countForToast} 个模组与文件夹`,
          },
        });
      } catch (error) {
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
        pushToast(formatError(error), 'error');
      }
    },
    [publishHealth, pushToast, state.uploadProgress],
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
      const dedupeLog: DedupeLogEntry[] = [];
      // 【v38 OOM 修复 + v44 纯追加】逐包落库：每解析完一个包就立即落库 + 释放该包中间数组。
      // workingMods 仅用于跨包重复日志比对（持有引用，不复制 Blob），不再做归并替换。
      const workingMods: LocalMod[] = [...stateRef.current.localMods];
      // 【v67/T03】导入前从 DB 现读 FsRoot，避免逐包合并只认未水合的 stateRef。
      let dbRoot: LocalMod | null = await readDbFsRoot();
      let addedCount = 0;
      let addedRealMods = 0;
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
            let incoming = outcome.mods;
            if (outcome.fsRoot) {
              // 【v67/T03】DB 现读优先；包间用 dbRoot 承接上一包的写入结果。
              const existingRoot = dbRoot ?? getFsRoot(workingMods);
              const tree = existingRoot
                ? mergeByPath(existingRoot.fileTree, [outcome.fsRoot.fileTree]).tree
                : outcome.fsRoot.fileTree;
              const root = existingRoot ? withUpdatedStats(existingRoot, tree) : outcome.fsRoot;
              // 【v67/T03】不变量：索引非空 ⇒ FsRoot 树非空；违反则整批不落库。
              if (!isImportPersistable(root, outcome.indexMods)) {
                skipped.push({
                  name: file.name,
                  reason: '文件树为空，未落库索引；请重新上传原 zip',
                });
                incoming = [];
              } else {
                incoming = [root, ...(outcome.indexMods ?? [])];
              }
            }
            const batchCount = outcome.fsRoot && incoming.length > 0
              ? (outcome.indexMods?.length ?? 0)
              : incoming.length;
            addedCount += batchCount;
            addedRealMods += incoming.filter(isRealMod).length;
            if (incoming.length > 0) {
              dispatch({ type: 'ADD_LOCAL_MODS', mods: [...incoming] });
              workingMods.push(...incoming);
              // 【v58/T05】每包一次 saveMods 单事务：保持“逐包落库”OOM 语义，
              // 【v67/T03】写失败立即标记为待恢复；成功后用真实树更新包间 dbRoot。
              const mergedRoot = getFsRoot(incoming);
              if (mergedRoot) {
                dbRoot = mergedRoot;
              }
              void dbService.saveMods([...incoming]).then(
                () => publishHealth([...workingMods]),
                () => {
                  pushToast('本地保存失败，刷新后可能丢失', 'info');
                  publishHealth([...workingMods], { needsHeal: true });
                },
              );
            }
            dedupeLog.push(...classifyDedupe(workingMods.slice(0, workingMods.length - incoming.length), incoming, file.name));
            skipped.push(...outcome.skipped);
            // 立即释放本包中间数组引用（真实 Blob 已由 LocalMod.fileTree 持有）。
            outcome.mods.length = 0;
          } catch (error) {
            skipped.push({ name: file.name, reason: formatError(error) });
          }
          doneBytes += file.size;
        }
        dispatch({ type: 'SET_DEDUPE_LOG', entries: dedupeLog });
        pushManifestToasts(addedCount, pushToast);
        if (addedRealMods > 0) {
          pushToast(`新增 ${addedRealMods} 个模组`, 'info');
        }
        if (dedupeLog.length > 0) {
          pushToast(`检测到 ${dedupeLog.length} 处重复（详见重复报告）`, 'info');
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
            resultText: `${addedCount} 个模组与文件夹`,
          },
        });
      } catch (error) {
        dispatch({ type: 'SET_UPLOAD_PROGRESS', progress: null });
        pushToast(formatError(error), 'error');
      }
    },
    [publishHealth, pushToast, state.uploadProgress],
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

  /** 【v44】清空重复报告：仅 dispatch 内存态，不触发 saveMeta / saveMod。 */
  const clearDedupeLog = useCallback((): void => {
    dispatch({ type: 'CLEAR_DEDUPE_LOG' });
  }, []);

  /* ===== 【v45】Filza 式文件管理器：命令层 ===== */

  /** 从虚拟根首次下钻时记录 returnPath / scrollY，供「关闭浏览」回原位；更深层导航不覆盖。 */
  const fmNavigate = useCallback((path: FMPath): void => {
    const current = stateRef.current.fmNav ?? { path: [], returnPath: null, scrollY: 0 };
    const nextPath = Array.isArray(path) ? path : [];
    const currentPath = Array.isArray(current.path) ? current.path : [];
    const enteringFromRoot = currentPath.length === 0 && nextPath.length > 0;
    const nav: FMNavState = {
      path: nextPath,
      returnPath: enteringFromRoot ? currentPath : (current.returnPath ?? null),
      scrollY: enteringFromRoot && typeof window !== 'undefined'
        ? Math.max(0, window.scrollY)
        : (Number.isFinite(current.scrollY) ? current.scrollY : 0),
      // 【v51】视图是会话字段：导航原样透传；旧夹具缺字段时不写，继续走兼容视图。
      ...(current.view === 'archive' || current.view === 'mods' ? { view: current.view } : {}),
    };
    dispatch({ type: 'SET_FM_NAV', nav });
  }, []);

  /** 第五套勾选：key 为 refToKey(ref)，只写 fmSelectedNodeKeys。 */
  const fmToggleSelect = useCallback((key: string, selected: boolean): void => {
    if (typeof key !== 'string' || key.length === 0) {
      return;
    }
    dispatch({ type: 'SET_FM_SELECTION', keys: [key], selected });
  }, []);

  /** 【v47/T02】批量第五套勾选：复用 reducer 既有 SET_FM_SELECTION（支持批量 keys）。 */
  const setFMSelection = useCallback((keys: string[], selected: boolean): void => {
    const safe = (Array.isArray(keys) ? keys : []).filter(
      (key) => typeof key === 'string' && key.length > 0,
    );
    if (safe.length === 0) {
      return;
    }
    dispatch({ type: 'SET_FM_SELECTION', keys: safe, selected });
  }, []);

  /** 【v45/P1】清空 FM 第五套勾选：复用 reducer 既有 CLEAR_FM_SELECTION，多选一次性归零。 */
  const clearFMSelection = useCallback((): void => {
    dispatch({ type: 'CLEAR_FM_SELECTION' });
  }, []);

  const setFMClipboard = useCallback(
    (mode: 'copy' | 'cut', items: FMClipboardItem[]): void => {
      const safe = (Array.isArray(items) ? items : []).filter(
        (item) => item
          && typeof item.modId === 'string' && item.modId.length > 0
          // 【v50/T04】null = 整包挂载点，与原有非空 nodeId 子项路径并存。
          && (item.nodeId === null || (typeof item.nodeId === 'string' && item.nodeId.length > 0)),
      );
      if (safe.length === 0) {
        pushToast('请先勾选要操作的项目', 'error');
        return;
      }
      dispatch({ type: 'SET_FM_CLIPBOARD', clipboard: { mode, items: safe } });
      pushToast(`${mode === 'cut' ? '剪切' : '复制'} ${safe.length} 项`, 'success');
    },
    [pushToast],
  );

  const fmCopy = useCallback(
    (items: FMClipboardItem[]): void => setFMClipboard('copy', items),
    [setFMClipboard],
  );
  const fmCut = useCallback(
    (items: FMClipboardItem[]): void => setFMClipboard('cut', items),
    [setFMClipboard],
  );
  const fmClearClipboard = useCallback((): void => {
    dispatch({ type: 'SET_FM_CLIPBOARD', clipboard: null });
  }, []);

  /**
   * FM 唯一的落库出口：先 await saveMods 单事务，成功后才 dispatch；
   * 事务失败零 dispatch，UI 保持旧态（天然回滚）。
   */
  const commitFMMods = useCallback(
    async (changed: LocalMod[], clearClipboard = false): Promise<boolean> => {
      if (changed.length === 0) {
        return true;
      }
      // 【v64/T04】FsRoot 树变更后，同事务重算受影响索引记录的 fileCount/totalSize。
      const fsRootChanged = changed.find(
        (mod) => mod.role === 'fs-root' || mod.id === FS_ROOT_ID,
      );
      const byId = new Map<string, LocalMod>();
      for (const mod of changed) {
        byId.set(mod.id, mod);
      }
      if (fsRootChanged) {
        for (const mod of syncIndexStats(fsRootChanged, stateRef.current.localMods)) {
          if (!byId.has(mod.id)) {
            byId.set(mod.id, mod);
          }
        }
      }
      const all = Array.from(byId.values());
      try {
        await dbService.saveMods(all);
      } catch {
        pushToast('本地保存失败，刷新后可能丢失', 'info');
        return false;
      }
      dispatch({ type: 'REPLACE_LOCAL_MODS', mods: all });
      dispatch({ type: 'CLEAR_FM_SELECTION' });
      if (clearClipboard) {
        dispatch({ type: 'SET_FM_CLIPBOARD', clipboard: null });
      }
      return true;
    },
    [pushToast],
  );

  /**
   * 【v50/T04】整包（挂载点）cut / move 的两阶段提交，与 commitFMMods 单事务分离：
   * 先写目标成功再删源；写目标失败则零 dispatch、源保留；删源失败仅提示，不回滚已写目标。
   */
  const commitWholeModTransfer = useCallback(
    async (savedMods: LocalMod[], sourceModIds: string[], clearClipboard: boolean): Promise<boolean> => {
      try {
        await dbService.saveMods(savedMods);
      } catch {
        pushToast('本地保存失败，刷新后可能丢失', 'info');
        return false;
      }
      dispatch({ type: 'REPLACE_LOCAL_MODS', mods: savedMods });
      dispatch({ type: 'CLEAR_FM_SELECTION' });
      if (clearClipboard) {
        dispatch({ type: 'SET_FM_CLIPBOARD', clipboard: null });
      }
      const deletedIds: string[] = [];
      for (const id of sourceModIds) {
        try {
          await dbService.deleteMod(id);
          deletedIds.push(id);
        } catch {
          pushToast('源模组删除失败，原模组仍在，可稍后重试', 'info');
        }
      }
      if (deletedIds.length > 0) {
        const remaining = stateRef.current.selectedPackIds.filter((id) => !deletedIds.includes(id));
        for (const id of deletedIds) {
          dispatch({ type: 'REMOVE_LOCAL_MOD', id });
        }
        void dbService.saveMeta('selectedPackIds', persistableSelection(remaining)).catch(() => undefined);
      }
      return true;
    },
    [pushToast],
  );

  /**
   * 【v61/T03】移动 = 真实树 deleteNode + insertNode：终点 nodeId 就是视图里目标目录节点 id，
   * 重渲染后节点必然在目标目录可见。第三参仅为旧调用兼容占位，完全不参与寻址。
   */
  const fmMove = useCallback(
    async (
      source: NodeRef,
      targetDir: NodeRef,
      _legacyIndex?: unknown,
    ): Promise<FMOpResult> => {
      void _legacyIndex;
      const mods = stateRef.current.localMods;
      if (isInSubtree(source, targetDir, mods)) {
        return { ok: false, reason: 'SELF_SUBTREE', message: '不能将文件夹移动到自身或其子目录中' };
      }

      // 【v64/T04】单一真实树：source/target 都是用户点进去的真实节点，所见即所写。
      const fsRoot = getFsRoot(mods);
      const sourceInRoot = fsRoot && (source.nodeId === null
        || fsTree.containsNodeId(fsRoot.fileTree, source.nodeId));
      if (fsRoot && sourceInRoot) {
        if (source.nodeId === null) {
          return { ok: false, reason: 'SELF_SUBTREE', message: '不能将文件夹移动到自身或其子目录中' };
        }
        const node = fsTree.findNode(fsRoot.fileTree, source.nodeId);
        if (!node) {
          return { ok: false, reason: 'NOT_FOUND', message: '未找到要移动的文件夹' };
        }
        const parentId = targetDir.nodeId;
        const parent = parentId === null
          ? null
          : fsTree.findNode(fsRoot.fileTree, parentId);
        if (parentId !== null && (!parent || parent.kind !== 'dir')) {
          return { ok: false, reason: 'NOT_FOUND', message: '未找到目标文件夹' };
        }
        const siblings = parent === null ? fsRoot.fileTree : parent.children;
        const finalName = uniqueName(siblings, node.name);
        const moving = finalName === node.name ? node : { ...node, name: finalName };
        const tree = fsTree.insertNode(
          fsTree.deleteNode(fsRoot.fileTree, source.nodeId),
          parentId,
          moving,
        );
        const ok = await commitFMMods([withUpdatedStats(fsRoot, tree)]);
        if (!ok) {
          return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
        }
        pushToast(`已移动 ${finalName}`, 'success');
        return { ok: true, count: 1 };
      }

      const sourceMod = mods.find((mod) => mod.id === source?.modId);
      if (!sourceMod) {
        return { ok: false, reason: 'NOT_FOUND', message: '未找到要移动的文件夹' };
      }
      const targetMod = mods.find((mod) => mod.id === targetDir?.modId);
      if (!targetMod) {
        return { ok: false, reason: 'NOT_FOUND', message: '未找到目标文件夹' };
      }
      const parentId = targetDir.nodeId;
      if (parentId !== null) {
        const parent = fsTree.findNode(Array.isArray(targetMod.fileTree) ? targetMod.fileTree : [], parentId);
        if (!parent || parent.kind !== 'dir') {
          return { ok: false, reason: 'NOT_FOUND', message: '未找到目标文件夹' };
        }
      }

      if (source.nodeId === null) {
        // 【v50/T04】整包移动：以 mountPointName 包一层写入目标成功后才删源 mod。
        const targetTree = Array.isArray(targetMod.fileTree) ? targetMod.fileTree : [];
        const siblings = parentId === null ? targetTree : (fsTree.findNode(targetTree, parentId)?.children ?? []);
        const wrapper: FSTreeNode = {
          nodeId: fsTree.makeNodeId(),
          name: mountPointName(sourceMod),
          kind: 'dir',
          children: Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [],
          size: 0,
        };
        const finalName = uniqueName(siblings, wrapper.name);
        const moving = finalName === wrapper.name ? wrapper : { ...wrapper, name: finalName };
        const savedTarget = withUpdatedStats(targetMod, fsTree.insertNode(targetTree, parentId, moving));
        const ok = await commitWholeModTransfer([savedTarget], [sourceMod.id], false);
        if (!ok) {
          return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
        }
        pushToast(`已移动 ${finalName}`, 'success');
        return { ok: true, count: 1 };
      }

      const node = fsTree.findNode(Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [], source.nodeId);
      if (!node) {
        return { ok: false, reason: 'NOT_FOUND', message: '未找到要移动的文件夹' };
      }
      const sameMod = targetMod.id === sourceMod.id;
      const sourceTree = fsTree.deleteNode(Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [], source.nodeId);
      const baseTree = sameMod
        ? sourceTree
        : (Array.isArray(targetMod.fileTree) ? targetMod.fileTree : []);
      const siblings = parentId === null ? baseTree : (fsTree.findNode(baseTree, parentId)?.children ?? []);
      const finalName = uniqueName(siblings, node.name);
      const moving = finalName === node.name ? node : { ...node, name: finalName };
      const changed: LocalMod[] = sameMod
        ? [withUpdatedStats(sourceMod, fsTree.insertNode(sourceTree, parentId, moving))]
        : [
            withUpdatedStats(sourceMod, sourceTree),
            withUpdatedStats(targetMod, fsTree.insertNode(baseTree, parentId, moving)),
          ];
      const ok = await commitFMMods(changed);
      if (!ok) {
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }
      pushToast(`已移动 ${finalName}`, 'success');
      return { ok: true, count: 1 };
    },
    [commitFMMods, commitWholeModTransfer, pushToast],
  );

  /**
   * 【v59/T02 / v61/T03】批量移动单事务：一次快照 + 唯一工作副本 + 单事务 + 单 dispatch。
   * v61：目标恒为真实 nodeId，不再解析合成目录/补建路径；单项失败不中断其余项。
   */
  const fmMoveBatch = useCallback(
    async (
      sources: NodeRef[],
      targetDir: NodeRef,
      _legacyIndex?: unknown,
    ): Promise<FMMoveBatchResult> => {
      void _legacyIndex;
      const mods = stateRef.current.localMods;
      const safeSources: NodeRef[] = Array.isArray(sources)
        ? sources.filter((ref): ref is NodeRef => ref !== null && ref !== undefined)
        : [];
      const succeeded: NodeRef[] = [];
      const failed: MoveFailure[] = [];
      const SELF_MESSAGE = '不能将文件夹移动到自身或其子目录中';
      const SOURCE_MISSING = '未找到要移动的文件夹';
      const TARGET_MISSING = '未找到目标文件夹';
      const SAVE_FAILED_MESSAGE = '本地保存失败，刷新后可能丢失';
      const fail = (ref: NodeRef, reason: MoveFailure['reason'], message: string): void => {
        failed.push({ ref, reason, message });
      };
      const allFailed = (
        reason: MoveFailure['reason'],
        message: string,
      ): FMMoveBatchResult => {
        for (const ref of safeSources) {
          fail(ref, reason, message);
        }
        return { ok: false, reason, message, succeeded, failed };
      };

      if (safeSources.length === 0) {
        return { ok: false, reason: 'NOT_FOUND', message: SOURCE_MISSING, succeeded, failed };
      }

      // 【v64/T04】批量移动在同一棵 FsRoot 树上顺序执行；单事务、单 dispatch。
      const fsRoot = getFsRoot(mods);
      if (fsRoot && safeSources.every((ref) => ref.nodeId === null
        || fsTree.containsNodeId(fsRoot.fileTree, ref.nodeId))) {
        const targetParentId = targetDir.nodeId;
        const initialParent = targetParentId === null
          ? null
          : fsTree.findNode(fsRoot.fileTree, targetParentId);
        if (targetParentId !== null && (!initialParent || initialParent.kind !== 'dir')) {
          return allFailed('NOT_FOUND', TARGET_MISSING);
        }
        let workingTree = fsRoot.fileTree;
        for (const source of safeSources) {
          if (isInSubtree(source, targetDir, mods) || source.nodeId === null) {
            fail(source, 'SELF_SUBTREE', SELF_MESSAGE);
            continue;
          }
          const node = fsTree.findNode(workingTree, source.nodeId);
          if (!node) {
            fail(source, 'NOT_FOUND', SOURCE_MISSING);
            continue;
          }
          const withoutSource = fsTree.deleteNode(workingTree, source.nodeId);
          const parent = targetParentId === null
            ? null
            : fsTree.findNode(withoutSource, targetParentId);
          if (targetParentId !== null && (!parent || parent.kind !== 'dir')) {
            fail(source, 'NOT_FOUND', TARGET_MISSING);
            continue;
          }
          const siblings = parent === null ? withoutSource : parent.children;
          const finalName = uniqueName(siblings, node.name);
          const moving = finalName === node.name ? node : { ...node, name: finalName };
          workingTree = fsTree.insertNode(withoutSource, targetParentId, moving);
          succeeded.push(source);
        }
        if (succeeded.length === 0) {
          const first = failed[0];
          return {
            ok: false,
            reason: first?.reason ?? 'NOT_FOUND',
            message: first?.message ?? SOURCE_MISSING,
            succeeded,
            failed,
          };
        }
        const ok = await commitFMMods([withUpdatedStats(fsRoot, workingTree)]);
        if (!ok) {
          for (const ref of succeeded) {
            fail(ref, 'SAVE_FAILED', SAVE_FAILED_MESSAGE);
          }
          succeeded.length = 0;
          return {
            ok: false,
            reason: 'SAVE_FAILED',
            message: SAVE_FAILED_MESSAGE,
            succeeded,
            failed,
          };
        }
        return { ok: true, count: succeeded.length, succeeded, failed };
      }

      const targetModSnapshot = mods.find((mod) => mod.id === targetDir?.modId);
      if (!targetModSnapshot) {
        return allFailed('NOT_FOUND', TARGET_MISSING);
      }
      const targetParentId: string | null = targetDir.nodeId;
      if (targetParentId !== null) {
        const parent = fsTree.findNode(
          Array.isArray(targetModSnapshot.fileTree) ? targetModSnapshot.fileTree : [],
          targetParentId,
        );
        if (!parent || parent.kind !== 'dir') {
          return allFailed('NOT_FOUND', TARGET_MISSING);
        }
      }

      // 目标 mod 若本身是整包源，写进去也会被随后 deleteMod 抹掉：直接整体拒绝，数据完整性优先。
      const wholeSourceIds = new Set<string>(
        safeSources.filter((ref) => ref.nodeId === null).map((ref) => ref.modId),
      );
      if (wholeSourceIds.has(targetDir.modId)) {
        return allFailed('SELF_SUBTREE', SELF_MESSAGE);
      }

      const working = new Map<string, LocalMod>(mods.map((mod) => [mod.id, mod]));
      const wholeModIds = new Set<string>();

      for (const source of safeSources) {
        if (isInSubtree(source, targetDir, mods)) {
          fail(source, 'SELF_SUBTREE', SELF_MESSAGE);
          continue;
        }
        // ③ 整包源已覆盖该 mod：源 mod 随后会被两阶段 deleteMod 抹掉，按 v58 逐项移动
        //    语义视为「源不存在」并跳过（NOT_FOUND + 原文案）。否则会继续从旧 working
        //    快照取出整棵子树重复插入目标，随目标 mod 一并落库造成数据重复。
        if (wholeModIds.has(source.modId)) {
          fail(source, 'NOT_FOUND', SOURCE_MISSING);
          continue;
        }
        const sourceMod = working.get(source.modId);
        if (!sourceMod) {
          fail(source, 'NOT_FOUND', SOURCE_MISSING);
          continue;
        }
        const targetMod = working.get(targetDir.modId);
        if (!targetMod) {
          fail(source, 'NOT_FOUND', TARGET_MISSING);
          continue;
        }

        if (source.nodeId === null) {
          // 整包源：以 mountPointName 包一层写入目标，随后两阶段删源（沿用 commitWholeModTransfer）。
          const wrapper: FSTreeNode = {
            nodeId: fsTree.makeNodeId(),
            name: mountPointName(sourceMod),
            kind: 'dir',
            children: Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [],
            size: 0,
          };
          const targetTree = Array.isArray(targetMod.fileTree) ? targetMod.fileTree : [];
          const siblings = targetParentId === null
            ? targetTree
            : (fsTree.findNode(targetTree, targetParentId)?.children ?? []);
          const finalName = uniqueName(siblings, wrapper.name);
          const moving = finalName === wrapper.name ? wrapper : { ...wrapper, name: finalName };
          working.set(
            targetMod.id,
            withUpdatedStats(targetMod, fsTree.insertNode(targetTree, targetParentId, moving)),
          );
          wholeModIds.add(sourceMod.id);
          succeeded.push(source);
          continue;
        }

        const node = fsTree.findNode(
          Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [],
          source.nodeId,
        );
        if (!node) {
          fail(source, 'NOT_FOUND', SOURCE_MISSING);
          continue;
        }
        const sameMod = targetMod.id === sourceMod.id;
        const sourceTree = fsTree.deleteNode(
          Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [],
          source.nodeId,
        );
        working.set(sourceMod.id, withUpdatedStats(sourceMod, sourceTree));

        const currentTargetMod = working.get(targetMod.id);
        if (!currentTargetMod) {
          fail(source, 'NOT_FOUND', TARGET_MISSING);
          continue;
        }
        const baseTree = sameMod
          ? sourceTree
          : (Array.isArray(currentTargetMod.fileTree) ? currentTargetMod.fileTree : []);
        const siblings = targetParentId === null
          ? baseTree
          : (fsTree.findNode(baseTree, targetParentId)?.children ?? []);
        const finalName = uniqueName(siblings, node.name);
        const moving = finalName === node.name ? node : { ...node, name: finalName };
        working.set(
          targetMod.id,
          withUpdatedStats(currentTargetMod, fsTree.insertNode(baseTree, targetParentId, moving)),
        );
        succeeded.push(source);
      }

      if (succeeded.length === 0) {
        const first = failed[0];
        return {
          ok: false,
          reason: first?.reason ?? 'NOT_FOUND',
          message: first?.message ?? SOURCE_MISSING,
          succeeded,
          failed,
        };
      }

      // 单事务落库：整包源 mod 不写入 changed（随后 deleteMod），失败时全部回退为 failed。
      const changed = Array.from(working.values()).filter(
        (mod) => !wholeModIds.has(mod.id)
          && mods.some((original) => original.id === mod.id && original !== mod),
      );
      try {
        await dbService.saveMods(changed);
      } catch {
        for (const ref of succeeded) {
          fail(ref, 'SAVE_FAILED', SAVE_FAILED_MESSAGE);
        }
        succeeded.length = 0;
        return {
          ok: false,
          reason: 'SAVE_FAILED',
          message: SAVE_FAILED_MESSAGE,
          succeeded,
          failed,
        };
      }

      dispatch({ type: 'REPLACE_LOCAL_MODS', mods: changed });
      dispatch({ type: 'CLEAR_FM_SELECTION' });

      const deletedIds: string[] = [];
      for (const id of wholeModIds) {
        try {
          await dbService.deleteMod(id);
          deletedIds.push(id);
        } catch {
          pushToast('源模组删除失败，原模组仍在，可稍后重试', 'info');
        }
      }
      if (deletedIds.length > 0) {
        const remaining = stateRef.current.selectedPackIds.filter((id) => !deletedIds.includes(id));
        for (const id of deletedIds) {
          dispatch({ type: 'REMOVE_LOCAL_MOD', id });
        }
        void dbService.saveMeta('selectedPackIds', persistableSelection(remaining)).catch(() => undefined);
      }

      return { ok: true, count: succeeded.length, succeeded, failed };
    },
    [pushToast],
  );

  /** 粘贴：copy 整棵子树重生成 nodeId；cut 保留 nodeId；源已失效逐项跳过并 toast。 */
  const fmPaste = useCallback(
    async (targetDir: NodeRef): Promise<FMOpResult> => {
      const clipboard = stateRef.current.fmClipboard;
      if (!clipboard || !Array.isArray(clipboard.items) || clipboard.items.length === 0) {
        return { ok: false, reason: 'NOT_FOUND', message: '剪贴板为空，请先复制或剪切' };
      }
      const mods = stateRef.current.localMods;

      // 【v64/T04】单一真实树：copy 克隆子树重生成 nodeId，cut 保留 nodeId 原子移动。
      const fsRoot = getFsRoot(mods);
      if (fsRoot && clipboard.items.every((item) => item.nodeId === null
        || fsTree.containsNodeId(fsRoot.fileTree, item.nodeId))) {
        const parentId = targetDir.nodeId;
        const initialParent = parentId === null
          ? null
          : fsTree.findNode(fsRoot.fileTree, parentId);
        if (parentId !== null && (!initialParent || initialParent.kind !== 'dir')) {
          return { ok: false, reason: 'NOT_FOUND', message: '未找到目标文件夹' };
        }
        let workingTree: FSTreeNode[] = fsRoot.fileTree;
        let pasted = 0;
        let skipped = 0;
        for (const item of clipboard.items) {
          if (!item || item.nodeId === null) {
            skipped += 1;
            continue;
          }
          const sourceRef: NodeRef = { modId: FS_ROOT_ID, nodeId: item.nodeId };
          if (clipboard.mode === 'cut' && isInSubtree(sourceRef, targetDir, mods)) {
            skipped += 1;
            continue;
          }
          const node = fsTree.findNode(fsRoot.fileTree, item.nodeId);
          if (!node) {
            skipped += 1;
            continue;
          }
          if (clipboard.mode === 'cut') {
            workingTree = fsTree.deleteNode(workingTree, item.nodeId);
          }
          const parent = parentId === null
            ? null
            : fsTree.findNode(workingTree, parentId);
          if (parentId !== null && (!parent || parent.kind !== 'dir')) {
            skipped += 1;
            continue;
          }
          const inserted = clipboard.mode === 'cut' ? node : fsTree.cloneSubtree(node);
          const siblings = parent === null ? workingTree : parent.children;
          const finalName = uniqueName(siblings, inserted.name);
          workingTree = fsTree.insertNode(
            workingTree,
            parentId,
            finalName === inserted.name ? inserted : { ...inserted, name: finalName },
          );
          pasted += 1;
        }
        if (skipped > 0) {
          pushToast(`${skipped} 项已失效被跳过`, 'info');
        }
        if (pasted === 0) {
          return { ok: true, count: 0 };
        }
        const ok = await commitFMMods(
          [withUpdatedStats(fsRoot, workingTree)],
          clipboard.mode === 'cut',
        );
        if (!ok) {
          return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
        }
        pushToast(`已粘贴 ${pasted} 项`, 'success');
        return { ok: true, count: pasted };
      }

      const targetMod = mods.find((mod) => mod.id === targetDir?.modId);
      if (!targetMod) {
        return { ok: false, reason: 'NOT_FOUND', message: '未找到目标文件夹' };
      }
      const parentId = targetDir.nodeId;
      const targetTree = Array.isArray(targetMod.fileTree) ? targetMod.fileTree : [];
      if (parentId !== null) {
        const parent = fsTree.findNode(targetTree, parentId);
        if (!parent || parent.kind !== 'dir') {
          return { ok: false, reason: 'NOT_FOUND', message: '未找到目标文件夹' };
        }
      }
      // 【v50/T04】整包 cut 到自身 mod 会把目标一起删掉，直接拒绝（与 fmMove 同口径）。
      if (clipboard.mode === 'cut'
        && clipboard.items.some((item) => item?.nodeId === null && item.modId === targetMod.id)) {
        return { ok: false, reason: 'SELF_SUBTREE', message: '不能将文件夹移动到自身或其子目录中' };
      }

      const valid: FMPasteEntry[] = [];
      let skipped = 0;
      for (const item of clipboard.items) {
        if (!item) {
          skipped += 1;
          continue;
        }
        const sourceMod = mods.find((mod) => mod.id === item.modId);
        if (item.nodeId === null && sourceMod) {
          // 【v50/T04】整包：以 mountPointName 统一包裹，copy / cut 均克隆全部根节点，避免共享源树引用。
          const wrapper: FSTreeNode = {
            nodeId: fsTree.makeNodeId(),
            name: mountPointName(sourceMod),
            kind: 'dir',
            children: Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [],
            size: 0,
          };
          valid.push({ item, node: wrapper, mount: true });
          continue;
        }
        const sourceNode = sourceMod
          ? fsTree.findNode(Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : [], item.nodeId as string)
          : null;
        if (!sourceMod || !sourceNode) {
          skipped += 1;
          continue;
        }
        valid.push({ item, node: sourceNode, mount: false });
      }
      // 【主理人拍板 #3】源被删：跳过该项并 toast，其余照常粘贴，不中断整体。
      if (skipped > 0) {
        pushToast(`${skipped} 项已失效被跳过`, 'info');
      }
      if (valid.length === 0) {
        return { ok: true, count: 0 };
      }

      const sourceTrees = new Map<string, FSTreeNode[]>();
      if (clipboard.mode === 'cut') {
        for (const { item, mount } of valid) {
          if (mount || item.nodeId === null) {
            continue; // 整包源 mod 在两阶段提交阶段整体删除，不在此删子节点。
          }
          const sourceMod = mods.find((mod) => mod.id === item.modId);
          if (!sourceMod) {
            continue;
          }
          const tree = sourceTrees.get(item.modId) ?? (Array.isArray(sourceMod.fileTree) ? sourceMod.fileTree : []);
          sourceTrees.set(item.modId, fsTree.deleteNode(tree, item.nodeId));
        }
      }

      let workingTree = sourceTrees.get(targetMod.id) ?? targetTree;
      for (const { node, mount } of valid) {
        const inserted = mount || clipboard.mode !== 'cut' ? fsTree.cloneSubtree(node) : node;
        const siblings = parentId === null ? workingTree : (fsTree.findNode(workingTree, parentId)?.children ?? []);
        const finalName = uniqueName(siblings, node.name);
        workingTree = fsTree.insertNode(workingTree, parentId, finalName === inserted.name ? inserted : { ...inserted, name: finalName });
      }

      const cutMountSources = clipboard.mode === 'cut'
        ? Array.from(new Set(valid.filter((entry) => entry.mount).map((entry) => entry.item.modId)))
        : [];
      const byId = new Map<string, LocalMod>();
      for (const [modId, tree] of sourceTrees) {
        const mod = mods.find((candidate) => candidate.id === modId);
        if (mod && !cutMountSources.includes(modId)) {
          byId.set(modId, withUpdatedStats(mod, tree));
        }
      }
      const savedTarget = withUpdatedStats(targetMod, workingTree);
      if (cutMountSources.length > 0) {
        // 【v50/T04】整包 cut：先写目标成功再删源；混合剪切时其他源 mod 的新树同批落库。
        const savedMods = Array.from(byId.values()).filter((mod) => mod.id !== targetMod.id);
        savedMods.push(savedTarget);
        const ok = await commitWholeModTransfer(savedMods, cutMountSources, true);
        if (!ok) {
          return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
        }
        pushToast(`已粘贴 ${valid.length} 项`, 'success');
        return { ok: true, count: valid.length };
      }

      byId.set(targetMod.id, savedTarget);
      const ok = await commitFMMods(Array.from(byId.values()), clipboard.mode === 'cut');
      if (!ok) {
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }
      pushToast(`已粘贴 ${valid.length} 项`, 'success');
      return { ok: true, count: valid.length };
    },
    [commitFMMods, commitWholeModTransfer, pushToast],
  );

  /**
   * 【v55/T02】底部批量删除：数据源只认第五套（由页面 classifyDeleteTargets 产出 targets）。
   * 1) nodeRefs 按 modId 分组，逐树链式 deleteNode（同包多节点链式处理），withUpdatedStats 重算；
   * 2) 变更树单事务 saveMods；整包 mod 走 deleteMod（先写变更树、再删源模组的两阶段口径）；
   * 3) 成功后一次性 REPLACE_LOCAL_MODS + 各 REMOVE_LOCAL_MOD + CLEAR_FM_SELECTION；失败零 dispatch。
   */
  const fmDeleteSelected = useCallback(
    async (targets: DeleteClassification): Promise<FMOpResult> => {
      const nodeRefs = Array.isArray(targets?.nodeRefs) ? targets.nodeRefs : [];
      const wholeModIds = Array.isArray(targets?.wholeModIds) ? targets.wholeModIds : [];
      if (nodeRefs.length === 0 && wholeModIds.length === 0) {
        return { ok: true, count: 0 };
      }
      const mods = stateRef.current.localMods;

      // 【v64/T04】单一真实树：删除落 FsRoot；子树含索引指向时同事务删索引记录。
      const fsRoot = getFsRoot(mods);
      if (fsRoot) {
        let tree: FSTreeNode[] = fsRoot.fileTree;
        for (const ref of nodeRefs) {
          if (ref.nodeId === null) {
            continue;
          }
          tree = fsTree.deleteNode(tree, ref.nodeId);
        }
        const updatedRoot = withUpdatedStats(fsRoot, tree);
        const cascade = new Set<string>();
        for (const mod of mods) {
          if (!mod || mod.role === 'fs-root' || mod.id === FS_ROOT_ID) {
            continue;
          }
          const rootMissing = typeof mod.treeRootId === 'string'
            && !fsTree.containsNodeId(tree, mod.treeRootId);
          const manifestMissing = typeof mod.manifestNodeId === 'string'
            && !fsTree.containsNodeId(tree, mod.manifestNodeId);
          if (rootMissing || manifestMissing) {
            cascade.add(mod.id);
          }
        }
        for (const id of wholeModIds) {
          if (id !== FS_ROOT_ID && mods.some((mod) => mod.id === id && mod.role !== 'fs-root')) {
            cascade.add(id);
          }
        }
        const changed: LocalMod[] = [updatedRoot, ...syncIndexStats(updatedRoot, mods)];
        try {
          await dbService.saveModsAndDelete(changed, Array.from(cascade));
        } catch {
          pushToast('本地保存失败，刷新后可能丢失', 'info');
          return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
        }
        dispatch({ type: 'REPLACE_LOCAL_MODS', mods: changed });
        for (const id of cascade) {
          dispatch({ type: 'REMOVE_LOCAL_MOD', id });
        }
        if (cascade.size > 0) {
          const remaining = stateRef.current.selectedPackIds.filter((id) => !cascade.has(id));
          void dbService.saveMeta('selectedPackIds', persistableSelection(remaining)).catch(() => undefined);
        }
        const clearedKeys = Array.isArray(targets?.clearedKeys) ? targets.clearedKeys : null;
        if (clearedKeys !== null) {
          if (clearedKeys.length > 0) {
            dispatch({ type: 'SET_FM_SELECTION', keys: clearedKeys, selected: false });
          }
        } else {
          dispatch({ type: 'CLEAR_FM_SELECTION' });
        }
        return { ok: true, count: nodeRefs.length + wholeModIds.length };
      }

      // 按 modId 分组逐树链式删除；合成 / 不存在已被 classifyDeleteTargets 过滤。
      const grouped = new Map<string, string[]>();
      for (const ref of nodeRefs) {
        if (ref?.nodeId === null || typeof ref?.nodeId !== 'string') {
          continue;
        }
        const ids = grouped.get(ref.modId) ?? [];
        ids.push(ref.nodeId);
        grouped.set(ref.modId, ids);
      }
      const changed: LocalMod[] = [];
      for (const [modId, nodeIds] of grouped) {
        const mod = mods.find((item) => item.id === modId);
        if (!mod) {
          continue;
        }
        let tree = Array.isArray(mod.fileTree) ? mod.fileTree : [];
        for (const nodeId of nodeIds) {
          tree = fsTree.deleteNode(tree, nodeId);
        }
        changed.push(withUpdatedStats(mod, tree));
      }

      // 两阶段：先写变更树（单事务），再逐包 deleteMod。任一写失败即中止、零 dispatch。
      try {
        if (changed.length > 0) {
          await dbService.saveMods(changed);
        }
        for (const id of wholeModIds) {
          await dbService.deleteMod(id);
        }
      } catch {
        pushToast('本地保存失败，刷新后可能丢失', 'info');
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }

      if (changed.length > 0) {
        dispatch({ type: 'REPLACE_LOCAL_MODS', mods: changed });
      }
      for (const id of wholeModIds) {
        dispatch({ type: 'REMOVE_LOCAL_MOD', id });
        // 整包删除需清理第一套 selectedPackIds 持久化（REMOVE_LOCAL_MOD reducer 已清内存）。
      }
      if (wholeModIds.length > 0) {
        const remaining = stateRef.current.selectedPackIds.filter((id) => !wholeModIds.includes(id));
        void dbService.saveMeta('selectedPackIds', persistableSelection(remaining)).catch(() => undefined);
      }
      // 【v58/Q7】只清本次真正删除成功的勾选 key；skipped 项（失效 / 展开为空）保留。
      // 未传 clearedKeys 的旧调用方维持全清口径，保持数据层兼容。
      const clearedKeys = Array.isArray(targets?.clearedKeys) ? targets.clearedKeys : null;
      if (clearedKeys !== null) {
        if (clearedKeys.length > 0) {
          dispatch({ type: 'SET_FM_SELECTION', keys: clearedKeys, selected: false });
        }
      } else {
        dispatch({ type: 'CLEAR_FM_SELECTION' });
      }

      return { ok: true, count: nodeRefs.length + wholeModIds.length };
    },
    [pushToast],
  );

  /** 压缩：只解析被选中的 ref，包内文件夹名走 packTreeToZip 既有 -2 去重，流式不整包入内存。 */
  const fmCompress = useCallback(
    async (refs: NodeRef[]): Promise<void> => {
      const mods = stateRef.current.localMods;
      const pseudoMods: LocalMod[] = [];
      // 【P3】与 pseudoMods 同序逐项记录包裹方式：挂载点套源包名，子目录/文件以节点自身为根。
      const wrapFlags: boolean[] = [];
      for (const ref of Array.isArray(refs) ? refs : []) {
        const mod = mods.find((candidate) => candidate.id === ref?.modId);
        if (!mod) {
          continue;
        }
        if (ref.nodeId === null) {
          pseudoMods.push({ ...mod, fileTree: Array.isArray(mod.fileTree) ? mod.fileTree : [], rootFolder: mountPointName(mod), name: mountPointName(mod) });
          wrapFlags.push(true);
          continue;
        }
        const node = fsTree.findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], ref.nodeId);
        if (node) {
          pseudoMods.push({ ...mod, fileTree: [node], rootFolder: node.name, name: node.name });
          wrapFlags.push(false);
        }
      }
      if (pseudoMods.length === 0) {
        pushToast('请先勾选要压缩的文件或文件夹', 'error');
        return;
      }
      // 【主理人拍板 #4】挂载点根=源包名；子目录=当前目录名；多选=当前目录名.zip
      const nav = stateRef.current.fmNav;
      const navPath = Array.isArray(nav?.path) ? nav.path : [];
      // 【v61/T04】单一真实树：面包屑名称一律来自真实 nodeId 路径。
      const currentDir = pathDisplayNames(navPath, mods).pop() ?? '';
      const rawName = pseudoMods.length > 1 ? currentDir : (pseudoMods[0].rootFolder || currentDir);
      const zipName = String(rawName ?? '')
        .replace(/[<>:"/\\|?*\x00-\x1F\x7F]/g, '')
        .trim() || 'Mods';
      const totalFiles = pseudoMods.reduce((sum, mod) => sum + fsTree.computeStats(mod.fileTree).fileCount, 0);
      dispatch({
        type: 'SET_PACK_PROGRESS',
        progress: { phase: 'packing', current: 0, total: totalFiles, message: '准备压缩' },
      });
      try {
        // 【v45/P2】挂载点仍按源包名包裹（与 packSelected 产物一致）；
        // 压缩子目录/文件时以节点自身为根，不再多套一层同名目录。
        // 【P3】混合勾选时逐 mod 传标志，仍是单次 packTreeToZip / 单个 zip / 单次下载，
        // 用户看到的文件名与下载次数口径不变；第三参数仅为兼容既有签名与调用。
        const hasMountPoint = (Array.isArray(refs) ? refs : []).some((ref) => ref?.nodeId === null);
        const blob = await packTreeToZip(
          pseudoMods,
          (progress) => dispatch({ type: 'SET_PACK_PROGRESS', progress }),
          hasMountPoint,
          wrapFlags,
        );
        await downloadBlobFile(blob, `${zipName}.zip`, 'application/zip');
        dispatch({
          type: 'SET_PACK_PROGRESS',
          progress: { phase: 'done', current: 1, total: 1, message: '压缩完成' },
        });
        pushToast('压缩完成，已下载 zip 文件', 'success');
      } catch (error) {
        dispatch({ type: 'SET_PACK_PROGRESS', progress: null });
        pushToast(formatError(error), 'error');
      }
    },
    [pushToast],
  );

  const removeLocalMod = useCallback((localId: string): void => {
    // 【v64/T04】唯一真实树容器不可作为普通模组移除，避免整库文件"消失"。
    if (localId === FS_ROOT_ID) {
      pushToast('唯一文件树容器不可移除', 'info');
      return;
    }
    dispatch({ type: 'REMOVE_LOCAL_MOD', id: localId });
    void dbService.deleteMod(localId).catch(() => undefined);
    const next = stateRef.current.selectedPackIds.filter((id) => id !== localId);
    void dbService.saveMeta('selectedPackIds', persistableSelection(next)).catch(() => undefined);
  }, [pushToast]);

  const runCheckUpdates = useCallback(
    async (force = false, targetLocalIds?: string[]): Promise<void> => {
      if (state.keyStatus !== 'valid') {
        pushToast('请先校验 API Key 后再检测更新', 'error');
        return;
      }
      // 【v44】检测范围口径：普通文件夹不参与版本检测，远程比对逻辑不变。
      const allMods = stateRef.current.localMods.filter(isRealMod);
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
      if (!isRealMod(mod)) {
        pushToast('普通文件夹不参与版本检测', 'info');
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
    // 【v64/BugFix】与弹窗共用 buildPackPlan 单一口径：FsRoot 模式还原「分类→模组」完整父链，
    // 旧库模式递归统计；杜绝「弹窗可打包、点确认却静默失败」的两处过滤口径漂移。
    const selected = new Set(state.selectedPackIds);
    const allMods = state.localMods;
    const plan = buildPackPlan(allMods, selected);
    if (plan.length === 0) {
      pushToast('请先勾选要打包的模组', 'error');
      return;
    }
    const fsRoot = getFsRoot(allMods);
    // plan.tree 已含父链：wysiwyg 下 fileTree[0].name 即 zip 顶层（如「前置」），
    // zip 内路径逐字等于卡片显示路径；只含被勾选模组子树，不卷入同分类兄弟模组。
    const mods: LocalMod[] = plan.map(({ mod, tree }) => {
      if (fsRoot && typeof mod.treeRootId === 'string') {
        // 迁移/移动后失效的 treeRootId 不进入产物（buildPackPlan 已按 fileCount>0 过滤，此处为守卫）。
        const node = fsTree.findNode(fsRoot.fileTree, mod.treeRootId);
        if (!node) {
          return { ...mod, fileTree: [] };
        }
      }
      return { ...mod, fileTree: tree };
    });
    const totalFiles = plan.reduce((sum, entry) => sum + entry.fileCount, 0);
    dispatch({
      type: 'SET_PACK_PROGRESS',
      progress: { phase: 'packing', current: 0, total: totalFiles, message: '准备打包' },
    });
    try {
      // 【v61/T02 + v64/T05】所见即所得：zip 内路径 = 用户所见真实树；第 3/4/5 参 undefined
      // 冻结旧签名，第 6 参开启 wysiwyg（FsRoot 模式），不再叠加 sourcePath / rootFolder 前缀。
      const blob = await packTreeToZip(
        mods,
        (progress) => dispatch({ type: 'SET_PACK_PROGRESS', progress }),
        undefined,
        undefined,
        undefined,
        true,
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
      const all = stateRef.current.localMods;
      const mod = all.find((item) => item.id === modId);
      if (!mod) {
        pushToast('未找到该模组', 'error');
        return;
      }
      const fileTree = mutate(mod.fileTree);
      const updated: LocalMod = withUpdatedStats(mod, fileTree);
      // 【v64/T04】FsRoot 树编辑同步索引统计，同事务落库。
      const saved = (updated.role === 'fs-root' || updated.id === FS_ROOT_ID)
        ? [updated, ...syncIndexStats(updated, all)]
        : [updated];
      dispatch({ type: 'REPLACE_LOCAL_MODS', mods: saved });
      void dbService.saveMods(saved).catch(() => pushToast('本地保存失败，刷新后可能丢失', 'info'));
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
    // 【v64/T04】卡片进入浏览：索引记录按 treeRootId 落到 FsRoot 真实目录，不再落空树。
    const all = stateRef.current.localMods;
    const fsRoot = getFsRoot(all);
    const target = all.find((mod) => mod.id === modId);
    const path = fsRoot && target?.treeRootId
      ? fsTree.findNodeIdPath(fsRoot.fileTree, target.treeRootId)
      : [];
    if (path.length > 0 && fsRoot) {
      dispatch({ type: 'SET_EXPLORER', explorer: { modId: fsRoot.id, path } });
      return;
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
      const all = stateRef.current.localMods;
      let mod = all.find((item) => item.id === modId);
      if (!mod) {
        return { ok: false, reason: 'MOD_NOT_FOUND', message: '未找到该模组' };
      }
      // 【v64/T05】索引记录 fileTree 恒空：按 manifestNodeId 在唯一 FsRoot 树上定位。
      const fsRoot = getFsRoot(all);
      let treeOwner = mod;
      let node = fsTree.findNode(mod.fileTree, nodeId);
      if ((!node || node.kind !== 'file') && fsRoot) {
        const rootNode = fsTree.findNode(fsRoot.fileTree, nodeId);
        if (rootNode && rootNode.kind === 'file') {
          node = rootNode;
          treeOwner = fsRoot;
        }
      }
      if (!node || node.kind !== 'file') {
        return { ok: false, reason: 'MANIFEST_NODE_NOT_FOUND', message: '未找到 manifest.json 文件' };
      }
      const parsed = parseManifestText(text);
      if (!parsed.ok) {
        return parsed.reason === 'INVALID_JSON'
          ? { ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试' }
          : { ok: false, reason: 'NOT_JSON_OBJECT', message: 'manifest.json 必须是 JSON 对象' };
      }

      // FM 直接从真实树节点发起编辑时 modId 是 FsRoot：元数据必须写回对应索引记录。
      if (mod.role === 'fs-root' && treeOwner === fsRoot) {
        const owner = all.find((item) => item.role !== 'fs-root' && item.manifestNodeId === nodeId)
          ?? all.find((item) => item.role !== 'fs-root' && typeof item.treeRootId === 'string'
            && fsTree.findNode(fsRoot!.fileTree, item.treeRootId) !== null);
        if (owner) {
          mod = owner;
        }
      }

      const manifest = parsed.manifest;
      const blob = new Blob([text], { type: node.mime || 'application/json' });
      const fileTree = fsTree.writeTextToNode(treeOwner.fileTree, nodeId, blob);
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
        ...(treeOwner === mod
          ? { fileTree, fileCount: stats.fileCount, totalSize: stats.totalSize }
          : {}),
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
      let saved: LocalMod[];
      if (treeOwner === mod) {
        saved = [nextMod];
      } else {
        const updatedRoot = withUpdatedStats(treeOwner, fileTree);
        // 子树字节变化时同步索引记录统计，保持卡片展示与真实树一致。
        const modSubtree = typeof mod.treeRootId === 'string'
          ? fsTree.findNode(updatedRoot.fileTree, mod.treeRootId)
          : null;
        if (modSubtree) {
          const modStats = fsTree.computeStats([modSubtree]);
          nextMod.fileCount = modStats.fileCount;
          nextMod.totalSize = modStats.totalSize;
        }
        const statUpdates = syncIndexStats(updatedRoot, all).filter((item) => item.id !== mod.id);
        saved = [updatedRoot, nextMod, ...statUpdates];
      }

      try {
        // 旧库单树写入仍走 saveMod，保持既有单条落库契约与失败隔离语义零变化。
        if (treeOwner === mod) {
          await dbService.saveMod(nextMod);
        } else {
          await dbService.saveMods(saved);
        }
      } catch {
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }
      if (treeOwner === mod) {
        dispatch({ type: 'REPLACE_LOCAL_MOD', mod: nextMod });
      } else {
        dispatch({ type: 'REPLACE_LOCAL_MODS', mods: saved });
      }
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
      const all = stateRef.current.localMods;
      const mod = all.find((item) => item.id === modId);
      if (!mod) {
        return { ok: false, reason: 'MOD_NOT_FOUND', message: '未找到该模组' };
      }
      // 【v64/T05】普通 json 编辑同样按真实 nodeId 在 FsRoot 树上定位。
      const fsRoot = getFsRoot(all);
      let treeOwner = mod;
      let node = fsTree.findNode(mod.fileTree, nodeId);
      if ((!node || node.kind !== 'file') && fsRoot) {
        const rootNode = fsTree.findNode(fsRoot.fileTree, nodeId);
        if (rootNode && rootNode.kind === 'file') {
          node = rootNode;
          treeOwner = fsRoot;
        }
      }
      if (!node || node.kind !== 'file') {
        return { ok: false, reason: 'NODE_NOT_FOUND', message: '未找到该文件' };
      }
      try {
        JSON.parse(text);
      } catch {
        return { ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试' };
      }

      const fileTree = fsTree.writeTextToNode(
        treeOwner.fileTree,
        nodeId,
        new Blob([text], { type: node.mime || 'application/json' }),
      );
      const stats = fsTree.computeStats(fileTree);
      const nextMod: LocalMod = {
        ...mod,
        ...(treeOwner === mod
          ? { fileTree, fileCount: stats.fileCount, totalSize: stats.totalSize }
          : {}),
        lastCheckedAt: null,
        updateStatus: 'latest',
        updateInfo: null,
        checkError: '',
      };
      let saved: LocalMod[];
      if (treeOwner === mod) {
        saved = [nextMod];
      } else {
        const updatedRoot = withUpdatedStats(treeOwner, fileTree);
        // 子树字节变化时同步索引记录统计，保持卡片展示与真实树一致。
        const modSubtree = typeof mod.treeRootId === 'string'
          ? fsTree.findNode(updatedRoot.fileTree, mod.treeRootId)
          : null;
        if (modSubtree) {
          const modStats = fsTree.computeStats([modSubtree]);
          nextMod.fileCount = modStats.fileCount;
          nextMod.totalSize = modStats.totalSize;
        }
        const statUpdates = syncIndexStats(updatedRoot, all).filter((item) => item.id !== mod.id);
        saved = [updatedRoot, nextMod, ...statUpdates];
      }

      try {
        if (treeOwner === mod) {
          await dbService.saveMod(nextMod);
        } else {
          await dbService.saveMods(saved);
        }
      } catch {
        return { ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失' };
      }
      if (treeOwner === mod) {
        dispatch({ type: 'REPLACE_LOCAL_MOD', mod: nextMod });
      } else {
        dispatch({ type: 'REPLACE_LOCAL_MODS', mods: saved });
      }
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
      // 【v44】普通文件夹没有 manifest，不参与批量改名（不计入 failed 统计）。
      const all = stateRef.current.localMods;
      const mods = all.filter(
        (mod) => isRealMod(mod) && (ids === undefined || ids.has(mod.id)),
      );
      const fsRoot = getFsRoot(all);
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
          const subtree = fsRoot && typeof mod.treeRootId === 'string'
            ? fsTree.findNode(fsRoot.fileTree, mod.treeRootId)
            : null;
          const lookup = findManifestPath(
            subtree ? [subtree] : (Array.isArray(mod.fileTree) ? mod.fileTree : []),
          );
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
      // 【v64/T05】唯一真实树容器不是模组，不进库清单。
      const ok = exportLibraryFile(localMods.filter((mod) => mod.role !== 'fs-root'), format);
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
    // 【v61 紧急修复 / P0 数据零丢失】
    // 1) mods 与 meta 分别隔离读取：selectedPackIds 读取失败绝不能连累已成功读出的模组。
    // 2) 任一读取失败时，绝不 dispatch 空库 —— 那会把"读取失败"误呈现成"本地库还是空的"，
    //    也是对已存数据的事实清空。仅标记失败态，保留现有 state.localMods 原样。
    // 3) 失败态可由用户点「重试」再次调用本函数；成功即自动清除失败标记。
    const [modsResult, metaResult] = await Promise.all([
      // 【v64/T03】启动水合是唯一统一树迁移入口：乱树 → 1 FsRoot + N 索引。
      dbService.loadAllMods({ unified: true }).then(
        (mods) => ({ ok: true as const, mods }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      dbService.loadMeta<string[]>('selectedPackIds').then(
        (ids) => ({ ok: true as const, ids }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
    ]);

    if (!modsResult.ok) {
      // 模组读取失败：保留现有数据（不 dispatch HYDRATE_LIBRARY），仅标记失败态供重试。
      dispatch({ type: 'SET_LIBRARY_LOAD_FAILED', failed: true });
      pushToast('本地库读取失败，已保存的模组未被删除，可点重试或刷新', 'info');
      return;
    }

    // mods 读取成功即视为本次水合成功；meta 失败时勾选退化为 []，不影响模组展示。
    const selectedPackIds = metaResult.ok ? metaResult.ids : undefined;
    const healMeta = await readHealMeta();
    const baseReport = inspectLibrary(modsResult.mods);
    dispatch({
      type: 'HYDRATE_LIBRARY',
      mods: modsResult.mods,
      meta: { selectedPackIds: persistableSelection(selectedPackIds) },
    });
    // 【v67/T04】健康报告独立于 HYDRATE_LIBRARY 之后发布，坏态驱动横幅与护栏。
    publishHealth(modsResult.mods, {
      needsReimport: baseReport.needsReimport
        || (healMeta?.needsReimport === true && !baseReport.treeOk),
    });
  }, [publishHealth, pushToast]);

  /**
   * 【v67/T02】从独立安全快照回退：只 put 快照中的 id，零 delete；
   * 回退后重新水合，让横幅与列表自然恢复一致。
   */
  const rollbackLibraryHeal = useCallback(async (): Promise<void> => {
    try {
      const reader = (dbService as unknown as {
        rollbackUnifiedTreeHeal?: () => Promise<number>;
      }).rollbackUnifiedTreeHeal;
      const count = typeof reader === 'function' ? await reader() : 0;
      pushToast(
        count > 0 ? `已从安全快照回退 ${count} 条记录，正在重新读取` : '没有可用的安全快照',
        'info',
      );
      await hydrateLibrary();
    } catch {
      pushToast('回退失败，请重新上传原 zip', 'error');
    }
  }, [hydrateLibrary, pushToast]);

  // 启动恢复：只调用一次；失败已在 hydrateLibrary 内部吞掉。
  useEffect(() => {
    if (hydratedOnceRef.current) {
      return;
    }
    hydratedOnceRef.current = true;
    void hydrateLibrary();
  }, [hydrateLibrary]);

  // 【新增 R65/Q1 · v59/T05/P1】启动一次性静默校验：空依赖，不把 validate/validateSilent 放依赖数组。
  // v59：延后到宏任务，首帧先让 hydrate + 当前层列表渲染完成，不与启动读库竞争主线程。
  useEffect(() => {
    if (autoValidatedOnceRef.current) {
      return undefined;
    }
    autoValidatedOnceRef.current = true;
    const key = stateRef.current.apiKey.trim();
    if (!key || stateRef.current.keyStatus !== 'unset') {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      void validateSilent(key);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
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
      rollbackLibraryHeal,
      clearParseIssues,
      clearDedupeLog,
      fmNavigate,
      fmToggleSelect,
      setFMSelection,
      clearFMSelection,
      fmCopy,
      fmCut,
      fmClearClipboard,
      fmMove,
      fmMoveBatch,
      fmPaste,
      fmDeleteSelected,
      fmCompress,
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
      rollbackLibraryHeal,
      clearParseIssues,
      clearDedupeLog,
      fmNavigate,
      fmToggleSelect,
      setFMSelection,
      clearFMSelection,
      fmCopy,
      fmCut,
      fmClearClipboard,
      fmMove,
      fmMoveBatch,
      fmPaste,
      fmDeleteSelected,
      fmCompress,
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
