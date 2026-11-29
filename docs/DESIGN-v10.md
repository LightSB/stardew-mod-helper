# 星露谷模组下载助手 · 增量架构设计与任务分解 v10

> 作者：高见远（Gao，Architect）
> 基线：v9（代码内已含自动翻译 / 图片减法 / 工作区卡片重排；**425 测试全绿**；GraphQL v2 已通；IndexedDB schema v4）
> 本版范围：需求 A（P0 前置误抽修复）+ B（下载页中文汉化跳转）+ C（工作区卡片原文件夹名与重排）+ D（本地库 8 按钮合并菜单）
> 性质：**增量设计，只写设计不写实现代码**；严格向后兼容（不删任何现有导出函数/字段/测试；`graphqlRequest` / `fetchGraphqlMod` / `extractPrecisePrerequisites` / `mergePrerequisites` 签名不变，可加可选参）。
> 技术栈不变：Vite + React 18 + TS + Tailwind + vite-plugin-pwa；Vitest + jsdom；**零新增依赖**。

---

## 1. 调研结论

### 1.1 前置误抽根因（需求 A）—— 一处注入点，两处改动点

主理人定位「5044 / 41768 是正文误抽、非真实前置」结论正确。架构师进一步核对源码，明确**误抽 ID 进入展示的确切注入点**（这决定了修复不能只改 UI）：

| 环节 | 现状代码 | 结论 |
|---|---|---|
| 数据层 | `src/services/modParser.ts:215-222`：`structuredPrerequisites = mergePrerequisites(graphql.nodes, extractPrecisePrerequisites(description), tags)` | **误抽入口**：`mergePrerequisites` 第二参把 description 的 5044/41768 合并进了 `structuredPrerequisites` |
| UI 层 | `src/components/ModCard.tsx:42-48`：`precise = Array.isArray(structuredPrerequisites) ? structuredPrerequisites : extract(...)` | 直接消费被污染的 `structuredPrerequisites`；且空数组 `[]` 时 `Array.isArray===true`，**不会回退**（边界缺陷） |

因此 5450 链路实际是：GraphQL `nodes=[1915,2400]` → `mergePrerequisites` 把 `extract(description)=[5044,41768]` 追加 → `structuredPrerequisites=[1915,2400,5044,41768]` → ModCard 显示 4 项。

**权威源确认**：GraphQL `modRequirements.nexusRequirements.nodes`（经 `mergePrerequisites` 从 nodes 生成）与 N 网页面的 Requirements 表格一致，5450 只有 `Content Patcher(1915)` 与 `SMAPI(2400)`；description 正文里 "combines my … mod …" 之类文字里的 ID 不是前置。

**修复策略（主方案，两处缺一不可）**：

1. **数据净化**（`modParser.ts`）：`buildParsedMod` 生成 `structuredPrerequisites` 时，`mergePrerequisites` 的 `descriptionReqs` 参数**传 `[]`**，使结构化数据只来自 GraphQL nodes + tags 驱动的 SMAPI 条件注入。不改 `mergePrerequisites` 本身（v8 测试 B-1~B-7 依赖其合并能力，必须保留）。
2. **UI 唯一源 + 空数组回退**（`ModCard.tsx`）：`precise` 改为「`structuredPrerequisites` 为**非空数组**时作为唯一源，否则回退 `extractPrecisePrerequisites(description)`」。

> 备选增强（**本轮不采用**）：在 `mergePrerequisites` 内过滤非 Requirements 段落 ID。理由：GraphQL 数据本就干净，主方案已彻底阻断误抽，改 `mergePrerequisites` 会牵动 v8 测试与通用契约，得不偿失。记录在 §7 供后续取舍。

### 1.2 `mods` 搜索可行性（需求 B）—— 确凿事实，直接采信

| 项 | 事实 |
|---|---|
| 端点 | `POST APP_CONFIG.images.v2BaseUrl`（`https://api.nexusmods.com/v2/graphql`），复用 `graphqlRequest<T>` |
| 鉴权 | `apikey` 仅走 header；CORS `access-control-allow-origin: *`，PWA 可直连；**密钥不进 URL / 不进日志** |
| 搜索入口 | `mods(filter: { gameId: [{ value: "1303" }], name: [{ value: "…" }] }, count: N)`，实测语法校验通过 |
| filter 类型 | `ModsFilter`；`gameId` / `name` / `languageName` / `nameStemmed` / `tag` / `categoryName` 均为 `[BaseFilterValue]`；`BaseFilterValue.value` 必为 String；`name` 另支持 wildcard 比较符 |
| 返回 | `ModPage`：`nodes` + `totalCount` |
| `nodes` 可用字段 | `modId`、`name`、`summary`、`version`、`createdAt`、`updatedAt`、`author`、`uploader { tagline username }`（星露谷 `gameId=1303`） |
| `sort` | 类型为 LIST，具体枚举未定；**本轮不传 sort**，依赖默认相关性排序（可选增强，见 §7） |
| 关键缺口 | `Mod` 类型**没有** `languageName` / `languages` / `translations` 字段；N 网页面的 Translations 列表是网页端渲染，API 无专属字段 |

