# 星露谷模组下载助手 · 增量架构设计与任务分解 v8

> 作者：高见远（Gao，Architect）
> 基线：v7（`DESIGN-v7.md` / `PRD-v6.md` 历史决策，372 测试全绿；IndexedDB schema v4；两态更新 `latest|outdated`；两态翻译 `online|original`）
> 本版范围：需求 A（说明源）+ B（结构化前置）+ C（多图根因修复）+ D（工作区卡片排版）+ E（P0 版本检测）+ F（登录 N 网结论）
> 性质：**增量设计，只写设计不写实现代码**；严格向后兼容（不删任何现有导出函数/字段/测试，签名不变或仅加可选参）。

---

## 1. 调研结论

### 1.1 Nexus v2 GraphQL 确凿事实（直接采信，不再测试）

主理人已亲自实测，架构师同步做了一次只读 introspection 交叉核对，结论一致：

| 项 | 事实 |
|---|---|
| 端点 | `POST https://api.nexusmods.com/v2/graphql` |
| 鉴权 | introspect 无需 key；查数据需 `apikey` header；**密钥仅走 header，不进 URL / 不进日志** |
| CORS | `access-control-allow-origin: *`，允许 `apikey` / `content-type` 头 → PWA 可直连 |
| `Query.mod` 签名 | **`mod(modId: ID!, gameId: ID!): Mod!`** |
| v7 的错误 | v7 用 `mod(modId: Int!, gameDomain: String!)` → 参数类型与名称全错，必然 GraphQL 报错；这是「多图不显示」的直接根因 |
| gameId | 星露谷为 `1303`，但**必须取 v1 `meta.game_id` 动态传入**，不得硬编码猜；仅在 meta 缺失时用常量兜底 |

**`Mod` 类型可用字段（introspect 全量）**：
`modId`、`id`、`uid`、`name`、`version`、`summary`、`description`、`pictureUrl`、`thumbnailUrl`、`thumbnailLargeUrl`、`thumbnailBlurredUrl`、`thumbnailLargeBlurredUrl`、`author`、`uploader{tagline,username...}`、`tags{[id,name]}`、`modRequirements{nexusRequirements{dlcRequirements,nodes{totalCount,nodesCount,nodes{...}},modsRequiringThisMod}}`、`game{...}`、`gameId`、`category`、`modCategory`、`createdAt`、`updatedAt`、`downloads`、`endorsements`、`fileSize`、`status`、`adultContent`、`supportsVortex`、`directDownloadEnabled`、`legacyModRequirementsEnabled`、`mirrors`、`viewer*` 等。

**不存在 `modImages` / `images` 数组字段**（v7 查的字段不存在，双重错误）。

**`ModRequirement` 结构（已确认）**：
```
{ id:ID!, modId:ID!, modName:String!, notes:String, url:String!, externalRequirement:Boolean!, gameId:ID! }
```
`ModRequirements.nexusRequirements` 是 `ModRequirementPage`，含 `nodes`（`ModRequirement` 列表）、`totalCount:Int!`、`nodesCount:Int!`。
→ 这就是截图 2「N 网 Requirements 表格」的结构化数据源：名称在 `modName`，右侧 Notes 在 `notes`，带精确 `modId`。

**`Tag` 结构**：`{ id:ID!, name:String!, ... }`，`Mod.tags` 为列表。截图 2 的 `SMAPI / Content Patcher / Version 1.6 Compatible` 正是 tags。

### 1.2 多图可行性 —— 结论：**N 网 GraphQL 无法按 mod 拿到 images tab 的全部图片**

已用 introspection 的 `inputFields` / `possibleTypes` 逐项确认：

| 候选路径 | 验证结果 | 判定 |
|---|---|---|
| `Mod.modImages` / `Mod.images` | 字段根本不存在（见 §1.1 全量字段表） | ❌ |
| `Query.media(filter: MediaSearchFilter, count, offset)` | `MediaSearchFilter` 是 `INPUT_OBJECT`，`inputFields` 仅 `filter, op, gameId, gameName, createdAt, adultContent, type, owner, mediaStatus, generalSearch` —— **没有 modId / mod 字段** | ❌ 无法按 mod 过滤 |
| `MediaUnionPage.nodes` → `MediaUnion` | `possibleTypes = [Image, SupporterImage, Video]`；`Image` 字段为 `id/title/name/url/thumbnailUrl/siteUrl/caption/description/owner/game/category/...`，**没有任何 modId / 所属 mod 关联字段** | ❌ 拿到图也无法归属到 mod |
| `Query.gameArtwork`（无参数） | 返回 `GameArtwork`（游戏级美术图），非 mod 图片 | ❌ |
| `generalSearch` 文本模糊搜索 | 仅 `{value, op}`，无 mod 绑定；按名称搜会引入错误归属的图片 | ❌ 不可靠，不采用 |

