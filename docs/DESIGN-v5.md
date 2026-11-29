# 星露谷模组下载助手 — 增量架构设计与任务分解（v5）

> 文档版本：v5.0（增量文档）　|　架构师：高见远（Gao）　|　需求来源：`docs/PRD-v5.md`（许清楚 v5.0，**唯一需求来源**，R57–R64）
> 基线：`DESIGN.md`（v1）＋`DESIGN-v2.md`（v2）＋`DESIGN-v3.md`（v3）＋`DESIGN-v4.md`（v4，R46–R56 已交付）　|　形态：纯静态 PWA，无后端
> 阅读约定：本文**只描述本次增量**，不重复 v1–v4 全文。**【修改】**＝在已有文件上改造；**【新增】**＝新文件；**【删除】**＝本次移除；**【不变】**＝本次不碰、回归时只需确认未受影响。
> 任务编号用 `U1…U5`，与 v1 的 `T01…T05`、v2 的 `E1…E5`、v3 的 `W1…W5`、v4 的 `V1…V5` 区分。
> 核心纪律：**翻译优雅降级 ＋ Requirements 基于真实 BBCode ＋ History UI 零残留删除 ＋ 下载/工作区零回归 ＋ 非 Premium 铁律 ＋ 隐私铁律（翻译只发文本）**。

---

## 0. 设计输入与已拍板决策（Q1–Q10，严格遵守，不再讨论）

| # | 主理人拍板决策 | 本设计落地位置 | 对工程师的硬约束 |
| --- | --- | --- | --- |
| Q1 | 历史**只删 UI**，数据层保留（state.history / reducer / utils/history.ts / storageKeys.history / exportService 历史导出），仅 tsc 报错或有幽灵引用时按需清理 | §1.2 删除清单、§6.3 历史删除清单、U5 | **禁止**删 `AppState.history`、`ADD_HISTORY`、`CLEAR_HISTORY`、`utils/history.ts`、`exportService` 的 `buildExportData/render*/exportMods`、`storageKeys.history` |
| Q2 | checking 文案改「识别中」 | §5.1 ApiKeyPanel、§4.1 `useAppState.validate()` 的 `keyMessage='正在识别…'` | 状态行/按钮不得再出现「校验中」「请点击校验」 |
| Q3 | 保留 `Prerequisite` 类型但不再用于前置展示，展示统一走 `RequirementsInfo` | §2.1、§3.3 `buildParsedMod` 兼容投影、§5.2 PrerequisiteList | `detectPrerequisites` 函数**保留但不再被 `buildParsedMod` 调用**；前置 chip 读 `requirementsInfo.requirements.length` |
| Q4 | Notes 里的 N 网链接可点击化 | §3.2 `extractNotes` 用 `extractModIdsFromText`，§5.2 Notes 条目渲染 ↗ | Notes 与 Requirements 使用同一链接生成规则 |
| Q5 | Notes 先只解析 `Mod.description` 的 Notes 段落，文件 description 作 P1 不实现 | §3.2 数据源约定 | **不**遍历 `ModFile.description`，避免噪声 |
| Q6 | 保留 `plainSummary`，说明区改用 `fullDescription` | §2.1 `ParsedMod`、§5.3 ModCard | `plainSummary` 字段仍在（兼容历史引用），但卡片说明区不再读它 |
| Q7 | manifest 递归最大深度 3，写入 `config.manifest.maxDepth` | §2.4、§3.4 `findManifestPath` | 业务代码禁止硬编码递归深度 |
| Q8 | 翻译名称不写回 manifest/IndexedDB，用 `LocalMod.nameTranslated` 会话态；刷新失效可接受 | §2.1 `LocalMod.nameTranslated`、§4.4、§7.2 | **禁止**为存译文 dispatch `REPLACE_LOCAL_MOD` / 调 `dbService.saveMod` / 写 localStorage |
| Q9 | 翻译主端点 MyMemory，失败降级到 iOS 翻译引导；预留 endpoints 扩展位但不接未经实测端点 | §3.1 `translationService`、§7.1 | 端点只从 `APP_CONFIG.translation.endpoints` 读；不得硬编码其他 URL |
| Q10 | Key 校验防抖 700ms，写入 `config.keyValidate.debounceMs` | §2.4、§3.5 `useDebouncedCallback`、§5.1 | 禁止在组件里写裸 `700` |

---

# Part A：系统设计

## 1. 增量概述

### 1.1 三处跨模块改动的边界与回归风险

本次不是简单打补丁，而是**三处互相牵动的跨模块改动**。边界与隔离手段如下：

| # | 跨模块改动 | 改动边界（旧 → 新） | 主要回归风险 | 隔离手段 |
| --- | --- | --- | --- | --- |
| **C1** | 翻译服务 + 三态 UI（R59/R64 共用） | 无 → `services/translationService`；`ModCard` 摘要区 → 可滚动三态；`LocalModCard` 名称 → 译文切换 | ① 配额/网络失败导致白屏或卡死；② 误把文件字节外发；③ 译文被写回 IndexedDB 污染原始 manifest | 错误分级 5 类 + 统一降级文案 + iOS 高亮；服务层**只接收 `string`**，签名层面杜绝字节；译文仅存组件局部 state，`nameTranslated` 永不 dispatch/落库 |
| **C2** | BBCode Requirements/Notes 取代知识库（R58） | `detectPrerequisites`（知识库+关键词）→ `utils/requirements` 纯函数 + `ParsedMod.requirementsInfo` | ① 旧 `prerequisites`/历史导出语义断裂；② 标题截取吞掉 Installation/Credits；③ 旧测试断言失败 | `Prerequisite` 类型与 `mod.prerequisites` 字段保留，由 `requirementsInfo` **兼容投影**填充；标题边界统一由纯函数处理；测试在 U5 统一迁移 |
| **C3** | manifest 递归查找 + 历史 Tab 零残留删除（R60/R62） | `extractManifest` 只查根 → `findManifestPath` 递归 ≤3；Tab 3 → 2 | ① `noUnusedLocals` 因悬空 import 编译失败；② 旧测试「子目录 manifest 不读」期望反转；③ 误删数据层 history | UI 只删入口 + `TabKey` 收敛；数据层 history 全保留；`src/services/exportService.ts`、`src/utils/history.ts` 一字不动；测试在 U5 统一适配 |

> **关键结论**：C1/C2 全部落在**下载 Tab 的展示层与新增服务层**，C3 的删除只动 UI 外壳。三者均不触碰 `buildDownloadPlan` / `runPlanAndRecord` / `executeDownloadPlan` / `nexusApi` / `githubService` / `dbService` / `workspaceReducer` 的任何语义。只要 §1.4「不变清单」被遵守，下载 Tab 与工作区主流程即零回归。

### 1.2 受影响文件总览

**【修改】**

| 文件 | 变更摘要 | 对应需求 |
| --- | --- | --- |
| `src/config/index.ts` | 新增 `translation` / `manifest` / `keyValidate` 三个配置节点 | R57/R59/R60/Q7/Q9/Q10 |
| `src/types/domain.ts` | 新增翻译/前置解析类型；`ParsedMod` 加 `requirementsInfo` + `fullDescription`；`TabKey` 去 `'history'` | R58/R59/R62 |
| `src/types/workspace.ts` | `ManifestParseResult` 加 `foundPath`/`depth`；`LocalMod` 加 `manifestFoundPath`/`manifestDepth`/`nameTranslated` | R60/R64 |
| `src/services/modParser.ts` | `buildParsedMod` 改用 BBCode 解析 + 兼容投影；**停止调用** `detectPrerequisites`（函数保留） | R58/Q3 |
| `src/services/zipService.ts` | 新增 `findManifestPath`；`extractManifest` 递归；`assembleLocalMod` 填 foundPath/depth | R60 |
| `src/services/updateService.ts` | `pickLatestFile` 三级回退；删除 `NO_FILES_MESSAGE`，改为分级常量；`decideUpdateStatus` 空列表原因可注入 | R61 |
| `src/hooks/useAppState.tsx` | ① keyMessage 文案「识别中」；② 上传成功按 manifest 识别情况补 Toast；不新增任何翻译/history action | R57/R60/Q1/Q2 |
| `src/components/ApiKeyPanel.tsx` | 删校验按钮 + 失焦校验，改 700ms 防抖自动校验；卸载清理计时器 | R57 |
| `src/components/PrerequisiteList.tsx` | 消费 `RequirementsInfo`，双区块（Requirements/Notes）+ N 网可点击链接 + 缺省提示 | R58/Q4 |
| `src/components/ModCard.tsx` | 说明区去 `line-clamp-2` 改 `max-h-40 overflow-y-auto`；三态翻译按钮 + 降级 UI | R59/Q6 |
| `src/components/workspace/LocalModCard.tsx` | 名称旁「翻译名称」按钮 + 会话态切换 + 失败降级复制 | R64 |
| `src/components/workspace/UploadZone.tsx` | 上传结果下方追加 manifest 识别摘要行（识别到/未识别到） | R60 |
| `src/components/TabBar.tsx` | `tabs` 3 → 2；删 history 图标分支 | R62 |
| `src/App.tsx` | 删 `HistoryPanel` import；三元链收敛为二元 | R62 |
| `src/index.css` | 追加 `.desc-scroll` / `.chip--ios` / `.translation-active` 少量类（复用现有 CSS 变量） | R59/R64 |
| `tests/fixtures.ts` | `makeParsedMod` 补 `requirementsInfo` / `fullDescription` 默认值 | 测试适配 |
| `tests/parser.test.ts` | `buildParsedMod` 前置断言改为 BBCode Requirements 场景 | 测试适配 |
| `tests/v3.test.ts` | `pickLatestFile` 增 category 回退用例；文案断言调整 | 测试适配 |
| `tests/v4-extra.test.ts` | F2「子目录 manifest 不读」期望反转为「递归识别」 | 测试适配 |

**【新增】**

| 文件 | 职责 | 对应需求 |
| --- | --- | --- |
| `src/services/translationService.ts` | MyMemory 翻译、分段/去重/内存缓存/超时/错误分级，R59 与 R64 共用 | R59/R64/Q9 |
| `src/utils/requirements.ts` | `extractRequirements` / `extractNotes` / `parseRequirementsInfo` 纯函数 | R58 |
| `src/hooks/useDebouncedCallback.ts` | 泛型防抖回调（含 `cancel`），卸载清理计时器 | R57 |
| `tests/v5.test.ts` | Requirements 解析、翻译分段/错误分级、manifest 递归、pickLatestFile 回退单测 | 回归 |

**【删除】**

| 文件/符号 | 对应需求 |
| --- | --- |
| `src/components/HistoryPanel.tsx`（整文件） | R62 |
| `TabBar` 的 `{ key:'history' }` 项与 `TabIcon` 的 history 分支 | R62 |
| `App.tsx` 的 `HistoryPanel` import 与 `<HistoryPanel />` 分支 | R62 |
| `TabKey` 的 `'history'` 字面量 | R62 |
| `updateService.NO_FILES_MESSAGE` 常量及其所有使用点 | R61 |

**【不变】——回归时只需确认未受影响**

