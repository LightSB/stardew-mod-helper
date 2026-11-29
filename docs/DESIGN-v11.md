# 星露谷模组下载助手 · 增量架构设计与任务分解 v11

> 作者：高见远（Gao，Architect）
> 基线：v10 / v10.1 / v10.2（**468 测试全绿**；GraphQL v2 已通；`mods` 搜索已接入但**至今搜不到汉化**）
> 本版范围：需求 A（P0 汉化查询彻底修复）+ 需求 B（更多操作菜单改 iOS 文件 App 风格）
> 性质：**增量设计，只写设计不写实现代码**；严格向后兼容（不删任何现有导出函数/字段/测试；所有现有函数签名不变，仅允许加可选参；`SEARCH_MODS_QUERY` 变量名保持 `$filter`/`$count`）。
> 技术栈不变：Vite + React 18 + TS + Tailwind + vite-plugin-pwa；Vitest + jsdom；**零新增依赖**。
> 事实口径：主理人已亲自实测 GraphQL，本文直接采信，**不再用 fake key 验证语法**（fake key 统一返回 "Please provide a valid API Key" 会跳过语法校验）。

---

## 1. 调研结论

### 1.1 真凶：`WILDCARD` 的 value 加了星号（v10.1 引入，至今未修）

`src/services/nexusApi.ts:332` 现状：

```ts
name: [{ value: `*${keyword.replace(/([*?])/g, '\\$1')}*`, op: 'WILDCARD' }],
```

主理人实测对照：

| `name` 过滤 value | `op` | `totalCount` | 结论 |
|---|---|---|---|
| `*Stardew Valley Expanded*` | WILDCARD | **0** | ❌ v10.1 现状，永远搜不到 |
| `Stardew*` / `%Stardew%` | WILDCARD | 0 | ❌ 前后通配符都无效 |
| `Stardew` | WILDCARD | 870 | ✅ |
| `Stardew Valley Expanded` | WILDCARD + `gameId:1303`, `count:30` | **98** | ✅ 结果含多条 Chinese 模组 |
| `Stardew Valley Expanded` | EQUALS（不写 op） | 1 | 仅原模组 3753，不够用 |

**根因**：该端点 `WILDCARD` 的语义是「value 直接写核心名、服务端自行做词干/子串匹配」，**不是** SQL/LIKE 风格的 `*abc*`。v10.1 把 `*` 当通配符包裹并额外转义 `*`/`?`（v10 测试 B-18 还把错误行为固化了），等于把字面星号发给服务端，匹配数恒为 0。**核心修复 = 去掉星号包裹与转义，value 原样传 trim 后的 keyword，保留 `op:'WILDCARD'`。**

### 1.2 `mods` 搜索端点不需要 API key

- 不带 `apikey` header 直接 POST `https://api.nexusmods.com/v2/graphql`，`{ mods(count:1){ totalCount } }` → `totalCount: 1000484`；
- 主理人追加实测：同一查询**带无效 key → `Please provide a valid API Key`（失败）；不带 key / 空 header → totalCount 98（成功）**。即该端点只要带上一个无效/异常 key 就会失败；
- 决策（覆盖初稿）：保留 `apiKey` 参数与签名（向后兼容，内部忽略），但为**本查询**开一条「不强制 key」路径——`fetchChineseTranslations` 调用 `graphqlRequest(query, vars, '', false)`，**汉化搜索永远不携带用户 apikey**（端点本就不需要，彻底规避用户 key 异常拖垮搜索）。其他 GraphQL 调用（详情/图片）行为完全不变；v10 测试 B-12 的 header 断言同步迁移为「无 apikey」。

### 1.3 目标汉化确实可搜到，但混入补充包——需要「本体汉化优先」打分

`count:100` + `{name:[{value:"Stardew Valley Expanded",op:WILDCARD}], gameId:[{value:"1303"}]}` 的结果里：

| modId | 名称 | 性质 |
|---|---|---|
| **10342** | **Stardew Valley Expanded - Chinese**（作者 wanniwa，updatedAt 2025-07-05） | ✅ **本体汉化，应排第一** |
| 38642 | Stardew Valley Expanded Forage Crops and Bushes Chinese | ❌ 附属作物汉化 |
| 38508 / 36676 | ZH's Fancy Grub - … Chinese translation Supplement | ❌ 补充包 |
| 28329 | image translation-Chinese fix | ❌ 图片修正 |
| 12477 | SVE …NPC Adventures - Chinese | ❌ 附属 NPC 包 |

`count:100` 实测返回 80 条（有过滤），**10342 已被覆盖**；故本轮**不做 offset 分页**（记为可选增强 §7-E1）。
`nameStemmed:[{value:"Stardew Valley Expanded"}]` 实测 97 条、结果类似，**作为备选不启用**（§7-E2）。
schema 已确认**无任何 translations / language 字段**，翻译列表是网页端渲染，API 拿不到；搜索 + 名称识别是唯一路径。`Mod.modId` 为 Int（v10.2 已兼容 string|number）。

### 1.4 排序与 schema 备注