**设计结论（需求 C）**：
1. 修正 `fetchModImages` 的请求：改用正确的 `mod(modId: ID!, gameId: ID!)` + 真实存在的单图字段（`pictureUrl` / `thumbnailLargeUrl` / `thumbnailUrl`），给出精确 query 字符串（见 §3.5）；
2. **多图数据不可得**，数据来源降级为单图：`pictureUrl` 优先、`thumbnailLargeUrl` 兜底；
3. **UI 仍用现有 `ModImageGallery` / `ModImageLightbox` 组件**（多图能力保留、手势/翻页/灯箱代码不动），仅数据源退化为 1 张；
4. 保持 `fetchModImages` 永不抛错、失败回退 `[]`、`APP_CONFIG.images.enabled` 熔断开关全部不变；
5. 在 §7 待明确事项中请产品确认此降级可接受。

> 备注：v7 虽请求失败返回 `[]`，但 `buildParsedMod` 已用 `picture_url` 兜底，所以用户一直能看到 1 张图；v8 的价值是**消灭错误请求、走通合法字段、明确记录「N 网不提供 mod 级图片数组」这一事实**，而非凭空造出多图。

### 1.3 登录 N 网账号抓网页信息 —— 结论：**不可行，且无必要（需求 F）**

| 维度 | 结论 |
|---|---|
| N 网是否有 OAuth | 有。但**个人 API Key 本质就是用户凭证**（bearer token），本应用已在用，等价于「已登录态的授权」 |
| 网页抓取 | N 网网页受 **Cloudflare** 挑战保护；PWA 在浏览器沙箱内，**跨域受限、无法绕过 CF、无法持久化会话** |
| 信息完整性 | GraphQL + 现有 API Key 已能拿到全部所需：`summary`（需求 A）、`tags` + `modRequirements`（需求 B）、`version`（需求 E）、图片单图（需求 C） |
| 决策 | **不新增登录入口、不引入 OAuth 流程、不做网页抓取**；文档写明结论，UI 保持现状 |

---

## 2. 变更清单（需求 A~F 逐条）

### 需求 A（P0）—— 说明区显示 N 网「About this mod」短描述

**根因**：v7 从 `description` 全文用 `extractAboutModDescription` 抽取，抽到的是章节正文而非 N 网页面的短描述；该短描述**正是 API 的 `meta.summary`**（v1 `Mod` 已有 `summary` 字段，GraphQL `Mod` 也有）。

改动：

1. `src/types/domain.ts`：`ParsedMod` 新增**可选** `aboutText?: string`（可选以兼容旧字面量）。
2. `src/services/modParser.ts` 的 `buildParsedMod` 内计算（**签名不变**）：
   `aboutText = stripBBCode(meta.summary ?? '').trim() || extractAboutModDescription(description) || fullDescription`。
   - 严格三级优先：`meta.summary` → `extractAboutModDescription(description)` → `fullDescription`；
   - `aboutModDescription` / `fullDescription` **字段保留不删**。
3. `src/components/ModCard.tsx`：
   - 说明区：`const aboutText = mod.aboutText || mod.aboutModDescription || mod.fullDescription || '该模组暂无简介。'`；
   - `handleOnlineTranslate` 的 `source` 同链：`mod.aboutText || mod.aboutModDescription || mod.fullDescription`；
   - 两态 `online|original`、`desc-scroll`、`translation-active` 全部不动。

### 需求 B（P0）—— 前置改用 N 网 Requirements 结构化表格（含 SMAPI）

**根因**：现状只从 description BBCode 猜，25144 的 `Content Patcher` 未显示；N 网表格里其实有精确 `modId` + `notes`，现走的是 BBCode 解析兜底。

改动：

1. `src/types/nexus.ts` 新增 GraphQL DTO：
   - `NexusGraphqlRequirement`：`{ id:string; modId:string; modName:string; notes:string|null; url:string; externalRequirement:boolean; gameId:string }`（ID 标量按 string 处理）；
   - `GraphqlModPayload`：`{ modId:string; version:string|null; summary:string|null; pictureUrl:string|null; thumbnailUrl:string|null; thumbnailLargeUrl:string|null; tags:Array<{name:string}>; modRequirements:{ nexusRequirements:{ totalCount:number; nodesCount:number; nodes:NexusGraphqlRequirement[] } } | null }`。
2. `src/types/domain.ts`：`ParsedMod` 新增**可选** `structuredPrerequisites?: PrecisePrerequisite[]`；`PrecisePrerequisite['source']` 联合类型**追加** `'graphql'`（纯扩展，旧值仍合法）。
3. `src/utils/precisePrerequisites.ts` 新增纯函数（签名见 §3.3）：
   `mergePrerequisites(graphqlReqs, descriptionReqs, tags): PrecisePrerequisite[]`。
   - **GraphQL 优先**：先按 `modId` 入列（名称取 `modName`，备注取 `notes`，`source:'graphql'`）；
   - **description 合并**：`extractPrecisePrerequisites(description)` 的结果按 `modId` 去重后补齐（不覆盖 GraphQL 条目）；
   - **SMAPI 条件注入**：当 `tags` 命中 `smapi`、`graphqlReqs` 含 `modId===2400` 或名称含 `smapi`、`descriptionReqs` 含 2400 时，确保存在 `{modId:2400, name:'SMAPI - Stardew Modding API', url:apiPath.modPage(2400), source:'graphql'}`，并将已存在的 2400 条目名规范化为该全称；**无上述信号绝不注入**（遵守历史 Q4）；
   - 过滤 `externalRequirement===true` 且无合法数字 modId 的外链条目（不编造 ID，遵守 Q5）；
   - 纯函数、零网络、不改入参。
