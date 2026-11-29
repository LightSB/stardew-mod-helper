# DESIGN v16 — 星露谷模组下载助手 PWA（增量架构设计 + 任务分解）

> 架构师：高见远（Gao） · 输入：`docs/PRD-v16.md`（已完整读取 158 行） · 语言：简体中文
> 性质：增量设计，仅覆盖 R1（搜索命中过滤到具体子模组）与 R2（解析失败明细面板）。**v12–v15 已验证逻辑一律不改**。
> Q1/Q2/Q3 直接采信 PRD 默认值：Q1＝父名命中退化为整组（仅无子模组命中时）；Q2＝面板默认展开；Q3＝不设展示上限、面板内滚动。

---

## 0. 开工前事实校准（已逐文件读源码，确认精准行号与符号）

| 主理人简报 / PRD 描述 | 源码实际确认 | 对设计的影响 |
| --- | --- | --- |
| `matches(query, fields)` 私有函数 54–64 行 | ✅ `librarySearch.ts:54-64`，空 query 直接 `return true`，大小写不敏感子串 | 统一判定函数复用它，不重写匹配口径 |
| `groupLibraryHits` 的 children 根因在 203 行 | ✅ `:203` `const siblings = safeMods.filter(item => unitKeyOf(item) === unitKey)`，`:209` `.map(localModToHit)` 放入 children | R1-a 只替换这**一处取值来源**，不改 `pushUnit`、不改单元生成循环 |
| `searchLibrary` 匹配字段 234–243 行 | ✅ `:232-245`，字段含 name/manifest.Name/author/uniqueId/rootFolder/updateKeys/nexusModIds + `collectFileTreeStrings(fileTree)`，**不含 groupPath/unitKey** | Q1 父名退化需在 `searchLibrary` 产出 hits 阶段新增分支，而非改子模组字段集合 |
| `ModParseOutcome.skipped` 在 208 行 | ✅ `types/workspace.ts:205-215`，`skipped: Array<{ name: string; reason: string }>` | 抽出 `SkippedItem` 接口，可选字段向后兼容 |
| `ManifestLocation` 59–70 行 | ✅ `types/workspace.ts:59-70`，含 `manifestPath`、`folderPath`、`rootFolder`、`groupPath` | R2-a 的 `path`/`folderPath` 直接取 `slice.location.*`，无需新造路径 |
| `parseModsZip` 的 skipped.push 在 301/336/350-353 行 | ✅ 四处：`:301`（空包）、`:336`（无 manifest）、`:350-353`（单 slice 失败，有 `slice.location`）、`:394`（整包异常）。`slice` 在 `:343-353` 可用 | **仅改 350-353** 加两字段；其余三处保持无 location、字段留空 |
| folder-zip toast 703 行 / single-zip 789 行 | ✅ `useAppState.tsx:702-704` / `:788-790`，上传入口是 `uploadFolderZip`（`:665-720`）与 `uploadSingleZips`（`:722-806`） | 清空落点在这两个 useCallback 的"确认文件后、进度 dispatch 处" |
| `AppState` 在 domain.ts 约 181–216 | ✅ `types/domain.ts:181-217`；`WorkspaceState` 在 `types/workspace.ts:306-325` | `lastParseIssues` 须**同时**加进两接口（`createWorkspaceInitialState()` 返回 `WorkspaceState`，在 `useAppState.tsx:220` 展开进 `AppState`） |
| actions 两处装配 1774/1785 与 1822/1833 附近 | ✅ 实际为 `useAppState.tsx:1812-1915`：对象字面量 `:1813-1863` + 依赖数组 `:1864-1914` | 新增 `clearParseIssues` 必须**两处都加**，漏依赖数组会拿到陈旧闭包 |
| `UploadZone` ProgressBar | ✅ `UploadZone.tsx:105` `<ProgressBar progress={state.uploadProgress} />`，组件区间 `:6-108` | 面板作为 ProgressBar 的**后一个兄弟节点**插入，条件渲染 |
| 三分段 | ✅ `WorkspacePanel.tsx:8-11`：`local`/`library`/`pack`；`local` 段渲染 `LocalModLibrary`（`:50-51`） | UploadZone 在 `local` 段；切段卸载但 `AppState` 不卸载 → 面板天然跨分段保留 |

**⚠️ 唯一有意破坏的旧断言（与 R1-a 语义直接冲突，必须随需求更新）**：

| 测试文件 | 行号 | 现状断言 | v16 新断言 |
| --- | --- | --- | --- |
| `tests/v15-pure.test.ts` | `:166-193` | query=`A Mod` 仅命中 a，却断言 children=`['a','b']`、childCount=2、fileCount=30、totalSize=300KB | children=`['a']`、childCount=1、fileCount=10、totalSize=100KB（标题/目录路径断言不变） |
| `tests/v15-qa-pure.test.ts` | `:84-101` | query=`25144` 仅命中 a，却断言 children=`['a','b','c']`、childCount=3、fileCount=35、totalSize=350KB | children=`['a']`、childCount=1、fileCount=10、totalSize=100KB |

