import type { Mod, ModFile, ModImage } from './nexus';
import type { DedupeLogEntry } from './dedupeLog';
// 引入 v4 工作区类型
import type {
  ExplorerState,
  FMClipboard,
  FMNavState,
  FolderTreeUiState,
  LibraryHealthReport,
  LibrarySearchState,
  LocalMod,
  ProgressInfo,
  SkippedItem,
  SortMode,
} from './workspace';

export type PremiumTier = 'premium' | 'standard';
export type KeyStatus = 'unset' | 'checking' | 'valid' | 'invalid' | 'error';
export type DownloadAction = 'direct' | 'open' | 'copy';
export type DownloadKind = 'main' | 'chinese' | 'prerequisite';
export type ThemeMode = 'dark' | 'light';
/** 【v24】全局字体模式：系统字体 / 内置犬神志字体。 */
export type FontMode = 'system' | 'custom';
/** 【修改 R62】TabKey 收敛为两项，'history' 字面量彻底移除 */
export type TabKey = 'download' | 'workspace';
/** 【新增】WorkspacePanel 三分段 key：v3 的 'search' 更名 'library' */
export type WorkspaceSegment = 'local' | 'library' | 'pack';

/** 【保留 Q3】旧前置类型仍在，但不再作为前置展示源 */
export interface Prerequisite {
  modId: number;
  name: string;
  url: string;
  source: 'knowledge' | 'description';
  note?: string;
}

/** 【新增 R66/Q2】精确前置条目：仅展示带可信 N 网数字 ID 的前置 */
export interface PrecisePrerequisite {
  /** 可信 N 网数字 ID（modId:null 条目不生成此结构） */
  modId: number;
  /** 展示名：知识库按 modId 命中取 name，否则 `模组 ${id}` */
  name: string;
  /** apiPath.modPage(modId) */
  url: string;
  /** 可选：知识库备注（简短） */
  note?: string;
  /** 仅内部语义标注，不渲染来源 chip；v8 追加 'graphql'（纯扩展，旧值仍合法） */
  source: 'knowledge' | 'requirement-id' | 'graphql';
}

/* ===== 【新增 R59/R64】翻译契约 ===== */
/** 【收敛 Q2/R71】翻译态只有在线与原文两态；iOS 入口已移除 */
export type TranslationMode = 'online' | 'original';

export interface TranslationResult {
  /** 分段拼接后的完整译文 */
  text: string;
  /** 源语言，取自配置（本设计固定 'en'） */
  sourceLang: string;
  /** 目标语言，本设计固定 'zh-CN' */
  targetLang: string;
  /** 引擎标识：'mymemory'（预留 extensible:*） */
  engine: string;
  /** 分段数量，便于调试与配额统计 */
  segments: number;
  /** ISO 8601 UTC */
  translatedAt: string;
}

export type TranslationErrorCode =
  | 'quota' | 'rate-limited' | 'network' | 'too-long' | 'parse';

/** 【新增】分级翻译错误；UI 按 code 映射降级文案 */
export class TranslationError extends Error {
  readonly code: TranslationErrorCode;

  constructor(code: TranslationErrorCode, message: string) {
    super(message);
    this.name = 'TranslationError';
    this.code = code;
    Object.setPrototypeOf(this, TranslationError.prototype);
  }
}

/* ===== 【新增 R58】Requirements / Notes 解析契约 ===== */
export interface RequirementItem {
  /** 去 BBCode 后的纯文本，保留可读文字 */
  text: string;
  /** 该条目中抽出的 N 网 modId（去重保序） */
  modIds: number[];
  /** 可选：原始 N 网 URL 列表；UI 优先用 modId 生成主页链接 */
  urls: string[];
}

export interface NotesItem {
  text: string;
  /** Q4：Notes 里的 N 网 modId，用于可点击化 */
  modIds: number[];
}

export interface RequirementsInfo {
  requirements: RequirementItem[];
  notes: NotesItem[];
  /** 语义标注，区别于旧的知识库来源 */
  source: 'nexus-description';
}

/** 单个模组聚合后的领域对象（UI 直接消费） */
export interface ParsedMod {
  modId: number;
  meta: Mod;
  files: ModFile[];
  mainFile: ModFile | null;
  chineseFiles: ModFile[];
  /** 【保留 Q3】兼容投影：由 requirementsInfo 生成，不再来自知识库 */
  prerequisites: Prerequisite[];
  /** 【保留 Q6】短摘要，字段不删；说明区不再读它 */
  plainSummary: string;
  isChineseTranslation: boolean;
  /** 版本兼容提醒文案：由 buildParsedMod 基于主文件派生；无风险/无版本时不写此字段 */
  versionNote?: string;
  /** 【新增 R58】真实 BBCode 解析结果，前置展示的唯一源 */
  requirementsInfo: RequirementsInfo;
  /** 【新增 R59/Q6】stripBBCode 后的完整描述纯文本，供滚动浏览与翻译 */
  fullDescription: string;
  /** 【v7 需求1】About this mod 正文纯文本；可选以兼容旧构造的 ParsedMod 字面量 */
  aboutModDescription?: string;
  /** 【v7 需求6】全部预览图；旧数据缺省，UI 用 picture_url 兜底 */
  images?: ModImage[];
  /** 【v8 需求A】N 网 About 短描述（summary 优先）；可选以兼容旧构造的字面量 */
  aboutText?: string;
  /** 【v8 需求B】GraphQL Requirements 结构化前置；缺省时 UI 走原 description 逻辑 */
  structuredPrerequisites?: PrecisePrerequisite[];
}