4. `src/services/nexusApi.ts` 新增 `fetchGraphqlMod(modId, gameId, apiKey): Promise<GraphqlModPayload | null>`（永不抛错，见 §3.3）。
5. `src/services/modParser.ts`：`buildParsedMod` 增加**可选第 5 参** `graphql?: GraphqlModPayload | null`（向后兼容 3/4 参调用）：
   - 若传入且为对象，`structuredPrerequisites = mergePrerequisites(graphql.modRequirements?.nexusRequirements?.nodes ?? [], extractPrecisePrerequisites(description), graphql.tags?.map(t=>t.name) ?? [])`；
   - 否则 `structuredPrerequisites = undefined`（UI 走原 description 逻辑，零回归）。
6. `src/hooks/useAppState.tsx`：`resolveMods`（约 470-478 行）与 `redownload` 重解析分支（约 606-611 行）在拿到 `meta` 后取 `meta.game_id`，并发请求 `fetchFiles` / `fetchModImages` / `fetchGraphqlMod`，并把 payload 传入 `buildParsedMod` 第 5 参。
7. `src/components/ModCard.tsx`：`precise` 改为优先结构化数据：
   `const precise = useMemo(() => Array.isArray(mod.structuredPrerequisites) ? mod.structuredPrerequisites : extractPrecisePrerequisites(mod.meta.description ?? '', PREREQUISITE_DB), [mod.structuredPrerequisites, mod.meta.description])`。
   - `PrerequisiteList` 组件**无需改动**（已渲染 `item.name`、`item.modId`、`item.note`、`item.url`）。

### 需求 C（P0）—— 多图根因修复（合法请求 + 数据源降级说明）

改动：

1. `src/config/index.ts`：`APP_CONFIG` 新增 `gameId: 1303`（**仅兜底常量**，动态优先取 `meta.game_id`）；`images` 配置不变（`enabled:true` 熔断开关保留）。
2. `src/services/nexusApi.ts`：
   - 新增通用 `graphqlRequest<T>(query, variables, apiKey): Promise<T | null>`：POST、`apikey` 仅 header、`Content-Type: application/json`、AbortController 超时（复用 `images` 超时口径）、任何异常 `catch → null`；
   - `fetchModImages` 增加**可选第 3 参** `gameId: number = APP_CONFIG.gameId`（向后兼容 2 参调用），改用合法 query（§3.5）；解析 `data.mod.pictureUrl || thumbnailLargeUrl || thumbnailUrl` → **最多 1 张** `ModImage`；保留 `enabled` 短路、非法参数校验、URL `^https?://` 校验、去重、`maxImages` 截断、全程 `catch → []`；
   - 删除 v7 的 `gameDomain` / `modImages` 错误字符串。
3. `src/services/modParser.ts`：图片兜底逻辑不变（`providedImages.length ? providedImages : [{url: picture_url}]`），新 query 返回单图即可正常展示。

### 需求 D —— 工作区卡片排版（截图 2）

**现状**：`LocalModCard.tsx` 顶行「勾选 + 名称 + 右侧文件信息」(109-112 行)，次行左侧「翻译名称」按钮 (115-127 行)。

**新布局**（结构建议，Tailwind class 要点）：

```
<article class="app-card p-4">
  ├─ 顶行 <div class="flex flex-wrap items-start gap-2">
  │    ├─ <label class="tap-target shrink-0 …">打包</label>
  │    ├─ 名称按钮 <button class="tap-target min-w-0 flex-1 text-left …">（line-clamp-2；译文/原名同现逻辑不变）
  │    └─ 右列 <div class="ml-auto flex shrink-0 flex-col items-end gap-1 text-right">
  │         ├─ 翻译名称按钮 <button class="chip tap-target …">（原 115-127 行整体上移至此）
  │         ├─ 文件信息 <div class="text-[11px] leading-relaxed text-[var(--app-muted)]">
  │         │    {fileCount} 个文件 · {formatFileSize(totalSize/1024)} · 目录 {rootFolder || cloudFolderName || '—'}
  │         └─ 模组 ID <button class="tap-target text-[11px] text-brand-500 …" onClick={()=>openModPage(primaryModId)}>
  │              ID {primaryModId} ↗   （primaryModId===null → 显示「ID —」且不可点）
  ├─ 状态行（两态 chip + 检测中）— 不变
  ├─ 温和降级注记 — 不变
  └─ 操作行（更新检测 / 打开 N 网 / 移除）— 不变
</article>
```

要点：① 翻译按钮移到右侧；② 文件信息与模组 ID 置于按钮下方、右对齐；③ 模组 ID 用 `primaryModId`，点击 `openModPage` 打开 N 网；④ 保持浅色田园风（`app-card` / `chip` / `text-brand-500` / CSS 变量），iOS 触控 `.tap-target` ≥44px，`min-w-0` 防溢出，窄屏 `flex-wrap` 折行；⑤ 状态行/操作行一字不动；⑥ `statusMeta`/`syncMeta` 的 `??` 兜底（v7 白屏修复）保留。

### 需求 E（P0）—— 版本检测改为「跟 N 网 GraphQL 比对」

