/** 【v4】工作区专属领域类型：层级文件树（Blob 字节）＋ IndexedDB 持久化契约。 */

import type { DedupeLogEntry } from './dedupeLog';

/** 【重构 S1】层级文件树节点；data 用 Blob（Q1），nodeId 稳定、name 仅当前层级。 */
export interface FSTreeNode {
  /** 稳定唯一 id（crypto.randomUUID 兜底）；增删改名定位用，绝不随改名变化 */
  nodeId: string;
  /** 文件名或文件夹名，仅当前层级，不含路径分隔符 */
  name: string;
  kind: 'dir' | 'file';
  /** 仅 dir 有；file 为 [] */
  children: FSTreeNode[];
  /** 仅 file 有：字节 Blob；打包前 await blob.arrayBuffer() */
  data?: Blob;
  /** file 字节数；dir 恒为 0（汇总由 computeStats 现场算） */
  size: number;
  /** 由扩展名推断，供 textPreview 判断，如 application/json */
  mime?: string;
}

/** 扁平文件项：zip 解压 → 建树的中间结构。 */
export interface FlatFileItem {
  /** 相对模组根、'/' 分隔、无前导 './' */
  path: string;
  blob: Blob;
  mime?: string;
}

/** SMAPI manifest.json 解析后的归一化结构（键名按 lowercase 匹配后填入）。 */
export interface Manifest {
  Name: string;
  Author: string;
  Version: string;
  Description: string;
  UpdateKeys: string[];
  UniqueID: string;
}

/** 【修改 R39/R60】manifest 解析结果：保留 manifest/reason，新增查找元数据 */
export interface ManifestParseResult {
  manifest: Manifest | null;
  reason?: string;
  /** 找到的 manifest 相对模组根路径，'/' 分隔；根层为 'manifest.json'；未找到为 '' */
  foundPath?: string;
  /** 相对模组根的深度，根层为 0；未找到为 -1 */
  depth?: number;
}

/** 【新增 R60】findManifestPath 的纯函数返回契约（不读 Blob） */
export interface ManifestLookup {
  /** 命中的文件节点；未找到为 null */
  node: FSTreeNode | null;
  /** 相对模组根路径，'/' 分隔；根层为 'manifest.json'；未找到为 '' */
  foundPath: string;
  /** 根层=0；未找到为 -1 */
  depth: number;
}

/** 【新增 R70】单个 manifest.json 的全局定位结果（zip 内完整路径）。 */
export interface ManifestLocation {
  /** zip 内完整路径，大小写原样，如 'Mods/CP/manifest.json' */
  manifestPath: string;
  /** 所在文件夹相对 zip 根路径，如 'Mods/CP'；根层为 '' */
  folderPath: string;
  /** 末级文件夹名（Q10），如 'CP'；用于 LocalMod.rootFolder 与打包目录名 */
  rootFolder: string;
  /** 该 manifest 所在文件夹的完整 zip 相对路径（供分组） */
  groupPath: string;
  /** 解析后的 manifest */
  manifest: Manifest;
}

/** 【新增 R70/Q12】父文件夹 → 子模组 id 列表。 */
export interface ManifestGroup {
  /** 父文件夹相对路径；'' 表示 zip 根 */
  parentPath: string;
  parentName: string;
  childIds: string[];
}

/** 【收敛 Q9/R69】只有两态；"检测中"仍由 checkingIds 表达，不污染此联合类型。 */
export type UpdateStatus = 'latest' | 'outdated';

/** 本地模组来源。 */
export type ModSource = 'folder-zip' | 'single-zip';

/** 线上最新主文件信息（只来自 files.json，绝不来自 download_link.json）。 */
export interface UpdateInfo {
  modId: number;
  version: string;
  /** ISO 8601 UTC */
  uploadedAt: string;
  fileId: number;
}

/** 【v64/T01】LocalMod 角色：唯一真实树持有者 vs 逐 manifest 索引记录。缺省视作 'mod'。 */
export type ModRole = 'fs-root' | 'mod';