**结论**：无法用 API 直接拿「某模组的 Translations 列表」。可行路径 = **按原模组核心名搜索 `mods` + 名称/作者关键词识别汉化模组**（见 §1.3）。主理人实测的 「Seasonal Outfits」→「Seasonal Outfits - Chinese Translation」场景即走此路径。

### 1.3 汉化识别策略（需求 B）

1. **核心名提取**：从 `mod.meta.name` 去掉版本后缀与修饰段。`"Seasonal Outfits - Slightly Cuter Aesthetic"` → `"Seasonal Outfits"`（纯函数 `extractCoreModName`，规则见 §3.3）。
2. **搜索**：`fetchChineseTranslations(coreName, apiKey, gameId)` 用 `mods(filter:{gameId,name}, count:20)` 查候选；异常/非法一律 `catch → []`，永不抛。
3. **识别**（纯函数 `isChineseTranslation`）：候选 `modId !== 原 modId`；且 `name / author / uploader / summary` 拼接文本命中**精确**中文关键词（大小写不敏感）。**刻意不复用** `CHINESE_KEYWORDS`（其含 `cn` / `translation` / `localization` 等宽泛词，会误判 "Translation All" 之类），改用专用 `CHINESE_TRANSLATION_HINTS`。
4. **取最新**（纯函数 `pickLatestTranslation`）：按 `updatedAt || createdAt` 时间戳降序；多结果弹窗也用同一排序函数。
5. **触发时机**：**仅用户点击按钮时查询**，不在识别模组时自动查，避免每次解析多一次网络请求。

---

## 2. 变更清单（需求 A~D 逐条）

### 需求 A（P0）—— 前置只保留结构化源，去掉 5044/41768

改动：

1. `src/services/modParser.ts`（`buildParsedMod`，签名不变）：
   - `structuredPrerequisites` 计算改为：`mergePrerequisites(graphql?.modRequirements?.nexusRequirements?.nodes ?? [], [], tags)` ——**第二参由 `extractPrecisePrerequisites(description)` 改为 `[]`**；
   - 其余逻辑（`aboutText`、图片兜底、`prerequisites` 兼容投影等）一字不动；
   - `graphql` 缺失/为 `null` 时仍 `undefined`，UI 回退路径不变。
2. `src/components/ModCard.tsx`（`precise` 计算，精确改动点）：
   ```ts
   const precise = useMemo(
     () => Array.isArray(mod.structuredPrerequisites) && mod.structuredPrerequisites.length > 0
       ? mod.structuredPrerequisites
       : extractPrecisePrerequisites(mod.meta.description ?? '', PREREQUISITE_DB),
     [mod.structuredPrerequisites, mod.meta.description],
   );
   ```
   - 关键：加 `length > 0`，空数组回退 description（修正当前空数组不回退的缺陷）。
3. `PrerequisiteList.tsx` **不改动**（已渲染 name/modId/note/url）。
4. 效果：5450 → `precise = [1915, 2400]`，5044/41768 消失；Content Patcher + SMAPI 保留。

### 需求 B（P1）—— 下载页「中文汉化模组」跳转按钮

改动：

