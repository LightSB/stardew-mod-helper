# 星露谷模组下载助手 · 增量架构设计与任务分解 v7

> 作者：高见远（Gao，Architect）
> 基线：v6（`PRD-v6.md` / `DESIGN-v6.md`，325 测试全绿、IndexedDB schema v4、两态 `latest|outdated`、两态翻译 `online|original`）
> 本版范围：需求 0（P0 白屏 Bug）+ 需求 1~7（下载页说明/作者/前置/布局/预览图/图库/翻译结论）
> 性质：**增量设计**，只写设计不写实现代码；严格向后兼容（不删任何现有导出函数/字段）。

> ## ⚠️ 主理人决策修订 v7.1（覆盖 §1.1 门控结论 / §7 O1）
> 主理人实测复核（2026-11-26）：
> - `POST https://api.nexusmods.com/v2/graphql` + 假 key → **HTTP 401**（端点存在，仅缺有效 key），非 404；
> - CORS 预检 `OPTIONS` → `Access-Control-Allow-Origin: *`、`Allow-Methods: GET,POST,...`、`Allow-Headers: apikey,content-type` → **浏览器可直接跨域调用**。
>
> **决策**：用户核心诉求是"翻看模组其他预览图"，"只用公开 v1"是我方惯性约束、非用户约束。故 **推翻「`images.enabled=false` 门控关闭」结论，改为默认启用 v2 GraphQL 取多图**：
> 1. `fetchModImages` 用 `POST /v2/graphql`，query `query ModImages($modId: Int!, $gameDomain: String!) { mod(modId: $modId, gameDomain: $gameDomain) { modImages { url description } } }`，apikey 走 header；
> 2. `APP_CONFIG.images.enabled` 默认改为 `true`，仅作为紧急熔断开关（出问题时改 false 即退化为单图，无需改代码）；
> 3. 任何失败（401/404/GraphQL errors/字段缺失/网络异常/非数组）一律 `catch → []`，`buildParsedMod` 回退单张 `picture_url`，**主流程零风险**；
> 4. 不触碰 Premium / download_link 守卫；密钥不进 URL query、不进日志。
>
> §1.1 中"不引入 v2 GraphQL"的论证保留作风险记录，但**以实现本节决策为准**。工程师按本节实现。

---

## 1. 调研结论

### 1.1 Nexus Mods `images.json` 端点真实性 —— 结论：**v1 不存在该端点，需求 6 的原始假设不成立**

用 WebFetch 对真实端点做了交叉验证（2026-11-26 实测）：

| 请求 URL | 返回 | 说明 |
|---|---|---|
| `GET https://api.nexusmods.com/v1/games/stardewvalley/mods/2400/images.json` | `{"status":404,"error":"Not Found"}` | 端点不存在 |
| `GET https://api.nexusmods.com/v1/games/stardewvalley/mods/2400.json`（无 key） | `{"message":"Please provide an authentication method"}` | 对照端点存在（仅缺鉴权），反证上面是路径问题 |

补充证据：

- 官方 API 文档仓库 `https://github.com/Nexus-Mods/web-API-Docs` 与 raw README 均 404（仓库已迁移/私有）。
- 权威第三方 SDK 的 v1 端点全集（`ArcaneArts/nexus_mods` OpenAPI 派生列表、`pynxm`）**均无 images 端点**；mod 级只有 `mods/{id}.json`、`files.json`、`changelogs.json`、`md5_search`、`endorse/abstain`。
- Rust 客户端 `modde-sources` 的图库实现走的是**非官方 v2 GraphQL**：`POST https://api.nexusmods.com/v2/graphql`，query `mod(modId, gameDomain){ modImages { url } }`，源码注释明确写 "unofficial"、"schema is undocumented and may change"、"on any error fall back to the single `picture_url` from the v1 `get_mod` response"。

**架构决策**：本轮**不引入非官方 v2 GraphQL**（违反约束「新增 API 只读取公开 v1 端点」，且 schema 不稳定）。仍然按用户要求落地 `ModImage` 类型、`apiPath.images`、`fetchModImages`、`ParsedMod.images`、`resolveMods` 并发链路与画廊 UI，但：

1. `fetchModImages` 异常/404 一律回退 `[]`，**绝不让主流程失败**；
2. 用 `APP_CONFIG.images.enabled`（默认 `false`）门控真实请求——默认**不发**注定 404 的请求，避免无谓配额与速率消耗；
3. 图库永远以 `picture_url` 合成的**单张**作为兜底，因此当前实际效果是「单图 + 计数 1/1 + 无翻页按钮」；
4. 若将来官方 v1 上线该端点，只需把 `enabled` 置 `true` 即全自动获得多图，无需改 UI 链路。

详见 §2 需求 6、§7 待明确事项 O1。

### 1.2 iOS 网页主动唤起系统翻译 —— 结论：**技术上不可行，维持现状**

Apple 官方文档 `https://developer.apple.com/documentation/translation` 明确：Translation framework 为 **iOS 17.4+ 原生框架**，入口是 SwiftUI view modifier：

- `translationPresentation(isPresented:text:attachmentAnchor:arrowEdge:replacementAction:)`
- `translationTask(_:action:)` / `translationTask(source:target:action:)`
- `TranslationSession`、`LanguageAvailability`

这些均为**原生 App API**，Apple **未开放任何 Web API / JS 桥**供网页唤起系统翻译面板。Safari 的网页翻译由用户在地址栏点 `aA` 图标**手动触发**，网页无法程序化调用。搜索结果中大量「长按地址栏 / 关闭设备端翻译」等文章，恰恰说明这是**用户侧手动操作**，不是网页可调用的 API。

**架构决策**：需求 7 结论为「如实现不了就保留原样」——保留现有 MyMemory 在线翻译两态按钮（`online|original`）不变，UI 文案保持「在线翻译」（当前已如此）。**不引入任何指向 iOS 系统翻译的引导文案**（与 v6 Q2/R71 历史决策一致，全代码库不得出现 iOS 翻译引导）。