/** 【重构+扩展】本地模组（上传解压后生成，完整持久化到 IndexedDB）。 */
export interface LocalMod {
  /** 上传时生成的本地唯一标识（UUID）；用于勾选、定位、检测回调 */
  id: string;
  /** 【v64/T01】角色；'fs-root' 全库唯一、持有唯一真实 fileTree，不参与检测/勾选/卡片 */
  role?: ModRole;
  /** manifest.Name ?? rootFolder ?? zip 文件名（Q7 兜底顺序展示用） */
  name: string;
  author: string;
  version: string;
  description: string;
  /** 原始解析对象；无 / 解析失败为 null（R39 判定依据） */
  manifest: Manifest | null;
  /** 原始 UpdateKeys，保留 'Nexus:2400@X' 原样，仅供卡片展示 */
  updateKeys: string[];
  /** 去 @子键、仅 Nexus: 前缀、数字校验后去重的 modId（供检测与跳转） */
  nexusModIds: number[];
  /** 【换类型】FSTreeNode[] 层级树，data 为 Blob */
  fileTree: FSTreeNode[];
  fileCount: number;
  /** 总字节数，卡片展示与大小提示 */
  totalSize: number;
  /** zip 内顶层文件夹名；无文件夹时为 ''（Q7 一级优先来源） */
  rootFolder: string;
  source: ModSource;
  /** manifest.UniqueID，去重提示用，可空 */
  uniqueId: string;
  /** 【v8 需求E】对应 N 网 gameId（缺省用 APP_CONFIG.gameId=1303） */
  gameId?: number;
  updateStatus: UpdateStatus;
  updateInfo: UpdateInfo | null;
  /** 兼容字段（Q9）：语义改为「温和降级注记」；正常检测为 ''，服务层与 note 同步写入 */
  checkError: string;
  /** 【新增 R69】温和降级注记；UI 优先读 note ?? checkError */
  note?: string;
  /** 【新增 R69】是否走了降级分支（files 空/失败/无 modId/版本不可比） */
  degraded?: boolean;
  /** 【新增 R70/Q12】zip 内父文件夹相对路径；空/未定义=无分组 */
  groupPath?: string;
  /** ISO 8601 UTC；null 表示未检测。缓存判定基准（Q8 10min） */
  lastCheckedAt: string | null;
  /** 加入本地库时间（ISO 8601 UTC），时间兜底检测的首次基准 */
  addedAt: string;
  /** 【新增 R60】识别到 manifest 的路径；未识别为 ''。仅展示用，不参与打包语义 */
  manifestFoundPath?: string;
  /** 【新增 R60】识别深度；未识别为 -1 */
  manifestDepth?: number;
  /**
   * 【新增 R64/Q8】本会话内的中文名展示值。
   * ⚠️ 会话态：由 LocalModCard 局部 useState 维护；禁止 dispatch REPLACE_LOCAL_MOD，
   * 禁止把它传给 dbService.saveMod / 写 localStorage / 写回 manifest。
   */
  nameTranslated?: string;
  /**
   * 【v12/R4a】改写名称前的最初名字；仅本地展示「原名」/「还原原名」，永不写入 manifest。
   * 由 writeManifest 按 O1–O3 规则自动维护，其他写入路径不得触碰。
   */
  originalName?: string;
  // 注意：勾选态只存 AppState.selectedPackIds，不在模组上重复维护（单一数据源）

  /* ===== 【v44】全量解压：普通文件夹 / 散文件虚拟文件夹增量字段 ===== */
  /** 【v44】普通文件夹（无 manifest）标记；缺省 false，兼容存量 IndexedDB 记录。 */
  isPlainFolder?: boolean;
  /** 【v44】展示名：真实模组=manifest.Name；普通文件夹=文件夹名 / zip 文件名。 */
  displayName?: string;
  /** 【v44】包内根路径，如 'Mods/Foo/'；散文件虚拟文件夹固定 '__root__/'。
   * 【v61】保留为纯元数据（搜索/去重/老代码兜底），**不得**再作为视图或写入地址来源。 */
  sourcePath?: string;
  /**
   * 【v61/T01 → v62根治】树形态契约标记。
   * true = fileTree 已是「按 zip 完整相对路径建树」的单一真实树（无冗余 ::mat:: 包覆），
   *        读取期零迁移、收敛迁移跳过；新导入一律写入 true。
   * 缺省/false = 历史数据，由一次性收敛迁移判定并收敛（不丢任何真实分类目录）。
   * 持久化格式不变（可选布尔），清掉该标记即可回退，数据无损。
   */
  sourcePathMaterialized?: boolean;