1. `src/types/nexus.ts`：新增 `GraphqlSearchModNode` / `GraphqlModsPayload`（§3.1）。
2. `src/config/index.ts`：`APP_CONFIG` 新增 `chineseTranslations: { count: 20 }`（搜索上限唯一来源；不删现有字段）。
3. `src/data/chineseKeywords.ts`：新增并导出 `CHINESE_TRANSLATION_HINTS`（精确中文关键词表）。
4. `src/utils/chineseTranslation.ts`（**新增**，纯函数、零网络）：`extractCoreModName`、`isChineseTranslation`、`sortTranslationsByLatest`、`pickLatestTranslation`（§3.3）。
5. `src/services/nexusApi.ts`：新增 `fetchChineseTranslations(modName, apiKey, gameId?)`，复用 `graphqlRequest` + `SEARCH_MODS_QUERY`，`catch → []`（§3.2 / §3.4）。
6. `src/components/ChineseTranslationPicker.tsx`（**新增**）：多结果弹窗，复用 `.modal-mask`，浅色田园风，`.tap-target`，Esc / 点遮罩关闭。
7. `src/components/ModCard.tsx`：
   - 新增局部 state：`translationLoading`、`translationCandidates`、`showTranslationPicker`；
   - 说明标题行内「原文/查看译文」按钮右侧新增「中文汉化 ↗」chip 按钮；
   - `handleFindChineseTranslation`：点击 → 查询 → 0/1/多三分支（§2 交互 + §3.5 时序）。
   - **位置决策**（据截图3）：放「模组说明」标题行右侧、紧随翻译按钮之后（详见下方「按钮位置说明」）。

**按钮位置说明（明确回答）**：截图3红框位于「模组说明」标题行右侧。该行现为 `<div class="mt-2 flex flex-wrap items-center gap-1.5">`，左侧 `模组说明 + 状态小字`（`mr-auto`），右侧是「原文/查看译文」按钮。新增汉化 chip 作为该 flex 的**第二个右侧按钮**，与翻译按钮并排：`flex-wrap` + `gap-1.5` 保证窄屏自动折行，两者不会重叠；语义上「找汉化」与说明/翻译同属说明区，比塞进「需前置」chips 行更合理。若产品坚持放「需前置」chip 行，仅是移动一个 JSX 节点，逻辑零变化（记 §7-O1）。

交互三分支：
- **0 个** → `pushToast('未找到该模组的中文汉化', 'info')`；
- **恰好 1 个** → `pickLatestTranslation` 取该项 → `window.open(apiPath.modPage(Number(id)), '_blank', 'noopener')`；
- **多个** → `sortTranslationsByLatest` 排序后打开 `ChineseTranslationPicker`，每项显示「名称 / modId / 最新发布时间(formatDate)」，点选跳转。

### 需求 C（布局，仅改布局不改功能）—— 工作区卡片加「原文件夹名」并重排

改动（仅 `src/components/workspace/LocalModCard.tsx`）：

- 目标顺序：**名称 + 翻译按钮一行 → 原文件夹名一行 → 文件数/大小一行 → 状态行（含 ID 跳转 chip）→ 操作行**；
- 新增行：`文件夹：{mod.rootFolder || mod.cloudFolderName || '—'}`，浅色小字 `text-[11px] text-[var(--app-muted)]`，长名 `line-clamp-2 break-all`；
- 翻译按钮从元信息区上移到顶行右侧（与名称同行），ID ↗ 按钮移到文件夹行右端（**功能不变**，仅位置）；
- 保持：`statusMeta` / `syncMeta` 的 `??` 白屏兜底、`.tap-target` ≥44px、`min-w-0` 防溢出、`break-all/line-clamp`、浅色田园风；
- **勾选、翻译、检测、跳转、移除、排序逻辑一律不动**（handler 原样绑定）。

### 需求 D（布局）—— 本地库 8 操作按钮合并为菜单

改动：

1. `src/components/workspace/LibraryActionsMenu.tsx`（**新增**）：受控菜单组件，负责主按钮「更多操作 ▾」+ 下拉项 + 外部点击/Esc 关闭 + 状态回显；所有 action 通过 props 回调透传，**不改任何 action 逻辑**。
2. `src/components/workspace/LocalModLibrary.tsx`：
   - 保留 2 个常用按钮外置：**检测全部**、**打包所选**；
   - 其余 6 项收进菜单：排序切换、按 ID 勾选、导出清单（带格式下拉）、GitHub 同步、清空本地库（+ 格式选择内置于菜单项）；
   - `sort` / `showIds` / `showGitHub` / `exportFormat` 及面板显隐状态**保留在父组件**，通过 props 传入菜单（受控），零改动 action 逻辑。
   - `SortMode` 由 `LibraryActionsMenu.tsx` 导出，父组件改为从此处 import（内部 type，非公开导出，不违反兼容）。

**是否抽独立组件的决策：抽 `LibraryActionsMenu.tsx`**。理由：① 父组件已 266 行，8 按钮 + 3 面板开关混杂，抽出降耦合；② 菜单的「外部点击关闭 / Esc 关闭 / aria 语义 / 展开态回显」是自洽逻辑，内聚后便于单测；③ 父组件只透传回调，可确保「不改任何 action 逻辑」。