- `Query.mods(filter: ModsFilter, sort: [ModsSort], offset: Int, count: Int)`；`ModsSort` 为 LIST/枚举，**具体枚举值未实测**——本轮**不传 sort**（§7-E3 记为可选增强）。
- `ModPage { nodes:[Mod], totalCount:Int!, nodesCount, facets }`；`Mod` 取 `modId/name/summary/version/createdAt/updatedAt/author/uploader{tagline,username}` 已够用。

### 1.5 iOS「更多操作」菜单要点（用户截图 2）

当前 `LibraryActionsMenu.tsx` 是紧凑小弹窗（`w-48` + `space-y-1`，标题与状态挤在同一行），窄卡片下文字被折成竖排。目标 iOS 文件 App「…」菜单特征：

1. **上下结构 + 横向行**：每一行 = 左侧内联 SVG 图标 + 右侧文字；文字 `whitespace-nowrap` 绝不竖排；状态作为**副标题小字**置于标题下方；
2. **圆角卡片 + 分隔线分组**（操作 / 排序 / 数据）；
3. **可上下滚动**：`max-h-[60vh] overflow-y-auto overscroll-contain`；
4. **选中回显 ✓**（showIds / showGitHub / 当前排序）；
5. 宽度 `w-64` 且 `max-w-[calc(100vw-2rem)]`，不超视口；保持 `.tap-target` ≥44px。

### 1.6 ⚠️ 存量测试冲突（工程师必读，否则 T02 后必然红）

v10 测试把**错误行为**固化为断言，本轮必须**改断言、不删测试**（468 条一条不少，仅 4 条期望值更新）：

| 测试 | 位置 | 旧断言（错） | 新断言（正确契约） |
|---|---|---|---|
| B-12 | `tests/v10.test.ts:266,269` | `value === '*Seasonal Outfits*'`；`count <= 20` | `value === 'Seasonal Outfits'`；`count === APP_CONFIG.chineseTranslations.count`（100） |
| B-18 | `tests/v10.test.ts:277-286` | `'Cute*?Mod' → '*Cute\\*\\?Mod*'` | 原样透传 `'Cute*?Mod'`（无星号、无转义） |
| B-19 | `tests/v10.test.ts:298` | `{value:'*Seasonal Outfits*', op:'WILDCARD'}` | `{value:'Seasonal Outfits', op:'WILDCARD'}` |
| B-16 | `tests/v10.test.ts:327-334` | 空 key → `[]` 且不发请求 | 空 key → **发请求且 header 无 `apikey`**；非法 name/null/gameId=0 仍 `[]` 且不发请求（调用数 1 而非 0） |

其余 v8/v10/v11 测试（含 `graphqlRequest('query {}', {}, '') → null`、I-1~I-6、B-17/B-20 数字 modId、B-9~B-11 时间排序）**无需改动即可保持绿**。已核验：I-3 的两个候选得分相同（都只命中中文词，无 core/噪声），仍按时间降序 → 原断言继续成立。

---

## 2. 变更清单（需求 A/B 逐条）

### 需求 A（P0）—— 汉化查询彻底修复

1. `src/config/index.ts`：`APP_CONFIG.chineseTranslations.count` 由 `20` 改为 **`100`**（唯一配置源；结构不变）。
2. `src/services/nexusApi.ts`：
   - `graphqlRequest<T>(query, variables, apiKey, requireKey = true)`：新增**可选第 4 参**（默认 `true`，所有现有调用零行为变化）。`requireKey=false` 时跳过空 key 的 `return null`；**空 key 时不注入 `apikey` header**，非空 key 仍注入。超时/AbortController/catch/finally 与 header 其他字段一字不动。
   - `fetchChineseTranslations(modName, apiKey, gameId?)`：**签名不变**。移除 `apiKey.length === 0` 守卫（保留 name/gameId 守卫）；`apiKey` 参数保留但**内部忽略**（该端点无需 key，带无效 key 会失败）；`name:[{value: keyword, op:'WILDCARD'}]`（**去星号、去 `*`/`?` 转义**）；`graphqlRequest(..., '', false)`（**永远不传用户 key**）；count 走配置（100）。`SEARCH_MODS_QUERY` 字符串**不改**。
3. `src/data/chineseKeywords.ts`：**新增导出** `TRANSLATION_NOISE_HINTS`（补充/附属包噪声词表，见 §3.2）。
4. `src/utils/chineseTranslation.ts`：现有 4 个导出**签名与行为全部不变**；**新增** `scoreTranslationCandidate`、`sortTranslationsByRelevance`、`pickBestTranslation`（§3.3）。纯函数、零网络、不改入参。
5. `src/components/ModCard.tsx`：`handleFindChineseTranslation` 的两处排序改为「打分优先、时间次之」——单结果用 `pickBestTranslation(candidates, coreName, mod.modId)`，多结果用 `sortTranslationsByRelevance(candidates, coreName, mod.modId)`。**0/1/多分支、Toast 文案、window.open、state、JSX、UI 全部不变**。注意 tsconfig `noUnusedLocals`：`import` 需精确替换（见 §4）。
6. `tests/v10.test.ts` 的 B-12/B-16/B-18/B-19 四条断言按 §1.6 迁移（不删测试、ID 不变）。