  /* ===== 【v64】单一真实树 + 逐模组索引（全部可选，老记录零迁移可读） ===== */
  /** 索引记录：模组根目录在 FsRoot.fileTree 中的 nodeId；FsRoot 自身为 undefined。 */
  treeRootId?: string | null;
  /** 索引记录：manifest.json 文件节点在 FsRoot.fileTree 中的 nodeId；找不到为 null。 */
  manifestNodeId?: string | null;
  /** 同一次导入共享的批次 UUID（仅审计/未来按包回退，不参与分组）。 */
  importKey?: string;
}

/**
 * 【v62根治/T01】收敛迁移的元数据结构，写入 meta store（键见 APP_CONFIG.db.convergenceMetaKey）。
 * 状态与快照分离：状态永远最后写，快照永远最先写；任何一步失败都保留原数据可重试。
 */
export interface TreeConvergenceMeta {
  /** 该状态对应的逻辑 schema；与 APP_CONFIG.db.schemaVersion 不一致时强制重跑 */
  schemaVersion: number;
  /** done 仅在所有记录处理完成（含单条失败保留）后写入 */
  status: 'done' | 'failed';
  /** 首次开始时间 ISO 8601 */
  startedAt: string;
  /** 完成时间 ISO 8601；status=failed 时亦写，便于审计 */
  finishedAt: string;
  /** 扫描记录条数 */
  scanned: number;
  /** 结构实际发生收敛的记录条数 */
  converged: number;
  /** 单条失败保留原样的记录条数（不阻断整库、下次启动重试） */
  failed: number;
  /** 失败记录 id 列表，供下次启动精确重试；全部成功时为 [] */
  failedIds: string[];
}

/**
 * 【v62根治/T01】收敛前的原始记录快照（写入 meta store，键见 convergenceSnapshotMetaKey）。
 * 用 IndexedDB 原生结构化克隆保存（Blob 不 JSON 序列化），回滚时按 id 原样 put 回 mods。
 */
export interface TreeConvergenceSnapshot {
  /** 快照写入时间 ISO 8601 */
  takenAt: string;
  /** 快照时的逻辑 schema */
  schemaVersion: number;
  /** 原始记录（未 normalize、未收敛、Blob 引用未改） */
  mods: LocalMod[];
}

/**
 * 【v64/T01】统一树迁移状态（meta store，键 unifiedTreeMetaKey）。
 * 状态永远最后写、快照永远最先写；failed 时下次启动仅重试 failedIds。
 */
export interface UnifiedTreeMeta {
  schemaVersion: number;
  status: 'done' | 'failed';
  startedAt: string;
  finishedAt: string;
  scanned: number;
  merged: number;
  failed: number;
  failedIds: string[];
  /** 归并产出的批次键；失败重试沿用同一键。 */
  importKey?: string;
  /** 【v67/T02】终态断言失败原因；当前仅 EMPTY_TREE_WITH_DATA。 */
  reason?: string;
}

/** 【v64/T01】统一树迁移前的原始记录快照（meta store，键 unifiedTreeSnapshotMetaKey）。 */
export interface UnifiedTreeSnapshot {
  takenAt: string;
  schemaVersion: number;
  mods: LocalMod[];
}

/* ===== 【v67】空库悖论根治：健康契约 / 自愈状态 / 独立安全快照 ===== */

/** 自愈种子来源；METADATA_ONLY 表示无任何含字节快照，只能构造诚实骨架。 */
export type TreeSourceKind =
  | 'UNIFIED_SNAPSHOT'
  | 'CONVERGENCE_SNAPSHOT'
  | 'CURRENT_RECORDS'
  | 'METADATA_ONLY';

/**
 * 【v67/T02】自愈状态（meta store，键 unifiedTreeHealMetaKey）。
 * 与 UnifiedTreeMeta 完全独立：原 unifiedTree done 标记永不改写。
 */
export interface UnifiedTreeHealMeta {
  /** 恒为 APP_CONFIG.db.schemaVersion（7），不 bump。 */
  schemaVersion: number;
  status: 'done' | 'failed';
  source: TreeSourceKind | null;
  /** 归并后真实文件节点数（P4 骨架为 0）。 */
  mergedFiles: number;
  /** 通过 sourcePath/groupPath/rootFolder 重链成功的索引条数。 */
  relinked: number;
  /** 定位失败、保持原样未改动的索引 id（不删、不造树）。 */
  unresolvedIds: string[];
  finishedAt: string;
  /** true = P4 元数据骨架，文件内容必须重新上传原 zip；绝不谎报恢复成功。 */
  needsReimport?: boolean;
  /** failed / needsReimport 的中文原因，供横幅展示。 */
  reason?: string;
}