`package.json`（**本次零新增依赖**）、`index.html`、`vite.config.ts`、`tsconfig*.json`、`tailwind.config.js`、`postcss.config.js`、`public/*`、`src/main.tsx`、`src/vite-env.d.ts`、
`src/services/{nexusApi,downloadService,dbService,githubService,exportService}.ts`、
`src/utils/{bbcode,format,download,errors,history,version,fsTree,idSelect,librarySearch}.ts`、
`src/data/*`、`src/hooks/{useLocalStorage,useToast,workspaceReducer}.ts(x)`、
`src/components/{StatusBar,ModIdInput,FileList,DownloadActions}.tsx`、`src/components/ui/*`、
`src/components/workspace/{WorkspacePanel,LocalModLibrary,ModSearch,SearchResultCard,PackPanel,ProgressBar,Breadcrumb,FileTreeExplorer,LibrarySearch,IdAutoSelect,GitHubSetupGuide,GitHubPanel}.tsx`（除表中列出的 `LocalModCard`/`UploadZone`）。

### 1.3 R63【交付】不在代码范围

R63 是主理人用既有 token 经 GitHub API 删除 `LightSB/sdv-tools` 仓库下 `stardew-mod-helper/` 子目录的**工程交付动作**，应用内不设计任何代码；本设计不为它新增文件、按钮或 action。执行时 token 仅用于该 API 调用，不进日志/元数据/其他域名请求。

### 1.4 下载 / 工作区零回归的保证清单

| 不变量 | 落地保证 |
| --- | --- |
| `buildDownloadPlan` / `runPlanAndRecord` / `executeDownloadPlan` 语义 | 三个函数体**逐字不动**；`modParser` 只改 `buildParsedMod`，`useAppState` 只改 keyMessage 与上传 Toast |
| `resolveMods` / `download` / `redownload` / `validate` 链路 | 完整保留，依赖数组不变（仅 `validate` 文案字符串变化） |
| 非 Premium 铁律 | `buildDownloadPlan` 不动 ⇒ standard 永不进入 `download_link.json`；`updateService` 唯一网络出口仍是 `fetchFiles()`（files.json），**零** `getDownloadLink` |
| Premium 降级 / 版本提醒 / 汉化识别 | `pickMainFile` / `findChineseFiles` / `checkVersionNote` 调用点不变；`plainSummary` 字段保留 |
| IndexedDB / GitHub 同步 | `dbService` / `githubService` / `workspaceReducer` / `hydrateLibrary` / 全手动同步语义一字不动 |
| 历史数据层 | `state.history` / `ADD_HISTORY` / `CLEAR_HISTORY` / `utils/history.ts` / `storageKeys.history` / `exportService` 历史导出全保留，下载仍写历史 |
| Tab 结构 | `TabKey` 收敛为 `'download' \| 'workspace'`，`TabBar` 两项均分 `flex-1`，`env(safe-area-inset-bottom)` 保留 |

### 1.5 实现方案与框架选型

| 难点 | 对策 |
| --- | --- |
| MyMemory 单次约 500 字节上限 | `translationService` 自实现 `splitSegments`：按段落/句子切块，UTF-8 字节度量，贪心装箱；分段串行（并发=1）避免限流 |
| 免费配额共享 IP 易耗尽 | 段级内存缓存（key = 目标语言 + 分段原文）；总量上限；错误分级 `quota` 单独映射文案，绝不静默失败 |
| iOS Safari 无法 JS 唤起系统翻译 | 明确技术边界：**不使用** Web Translation API；提供完整可选中文本 + 复制按钮 + 「长按选中 → 翻译」引导，不伪称一键唤起 |
| 前置来源彻底替换又不破坏历史导出 | `requirementsInfo` 为展示唯一源；`prerequisites` 由它做兼容投影（不再走知识库），历史导出字段继续可用 |
| manifest「看得见认不出」 | BFS 层级遍历 ≤ `config.manifest.maxDepth`；根优先；系统目录跳过；多候选取最浅、路径最短 |
| 笼统「未找到可用文件」 | `pickLatestFile` 三级回退 + 三类错误文案分流（files 空 / 网络限流 / 无法检测） |
| 删除零残留 + `noUnusedLocals` | UI 删除与数据层保留严格分界；U5 用全局 grep + `npm run build` 双验收 |

> **架构模式**：延续 v1–v4 的 `Context + useReducer`（全局状态）＋ `services`（副作用）＋ `utils`（纯函数）＋ 组件局部 `useState`（交互态）分层。**本次翻译态不进全局 state**：翻译是展示层能力，跨卡片复用由服务层内存缓存承担，无需 reducer/持久化。不引入状态库、路由库、UI 组件库、埋点 SDK，**零新增运行时依赖**（翻译走原生 `fetch`）。

---

## 2. 数据结构与类型

> 类图同步保存于 `docs/class-diagram-v5.mermaid`。

### 2.1 `src/types/domain.ts`【修改】

```ts
import type { Mod, ModFile } from './nexus';
import type {
  CloudModRef, ConflictPrompt, ExplorerState, GitHubSettings,
  LibrarySearchState, LocalMod, ProgressInfo,
} from './workspace';

/* ===== 既有联合类型全部不变 ===== */
export type PremiumTier = 'premium' | 'standard';
export type KeyStatus = 'unset' | 'checking' | 'valid' | 'invalid' | 'error';
export type DownloadAction = 'direct' | 'open' | 'copy';
export type DownloadKind = 'main' | 'chinese' | 'prerequisite';
export type ThemeMode = 'dark' | 'light';
export type WorkspaceSegment = 'local' | 'library' | 'pack';

/** 【修改 R62】TabKey 收敛为两项，'history' 字面量彻底移除 */
export type TabKey = 'download' | 'workspace';

/** 【保留 Q3】旧前置类型仍在，但不再作为前置展示源 */
export interface Prerequisite {
  modId: number;
  name: string;
  url: string;
  source: 'knowledge' | 'description';
  note?: string;
}

/* ===== 【新增 R59/R64】翻译契约 ===== */
export type TranslationMode = 'online' | 'original' | 'ios';

export interface TranslationResult {
  /** 分段拼接后的完整译文 */
  text: string;
  /** 源语言，本设计固定 'auto' */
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
  versionNote?: string;
  /** 【新增 R58】真实 BBCode 解析结果，前置展示的唯一源 */
  requirementsInfo: RequirementsInfo;
  /** 【新增 R59/Q6】stripBBCode 后的完整描述纯文本，供滚动浏览与翻译 */
  fullDescription: string;
}

/* AppState 其余字段全部不变（含 history），仅 tab 类型随 TabKey 收敛 */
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
  history: HistoryEntry[];          // Q1：保留
  theme: ThemeMode;
  tab: TabKey;                      // 仅类型收敛
  localMods: LocalMod[];
  selectedPackIds: string[];
  librarySearch: LibrarySearchState;
  explorer: ExplorerState;
  checkingIds: string[];
  uploadProgress: ProgressInfo | null;
  packProgress: ProgressInfo | null;
  syncProgress: ProgressInfo | null;
  cloudMods: CloudModRef[];
  github: GitHubSettings;
  syncBusy: boolean;
  conflict: ConflictPrompt | null;
  libraryHydrated: boolean;
  // 【不新增】翻译态与 nameTranslated 均不进 AppState（Q8）
}
```

> `TranslationError` 也可放在 `translationService.ts` 内定义再 re-export。本设计选择定义在 `domain.ts`，让组件可直接 `import type` 且服务层/UI 共用同一个类，避免两份定义漂移。

### 2.2 `src/types/workspace.ts`【修改】

```ts
/** 【修改 R39/R60】manifest 解析结果：保留 manifest/reason，新增查找元数据 */
export interface ManifestParseResult {
  manifest: Manifest | null;
  reason?: string;
  /** 找到的 manifest 相对模组根路径，'/' 分隔；根层为 'manifest.json'；未找到为 '' */
  foundPath?: string;
  /** 相对模组根的深度，根层为 0；未找到为 -1 */
  depth?: number;
}

/** 【修改 Q8/R60】LocalMod 仅加三个可选字段，其余字段逐字不动 */
export interface LocalMod {
  // ...v4 全部字段不变（id/name/author/version/description/manifest/updateKeys/
  // nexusModIds/fileTree/fileCount/totalSize/rootFolder/source/uniqueId/
  // updateStatus/updateInfo/checkError/lastCheckedAt/addedAt/dirty/modifiedAt/
  // syncStatus/lastSyncedAt/cloudFolderName/fileShaMap）...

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
}
```

> `nameTranslated` 声明在类型上是为了给未来跨组件消费留出契约位；本版本**实际值只存在于 `LocalModCard` 的局部 state**，不会出现在 reducer 中的任何 `LocalMod` 对象上，因此天然不会被 v4 已有的 `dbService.saveMod(mod)` 写进 IndexedDB。

### 2.3 `src/config/index.ts`【修改】

```ts
export const APP_CONFIG = {
  // ...v1–v4 既有字段全部保留（appName/applicationName/applicationVersion/
  // gameDomain/apiBaseUrl/webBaseUrl/gameVersionBaseline/exportFileNamePrefix/
  // update/upload/pack/github/librarySoftLimitBytes/libraryExportFileNamePrefix/
  // db/storageKeys）...

  /** 【新增 Q10】API Key 自动校验防抖（ms） */
  keyValidate: { debounceMs: 700 },

  /** 【新增 Q7/R60】manifest 递归查找最大深度（根层=0） */
  manifest: { maxDepth: 3 },

  /** 【新增 R59/R64/Q9】翻译配置：端点可审计、限频数值唯一来源 */
  translation: {
    sourceLang: 'en',
    targetLang: 'zh-CN',
    /** 主端点 MyMemory；扩展端点必须先实测并评审后再追加，不接未实测端点 */
    endpoints: [
      { id: 'mymemory', url: 'https://api.mymemory.translated.net/get', langPairSep: '|' },
    ],
    /** 单次请求分段上限（UTF-8 字节），MyMemory 约 500 字节上限，留安全余量 */
    maxSegmentBytes: 450,
    /** 单次 translateText 总量上限（UTF-8 字节），超限直接 too-long 降级 */
    maxTotalBytes: 20000,
    /** 单段请求超时（ms），AbortController 实现 */
    timeoutMs: 10000,
    /** 分段译文拼接分隔符 */
    joinSeparator: '\n',
  },

  storageKeys: { /* 不变；token 不入此表，翻译缓存不落 storage */ },
} as const;
```

> `apiPath` **一字不动**；`translation.endpoints` 之外不得出现任何翻译 URL 硬编码；`storageKeys` 不新增任何键。

### 2.4 类图（Mermaid）