### 需求 B（P1）—— 「更多操作」菜单 iOS 风格重排

1. `src/components/workspace/LibraryActionsMenu.tsx`：仅改**渲染结构**，`LibraryActionsMenuProps`、`SortMode` 导出、受控状态、6 个回调、外部点击/Esc 关闭、`aria-expanded`/`aria-haspopup`/`aria-pressed`、`.tap-target` **全部保留**。
   - 面板：`role="menu"` + `app-card` + `w-64 max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto overscroll-contain`，圆角浅色田园风；
   - 行：内联 SVG 图标（左）+ `flex-col`（标题 `whitespace-nowrap` + 副标题小字）+ 右侧 ✓；分隔线 `role="separator"` 分 3 组；
   - 5 类菜单项与格式 `<select>` 的 aria-label 保持不变；
   - 图标为**同文件内本地函数组件**（零新增依赖、零新文件）：`SortIcon`/`IdCheckIcon`/`GitHubIcon`/`ExportIcon`/`TrashIcon`/`CheckIcon`，统一 `viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"`。
2. `src/components/workspace/LocalModLibrary.tsx`：**无需改动**（props/state/callback 契约不变，「检测全部」「打包所选」继续外置）。仅在菜单被父级裁切时才有可选微调（§7-E5），本轮**不改**。
3. `src/components/ChineseTranslationPicker.tsx`：**不改**（排序在 ModCard 入参阶段已完成，弹窗只按传入顺序渲染）。

### 约束守护（全程不破坏）

- 非 Premium 绝不调用 `download_link.json`：`getDownloadLink` / `buildDownloadPlan` 守卫**零改动**；
- 纯函数放 `utils/`、网络放 `services/`、组件薄；密钥仅走 header，不进 URL / 日志；
- 向后兼容：不删任何导出/字段/测试；现有签名不变；`sortTranslationsByLatest`/`pickLatestTranslation` **本体一字不改**（新函数并存，测试 B-9~B-11 保持绿）；
- GraphQL 异常一律 `catch → []`/`null`，绝不让主流程崩溃；`GRAPHQL_TIMEOUT_MS`、去重/熔断等保护不动；
- 零新增依赖。

---

## 3. 数据结构与接口

### 3.1 函数签名总表

| 函数 | 文件 | TS 签名 | 变更 |
|---|---|---|---|
| `graphqlRequest` | `src/services/nexusApi.ts` | `<T>(query: string, variables: Record<string, unknown>, apiKey: string, requireKey?: boolean) => Promise<unknown \| null>` | **加可选第 4 参**（默认 `true`）；空 key 时 `requireKey=false` 不发 header |
| `fetchChineseTranslations` | `src/services/nexusApi.ts` | `(modName: string, apiKey: string, gameId?: number) => Promise<GraphqlSearchModNode[]>` | **签名不变**；去星号；空 key 放行；count=100 |
| `SEARCH_MODS_QUERY` | `src/services/nexusApi.ts` | `const SEARCH_MODS_QUERY: string` | **字符串不变**（`$filter`/`$count`） |
| `scoreTranslationCandidate` | `src/utils/chineseTranslation.ts` | `(mod: GraphqlSearchModNode, coreName: string, originalModId: number) => number` | **新增**纯函数 |
| `sortTranslationsByRelevance` | `src/utils/chineseTranslation.ts` | `(list: readonly GraphqlSearchModNode[], coreName: string, originalModId: number) => GraphqlSearchModNode[]` | **新增**纯函数，返回新数组 |
| `pickBestTranslation` | `src/utils/chineseTranslation.ts` | `(list: readonly GraphqlSearchModNode[], coreName: string, originalModId: number) => GraphqlSearchModNode \| null` | **新增**纯函数 |
| `extractCoreModName` / `isChineseTranslation` / `sortTranslationsByLatest` / `pickLatestTranslation` | `src/utils/chineseTranslation.ts` | 原签名 | **零改动**（新函数并存） |
| `TRANSLATION_NOISE_HINTS` | `src/data/chineseKeywords.ts` | `readonly string[]` | **新增导出** |
| `APP_CONFIG.chineseTranslations.count` | `src/config/index.ts` | `100` | 值变更 |
| `GraphqlSearchModNode` / `GraphqlModsPayload` | `src/types/nexus.ts` | 原样 | **零改动**（`modId: string \| number` 已兼容） |

### 3.2 常量表：`src/data/chineseKeywords.ts`（新增导出）

```ts
/** 汉化候选的补充/附属包噪声词（小写、按词边界匹配；命中即扣分）。 */
export const TRANSLATION_NOISE_HINTS: readonly string[] = [
  'supplement', 'forage', 'grub', 'image', 'npc adventures',
  'fix', 'patch', 'portrait', 'background', 'ui', '音乐',
];
```

配套私有 helper（放 `src/utils/chineseTranslation.ts`，不导出）：

```ts
function hasHint(text: string, hint: string): boolean
```

契约：`text`/`hint` 一律 `toLowerCase()`。
- hint 含 CJK（`/[\u4e00-\u9fa5]/`）→ `text.includes(hint)`（"音乐" 与相邻中文连续也能命中）；
- hint 为 ASCII → 把 text 的非 `[a-z0-9]` 换成空格并前后补空格后 `includes(' ' + hint + ' ')`，**按词边界匹配**。