> 这两条正是图一"列出整组 29 个"的测试固化。除这两条外，v15 所有断言（空 query 全量、self 退化、Q1 剥离、cloud 单元、脏数据兜底、`searchLibrary` 扁平契约、目录路径）**保持全绿、不改**。

---

## 1. 实现方案总览

### 1.1 总体原则

| 原则 | 落地方式 |
| --- | --- |
| 沿用技术栈 | Vite + React 18 + TS + Tailwind；**零新增 npm 依赖** |
| 零网络请求 | R1 全部为纯函数改动；R2 只消费本地 `parseModsZip` 产出；不触碰 `nexusApi`/`githubService`/`downloadService` |
| 不改已验证逻辑 | `writeManifest`、`Portal`、图片 MIME、勾选改名、Q1 分组规则（`stripGenericContainers`/`unitKeyOf`）、浏览位置记忆、`Mods.zip`、`packTreeToZip`、下载主流程、`files.json` 只读铁律、API Key/token 隐私全部不碰 |
| 单一数据源 | 勾选仍只有 `selectedPackIds`；R1 过滤 children 只影响展示与统计，不新增勾选态 |
| 最小改动面 | R1 只换 `groupLibraryHits` 的 children **取值来源** + `searchLibrary` 增退化分支；R2 只做类型加法、状态加法、UI 加法 |

### 1.2 R1 — 搜索命中过滤到具体子模组

1. **统一判定口径（唯一来源）**：在 `librarySearch.ts` 导出 `matchesLibraryMod(mod, normalizedQuery)`，内部复用私有 `matches` + `collectFileTreeStrings` 的**同一字段集合**；`searchLibrary` 改用它，杜绝两处各写一套。
2. **命中集即 children**：`groupLibraryHits` 的 folder 分支把 `safeMods.filter(...)` 改为 `safeHits.filter(hit => hit.kind==='local' && unitKeyOf(byId.get(hit.id))===unitKey)`——children 直接来自命中集。空 query 时命中集本就是全部本地模组，R1-b 自动成立。
3. **父名退化（Q1 默认）**：在 `searchLibrary` 产出 hits 后追加退化分支——某 unitKey 组**无任何子模组命中**且 `matches(query, [unitKey])` 为真时，把该组全部子模组补进 hits；正常命中优先级不变。
4. **统计自动跟随**：`pushUnit`（`:149-174`）原本就是 `childCount=children.length`、`fileCount/totalSize=reduce(children)`，children 一变统计自然重算；目录路径仍用 `formatModFullPath(代表模组)`，代表模组取 `safeMods` 中该 unitKey 的首个（与 v15 一致）。
5. **云端隔离**：cloud 命中仍走 `:177-179` 独立单元，children 恒为单条 `[hit]`，不受过滤影响。

### 1.3 R2 — 解析失败明细面板

1. **数据增强**：`SkippedItem = { name; reason; folderPath?; path? }`；`zipService.ts:350-353` 补 `folderPath: slice.location.folderPath`、`path: slice.location.manifestPath`；整包级失败（301/336/394）留空。
2. **会话态**：`AppState`/`WorkspaceState` 增 `lastParseIssues: SkippedItem[]`（初值 `[]`），reducer 增 `SET_LAST_PARSE_ISSUES`；**不写 localStorage/IndexedDB**，`HYDRATE_LIBRARY` 重置为 `[]`。
3. **写入**：`uploadFolderZip`/`uploadSingleZips` 拿到 skipped 且 `length>0` 时 dispatch 写入；**清空**：两个上传入口确认候选文件后各 dispatch 一次空数组，面板「关闭」调 `clearParseIssues()`。
4. **展示**：新增 `ParseIssuesPanel.tsx`，挂在 `UploadZone` 的 ProgressBar 下方，`state.lastParseIssues.length>0` 才渲染；默认展开（Q2）、可折叠（仅视觉）、可关闭（清数据）；逐条列「模组文件夹路径 / 文件路径 / 失败原因」；不设上限、面板内滚动（Q3）。
5. **toast 共存**：保留 3 秒 toast（`AUTO_DISMISS_MS=3000` 不变），文案改「N 个文件无法解析，详情见上传区下方」；面板是持久详情载体。

---

## 2. 文件清单

### 2.1 改动 / 新增一览（共 12 个文件）