**根因**：`detectModUpdate` 只用 v1 `files.json` 的 `pickLatestFile`（优先 `is_primary`），而 1915 Content Patcher 的最新 2.9.1 是非 primary 的更新文件，主文件仍是 2.9.0 → 漏检。**用户明确：跟 N 网比对，不是 GitHub**。

改动：

1. `src/services/updateService.ts` 新增：
   - `fetchLatestVersionViaGraphql(modId, gameId, apiKey): Promise<string | null>`：复用 `nexusApi.fetchGraphqlMod` 的 `version`（`Mod.version` 即最新版本号）；异常/缺字段 → `null`，绝不抛；
   - `findFileByVersion(files, version): ModFile | null`（纯函数）：按去 `v` 前缀、trim 后版本号相等匹配，供 `uploadedAt` / `fileId` 回填。
2. `detectModUpdate` 改为**双源**：
   - 对每个 `modId` 并发 `fetchFiles` 与 `fetchLatestVersionViaGraphql(modId, gameId, apiKey)`；
   - GraphQL 命中（非空 version）→ 构造 `UpdateInfo{ modId, version, uploadedAt: findFileByVersion(...)?.uploaded_at ?? '', fileId: ...?.file_id ?? 0 }`；
   - GraphQL 失败 → 回退原 `pickLatestFile(files)` 逻辑；
   - 全部失败才 `failedIds` → 温和降级；`decideUpdateStatus` **两态逻辑不变**。
   - 关键：`uploadedAt=''` 时 `compareVersions('2.9.0','2.9.1') === -1` → `outdated`（不依赖上传时间）。
3. `gameId` 解析：`localMod.gameId ?? APP_CONFIG.gameId`（`LocalMod` 新增可选 `gameId?: number`，`normalizeLocalMod` 透传合法值）；`detectModUpdate` 增加**可选第 3 参** `gameId: number = APP_CONFIG.gameId`，签名向后兼容。
4. `src/hooks/useAppState.tsx`：`checkOneUpdate` / `detectAllUpdates` 调用点无需强制改（默认参数生效），仅在需要按本地模组映射时透传 `mod.gameId`。

### 需求 F —— 明确结论

`§1.3` 已给出技术结论；**UI 不新增登录入口**，代码零改动，仅在本设计文档记录。

### 约束守护（全程不破坏）

- 非 Premium 绝不调用 `download_link.json`：`getDownloadLink` / `buildDownloadPlan` 守卫**零改动**；
- 纯函数优先放 `utils/` / `services/`，组件保持薄；
- 向后兼容：所有现有导出保留；`ParsedMod` 新字段可选；`extractAboutModDescription` / `buildParsedMod` / `extractPrecisePrerequisites` / `detectModUpdate` / `decideUpdateStatus` 签名不变（仅加可选参）；
- GraphQL 请求异常一律 `catch` 回退（`null` / `[]`），绝不让主流程崩溃；`enabled` 开关保留；
- 密钥仅走 header，不进 URL / 日志；不引入任何新依赖。

---

## 3. 数据结构与接口

### 3.1 新增/修改类型（`src/types/nexus.ts`）

```ts
/** v2 GraphQL ModRequirement（ID 标量按字符串处理，避免精度/类型问题） */
export interface NexusGraphqlRequirement {
  id: string;
  modId: string;
  modName: string;
  notes: string | null;
  url: string;
  externalRequirement: boolean;
  gameId: string;
}

/** v2 GraphQL Mod 查询的裁剪载荷（只取本应用需要的字段） */
export interface GraphqlModPayload {
  modId: string;
  version: string | null;
  summary: string | null;
  pictureUrl: string | null;
  thumbnailUrl: string | null;
  thumbnailLargeUrl: string | null;
  tags: Array<{ name: string }>;
  modRequirements: {
    nexusRequirements: {
      totalCount: number;
      nodesCount: number;
      nodes: NexusGraphqlRequirement[];
    };
  } | null;
}
```

`src/types/domain.ts`：
```ts
export interface PrecisePrerequisite {
  modId: number;
  name: string;
  url: string;
  note?: string;
  source: 'knowledge' | 'requirement-id' | 'graphql'; // ← 追加 'graphql'，旧值保留
}
export interface ParsedMod {
  /* ...现有字段全部保留... */
  aboutText?: string;                    // ← 新增（需求 A）
  structuredPrerequisites?: PrecisePrerequisite[]; // ← 新增（需求 B）
}
```

`src/types/workspace.ts`：
```ts
export interface LocalMod {
  /* ...现有字段全部保留... */
  gameId?: number; // ← 新增：modId→gameId 映射；缺省用 APP_CONFIG.gameId
}
```

`src/config/index.ts`：
```ts
export const APP_CONFIG = {
  /* ...现有字段全部保留... */
  gameId: 1303, // 星露谷 N 网 gameId；仅兜底，实际优先取 v1 meta.game_id
} as const;
```

### 3.2 函数签名总表