> ⚠️ 关键防坑：直接用 `text.includes('ui')` 会误伤 `Build` / `Suits` / `Guide`，`includes('fix')` 会误伤 `prefix`；词边界匹配既满足「小写 includes」要求，又避免把合法汉化误判为噪声。`'npc adventures'` 这类带空格短语经归一化后同样可命中。

### 3.3 打分纯函数精确契约（`src/utils/chineseTranslation.ts`）

**`scoreTranslationCandidate(mod, coreName, originalModId): number`**

1. 守卫：`mod` 非对象/数组、modId 非安全正整数、`Number(mod.modId) === originalModId` → 返回 **`-1000`**（排除哨兵；调用方应先 `isChineseTranslation` 过滤）；
2. `name = typeof mod.name === 'string' ? mod.name : ''`；`nameLower = name.toLowerCase()`；`core = typeof coreName === 'string' ? coreName.trim() : ''`；
3. 累加规则（**每项最多计一次**，整数、无时间戳参与）：

| 项 | 条件 | 分值 |
|---|---|---|
| 强中文词 | `CHINESE_TRANSLATION_HINTS.some(h => hasHint(name, h))` | **+40** |
| 核心名开头 | `core.length > 0 && nameLower.startsWith(core.toLowerCase())` | **+30** |
| 核心名包含（与上一项互斥） | `core.length > 0 && !startsWith && nameLower.includes(core.toLowerCase())` | **+20** |
| 本体汉化结构 | 正则 `^\s*<escaped core>\s*(?:[-\u2013\u2014:]|\s)\s*(?:chinese\|中文\|汉化\|漢化\|简体\|簡體)(?:\s+translation)?\s*$`（`i`，core 为空则不判定） | **+25** |
| 噪声包 | `TRANSLATION_NOISE_HINTS.some(h => hasHint(name, h))` | **−50**（平坦，不按命中数叠加） |

4. 返回累加值；不修改入参、不读网络、不读 `Date`。

**SVE 实测期望（coreName=`"Stardew Valley Expanded"`, originalModId=`3753`）**：

| modId | 名称 | 中文 | core | 结构 | 噪声 | 总分 |
|---|---|---:|---:|---:|---:|---:|
| **10342** | Stardew Valley Expanded - Chinese | +40 | +30 | +25 | 0 | **95（第一）** |
| 38642 | Stardew Valley Expanded Forage Crops and Bushes Chinese | +40 | +30 | 0 | −50 | 20 |
| 38508 | ZH's Fancy Grub - … Chinese translation Supplement | +40 | 0 | 0 | −50 | −10 |
| 28329 | image translation-Chinese fix | +40 | 0 | 0 | −50 | −10 |
| 12477 | SVE …NPC Adventures - Chinese | +40 | 0 | 0 | −50 | −10 |

同分（−10 组）由排序函数按 `updatedAt || createdAt` 降序再排。

**`sortTranslationsByRelevance(list, coreName, originalModId)`**

- 非数组 → `[]`；`slice()` 后 `map((item,index)=>({item,index,score}))`；
- 排序键：① `score` 降序 → ② `timestampOf(item)` 降序（复用现有私有 `timestampOf`：`updatedAt || createdAt`，`Date.parse(...) || 0`）→ ③ 原 `index` 升序（稳定）；
- 返回新数组，不改入参；`coreName` 非字符串按 `''` 处理。

**`pickBestTranslation(list, coreName, originalModId)`** = `sortTranslationsByRelevance(...)[0] ?? null`。

### 3.4 修改后的服务实现要点（非完整代码）

`graphqlRequest` 空 key 路径：

```
守卫：query 非串/空 → null；key = typeof apiKey === 'string' ? apiKey : ''；
      requireKey && key.length === 0 → null（v8 行为不变）
headers：Application-Name / Application-Version / Content-Type / Accept 恒定；
         key.length > 0 时追加 apikey: key；否则不加该 header
其余（POST v2BaseUrl、body{query,variables}、AbortController 10s、catch→null、finally clearTimeout）不动
```

`fetchChineseTranslations`：

```
keyword = typeof modName === 'string' ? modName.trim() : ''
keyword 为空 或 gameId 非法 → []（不发请求）
variables = { filter: { gameId: [{value: String(gameId)}],
                        name:   [{value: keyword, op: 'WILDCARD'}] },   // ← 核心修复：无星号
              count: APP_CONFIG.chineseTranslations.count }              // 100
payload = await graphqlRequest<GraphqlModsPayload>(SEARCH_MODS_QUERY, variables, '', false)  // ← E4：永不传用户 key（apiKey 参数内部忽略）
errors 非空 / nodes 非数组 → []；node 过滤：合法 modId（string 非空 或 number 安全正整数）&& name 非空
try/catch 包裹，永不抛
```

### 3.5 类图（Mermaid）