| # | 相对路径 | 性质 | 需求 | 关键函数 / 字段签名 |
| --- | --- | --- | --- | --- |
| 1 | `src/types/workspace.ts` | 改 | R2-a/R2-b | 新增 `export interface SkippedItem { name: string; reason: string; folderPath?: string; path?: string }`；`ModParseOutcome.skipped` 改 `SkippedItem[]`（`:208`）；`WorkspaceState` 增 `lastParseIssues: SkippedItem[]`（`:324` 后） |
| 2 | `src/types/domain.ts` | 改 | R2-b | `AppState` 增 `lastParseIssues: SkippedItem[]`（`:216` 后，从 `./workspace` import `SkippedItem`） |
| 3 | `src/hooks/workspaceReducer.ts` | 改 | R2-b | `WorkspaceAction` 增 `{ type:'SET_LAST_PARSE_ISSUES'; issues: SkippedItem[] }`；`createWorkspaceInitialState()` 补 `lastParseIssues: []`；`HYDRATE_LIBRARY`（`:224-253`）重置 `lastParseIssues: []`；新增 case 返回 `{...state, lastParseIssues: action.issues}` |
| 4 | `src/utils/librarySearch.ts` | 改 | R1-a/R1-b/R1-c/R1-d | 新增 `matchesLibraryMod(mod: LocalMod, normalizedQuery: string): boolean`、`matchesLibraryUnit(unitKey: string, normalizedQuery: string): boolean`；`searchLibrary`（`:223-285`）改调前者并追加父名退化分支；`groupLibraryHits`（`:137-216`）folder 分支 children 改从 hits 取（`:203/209`）；`LibraryFolderHit.children` 注释更新 |
| 5 | `src/services/zipService.ts` | 改 | R2-a | 仅 `:350-353` 的 `outcome.skipped.push(...)` 补 `folderPath`/`path`；其余三处 skipped.push 不动；`parseManifestText`/`buildModFromLocation`/`packTreeToZip` 不动 |
| 6 | `src/hooks/useAppState.tsx` | 改 | R2-b/R2-d | `AppActions` 增 `clearParseIssues(): void`（`:143` 附近）；`createInitialState`（`:199-225`）经 `createWorkspaceInitialState()` 自动带 `lastParseIssues: []`（无需手补，但需确认展开）；`uploadFolderZip`/`uploadSingleZips` 入口加清空 dispatch、skipped 分支加写入 dispatch + toast 文案改写；新增 `clearParseIssues` useCallback（`:843` 附近）；actions 对象与依赖数组两处同步（`:1813-1863`、`:1864-1914`） |
| 7 | `src/components/workspace/ParseIssuesPanel.tsx` | **新增** | R2-c | `export default function ParseIssuesPanel({ issues, onClose }: { issues: SkippedItem[]; onClose: () => void }): JSX.Element \| null`；内部 `useState(true)` 控制展开 |
| 8 | `src/components/workspace/UploadZone.tsx` | 改 | R2-c | `:105` `<ProgressBar />` 后插入条件渲染面板；import `ParseIssuesPanel` |
| 9 | `tests/v16-search.test.ts` | **新增** | R1 全项 | 统一判定函数、29→1 场景、空 query、父名退化、统计重算、云端隔离 |
| 10 | `tests/v16-parse.test.ts` | **新增** | R2-a/R2-b | skipped 增强字段/无 location 留空、reducer 写入与清空、toast 文案 |
| 11 | `tests/v15-pure.test.ts` | 改 | R1-a 兼容 | `:166-193` 唯一断言更新（含未命中兄弟 → 只留命中项） |
| 12 | `tests/v15-qa-pure.test.ts` | 改 | R1-a 兼容 | `:84-101` 唯一断言更新（同上） |

> **零改动确认**：`config/index.ts`、`src/components/workspace/LibrarySearch.tsx`（主体逻辑天然消费新 children，无需改）、`src/components/workspace/WorkspacePanel.tsx`、`src/hooks/useRestoreScroll.ts`、`src/utils/format.ts`、`tests/v4*.test.ts`、`tests/v15-ui.test.ts`、`tests/v15-qa-ui.test.ts`、`tests/v15-regression.test.ts`、`package.json`。

### 2.2 关键契约签名（工程师直接落地）