### 1.3 白屏根因确认 —— 结论：**确认，且存在多处同类风险点**

截图 1 为浅色背景空白页（仅状态栏），与 React 整树崩溃表现一致。根因链条完全吻合用户定位：

1. `src/types/workspace.ts:81` 将 `UpdateStatus` 收敛为 `'latest'|'outdated'`；
2. `LocalModCard.tsx:10-13/15-22` 的 `statusMeta` / `syncMeta` 仅有这两个/六个合法 key；
3. IndexedDB 残留旧数据（schema v4 之前）可能含 `updateStatus:'unknown'` 或 `null`/缺失；
4. `LocalModCard.tsx:38` `const status = statusMeta[mod.updateStatus]` → `undefined`；第 39 行 `sync` 同理；
5. 第 134-135 行 `status.className` / `status.label`、第 139 行 `sync.className` 抛 `TypeError` → 整树卸载 → 白屏。

数据链路缺口：`hydrateLibrary`（`useAppState.tsx:1562-1580`）从 `dbService.loadAllMods()` 读出后**原样** dispatch `HYDRATE_LIBRARY`；reducer（`workspaceReducer.ts:205`）仅做 `Array.isArray` 判断即赋值，**无字段级归一化**。

走查发现的**同类崩溃点**（一并纳入需求 0 修复）：

| 位置 | 风险表达式 | 触发条件 |
|---|---|---|
| `LocalModCard.tsx:40` | `mod.nexusModIds[0]` | 旧数据 `nexusModIds` 缺失/null |
| `LocalModCard.tsx:38/39` | `statusMeta[...]` / `syncMeta[...]` | 非法枚举值 |
| `PackPanel.tsx:18` | `mod.fileTree.some(...)` | `fileTree` 缺失/null |
| `FileTreeExplorer.tsx:26-27` | `listChildren(mod.fileTree, path)` | `fileTree` 缺失/null（`mod` 有守卫，`fileTree` 无） |
| `LocalModLibrary.tsx:43-45` | `a.name.localeCompare(b.name)` | `name` 非字符串/缺失 |
| `Breadcrumb.tsx:9-13` | `node.name`（`level.find` 可能为 undefined） | `path` 中含陈旧 nodeId |
| `GitHubPanel.tsx:12` | `mod.cloudFolderName \|\| mod.rootFolder \|\| mod.name` | 短路求值，安全（仅记录） |
| `LibrarySearch.tsx:92` | `{hit.updateStatus}` | 字符串插值，安全（仅记录） |

**修复策略**：读路径**单点归一化** + 组件侧**可选链双保险**（详见 §2 需求 0）。

---

## 2. 变更清单（需求 0~7 逐条）

### 需求 0（P0）—— 工作区白屏：防御性归一化

**A. 数据层单点归一化（主修复）**

新建纯函数模块 `src/utils/normalizeLocalMod.ts`：

```ts
import type { LocalMod, LocalSyncStatus, UpdateStatus, FSTreeNode } from '../types/workspace';

export declare const VALID_UPDATE_STATUSES: readonly ['latest', 'outdated'];
export declare const VALID_SYNC_STATUSES: readonly LocalSyncStatus[];

/** 非法/旧值一律兜底为 'latest'；仅 'outdated' 原样保留。 */
export declare function normalizeUpdateStatus(value: unknown): UpdateStatus;

/** 白名单内原样保留，其余（含 'unknown'/null/缺失）兜底为 'local-only'。 */
export declare function normalizeSyncStatus(value: unknown): LocalSyncStatus;

/** 把一条来自 IndexedDB 的未知记录归一化为合法 LocalMod；不改入参、不发请求、不读 Blob。 */
export declare function normalizeLocalMod(raw: unknown): LocalMod;
```

`normalizeLocalMod` 实现要点：

- 非对象/`null` → 返回一条完整的「空壳」`LocalMod`（见下默认值），保证 UI 永不取到 `undefined`；
- 字符串字段（`id/name/author/version/description/rootFolder/uniqueId/checkError/note/cloudFolderName/manifestFoundPath`）：非 `string` → `''`；
- 枚举：`updateStatus` 走 `normalizeUpdateStatus`，`syncStatus` 走 `normalizeSyncStatus`；
- 数组字段（`nexusModIds/updateKeys/fileTree`）：`Array.isArray` 保序过滤非法元素，否则 `[]`；`fileTree` 递归只保留 `nodeId/name/kind/children` 合法的最小结构（`data` 保留原样，不读 Blob）；
- 数字字段（`fileCount/totalSize/manifestDepth`）：`Number.isFinite` 否则 `0`（`manifestDepth` 兜底 `-1`）；
- `manifest`：`null` 或合法对象，否则 `null`；`updateInfo` 同理；
- 布尔（`dirty/degraded`）：非 boolean → `false`；
- `lastCheckedAt/lastSyncedAt`：合法字符串否则 `null`；`addedAt/modifiedAt`：合法字符串否则当前 ISO；
- `fileShaMap`：普通对象否则 `{}`；`source`：白名单 `'folder-zip'|'single-zip'|'cloud'`，否则 `'folder-zip'`；
- `selectedPackIds` 不用改（在 AppState 层）。

**落地点**：`src/services/dbService.ts` 的 `loadAllMods()`——所有读路径的唯一收口，`getAll()` 结果 `.map(normalizeLocalMod)` 后返回。这样 `hydrateLibrary` 及任何未来 reader 都自动获得合法数据，比只在 `hydrateLibrary` 内归一化更彻底。`hydrateLibrary` 内的 `dispatch` 保持原样即可（拿到已是安全数据）。

**B. 组件侧可选链双保险**

`src/components/workspace/LocalModCard.tsx`：