### 约束守护（全程不破坏）

- 非 Premium 绝不调用 `download_link.json`：`getDownloadLink` / `buildDownloadPlan` 守卫**零改动**；
- 纯函数放 `utils/`、网络放 `services/`、组件保持薄；密钥仅走 header；
- 向后兼容：所有现有导出保留；新字段/函数可选或新增；四个核心函数签名不变；
- GraphQL 异常一律 `catch → []` / `null`，绝不让主流程崩溃；`enabled` 开关、超时、去重等现有保护不动；
- 零新增依赖。

---

## 3. 数据结构与接口

### 3.1 新增类型

`src/types/nexus.ts`（**新增**，均为搜索载荷 DTO）：

```ts
/** v2 GraphQL mods 搜索返回的单个模组节点（ID 标量按 string 处理）。 */
export interface GraphqlSearchModNode {
  modId: string;
  name: string;
  summary: string | null;
  version: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  author: string | null;
  uploader: { tagline: string | null; username: string | null } | null;
}

/** v2 GraphQL mods 查询的裁剪载荷。 */
export interface GraphqlModsPayload {
  mods: {
    nodes: GraphqlSearchModNode[];
    totalCount: number;
  };
}
```

`src/data/chineseKeywords.ts`（**新增导出**）：

```ts
/** 精确中文汉化关键词（大小写不敏感）；不放 'cn'/'translation'/'localization' 单词，避免误判。 */
export const CHINESE_TRANSLATION_HINTS: string[] = [
  'chinese translation', 'simplified chinese', 'chinese',
  '中文', '汉化', '漢化', '简体', '簡體',
  '汉化包', '漢化包', '中文本地化', '中文翻译', 'cn translation',
];
```

其余类型（`ParsedMod` / `LocalMod` / `PrecisePrerequisite` 等）**零改动**——需求 A~D 不需要新领域字段。

### 3.2 函数签名总表

| 函数 | 文件 | TS 签名 | 变更 |
|---|---|---|---|
| `fetchChineseTranslations` | `src/services/nexusApi.ts` | `(modName: string, apiKey: string, gameId?: number) => Promise<GraphqlSearchModNode[]>` | **新增**，永不抛，异常回 `[]` |
| `extractCoreModName` | `src/utils/chineseTranslation.ts` | `(name: string) => string` | **新增**纯函数 |
| `isChineseTranslation` | `src/utils/chineseTranslation.ts` | `(mod: GraphqlSearchModNode, originalModId: number) => boolean` | **新增**纯函数 |
| `sortTranslationsByLatest` | `src/utils/chineseTranslation.ts` | `(list: readonly GraphqlSearchModNode[]) => GraphqlSearchModNode[]` | **新增**纯函数（返回新数组） |
| `pickLatestTranslation` | `src/utils/chineseTranslation.ts` | `(list: readonly GraphqlSearchModNode[]) => GraphqlSearchModNode \| null` | **新增**纯函数 |
| `buildParsedMod` | `src/services/modParser.ts` | `(modId, meta, files, images?, graphql?) => ParsedMod`（签名不变） | **改**：`structuredPrerequisites` 第二参传 `[]` |
| `graphqlRequest` / `fetchGraphqlMod` / `mergePrerequisites` / `extractPrecisePrerequisites` | 原文件 | 签名不变 | **不动** |

### 3.3 关键纯函数契约（`src/utils/chineseTranslation.ts`）

1. **`extractCoreModName(name)`**：
   - `typeof name !== 'string'` → `''`；`trim()`；
   - 去尾部版本/修饰段：按分隔符 ` - ` / ` – ` / `—` / `:` / `（`/`(` 取第一段并 trim（如 `"Seasonal Outfits - Slightly Cuter Aesthetic"` → `"Seasonal Outfits"`）；
   - 去独立版本号 token（`v?\d+(\.\d+)+` / `1.6 Compatible` 等）；
   - 结果为空或长度 < 2 → 回退原 `name.trim()`；零网络、不改入参。
2. **`isChineseTranslation(mod, originalModId)`**：
   - `mod` 非对象 / `Number(mod.modId)` 非安全正整数 → `false`；
   - `Number(mod.modId) === originalModId` → `false`（排除原模组本身）；
   - 拼接 `name + ' ' + author + ' ' + uploader?.tagline + ' ' + uploader?.username + ' ' + summary`，`toLowerCase()` 后对 `CHINESE_TRANSLATION_HINTS` 逐项 `includes`（ASCII 短语大小写不敏感；中文直接包含）；命中任一 → `true`。