```ts
// src/utils/librarySearch.ts —— 匹配口径唯一来源
export function matchesLibraryMod(mod: LocalMod, normalizedQuery: string): boolean;
export function matchesLibraryUnit(unitKey: string, normalizedQuery: string): boolean;
// 两者内部复用私有 matches(query, fields)（:54-64）；normalizedQuery 由 searchLibrary 统一 trim+lowercase

// src/utils/librarySearch.ts —— children 新契约（只换来源，不动 pushUnit）
interface LibraryFolderHit {
  children: LibraryHit[];  // 空 query=全部；非空=命中项；父名退化=整组全部
  childCount: number;      // children.length（pushUnit 自动）
  fileCount: number;       // Σ children.fileCount（pushUnit 自动）
  totalSize: number;       // Σ children.totalSize（pushUnit 自动）
}

// src/types/workspace.ts
export interface SkippedItem {
  name: string; reason: string; folderPath?: string; path?: string;
}

// src/hooks/workspaceReducer.ts
| { type: 'SET_LAST_PARSE_ISSUES'; issues: SkippedItem[] }

// src/hooks/useAppState.tsx
clearParseIssues(): void;  // dispatch SET_LAST_PARSE_ISSUES { issues: [] }

// src/components/workspace/ParseIssuesPanel.tsx（新增）
ParseIssuesPanel({ issues, onClose }: { issues: SkippedItem[]; onClose: () => void }): JSX.Element | null
```

---

## 3. 数据结构与接口

### 3.1 统一匹配判定函数（禁止两处各写一套）

| 函数 | 入参 | 判定内容 | 复用点 |
| --- | --- | --- | --- |
| `matchesLibraryMod` | `mod: LocalMod`, `normalizedQuery: string` | name / manifest.Name / author / uniqueId / rootFolder / updateKeys / nexusModIds ∪ `collectFileTreeStrings(mod.fileTree)`，大小写不敏感子串；复用 `matches` | `searchLibrary` 本地 filter 唯一调用；退化分支判断"该组是否已有子模组命中"也用它 |
| `matchesLibraryUnit` | `unitKey: string`, `normalizedQuery: string` | `unitKey.length>0 && matches(normalizedQuery, [unitKey])`；unitKey 已含末段 title 作为子串，无需另列字段 | 仅 `searchLibrary` 的父名退化分支 |

**归一化唯一入口**：`searchLibrary` 中 `const query = state.query.trim().toLowerCase()`（沿用 `:228`）；两个判定函数接收的就是它。`matches` 内部再 `toLowerCase()` 是幂等的，安全。云端匹配仍用原 `:256-265` 的字段口径（云端无 fileTree），不受影响。

### 3.2 `groupLibraryHits` children 新契约

```
folder 分支（替换 :203/:209）：
  代表模组 repMod = safeMods.find(m => unitKeyOf(m) === unitKey) ?? mod   // 保持 v15 directoryPath 口径
  children = safeHits.filter(hit =>
      hit.kind === 'local' &&
      byId.has(hit.id) &&
      unitKeyOf(byId.get(hit.id)!) === unitKey
    )                                                                  // 命中集即 children
  pushUnit(`folder:${unitKey}`, unitKey, 'folder', children, title, formatModFullPath(repMod))
  // 极端兜底：children 为空时退化 [localModToHit(repMod)]（正常不会发生，单元由命中触发）
```

| 场景 | hits 来源 | children | 统计 |
| --- | --- | --- | --- |
| 空 query（R1-b） | `searchLibrary` 返回全部本地模组 | 该 unitKey 下全部子模组（与 v15 完全一致） | 全量求和 |
| 关键词命中子模组（R1-a） | 只有命中项 | 只含命中项（图一 29→1） | 仅命中项求和 |
| 父名命中无子模组命中（R1-c） | 退化分支补入整组 | 整组全部子模组 | 整组求和 |
| 单元形态/标题/目录路径 | — | **不变**（self/cloud 分支、pushUnit 调用参数不动） | — |

> **注意**：`uniform unitKey` 分组键来自 `stripGenericContainers`（v15 已验证），本轮不改常量、不改函数；children 过滤只是给同一个 unitKey 换一个更小的子集。

### 3.3 Q1 父名命中退化（在 `searchLibrary` 内，产出 hits 阶段）

```
1. localHits = localMods.filter(m => matchesLibraryMod(m, query)).map(localModToHit)   // 正常命中优先
2. if (query.length === 0) return localHits + cloudHits                             // 空 query 零退化，v15 行为
3. hitIds = Set(localHits.map(h => h.id))
   matchedUnitKeys = { unitKeyOf(byId(m)) | m.id ∈ hitIds, unitKey ≠ '' }             // 已正常命中的组
   groups = Map<unitKey, LocalMod[]> 按 unitKeyOf 聚合 localMods（跳过 ''）
4. for ([unitKey, groupMods] of groups):
     if (matchedUnitKeys.has(unitKey)) continue                                     // 有子模组命中 → 不退化
     if (!matchesLibraryUnit(unitKey, query)) continue                              // 父名未命中 → 跳过
     for (m of groupMods) if (!hitIds.has(m.id)) { hits.push(localModToHit(m)); hitIds.add(m.id) }
5. 追加云端命中（原逻辑不变），返回 hits
```