```mermaid
classDiagram
    direction LR

    class TranslationResult {
        +string text
        +string sourceLang
        +string targetLang
        +string engine
        +number segments
        +string translatedAt
    }
    class TranslationError {
        +string code
        +string message
    }
    class RequirementItem {
        +string text
        +number[] modIds
        +string[] urls
    }
    class NotesItem {
        +string text
        +number[] modIds
    }
    class RequirementsInfo {
        +RequirementItem[] requirements
        +NotesItem[] notes
        +string source
    }
    class ManifestLookup {
        +FSTreeNode node
        +string foundPath
        +number depth
    }
    class ManifestParseResult {
        +Manifest manifest
        +string reason
        +string foundPath
        +number depth
    }
    class ParsedMod {
        +number modId
        +Mod meta
        +ModFile[] files
        +Prerequisite[] prerequisites
        +string plainSummary
        +RequirementsInfo requirementsInfo
        +string fullDescription
        +string versionNote
    }
    class LocalMod {
        +string id
        +string name
        +FSTreeNode[] fileTree
        +string manifestFoundPath
        +number manifestDepth
        +string nameTranslated
    }
    class AppState {
        +string tab
        +ParsedMod[] mods
        +HistoryEntry[] history
        +LocalMod[] localMods
    }

    class APP_CONFIG {
        +Map keyValidate
        +Map manifest
        +Map translation
        +Map storageKeys
    }
    class TranslationService {
        +translateText(text, targetLang) Promise~TranslationResult~
        +translateBatch(texts, targetLang) Promise~TranslationResult[]~
        +splitSegments(text, maxBytes) string[]
        +translationErrorMessage(err) string
        +clearTranslationCache() void
    }
    class RequirementsUtils {
        +extractRequirements(description) RequirementItem[]
        +extractNotes(description) NotesItem[]
        +parseRequirementsInfo(description) RequirementsInfo
    }
    class ZipService {
        +findManifestPath(fileTree, maxDepth) ManifestLookup
        +extractManifest(fileTree) Promise~ManifestParseResult~
        +assembleLocalMod(tree, root, base, source) Promise~LocalMod~
        +parseModsZip(file, mode, onProgress) Promise~ModParseOutcome~
    }
    class UpdateService {
        +extractNexusModIds(keys) number[]
        +compareVersions(a, b) number
        +pickLatestFile(files) ModFile
        +decideUpdateStatus(local, latest, failedIds, emptyMessage) UpdateDetectionResult
        +detectModUpdate(mod, apiKey) Promise~UpdateDetectionResult~
    }
    class ModParser {
        +buildParsedMod(id, meta, files) ParsedMod
        +detectPrerequisites(meta, text) Prerequisite$
        +buildDownloadPlan(mod, fileId, includeZh, tier, manual) DownloadPlan
    }
    class UseDebouncedCallback {
        +invoke(...args) void
        +cancel() void
    }
    class AppStore {
        +validate() Promise
        +uploadFolderZip(file) Promise
        +uploadSingleZips(files) Promise
    }
    class ApiKeyPanel {
        -string showKey
        -validatedKeyRef
        -debouncer
    }
    class ModCard {
        -TranslationMode mode
        -string translatedText
        -boolean loading
        -boolean iosHint
    }
    class PrerequisiteList {
        -boolean expanded
        +renderRequirements(info) ReactNode
        +renderNotes(info) ReactNode
    }
    class LocalModCard {
        -string nameTranslated
        -boolean translating
        -boolean iosHint
    }

    RequirementsInfo "1" *-- "0..*" RequirementItem : requirements
    RequirementsInfo "1" *-- "0..*" NotesItem : notes
    ParsedMod "1" *-- "1" RequirementsInfo : requirementsInfo
    ParsedMod "1" ..> "1" RequirementsUtils : built by
    AppState "1" *-- "0..*" ParsedMod : mods
    AppState "1" *-- "0..*" LocalMod : localMods
    LocalMod "0..1" ..> "0..1" TranslationResult : session-only name
    ManifestParseResult "1" ..> "1" ManifestLookup : from
    ZipService ..> ManifestLookup : produces
    ZipService ..> LocalMod : produces
    UpdateService ..> APP_CONFIG : reads cache/concurrency
    TranslationService ..> APP_CONFIG : reads endpoints/limits
    TranslationService ..> TranslationResult : produces
    TranslationService ..> TranslationError : throws
    ModParser ..> RequirementsUtils : calls
    ModParser ..> ParsedMod : produces
    ModCard ..> TranslationService : calls translateText
    ModCard ..> ParsedMod : reads requirementsInfo/fullDescription
    LocalModCard ..> TranslationService : calls translateText
    PrerequisiteList ..> RequirementsInfo : renders
    ApiKeyPanel ..> UseDebouncedCallback : uses
    ApiKeyPanel ..> AppStore : validate/setKey/clearKey
    AppStore ..> UpdateService : detectAllUpdates
    AppStore ..> ZipService : parseModsZip
    APP_CONFIG "1" --> "1" ApiPath : derives
```

> `detectPrerequisites` 标注 `$`（static/保留符号）：函数仍在 `modParser.ts` 导出，但**不再被 `buildParsedMod` 调用**，仅供旧测试直接调用与未来其他用途。

---

## 3. 服务层 / 工具层设计

### 3.1 `src/services/translationService.ts`【新增】—— 翻译服务（R59/R64 共用）

```ts
import { APP_CONFIG } from '../config';
import { TranslationError, type TranslationResult } from '../types/domain';

/** 目标语言固定 zh-CN；预留参数便于未来扩展，但当前只接受配置值 */
export async function translateText(
  text: string,
  targetLang = APP_CONFIG.translation.targetLang,
): Promise<TranslationResult>;

/**
 * 批量翻译：先按文本去重，串行调用 translateText，返回与入参等长、同序的结果数组。
 * 空串不请求，产出 {text:'', segments:0, ...} 占位，保证调用方无需特判。
 */
export async function translateBatch(
  texts: string[],
  targetLang = APP_CONFIG.translation.targetLang,
): Promise<TranslationResult[]>;

/** 纯函数：UTF-8 字节感知的按段/按句切分 + 贪心装箱，单句超限时按字符硬切 */
export function splitSegments(text: string, maxBytes?: number): string[];

/** 错误 code → UI 降级文案（唯一映射点，组件禁止自行拼写文案） */
export function translationErrorMessage(err: unknown): string;

/** 清空段级内存缓存（测试用；正常业务流程不调用） */
export function clearTranslationCache(): void;
```

**实现要点（工程师逐条落地）**

1. **请求构造**：`const ep = APP_CONFIG.translation.endpoints[0];`
   `const url = \`${ep.url}?q=${encodeURIComponent(segment)}&langpair=${encodeURIComponent(\`${APP_CONFIG.translation.sourceLang}${ep.langPairSep}${targetLang}\`)}\`;`
   `fetch(url, { signal })` —— **GET + query only，无 body、无 header 携带任何 Key/token**。只发 `string`，签名层面无法接收 `Blob`/`Uint8Array`。
2. **成功响应**：`{ responseData: { translatedText: string }, responseStatus: number, responseDetails: string, quotaFinished?: boolean }`。仅当 `responseStatus === 200`（或缺省视为 200）且 `typeof translatedText === 'string'` 才认成功，否则抛 `new TranslationError('parse', ...)`。
3. **错误分级（务必按此顺序判定）**：

   | 触发条件 | code | UI 文案（`translationErrorMessage`） |
   | --- | --- | --- |
   | 总量 > `maxTotalBytes`，或单段硬切后仍 > `maxSegmentBytes` | `too-long` | 说明文本过长，建议使用「iOS 翻译」复制后用系统翻译 |
   | HTTP 429 / `responseStatus === 429` / `responseDetails` 含 `QUOTA`/`ALL AVAILABLE FREE TRANSLATIONS` / `quotaFinished === true` | `quota` | 在线翻译暂不可用（配额或网络），可点「iOS 翻译」复制后用系统翻译 |
   | `AbortError`（超时）/ `TypeError: Failed to fetch` / 其他网络异常 / HTTP 5xx | `network` | 翻译服务连接失败，可稍后重试或改用 iOS 翻译 |
   | HTTP 4xx（非 429）/ JSON 解析失败 / 字段缺失 | `parse` | 翻译结果解析失败，可点「iOS 翻译」复制后用系统翻译 |
   | 仅 HTTP 429 且明确为请求频率（`responseDetails` 含 `RATE`/`TOO MANY`） | `rate-limited` | 请求过于频繁，请稍后再试，或改用「iOS 翻译」 |

   > `quota` 与 `rate-limited` 的文案不同；判定顺序为 **too-long → 网络/超时 → 429/quota → 其他 4xx/parse**，避免配额信息被通用网络文案吞掉。

4. **分段**：`splitSegments` 先把 `\r\n` 归一为 `\n`；按空行分段落，再按 `[.!?。！？]` 后空白断句（用 `replace(/([.!?。！？])(\s+)/g, '$1\n')` 避免 lookbehind 兼容问题）；逐行贪心装箱，累计 UTF-8 字节 `new TextEncoder().encode(s).length <= maxSegmentBytes`；单句超限按字符切（按码点遍历，避免切断代理对）。
5. **缓存**：模块级 `const segmentCache = new Map<string, string>();`，key = `${targetLang}\u0000${segment}`。命中缓存的段直接拼装、**不发请求**，这是省配额的关键；缓存**仅内存**，页面刷新即失（符合 Q8 精神）。
6. **并发与超时**：分段**串行** `for...of await`（并发=1，避免 MyMemory 限流）；每段独立 `AbortController` + `setTimeout(() => controller.abort(), APP_CONFIG.translation.timeoutMs)`，`finally` 清理 timer。
7. **拼接**：译文按 `APP_CONFIG.translation.joinSeparator` 拼回；`segments` 记录实际分段数（含缓存命中段）。
8. **不缓存错误**：失败不写缓存，便于下次重试；失败不抛到 React 错误边界——由组件 `catch` 后 Toast 降级。
9. **隐私**：不打印文本到 console（文本可能含用户私有描述）；错误对象只含 code 与固定文案，不含原文片段。

### 3.2 `src/utils/requirements.ts`【新增】—— BBCode 前置/说明纯函数（R58）

```ts
import type { RequirementItem, NotesItem, RequirementsInfo } from '../types/domain';
import { extractModIdsFromText, stripBBCode } from './bbcode';

/** 从 N 网 Mod.description（BBCode）抽取 Requirements 条目；空/非字符串返回 [] */
export function extractRequirements(description: string): RequirementItem[];

/** 从 N 网 Mod.description（BBCode）抽取 Notes / 注意条目（Q4：modIds 可点击化） */
export function extractNotes(description: string): NotesItem[];

/** 一次解析产出 RequirementsInfo（buildParsedMod 唯一调用入口） */
export function parseRequirementsInfo(description: string): RequirementsInfo;
```

**解析规则（工程师逐条落地）**

1. **标题识别（大小写不敏感）**：先把 `[h1..h6]X[/hN]`、`[b]X[/b]`、`[u]X[/u]`、`[i]X[/i]` 归一为独立行 `\nX\n`，再按行匹配：
   - Requirements 类：`requirements?` / `requires?` / `dependencies?` / `要求` / `前置` / `前置模组` / `需要的?模组`，可带尾部 `:` / `：`；
   - Notes 类：`notes?` / `注意` / `备注` / `说明` / `已知问题` / `known issues?`，可带尾部冒号。
   - 正则示例：`/^\s*(?:requirements?|requires?|dependencies?|要求|前置(?:模组)?|需要的?模组)\s*[:：]?\s*(.*)$/i`，捕获组为标题同行残余内容（若有则作为第一条）。