- 第 38-39 行改为：`const status = statusMeta[mod.updateStatus] ?? statusMeta.latest;`、`const sync = syncMeta[mod.syncStatus] ?? syncMeta['local-only'];`（即便上游漏归一化也不崩）；
- 第 40 行改为：`const primaryModId = Array.isArray(mod.nexusModIds) ? (mod.nexusModIds[0] ?? null) : null;`；
- 渲染处 `status.className/status.label/sync.className/sync.label` 全部走 `?.` + 字面量兜底。

**C. 其余风险点加固**

- `PackPanel.tsx:18`：`(Array.isArray(mod.fileTree) ? mod.fileTree : []).some(...)`；
- `FileTreeExplorer.tsx:26`：`listChildren(Array.isArray(mod.fileTree) ? mod.fileTree : [], path)`；
- `LocalModLibrary.tsx:43-45`：排序键 `String(a.name ?? '')`，空值排后；
- `Breadcrumb.tsx:9-13`：`if (node) names.push(node.name);`，并在 `level` 非数组时直接 `return`；
- `LibrarySearch` / `GitHubPanel`：仅确认性走查（当前安全），不强制改动。

**D. 迁移策略**：读时归一化（非破坏性），**不回写** IndexedDB，避免启动时大批量写事务；是否一次性写回（真正迁移落库）见 §7 O2。

---

### 需求 1 —— 说明区只显示「About this mod」并保留翻译

**A. 新纯函数** `src/utils/aboutMod.ts`：

```ts
/** 从 Nexus BBCode 全文中抽取「About this mod」正文（纯文本），失败回退整段 stripBBCode。 */
export declare function extractAboutModDescription(description: string): string;
```

实现要点（契约与边界见 §3.3 / §6）：

1. `typeof description !== 'string' || !description` → 返回 `''`；
2. 归一化 `\r\n`→`\n`；把 `[h1]..[/h1]`/`[b]`/`[u]`/`[i]` 包裹的标题拆成独立行；
3. **优先**匹配显式关于标题（`About this mod` / `About the mod` / `关于模组` / `关于本模组`，大小写不敏感，可带 BBCode 包裹与冒号），取其后至**下一个章节边界**的正文；
4. **无显式标题**时，取文档开头至**第一个章节边界**的连续正文（N 网常由网页 UI 自动加「About this mod」标题，BBCode 里并没有）；
5. 章节边界词：`Requirements/Requires/Dependencies/Notes/Permissions and credits/Permissions/Credits/Installation/Changelog/Compatibility/Known issues/License` 及中文对应；
6. 命中正文 `stripBBCode(...) ?? ''` 非空 → 返回；否则回退 `stripBBCode(description)`；
7. 纯函数、零副作用、零网络、不改入参。

**B. 数据契约**：`src/types/domain.ts` 的 `ParsedMod` 增加**可选**字段 `aboutModDescription?: string`（可选以兼容直接构造 `ParsedMod` 字面量的旧测试/fixtures）。

**C. 计算落点**：`src/services/modParser.ts` 的 `buildParsedMod` 内计算 `aboutModDescription: extractAboutModDescription(meta.description ?? '')`，`fullDescription` **保留不变**。

**D. UI 与翻译**：`src/components/ModCard.tsx`：

- `handleOnlineTranslate` 的 `source` 由 `mod.fullDescription` 改为 `mod.aboutModDescription || mod.fullDescription`（对旧数据/缺字段兜底）；
- 说明区渲染由 `mod.fullDescription` 改为 `mod.aboutModDescription || mod.fullDescription || '该模组暂无简介。'`；
- 两态 `online|original` 逻辑、`desc-scroll`、`translation-active` 全部不动。

---

### 需求 2 —— 作者识别兜底链

**A. 新纯函数**（放 `src/utils/format.ts`，与 `formatAuthors` 同文件）：

```ts
/** authors[].name → uploaded_by → '未知作者' 的兜底链；不修改 formatAuthors。 */
export declare function formatModAuthor(
  authors: NexusAuthor[] | null | undefined,
  uploadedBy?: string | null,
): string;
```

实现要点：

1. `formatAuthors(authors)` 先算；若结果 `!== '未知作者'` → 直接返回（保留「最多 2 位 + 等 N 人」规则）；
2. 否则 `typeof uploadedBy === 'string' && uploadedBy.trim()` 非空 → 返回 `uploadedBy.trim()`；
3. 否则返回 `'未知作者'`；
4. 纯函数、不改 `formatAuthors`、不删任何现有导出。

**B. UI**：`ModCard.tsx:135` 改为 `formatModAuthor(mod.meta.authors, mod.meta.uploaded_by)`。

> 说明：截图 3 显示「未知作者」，截图 2 对应模组 Created by `norulesnakey` / Uploaded by `norulesnakey`——该信息来自 `uploaded_by`，兜底链正好覆盖。

---

### 需求 3 —— 前置改用 N 网 Requirements 表格（含 Notes 配对）

**A. 现状评估**：现有 `parseRequirementsInfo` / `extractRequirements`（`src/utils/requirements.ts`）**不能正确覆盖** `[table][tr][td]`：

- `collectSectionBody` 仅归一化 `[h1-6]/b/u/i`，不拆 `[tr]`/`[td]`；
- `splitEntries` 只按 `[*]`/`[list]`/`[/list]` 切分，表格行会塌成一条；
- `stripBBCode` 去掉表格标签后，名称与 Notes **同格拼接**，「哪条备注属于哪个模组」信息丢失；
- 好消息：`extractModIdsFromText` 直接扫原始串（含 `[url=...mods/XXXX]`），**URL 中的 ID 仍可抽到**；
- 缺口：无 ID 的名称（截图 2 的 `Alternative Textures`）在 `PREREQUISITE_DB` 中**没有条目**，会漏；`Content Patcher`/`SMAPI` 有条目，可命中。

**B. 增强设计（纯函数、零网络）**

新建 `src/utils/requirementsTable.ts`：