```mermaid
classDiagram
    class APP_CONFIG {
        <<config>>
        +chineseTranslations: {count: 100}
    }
    class GraphqlSearchModNode {
        +string|number modId
        +string name
        +string summary
        +string createdAt
        +string updatedAt
        +Uploader uploader
    }
    class NexusApi {
        <<service>>
        +graphqlRequest(query, variables, apiKey, requireKey?) Promise~unknown~
        +fetchChineseTranslations(name, apiKey, gameId?) Promise~GraphqlSearchModNode[]~
        +SEARCH_MODS_QUERY: string
    }
    class ChineseKeywords {
        <<module data>>
        +CHINESE_TRANSLATION_HINTS: string[]
        +TRANSLATION_NOISE_HINTS: readonly string[]
    }
    class ChineseTranslationUtils {
        <<module utils>>
        +extractCoreModName(name) string
        +isChineseTranslation(mod, originalId) boolean
        +sortTranslationsByLatest(list) GraphqlSearchModNode[]
        +pickLatestTranslation(list) GraphqlSearchModNode
        +scoreTranslationCandidate(mod, coreName, originalId) number
        +sortTranslationsByRelevance(list, coreName, originalId) GraphqlSearchModNode[]
        +pickBestTranslation(list, coreName, originalId) GraphqlSearchModNode
        -hasHint(text, hint) boolean
        -timestampOf(mod) number
    }
    class ModCard {
        <<component>>
        -translationCandidates
        +handleFindChineseTranslation() void
    }
    class LibraryActionsMenu {
        <<component>>
        -open
        +SortMode type
        +MenuIcon components
    }
    class LocalModLibrary {
        <<component>>
        -sort
        -showIds
        -showGitHub
        -exportFormat
    }
    APP_CONFIG ..> NexusApi : count=100
    NexusApi ..> GraphqlSearchModNode : returns
    NexusApi ..> APP_CONFIG : requireKey=false for mods search
    ChineseTranslationUtils ..> ChineseKeywords : hints + noise
    ChineseTranslationUtils o-- GraphqlSearchModNode : ranks
    ModCard ..> NexusApi : fetchChineseTranslations
    ModCard ..> ChineseTranslationUtils : extractCore + relevance sort
    LocalModLibrary --> LibraryActionsMenu : unchanged props contracts
```

### 3.6 时序图（Mermaid）

```mermaid
sequenceDiagram
    participant U as 用户
    participant MC as ModCard
    participant CT as chineseTranslation(utils)
    participant API as nexusApi
    participant GQL as Nexus v2 /graphql
    participant PK as ChineseTranslationPicker

    U->>MC: 点击「中文汉化 ↗」
    MC->>CT: extractCoreModName(meta.name)
    CT-->>MC: coreName（如 "Stardew Valley Expanded"）
    MC->>API: fetchChineseTranslations(coreName, apiKey, gameId)
    API->>API: keyword.trim()；空 key 不阻断
    API->>GQL: POST mods(filter:{gameId,name:[{value:coreName,op:WILDCARD}]}, count:100)
    Note over API,GQL: 无星号；空 key 时不带 apikey header；10s 超时
    GQL-->>API: data.mods.nodes（含 10342 + 补充包）
    API->>API: errors / nodes 校验 + 合法节点过滤；异常 catch→[]
    API-->>MC: nodes[]
    MC->>CT: nodes.filter(isChineseTranslation(node, mod.modId)) → candidates
    alt 0 个
        MC->>U: Toast「未找到该模组的中文汉化」
    else 1 个
        MC->>CT: pickBestTranslation(candidates, coreName, mod.modId)
        CT-->>MC: 10342（打分 +40+30+25=95）
        MC->>U: window.open(modPage(10342))
    else 多个
        MC->>CT: sortTranslationsByRelevance(candidates, coreName, mod.modId)
        CT-->>MC: [10342(95), 38642(20), 38508(-10)…] 同分按时间降序
        MC->>PK: 弹窗按传入顺序渲染
        U->>PK: 点选
        PK->>U: window.open(modPage(id))
    end

    Note over U,MC: 需求B 更多操作菜单（纯 UI 重排）
    U->>MC: 点击「更多操作 ▾」（aria-expanded false→true）
    MC->>MC: 渲染 w-64 卡片：3 组 + separator + SVG 图标 + 副标题 + ✓
    U->>MC: 点菜单项 / 外部 / Esc
    MC->>MC: 回调透传父组件；setOpen(false)
```

### 3.7 iOS 菜单组件结构要点

```
<div className="relative" ref={containerRef}>            // 原样保留
  <button aria-expanded aria-haspopup aria-label ...>更多操作 <ChevronIcon/></button>
  {open && (
    <div role="menu" aria-label="更多操作菜单"
         className="app-card absolute left-0 z-40 mt-2 w-64 max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto overscroll-contain p-1.5">
      <MenuRow icon=IdCheckIcon title="按 ID 勾选" subtitle={showIds?'已展开':'未展开'} checked={showIds} .../>
      <MenuRow icon=GitHubIcon  title="GitHub 同步" subtitle={showGitHub?'已展开':'未展开'} checked={showGitHub} .../>
      <Separator/>
      <MenuRow icon=SortIcon title="排序切换" subtitle={sortLabel} checked .../>
      <Separator/>
      <MenuRow icon=ExportIcon title="导出清单" subtitle={`格式 ${exportFormat.toUpperCase()}`}
               trailing={<select aria-label="导出清单格式" .../>} onClick={() => onExport(exportFormat)} />
      <MenuRow icon=TrashIcon title="清空本地库" subtitle="不可恢复" onClick={onClear} />
    </div>
  )}
</div>
```