| 函数 | 文件 | TS 签名 | 变更 |
|---|---|---|---|
| `graphqlRequest` | `src/services/nexusApi.ts` | `(query: string, variables: Record<string, unknown>, apiKey: string) => Promise<unknown \| null>` | **新增**，内部复用，异常回 `null` |
| `fetchGraphqlMod` | `src/services/nexusApi.ts` | `(modId: number, gameId: number, apiKey: string) => Promise<GraphqlModPayload \| null>` | **新增**，永不抛 |
| `fetchModImages` | `src/services/nexusApi.ts` | `(modId: number, apiKey: string, gameId?: number) => Promise<ModImage[]>` | **改**：加可选第 3 参、修 query、单图 |
| `fetchLatestVersionViaGraphql` | `src/services/updateService.ts` | `(modId: number, gameId: number, apiKey: string) => Promise<string \| null>` | **新增** |
| `findFileByVersion` | `src/services/updateService.ts` | `(files: ModFile[], version: string) => ModFile \| null` | **新增**纯函数 |
| `detectModUpdate` | `src/services/updateService.ts` | `(localMod: LocalMod, apiKey: string, gameId?: number) => Promise<UpdateDetectionResult>` | **加可选第 3 参** |
| `mergePrerequisites` | `src/utils/precisePrerequisites.ts` | `(graphqlReqs: readonly NexusGraphqlRequirement[], descriptionReqs: readonly PrecisePrerequisite[], tags: readonly string[]) => PrecisePrerequisite[]` | **新增**纯函数 |
| `buildParsedMod` | `src/services/modParser.ts` | `(modId: number, meta: Mod, files: ModFile[], images?: ModImage[], graphql?: GraphqlModPayload \| null) => ParsedMod` | **加可选第 5 参** |
| `resolveGameId`（可选小工具） | `src/config/index.ts` | `(value: unknown) => number` | 非法/缺失 → `APP_CONFIG.gameId` |

### 3.3 关键纯函数契约

`mergePrerequisites`（`src/utils/precisePrerequisites.ts`）：
1. 输入均做 `Array.isArray` 守卫；`graphqlReqs` 项的 `modId` 经 `Number()` + `Number.isSafeInteger` + `>0` 校验；
2. `seen: Set<number>` 按 modId 去重保序；GraphQL 条目先入列，`source:'graphql'`，`name = modName.trim() || 知识库名 || '模组 {id}'`，`note = notes?.trim() || 知识库 note`；
3. `descriptionReqs` 后入列，仅在 `!seen` 时追加（`source` 原样保留）；
4. 需求 B 的 SMAPI 信号：① `tags` 中 `strictAliasHit(tag,['smapi'])`；② `graphqlReqs` 有 `modId===2400` 或 `modName` 含 `smapi`；③ `descriptionReqs` 有 2400。命中任一 → 确保 2400 条目存在且 `name` 规范为 `SMAPI - Stardew Modding API`；无信号不注入；
5. `externalRequirement===true` 且无合法 modId → 跳过；
6. 零网络、零副作用、不改入参。

`fetchLatestVersionViaGraphql`：`fetchGraphqlMod` 命中 → `typeof version === 'string' && version.trim() ? version.trim() : null`；任何异常 → `null`。

### 3.4 精确 GraphQL query 字符串

**（B/E 共用）Mod 详情**：
```graphql
query ModDetails($modId: ID!, $gameId: ID!) {
  mod(modId: $modId, gameId: $gameId) {
    modId
    name
    version
    summary
    pictureUrl
    thumbnailUrl
    thumbnailLargeUrl
    tags { name }
    modRequirements {
      nexusRequirements {
        totalCount
        nodesCount
        nodes { modId modName notes url externalRequirement }
      }
    }
  }
}
```
`variables = { modId: String(modId), gameId: String(gameId) }`（ID 标量用字符串序列化，浏览器安全）。

**（C）图片 —— 修正版**：
```graphql
query ModImages($modId: ID!, $gameId: ID!) {
  mod(modId: $modId, gameId: $gameId) {
    modId
    pictureUrl
    thumbnailLargeUrl
    thumbnailUrl
  }
}
```
响应解析：`const m = payload?.data?.mod; const url = m?.pictureUrl || m?.thumbnailLargeUrl || m?.thumbnailUrl; url && /^https?:\/\//i.test(url) ? [{url}] : []`。

### 3.5 类图（Mermaid）