3. **`sortTranslationsByLatest(list)`**：`Array.isArray` 守卫；`slice()` 后按 `ts = Date.parse(updatedAt || createdAt || '') || 0` 降序（相等保持原序），返回新数组，不改入参。
4. **`pickLatestTranslation(list)`**：`sortTranslationsByLatest(list)[0] ?? null`。

### 3.4 精确 GraphQL query 字符串

```graphql
query SearchChineseTranslations($filter: ModsFilter, $count: Int) {
  mods(filter: $filter, count: $count) {
    nodes { modId name summary version createdAt updatedAt author uploader { tagline username } }
    totalCount
  }
}
```

- `variables = { filter: { gameId: [{ value: String(gameId) }], name: [{ value: coreName }] }, count: APP_CONFIG.chineseTranslations.count }`；
- `graphqlRequest<GraphqlModsPayload>(SEARCH_MODS_QUERY, variables, apiKey)` 返回 envelope，service 解析 `envelope?.data?.mods?.nodes`，`errors` 非空 / 非数组节点 → `[]`；
- **备选**（若变量化 `$filter: ModsFilter` 报类型错误）：按实测字面量用 `JSON.stringify` 安全转义后拼入 query（核心名来自 N 网数据，转义后无注入风险），逻辑不变。记 §7-O2。
- 不传 `sort`（枚举未定）；ID 标量一律 `String()`。

### 3.5 类图（Mermaid）

```mermaid
classDiagram
    class GraphqlSearchModNode {
        +string modId
        +string name
        +string summary
        +string version
        +string createdAt
        +string updatedAt
        +string author
        +Uploader uploader
    }
    class Uploader {
        +string tagline
        +string username
    }
    class GraphqlModsPayload {
        +ModsPage mods
    }
    class ModsPage {
        +GraphqlSearchModNode[] nodes
        +number totalCount
    }
    class NexusApi {
        <<service>>
        +graphqlRequest(query, variables, key) Promise~unknown~
        +fetchGraphqlMod(id, gameId, key) Promise~GraphqlModPayload~
        +fetchChineseTranslations(name, key, gameId?) Promise~GraphqlSearchModNode[]~
    }
    class ChineseTranslationUtils {
        <<module utils>>
        +extractCoreModName(name) string
        +isChineseTranslation(mod, originalId) boolean
        +sortTranslationsByLatest(list) GraphqlSearchModNode[]
        +pickLatestTranslation(list) GraphqlSearchModNode
    }
    class ModParser {
        <<service>>
        +buildParsedMod(id, meta, files, images?, graphql?) ParsedMod
    }
    class PrecisePrerequisites {
        <<module utils>>
        +mergePrerequisites(gqlReqs, descReqs, tags) PrecisePrerequisite[]
        +extractPrecisePrerequisites(description, db?) PrecisePrerequisite[]
    }
    class ParsedMod {
        +number modId
        +Mod meta
        +PrecisePrerequisite[] structuredPrerequisites
    }
    class ModCard {
        <<component>>
        -precise
        -translationLoading
        -translationCandidates
        -showTranslationPicker
        +handleFindChineseTranslation() void
    }
    class ChineseTranslationPicker {
        <<component>>
        +GraphqlSearchModNode[] items
        +onClose() void
    }
    class LocalModCard {
        <<component>>
        -folderLabel
    }
    class LibraryActionsMenu {
        <<component>>
        -open
        +onToggleSort() void
        +onExport() void
    }
    class LocalModLibrary {
        <<component>>
        -sort
        -showIds
        -showGitHub
        -exportFormat
    }
    GraphqlModsPayload "1" o-- "1" ModsPage : mods
    ModsPage "1" o-- "0..*" GraphqlSearchModNode : nodes
    GraphqlSearchModNode "1" o-- "0..1" Uploader : uploader
    NexusApi ..> GraphqlModsPayload : returns
    ModParser ..> PrecisePrerequisites : merge(descReqs=[])
    ModParser ..> ParsedMod : clean structuredPrerequisites
    ModCard --> ParsedMod : precise = structured if non-empty
    ModCard ..> NexusApi : fetchChineseTranslations on click
    ModCard ..> ChineseTranslationUtils : coreName/filter/pick
    ModCard --> ChineseTranslationPicker : multi-result
    LocalModLibrary --> LibraryActionsMenu : renders
    LocalModLibrary --> LocalModCard : renders
```