- **判定口径唯一**：父名与子模组共用归一化 query 与 `matches`，不存在两套 trim/lowercase。
- **不改变正常优先级**：只填补"无子模组命中且父名命中"的组；已在命中集里的组一个字不动。
- **不改单元是否出现（除退化例外）**：正常路径下单元出现仍由 hits 决定；只有 R1-c 明确要求的父名退化分支会新增单元出现。
- **兼容**：v15 测试中父名 `合集` 与 query `A Mod`/`25144` 均不匹配，退化分支不触发，`searchLibrary` 的 hits 断言不变。

### 3.4 `SkippedItem` 扩展（向后兼容）

| 字段 | 类型 | 来源 | 场景 |
| --- | --- | --- | --- |
| `name` | `string`（必填） | `slice.location.rootFolder \|\| file.name`（保持 v15 末级名口径） | 全部 |
| `reason` | `string`（必填） | `error.message` 或固定文案 | 全部 |
| `folderPath` | `string?` | `slice.location.folderPath` | **仅** `:350-353` slice 失败；301/336/394 留 `undefined` |
| `path` | `string?` | `slice.location.manifestPath` | 同上 |

> 可选字段保证所有既有的 `{name, reason}` 字面量（测试/旧调用）继续编译；面板对缺失值显示兜底文案，不伪造路径。

### 3.5 `lastParseIssues` 类型与生命周期

| 阶段 | 动作 | 落点 | 持久化 |
| --- | --- | --- | --- |
| 初始化 | `[]` | `createWorkspaceInitialState()`（`workspaceReducer.ts:60-79`）→ 展开进 `AppState`（`useAppState.tsx:220`） | 否 |
| 清空①（下次上传开始） | dispatch `SET_LAST_PARSE_ISSUES {issues:[]}` | `uploadFolderZip`：确认 file 有效后、`:680` 进度 dispatch 同处；`uploadSingleZips`：`:738` `candidates.length>0` 通过后、`:745` 进度 dispatch 同处 | 否 |
| 写入 | skipped.length>0 时 dispatch 写入完整数组 | `uploadFolderZip:702-704`、`uploadSingleZips:788-790`（在 `SET_UPLOAD_PROGRESS done` 之前） | 否 |
| 展示 | `state.lastParseIssues.length>0` → 面板 | `UploadZone.tsx:105` 后 | — |
| 清空②（手动关闭） | `actions.clearParseIssues()` → 同 dispatch | `ParseIssuesPanel` 的「关闭」按钮 | 否 |
| 折叠 | 组件内 `useState` 切视觉，**不清数据** | `ParseIssuesPanel` 内部 | 否 |
| 跨分段 | 切 `local`→`library`/`pack`→回 `local` | AppState 不卸载，UploadZone 重挂载即读回 | 否 |
| 刷新 / 水合 | 回到 `[]`；`HYDRATE_LIBRARY` 显式重置 `[]` | `workspaceReducer.ts:224-253` | **绝不写** localStorage/IndexedDB |

> 云端拉取失败**不写** `lastParseIssues`（`pullFromCloud` 路径不动）；0 失败时不写且不显示。

---

## 4. 程序调用流程（Mermaid 时序图）

### ① 搜索词 → 命中 → folder children 过滤 → 统计重算（R1）

```mermaid
sequenceDiagram
  participant U as 用户
  participant LS as LibrarySearch.tsx
  participant A as actions.setLibraryQuery
  participant SL as searchLibrary (纯函数)
  participant GL as groupLibraryHits (纯函数)
  participant PU as pushUnit

  U->>LS: 输入 "239"
  LS->>A: setLibraryQuery("239")
  A->>A: SET_LIBRARY_QUERY（不改其他字段）
  LS->>SL: searchLibrary(localMods, clouds, {query,includeCloud})
  SL->>SL: query = trim+lowercase（唯一归一化）
  SL->>SL: matchesLibraryMod(mod, query) 逐模组过滤（元数据 ∪ fileTree）
  alt 无子模组命中 且 matchesLibraryUnit(unitKey, query)
    SL->>SL: 退化分支：把该 unitKey 整组补进 hits
  else 正常命中 / 无父名命中
    SL->>SL: 不补，保持正常命中集
  end
  SL-->>LS: LibraryHit[]（hits）
  LS->>GL: groupLibraryHits(hits, localMods)
  GL->>GL: folder: children = safeHits.filter(同 unitKey)（不再 safeMods.filter）
  GL->>PU: pushUnit(key, unitKey, 'folder', children, title, directoryPath)
  PU->>PU: childCount=children.length；fileCount/totalSize=reduce(children)
  PU-->>LS: LibraryFolderHit[]（29→1，统计只剩 1 项）
  LS-->>U: 展开后只显示命中的子模组 X，副信息同步重算
  Note over LS: 空 query 时 hits=全部 → children=整组（v15 行为）；cloud 单元仍单条、不可勾选
```