```ts
export interface RequirementTableRow {
  /** 名称单元格 stripBBCode 后的文本 */
  name: string;
  /** Notes 单元格 stripBBCode 后的文本（无第二列时为 ''） */
  note: string;
  /** 从整行（含 [url]）抽出的 N 网 modId，去重保序 */
  modIds: number[];
}

/** 从 BBCode 的 [table]...[/table] 中解析「名称 | Notes」数据行；跳过表头行。 */
export declare function parseRequirementsTable(description: string): RequirementTableRow[];
```

实现要点：

1. `/\[table\][\s\S]*?\[\/table\]/gi` 找表格块（允许嵌套占位，但按非贪婪取最内层）；
2. 块内 `/\[tr\][\s\S]*?\[\/tr\]/gi` 拆行；行内 `/\[t[dh]\][\s\S]*?\[\/t[dh]\]/gi` 拆单元格；
3. 表头判定：首格 `strip` 后匹配 `/^(mod requirements?|requirements?|前置模组?|模组要求)$/i` 且次格匹配 `/^(notes?|备注|说明)$/i` → 跳过；
4. 数据行：`name=stripBBCode(cell[0]??'')`、`note=stripBBCode(cell[1]??'')`、`modIds=extractModIdsFromText(rawRow)`；
5. `stripBBCode` 后为空或无字母数字的行丢弃；按 `name+modIds` 去重保序。

**C. 接入 `precisePrerequisites.ts`**（保持 `extractPrecisePrerequisites(description, db?)` 签名不变）：

- 内部先构建 `tableRows = parseRequirementsTable(description)`，建立 `id → note` 与「名称→行」查找表；
- 扩展内部 `push(id, source, preferredName?, note?)`：`name = preferredName ?? known?.name ?? \`模组 ${id}\``；`note = note ?? known.note`；
- 新增表格行合并循环：**①** 行内 `modIds` 走 `push(id, 'requirement-id', row.name, row.note)`；**②** 无 ID 时用 `strictAliasHit(row.name, [known.name, ...known.aliases])` 命中 DB → `push(known.modId, 'knowledge', row.name, row.note)`；
- 现有文本解析循环保留，靠 `seen` 去重；表格 note 优先级高于知识库 note（更贴合 N 网原文）；
- `PrecisePrerequisite` 类型**不改**（`note?` 已存在），`PrerequisiteList.tsx:64-68` 已渲染 `item.note`——**UI 无需改动**。

**D. 边界**：无表格 → 行为与 v6 完全一致（旧测试零回归）；`Alternative Textures` 类无 ID 且不在 DB 的行：**不生成** PrecisePrerequisite（遵守「modId:null 条目跳过」），仅可通过 `requirementsInfo` 面向通用展示，见 §7 O3。

---

### 需求 4 —— 布局重排（利用截图 3 红框空白）

**现状**：`ModCard.tsx:76` 是左 `96×96` 缩略图（`h-24 w-24`）+ 右侧信息两栏；说明区在右栏内展开，左侧图下方留白（截图 3 红框）。

**方案（推荐：顶部横幅 + 下方整宽信息）**——与需求 5/6 的画廊共用同一图片区，一次改造同时解决空白与多图：

```
<article class="app-card p-4">
  ├─ <ModImageGallery images alt onOpen />        // 整宽横幅 aspect-[16/9] max-h-52；失败占位同尺寸
  ├─ <div class="mt-3 flex items-start justify-between gap-2">   // 名称 + N 网 ↗（保持）
  ├─ <p class="mt-1 flex items-center …">          // 作者/版本/ID（保持，作者用 formatModAuthor）
  ├─ <div class="mt-2 flex flex-wrap items-center gap-1.5">      // 模组说明 + 在线翻译/原文（保持）
  ├─ <div class="desc-scroll mt-2 w-full …">       // 整宽说明区（消除左侧留白）+ 两态切换
  ├─ <div class="mt-3 flex flex-wrap gap-1.5">     // chips（保持）
  ├─ 文件列表 / PrerequisiteList / DownloadActions // 保持
```

要点：

- 图片从「左侧 96×96」改为「顶部整宽横幅」，红框空白被图片区与整宽说明区吸收，视觉更协调；
- **浅色田园风**：沿用既有 CSS 变量 `--app-surface` / `--app-surface-raised` / `brand-500` / `chip--*`，不新增调色板；`rounded-2xl`、`object-cover`；
- **iOS 触控友好**：图片、左右箭头、全屏入口、保存按钮全部挂 `.tap-target`（≥44px），计数徽标 `pointer-events-none`；
- **不破坏两态翻译**：`mode` / `translatedText` / `handleOnlineTranslate` / `desc-scroll` 逻辑原样保留，仅容器宽度与顺序变化；
- 窄屏 `flex-wrap`，图片横幅 `w-full`，信息行 `min-w-0` 防溢出。

> 备选（若不想动图片尺寸）：保留 96×96，仅把说明区移出右栏改为 `w-full` 独立块——同样填平红框，但与需求 5/6 图库改造重复，故不推荐。

---

### 需求 5 —— 预览图全屏打开 + 保存到手机

**A. 新组件** `src/components/ModImageLightbox.tsx`：

```ts
interface ModImageLightboxProps {
  imageUrl: string;
  alt: string;
  onClose: () => void;
}
```

- 复用现有 `src/index.css:165` 的 `.modal-mask`（`fixed inset-0 z-50` + 安全区），载入选中 `<img class="max-h-[80vh] max-w-full object-contain rounded-xl">`；
- 右上角关闭按钮（`.tap-target`）点遮罩空白处亦关闭；`role="dialog" aria-modal="true"`；
- 底部「保存到相册 / 下载」按钮（`.tap-target primary-btn`）+ 轻量提示：`iPhone 上可长按图片选「存储到照片」`；
- **不引入任何 iOS 翻译引导文案**（与需求 7 约束一致；此处提示仅针对存图，语义无关翻译）。

**B. 新工具** `src/utils/download.ts` 增加：