### 3.6 时序图（Mermaid）

```mermaid
sequenceDiagram
    participant U as 用户
    participant LP as buildParsedMod/modParser
    participant PP as precisePrerequisites
    participant MC as ModCard
    participant CT as chineseTranslation(utils)
    participant API as nexusApi
    participant PK as ChineseTranslationPicker

    Note over LP,PP: 需求A 识别模组时的数据净化
    LP->>PP: mergePrerequisites(gql.nodes, [], tags)
    PP-->>LP: [1915, 2400]（不含 description 误抽 5044/41768）
    LP->>LP: ParsedMod.structuredPrerequisites = 上述
    MC->>MC: precise = 非空 ? structured : extract(description)

    Note over U,PK: 需求B 点击「中文汉化」
    U->>MC: 点击汉化按钮
    MC->>CT: extractCoreModName(meta.name)
    CT-->>MC: "Seasonal Outfits"
    MC->>API: fetchChineseTranslations(core, apiKey, gameId)
    API->>API: graphqlRequest(POST mods, apikey header, catch→[])
    API-->>MC: nodes[]
    MC->>CT: nodes.filter(isChineseTranslation(., originalModId))
    CT-->>MC: candidates[]
    alt 0 个
        MC->>U: Toast「未找到该模组的中文汉化」
    else 1 个
        MC->>CT: pickLatestTranslation(candidates)
        CT-->>MC: mod
        MC->>U: window.open(modPage(mod.modId))
    else 多个
        MC->>CT: sortTranslationsByLatest(candidates)
        CT-->>MC: sorted[]
        MC->>PK: 弹窗渲染（名称 / modId / 最新发布时间）
        U->>PK: 点选某项
        PK->>U: window.open(modPage(item.modId))
    end
```

---

## 4. 新增/修改文件清单（精确相对路径）

| 文件 | 动作 | 对应需求 |
|---|---|---|
| `docs/DESIGN-v10.md` | **新增** | 全部（本文档） |
| `docs/class-diagram-v10.mermaid` | **新增** | 类图源码 |
| `docs/sequence-diagram-v10.mermaid` | **新增** | 时序图源码 |
| `src/types/nexus.ts` | 改（`GraphqlSearchModNode`、`GraphqlModsPayload`） | B |
| `src/config/index.ts` | 改（`APP_CONFIG.chineseTranslations.count`） | B |
| `src/data/chineseKeywords.ts` | 改（+`CHINESE_TRANSLATION_HINTS`） | B |
| `src/utils/chineseTranslation.ts` | **新增**（4 纯函数） | B |
| `src/services/nexusApi.ts` | 改（+`fetchChineseTranslations` + `SEARCH_MODS_QUERY`） | B |
| `src/services/modParser.ts` | 改（`structuredPrerequisites` 第二参传 `[]`） | A |
| `src/components/ModCard.tsx` | 改（`precise` 非空优先 + 汉化按钮/三分支） | A, B |
| `src/components/ChineseTranslationPicker.tsx` | **新增**（多结果弹窗） | B |
| `src/components/workspace/LocalModCard.tsx` | 改（原文件夹名 + 重排，仅布局） | C |
| `src/components/workspace/LibraryActionsMenu.tsx` | **新增**（合并菜单） | D |
| `src/components/workspace/LocalModLibrary.tsx` | 改（2 外置按钮 + 菜单接入） | D |
| `tests/v10.test.ts` | **新增**（纯函数 + service 单测） | A, B |
| `tests/v10-integration.test.ts` | **新增**（组件 / DOM 交互） | A, B, C, D |
| `tests/fixtures.ts` | 改（必要时补 GraphQL 搜索节点 fixture） | B |

> **不改动**：`graphqlRequest` / `fetchGraphqlMod` / `fetchModImages`、`mergePrerequisites` / `extractPrecisePrerequisites` 本体、`PrerequisiteList.tsx`、`aboutMod.ts`、`translationService.ts`、`downloadService.ts`、`download_link.json` 守卫、`App.tsx` / `main.tsx` 入口、v1~v9 全部文档与测试、依赖声明（**零新增依赖**）。

---

## 5. 有序任务列表（含依赖，供工程师直接实现）

> 本轮增量迭代、零新增依赖、入口无需改动。**T01 承担「数据契约与基础设施」角色**（对应通用规范的首任务）。需求 C/D 为纯布局，在 T01 后即可开工；需求 A/B 的 UI 接入依赖 T02 的服务/纯函数。