### ② 上传 → skipped 增强 → 写 lastParseIssues → 面板展示（R2）

```mermaid
sequenceDiagram
  participant U as 用户
  participant UZ as UploadZone.tsx
  participant A as useAppState (uploadFolderZip / uploadSingleZips)
  participant Z as zipService.parseModsZip
  participant R as workspaceReducer
  participant P as ParseIssuesPanel
  participant T as Toast

  U->>UZ: 选择/拖入 zip，点击上传
  UZ->>A: uploadFolderZip(file) / uploadSingleZips(files)
  A->>R: SET_LAST_PARSE_ISSUES {issues: []}（清空旧清单）
  A->>R: SET_UPLOAD_PROGRESS {phase:'reading'}
  A->>Z: parseModsZip(file, mode, onProgress)
  Z->>Z: 逐 slice try/catch；失败时 skipped.push({name, reason, folderPath: location.folderPath, path: location.manifestPath})
  Z-->>A: ModParseOutcome（mods + skipped[]）
  A->>R: ADD_LOCAL_MODS（成功项，行为不变）
  alt skipped.length > 0
    A->>R: SET_LAST_PARSE_ISSUES {issues: skipped}
    A->>T: pushToast("N 个文件无法解析，详情见上传区下方", 'error')（3 秒自动消失）
  else skipped.length === 0
    A->>A: 不写、不提示（沿用现状）
  end
  A->>R: SET_UPLOAD_PROGRESS {phase:'done'}
  R-->>UZ: state.lastParseIssues 更新
  UZ->>P: length>0 → 渲染面板（默认展开，ProgressBar 下方）
  P-->>U: 逐条：模组文件夹路径 / 文件路径 / 失败原因
```

### ③ 下次上传 / 手动关闭清空（R2）

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as ParseIssuesPanel
  participant A as actions.clearParseIssues
  participant R as workspaceReducer
  participant UZ as UploadZone
  participant WP as WorkspacePanel

  alt 手动关闭
    U->>P: 点击「关闭 / 清除」
    P->>A: onClose() → clearParseIssues()
    A->>R: SET_LAST_PARSE_ISSUES {issues: []}
    R-->>UZ: length=0 → 面板卸载
  else 折叠（仅视觉）
    U->>P: 点击「折叠 / 展开」
    P->>P: setState(!open)，数据保留
  else 下次上传开始
    U->>UZ: 再次选择有效 zip
    UZ->>A: uploadFolderZip / uploadSingleZips
    A->>R: SET_LAST_PARSE_ISSUES {issues: []}（确认候选文件后）
    R-->>UZ: 旧清单清空，等新结果
  else 跨分段往返
    U->>WP: local → library / pack → 回 local
    WP->>UZ: UploadZone 重新挂载
    UZ->>UZ: 读 state.lastParseIssues（内存未丢）→ 面板仍在
  end
  Note over R: 刷新页面 → 初始态 []；HYDRATE_LIBRARY → []；全程不写存储