2. **截取边界**：从标题行之后到**下一个标题行**为止。标题行判定 = 命中上面任一 Requirements/Notes 标题正则，或命中通用段落词（`installation|安装|credits|致谢|changelog|更新日志|compatibility|兼容|license|授权`），或「普通文本行以 `:`/`：` 结尾且长度 ≤ 40」。这样可避免把 Installation / Credits 吞进来。
3. **条目化**：截取出的 body 按 `\n` / `[*]` / `[list]` / `[/list]` 拆分；每行先保留**原始 BBCode**用于 `extractModIdsFromText`，再用 `stripBBCode(line).replace(/^\s*[-•]\s*/, '').trim()` 得纯文本；过滤空串与纯标点行。
4. **链接提取**：对**原始行**调用 `extractModIdsFromText(line)`（兼容 `[url=...mods/1915]Content Patcher[/url]` 与裸 URL），写入 `modIds`；`urls` 由 modId 生成 `${APP_CONFIG.webBaseUrl}/${APP_CONFIG.gameDomain}/mods/${id}`（用 `apiPath.modPage`，不在 util 内硬编码域名）。
5. **去重保序**：`key = text + '|' + modIds.join(',')`，`Set` 去重，保持出现顺序。
6. **纯函数**：无副作用、不发请求、不改入参；空串/非字符串/无标题 → 两数组均为 `[]`，`source: 'nexus-description'` 恒定。
7. **数据源**：只读 `Mod.description`（Q5），**不读** `ModFile.description`；`meta.summary` 也不参与（避免把营销语当 Requirements）。

### 3.3 `src/services/modParser.ts`【修改】—— `buildParsedMod` 单点改造

```ts
/** 【保留不变】函数体逐字保留，仅不再被 buildParsedMod 调用 */
export function detectPrerequisites(meta: Mod, plainText = ''): Prerequisite[];

/** 【改造】仅 buildParsedMod 内部变化，其它函数与 buildDownloadPlan 一字不动 */
export function buildParsedMod(modId: number, meta: Mod, files: ModFile[]): ParsedMod {
  // ...既有 safeFiles / summary / chineseFiles / versionFile 逻辑全部不变...
  const fullDescription = stripBBCode(meta.description ?? '');          // 【新增】完整纯文本
  const plainSummary = summary.length > 0 ? summary : fullDescription.slice(0, 240); // 【保留Q6】语义不变
  const requirementsInfo = parseRequirementsInfo(meta.description ?? ''); // 【新增 R58】

  // 【Q3 兼容投影】不再调用 detectPrerequisites；由真实解析结果生成旧字段，
  // 供 runPlanAndRecord 写历史 / exportService 历史导出继续使用（不含知识库命中）。
  const prerequisites: Prerequisite[] = requirementsInfo.requirements.map((item) => ({
    modId: item.modIds[0] ?? 0,
    name: item.text,
    url: item.modIds.length > 0 ? apiPath.modPage(item.modIds[0]) : '',
    source: 'description',
  }));

  return {
    modId, meta, files: safeFiles, mainFile: pickMainFile(safeFiles), chineseFiles,
    prerequisites,                       // 兼容投影，非知识库
    plainSummary,                        // 保留
    isChineseTranslation: containsAnyKeyword(translationText, CHINESE_KEYWORDS),
    versionNote: checkVersionNote(versionFile?.game_version) ?? undefined,
    requirementsInfo,                    // 【新增】展示唯一源
    fullDescription,                     // 【新增】滚动 + 翻译源
  };
}
```

> 新增 import：`parseRequirementsInfo`（`../utils/requirements`）。`PREREQUISITE_DB` / `KnownMod` / `detectPrerequisites` 仍被文件内保留函数使用，**不得删除**，否则 `noUnusedLocals` 相关清理会波及旧测试。

### 3.4 `src/services/zipService.ts`【修改】—— manifest 根优先 + 限深递归（R60）

```ts
/** 【新增 R60/Q7】纯函数：BFS 层级查找，根优先，跳过系统目录，多候选取最浅+路径最短 */
export function findManifestPath(
  fileTree: FSTreeNode[],
  maxDepth = APP_CONFIG.manifest.maxDepth,
): ManifestLookup;

/** 【签名不变，语义改造】内部改用 findManifestPath；返回 foundPath/depth */
export async function extractManifest(fileTree: FSTreeNode[]): Promise<ManifestParseResult>;
```

`ManifestLookup` 定义（放 `src/types/workspace.ts`，与 §2.2 的 `ManifestParseResult` 相邻）：

```ts
export interface ManifestLookup {
  /** 命中的文件节点；未找到为 null。纯函数不读 Blob */
  node: FSTreeNode | null;
  /** 相对模组根路径，'/' 分隔；根层为 'manifest.json'；未找到为 '' */
  foundPath: string;
  /** 根层=0；未找到为 -1 */
  depth: number;
}
```

**实现要点**

1. `findManifestPath`：按层 BFS，`level` 从 `fileTree`（深度 0）开始；每层收集所有 `kind==='file' && MANIFEST_NAME.test(name) && data !== undefined` 的节点；**本层有候选即停**（保证最浅），层内按 `foundPath.length` 升序、再按 `localeCompare` 取首个；`depth > maxDepth` 停止；遍历子目录时用已有 `isSystemEntry` 的等价判定（复用 `SYSTEM_SEGMENTS` + `._*` 前缀）**跳过系统目录**。
2. `extractManifest`：`const lookup = findManifestPath(fileTree); if (!lookup.node) return { manifest: null, reason: '未找到有效的 manifest.json', foundPath: '', depth: -1 };` 命中则 `await readBlobText(node.data!)` → `JSON.parse` → `parseManifestObject`（现有 lowercase 归一逻辑不变）→ 返回 `{ manifest, foundPath: lookup.foundPath, depth: lookup.depth }`。JSON 非法时 reason 同上并带 foundPath/depth（便于提示"找到了但解析失败"）。
3. `assembleLocalMod`：`const parsed = await extractManifest(fileTree);` 后填：
   ```ts
   manifestFoundPath: parsed.foundPath ?? '',
   manifestDepth: typeof parsed.depth === 'number' ? parsed.depth : -1,
   ```
   其余 `Name/Author/Version/UpdateKeys/UniqueID` 填充逻辑与 `rootFolder → manifest.Name → baseName` 兜底顺序**逐字不变**。
4. **只读不改文件**；`buildTreeFromEntries` / `packTreeToZip` / `parseModsZip` 的拆分与打包语义不动。

### 3.5 `src/services/updateService.ts`【修改】—— 回退链 + 文案分级（R61）

```ts
/** 【新增】分级文案常量，替代已删除的 NO_FILES_MESSAGE */
export const UPDATE_MESSAGES = {
  /** files.json 返回空数组或确实无文件 */
  noFiles: 'N 网该模组暂无可下载文件',
  /** 无 manifest / 无 Nexus UpdateKeys（沿用 R52 极简风格） */
  noManifest: '缺少 manifest 或更新键，无法检测',
} as const;

/** 【改造】三级回退：primary → category(Main/Update)+时间 → 首项；空数组才 null */
export function pickLatestFile(files: ModFile[]): ModFile | null;

/** 【兼容扩展】第 4 参可注入空列表原因，缺省为 noFiles；前三参签名不变 */
export function decideUpdateStatus(
  local: Pick<LocalMod, 'version' | 'lastCheckedAt' | 'addedAt'>,
  latest: UpdateInfo[],
  failedIds?: number[],
  emptyMessage?: string,
): UpdateDetectionResult;
```

**`pickLatestFile` 回退链（严格顺序）**

1. `files.filter(f => f?.is_primary === true)` 非空 → 取其中 `uploaded_at` 最新（`Date.parse` 非法记 0）；
2. 否则 `files.filter(f => /^(main|update)$/i.test(String(f?.category_name ?? '').trim()))` 非空 → 取其中 `uploaded_at` 最新；
3. 否则取 `files.filter(Boolean)[0]`；
4. 输入空数组（或全为假值）→ `null`。

**错误分流（`detectModUpdate` 内部）**

- 把 `failures` 从 `{modId,error}` 扩成 `{modId, kind:'no-files'|'error', error}`；
- `pickLatestFile` 返回 `null` → `kind:'no-files'`（**不再** `new Error(NO_FILES_MESSAGE)`）；
- `fetchFiles` 抛错 → `kind:'error'`，用 `formatError(err)` 得到网络/401/429 中文文案；
- `successes.length === 0` 时：有 `error` 类失败 → 取首个 `formatError`；否则 → `UPDATE_MESSAGES.noFiles`；
- 有 successes → `decideUpdateStatus(localMod, successes, failedIds)`，其中 `failedIds` 仍只参与"全部失败"兜底；
- `decideUpdateStatus` 的 `latest.length === 0` 分支用 `emptyMessage ?? UPDATE_MESSAGES.noFiles`；
- `NO_MANIFEST_MESSAGE` 长文案替换为 `UPDATE_MESSAGES.noManifest`；
- **`latest` → '已是最新版'、`outdated` → '有新版本 vX' 两态文案逐字不动**；`compareVersions` / `extractNexusModIds` 不动。

### 3.6 `src/hooks/useDebouncedCallback.ts`【新增】—— 防抖回调（R57）

```ts
export interface DebouncedCallback<A extends unknown[]> {
  /** 每次调用清除旧计时器并重排；到点执行最新 callback */
  invoke: (...args: A) => void;
  /** 立即取消未到点的计时（清空 Key / 卸载时用） */
  cancel: () => void;
}

export function useDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  delayMs: number,
): DebouncedCallback<A>;
```

**实现要点**：`useRef` 存 timer 与最新 callback（`useEffect`/每次渲染同步 `callbackRef.current = callback`，避免闭包过期）；`invoke` 内 `clearTimeout` 旧 timer 再 `setTimeout`；`cancel` 清 timer；`useEffect(() => () => cancel(), [])` 卸载清理。**为什么新建 hook 而非组件内手写**：① 与 v3 `useDebounce` 的分层习惯一致、可独立单测；② 需要 `cancel()` 供「清除密钥」即时取消未到点请求，独立 hook 的 API 比组件内散落 ref 更清晰；③ `ApiKeyPanel` 还需同时管理 `validatedKeyRef`，把计时职责剥离后组件逻辑更短。

### 3.7 `src/config` 与既有工具的不变边界

- `src/utils/bbcode.ts` **不改**：`stripBBCode` 与 `extractModIdsFromText` 直接被 `requirements.ts` 复用（`extractModIdsFromText` 已能识别 `[url=...]` 内的链接与裸 URL）。
- `src/utils/errors.ts` **不改**：翻译错误映射放 `translationService.translationErrorMessage`，避免把两类错误语义混在一个文件。
- `src/services/nexusApi.ts` **不改**：翻译请求不走 `request<T>()`（它注入 N 网 `apikey`，与翻译端点无关）；翻译只用原生 `fetch`，不携带任何 Key。

---

## 4. 程序调用流程

> 5 张时序图同步保存于 `docs/sequence-diagram-v5.mermaid`（单文件分段）。