| Task ID | 名称 | 涉及文件（≥3） | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 数据契约与基础设施（类型 + 配置 + 关键词） | `src/types/nexus.ts`、`src/config/index.ts`、`src/data/chineseKeywords.ts` | — | **P0** |
| **T02** | 服务与领域纯函数（汉化查询/识别 + 前置数据净化） | `src/services/nexusApi.ts`、`src/utils/chineseTranslation.ts`（新增）、`src/services/modParser.ts` | T01 | **P0** |
| **T03** | UI 接入（A/B 下载页 + C/D 工作区布局） | `src/components/ModCard.tsx`、`src/components/ChineseTranslationPicker.tsx`（新增）、`src/components/workspace/LocalModCard.tsx`、`src/components/workspace/LibraryActionsMenu.tsx`（新增）、`src/components/workspace/LocalModLibrary.tsx` | T01, T02 | P1 |
| **T04** | 测试与回归（v10 单测 + 集成 + 全量 425+） | `tests/v10.test.ts`（新增）、`tests/v10-integration.test.ts`（新增）、`tests/fixtures.ts`（补） | T01, T02, T03 | **P1** |

依赖图：

```mermaid
graph LR
    T01[T01 数据契约与配置 P0] --> T02[T02 服务+纯函数+数据净化 P0]
    T01 --> T03[T03 UI接入 P1]
    T02 --> T03
    T01 --> T04[T04 测试与回归 P1]
    T02 --> T04
    T03 --> T04
```

分工建议：T01 先行；T02 在 T01 类型就位后开工；T03 中**需求 C/D（纯布局）可在 T01 后立即开工**，需求 A/B 的 UI 接入待 T02 服务就位；T04 收尾跑全量 425+ 新测。`ModCard.tsx` 同时承载 A 与 B，由同一工程师按函数粒度一次改完，避免冲突。

---

## 6. 测试用例要点

### 需求 A（前置误抽修复）

- **核心 5450 场景**：`buildParsedMod(5450, meta{ description 含 "combines … 5044 … 41768" }, files, images, payload{ nodes:[1915,2400], tags:['SMAPI','Content Patcher'] })` → `structuredPrerequisites.map(modId) === [1915,2400]`，**不含 5044/41768**（验证数据层净化）；
- `ModCard` 集成：传入上述 `parsed`，`precise` 渲染仅 2 项（1915 + 2400，SMAPI 全称来自条件注入）；
- **空数组回退**：`structuredPrerequisites=[]` 且 description 可抽出 ID → `precise` 走 `extractPrecisePrerequisites(description)`（验证 `length > 0` 修正）；
- **兼容回归**：v8 B-1~B-9 全绿；`mergePrerequisites` 合并 description 的能力保留（B-2/B-7 不改）；不传/传 `null` 第 5 参 → `structuredPrerequisites===undefined`，UI 原样回退。

### 需求 B（中文汉化）

- `extractCoreModName("Seasonal Outfits - Slightly Cuter Aesthetic") === "Seasonal Outfits"`；去 `v1.2.3` / `1.6 Compatible` 后缀；空/短名回退原名；不改入参；
- `isChineseTranslation`：`"Seasonal Outfits - Chinese Translation"` 且 modId≠原 → `true`；原模组本身 → `false`；纯英文 `"Seasonal Outfits - Slightly Cuter Aesthetic"` → `false`；含 `"Translation All"`（无中文词）→ `false`（验证不用宽泛词误判）；大小写 `CHINESE`/`中文` 命中；
- `sortTranslationsByLatest` 按 `updatedAt` 降序、无 `updatedAt` 用 `createdAt`、返回新数组不改入参；`pickLatestTranslation([])===null`；
- `fetchChineseTranslations`：stub `fetch` 断言 `body.query` 含 `mods(filter:`、`variables.filter.name[0].value===coreName`、`variables.filter.gameId[0].value==='1303'`（3 参传自定义 gameId 时断言该值）、`variables.count<=20`；`apikey` 在 `headers` 不在 URL；`errors` 非空 / 401 / 网络异常 / 非法 name / 空 key → `[]`（不抛）；`nodes` 含非法项被过滤；
- **组件交互（jsdom）**：不点按钮时 `fetch` 未被调用；点按钮后 0 结果 → `pushToast('未找到该模组的中文汉化','info')`；1 结果 → `window.open(modPage(id))`；多结果 → 弹窗出现，含每项名称/modId/格式化日期，点选 → `window.open` 对应 modId；Esc / 点遮罩关闭弹窗；按钮在说明标题行（DOM 顺序：翻译按钮后紧跟汉化按钮）。