```

---

## 5. 任务列表（按依赖排序，共 5 个任务）

| 任务 | 名称 | 对应需求 | 涉及文件（≥3） | 依赖 | 优先级 | 验收点 |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** | 状态与类型底座 | R2-a/R2-b | `src/types/workspace.ts`、`src/types/domain.ts`、`src/hooks/workspaceReducer.ts` | — | P0 | `SkippedItem` 导出且两处 `skipped`/`lastParseIssues` 引用一致；`AppState` 与 `WorkspaceState` 均声明；初值 `[]`；新 action 编译通过；`HYDRATE_LIBRARY` 重置 `[]`；全程零持久化代码 |
| **T2** | R1 匹配与分组纯函数 + 旧断言收口 | R1-a/b/c/d | `src/utils/librarySearch.ts`、`tests/v16-search.test.ts`(新)、`tests/v15-pure.test.ts`(改)、`tests/v15-qa-pure.test.ts`(改) | T1（共享基线，可并行开发） | P0 | `matchesLibraryMod`/`matchesLibraryUnit` 字段口径与 v15 一致；空 query 与 v15 逐项一致；29→1 场景 children 只剩命中项；父名退化整组且不覆盖正常命中；统计随 children；cloud 单元单条；两条旧断言按 §0 更新，其余 v15 断言全绿 |
| **T3** | R2 数据增强与上传编排 | R2-a/R2-b/R2-d | `src/services/zipService.ts`、`src/hooks/useAppState.tsx`、`tests/v16-parse.test.ts`(新) | T1 | P0 | 仅 slice 失败项带 `folderPath`/`path`，整包级失败留空；两上传分支"确认文件后清空 + 有 skipped 才写入"；toast 改引导文案且 3 秒不变；`clearParseIssues` 在 actions 对象与依赖数组**两处**装配成功入库/重复提示/进度/坏包隔离不变；云端路径不写该字段 |
| **T4** | R2 失败面板 UI | R2-c/R2-e | `src/components/workspace/ParseIssuesPanel.tsx`(新)、`src/components/workspace/UploadZone.tsx`、`tests/v16-parse-ui.test.ts`(新) | T1、T3 | P0 | ProgressBar 下方条件渲染；0 失败不显示；默认展开、折叠不清数据、关闭清数据；逐条三级信息、`folderPath` 缺失显示「—」、`path` 缺失回退 name；>20 条面板内滚动；切分段往返仍在 |
| **T5** | R1 UI 契约同步与全量回归 | R1-e + 兼容 | `src/components/workspace/LibrarySearch.tsx`(仅注释/契约同步)、`tests/v15-qa-ui.test.ts`、`tests/v15-regression.test.ts` | T2、T4 | P1 | 整体勾选/单勾/浏览/拉取/去打包/空态/零网络与 v15 一致；`selectedPackIds` 仍唯一；`npm test` 全绿；`npm run build`（tsc）通过；`package.json` 零新增依赖 |

### 5.1 任务依赖图

```mermaid
graph LR
  T1[T1 状态与类型底座] --> T2[T2 R1 纯函数与断言收口]
  T1 --> T3[T3 R2 数据增强与编排]
  T1 --> T4[T4 R2 失败面板 UI]
  T3 --> T4
  T2 --> T5[T5 R1 UI 同步与全量回归]
  T4 --> T5