/** 【v67/T02】自愈写前安全快照（meta store，键 unifiedTreeHealSnapshotMetaKey），只写一次不覆盖。 */
export interface UnifiedTreeHealSnapshot {
  takenAt: string;
  schemaVersion: number;
  mods: LocalMod[];
}

/** 【v67/T01】启动健康报告；展示兜底与自愈判定共用同一口径。 */
export interface LibraryHealthReport {
  /** 有真实数据（非空树索引 / fileCount / totalSize / manifest / sourcePath）。 */
  hasRealData: boolean;
  /** FsRoot 存在且 fileTree 为非空数组。 */
  treeOk: boolean;
  /** 仍持有非空 fileTree 的非 fs-root 记录（legacy 种子）。 */
  legacyTrees: LocalMod[];
  /** 有真实数据 + 树不可用 + 无 legacy 树可用 —— 本次坏库命中。 */
  needsHeal: boolean;
  /** 树健康但存在悬空 treeRootId；只报告、不自动写入健康库。 */
  needsRelink: boolean;
  /** 按 P1→P2→P3→P4 排序的可用种子来源。 */
  availableSources: TreeSourceKind[];
  dataRecordCount: number;
  fsRootExists: boolean;
  fsRootTreeSize: number;
  /** P4 骨架或自愈 meta 标记为需重新上传。 */
  needsReimport: boolean;
  /** 存在可回退的独立安全快照。 */
  canRollback: boolean;
}

/**
 * 【v44】「模组语义」唯一守卫：检测 / 去重统计 / ID 自动勾选 / 文案计数全部经此收口。
 *
 * 设计口径为 `manifest !== null && !isPlainFolder`。本仓库既有 881 条回归夹具中，
 * 大量真实模组以 `manifest: null` 占位构造；因普通文件夹一律**显式**标记
 * `isPlainFolder: true`，这里以该标记为最终排除条件，既精确排除 v44 新增的普通文件夹，
 * 又保证存量 IndexedDB 记录与全部既有测试夹具的模组语义零变化。
 */
export function isRealMod(mod: LocalMod | null | undefined): boolean {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return false;
  }
  // 【v64/T01】唯一真实树实体不是检测/勾选/卡片单元，任何"模组语义"统计都必须排除。
  if (mod.role === 'fs-root') {
    return false;
  }
  return mod.isPlainFolder !== true;
}

/** 【v44】反向守卫：是否普通文件夹 / 散文件虚拟文件夹。 */
export function isPlainFolderEntry(mod: LocalMod | null | undefined): boolean {
  return !isRealMod(mod);
}

/** 【v12/R2a】writeManifest 的五类失败原因；失败时既不 dispatch 也不落库。 */
export type WriteManifestReason =
  | 'MOD_NOT_FOUND'
  | 'MANIFEST_NODE_NOT_FOUND'
  | 'INVALID_JSON'
  | 'NOT_JSON_OBJECT'
  | 'SAVE_FAILED';

/** 【v12/R2a】统一写入口的结构化结果；由调用方决定展示位置，入口本身不 toast。 */
export type WriteManifestResult =
  | { ok: true; mod: LocalMod }
  | { ok: false; reason: WriteManifestReason; message: string };

/**
 * 【v17】通用文本文件写入口的失败原因。
 * 与 writeManifest 的 reason 刻意分开：普通 json 只要求 JSON.parse 成功，不套「必须是对象」限制。
 */
export type WriteTextFileReason =
  | 'MOD_NOT_FOUND'
  | 'NODE_NOT_FOUND'
  | 'INVALID_JSON'
  | 'SAVE_FAILED';

/** 【v17】通用文本写入结果；失败不 dispatch、不落库、不 toast，由调用方展示。 */
export type WriteTextFileResult =
  | { ok: true; mod: LocalMod }
  | { ok: false; reason: WriteTextFileReason; message: string };

/** 【v12/R4b】批量追加后缀汇总；Y = skipped + failed。 */
export interface BatchSuffixSummary {
  /** 全部本地模组总数 */
  total: number;
  /** 成功写入并落库 */
  updated: number;
  /** 幂等跳过 */
  skipped: number;
  /** 缺 manifest / JSON 非法 / 保存失败 */
  failed: number;
}