```mermaid
classDiagram
    class ParsedMod {
        +number modId
        +Mod meta
        +string fullDescription
        +string aboutText
        +string aboutModDescription
        +PrecisePrerequisite[] structuredPrerequisites
        +ModImage[] images
    }
    class PrecisePrerequisite {
        +number modId
        +string name
        +string url
        +string note
        +source knowledge|requirement-id|graphql
    }
    class GraphqlModPayload {
        +string version
        +string summary
        +string pictureUrl
        +string thumbnailLargeUrl
        +Tag[] tags
        +ModRequirements modRequirements
    }
    class NexusGraphqlRequirement {
        +string modId
        +string modName
        +string notes
        +boolean externalRequirement
    }
    class NexusApi {
        <<service>>
        +graphqlRequest(query, variables, key) Promise~unknown~
        +fetchGraphqlMod(id, gameId, key) Promise~GraphqlModPayload~
        +fetchModImages(id, key, gameId?) Promise~ModImage[]~
    }
    class PrecisePrerequisites {
        <<module utils>>
        +mergePrerequisites(gqlReqs, descReqs, tags) PrecisePrerequisite[]
        +extractPrecisePrerequisites(description, db?) PrecisePrerequisite[]
    }
    class ModParser {
        <<service>>
        +buildParsedMod(id, meta, files, images?, graphql?) ParsedMod
    }
    class UpdateService {
        <<service>>
        +fetchLatestVersionViaGraphql(id, gameId, key) Promise~string~
        +findFileByVersion(files, version) ModFile
        +detectModUpdate(local, key, gameId?) Promise~UpdateDetectionResult~
        +decideUpdateStatus(local, latest, failedIds) UpdateDetectionResult
    }
    class ModCard {
        <<component>>
        -aboutText
        -precise
        +handleOnlineTranslate() void
    }
    class LocalModCard {
        <<component>>
        -primaryModId
        +openModPage(id) void
    }
    GraphqlModPayload "1" o-- "0..*" NexusGraphqlRequirement : nodes
    ParsedMod "1" o-- "0..*" PrecisePrerequisite : structuredPrerequisites
    NexusApi ..> GraphqlModPayload : returns
    ModParser ..> NexusApi : graphql payload in
    ModParser ..> PrecisePrerequisites : merge
    ModParser ..> ParsedMod : builds
    UpdateService ..> NexusApi : version via graphql
    UpdateService ..> LocalModCard : result chips
    ModCard --> ParsedMod : renders
    ModCard --> PrecisePrerequisites : precise source
    LocalModCard --> ParsedMod : n/a
```

### 3.6 时序图（Mermaid）

```mermaid
sequenceDiagram
    participant U as 用户
    participant App as useAppState
    participant API as nexusApi
    participant MP as modParser
    participant PP as precisePrerequisites
    participant MC as ModCard
    participant UP as updateService
    participant LC as LocalModCard

    Note over U,MC: A/B/C 识别模组（下载页）
    U->>App: 输入 modId → resolveMods
    App->>API: fetchModInfo(id, key)
    API-->>App: meta(含 game_id / summary)
    App->>API: Promise.all(fetchFiles, fetchModImages(id,key,meta.game_id), fetchGraphqlMod(id,meta.game_id,key))
    API-->>App: files / images(单图) / graphqlPayload
    App->>MP: buildParsedMod(id, meta, files, images, graphqlPayload)
    MP->>MP: aboutText = stripBBCode(summary) || extractAbout() || full
    MP->>PP: mergePrerequisites(gql.nodes, extractPrecise(desc), tags)
    PP-->>MP: PrecisePrerequisite[]（含条件 SMAPI）
    MP-->>App: ParsedMod(+aboutText,+structuredPrerequisites)
    App->>MC: render
    MC->>MC: 说明/翻译源 = aboutText；precise = structuredPrerequisites
    MC->>API: 在线翻译（MyMemory，source=aboutText）

    Note over U,LC: E 版本检测（工作区）
    U->>LC: 点「更新检测」
    LC->>App: checkOneUpdate(localId)
    App->>UP: detectModUpdate(local, key, local.gameId ?? 1303)
    par 并发
      UP->>API: fetchFiles(modId, key)
      API-->>UP: files.json
    and
      UP->>API: fetchLatestVersionViaGraphql → fetchGraphqlMod(modId, gameId, key)
      API-->>UP: version (2.9.1)
    end
    UP->>UP: findFileByVersion → uploadedAt/fileId
    UP->>UP: decideUpdateStatus(2.9.0 vs 2.9.1) → outdated
    UP-->>App: UpdateDetectionResult
    App->>LC: APPLY_UPDATE_RESULT → chip「有新版本 v2.9.1」
    LC->>LC: 点击 ID 区域 → openModPage(primaryModId)
```

---

## 4. 新增/修改文件清单（精确相对路径）

| 文件 | 动作 | 对应需求 |
|---|---|---|
| `docs/DESIGN-v8.md` | **新增** | 全部（本文档） |
| `docs/class-diagram-v8.mermaid` | **新增** | 类图源码 |
| `docs/sequence-diagram-v8.mermaid` | **新增** | 时序图源码 |
| `src/config/index.ts` | 改（`APP_CONFIG.gameId`；可选 `resolveGameId`） | C, E |
| `src/types/nexus.ts` | 改（`NexusGraphqlRequirement`、`GraphqlModPayload`） | B, E |
| `src/types/domain.ts` | 改（`ParsedMod.aboutText?` / `structuredPrerequisites?`；`source` 加 `'graphql'`） | A, B |
| `src/types/workspace.ts` | 改（`LocalMod.gameId?`） | E |
| `src/services/nexusApi.ts` | 改（`graphqlRequest`、`fetchGraphqlMod`、`fetchModImages` 修正） | B, C, E |
| `src/services/modParser.ts` | 改（`aboutText` 计算、`structuredPrerequisites`、第 5 参） | A, B |
| `src/utils/precisePrerequisites.ts` | 改（+`mergePrerequisites`） | B |
| `src/services/updateService.ts` | 改（+`fetchLatestVersionViaGraphql` / `findFileByVersion`，`detectModUpdate` 双源） | E |
| `src/utils/normalizeLocalMod.ts` | 改（`gameId` 合法值透传） | E |
| `src/hooks/useAppState.tsx` | 改（`resolveMods` / `redownload` 并发取 GraphQL 并传第 5 参） | B |
| `src/components/ModCard.tsx` | 改（`aboutText` 说明/翻译源、`precise` 优先结构化） | A, B |
| `src/components/workspace/LocalModCard.tsx` | 改（布局 D、ID 展示可点） | D |
| `tests/v8.test.ts` | **新增**（纯函数单测） | A, B, C, E |
| `tests/v8-integration.test.ts` | **新增**（数据链路 + 组件） | A, B, C, D, E |