/** 下载队列中的一项 */
export interface DownloadItem {
  modId: number;
  file: ModFile;
  kind: DownloadKind;
}

/** 由 ParsedMod + 用户选择 + 会员等级生成的执行计划 */
export interface DownloadPlan {
  tier: PremiumTier;
  action: DownloadAction;
  items: DownloadItem[];
  filePageUrls: Record<string, string>;
  note?: string;
}

export interface DownloadResult {
  item: DownloadItem;
  ok: boolean;
  uri?: string;
  error?: string;
}

/** 下载历史条目 */
export interface HistoryEntry {
  id: string;
  modId: number;
  modName: string;
  fileId: number;
  fileName: string;
  version: string;
  tier: PremiumTier;
  action: DownloadAction;
  downloadedAt: string;
  /** 下载时一并带入的汉化文件名；旧记录无此字段，导出留空（Q7） */
  chinese?: string[];
  /** 下载时识别到的前置名称；旧记录无此字段，导出留空（Q7） */
  prerequisites?: string[];
  /** 所选文件的游戏兼容版本（归一化字符串）；旧记录无此字段，导出留空（Q7） */
  gameVersion?: string;
}

export interface KeyValidationResult {
  valid: boolean;
  tier: PremiumTier;
  userName: string | null;
  message: string;
}

/** 全局状态（reducer 管理）；v1/v2 字段全部保留，工作区字段按 v4 重组 */
export interface AppState {
  apiKey: string;
  keyStatus: KeyStatus;
  tier: PremiumTier;
  userName: string | null;
  keyMessage: string;
  idsInput: string;
  mods: ParsedMod[];
  loadingIds: number[];
  loadErrors: Record<number, string>;
  selectedFiles: Record<number, number>;
  includeChinese: Record<number, boolean>;
  history: HistoryEntry[];
  theme: ThemeMode;
  /** 【v24】全局字体模式；持久化到 localStorage，启动时注入。 */
  fontMode: FontMode;
  tab: TabKey;

  // ↓↓↓ v4 工作区字段↓↓↓
  localMods: LocalMod[];
  selectedPackIds: string[];
  /** 【v21】待更新勾选（LocalMod.id UUID），与打包/下载页勾选三态隔离。 */
  selectedUpdateIds: string[];
  /** 【v23】本地库排序，检测有 outdated 时自动切 status。 */
  librarySort: SortMode;
  /** 【v23】文件夹树会话态，与三套既有勾选完全隔离。 */
  folderTreeUi: FolderTreeUiState;
  librarySearch: LibrarySearchState;
  explorer: ExplorerState;
  checkingIds: string[];
  uploadProgress: ProgressInfo | null;
  packProgress: ProgressInfo | null;
  /** 防止 hydrate 前渲染空库闪烁 */
  libraryHydrated: boolean;
  /** 【v61 修复】本地库读取失败标记：区分「真空库」与「读取失败」，绝不把失败误呈现成空库；可重试。 */
  libraryLoadFailed?: boolean;
  /** 【v67/T04】启动健康报告；坏态驱动恢复横幅与破坏性操作护栏；仅会话内存，绝不持久化。 */
  libraryHealth?: LibraryHealthReport | null;
  /** 【v15/R1】本地库浏览位置；会话内存，绝不持久化 */
  libraryScrollY: number;
  /** 【v15/R1-d】搜索页浏览位置；会话内存，绝不持久化 */
  librarySearchScrollY: number;
  /** 【v16/R2】最近一次上传的解析失败清单；纯会话内存，绝不持久化 */
  lastParseIssues: SkippedItem[];
  /** 【v44】最近一次导入的重复报告；纯会话内存，绝不持久化。 */
  dedupeLog: DedupeLogEntry[];
  /** 【v45】FM 导航会话态；第五套命名空间，绝不持久化。 */
  fmNav: FMNavState;
  /** 【v45】FM 单一剪贴板；会话内存，HYDRATE_LIBRARY 重置。 */
  fmClipboard: FMClipboard | null;
  /** 【v45】FM 第五套勾选；元素为 refToKey(ref)，与其他四套零交叉。 */
  fmSelectedNodeKeys: string[];
}