```ts
/** 优先 fetch→blob→objectURL 触发下载；失败回退原 URL；不发送 apikey、不写入 URL query。 */
export declare function downloadImageByUrl(url: string, filename: string): Promise<void>;
```

实现要点：

1. `typeof url !== 'string' || !url` → 直接 return；
2. `fetch(url, { mode: 'cors' })` → `blob()` → `URL.createObjectURL(blob)` → 复用 `triggerBrowserDownload(objectUrl, filename)` → `finally` 里 `URL.revokeObjectURL`；
3. fetch/CORS 失败 → `triggerBrowserDownload(url, filename)`（CDN 图通常为公开直链）；
4. `filename` 由 `mod.meta.name` 清洗非法字符 + 页码，形如 `Northwoods-Buildings-1.jpg`；
5. iOS Safari 限制写入设计说明：`<a download>` 在 iOS Safari 历史版本**被忽略**并改为新标签打开大图，用户需**长按图片→存储到照片**；这是平台限制，非本应用缺陷；
6. 图片 CDN 直链为公开资源，**密钥不进 URL/日志**，fetch 不带 apikey header（仅 `api.nexusmods.com` 走鉴权）。

---

### 需求 6 —— 获取全部预览图并左右翻看（基于 §1.1 结论的稳健设计）

**A. 类型** `src/types/nexus.ts` 增加：

```ts
/** 模组预览图（v1 无 images 端点；结构对齐公开文档常见的 {url, description} 形态） */
export interface ModImage {
  url: string;
  description?: string;
  id?: number;
  [key: string]: unknown;
}
```

**B. 路径** `src/config/index.ts` 的 `apiPath` 增加（仅 v1 路径，密钥不入 query）：

```ts
images: (modId: number) => `/games/${APP_CONFIG.gameDomain}/mods/${modId}/images.json`,
```

并在 `APP_CONFIG` 增加门控：`images: { enabled: false, maxImages: 12, swipeThresholdPx: 40 }`（数值唯一来源，组件不硬编码）。

**C. API** `src/services/nexusApi.ts` 增加：

```ts
/** 尽力获取全部预览图；未启用/404/异常一律回退 []，绝不抛出到主流程。 */
export declare function fetchModImages(modId: number, apiKey: string): Promise<ModImage[]>;
```

实现要点：

1. `!APP_CONFIG.images.enabled` → `return []`（默认分支，零请求）；
2. `request<unknown>(apiPath.images(modId), apiKey)`；非数组 → `[]`；
3. 每条：`typeof item.url === 'string' && /^https?:\/\//.test(item.url)` 才保留；`description/id` 按需透传；
4. 按 `url` 去重保序，截断至 `maxImages`；
5. 整个函数体 `try/catch` 吞掉所有异常 → `[]`（含 404、401、解析失败、网络异常）。

**D. 数据链路**（`ParsedMod` 增加**可选** `images?: ModImage[]`）：

- `buildParsedMod(modId, meta, files, images: ModImage[] = [])` 增加可选第 4 参（向后兼容旧 3 参调用）：
  `images: safeImages.length ? safeImages : (typeof meta.picture_url === 'string' && meta.picture_url ? [{ url: meta.picture_url }] : [])`；
- `resolveMods`（`useAppState.tsx:470-478`）：`Promise.all([fetchModInfo, fetchFiles, fetchModImages])` 并发，`buildParsedMod(id, meta, files, images)`；`fetchModImages` 永不 reject，故 `allSettled` 语义不变；
- 历史重解析分支（`useAppState.tsx:605-609`）同样并发取图（失败回退单图），保证历史记录卡片也一致。

**E. 图库组件** `src/components/ModImageGallery.tsx`（新建）：

```ts
interface ModImageGalleryProps {
  images: ModImage[];
  alt: string;
  onOpen: (url: string) => void;
}
```

- state `index`（`0..images.length-1`）、`currentFailed`；
- 渲染当前 `images[index]?.url` 的 `<img class="aspect-[16/9] max-h-52 w-full rounded-2xl object-cover">`；`onError` → `currentFailed=true` 显占位；
- `images.length===0` → 仅占位（沿用截图 3 的幼苗 SVG，横幅尺寸）；
- `images.length===1` → 无箭头、无计数；`>1` → 左右箭头（`.tap-target`，绝对定位两侧）+ 计数 `i+1 / N`（`pointer-events-none`）；
- 手势：`onTouchStart` 记 `clientX`，`onTouchEnd` 计算 `deltaX`，绝对值 ≥ `APP_CONFIG.images.swipeThresholdPx` 时 `prev/next`（环形取模）；箭头与手势共用 `go(delta)`；
- 点击图片 → `onOpen(url)` → 挂载 `ModImageLightbox`；
- 边界：0/1/多张、加载失败、切换越界、快速连点均安全；不破坏两态翻译。

---

### 需求 7 —— 在线翻译（结论：保留现状，无代码改动）

- Apple Translation framework 仅原生（§1.2），网页无法主动唤起；
- 保留 MyMemory 两态按钮，`handleOnlineTranslate` 仅按需求 1 改 `source`，按钮/文案「在线翻译」「原文」不变；
- `translationErrorMessage`（`translationService.ts:311`）保持无 iOS 引导文案；
- 全代码库**不新增**任何 iOS 系统翻译引导。

### 约束守护（本轮全程不破坏）

- 非 Premium 绝不调用 `download_link.json`：`getDownloadLink` 与 `buildDownloadPlan` 的守卫**零改动**；
- 纯函数优先：新增逻辑全部落在 `utils/`，组件保持薄；
- 向后兼容：`fullDescription`、`formatAuthors`、`extractRequirements`、`parseRequirementsInfo`、`extractPrecisePrerequisites` 等现有导出**全部保留签名**；`ParsedMod` 新字段可选；
- 新 API 仅公开 v1 路径、密钥走 header、不进日志/URL query；新增 images 端点默认关闭。