### 需求 C（工作区卡片布局）

- jsdom 渲染 `LocalModCard`，DOM 顺序断言：名称行 → 「文件夹：…」行 → 文件数/大小行 → 状态行 → 操作行；
- `rootFolder='ContentPatcher…'` → 文本「文件夹：ContentPatcher…」存在；`rootFolder=''` 且 `cloudFolderName='X'` → 「文件夹：X」；两者皆空 → 「文件夹：—」；
- 长文件夹名容器含 `line-clamp-2 break-all` 类；勾选/翻译/检测/跳转/移除按钮 handler 仍触发对应 mock（功能不变）；`statusMeta`/`syncMeta` 兜底仍在（首检前显示「尚未检测」）。

### 需求 D（菜单合并）

- jsdom 渲染 `LocalModLibrary`（或单独 `LibraryActionsMenu`）：「检测全部」「打包所选」仍外置；「更多操作」按钮 `aria-expanded` 初始 false、点击后 true；展开后 5 类菜单项齐全；
- 排序项显示当前态（名称 A–Z / 状态优先）且点击调 `setSort`；按 ID 勾选 / GitHub 同步项回显展开态；导出清单项含 MD/JSON/CSV 格式选择且**不因勾选数禁用**（按原逻辑），点击回调收到正确 `exportFormat`；清空本地库项调 `clearLocalLibrary`；
- 点击菜单外部 → 关闭；`Esc` → 关闭；所有外置/菜单 action 与父组件现有 handler 一一对应（不改逻辑）。

### 全量回归

- `npm test`：425 + v10 新测全绿；`npm run typecheck` / `npm run build` 通过；
- grep 断言：无 `download_link.json` 新增调用、`apikey` 不进 URL query、无新增依赖、`mergePrerequisites` / `graphqlRequest` / `fetchGraphqlMod` / `extractPrecisePrerequisites` 签名未变；v1~v9 导出函数/字段仍存在且旧行为不变。

---

## 7. 待明确事项

| 编号 | 事项 | 建议 / 默认 |
|---|---|---|
| **O1** | 汉化按钮最终位置：说明标题行右侧 vs「需前置」chip 行 | 默认**说明标题行右侧、翻译按钮之后**（§2 决策，语义与截图3一致）。若产品坚持 chip 行，仅移动 JSX 节点，逻辑零变化。 |
| **O2** | `$filter: ModsFilter` 变量化是否服务端接受 | **已实测确认（主理人）**：变量化 query + fake key 返回 "Please provide a valid API Key"（非语法错误），说明服务端接受变量化。直接用 §3.4 变量化实现，无需字面量拼接备选。 |
| **O3** | `sort` 参数（LIST，枚举未定） | 默认不传，依赖默认相关性排序；若产品要按更新时间优先，待实测枚举后追加（可选增强）。 |
| **O4** | 中文关键词精确表边界 | 默认用 `CHINESE_TRANSLATION_HINTS`（不放 `cn`/`translation`/`localization` 单词），避免 "Translation All" 等误判；若漏识别某汉化命名，补词即可，不改函数。 |
| **O5** | `extractCoreModName` 分隔符规则 | 默认按 ` - ` / `–` / `—` / `:` / 括号取第一段；对名称本身含 "-" 且核心名在后的模组可能截断不准——届时按具体模组补规则，不影响主链路。 |
| **O6** | 汉化查询的 gameId 来源 | 默认 `resolveGameId(mod.meta.game_id)`（动态优先、1303 兜底）；与 v8 GraphQL 口径一致。 |
| **O7** | 缓存 / 去重 / 频率 | 默认不引入，用户每次点击查一次（count≤20）；若量大后续加内存缓存（TTL 可复用 `update.cacheTtlMs`），本轮不做。 |
| **O8** | 「备选增强」过滤 `mergePrerequisites` 非 Requirements 段 ID | 默认不采用——主方案已彻底阻断误抽，改通用函数会牵动 v8 测试；仅在产品要求 description 兜底也去噪时再评估。 |
| **O9** | 5450 description 中 5044/41768 的具体段落来源 | 不影响修复（数据层已不消费 description 进结构化）；架构师采信主理人定位，不再深挖。 |

---

> 附：类图与时序图源码同步存于 `docs/class-diagram-v10.mermaid` 与 `docs/sequence-diagram-v10.mermaid`。