> **不改动**：`PrerequisiteList.tsx`（已满足渲染）、`aboutMod.ts`（`extractAboutModDescription` 保留原样作为兜底）、`version.ts`（`compareVersions` 已能比较 2.9.0<2.9.1）、`decideUpdateStatus` 两态逻辑、`translationService.ts`、`downloadService.ts`、`download_link.json` 守卫、v1~v7 全部文档与测试、依赖声明（**零新增依赖**）。

---

## 5. 有序任务列表（含依赖，供工程师直接实现）

> 本轮为增量迭代，**零新增依赖、入口文件无需改动**；T01 承担「配置 + 数据契约」基础设施角色（对应通用规范中的「项目基础设施」任务）。

| Task ID | 名称 | 涉及文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 基础设施与数据契约（配置 + 类型 + 归一化） | `src/config/index.ts`、`src/types/nexus.ts`、`src/types/domain.ts`、`src/types/workspace.ts`、`src/utils/normalizeLocalMod.ts` | — | **P0** |
| **T02** | GraphQL 服务与领域纯函数（A/B/C 底座） | `src/services/nexusApi.ts`、`src/utils/precisePrerequisites.ts`、`src/services/modParser.ts` | T01 | **P0** |
| **T03** | 版本检测修复（E，N 网 GraphQL 主源 + files 兜底） | `src/services/updateService.ts`、`src/hooks/useAppState.tsx`（`checkOneUpdate` / `detectAllUpdates` 透传 `gameId`） | T01, T02 | **P0** |
| **T04** | UI 接入（A/B 卡片 + D 工作区排版） | `src/components/ModCard.tsx`、`src/components/workspace/LocalModCard.tsx`、`src/hooks/useAppState.tsx`（`resolveMods` / `redownload` 并发取 GraphQL） | T02 | P1 |
| **T05** | 测试与回归（v8 单测 + 集成 + 全量） | `tests/v8.test.ts`(新)、`tests/v8-integration.test.ts`(新)、必要时 `tests/fixtures.ts` 补充 | T01, T02, T03, T04 | **P1** |

依赖图：

```mermaid
graph LR
    T01[T01 基础设施与契约 P0] --> T02[T02 GraphQL服务+纯函数 P0]
    T02 --> T03[T03 版本检测修复 P0]
    T02 --> T04[T04 UI接入 P1]
    T01 --> T04
    T03 --> T05[T05 测试与回归 P1]
    T04 --> T05
    T02 --> T05
```

分工建议：T01 先行；T02 在 T01 类型就位后开工；T03（服务层）与 T04（UI 层）在 T02 完成后可并行；T05 收尾跑全量 372+ 新测。T04 中 `useAppState` 与 T03 同文件，注意由同一工程师协调或按函数粒度拆分改动，避免冲突。

---

## 6. 测试用例要点

### 需求 A（aboutText）
- `buildParsedMod` 中 `meta.summary='A recolor of Tanga Forest Buildings featuring dark wood, deep sage green accents, and seasonal decor. Affects most buildings. Comes in either CP or AT version.'`，`description` 含多章节 → `aboutText === 该 summary 的 stripBBCode 结果`（**25144 场景**）；
- `meta.summary=''` → 回退 `extractAboutModDescription(description)`；`description` 也无 About → 回退 `fullDescription`；
- `aboutModDescription` / `fullDescription` 字段仍存在且值不变（向后兼容断言）；
- `ModCard` 集成：说明区 DOM 文本为 `aboutText`；spy `translateText`，点「在线翻译」断言 `source === mod.aboutText`。

### 需求 B（25144 Content Patcher 前置 + SMAPI）
- `mergePrerequisites`：
  - `graphqlReqs=[{modId:'1915',modName:'Content Patcher',notes:'Only for CP 1.6',externalRequirement:false}]`，`tags=['SMAPI','Content Patcher','Version 1.6 Compatible']` → 结果含 1915（名 `Content Patcher`，note `Only for CP 1.6`，`source:'graphql'`）与 2400（名 `SMAPI - Stardew Modding API`）；
  - 同 modId 同时出现在 GraphQL 与 description → 只 1 条，GraphQL 名称/备注优先；
  - `tags=[]` 且 `graphqlReqs=[]` 且 `descriptionReqs=[]` → **不含 2400**（Q4 无条件注入回归）；
  - `tags=['smapi']` 但无 reqs → 仍补 2400；
  - `externalRequirement=true` 且 modId 非数字 → 跳过，不产生条目；
  - 纯函数：不改入参、spy `fetch` 断言未调用。
- `buildParsedMod(..., graphqlPayload)` → `structuredPrerequisites` 含 1915 + 2400；不传第 5 参 → 字段为 `undefined`，`ModCard` 走原 `extractPrecisePrerequisites`（零回归）。
- `PrerequisiteList` 渲染：每条含 `ID 1915` / `Only for CP 1.6`，链接为 `apiPath.modPage(1915)`。