---

## 3. 数据结构与接口

### 3.1 类图（Mermaid）

```mermaid
classDiagram
    class LocalMod {
        +string id
        +string name
        +UpdateStatus updateStatus
        +LocalSyncStatus syncStatus
        +number[] nexusModIds
        +FSTreeNode[] fileTree
    }
    class NormalizeLocalMod {
        <<module utils>>
        +normalizeUpdateStatus(v: unknown) UpdateStatus
        +normalizeSyncStatus(v: unknown) LocalSyncStatus
        +normalizeLocalMod(raw: unknown) LocalMod
    }
    class DbService {
        <<service>>
        +loadAllMods() Promise~LocalMod[]~
    }
    class LocalModCard {
        <<component>>
        -statusMeta
        -syncMeta
        +render()
    }
    NormalizeLocalMod ..> LocalMod : produces
    DbService ..> NormalizeLocalMod : map(getAll)
    LocalModCard ..> LocalMod : reads (?? fallback)

    class Mod {
        +string name
        +NexusAuthor[] authors
        +string description
        +string picture_url
        +string uploaded_by
    }
    class ModImage {
        +string url
        +string description
        +number id
    }
    class ParsedMod {
        +Mod meta
        +string fullDescription
        +string aboutModDescription
        +ModImage[] images
        +RequirementsInfo requirementsInfo
    }
    class AboutMod {
        <<module utils>>
        +extractAboutModDescription(description: string) string
    }
    class ModParser {
        <<service>>
        +buildParsedMod(id, meta, files, images?) ParsedMod
    }
    class NexusApi {
        <<service>>
        +fetchModInfo(id, key) Promise~Mod~
        +fetchFiles(id, key) Promise~ModFile[]~
        +fetchModImages(id, key) Promise~ModImage[]~
    }
    Mod "1" --> "0..*" ModImage : pictures
    ModParser ..> Mod : meta
    ModParser ..> AboutMod : uses
    ModParser ..> ParsedMod : builds
    NexusApi ..> ModImage : returns[]

    class RequirementsTable {
        <<module utils>>
        +parseRequirementsTable(description: string) RequirementTableRow[]
    }
    class PrecisePrerequisites {
        <<module utils>>
        +extractPrecisePrerequisites(description, db?) PrecisePrerequisite[]
    }
    class Format {
        <<module utils>>
        +formatAuthors(authors) string
        +formatModAuthor(authors, uploadedBy?) string
    }
    RequirementsTable ..> PrecisePrerequisites : merged into
    Format ..> ModCard : author display

    class ModImageGallery {
        <<component>>
        -number index
        +go(delta) void
        +onOpen(url) void
    }
    class ModImageLightbox {
        <<component>>
        +imageUrl
        +downloadImageByUrl(url, name) Promise
    }
    ModImageGallery --> ModImageLightbox : opens
    ModCard --> ModImageGallery : embeds
    ModCard --> Format : renders author
```

### 3.2 关键调用流程（Mermaid sequenceDiagram）

```mermaid
sequenceDiagram
    participant App as useAppState
    participant DB as dbService
    participant Norm as normalizeLocalMod
    participant UI as LocalModCard
    participant API as nexusApi
    participant MP as modParser
    participant MC as ModCard

    Note over App,UI: 需求0 启动恢复（白屏修复）
    App->>DB: loadAllMods()
    DB->>DB: getAll() → unknown[]
    DB->>Norm: mods.map(normalizeLocalMod)
    Norm-->>DB: LocalMod[] (合法枚举/数组)
    DB-->>App: 安全 mods
    App->>App: dispatch HYDRATE_LIBRARY
    App->>UI: render localMods
    UI->>UI: statusMeta[status] ?? latest / syncMeta[sync] ?? local-only

    Note over App,MC: 需求1/2/3/6 识别模组
    App->>API: Promise.all(fetchModInfo, fetchFiles, fetchModImages)
    API-->>App: meta / files / images(默认[])
    App->>MP: buildParsedMod(id, meta, files, images)
    MP->>MP: extractAboutModDescription(description)
    MP->>MP: images.length? images : [picture_url]
    MP-->>App: ParsedMod(+aboutModDescription,+images)
    App->>MC: render mod
    MC->>MC: formatModAuthor(authors, uploaded_by)
    MC->>MC: extractPrecisePrerequisites → 合并 parseRequirementsTable
    MC->>MC: desc 显示 aboutModDescription

    Note over MC: 需求5/6 预览与保存
    MC->>MC: 点击图片 → Lightbox(imageUrl)
    MC->>MC: downloadImageByUrl → blob→objectURL→<a download>
```

### 3.3 纯函数契约速查

| 函数 | 文件 | 输入 | 输出 | 副作用 |
|---|---|---|---|---|
| `normalizeUpdateStatus` | `utils/normalizeLocalMod.ts` | `unknown` | `UpdateStatus` | 无 |
| `normalizeSyncStatus` | `utils/normalizeLocalMod.ts` | `unknown` | `LocalSyncStatus` | 无 |
| `normalizeLocalMod` | `utils/normalizeLocalMod.ts` | `unknown` | `LocalMod` | 无 |
| `extractAboutModDescription` | `utils/aboutMod.ts` | `string` BBCode | `string` 纯文本 | 无 |
| `formatModAuthor` | `utils/format.ts` | `authors`, `uploadedBy?` | `string` | 无 |
| `parseRequirementsTable` | `utils/requirementsTable.ts` | `string` BBCode | `RequirementTableRow[]` | 无 |
| `fetchModImages` | `services/nexusApi.ts` | `modId`, `apiKey` | `Promise<ModImage[]>` | 仅网络（门控/吞异常） |
| `downloadImageByUrl` | `utils/download.ts` | `url`, `filename` | `Promise<void>` | DOM `<a>` / objectURL |

---

## 4. 新增/修改文件清单（精确相对路径）