- `MenuRow` 为**同文件内私有子组件**（不导出）：`role="menuitem"`，`className="tap-target flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left"`，左侧 `<Icon className="h-5 w-5 shrink-0 text-[var(--app-muted)]"/>`，中间 `<span className="min-w-0 flex-1 flex-col">` 内标题 `whitespace-nowrap text-[13px]` + 副标题 `text-[11px] text-[var(--app-muted)]`，右侧 `checked && <CheckIcon className="h-4 w-4 text-brand-500"/>`；
- `Separator`：`role="separator" className="my-1 h-px" style={{background:'var(--app-border)'}}`，组间各 1 条（共 2 条），末项后不加；
- 导出 `<select>` 的 `aria-label="导出清单格式"`、三种 option、`onExportFormatChange` 不变；`select` 加 `max-w-[7rem]` 防溢出；
- 分组定义：**操作**（按 ID 勾选 / GitHub 同步）、**排序**（排序切换）、**数据**（导出清单 / 清空本地库）；「检测全部」「打包所选」仍外置在 `LocalModLibrary`；
- `aria-pressed={showIds}`、`aria-expanded={showGitHub}` 保留（v10 集成测试依赖）；✓ 只作视觉回显，不改受控语义；
- 宽度 `w-64`（256px）比 `w-48` 宽，`max-w-[calc(100vw-2rem)]` 保证窄屏不溢出；滚动只作用于菜单面板，不改动父容器。

---

## 4. 新增/修改文件清单（精确相对路径）

| 文件 | 动作 | 对应需求 | 备注 |
|---|---|---|---|
| `docs/DESIGN-v11.md` | **新增** | 全部 | 本文档 |
| `docs/class-diagram-v11.mermaid` | **新增** | 全部 | 类图源码同步 |
| `docs/sequence-diagram-v11.mermaid` | **新增** | 全部 | 时序图源码同步 |
| `src/config/index.ts` | 改 | A | `chineseTranslations.count: 20 → 100` |
| `src/data/chineseKeywords.ts` | 改 | A | `+ TRANSLATION_NOISE_HINTS` |
| `src/types/nexus.ts` | **不改** | A | `GraphqlSearchModNode` 已兼容 Int；仅文档注释可选更新（非必须） |
| `src/services/nexusApi.ts` | 改 | A | `graphqlRequest` +可选第 4 参；`fetchChineseTranslations` 去星号/空 key 放行；`SEARCH_MODS_QUERY` 不变 |
| `src/utils/chineseTranslation.ts` | 改 | A | `+3` 纯函数 + `hasHint`；原 4 导出零改动 |
| `src/components/ModCard.tsx` | 改 | A | `import` 精确替换：移除 `pickLatestTranslation`/`sortTranslationsByLatest`，改为 `pickBestTranslation`/`sortTranslationsByRelevance`（`noUnusedLocals: true`）；handler 两处调用换函数；JSX 不动 |
| `tests/v10.test.ts` | 改 | A | 仅 B-12 / B-16 / B-18 / B-19 四条断言迁移（§1.6），不删测试 |
| `src/components/workspace/LibraryActionsMenu.tsx` | 改 | B | iOS 风格重排；Props/`SortMode`/交互契约不变；图标与 `MenuRow` 同文件 |
| `src/components/workspace/LocalModLibrary.tsx` | **不改** | B | 契约未变；仅在被裁切时按 §7-E5 微调 |
| `src/components/ChineseTranslationPicker.tsx` | **不改** | A | 排序已在入参阶段完成 |
| `tests/v11.test.ts` | **新增** | A | 纯函数 + service（WILDCARD/count/空 key/打分） |
| `tests/v11-integration.test.ts` | **新增** | A,B | ModCard 排序接入 + iOS 菜单 DOM |
| `tests/fixtures.ts` | 改（可选） | A | 必要时补 SVE 10342 等节点 fixture |

> **不改动**：`graphqlRequest` 的三参语义与超时/去重保护、`fetchGraphqlMod`、`fetchModImages`、`getDownloadLink` / `download_link.json` 守卫、`extractCoreModName`/`isChineseTranslation`/`sortTranslationsByLatest`/`pickLatestTranslation` 本体、`SEARCH_MODS_QUERY` 字符串、`LAYOUT` 相关 `LocalModCard`、入口、`index.css`（全部复用现有 `app-card`/`tap-target`/CSS 变量）、v1~v10 全部文档与其他测试、依赖声明（**零新增依赖**）。

---

## 5. 有序任务列表（含依赖，供工程师直接实现）

> 本轮为增量迭代、零新增依赖、入口无需改动。**T01 承担「配置 + 数据契约基础设施」角色**（对应通用规范首任务）；需求 B 的纯 UI 部分在 T01 后即可开工，需求 A 的 UI 接入待 T02 服务/纯函数就位。