### ① 粘贴 Key → 700ms 防抖自动校验（R57）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant KP as ApiKeyPanel
    participant DB as useDebouncedCallback
    participant ST as AppStore(useAppState)
    participant API as NexusApiClient
    participant NX as Nexus API
    participant LS as localStorage

    U->>KP: 粘贴/输入 Key
    KP->>ST: setKey(value) → localStorage
    alt trimmed 为空
        KP->>DB: cancel()；validatedKeyRef=''
        Note right of KP: 不发请求
    else trimmed 非空
        KP->>DB: invoke(trimmed)
        Note right of DB: clearTimeout 上一个计时器，重排 700ms
        DB->>KP: 到点回调
        alt trimmed === validatedKeyRef.current
            KP-->>KP: 跳过，不重复请求
        else 新 key
            KP->>KP: validatedKeyRef.current = trimmed
            KP->>ST: validate()
            ST->>ST: SET_KEY_STATUS(checking, '正在识别…')
            ST->>API: validateKey(key)
            API->>NX: GET /users/validate.json (apikey 头)
            NX-->>API: ValidateResponse
            API-->>ST: KeyValidationResult
            ST->>ST: SET_KEY_STATUS(valid/invalid, ...)
            ST-->>KP: 状态行「有效/Premium/Key 无效」；checking 态显示「识别中」
        end
    end
    U->>KP: 点「清除密钥」
    KP->>DB: cancel()；validatedKeyRef=''
    KP->>ST: clearKey() → removeStoredKey
    Note over KP,DB: 组件卸载时 useEffect cleanup 再 cancel() 一次，零计时器泄漏
```

### ② 加载模组 → 解析 Requirements/Notes → 说明翻译三态（R58/R59）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant DI as ModIdInput
    participant ST as AppStore
    participant API as NexusApiClient
    participant MP as modParser
    participant RU as utils/requirements
    participant NX as Nexus API
    participant MC as ModCard
    participant TS as translationService
    participant TL as MyMemory
    participant TT as Toast

    U->>DI: 粘贴 ID → resolveMods()
    ST->>API: fetchModInfo + fetchFiles (apikey 头)
    API->>NX: GET mods/{id}.json + files.json
    NX-->>API: Mod + ModFile[]
    API-->>ST: Mod + ModFile[]
    ST->>MP: buildParsedMod(id, meta, files)
    MP->>MP: fullDescription = stripBBCode(meta.description) 全文
    MP->>RU: parseRequirementsInfo(meta.description)
    RU->>RU: extractRequirements（标题识别→下一标题截断→条目化→modId）
    RU->>RU: extractNotes（Q4：Notes 链接同样可点击）
    RU-->>MP: RequirementsInfo{source:'nexus-description'}
    MP->>MP: prerequisites = 兼容投影(requirementsInfo)（不调 detectPrerequisites）
    MP-->>ST: ParsedMod{requirementsInfo, fullDescription, plainSummary}
    ST-->>MC: 渲染卡片（说明区读 fullDescription，可滚动；前置读 requirementsInfo）

    U->>MC: 点「在线翻译」
    MC->>MC: mode='online', loading=true
    MC->>TS: translateText(fullDescription, 'zh-CN')
    TS->>TS: splitSegments → 段级缓存命中过滤 → 串行 + 超时
    loop 每个未命中分段
        TS->>TL: GET /get?q=<段>&langpair=en|zh-CN（仅文本）
        alt 成功
            TL-->>TS: responseData.translatedText
            TS->>TS: 写段级内存缓存
        else 配额/限流/网络/解析失败
            TL-->>TS: 错误响应或超时
            TS-->>MC: throw TranslationError(code)
        end
    end
    alt 全部成功
        TS-->>MC: TranslationResult{text,segments,...}
        MC->>MC: translatedText=text, mode='online', loading=false → 显示译文
    else 任一分段失败
        TS-->>MC: TranslationError
        MC->>TT: translationErrorMessage(err)（Toast）
        MC->>MC: iosHint=true 高亮「iOS 翻译」；mode 保持 'original'，原文不清空
    end

    U->>MC: 点「iOS 翻译」
    MC->>MC: mode='ios'
    MC->>MC: copyText(fullDescription)（原生剪贴板）
    MC-->>U: 选中区 +「长按选中下方文字 → 翻译（iOS 系统翻译）」引导
    U->>MC: 点「原文」
    MC->>MC: mode='original' → 显示 fullDescription
```

### ③ 上传 zip → 递归 manifest → 更新检测（R60/R61）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant UZ as UploadZone
    participant ST as AppStore
    participant ZS as zipService
    participant FT as fsTree
    participant DB as dbService
    participant LMC as LocalModCard
    participant US as updateService
    participant API as NexusApiClient
    participant NX as Nexus API(files.json only)

    U->>UZ: 上传 folder-zip / 单包 zip
    UZ->>ST: uploadFolderZip(file) / uploadSingleZips(files)
    ST->>ZS: parseModsZip(file, mode, onProgress)
    ZS->>ZS: JSZip.loadAsync → 按顶层目录拆根（跳系统目录）
    ZS->>FT: buildTreeFromEntries → FSTreeNode[]（含子目录层级）
    ZS->>ZS: findManifestPath(tree, APP_CONFIG.manifest.maxDepth)
    Note right of ZS: BFS 根优先，深≤3，多候选取最浅+路径最短
    alt 找到 manifest
        ZS->>ZS: 解码 JSON → parseManifestObject → foundPath/depth
    else 未找到
        ZS->>ZS: manifest=null, reason=未找到有效的 manifest.json, depth=-1
    end
    ZS-->>ST: ModParseOutcome{mods(manifestFoundPath/manifestDepth), skipped,...}
    ST->>DB: saveMod × N（Blob 结构化克隆，语义不变）
    ST-->>UZ: Toast「已识别 manifest：{Name} v{Version}（于 {foundPath}）」/「未找到 manifest（已查找根目录及子目录），名称以文件夹名代替，无法自动检测更新」
    UZ-->>U: 解析摘要行同步显示识别到/未识别到
    LMC-->>U: 卡片显示 manifestFoundPath（子目录找到时附路径）

    U->>LMC: 点「更新检测」
    LMC->>ST: checkOneUpdate(id) / checkUpdates()
    ST->>US: detectModUpdate(mod, apiKey)
    alt manifest=null 或 Nexus 键为空
        US-->>ST: unknown + UPDATE_MESSAGES.noManifest（不发请求）
    else 有 Nexus id
        loop 每个 modId（串行）
            US->>API: fetchFiles(modId, apiKey)
            API->>NX: GET .../files.json（绝无 download_link.json）
            NX-->>API: ModFile[]
            API-->>US: ModFile[]
            US->>US: pickLatestFile: primary → Main/Update+时间 → 首项
        end
        alt files 全空
            US-->>ST: unknown + UPDATE_MESSAGES.noFiles
        else 网络/401/429
            US-->>ST: unknown + formatError(err)
        else 有文件
            US->>US: decideUpdateStatus（版本优先/时间兜底/本地高不提示）
            US-->>ST: latest「已是最新版」/ outdated「有新版本 vX」
        end
    end
    ST->>DB: saveMod（写回检测结果，语义不变）
    ST-->>LMC: 徽标刷新
```

### ④ 翻译本地模组名称（R64）

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant LMC as LocalModCard
    participant TS as translationService
    participant TT as Toast
    participant DB as dbService

    U->>LMC: 点「翻译名称」
    alt mod.name 为空 / 已含中文（/[\u4e00-\u9fa5]/ 命中）
        LMC-->>U: 跳过请求，保持原文
    else 需要翻译
        LMC->>LMC: translating=true
        LMC->>TS: translateText(mod.name, 'zh-CN')
        alt 成功
            TS-->>LMC: TranslationResult{text}
            LMC->>LMC: nameTranslated=text（局部 useState），显示「📁 中文名」
            LMC-->>U: 再点按钮切回原文（两态切换）
        else TranslationError
            TS-->>LMC: code
            LMC->>TT: translationErrorMessage(err)
            LMC->>LMC: iosHint=true；显示「复制名称」+ 长按选中 → iOS 系统翻译引导
            LMC->>LMC: copyText(mod.name)
        end
    end
    Note over LMC,DB: 全程不 dispatch、不 REPLACE_LOCAL_MOD、不 saveMod、不写 manifest / localStorage；刷新后译文自然失效
```

### ⑤ 删除历史 Tab（R62，零残留）

```mermaid
sequenceDiagram
    autonumber
    participant E as 工程师
    participant TB as TabBar.tsx
    participant AP as App.tsx
    participant DM as types/domain.ts
    participant HS as HistoryPanel.tsx
    participant DL as 数据层(保留)
    participant CI as npm run build / grep

    E->>TB: 删 {key:'history'} 项 + TabIcon history 分支（3→2，flex-1 均分）
    E->>AP: 删 HistoryPanel import + <HistoryPanel/> 分支，三元收敛为二元
    E->>DM: TabKey 改为 'download' | 'workspace'
    E->>HS: 删除文件
    E->>DL: 【不动】state.history / ADD_HISTORY / CLEAR_HISTORY / utils/history.ts / storageKeys.history / exportService 历史导出
    E->>CI: grep 'HistoryPanel|setTab(''history'')|key: ''history''|TabKey.*history' → 0
    E->>CI: npm run build（tsc -b，noUnusedLocals/noUnusedParameters 通过）
    E->>CI: 首屏仅「下载 / 工作区」两 Tab，切换与下载/工作区全流程回归
    Note over DL: 下载仍写历史（只是无 UI 入口）；未来需要时可恢复 HistoryPanel 而不丢数据
```

---

## 5. UI 组件设计

### 5.1 `ApiKeyPanel.tsx`【修改】—— 粘贴即自动识别（R57/Q2/Q10）

| 项 | 契约 |
| --- | --- |
| 读取 state | `apiKey`、`keyStatus`、`keyMessage`、`userName`、`tier` |
| 调用 action | `setKey`、`validate`、`clearKey` |
| 局部 state | `showKey: boolean`；`validatedKeyRef: useRef<string>('')`；`useDebouncedCallback` 返回的 `{invoke,cancel}` |
| 删除 | "校验"按钮（`data-validate="true"`）、`handleValidate`、`onBlur` / `handleBlur`、`FocusEvent` import |
| `onChange` | `actions.setKey(value)`；`trimmed===''` → `cancel()` + `validatedKeyRef.current=''`；否则 `debouncer.invoke(trimmed)` |
| 防抖回调 | `if (trimmed === validatedKeyRef.current) return; validatedKeyRef.current = trimmed; void actions.validate();`，延迟 `APP_CONFIG.keyValidate.debounceMs` |
| 清除 | `debouncer.cancel()` → `validatedKeyRef.current=''` → `actions.clearKey()` |
| 卸载 | `useEffect(() => () => debouncer.cancel(), [debouncer])` |
| 文案 | `checking` 态状态行显示 `state.keyMessage`（由 store 设为「正在识别…」）；按钮已删，无「校验中」字样 |
| 保留 | 显示/隐藏切换、`role="status"` 状态行、"仅存本机"徽标、一键清除、`formatError` 归一化错误 |
| 无障碍 | 输入框 `aria-label` 不变；状态行 `role="status"`；清除按钮 `aria-label` 不变 |