/**
 * 【v12/R2a】manifest 文本解析契约；二态形状保持不变。
 * 【v18】合法性唯一判定源下沉到 utils/manifestJsonc.parseJsoncManifest，
 * parseManifestText 仅做二态映射，reason 枚举与旧调用方零变化。
 */
export type ManifestTextParse =
  | { ok: true; manifest: Manifest }
  | { ok: false; reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT' };

/**
 * 【v18/R2-a】结构化错误详情；由扫描器坐标体系计算，绝不来自原生 error.message。
 * 无法定位时省略 line / column / excerpt，只保留必填的中文 hint。
 */
export interface ManifestIssueDetail {
  /** 1-based 行号；无法定位时省略 */
  line?: number;
  /** 1-based 列号；无法定位时省略 */
  column?: number;
  /** 出错行整行（超长 ±120 截断）；无法定位时省略 */
  excerpt?: string;
  /** 必填中文提示，统一以 'manifest.json ' 开头 */
  hint: string;
}

/**
 * 【v16/R2】单条解析失败明细；folderPath/path 为可选，向后兼容既有 `{ name, reason }` 字面量。
 * 仅 zip 内单模组 slice 失败时带路径；整包级失败不伪造路径。
 */
export interface SkippedItem {
  /** 展示名：末级文件夹名 rootFolder || zip 文件名（保持 v15 口径） */
  name: string;
  /** 失败原因：v18 起为全中文概述（可定位时含行列），不再直取原生英文消息 */
  reason: string;
  /** 模组文件夹相对 zip 根路径；整包级失败为 undefined */
  folderPath?: string;
  /** 失败文件在 zip 内的完整路径；整包级失败为 undefined */
  path?: string;
  /** 【v18 新增，可选】结构化定位详情；无 detail 时不写该键，旧数据天然兼容 */
  issueDetail?: ManifestIssueDetail;
}

/** 单次上传的解析产出；坏包隔离到 skipped，不阻断其他文件。 */
export interface ModParseOutcome {
  /**
   * 兼容口径：本包逐 manifest 的解析结果（各自持有完整相对路径树）。
   * 【v64】落库一律使用 fsRoot + indexMods，mods 仅为解析层视图，不持久化。
   */
  mods: LocalMod[];
  /** 【v64/T02】本包唯一真实树（顶层即压缩包内的分类目录）；无有效条目时为 null。 */
  fsRoot?: LocalMod | null;
  /** 【v64/T02】逐 manifest/plain-folder 的索引记录（fileTree 恒空，指向 fsRoot）。 */
  indexMods?: LocalMod[];
  skipped: SkippedItem[];
  /** UniqueID 或名称疑似重复的名字，供 UI Toast「检测到 N 个可能重复的模组」 */
  duplicateNames: string[];
  /** 【新增 R47】识别到的模组根文件夹列表（末级名） */
  recognizedFolders: string[];
  /** 【新增 R70】分组信息，供展开 UI；childIds 为 LocalMod.id */
  groups: ManifestGroup[];
}

/** 更新检测的单条结果（service 内部吞异常后返回，便于失败隔离）。 */
export interface UpdateDetectionResult {
  /** 仅 'latest' | 'outdated' */
  status: UpdateStatus;
  updateInfo: UpdateInfo | null;
  /**
   * 兼容字段（Q9）：保留以过 tsc / reducer / 旧持久化，语义改为「温和降级注记」。
   * 正常检测为 ''；降级时为温和文案。服务层始终与 note 同步写入。
   */
  checkError: string;
  /** 【新增 R69】语义字段：温和降级注记；UI 优先读 note ?? checkError */
  note?: string;
  /** 【新增 R69】是否走了降级分支（files 空/失败/无 modId/版本不可比） */
  degraded?: boolean;
}

/** 【新增 R48/Q8】模组库搜索状态（纯本地，零网络）。 */
export interface LibrarySearchState {
  query: string;
}

/** 【新增 R50】文件浏览器导航状态（提升到 useAppState）。 */
export interface ExplorerState {
  /** 正在浏览的本地模组 id；null 表示未进入 */
  modId: string | null;
  /** 从模组根开始的 nodeId 路径；[] 表示当前在模组根 */
  path: string[];
}

/** 统一进度载荷；上传/解压/manifest/检测/打包共用。 */
export type ProgressPhase = 'reading' | 'unzip' | 'manifest' | 'checking' | 'packing' | 'done';
export interface ProgressInfo {
  phase: ProgressPhase;
  current: number;
  total: number;
  message?: string;
  /** 完成阶段可选的自定义右侧文案（如「35 个模组」）；不传则仍显示 current/total · percent。 */
  resultText?: string;
}
export type ProgressCallback = (progress: ProgressInfo) => void;
export type ProgressTarget = 'upload' | 'pack';

/** 【重组】工作区状态切片 = AppState 中 v4 工作区字段的契约。 */
/** 【v23】本地库排序模式：四态轮换，单一来源为 utils/librarySort.ts。 */
export type SortMode = 'name' | 'status' | 'folder' | 'modId';

/** 【v23】文件夹树展开模式；手动覆盖优先于该模式。 */
export type FolderExpandMode = 'default' | 'all' | 'none';

/**
 * 【v23/v35】文件夹树 UI 会话态：第四套勾选命名空间，绝不触碰打包 / 下载页 / 待更新勾选。
 * 【v35】expandMode / expandedOverrides 持久化到 localStorage（key: sdmh.folderExpandUi）；
 * checkedFolderKeys 仍是纯会话态，重开 / 水合一律清空。
 */
export interface FolderTreeUiState {
  /** 节点 key：'folder:<normalized-path>' 或 'folder:@ungrouped'；永不持久化 */
  checkedFolderKeys: string[];
  /** 全局展开模式；持久化（三态白名单） */
  expandMode: FolderExpandMode;
  /** 单节点手动覆盖；优先于 expandMode；持久化（只保留 string key + boolean value） */
  expandedOverrides: Record<string, boolean>;
}

/* ===== 【v45】Filza 式应用内文件管理器：虚拟路径 / 第五套勾选 / 剪贴板 ===== */

/**
 * 【v45】节点引用；nodeId === null 表示挂载点（mod 根），modId 不写入 FSTreeNode。
 * 【v61】所有 FM 操作只接受真实 NodeRef（modId::nodeId）；历史 `__archive__` 哨兵
 * 仅作为旧会话数据的解析兼容保留，生产代码不再生成、不再写入。
 */
export interface NodeRef {
  modId: string;
  nodeId: string | null;
}

/** 【v45】虚拟路径：[]=虚拟根；首段恒为挂载点，其后各段 modId 与首段相同。 */
export type FMPath = NodeRef[];

/** 【v45】虚拟视图节点；挂载点带 mod，普通节点带 source。 */
export interface VirtualNode {
  ref: NodeRef;
  name: string;
  kind: 'dir' | 'file';
  isMountPoint: boolean;
  size: number;
  mime?: string;
  source?: FSTreeNode;
  mod?: LocalMod;
  /** 【v51】归档视图下钻目标：恒为归档段 ref；旧视图不写此字段。 */
  navRef?: NodeRef;
  /** 【v51 · v58】true 表示 sourcePath 投影出的合成目录（无 FSTreeNode）；v58 起可删可移：展开为子树真实节点操作。 */
  isSynthetic?: boolean;
  /** 【v51】从归档根起的完整路径，'/' 分隔；仅归档视图节点携带。 */
  archivePath?: string;
  /** 【v67/T04】空树但库中有真实记录时的只读占位挂载点；禁止编辑/移动/删除。 */
  recoveryPlaceholder?: boolean;
  /* ===== 【v52】排序键与项数：渲染派生，全部可选，绝不进 state / 持久化 ===== */
  /** 【v52】归档视图合成目录的直接子项数；compat 视图缺省回退 source.children.length。 */
  childCount?: number;
  /** 【v52】0=子树含 outdated 真实模组，1=否则；缺键回退名称排序。 */
  sortStatusRank?: number;
  /** 【v52】排序用完整路径：archivePath / formatModFullPath(mod) / 父路径+自身名。 */
  sortFolderPath?: string;
  /** 【v52】子树内真实模组的最小正整数 Nexus ID；缺键回退名称排序。 */
  sortModId?: number;
}

/** 【v45 / v50】单一剪贴板的一项；modId + nodeId 唯一定位。nodeId 为 null 表示整包挂载点。 */
export interface FMClipboardItem {
  modId: string;
  nodeId: string | null;
}

/** 【v45】单一剪贴板；会话态，不持久化。copy 保留至清空/替换，cut 粘贴成功后清空。 */
export interface FMClipboard {
  mode: 'copy' | 'cut';
  items: FMClipboardItem[];
}

/** 【v45】文件管理器导航会话态；returnPath 记住进入前位置，供关闭浏览回原位。 */
export interface FMNavState {
  path: FMPath;
  returnPath: FMPath | null;
  scrollY: number;
  /**
   * 【v51】视图模式：'archive'=原始文件树（默认），'mods'=v45 挂载点兼容视图。
   * 可选且仅会话态，不进 localStorage / IndexedDB；字段缺失的旧夹具自动走兼容视图。
   */
  view?: 'archive' | 'mods';
}

/** 【v45】深度命中：仅定位跳转，不带勾选框、不改 selectedPackIds。 */
export interface DeepNodeHit {
  modId: string;
  nodeId: string;
  name: string;
  /** 相对 mod 根的完整路径，'/' 分隔 */
  path: string;
}

/** 【v45】第五套勾选 key：refToKey(ref) = `${modId}::${nodeId ?? '@root'}`。 */
export type FMSelectedNodeKeys = string[];

/** 【v45】FM 事务型操作结果；失败时零落库、零 dispatch。 */
export type FMOpResult =
  | { ok: true; count: number }
  | { ok: false; reason: 'NOT_FOUND' | 'SELF_SUBTREE' | 'SAVE_FAILED'; message: string };

/**
 * 【v59/T02】批量移动的单项失败明细。
 * reason 严格复用 FMOpResult 三值，不新增枚举；ref 为原始源 ref，便于页面逐条提示。
 */
export interface MoveFailure {
  ref: NodeRef;
  reason: 'NOT_FOUND' | 'SELF_SUBTREE' | 'SAVE_FAILED';
  message: string;
}

/**
 * 【v59/T02】批量移动事务结果。
 * ok:true 表示至少一项成功（failed 可为非空）；ok:false 表示零成功（saveMods 失败时全部计入 failed）。
 * 无论成败都携带 succeeded / failed，供页面按既有文案汇总。
 */
export type FMMoveBatchResult =
  | { ok: true; count: number; succeeded: NodeRef[]; failed: MoveFailure[] }
  | {
      ok: false;
      reason: 'NOT_FOUND' | 'SELF_SUBTREE' | 'SAVE_FAILED';
      message: string;
      succeeded: NodeRef[];
      failed: MoveFailure[];
    };

export interface WorkspaceState {
  localMods: LocalMod[];
  selectedPackIds: string[];
  /** 【v21】待更新勾选（LocalMod.id UUID）；会话内存，绝不持久化。 */
  selectedUpdateIds: string[];
  /** 【v23】本地库排序模式；会话内存，检测有 outdated 时自动切 'status'。 */
  librarySort: SortMode;
  /** 【v23】文件夹树勾选/折叠会话态；会话内存，绝不持久化。 */
  folderTreeUi: FolderTreeUiState;
  librarySearch: LibrarySearchState;
  explorer: ExplorerState;
  checkingIds: string[];
  uploadProgress: ProgressInfo | null;
  packProgress: ProgressInfo | null;
  libraryHydrated: boolean;
  /** 【v61 修复】本地库读取失败标记：区分「真空库」与「读取失败」，绝不把失败误呈现成空库；可重试。 */
  libraryLoadFailed?: boolean;
  /** 【v67/T04】启动健康报告：坏态驱动恢复横幅与破坏性操作护栏；仅会话内存，绝不持久化。 */
  libraryHealth?: LibraryHealthReport | null;
  /** 【v15/R1】本地库浏览位置；会话内存，绝不持久化 */
  libraryScrollY: number;
  /** 【v15/R1-d】搜索页浏览位置；会话内存，绝不持久化 */
  librarySearchScrollY: number;
  /** 【v16/R2】最近一次上传的解析失败清单；纯会话内存，绝不持久化 */
  lastParseIssues: SkippedItem[];
  /** 【v44】最近一次导入的重复报告；纯会话内存，绝不持久化。 */
  dedupeLog: DedupeLogEntry[];
  /** 【v45】文件管理器导航；第五套会话态，绝不持久化。 */
  fmNav: FMNavState;
  /** 【v45】单一剪贴板；会话态，HYDRATE_LIBRARY 重置。 */
  fmClipboard: FMClipboard | null;
  /** 【v45】第五套独立勾选；与四套勾选零交叉，绝不持久化。 */
  fmSelectedNodeKeys: FMSelectedNodeKeys;
}