```

---

## 6. 共享知识 / 跨文件约定（工程师必读）

| # | 约定 | 唯一来源 / 落点 |
| --- | --- | --- |
| 1 | **匹配口径唯一来源** | `matchesLibraryMod` / `matchesLibraryUnit` 在 `utils/librarySearch.ts`，内部复用私有 `matches` + `collectFileTreeStrings`；`searchLibrary` 与退化分支只调它们。**禁止在组件或 reducer 另写一套匹配**。 |
| 2 | **父名退化口径** | 归一化 query 统一 `trim().toLowerCase()`（`searchLibrary:228`）；退化条件＝该 unitKey 组无任何子模组命中 **且** `matchesLibraryUnit(unitKey, query)`；正常命中优先、空 query 零退化。 |
| 3 | **children 来源** | folder 单元 children 只从命中 hits 按 unitKey 取（`safeHits.filter`），**不再** `safeMods.filter` 全部兄弟；self/cloud 分支与 `pushUnit` 不动。 |
| 4 | **统计复用 pushUnit** | `childCount/fileCount/totalSize` 全部由 `pushUnit` 从 children 现算；目录路径仍 `formatModFullPath(代表模组)`（代表模组取 safeMods 中该 unitKey 首个），不改口径。 |
| 5 | **勾选唯一数据源** | `selectedPackIds`；R1 过滤只改变展示与统计，不改变任何勾选写入路径；不新增第二份勾选态。 |
| 6 | **skipped 向后兼容** | `folderPath`/`path` 为可选；所有既有 `{name, reason}` 字面量继续合法；整包级失败不伪造路径。 |
| 7 | **会话态不持久化** | `lastParseIssues` 只存内存；`SET_LAST_PARSE_ISSUES` 不触发任何 `saveMeta`/`saveMod`；刷新与 `HYDRATE_LIBRARY` 归零。 |
| 8 | **云端边界** | 云端单元 children 恒单条、不可勾选、「拉取」入口不变；云端拉取失败不进 `lastParseIssues`。 |
| 9 | **零网络 / 只读铁律** | 不碰下载主流程、`files.json` 只读、API Key/token 隐私、`writeManifest`、`Portal`、图片 MIME、勾选改名、`Mods.zip`、浏览位置记忆。 |
| 10 | **actions 装配双写** | `useAppState.tsx` 的 actions 对象（`:1813-1863`）与 `useMemo` 依赖数组（`:1864-1914`）必须同步加 `clearParseIssues`，否则闭包陈旧。 |

---

## 7. 测试要点（QA 覆盖清单）

### 7.1 R1 对应 PRD 验收

| 编号 | 用例 | 期望 |
| --- | --- | --- |
| R1-a | 父组 29 个子模组，仅 X 的元数据/fileTree 含 `239`，搜索 `239` 并展开 | 单元仍在、标题/目录路径不变；children **只 1 条 X**；大小写不敏感、子串匹配 |
| R1-a | 命中字段矩阵：name / manifest.Name / author / uniqueId / rootFolder / updateKeys / nexusModIds / fileTree 节点名 / fileTree 路径 | 各字段单独命中均进入 children；`searchLibrary` 扁平契约与字段口径不变 |
| R1-b | 搜索框为空或仅空白，展开 folders 单元 | children 为整组全部子模组；`childCount/fileCount/totalSize` 与 v15 逐项相等；v15 空 query 测试全绿 |
| R1-c | `239` 只命中父 unitKey、无子模组命中 | 仍显示该单元，children 退化为整组全部子模组；无"有单元但展开为空"；判定共用归一化 query |
| R1-c | 父名命中 + 另一子模组正常命中 | 正常命中优先：该组只显示命中的子模组，不因父名命中而整组展开 |
| R1-d | 过滤后仅剩 N 项 | 副信息「N 个子模组 · Σ文件数 · Σ大小」按 N 项重算；目录路径仍 `formatModFullPath` |
| R1-e | 云端命中单元 | children 单条、不可勾选、仍显示「拉取」；不受本地过滤影响 |
| R1-e | 勾选后改关键词 / 点「去打包（已选 N）」 | 整体勾选/单勾/浏览/空态/零网络与 v15 一致；`selectedPackIds` 唯一来源 |

### 7.2 R2 对应 PRD 验收

| 编号 | 用例 | 期望 |
| --- | --- | --- |
| R2-a | 某 slice manifest `JSON Parse error` | skipped 项含 `name`(末级名)、`reason`、`folderPath=slice.location.folderPath`、`path=slice.location.manifestPath` |
| R2-a | 空包 / 无 manifest / 整包异常 / 单 zip 循环内 catch | skipped 项无 `folderPath`/`path`（undefined），面板兜底显示，不伪造 |
| R2-b | 上传完成后查 state | `lastParseIssues`＝skipped 原样；刷新 / `HYDRATE_LIBRARY` 后为 `[]`；存储键无新增 |
| R2-b | 连续两次上传 | 第二次开始时旧清单已清空，完成后只显示第二次失败项 |
| R2-c | N>0 上传完成 | ProgressBar 下方出现面板，默认展开；逐条三级信息；`folderPath` 缺失显示「—」、`path` 缺失回退 name |
| R2-c / Q2/Q3 | 折叠/展开、>20 条 | 折叠仅收视觉、数据保留；全部列出、面板内滚动、无硬上限 |
| R2-c | local → library → pack → local | 面板仍在（会话态跨分段保留） |
| R2-d | 有失败时的 toast | 文案「N 个文件无法解析，详情见上传区下方」，3 秒后消失；面板仍在 |
| R2-e | 0 失败上传 | 不显示面板、不写失败 toast；成功入库/重复提示/进度 reading→unzip→manifest→done/坏包隔离不变 |
| R2-e | 云端拉取失败 | 不出现在面板/ `lastParseIssues` 中 |

### 7.3 v12–v15 旧测试兼容

| 项 | 期望 |
| --- | --- |
| `tests/v15-pure.test.ts:166-193`、`tests/v15-qa-pure.test.ts:84-101` | **唯一两处**按 §0 更新断言；其余断言（self 退化、Q1 剥离、cloud 单元、脏数据兜底、目录路径）不动 |
| `tests/v15-qa-pure.test.ts:47-82`、`tests/v15-pure.test.ts:196-220` 空 query 用例 | 行为与 v15 完全一致，原断言不改、全绿 |
| `tests/v4.test.ts`、`tests/v4-extra.test.ts` 等 `searchLibrary` 断言 | 扁平 `LibraryHit[]` 契约保留，原断言不改、全绿 |
| `tests/v15-ui.test.ts`、`tests/v15-qa-ui.test.ts`、`tests/v15-regression.test.ts` | 勾选/半选/浏览/滚动/打包/Mods.zip 原断言不改、全绿 |
| `package.json` | 零新增依赖；`npm test` 全通过；`npm run build`（tsc）通过 |

---

## 8. Anything UNCLEAR（PRD 三项默认值已全部采信，无待确认项）

| 项 | 默认决策（已纳入设计） |
| --- | --- |
| Q1 父名命中 | 纳入为退化分支：仅无子模组命中时按父名返回整组，不改变正常命中优先级；判定与子模组共用归一化 query |
| Q2 面板默认态 | 默认展开，可手动折叠 |
| Q3 失败项上限 | 不设硬上限，全部列出、面板内滚动 |
| 图一命中的代表模组 | `directoryPath` 取 safeMods 中该 unitKey 首个（与 v15 完全一致），不因 children 变小而改变 |
| 退化分支与旧测试 | 旧测试父名（如 `合集`）与 query（`A Mod`/`25144`）不匹配，退化不触发；`searchLibrary` 的 hits 断言不受影响 |