### 5.2 `PrerequisiteList.tsx`【修改】—— Requirements / Notes 双区块（R58/Q3/Q4）

Props 由 `{ items: Prerequisite[] }` 改为 `{ info: RequirementsInfo }`（`ModCard` 传 `mod.requirementsInfo`）。文件保留原名，避免 `App.tsx`/其它潜在引用路径变动。

```tsx
// 局部 state：expanded（沿用原展开/收起交互），useId 保留
// Requirements 区块
if (info.requirements.length === 0) {
  // 一行灰底轻提示：该模组页面未标注 Requirements
} else {
  // 标题：chip chip--prereq「Requirements · N 项」
  // 每条：纯文本 + 每个 modId 一个 <a href={apiPath.modPage(id)} target="_blank" rel="noopener">N 网 #{id} ↗</a>
}
// Notes 区块（info.notes.length > 0 才渲染）
// 标题：chip chip--chinese（麦芽色）「Notes」
// 每条：小字纯文本 + Q4 的 modId ↗ 链接
```

- **不再**渲染 `source` chip（知识库/描述来源语义已取消）；旧 `Prerequisite` 类型不参与本组件。
- 展开按钮 `.tap-target` ≥44px、`aria-expanded` / `aria-controls` 保留；条目链接用 `focus-visible:ring-2`。
- 文本来自 `stripBBCode` 的纯文本，React 默认转义，杜绝 XSS；不写 `dangerouslySetInnerHTML`。

### 5.3 `ModCard.tsx`【修改】—— 说明区可滚动 + 翻译三态（R59/Q6）

| 项 | 契约 |
| --- | --- |
| 读取 state | `state.selectedFiles` / `state.includeChinese` / `state.keyStatus`（下载逻辑不变）；**不读全局翻译态** |
| 调用 action/service | `actions.selectFile` / `actions.toggleChinese` / `actions.download`（不变）；`translationService.translateText`；`useToast().pushToast`；`utils/download.copyText` |
| 局部 state | `mode: TranslationMode = 'original'`；`translatedText: string`；`loading: boolean`；`iosHint: boolean`；既有 `showFiles` / `imageFailed` 保留 |
| 说明区 | 去掉 `line-clamp-2`；`className` 加 `.desc-scroll`（`max-height:10rem; overflow-y:auto; user-select:text`），内容 = `mode==='online' && translatedText ? translatedText : mod.fullDescription`；`plainSummary` 不再用于此区 |
| 按钮组 | 标题行右侧三个 `.chip` 小按钮：「在线翻译」「原文」「iOS 翻译」；当前 `mode` 高亮；「在线翻译」为主色入口（默认入口，**挂载时不自动外发文本**）；`iosHint` 时「iOS 翻译」加 `.chip--ios`/ring 高亮 |
| 在线翻译 | `loading=true` → `translateText(mod.fullDescription, 'zh-CN')` → 成功 `translatedText=text; mode='online'`；失败 `pushToast(translationErrorMessage(err),'error')` + `iosHint=true`，`mode` 保持 `original`、不清空原文 |
| 原文 | `mode='original'`，随时可切回，不做任何请求 |
| iOS 翻译 | `mode='ios'`；`void copyText(mod.fullDescription)`；显示完整可选中纯文本 + 引导「在 iPhone 上长按选中下方文字 → 翻译（iOS 系统翻译）」；Toast 提示已复制 |
| 标签行 | 前置 chip 改读 `mod.requirementsInfo.requirements.length`（Q3）；其余 chip 不变 |
| 降级 UI | 任何失败后：原文仍在、按钮可再次点击、`iosHint` 高亮；**不白屏、不 disabled 整卡、不抛到错误边界** |

> **默认入口的技术说明**：`online` 是默认按钮与首选动作，但**不在组件挂载时自动翻译**——否则每张卡片都会立即外发描述文本，既消耗共享配额也违背用户预期。用户一点即译，等价于"在线默认"。见 §8 U5（待明确事项）。

### 5.4 `src/components/workspace/LocalModCard.tsx`【修改】—— 翻译名称（R64/Q8）

| 项 | 契约 |
| --- | --- |
| 读取 state | 既有 `state.selectedPackIds` / `state.checkingIds` / `mod` 全部不变 |
| 调用 service | `translationService.translateText` + `translationErrorMessage`；`copyText`；`useToast` |
| 局部 state | `nameTranslated: string`（对应 `LocalMod.nameTranslated` 会话态）、`translating: boolean`、`iosHint: boolean`；**不 dispatch、不 saveMod** |
| 跳过条件 | `mod.name.trim()===''` 或 `/[\u4e00-\u9fa5]/.test(mod.name)` → 不发请求，可 Toast「名称已是中文或为空，无需翻译」（可选） |
| 成功 | 名称行由 `📁 {mod.name}` 变为 `📁 {nameTranslated}`（可附原名小字）；按钮文案切为「原文」，再点回 `mod.name` |
| 失败 | `pushToast(translationErrorMessage(err),'error')` + `iosHint=true` + 显示「复制名称」按钮（`copyText(mod.name)`）+ 长按选中引导；原文保留 |
| 位置 | 按钮与名称同一行、紧凑 chip，`.tap-target` 约束下不挤压"进入浏览"主点击区 |
| 持久化 | 刷新后 `nameTranslated` 自然丢失（可接受）；不改 `manifest`、不写 `LocalMod` 对象本身 |

### 5.5 `src/components/workspace/UploadZone.tsx`【修改】—— manifest 识别摘要（R60）

- 在 `<ProgressBar progress={state.uploadProgress} />` 上方追加一行只读摘要：
  - 有识别到：`已识别 manifest：{Name} v{Version}（于 {foundPath}）`——`foundPath` 仅当 `manifestDepth > 0` 时显示；
  - 有未识别：`{n} 个模组未找到 manifest.json（已查找根目录及子目录），名称以文件夹名代替，无法自动检测更新`；
  - 数据来源：`state.localMods` 中 `manifestFoundPath` / `manifest` / `manifestDepth`（**不新增 AppState 字段**）。
- 其余上传入口、拖放、大小提示、IndexedDB 说明条**不变**。

### 5.6 `TabBar.tsx`【修改】+ `App.tsx`【修改】—— 历史页零残留（R62）

```ts
// TabBar.tsx
const tabs: Array<{ key: TabKey; label: string }> = [
  { key: 'download', label: '下载' },
  { key: 'workspace', label: '工作区' },   // 仅删 history 一项
];
function TabIcon({ tab }: { tab: TabKey }) {
  if (tab === 'download') { /* 原样 */ }
  // workspace 分支原样
  // ❌ 删除末尾 history 的 return 分支（否则 TabKey 收敛后成为不可达死代码）
}
```

```tsx
// App.tsx
import ApiKeyPanel from './components/ApiKeyPanel';
// ❌ 删除 import HistoryPanel
// ...
{state.tab === 'download' ? (
  /* ...download 分支逐字不动... */
) : (
  <WorkspacePanel />                 // 二元收敛，删除 state.tab === 'workspace' ? ... : <HistoryPanel/>
)}
```

- `min-h-[56px]` / `flex-1` / `role="tablist"` / `aria-selected` / `env(safe-area-inset-bottom)` 全部保留；两项均分。
- `StatusBar` / `Toast` / `AppStoreProvider` / `ToastProvider` / 骨架屏 / 空状态分支**不变**。

### 5.7 `src/index.css`【修改】—— 追加最小样式

```css
@layer components {
  /* 说明区：去截断、固定最大高度可滚动、便于 iOS 长按选中 */
  .desc-scroll {
    max-height: 10rem;              /* max-h-40 */
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    user-select: text;
  }
  /* iOS 翻译降级高亮：复用麦芽色变量，不新增调色板 */
  .chip--ios {
    background: var(--chip-chinese-bg);
    color: var(--chip-chinese-fg);
    box-shadow: inset 0 0 0 1px var(--chip-chinese-fg);
  }
  .translation-active { font-weight: 700; text-decoration: underline; text-underline-offset: 2px; }
}
```

> `:root` / `:root.dark` / `.chip--*`（既有）/ `.app-card` / `.tap-target` / `.progress-*` **一律不动**；深色模式由现有变量自动映射。

---

# Part B：任务分解

## 6. 依赖包列表

**无新增运行时依赖**（沿用 v4 `package.json`：React 18 + Vite 5 + Tailwind 3 + TypeScript 5 + jszip 3 + vite-plugin-pwa）。翻译走原生 `fetch` + `AbortController` + `TextEncoder`，均在 `tsconfig.lib: DOM/ES2020` 覆盖范围内。`vitest`/`jsdom` 已具备，可直接为新纯函数补单测。

## 7. 增量任务列表（U1–U5，工程师严格按此批量写入）

> 依赖链：**U1 → U2 → U3 / U4（并行）→ U5**。全部落盘后执行 `npm run build && npm test`（零新依赖，`npm install` 可省）。
> 每个任务均为一批相关文件；**U5 是唯一允许删除文件的任务**，删除动作必须在最后一批统一完成。

### 7.1 主表

| 编号 | 文件 | 类型 | 依赖 | 说明 |
| --- | --- | --- | --- | --- |
| **U1** | `src/config/index.ts`<br/>`src/types/domain.ts`<br/>`src/types/workspace.ts`<br/>`src/utils/requirements.ts`<br/>`src/hooks/useDebouncedCallback.ts` | 改 / 改 / 改 / **新** / **新** | 无 | **契约与纯函数**：三个 config 节点；翻译/Requirements 类型、`TabKey` 收敛、`ParsedMod`/`LocalMod` 新字段；BBCode 解析纯函数；防抖 hook。严格按 §2.1–2.4、§3.2、§3.6 |
| **U2** | `src/services/translationService.ts`<br/>`src/services/modParser.ts`<br/>`src/services/zipService.ts`<br/>`src/services/updateService.ts`<br/>`src/hooks/useAppState.tsx` | **新** / 改 / 改 / 改 / 改 | U1 | **服务层 + 状态层最小改动**：翻译服务（分段/缓存/错误分级）；`buildParsedMod` 换源；manifest 递归；pickLatestFile 回退+文案分级；useAppState 仅改 keyMessage 与上传 Toast（**不动任何 reducer/action 结构/下载链**）。严格按 §3.1、§3.3–§3.5、§5.1 |
| **U3** | `src/components/ApiKeyPanel.tsx`<br/>`src/components/PrerequisiteList.tsx`<br/>`src/components/ModCard.tsx` | 改 / 改 / 改 | U1, U2 | **下载 Tab 组件层**：防抖自动校验；Requirements/Notes 双区块；说明区滚动 + 翻译三态 + 降级。严格按 §5.1–§5.3 |
| **U4** | `src/components/workspace/LocalModCard.tsx`<br/>`src/components/workspace/UploadZone.tsx`<br/>`src/index.css` | 改 / 改 / 改 | U1, U2（可与 U3 并行） | **工作区组件层 + 样式**：名称翻译会话态；manifest 识别摘要；`.desc-scroll`/`.chip--ios`/`.translation-active`。严格按 §5.4–§5.7 |
| **U5** | `src/components/TabBar.tsx`<br/>`src/App.tsx`<br/>`src/components/HistoryPanel.tsx`<br/>`tests/fixtures.ts`<br/>`tests/parser.test.ts`<br/>`tests/v3.test.ts`<br/>`tests/v4-extra.test.ts`<br/>`tests/v5.test.ts` | 改 / 改 / **删** / 改 / 改 / 改 / 改 / **新** | U2, U3, U4 | **集成清理 + 测试适配**：历史 UI 零残留；测试迁移与新单测；最后统一 `npm run build && npm test` + 全局 grep。严格按 §5.6、§7.3、§7.4 |