### 需求 C（多图修复）
- stub `fetch`：断言 body.query 含 `mod(modId: $modId, gameId: $gameId)`，**不含** `gameDomain` / `modImages`；`variables.gameId === '1303'`（由 `meta.game_id` 传入）；
- 响应 `data.mod.pictureUrl` 有值 → `fetchModImages` 返回 `[{url}]`；仅 `thumbnailLargeUrl` 有值 → 用其兜底；
- `enabled=false` → `[]` 且 `fetch` 未调用；HTTP 401 / GraphQL `errors` / `data.mod=null` / 非 http URL / 网络异常 → 全部 `[]`（不抛）；
- 3 参调用 `fetchModImages(id, key, 4567)` → `variables.gameId==='4567'`；2 参调用走 `APP_CONFIG.gameId`；
- `ModImageGallery` 单图状态：无箭头、无计数；多图能力（旧 fixtures 3 张）仍可翻页（组件未改，回归）。

### 需求 D（工作区排版）
- jsdom `createRoot` + `act` 渲染 `LocalModCard`（沿用 v7-integration 的 mount 方式）：
  - 「翻译名称」按钮位于右列，且在「文件信息」与「ID 列出」之前（DOM 顺序断言）；
  - `mod.nexusModIds=[1915]` → 文本 `ID 1915` 存在；点击该按钮 → `window.open` spy 收到 `apiPath.modPage(1915)`；
  - `nexusModIds=[]` → 显示 `ID —` 且无点击跳转；
  - 状态行两态 chip 与操作行按钮仍存在（回归 v7 白屏兜底）。

### 需求 E（2.9.0 vs 2.9.1 必须判 outdated）
- **核心用例**：`localMod.version='2.9.0'`，`files.json` 中 primary 文件 `2.9.0`（`uploaded_at` 更新）、非 primary 更新文件 `2.9.1`；GraphQL `version='2.9.1'` → `detectModUpdate` 结果 `status==='outdated'`、`updateInfo.version==='2.9.1'`（`uploadedAt===''` 亦可，靠版本号比较）；
- GraphQL 失败（`null`）→ 回退 `pickLatestFile` 原逻辑（若 primary 仍 2.9.0 则 `latest`，记录此已知边界）；
- `findFileByVersion(files,'v2.9.1')` 命中 `2.9.1` 文件并返回其 `uploaded_at` / `file_id`；未命中返回 `null`；
- `compareVersions('2.9.0','2.9.1')===-1`、`decideUpdateStatus` 两态不变（直接单测）；
- `gameId` 透传：`localMod.gameId=1303` / 缺省 → `fetchGraphqlMod` 收到 `1303`；
- GraphQL `errors` / 401 / 网络异常 → `fetchLatestVersionViaGraphql` 返回 `null`，主流程不崩。

### 全量回归
- `npm test` 372 + v8 新测全绿；`npm run typecheck` / `npm run build` 通过；
- grep 断言：无 `download_link.json` 新增调用、无 `iOS 翻译引导`文案、apikey 不在 URL query、无 `gameDomain` / `modImages` 残留字符串；
- 所有 v1~v7 导出函数/字段仍存在且旧行为不变。

---

## 7. 待明确事项

| 编号 | 事项 | 建议/默认 |
|---|---|---|
| **O1** | 需求 C 多图降级（N 网 GraphQL 无 mod 级图片数组，**只能显示 1 张**） | 默认接受降级（§1.2 证据充分）。若产品坚持多图，需另找数据源（如第三方镜像/官方未来支持），本轮不做。请产品确认。 |
| **O2** | `meta.game_id` 与 `APP_CONFIG.gameId` 不一致时 | 默认动态优先 `meta.game_id`，仅 meta 缺失/非法时用 `1303` 兜底。星露谷固定 1303，正常情况下一致。 |
| **O3** | GraphQL `ID!` 变量序列化 | 默认 `String(id)`（浏览器安全、避免大整数精度）。已确认服务端接受字符串形式的 ID。 |
| **O4** | `GraphqlModPayload.version` 与 `files.json` 最新文件版本不一致时的取舍 | 默认 GraphQL 优先（需求 E 明确），files 仅补 `uploadedAt` / `fileId`。 |
| **O5** | `LocalMod.gameId` 的持久化来源 | 默认新增为可选字段，读时归一化透传；现有本地库无此字段则回退常量。若未来支持多游戏，需补录入映射逻辑。 |
| **O6** | 需求 B 的 SMAPI 注入时机 | 默认仅在 tags / GraphQL requirements / description 命中时补（遵守 Q4）；不无条件注入。截图 2 的 tags 含 SMAPI，可命中。 |
| **O7** | GraphQL 请求配额/频率 | 本轮每 mod 每解析增加 1 次 GraphQL 请求；暂无缓存。若量大可后续加内存缓存（TTL 复用 `update.cacheTtlMs`），本轮不引入。 |

---

> 附：类图与时序图源码同步存于 `docs/class-diagram-v8.mermaid` 与 `docs/sequence-diagram-v8.mermaid`。