| Task ID | 名称 | 涉及文件（≥3） | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 配置与数据契约基础设施 | `src/config/index.ts`、`src/data/chineseKeywords.ts`、`src/types/nexus.ts`（核验，必要时只改注释） | — | **P0** |
| **T02** | 服务与领域打分纯函数（含 4 条存量断言迁移） | `src/services/nexusApi.ts`、`src/utils/chineseTranslation.ts`、`tests/v10.test.ts` | T01 | **P0** |
| **T03** | UI 接入（ModCard 打分排序 + iOS 菜单重排） | `src/components/ModCard.tsx`、`src/components/workspace/LibraryActionsMenu.tsx`、`src/components/workspace/LocalModLibrary.tsx`（核验不改） | T01, T02 | P1 |
| **T04** | 新增测试与全量回归 | `tests/v11.test.ts`（新增）、`tests/v11-integration.test.ts`（新增）、`tests/fixtures.ts`（补） | T01, T02, T03 | **P1** |

依赖图：

```mermaid
graph LR
    T01[T01 配置与数据契约 P0] --> T02[T02 服务+打分纯函数 P0]
    T01 --> T03[T03 UI 接入 P1]
    T02 --> T03
    T01 --> T04[T04 测试与回归 P1]
    T02 --> T04
    T03 --> T04
```

分工建议：
- T01 先行（count=100 + 噪声表）；
- T02 在 T01 后就位，**同批次迁移 §1.6 四条断言**，否则 `npm test` 必红；
- T03 中需求 B（菜单）只依赖 T01，可与 T02 并行；需求 A 的 ModCard 改动待 T02 完成；
- T04 收尾：`npm test` 应达 **468 存量 + v11 新增**全绿，`npm run typecheck` / `npm run build` 通过；
- `ModCard.tsx` 只承载需求 A 的 2 处调用替换 + import 替换，由同一工程师一次改完。

---

## 6. 测试用例要点

### 6.1 需求 A · 纯函数与打分

- **WILDCARD 无星号（核心）**：`fetchChineseTranslations('Stardew Valley Expanded','key')` → `body.variables.filter.name[0]` 严格等于 `{value:'Stardew Valley Expanded', op:'WILDCARD'}`；断言 `value` **不含** `*`/`%`；`keyword` 前后空格被 trim；`Cute*?Mod` 原样透传（B-18 迁移）。
- **count=100**：`variables.count === APP_CONFIG.chineseTranslations.count === 100`；`SEARCH_MODS_QUERY` 仍含 `$filter: ModsFilter` / `$count: Int` / `mods(filter:`；apikey 仍仅在 header、URL 不含 key。
- **永远不带 key（E4 裁决）**：`fetchChineseTranslations('Stardew Valley Expanded', '用户key')` → fetch 被调用 1 次；`headers` **无 `apikey` 键**（无论传入 key 是否非空，内部一律忽略）；返回节点正常。B-12 旧断言「header 含 apikey」迁移为「header 无 apikey」。
- **`graphqlRequest` 第 4 参**：三参调用 `graphqlRequest('query {}',{},'')` 仍 `null` 且**不发 fetch**（v8 原测保持）；`graphqlRequest(query,{},'',false)` 发 fetch 且无 `apikey`；`graphqlRequest(query,{},'k',false)` 发 fetch 且 `headers.apikey==='k'`；超时/HTTP 非 2xx/非法 JSON → `null`；异常不抛。
- **打分 10342 第一**：构造 5 节点（10342/38642/38508/28329/12477，按实测乱序入参），`sortTranslationsByRelevance(list,'Stardew Valley Expanded',3753)[0].modId === 10342`；断言顺序 `[10342, 38642, …]`；`scoreTranslationCandidate(10342节点,...) === 95`、`38642 === 20`、`38508 === -10`。
- **噪声词边界**：名称含 `Build`/`Suits`/`prefix` 且无其他噪声 → `scoreTranslationCandidate` 不扣 50；含 `UI`/`fix` 独立词 → 扣 50；中文噪声「音乐」连续出现也命中。
- **同分时间兜底**：两个都只命中中文词的节点，旧的 updatedAt 更早 → 新的排前；无 updatedAt 回退 createdAt；时间戳相同保持原入参顺序。
- **边界/兼容**：`sortTranslationsByRelevance(null as any, ...) === []`、`pickBestTranslation([])===null`、非对象节点/非法 modId/与原 id 相同 → 分数 `-1000` 且排序沉底；不改入参、返回新数组；`sortTranslationsByLatest` / `pickLatestTranslation` 原测 B-9~B-11 保持绿（本体未改）；`extractCoreModName` / `isChineseTranslation` 原测全绿。
- **端到端**：真实 service + `isChineseTranslation` + `pickBestTranslation` 链路，数字 modId（10342）一路存活且被选中；errors 非空/401/网络异常 → `[]` 不抛。

### 6.2 需求 B · iOS 菜单 DOM 与交互（jsdom）