> **任务依赖图**

```mermaid
graph LR
    U1["U1 契约与纯函数<br/>config + types + requirements + debounce"] --> U2["U2 服务层 + 状态层<br/>translation/modParser/zip/update/useAppState"]
    U2 --> U3["U3 下载 Tab 组件<br/>ApiKeyPanel/PrerequisiteList/ModCard"]
    U2 --> U4["U4 工作区组件 + 样式<br/>LocalModCard/UploadZone/index.css"]
    U3 --> U5["U5 集成清理 + 测试<br/>TabBar/App/删History/tests"]
    U4 --> U5
    U1 -.-> U3
    U1 -.-> U4

    classDef contract fill:#F7FAF3,stroke:#3F8F42,color:#2F3A2E;
    classDef logic fill:#FDFBF4,stroke:#D9A441,color:#2F3A2E;
    classDef clean fill:#FDECEC,stroke:#A94848,color:#2F3A2E;
    class U1 contract;
    class U2,U3,U4 logic;
    class U5 clean;
```

### 7.2 每批写入要点

**U1 — 契约与纯函数**

- `config/index.ts`：按 §2.3 在 `pack` 之后插入 `keyValidate` / `manifest` / `translation`，保留 `as const` 与 `apiPath` 一字不动；`storageKeys` 不新增。
- `types/domain.ts`：按 §2.1 追加 5 个翻译类型 + `RequirementsInfo` 三类型；`ParsedMod` 末尾加 `requirementsInfo`/`fullDescription`；`TabKey` 改 `'download' | 'workspace'`；**其余类型（含 `Prerequisite`/`HistoryEntry`/`AppState.history`）不动**。
- `types/workspace.ts`：按 §2.2 给 `ManifestParseResult` 加两字段、新增 `ManifestLookup`、`LocalMod` 末尾加三个可选字段；其余字段不动。
- `utils/requirements.ts`：按 §3.2 写三个纯函数；标题正则与边界规则严格照做；只用 `stripBBCode`/`extractModIdsFromText` 两个既有工具，不复制 BBCode 逻辑；不读 `ModFile.description`。
- `hooks/useDebouncedCallback.ts`：按 §3.6 写泛型 hook；`cancel` 与卸载清理必须实现。

**U2 — 服务层 + 状态层**

- `translationService.ts`：按 §3.1 写四个导出函数 + 内部 `requestSegment`；错误判定顺序 too-long → 网络/超时 → 429/quota → 4xx/parse；段级缓存仅内存；无 console 打印文本。
- `modParser.ts`：**只改 `buildParsedMod` 函数体**；新增 `parseRequirementsInfo` import；`detectPrerequisites` 函数体一字不动；`buildDownloadPlan` 一字不动。
- `zipService.ts`：新增 `findManifestPath`（BFS + 系统目录跳过 + 最浅路径最短）；`extractManifest` 改内部实现但**签名不变**；`assembleLocalMod` 补两字段；打包/拆分逻辑不动。
- `updateService.ts`：删 `NO_FILES_MESSAGE`；加 `UPDATE_MESSAGES`；改 `pickLatestFile` 三级回退；`decideUpdateStatus` 加可选第 4 参；`detectModUpdate` 的 failures 加 `kind` 分流；`latest`/`outdated` 文案与 `compareVersions` 不动；全文无 `getDownloadLink`。
- `useAppState.tsx`：**仅三处**——① `createInitialState` 的 `keyMessage` 默认值改为「密钥已保存在本机，将自动识别」；② reducer `SET_KEY` 的 `keyMessage` 改为「密钥已更新，将自动识别」，`validate()` 的 checking 文案改为「正在识别…」；③ `uploadFolderZip` / `uploadSingleZips` 在 `ADD_LOCAL_MODS` 后按 `outcome.mods` 的 `manifest`/`manifestFoundPath` 各补一条 Toast（识别到 / 未识别到）。**不新增 action、不改 reducer case、不动 `runPlanAndRecord`/`download`/`redownload`/`buildGithubConfig`**。

**U3 — 下载 Tab 组件层**

- `ApiKeyPanel.tsx`：按 §5.1 整体重写交互；删除按钮/blur/`FocusEvent` import；用 `useDebouncedCallback` + `validatedKeyRef`；卸载清理。
- `PrerequisiteList.tsx`：props 换 `RequirementsInfo`；删 `Prerequisite` import（改 import 类型 `RequirementsInfo`）；两段区块 + 缺省提示 + modId ↗；`source` chip 逻辑全删。
- `ModCard.tsx`：说明区换 `fullDescription` + `.desc-scroll`；三态按钮组与局部 state；`PrerequisiteList` 传参改 `mod.requirementsInfo`；前置 chip 读 `requirementsInfo.requirements.length`；`plainSummary` 字段保留但此组件不再使用（如无其他引用，组件内不 import 即可，类型字段仍在）。
- 所有降级路径只 Toast + 高亮，**不 `throw`、不 `window.alert`、不白屏**。

**U4 — 工作区组件层 + 样式**

- `LocalModCard.tsx`：按 §5.4 在名称行插按钮；三态/降级与 U3 共用 `translationService` 与 `translationErrorMessage`；**绝不** dispatch 或 `saveMod`。
- `UploadZone.tsx`：按 §5.5 加 manifest 摘要行；其余逻辑不动。
- `index.css`：按 §5.7 在 `@layer components` 末尾追加三个类；既有变量/类不动。

**U5 — 集成清理 + 测试适配（最后执行）**

- `TabBar.tsx`：删一项 + 一个图标分支；`App.tsx`：删 import + 收敛二元分支；删除 `HistoryPanel.tsx` 文件；`types/domain.ts` 的 `TabKey` 已在 U1 收敛，本批只核验。
- `tests/fixtures.ts`：`makeParsedMod` 补 `requirementsInfo: { requirements: [], notes: [], source: 'nexus-description' }` 与 `fullDescription: ''`，否则消费组件测试会读 `undefined.requirements`。
- `tests/parser.test.ts`：把「`buildParsedMod` 前置含 2400/5098」断言改为带真实 BBCode 的 fixture，如 `description: '[h2]Requirements[/h2][*][url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]'`，断言 `parsed.requirementsInfo.requirements[0].modIds` 含 5098、`parsed.prerequisites[0].modId===5098`；`detectPrerequisites` 的独立测试 C 段**保留**（函数未删）。
- `tests/v3.test.ts`：`pickLatestFile` 增「无 primary、category=Main/Update 时按时间取最新」用例；无主文件且 category 非 Main 时首项/最新规则按新实现校准；`A4 decideUpdateStatus` 的 `NO_FILES_MESSAGE` 断言改为 `UPDATE_MESSAGES.noFiles`（若有）。
- `tests/v4-extra.test.ts`：F2 期望反转——`sub/manifest.json` 现在应被递归找到（`manifest?.Name==='Case Test'`、`depth===1`、`foundPath==='sub/manifest.json'`），并新增深于 `maxDepth` 时返回 null 的用例。
- `tests/v5.test.ts`：新增 `requirements`（标题中英/h2/b/冒号、截取边界、modId 提取、去重、空串）、`translationService`（`splitSegments` 字节上限、错误 code 映射、`translateBatch` 去重与等长，用 vi.mock/fetch stub）、`zipService.findManifestPath`（根优先、多候选取最浅、跳过 `__MACOSX`）、`updateService.pickLatestFile`（三级回退）单测。
- 最后验收：全局 grep（§7.3）+ `npm run build && npm test` 全绿。

### 7.3 历史删除清单（避免残留，逐项核对）

`tsconfig.json` 开了 `noUnusedLocals` / `noUnusedParameters`，残留 import 会直接编译失败。

| 符号/文件 | 需清理的位置 | 数据层是否保留 |
| --- | --- | --- |
| `HistoryPanel` | `App.tsx` import + JSX；删除 `src/components/HistoryPanel.tsx` | —（UI 删） |
| `history` Tab | `TabBar.tsx` tabs 项 + `TabIcon` 末尾分支 | —（UI 删） |
| `'history'` 字面量 | `types/domain.ts` 的 `TabKey` | —（类型收敛） |
| `AppState.history` / `ADD_HISTORY` / `CLEAR_HISTORY` | `useAppState.tsx`、`types/domain.ts` | ✅ 保留 |
| `utils/history.ts`（`matchHistoryEntry`/`filterHistory`/`buildModOptions`） | 无 UI 调用方，但为**具名导出**，`noUnusedLocals` 不会报错 | ✅ 保留，文件一字不动 |
| `exportService` 的 `buildExportData`/`renderMarkdown`/`renderJson`/`renderCsv`/`buildExportFileName`/`exportMods` | 无 UI 调用方，但同为具名导出 | ✅ 保留，文件一字不动 |
| `storageKeys.history`（`sdmh.history`） | `config/index.ts` | ✅ 保留 |
| `HistoryEntry` 类型 | `types/domain.ts`、`useAppState` 写历史 | ✅ 保留 |

**零残留 grep 命令（U5 必跑）**：

```bash
cd /workspace/stardew-mod-helper
grep -rn "HistoryPanel\|key: 'history'\|setTab('history')\|'download' | 'workspace' | 'history'" src/  # 期望 0 行
grep -rn "NO_FILES_MESSAGE\|detectPrerequisites(.*buildParsedMod" src/                              # 期望 0 行
grep -rn "getDownloadLink\|download_link.json" src/services/updateService.ts                        # 期望 0 行
grep -rn "TranslationError\|translateText\|translationService" src/hooks/useAppState.tsx            # 期望 0 行（翻译不进 store）
npm run build && npm test
```

> 说明：`grep "history"` 全仓**不会**为 0——数据层保留项（state/reducer/utils/storageKeys/exportService）会命中，这是 Q1 允许的。验收标准是"**无 UI 入口、无悬空 import、无不可达分支**"，以 `tsc` 通过为准。

### 7.4 回归底线清单（完成后逐项确认）