| 文件 | 动作 | 对应需求 |
|---|---|---|
| `src/utils/normalizeLocalMod.ts` | **新增** | 0 |
| `src/services/dbService.ts` | 改（`loadAllMods` 归一化） | 0 |
| `src/components/workspace/LocalModCard.tsx` | 改（`??` 兜底 + `nexusModIds` 守卫） | 0 |
| `src/components/workspace/PackPanel.tsx` | 改（`fileTree` 守卫） | 0 |
| `src/components/workspace/FileTreeExplorer.tsx` | 改（`fileTree` 守卫） | 0 |
| `src/components/workspace/LocalModLibrary.tsx` | 改（排序键兜底） | 0 |
| `src/components/workspace/Breadcrumb.tsx` | 改（`node` 守卫） | 0 |
| `src/utils/aboutMod.ts` | **新增** | 1 |
| `src/types/domain.ts` | 改（`ParsedMod.aboutModDescription?` / `images?`） | 1,6 |
| `src/services/modParser.ts` | 改（计算新字段 + 第 4 参 + 图片兜底） | 1,6 |
| `src/utils/format.ts` | 改（+`formatModAuthor`） | 2 |
| `src/utils/requirementsTable.ts` | **新增** | 3 |
| `src/utils/precisePrerequisites.ts` | 改（合并表格行 + note 透传） | 3 |
| `src/types/nexus.ts` | 改（+`ModImage`） | 6 |
| `src/config/index.ts` | 改（+`apiPath.images`、`APP_CONFIG.images` 门控） | 6 |
| `src/services/nexusApi.ts` | 改（+`fetchModImages`） | 6 |
| `src/hooks/useAppState.tsx` | 改（`resolveMods` 与历史重解析并发取图） | 6 |
| `src/components/ModImageGallery.tsx` | **新增** | 4,5,6 |
| `src/components/ModImageLightbox.tsx` | **新增** | 5 |
| `src/components/ModCard.tsx` | 改（顶部横幅布局 + 新字段接入 + 作者兜底 + 图库/灯箱） | 1,2,4,5,6 |
| `src/utils/download.ts` | 改（+`downloadImageByUrl`） | 5 |
| `tests/v7.test.ts` | **新增**（纯函数单测） | 全部 |
| `tests/v7-integration.test.ts` | **新增**（数据链路 + 组件兜底） | 全部 |

> 不改动：`hooks/workspaceReducer.ts`（hydrate 无需改）、`translationService.ts`、`downloadService.ts`、`updateService.ts`、`PrerequisiteList.tsx`、`index.css`（复用现有类，若灯箱需微调放本任务内）、v1~v6 全部文档与测试。

---

## 5. 有序任务列表（含依赖）

| Task ID | 名称 | 涉及文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 数据底座与白屏防御（基础设施） | `src/utils/normalizeLocalMod.ts`(新)、`src/services/dbService.ts`、`src/components/workspace/LocalModCard.tsx`、`src/components/workspace/PackPanel.tsx`、`src/components/workspace/FileTreeExplorer.tsx`、`src/components/workspace/LocalModLibrary.tsx`、`src/components/workspace/Breadcrumb.tsx` | — | **P0** |
| **T02** | 领域类型与纯函数层（About / 作者 / 表格前置 / 图片类型） | `src/utils/aboutMod.ts`(新)、`src/utils/requirementsTable.ts`(新)、`src/utils/format.ts`、`src/utils/precisePrerequisites.ts`、`src/types/domain.ts`、`src/types/nexus.ts`、`src/services/modParser.ts` | T01 | **P0** |
| **T03** | API 与数据链路（图片门控 + 并发取图 + 下载工具） | `src/config/index.ts`、`src/services/nexusApi.ts`、`src/hooks/useAppState.tsx`、`src/utils/download.ts` | T02 | P1 |
| **T04** | UI 组件：图库 + 灯箱 + ModCard 布局重排 | `src/components/ModImageGallery.tsx`(新)、`src/components/ModImageLightbox.tsx`(新)、`src/components/ModCard.tsx`、`src/index.css`(可选微调) | T02, T03 | P1 |
| **T05** | 测试与回归（v7 单测 + 集成） | `tests/v7.test.ts`(新)、`tests/v7-integration.test.ts`(新)，必要时补 `tests/fixtures.ts` | T01, T02, T03, T04 | P1 |

依赖图：