- 渲染 `LibraryActionsMenu`（props 用 v10 集成测试的 `menuProps`）：主按钮 `aria-expanded` 初始 `false`，点击后 `true`，`aria-haspopup="menu"`、`aria-label="更多操作"` 保留；
- 展开后 `[role="menu"]` 存在，`classList.contains('w-64')`、`'max-h-[60vh]'`、`'overflow-y-auto'`、`'max-w-[calc(100vw-2rem)]'` 均为 true；
- `[role="menuitem"]` 共 5 项，文案「按 ID 勾选」「GitHub 同步」「排序切换」「导出清单」「清空本地库」；`[role="separator"]` 共 **2** 条；
- 每项含**至少 1 个内联 `<svg>`**（图标）且标题节点 `classList.contains('whitespace-nowrap')`；标题与副标题为兄弟节点（父节点含 `flex-col` / `flex-1`）；
- 副标题回显：`sort='name'` → 「名称 A–Z」；`showIds=true` → 「已展开」且该项 `aria-pressed="true"`；`showGitHub=true` → 「已展开」且 `aria-expanded="true"`；`checked` 项 `[aria-label]` 区域内存在 ✓ 图标（用 `svg` 数量或 `data-checked` 断言，勿依赖 emoji 文本）；
- 「导出清单」行 `<select aria-label="导出清单格式">` 三 option（md/json/csv），改选调 `onExportFormatChange('json')`，点项调 `onExport('json')`；「排序切换」调 `onToggleSort`；「按 ID 勾选」/「GitHub 同步」/「清空本地库」一一对应回调；
- 点菜单外部 / `Esc` → 关闭；关闭后 `[role="menu"]` 消失；所有行 `.tap-target`（`min-h-[44px]` 语义）保留；
- `LocalModLibrary` 集成：「检测全部」「打包所选」仍外置且可见；传给菜单的 props 与父 state 一致；无新增/丢失 action。

### 6.3 全量回归与静态守护

- `npm test`：468 存量 + v11 新增全绿；`npm run typecheck` / `npm run build` 通过；
- grep：`SEARCH_MODS_QUERY` 变量名仍为 `$filter`/`$count`；无 `value: \`*${` 形态；无新增 `download_link.json` 调用；`apikey` 不进 URL；无新增依赖；`sortTranslationsByLatest`/`pickLatestTranslation`/`extractCoreModName`/`isChineseTranslation`/`graphqlRequest` 三参行为/导出仍在；v1~v10 导出函数字段未删。

---

## 7. 待明确事项

| 编号 | 事项 | 建议 / 默认 |
|---|---|---|
| **E1** | offset 分页 | **不做**。`count:100` 已覆盖 10342（实测返回 80 条含目标）；若后续出现本体汉化排在 100 名之后，再加 `offset` 循环（2 页内），签名不变。 |
| **E2** | `nameStemmed` 备选 | **不启用**。实测 97 条与 WILDCARD 结果类似，无增益；仅当 WILDCARD 漏检某模组时按 `{nameStemmed:[{value:coreName}]}` 补一次（记可配置 fallback）。 |
| **E3** | `sort: [ModsSort]` | **不传**。枚举值未实测，默认相关性排序已满足；若产品要更新时间优先，待实测枚举后追加（可选增强，不强求）。 |
| **E4** | 非空 key 是否对 `mods` 端点有害 | **主理人实测裁决（覆盖默认）：`mods` 端点带无效 key 直接失败**。实测同一查询：不带 key → totalCount 98；带 `apikey: INVALIDKEY123456` → `Please provide a valid API Key`；带空 header → 98。**决策：`fetchChineseTranslations` 调用 `graphqlRequest` 时永远传 `''` + `requireKey=false`，即汉化搜索绝不携带用户的 apikey**（该端点无需 key，避免用户 key 异常/过期/类型问题拖垮汉化搜索）。函数签名 `(modName, apiKey, gameId?)` 保持不变（`apiKey` 参数保留但内部忽略），向后兼容。对应测试 B-12 的 header 断言需同步迁移为「header 无 apikey」。 |
| **E5** | 菜单被父级裁切 | 默认 `LocalModLibrary` 不改；若实测面板被 `overflow-hidden` 裁切，仅给外层 `div` 加 `z-50` / 去掉裁切，不改业务。 |
| **E6** | 噪声词表维护 | 默认 11 词（§3.2）。若新补充包命名漏网，**只加常量表**，不改打分函数；加词时同步补 §6.1 边界用例。 |
| **E7** | 存量断言迁移的合规口径 | 「不删测试」按**测试条目与 ID 不删**执行；B-12/B-16/B-18/B-19 的期望值必须更新为修正后契约（§1.6），标题可加「v11 修正」前缀。若严格禁止改任何旧断言文本，则这 4 条会红——需主理人裁决，默认按本节执行。 |
| **E8** | 打分权重可调性 | 权重（+40/+30/+20/+25/−50）写死为具名常量便于单测；产品若要求「补充包完全不出现」，可在 ModCard 过滤阶段用 `score < 0` 剔除，但会改变 0/1/多分支结果，本轮**不启用**。 |

---

> 附：类图与时序图源码同步存于 `docs/class-diagram-v11.mermaid` 与 `docs/sequence-diagram-v11.mermaid`。
> 本设计为增量设计，**未编写任何实现代码**；工程师按 T01→T04 顺序实现即可。