1. `npm run build`（含 `noUnusedLocals`/`noUnusedParameters`）通过；`npm test` 全绿。
2. 下载 Tab：粘贴 Key → ~700ms 自动校验 → 贴 ID → 选文件/汉化 → Premium 直下 / standard 降级 → 写历史，全通过；无「校验」按钮、无「校验中」字样。
3. 前置区：只显示 N 网 BBCode 的 Requirements/Notes；无知识库/关键词猜测 chip；链接可点；无 Requirements 显示指定灰底提示。
4. 说明区：可上下滚动显示全文；三态切换清晰；在线失败后原文仍在、iOS 高亮、Toast 有文案；长文本分段不超限。
5. manifest：`ModName/ModName/manifest.json` 能识别且 `depth===1`；`__MACOSX` 跳过；未识别时 UI 明示；根优先、≤3 层。
6. 更新检测：**零** `download_link.json`；三级回退；三档文案（files 空 / 网络限流 / 无法检测）各不相同；latest「已是最新版」、outdated「有新版本 vX」不变。
7. 历史页删除：底部仅两 Tab；`HistoryPanel.tsx` 已删；下载仍写 `sdmh.history`（数据未丢）；下载/工作区零回归。
8. 翻译名称：会话态显示、可切回原文、刷新后失效、不写回 manifest/IndexedDB；空名/中文名不请求；失败降级与 R59 一致。
9. 隐私：翻译请求**只含文本**，无文件字节、无 API Key、无 GitHub token；日志/Toast/元数据中出现 Key 或 token 即为实现错误。
10. 依赖：`package.json` 无新增依赖；`index.html` / `vite.config.ts` / PWA 注册语义不变。

---

## 8. 共享知识补充（跨文件约定，工程师必须遵守）

### 8.1 翻译分段与配额约定

- **唯一端点来源** `APP_CONFIG.translation.endpoints[0]`，URL 由 `url + ?q= + langpair` 拼成；禁止在组件/工具里硬编码 MyMemory 或其他翻译 URL。
- **只发文本**：`translateText(text: string)` 签名即边界；不得把 `Blob`/`Uint8Array`/`File`/manifest 原始字节传入；不附带任何鉴权头。
- **分段**：按段落→句子切，UTF-8 字节度量，`maxSegmentBytes=450`；单句超限按码点硬切；译文用 `joinSeparator='\n'` 拼回。
- **缓存**：段级内存 `Map`，key=`targetLang + '\u0000' + segment`；刷新即失；不写 localStorage/IndexedDB；失败不缓存。
- **总量上限** `maxTotalBytes=20000`、超时 `timeoutMs=10000`、分段串行（并发=1）；超限直接 `too-long`，不做半截翻译。
- **错误分级 → 文案映射**只在 `translationService.translationErrorMessage` 一处维护，组件直接调用，不得自行拼文案。

| code | 文案 |
| --- | --- |
| `too-long` | 说明文本过长，建议使用「iOS 翻译」复制后用系统翻译 |
| `quota` | 在线翻译暂不可用（配额或网络），可点「iOS 翻译」复制后用系统翻译 |
| `network` | 翻译服务连接失败，可稍后重试或改用 iOS 翻译 |
| `parse` | 翻译结果解析失败，可点「iOS 翻译」复制后用系统翻译 |
| `rate-limited` | 请求过于频繁，请稍后再试，或改用「iOS 翻译」 |

### 8.2 Requirements BBCode 标题正则约定

- 标题归一：`[h1..h6]` / `[b]` / `[u]` / `[i]` 包裹 → 独立行；大小写不敏感。
- Requirements 词表：`requirements?` / `requires?` / `dependencies?` / `要求` / `前置(模组)?` / `需要的?模组`，可带 `:` / `：`。
- Notes 词表：`notes?` / `注意` / `备注` / `说明` / `已知问题` / `known issues?`，可带冒号。
- 边界：遇下一个标题行即停（含通用段落词 installation/credits/changelog/compatibility/安装/致谢/更新日志/兼容）。
- 条目：按行 / `[*]` / `[list]` 拆；纯文本用 `stripBBCode`，modId 用 `extractModIdsFromText`（**对原始行**调用，避免丢 URL）；`text + modIds` 去重保序。
- **数据源唯一**：`Mod.description`；不读 `summary`、不读 `ModFile.description`（Q5，文件 description 列 P1）。

### 8.3 manifest 递归与跳过目录约定

- 深度来自 `APP_CONFIG.manifest.maxDepth=3`，根层=0；业务代码禁止硬编码。
- BFS 根优先；本层有候选即停；层内按 `foundPath.length` 升序、次按字典序取最浅最短；跳过 `__MACOSX` / `.DS_Store` / `._*` / `Thumbs.db`（复用 `isSystemEntry` 语义）。
- 大小写不敏感匹配 `manifest.json`；键名 lowercase 归一逻辑保留；`UpdateKeys` 字符串→数组兼容保留。
- 返回 `foundPath` / `depth` 供 UI 提示；**只读不改文件**；打包顶层目录仍用 `resolveModFolderName`（Q4 逻辑不变）。

### 8.4 历史删除清单与命名约定

- 见 §7.3。**只删 UI，数据层保留**（Q1）；判断标准是 `tsc` 通过 + 无 UI 入口。
- `TabKey` 收敛后，`setTab` 的调用方只剩 `TabBar`；新增任何 `setTab('history')` 都是编译错误。
- 翻译态不进 `AppState`，不新增 `sdmh.*` storage key；`nameTranslated` 永不出现在 reducer 状态中。

### 8.5 隐私与平台铁律

- 翻译只外发**文本**：模组名称 / 说明纯文本；模组文件字节永不出本地（除用户主动"同步到云端"到自有私有仓库，语义不变）。
- API Key（`sdmh.apiKey`）与 GitHub token（`sdmh.githubToken`）只走各自既有通道；翻译请求不携带任何鉴权；错误对象/Toast/日志不含 Key/token/原文。
- **iOS 系统翻译边界**：JS 无法主动唤起 iOS 18+ SwiftUI `.translationPresentation`，iOS Safari 也不支持 Web Translator API；唯一路径是「完整可选中文本 + 复制按钮 + 长按选中→翻译」引导，**禁止**伪称一键唤起。
- 非 Premium 铁律：standard 用户任何路径不调 `download_link.json`；更新检测只读 `files.json`。

---

## 9. 待明确事项（Anything UNCLEAR，均给推荐，工程师按推荐直接实施）

| # | 事项 | 取舍 | 推荐（本次按此实施） |
| --- | --- | --- | --- |
| U1 | `TranslationError` 定义位置（`domain.ts` vs `translationService.ts`） | 单一来源 vs 分层纯净 | 定义在 `domain.ts`、由 service import；组件可直接 `import type`，避免两份类定义 instanceof 失效 |
| U2 | `TranslationMode` 初值：`original` vs `online`（在线默认是否挂载即译） | 自动翻译体验 vs 配额/隐私 | **初值 `original`，「在线翻译」为默认高亮入口，用户点击才外发**：避免每张卡片挂载即请求、耗尽共享 IP 配额；文案上仍是"在线默认" |
| U3 | `translateBatch` 是否本次接 UI | 批量省配额 vs 组件各自请求 | **实现函数但不接 UI**（A3 批量翻译名称列 P1）；R59/R64 各自调 `translateText`，由段级缓存天然去重 |
| U4 | `prerequisites` 兼容投影 vs 直接置空 | 历史导出完整性 vs 最简实现 | **投影**：由 `requirementsInfo` 生成旧字段，保证 `runPlanAndRecord` 与历史导出一字不动且数据仍有意义；不含任何知识库命中 |
| U5 | iOS 翻译态是否复用说明区同一段文本 | 独立引导区 vs 复用滚动区 | **复用同一 `.desc-scroll` 文本区**（保证完整可选中），上方加引导条 + 复制按钮；不另渲染副本，避免文本不一致 |
| U6 | `manifestFoundPath` 是否进 `LocalMod` 持久化 | 会话展示 vs 跨会话记忆 | **进 `LocalMod` 并随既有 `saveMod` 落 IndexedDB**（它是解析元数据，非用户改动，不违反 Q8）；刷新后仍能在卡片看到识别路径 |
| U7 | 段级缓存是否需要大小上限 | 内存增长 vs 实现简单 | 本次**不设上限**（说明文本量小且刷新即清）；若未来接批量翻译，可在 `clearTranslationCache` 旁加 LRU（P1） |
| U8 | Notes 的 `urls` 字段是否保留 | 与 Requirements 对齐 vs 精简 | `NotesItem` 只留 `text` + `modIds`（Q4），链接由 `apiPath.modPage(modId)` 生成；`RequirementItem.urls` 保留字段供调试，UI 不依赖 |
| U9 | 防抖期间是否显示「正在识别…」 | 轻量提示 vs 状态行抖动 | 由 store 的 checking 态统一显示；防抖等待期不额外 Timer 文案，避免输入时闪烁（Q2 只改 checking 文案） |
| U10 | R63 GitHub 子目录删除是否需应用内按钮 | 交付动作 vs 功能 | **不做任何应用内入口**；主理人用既有 token 经 GitHub API 执行，本设计只记录验收结果 |

> 以上均为实现细节取舍，不需要主理人再拍板。R57–R64 的验收要点已在 `PRD-v5.md` §8 给出，可直接对照。

---

## 10. 验收自检清单（工程师完成后逐项确认）

| # | 检查项 | 预期 |
| --- | --- | --- |
| 1 | `npm run build && npm test` | 通过，无 TS 错误（`noUnusedLocals`），测试全绿 |
| 2 | API Key 自动识别 | 无校验按钮；粘贴后约 700ms 自动请求；连打只一次；相同 key 不重复；清除后无残留请求；文案「识别中」 |
| 3 | Requirements / Notes | 仅来自 N 网 BBCode；中英/h2/b/冒号标题均识别；截到下一标题；modId ↗ 可点；无 Requirements 有灰底提示；纯函数有单测 |
| 4 | 说明区 + 翻译 | `fullDescription` 可滚动全文；三态清晰；失败降级（Toast + iOS 高亮 + 原文保留）；长文本分段；无白屏 |
| 5 | manifest 递归 | `Mod/Mod/manifest.json` 识别；根优先、≤3 层、跳 `__MACOSX`；返回 foundPath/depth；UI 明示识别到/未识别到 |
| 6 | 更新检测 | 三级回退；三档文案各异；无笼统「N 网未找到可用文件」；latest/outdated 极简文案不变；**零** `download_link.json` |
| 7 | 历史删除 | 底部两 Tab；`HistoryPanel.tsx` 删除；`TabKey` 无 `'history'`；grep 无 UI 残留；数据层 history 完好、下载仍写历史 |
| 8 | 翻译名称 | 会话态显示、可切回、不写回；空/中文名跳过；失败降级与 R59 一致；刷新后失效可接受 |
| 9 | 隐私 / 依赖 | 翻译只发文本；Key/token 不进日志/Toast/元数据；`package.json` 零新增依赖；PWA 注册不变 |
| 10 | 零回归 | 下载 Tab 全流程、工作区上传/检测/搜索/打包/同步全部保持 v4 形态 |

---

> 交付说明：本文与 `PRD-v5.md` 配套，供工程师一次性批量落地 R57–R64（R63 为交付动作，不在代码范围）。三处跨模块改动（翻译服务与三态 UI、BBCode 前置解析、manifest 递归 + 历史零残留删除）均已标注到具体文件与函数；任何超出本文的改动请先回到架构师确认，避免扩大回归面。类图/时序图另存于 `docs/class-diagram-v5.mermaid`、`docs/sequence-diagram-v5.mermaid`。