```mermaid
graph LR
    T01[T01 数据底座+白屏防御 P0] --> T02[T02 领域类型+纯函数 P0]
    T02 --> T03[T03 API+数据链路 P1]
    T02 --> T04[T04 UI 图库+布局 P1]
    T03 --> T04
    T01 --> T05[T05 测试与回归 P1]
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

分工建议：T01/T02 可并行起步（T02 只依赖 T01 的类型定义，可先按 §3 契约写纯函数）；T03 与 T04 在 T02 完成后并行；T05 收尾跑全量 325+ 新测。

---

## 6. 测试用例要点

### 需求 0（白屏防御）
- `normalizeUpdateStatus`：`'outdated'`→`'outdated'`；`'latest'`/`'unknown'`/`null`/`undefined`/`123`→`'latest'`。
- `normalizeSyncStatus`：6 个合法值原样；`'unknown'`/`null`/缺失→`'local-only'`。
- `normalizeLocalMod`：
  - `raw=null/undefined/字符串/数字` → 返回完整空壳，所有字段类型合法；
  - 混合脏数据：`updateStatus:'unknown'`、`syncStatus:null`、`nexusModIds:null`、`fileTree:undefined`、`name:123`、`fileCount:'x'`、`dirty:'yes'`、`fileShaMap:null` → 全部归一为合法默认；
  - **不改入参**（deepEqual 原对象）；合法对象字段值原样保留（含 `nameTranslated`、`note`）。
- 集成：`loadAllMods` 用 fake-indexeddb 灌入脏记录 → 返回全合法；`HYDRATE_LIBRARY` → `LocalModCard` 渲染不抛（jsdom render，`getByText('已是最新版')`、`getByText('仅本地')`）。
- 组件兜底：即使绕过归一化直接传 `updateStatus:'unknown'` 的 mod，`LocalModCard` 仍渲染 chip 而非崩溃。

### 需求 1（About 抽取）
- 显式 `[h2]About this mod[/h2]` + Requirements 断章 → 只返回 About 正文；
- `[b]关于模组[/b]` 中文标题 → 命中；
- 无标题、开头正文 + `[h2]Requirements[/h2]...` → 返回开头正文；
- 边界词全覆盖：Requirements / Notes / Permissions and credits / Credits / Installation / Changelog / Compatibility / Known issues / License（大小写不敏感）；
- `[url][img][*]` 等 BBCode 与 HTML 实体被正确 strip；
- 抽取不到（全是章节标题无正文）→ 回退整段 `stripBBCode`；
- 非字符串/null/空 → `''`；纯函数不改入参、零 fetch（spy fetch 断言未调用）。
- 集成：`buildParsedMod` 产出 `aboutModDescription≠fullDescription`（ fixture 含多章节）；`ModCard` 在线翻译 spy `translateText`，断言 source 为 `aboutModDescription`。

### 需求 2（作者兜底）
- `authors=[{name:'A'}]` → `'A'`；两位 → `'A · B'`；三位 → `'A · B 等 3 人'`；
- `authors=[]` + `uploaded_by:'norulesnakey'` → `'norulesnakey'`；
- `authors=[{name:''}]` + `uploaded_by:' X '` → `'X'`（trim）；
- 两者都空/null/undefined → `'未知作者'`；
- `uploaded_by` 为数字/对象 → `'未知作者'`；`formatAuthors` 旧行为零回归。

### 需求 3（表格前置）
- `[table][tr][td]Mod requirements[/td][td]Notes[/td][/tr][tr][td][url=...mods/1915]Content Patcher[/url][/td][td]Only for CP[/td][/tr]...[/table]` → 跳过表头，`Content Patcher` 带 ID 1915 且 note 为 `Only for CP`；
- `SMAPI - Stardew Modding API` 文本命中 DB → modId 2400，note 透传；
- `Alternative Textures` 无 ID 且不在 DB → 不生成 PrecisePrerequisite（记录边界）；
- 无表格 → `extractPrecisePrerequisites` 结果与 v6 完全一致（回归）；
- `[th]` 表头、大小写标签、CRLF、多表格块、重复行去重；
- 纯函数零 fetch（spy 断言）。

### 需求 5/6（图片/下载/图库）
- `fetchModImages`：`enabled=false` → `[]` 且 spy `request` 未调用；`enabled=true` + 404 → `[]`（不抛）；非数组 → `[]`；脏元素（无 url / 非 http / 重复）被过滤去重、截断 `maxImages`。
- `buildParsedMod`：`images=[]` 且 `picture_url` 有值 → `[{url:picture_url}]`；`picture_url=null` → `[]`；传入多张 → 原样保留。
- `resolveMods`：spy 三路并发均被调用；图获取 reject 时仍成功加载模组（不失败）。
- `downloadImageByUrl`：mock fetch 成功 → `createObjectURL`/`<a download>`/click/`revokeObjectURL` 均被调用；mock fetch 失败 → 回退 `triggerBrowserDownload(url,...)`；无效 url → 无副作用；断言未带 apikey。
- 图库 state：0/1/多张渲染正确；`go(+1)` 环形；`touch` delta 超阈值翻页、未超不翻；计数文案 `i+1 / N`。

### 回归
- 全量 `npm test` 325+ 新测全绿；`npm run typecheck` / `npm run build` 通过；
- 断言 `fullDescription`、`formatAuthors`、`extractRequirements`、`parseRequirementsInfo`、`extractPrecisePrerequisites` 仍存在且旧行为不变；
- grep 全代码库：无 `download_link.json` 新增调用、无 iOS 翻译引导文案、apikey 不出现在 URL query。

---

## 7. 待明确事项

| 编号 | 事项 | 建议/默认 |
|---|---|---|
| **O1** | 需求 6「全部预览图」：官方 v1 无 images 端点（实测 404），v2 GraphQL 为非官方且违反约束 | **默认门控关闭**（`images.enabled=false`），图库退化为单张 `picture_url`。若产品坚持多图，需单独决策是否放宽约束接入非官方 v2 GraphQL（有失效风险），或等待官方 v1 支持。请产品确认。 |
| **O2** | 归一化是否一次性写回 IndexedDB（真正迁移落库） | 默认**读时归一化、不回写**（避免启动大批量写事务）。若需彻底清理旧数据，可在 T01 后追加一次性迁移任务（读→归一化→`saveMod` 写回），需评估隐私模式/配额失败降级。 |
| **O3** | 截图 2 中 `Alternative Textures` 在 `PREREQUISITE_DB` 无条目且表格无 ID 链接时无法生成精确前置 | 默认遵守「无 ID 不生成」规则（不编造 ID）。如需展示，可在知识库补可信 ID（需产品提供确切 N 网 ID），或允许无 ID 名称型前置单独展示区。请产品提供 ID。 |
| **O4** | 说明区文案来源歧义 | 需求 1 指定从 `description` 抽取 About 段。截图 3 当前显示的疑似「Permissions and credits」段文字——请以真实 API `meta.description` 样本校验抽取结果是否为截图 2 的 "A recolor of Tanga Forest Buildings featuring dark wood…"；必要时补充用 `summary` 兜底（需产品确认优先级）。 |
| **O5** | iOS Safari 存图体验 | `<a download>` 在 iOS 可能被忽略并打开新标签；默认提供「长按图片→存储到照片」提示。是否接受该平台限制，请产品确认。 |

---

> 附：类图与时序图源码同步存于 `docs/class-diagram-v7.mermaid` 与 `docs/sequence-diagram-v7.mermaid`。
