# v23 系统设计：iOS 风格层级文件夹树 + 四态排序 + 按文件夹加速检测

> 架构师：高见远（Gao） · 基于已确认 PRD v23
> 项目：`/workspace/stardew-mod-helper`（React 18 + TypeScript + Context/useReducer，iPhone Safari，720 模组 / 312MB）
> 约束：**本轮只做设计，不写业务代码**；沿用现有栈；零新增第三方依赖；不碰非 Premium 只读公开端点铁律；不破坏 iOS Portal/fixed 既有模式；不碰悬浮菜单。

---

## 0. 回传摘要（给主理人）

| 项 | 最终决定 |
|---|---|
| 文件夹树 | 新增纯函数 `buildFolderTree`：由 `groupPath`（剥离前导 `Mods` 等通用容器）逐段 + `rootFolder` 末段构建真实多层级树；不再用 `unitKeyOf` 拉平。卡片挂在路径末级节点；同目录多模组聚合；空路径进「未分组模组」节点。 |
| 图二修复 | `②功能/Animal Husbandry` 这类旧「顶层并排」来自 `unitKeyOf` 只按完整 groupPath 建键、只取末段做标题。新树按完整路径建层级，`Animal Husbandry` 等自动成为 `②功能` 的后代。 |
| 排序 | `SortMode` 扩为四态，同一按钮轮换 `名称 → 状态 → 文件夹 → ID → 名称`，菜单显示当前排序名；`folder` 按 `rootFolder`（末级文件夹名）而非 `manifest.Name`。 |
| 检测范围 | 文件夹标题行独立勾选框（父勾选级联子树 + 半选），顶部按钮 0 勾选=全量、≥1=所选文件夹；组件从树解析出 `targetLocalIds` 传给 `checkUpdates(false, ids)`，服务层跨节点 Set 去重。 |
| 勾选隔离 | 新增**独立会话字段** `folderTreeUi`（`checkedFolderKeys` / `expandMode` / `expandedOverrides`），只写该字段；绝不触碰 `selectedPackIds`（打包 UUID + 下载页 `mod:`）与 `selectedUpdateIds`。 |
| 加速 | 本次检测内按 `nexusModId` 建 **snapshot Promise 缓存**（files.json + GraphQL 各一次，in-flight 合并）；并发 worker 3→6，网络槽位上限 12（=6×2，守住旧测试 `≤ concurrency*2`）；429 指数退避+抖动+动态降并发，恢复上限 12、下限 4。 |
| 纯函数基线 | `compareVersions` / `pickLatestFile` / `decideUpdateStatus` / `findFileByVersion` / `extractNexusModIds` 一行不改；`detectModUpdate` / `detectAllUpdates` 只加**可选尾参**，旧 3/4 参调用零回归。 |
| 进度 | `SET_CHECKING_IDS` 只置本次范围；`APPLY_UPDATE_RESULT` 每完成一条从 `checkingIds` 移除一条，UI 显示 `done/total`，分母即所选范围。 |
| 搜索态边界 | `LibrarySearch.tsx` / `searchLibrary` / `groupLibraryHits` 完全不改；搜索态仍是平铺分组，树只在 `LocalModLibrary` 的非搜索段渲染。 |
| 任务 | 5 个任务；T01 契约与配置、T02 状态动作、T03 加速服务、T04 树 UI、T05 测试回归。T02 与 T03 可并行（契约已由 T01 固定）。无新增依赖。 |

---

# Part A：系统设计

## 1. 实现方案

### 1.1 核心难点与总体判断

| 难点 | 现有事实（已复核行号） | 本轮处理 |
|---|---|---|
| 假层级 | `LocalModLibrary.tsx:102-125` 用 `unitKeyOf`（`librarySearch.ts:156`）按完整 `groupPath` 建键、只取末段做 `label`，深层路径被拉平到顶层 → 图二 | 新建 `utils/folderTree.ts`，按路径分段建真实树；`unitKeyOf` 仅在搜索态继续保留原有语义 |
| 路径口径不统一 | `formatModFullPath`（`format.ts:42-66`）已做「groupPath 末段与 rootFolder 首段重叠去重」；`groupPath` 来自 `zipService.ts:262` 的 `parentFolderPath(location.folderPath)` | 抽取 `modPathSegments()` 为唯一路径口径，`formatModFullPath` 改为调用它（行为不变），树也调用它 |
| 三态勾选污染风险 | `selectedPackIds` 同时承载打包 UUID 与下载页 `mod:`（`selectionKeys.ts` / v20 已验证），`selectedUpdateIds` 是 v21 新增 UUID 态 | 文件夹勾选用**第四套独立字段** `folderTreeUi.checkedFolderKeys`，reducer 新 action 只写该字段 |
| 检测范围传递 | `useAppState.tsx:875-937` 的 `checkUpdates(force)` 硬编码 `state.localMods` 与 `SET_CHECKING_IDS` 全量 | 改为 `checkUpdates(force = false, targetLocalIds?: string[])`；只在有值时过滤；mock 旧单参调用照常工作 |
| 429 与重复请求 | `updateService.ts:194-248` 每个 modId 都 `Promise.all(files.json, GraphQL)`；`detectAllUpdates:254-293` worker=3（`config/index.ts:23`）；`nexusApi.ts:48-50` 遇 429 直接抛/GraphQL 吞成 null | snapshot Promise 缓存 + `AdaptiveLimiter` + `withRetryOn429`；GraphQL 仅在 429 时通过可选 hook 发信号，返回语义仍是 null |
| 720 卡片性能 | 当前 `LocalModLibrary` 一次渲染全部 `units`；深层展开后卡片量大 | `useMemo` 建树 + `React.memo` 节点行 + 默认只顶层展开 + `content-visibility:auto` 渐进增强；**不引入虚拟滚动库** |

### 1.2 (a) 文件夹树：数据结构、构建、渲染、性能

#### 路径归一（唯一口径）

```
modPathSegments(mod):
  1. groupSegments = stripGenericContainers(mod.groupPath).split('/')   // 复用 config.libraryGrouping.genericContainerSegments，大小写不敏感、多级前导剥离
  2. rootSegments  = segments(mod.rootFolder)
  3. 从 groupSegments 尾部与 rootSegments 头部做最大重叠去重（与 formatModFullPath 现有算法一致）
  4. parts = [...groupSegments, ...rootSegmentsAfterOverlap]
  5. 再对 parts 做一次前导通用段剥离（覆盖 groupPath 为空、rootFolder='Mods' 的旧数据）
  6. parts.length === 0 → 归入「未分组模组」
```

- 模组在树中的路径 = `parts.join('/')`；节点 key = `folder:${path}`；未分组节点 key = `folder:@ungrouped`。
- 同一路径的多个模组进入同一个 `node.mods`（满足「同末级目录可多模组」）。
- 若某节点既有 `children` 又有 `mods`（真实文件系统完全可能：`功能/X` 下既有模组又有子目录 `功能/X/Y`），**不引入虚拟中间节点**：子节点行在上、本节点卡片在下，保持路径语义真实。
- `stripGenericContainers` 继续只做「前导」剥离，不改中间段，避免误伤用户自建同名目录。

#### 建树算法（O(N·D)，D 为路径深度，通常 ≤6）

```
buildFolderTree(mods):
  roots: FolderTreeNode[] = []
  byKey: Map<string, FolderTreeNode> = new Map()
  for mod of mods:
    parts = modPathSegments(mod)
    if parts.length === 0: target = ungrouped
    else:
      cursor = roots
      for i in 0..parts.length-1:
        key = 'folder:' + parts[0..i].join('/')
        node = byKey.get(key) ?? createNode(key, parts[i], path, depth=i)
        cursor.push(node) if not present
        cursor = node.children
      target = node
    target.mods.push(mod)
  // 自底向上聚合 subtreeModIds（Set 去重转数组），供勾选级联与检测范围复用
  // allNodes = DFS(roots) + ungrouped（若有）
  return { roots, ungrouped, byKey, allNodes }
```

#### 递归渲染

- 新组件 `FolderTreeNodeRow.tsx`：`memo` 包裹，接收 `node`、`depth`、`expandMode`、`overrides`、回调；自身递归渲染 `node.children`，卡片由 `LocalModCard` 渲染。
- 节点行结构：左侧勾选框（三态）→ 折叠箭头按钮 → 📁 名称（计数）→ 右侧辅助信息（模组数/半选文案）；`aria-label` 明确「勾选 文件夹 X」「展开/折叠 X」。
- 勾选框与折叠箭头是**两个独立控件**，点击任一不触发另一个（`stopPropagation` 仅在必要处使用，测试可用 label 直接定位）。
- 折叠态：`isExpanded(node) = overrides[node.key] ?? (expandMode === 'all' ? true : expandMode === 'none' ? false : node.depth === 0)`。默认仅顶层展开；深层折叠；手动切换写 `overrides`；「全部展开/折叠」清 `overrides` 并置 `expandMode`。
- 性能：树 `useMemo([state.localMods])`；节点行 `memo`；卡片保持 `LocalModCard`；CSS 对节点 section 加 `content-visibility:auto; contain-intrinsic-size: 720px`（Safari 支持时生效，不支持自动降级）。**不做虚拟滚动**：默认折叠把首屏控制在数十行；「全部展开」是用户主动行为，接受一次性成本，风险见 §8。

### 1.3 (b) 四态排序：键函数与轮换

- `SortMode = 'name' | 'status' | 'folder' | 'modId'`（`types/workspace.ts`）。
- 轮换表唯一来源 `utils/librarySort.ts`：`SORT_MODES = ['name','status','folder','modId']`；`nextSortMode()` 取模循环；`SORT_LABELS = { name:'名称 A–Z', status:'状态优先', folder:'文件夹', modId:'Nexus ID' }`。
- 按钮不变：`LibraryActionsMenu` 同一排序行显示 `排序：${SORT_LABELS[sort]}`（副标题仍可保留说明），点击调用 `onToggleSort`；`LocalModLibrary` 内改为 `actions.setLibrarySort(nextSortMode(state.librarySort))`。
- 模组比较 `compareModsBySort(a, b, mode)`：
  - `name`：`name.localeCompare(...,'zh-CN')`，空名排后（沿用现有防御）。
  - `status`：`outdated(0) < latest(1)`，同级再按 name。
  - `folder`：**先按 `rootFolder`**（需求 B3 明确），再按 `formatModFullPath` 全路径，再按 name；绝不拿 `manifest.Name` 比。
  - `modId`：取 `nexusModIds[0]`（无 ID 视为 `Number.MAX_SAFE_INTEGER` 排后），再按 name。
- 节点比较 `compareNodesBySort(a, b, mode)`：
  - `folder`：按 `node.name.localeCompare`；此时层级顺序与文件夹名一致，最直觉。
  - 其余三态：取各自 `subtreeModIds` 中按 `compareModsBySort` 最小的模组作为代表比较，代表相同再按 `node.name`。
- `sortedMods` 仍用于卡片顺序（树内每个 `node.mods` 按当前 mode 排）；树节点顺序由 `compareNodesBySort` 排；两者都进 `useMemo`。

### 1.4 (c) 按文件夹检测：范围传递链路

```
LocalModLibrary 勾选框
  → actions.setFolderCheck(collectDescendantKeys(node), selected)   // 父勾选显式下发整棵子树的 key
  → reducer 只改 folderTreeUi.checkedFolderKeys
  → 组件 useMemo: checkedSet → resolveCheckModIds(index, checkedSet) → targetLocalIds
  → 顶部按钮 onClick:
       checkedSet.size === 0  → actions.checkUpdates(false)              // 全量，文案完全兼容旧测试
       checkedSet.size >  0  → actions.checkUpdates(false, targetLocalIds) // 所选，跨节点 Set 去重
  → checkUpdates 过滤 state.localMods → SET_CHECKING_IDS(scopeIds)
  → detectAllUpdates(scopeMods, ..., force, { scopeCount })
  → 每条 onResult: APPLY_UPDATE_RESULT（同时从 checkingIds 移除该 id）+ dbService.saveMod
  → 收集本次 runResults（不依赖 detectAllUpdates 返回值，兼容现有 mock 返回 {}）
  → 若 runResults 中 outdated > 0：SET_UPDATE_SELECT(本次 outdated id) + SET_LIBRARY_SORT('status')
  → toast 带「所选 N 个文件夹」前缀
```

- 顶层按钮文案：`检测全部` / `检测所选 N 个文件夹`；检测中显示 `检测中 done/total`，`total = 初始 checkingIds.length`。
- 陈旧勾选 key（模组已删除）在 `resolveCheckModIds` 后得到空集合：`checkUpdates` 收到空 `targetLocalIds` 时直接 toast「所选文件夹暂无模组」并返回，**不误触发全量**。
- 若勾选了父与子，`targetLocalIds` 用 `Set` 去重，只检测一次；按钮 N 显示勾选框数量（父子各计 1），语义为「所选文件夹范围数」。

### 1.5 (d) 加速方案与纯函数影响

四层措施，全部只读公开端点 `files.json` + v2 GraphQL：

1. **请求去重 / in-flight 合并**：本次检测内 `createSnapshotProvider()` 持有 `Map<number, Promise<ModRemoteSnapshot>>`。同一 `nexusModId` 无论被多少 LocalMod 引用，`getSnapshot(id)` 只创建一次 `Promise.all([files, version])`，其余调用直接复用同一个 Promise（合并同刻在途请求）。`nexusModIds` 本身已在 `extractNexusModIds` 去重，此处解决的是**跨模组**共享。
2. **缓存保留**：`lastCheckedAt` 10min + `!degraded` 的旧缓存逻辑完全保留（`config.update.cacheTtlMs` 不变）；snapshot 缓存是「本次 run 级」，不跨 run、不写 IndexedDB。
3. **并发**：worker 从 3 调到 `APP_CONFIG.update.concurrency = 6`；`AdaptiveLimiter` 网络槽位上限 `concurrency * 2 = 12`，下限 4。旧测试断言 `maxActive <= APP_CONFIG.update.concurrency * 2` 因此仍成立（12 是上限而非超限）。
4. **429 退避 + 动态降并发**：`withRetryOn429` 统一处理，最多 3 次尝试，`delay = min(base * 2^(attempt-1), max) * (1 ± jitter)`；`Retry-After` 存在时作为下限。`noteRateLimited()` 将 limiter 上限减半（最低 4）并设置冷却窗口；连续成功后每次 +2 恢复，直到 12。GraphQL 原本把 429 吞成 null，改为在 `graphqlRequest` 增可选 `onRateLimited` hook（**仅在 429 调用**，返回仍为 null），由 snapshot provider 置标志后转成可重试的 429 错误；hook 缺省时所有现有测试行为不变。

**对 704 测试的影响面**：

| 测试关注点 | 影响 |
|---|---|
| `compareVersions` / `pickLatestFile` / `decideUpdateStatus` / `findFileByVersion` / `extractNexusModIds` | 零改动 |
| `detectAllUpdates(mods,key,onResult,force)` 4 参调用（v3/v6/v8） | 第 5 参 `options?` 可选，零改动 |
| `detectModUpdate(mod,key,gameId)` 3 参调用 | 第 4 参 `provider?` 可选；缺省时内部退化成「每次调用自建 provider」，行为等价旧版 |
| 并发断言 `maxActive <= concurrency*2` | 生效；上限同为 12 |
| 网络错误 / 非 429 失败 | 不重试、不加延迟，旧退化文案与 `degraded:true` 不变 |
| `checkUpdates(false)` 单参 mock | 新第 2 参可选，mock 忽略即可 |
| 初始态精确 12 键断言（`v15-qa-reducer` / `v16-parse`） | `folderTreeUi` 在 `createWorkspaceInitialState()` 中定义为**非枚举**属性（与 `lastParseIssues` 同一手法），断言不破；`useAppState.createInitialState()` 显式补回为可枚举字段，生产态正常透传 |
| `SET_LIBRARY_SORT` 非法值忽略测试（v21） | 校验集合从 2 个扩到 4 个，仍拒绝 `'unknown'` |
| 检测后 `librarySort === 'status'`（v20/v21） | 有 outdated 时仍切换；无 outdated 时**保持当前排序**（新行为，旧测试未覆盖反向断言） |

---

## 2. 文件列表（相对路径）

| 文件 | 性质 | 职责 |
|---|---|---|
| `src/types/workspace.ts` | 修改 | `SortMode` 扩四态；新增 `FolderTreeUiState`；`WorkspaceState` 增 `folderTreeUi` 字段 |
| `src/config/index.ts` | 修改 | `update.concurrency: 3 → 6`；新增 `update.retry`（maxAttempts/baseDelayMs/maxDelayMs/jitterRatio/cooldownMs）；`libraryGrouping` 不变 |
| `src/utils/format.ts` | 修改 | 抽取并导出 `modPathSegments()`；`formatModFullPath()` 改为复用它，行为不变 |
| `src/utils/librarySort.ts` | 新增 | 四态常量、标签、轮换、模组/节点比较器（纯函数） |
| `src/utils/folderTree.ts` | 新增 | `buildFolderTree`、子树 key/modIds 收集、三态勾选判定、范围解析（纯函数） |
| `src/utils/errors.ts` | 修改 | `NexusApiError` 增可选 `retryAfterMs?`（构造尾参可选，旧断言不破） |
| `src/services/nexusApi.ts` | 修改 | `request()` 解析 `Retry-After` 写入错误；`graphqlRequest()` 增可选 `onRateLimited` hook（仅 429 触发，其余语义不变） |
| `src/services/requestRetry.ts` | 新增 | `withRetryOn429` + `AdaptiveLimiter`（退避/抖动/冷却/动态并发，唯一 429 处理点） |
| `src/services/updateScheduler.ts` | 新增 | `ModRemoteSnapshot`、`SnapshotProvider`、`createSnapshotProvider`（Promise 去重 + limiter + 重试编排） |
| `src/services/updateService.ts` | 修改 | `detectModUpdate` 加可选 provider；`detectAllUpdates` 加可选 options；缓存/纯函数保持 |
| `src/hooks/workspaceReducer.ts` | 修改 | `folderTreeUi` 初值（非枚举）+ 4 个新 action；`SET_LIBRARY_SORT` 收四态；`APPLY_UPDATE_RESULT` 收缩 `checkingIds`；`HYDRATE_LIBRARY` 重置会话字段 |
| `src/hooks/useAppState.tsx` | 修改 | `createInitialState` 补 `folderTreeUi`；`AppActions` 扩展；`checkUpdates(force, targetLocalIds?)`；runResults 收集、条件切排序、范围 toast；文件夹 UI actions |
| `src/components/workspace/LocalModLibrary.tsx` | 修改 | 用树替换 `units`；文件夹标题勾选框 + 折叠；顶部按钮范围/进度；排序轮换；更多操作传 expand props |
| `src/components/workspace/FolderTreeNodeRow.tsx` | 新增 | `memo` 递归节点行（勾选框 + 折叠 + 子节点 + 卡片） |
| `src/components/workspace/LibraryActionsMenu.tsx` | 修改 | `sortLabel` 四态；新增可选 `onExpandAll` / `onCollapseAll` 两行（Portal/fixed 布局不动） |
| `tests/v23-folder-tree.test.ts` | 新增 | 树构建/归一/三态/范围去重/四态排序纯函数测试 |
| `tests/v23-update-speed.test.ts` | 新增 | snapshot 去重、in-flight 合并、429 退避、动态并发、旧签名回归 |
| `tests/v23-ui.test.tsx` | 新增 | 勾选级联、折叠独立、顶部按钮范围、更多操作两行、搜索态不走树 |
| `package.json` | 核验不改 | 确认依赖仍为 `jszip/react/react-dom`，devDeps 无虚拟滚动/新增库 |

> `LibrarySearch.tsx`、`utils/librarySearch.ts`、`FloatingSelectionMenu.tsx`、`utils/portal.ts`、`components/ui/Portal.tsx` 本轮**不改**。

---

## 3. 数据结构与接口

### 3.1 新增 / 修改的 State

```ts
// types/workspace.ts
export type SortMode = 'name' | 'status' | 'folder' | 'modId';

export type FolderExpandMode = 'default' | 'all' | 'none';

/** 文件夹树 UI 会话态：与三套勾选完全隔离，绝不持久化。 */
export interface FolderTreeUiState {
  /** 节点 key：'folder:<normalized-path>' 或 'folder:@ungrouped' */
  checkedFolderKeys: string[];
  expandMode: FolderExpandMode;
  /** 单个节点手动覆盖；优先于 expandMode */
  expandedOverrides: Record<string, boolean>;
}

// WorkspaceState 增补
folderTreeUi: FolderTreeUiState;
```

初值：`{ checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} }`。
`createWorkspaceInitialState()` 中对该字段 `Object.defineProperty(..., { enumerable: false })`；`useAppState.createInitialState()` 显式展开为普通可枚举字段；`HYDRATE_LIBRARY` 重置。

### 3.2 Action 签名

```ts
// workspaceReducer.ts — WorkspaceAction 增补
| { type: 'SET_FOLDER_CHECK'; keys: string[]; selected: boolean }
| { type: 'CLEAR_FOLDER_CHECK' }
| { type: 'SET_FOLDER_EXPAND_MODE'; mode: FolderExpandMode }
| { type: 'TOGGLE_FOLDER_EXPAND'; key: string }
```

语义：
- `SET_FOLDER_CHECK(true)`：`Set` 去重追加；`false`：批量移除。**不写任何其它字段**。
- `CLEAR_FOLDER_CHECK`：仅清空 `checkedFolderKeys`，保留展开态。
- `SET_FOLDER_EXPAND_MODE`：置模式并清空 `expandedOverrides`。
- `TOGGLE_FOLDER_EXPAND`：只改 `expandedOverrides[key]`。
- `SET_LIBRARY_SORT`：合法集合改为四态；非法值仍原样返回 state。
- `APPLY_UPDATE_RESULT`：在原有 `localMods` 更新基础上，`checkingIds = checkingIds.filter(id => id !== action.id)`。

### 3.3 AppActions 增补

```ts
checkUpdates(force?: boolean, targetLocalIds?: string[]): Promise<void>;
setFolderCheck(keys: string[], selected: boolean): void;
clearFolderCheck(): void;
setFolderExpandMode(mode: FolderExpandMode): void;
toggleFolderExpand(key: string): void;
// setLibrarySort(sort: SortMode) 已存在，签名不变
```

### 3.4 树节点与纯函数

```ts
// utils/folderTree.ts
export interface FolderTreeNode {
  key: string;                 // 'folder:' + path；未分组为 'folder:@ungrouped'
  name: string;                // 该段显示名；未分组为 '未分组模组'
  path: string;                // 归一后的完整路径
  depth: number;               // 顶层=0
  children: FolderTreeNode[];
  mods: LocalMod[];            // 可非空同时 children 非空
  subtreeModIds: string[];     // 自底向上去重聚合
}

export interface FolderTreeIndex {
  roots: FolderTreeNode[];              // 不含未分组节点
  ungrouped: FolderTreeNode;            // 可能 mods=[]，UI 按长度决定是否渲染
  byKey: Map<string, FolderTreeNode>;   // 含 ungrouped
  allNodes: FolderTreeNode[];           // DFS 顺序 + ungrouped
}

export function buildFolderTree(mods: LocalMod[]): FolderTreeIndex;
export function modPathSegments(mod: Pick<LocalMod,'groupPath'|'rootFolder'>): string[]; // 从 format.ts 再导出
export function collectDescendantKeys(node: FolderTreeNode): string[];                  // 含自身
export function resolveCheckModIds(index: FolderTreeIndex, checked: ReadonlySet<string>): string[];
export function getFolderCheckState(
  node: FolderTreeNode,
  checked: ReadonlySet<string>,
): 'checked' | 'indeterminate' | 'unchecked';

// utils/librarySort.ts
export const SORT_MODES: readonly SortMode[];
export const SORT_LABELS: Record<SortMode, string>;
export function nextSortMode(mode: SortMode): SortMode;
export function compareModsBySort(a: LocalMod, b: LocalMod, mode: SortMode): number;
export function compareNodesBySort(a: FolderTreeNode, b: FolderTreeNode, mode: SortMode): number;
```

三态判定：`checked` = 自身 key 在集合中；`indeterminate` = 自身未勾选但任一后代 key 在集合中；否则 `unchecked`。父勾选时组件下发 `collectDescendantKeys(node)`，**所有后代 key 都进集合**，因此父显示 `checked`，半选出现在「部分后代被单独勾选」时（符合父勾选级联 + 半选的确认交互）。

### 3.5 检测服务签名

```ts
// services/requestRetry.ts
export interface RetryOptions {
  maxAttempts?: number;    // 默认 APP_CONFIG.update.retry.maxAttempts
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  onRateLimited?: (retryAfterMs?: number) => void; // 供 limiter 降并发
}
export async function withRetryOn429<T>(task: () => Promise<T>, options?: RetryOptions): Promise<T>;
export class AdaptiveLimiter {
  constructor(max?: number, min?: number);
  run<T>(task: () => Promise<T>): Promise<T>;
  noteRateLimited(retryAfterMs?: number): void;
  noteSuccess(): void;
}

// services/updateScheduler.ts
export interface ModRemoteSnapshot { files: ModFile[]; version: string | null }
export type SnapshotProvider = (modId: number) => Promise<ModRemoteSnapshot>;
export function createSnapshotProvider(
  apiKey: string,
  gameId: number,
  limiter: AdaptiveLimiter,
): SnapshotProvider;

// services/updateService.ts（修改）
export async function detectModUpdate(
  localMod: LocalMod,
  apiKey: string,
  gameId: number = APP_CONFIG.gameId,
  provider?: SnapshotProvider,       // 新增可选；缺省=self provider，旧行为
): Promise<UpdateDetectionResult>;

export interface DetectAllOptions {
  scopeCount?: number;               // 仅用于日志/toast，不影响算法
  limiter?: AdaptiveLimiter;         // 缺省内部新建
}
export async function detectAllUpdates(
  mods: LocalMod[],
  apiKey: string,
  onResult: (id: string, result: UpdateDetectionResult) => void,
  force = false,
  options?: DetectAllOptions,        // 新增可选；旧 4 参调用零改动
): Promise<Record<string, UpdateDetectionResult>>;
```

`nexusApi.ts` 两处精确改动：
- `request()`：`new NexusApiError(..., response.status, path, retryAfterMs)`，尾参可选。
- `graphqlRequest(query, variables, key, requireKey = true, onRateLimited?: (ms?: number) => void)`：仅当 `response.status === 429` 时调用 hook，然后照旧 `return null`。

---

## 4. 程序调用流程（Mermaid 时序图）

### 4.1 勾选文件夹 → 检测所选 → 加速链路

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户(iPhone Safari)
    participant UI as LocalModLibrary
    participant T as folderTree(纯函数)
    participant A as useAppState.checkUpdates
    participant R as workspaceReducer
    participant S as updateService
    participant P as updateScheduler/SnapshotProvider
    participant L as AdaptiveLimiter
    participant N as nexusApi(files/GraphQL)
    participant D as dbService

    U->>UI: 勾选「②功能」标题框
    UI->>T: collectDescendantKeys(node)
    T-->>UI: 子树 keys(含自身)
    UI->>A: setFolderCheck(keys, true)
    A->>R: SET_FOLDER_CHECK
    R-->>UI: state.folderTreeUi.checkedFolderKeys 更新
    UI->>T: resolveCheckModIds(index, checkedSet)
    T-->>UI: targetLocalIds(跨节点去重)

    U->>UI: 点「检测所选 N 个文件夹」
    UI->>A: checkUpdates(false, targetLocalIds)
    A->>A: 过滤 localMods → scopeMods；空则 toast 并返回
    A->>R: SET_CHECKING_IDS(scopeIds)
    A->>S: detectAllUpdates(scopeMods, key, onResult, false, {scopeCount})

    loop worker pool (≤6)
        S->>P: detectModUpdate(mod, key, gameId, provider)
        P->>P: getSnapshot(nexusModId) 查 Map
        alt 首次 / 无在途
            P->>L: run(files.json)
            L->>N: fetchFiles(modId)
            N-->>L: 200 files / 429
            P->>L: run(GraphQL version)
            L->>N: fetchGraphqlMod(modId)
            N-->>L: version / 429(hook)
            L->>P: snapshot(files, version) 写入 Map Promise
        else 命中在途/已缓存
            P-->>P: 复用同一 Promise，不重复请求
        end
        alt HTTP 429
            N->>L: onRateLimited(retryAfterMs)
            L->>L: 上限减半(≥4) + 冷却
            P->>P: withRetryOn429 指数退避+抖动后重试
        end
        P-->>S: UpdateDetectionResult
        S->>A: onResult(id, result)
        A->>R: APPLY_UPDATE_RESULT(同时 checkingIds 移除 id)
        A->>D: saveMod({...mod, 新状态, lastCheckedAt})
    end

    S-->>A: results(不依赖返回值；本地 runResults 已收集)
    alt runResults 中 outdated > 0
        A->>R: SET_UPDATE_SELECT(本次 outdated ids)
        A->>R: SET_LIBRARY_SORT('status')
    else 无实际变化
        A->>A: 保持当前排序
    end
    A->>UI: toast「检测完成（所选 N 个文件夹）：…」
    A->>R: SET_CHECKING_IDS([])（防御性清空）
```

### 4.2 点击排序 → 四态轮换 → 树内重排

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant M as LibraryActionsMenu
    participant UI as LocalModLibrary
    participant LS as librarySort(纯函数)
    participant A as useAppState
    participant R as workspaceReducer
    participant T as folderTree(纯函数)
    participant ROW as FolderTreeNodeRow(memo)

    U->>M: 点击同一「排序」行
    M->>UI: onToggleSort()
    UI->>LS: nextSortMode(state.librarySort)
    LS-->>UI: 下一态(name→status→folder→modId→name)
    UI->>A: setLibrarySort(next)
    A->>R: SET_LIBRARY_SORT(next)
    R-->>UI: state.librarySort 更新并触发重渲染
    UI->>LS: compareModsBySort / compareNodesBySort(..., next)
    LS-->>UI: 卡片顺序 + 节点顺序
    UI->>T: 读取 useMemo 缓存的 FolderTreeIndex
    T-->>UI: roots / ungrouped(结构不变，仅排序)
    UI->>ROW: 传新 sort 与同 key 节点(memo 仅顺序相关项重渲)
    ROW-->>U: 树内按新键重排；菜单显示当前排序名
    Note over UI,M: 折叠态与文件夹勾选态完全不参与排序轮换
```

### 4.3 检测完成自动切排序（补链路）

```mermaid
sequenceDiagram
    autonumber
    participant A as checkUpdates
    participant C as runResults 累加器
    participant R as workspaceReducer
    A->>C: onResult(id,result) 时写入 runResults[id]
    A->>A: await detectAllUpdates(...)
    C-->>A: runResults
    alt Object.values(runResults).some(status==='outdated')
        A->>R: SET_LIBRARY_SORT('status')
        A->>R: SET_UPDATE_SELECT(outdated ids)
    else 全部 latest / 空
        A->>A: 不 dispatch SET_LIBRARY_SORT（B4 条件）
    end
```

---

# Part B：任务分解

## 5. 依赖包

| 包 | 结论 |
|---|---|
| `react@18` / `react-dom@18` / `jszip` | 沿用，不动 |
| `typescript` / `vite` / `vitest` / `tailwindcss` / `vite-plugin-pwa` | 沿用，不动 |
| 虚拟滚动（react-window / react-virtuoso 等） | **不引入**。理由：默认深层折叠已把首屏控制在几十行；`memo` + `content-visibility:auto` 足够；引入库会改测试依赖白名单（`v15-regression` 精确断言 deps），且 iOS Safari 滚动手感需重新验证。 |
| 新增包总数 | **0**。`package.json` 仅核验，不改。 |

## 6. 任务列表（按依赖顺序）

| ID | 任务名 | 源文件 | 依赖 | 优先级 | 说明 |
|---|---|---|---|---|---|
| **T01** | 契约与配置基础设施 | `src/config/index.ts`、`src/types/workspace.ts`、`src/utils/format.ts`、`src/utils/librarySort.ts`(新)、`src/utils/folderTree.ts`(新)、`package.json`(核验) | — | P0 | 固定四态 SortMode、FolderTreeUiState、路径唯一口径、排序纯函数、树纯函数、config 并发/退避常量。无新增依赖。此任务即本轮「基础设施」层，后续任务只消费其导出。 |
| **T02** | 状态与动作层 | `src/hooks/workspaceReducer.ts`、`src/hooks/useAppState.tsx`、`src/types/workspace.ts`(跟随 T01 微调) | T01 | P0 | folderTreeUi 初值/4 action、非枚举技巧、SET_LIBRARY_SORT 四态、APPLY_UPDATE_RESULT 收缩 checkingIds、checkUpdates 范围参数、runResults 条件切排序、actions 暴露。 |
| **T03** | 检测加速服务层 | `src/services/updateService.ts`、`src/services/nexusApi.ts`、`src/utils/errors.ts`、`src/services/requestRetry.ts`(新)、`src/services/updateScheduler.ts`(新) | T01（可与 T02 并行） | P0 | snapshot Promise 去重/合并、AdaptiveLimiter、429 退避抖动、可选尾参、纯函数零改。合并建议：若单人串行实施，可与 T02 合并为一个「状态+服务」任务以共享契约调试。 |
| **T04** | 树 UI 与排序 UI | `src/components/workspace/LocalModLibrary.tsx`、`src/components/workspace/FolderTreeNodeRow.tsx`(新)、`src/components/workspace/LibraryActionsMenu.tsx`、`src/components/workspace/LibrarySearch.tsx`(仅核验不改) | T01、T02 | P0 | 递归渲染、三态勾选、折叠/展开独立更多操作、顶部按钮范围/进度、四态轮换标签；搜索态边界核验。 |
| **T05** | 测试与回归集成 | `tests/v23-folder-tree.test.ts`(新)、`tests/v23-update-speed.test.ts`(新)、`tests/v23-ui.test.tsx`(新)、`docs/system_design-v23.md`(核验) | T01、T02、T03、T04 | P0 | 新增纯函数/服务/UI 测试；跑 `npm test` 确认 704 基线 + 新用例全绿；跑 `npm run typecheck` 与 `npm run build`。 |

**可合并任务标注**：T02 + T03 可合并为「状态 + 服务一体任务」（共享 `SnapshotProvider` 契约与 `checkUpdates` 签名，减少联调往返）；T04 内部不要再拆（一个组件族一次完成）。

## 7. 任务依赖图

```mermaid
graph LR
    T01[T01 契约与配置基础设施] --> T02[T02 状态与动作层]
    T01 --> T03[T03 检测加速服务层]
    T01 --> T04[T04 树 UI 与排序 UI]
    T02 --> T04
    T02 --> T05[T05 测试与回归]
    T03 --> T05
    T04 --> T05
    T02 -.可合并.-> T03
```

## 8. 共享知识（跨文件约定）

| 约定 | 内容 |
|---|---|
| 路径归一口径 | **唯一来源** `modPathSegments()`（`utils/format.ts`）：前导通用段剥离（`config.libraryGrouping.genericContainerSegments`）→ group/root 重叠去重 → 再剥前导。树与卡片「所在文件夹」文案必须一致；禁止在组件里另写 `split('/')` 分组。 |
| 树节点 key | `folder:${normalizedPath}`；未分组固定 `folder:@ungrouped`。会话态只存 key，不存节点对象。 |
| 排序轮换顺序 | `name → status → folder → modId → name`；唯一来源 `SORT_MODES` / `nextSortMode()`；显示名唯一来源 `SORT_LABELS`。 |
| folder 排序键 | `rootFolder` 优先，全路径兜底，name 收尾；**不得**使用 `manifest.Name`。 |
| 四套勾选命名空间 | ① `selectedPackIds`：打包 UUID + 下载页 `mod:`（v20 既有）② `selectedUpdateIds`：待更新 UUID ③ `folderTreeUi.checkedFolderKeys`：文件夹 key ④ `expandedOverrides`/`expandMode`：折叠态。新 action 只写 ③/④；`persistableSelection` 白名单不变，③/④ 永不落盘。 |
| 检测范围 | `checkUpdates(force, targetLocalIds?)`：`undefined` = 全量；`[]` = 所选范围为空（toast 返回，不误全量）；非空 = 过滤后 Set 去重。 |
| 进度分母 | `checkingIds` 初始即范围；`APPLY_UPDATE_RESULT` 逐条移除；UI `done = total - checkingIds.length`。 |
| toast 文案 | 全量保持原文：`检测完成：N 个有新版本，已自动勾选` / `检测完成：0 个有新版本…`；范围版加前缀 `检测完成（所选 N 个文件夹）：…`；所选为空用 `所选文件夹暂无模组`；429 不单独弹 toast，只计入 degraded 汇总。 |
| 429 唯一处理点 | `withRetryOn429`（`utils/...`→`services/requestRetry.ts`）；别处禁止自行 `setTimeout` 重试。`Retry-After` 作为下限，否则指数退避 + ±jitter。 |
| 只读铁律 | 只请求 `files.json` 与 v2 GraphQL `ModDetails`；不碰 download_link、不碰 Premium 专属端点；不因加速改 API Key 注入方式。 |
| Portal/fixed | `LibraryActionsMenu` 继续用 `components/ui/Portal.tsx` + `fixed` + safe-area clamp；本轮仅加两行菜单项，不改定位代码；`FloatingSelectionMenu` 不动。 |
| 测试基线 | 704/704 必须全绿；任何新行为用新增可选参数/非枚举字段/可选 props 实现，不修改既有断言。 |

## 9. 风险与边界

| 风险 | 等级 | 缓解 |
|---|---|---|
| 720 模组「全部展开」卡顿 | 中 | 默认顶层展开；`memo` 节点行 + `content-visibility:auto`；不引入虚拟滚动。若实测 iPhone 掉帧，后续单独评估分块渲染，不塞进本轮。 |
| `folderTreeUi` 破坏初始态 12 键断言 | 高 | 非枚举属性 + `createInitialState` 显式补回（复用 `lastParseIssues` 已验证手法）；T05 加断言守住。 |
| 文件夹勾选污染三态勾选 | 高 | 新 action 代码路径不出现 `selectedPackIds`/`selectedUpdateIds` 字样；T05 加交叉断言（勾选文件夹后三套 UUID/mod: 数组完全不变）。 |
| 展开态与勾选态串扰 | 中 | `checkedFolderKeys` 与 `expandedOverrides` 分字段；「全部展开/折叠」只清 overrides 不动勾选项。 |
| 并发上调触发 429 | 中 | 上限 12 与旧测试边界一致；429 立即降并发 + 冷却 + 退避抖动；snapshot 去重从源头减少请求数；目标 429 失败占比 <1%。 |
| GraphQL 吞 429 导致退避失效 | 中 | 可选 `onRateLimited` hook 仅 429 触发，返回仍 null；hook 缺省时旧测试不受影响。 |
| 旧 mock `detectAllUpdates` 返回 `{}` | 中 | `checkUpdates` 用本地 `runResults` 累加器而非服务返回值做自动切排序/勾选判断。 |
| 搜索态误走树 | 低 | 树只由 `LocalModLibrary` 构建；`LibrarySearch` 保持 `searchLibrary → groupLibraryHits` 平铺；T05 加 DOM 断言。 |
| 同节点既有模组又有子节点 | 低 | 明确渲染顺序（子节点在前、本节点卡片在后），不造虚拟节点，路径语义真实。 |
| 旧数据 groupPath 异常（空/重复 `Mods`/大小写） | 低 | `modPathSegments` 多级前导剥离 + 重叠去重；空则进「未分组模组」；不抛错。 |
| `APPLY_UPDATE_RESULT` 收缩 `checkingIds` 影响卡片 spinner | 低 | 完成即停 spinner 是期望行为；`checkUpdates` finally 仍清空，防御重复。 |

## 10. 待明确事项（均已给决定，不阻塞）

| 事项 | 决定 |
|---|---|
| 文件夹勾选在切换 tab/segment 后是否保留？ | 保留到页面刷新：放全局会话字段 `folderTreeUi`，`HYDRATE_LIBRARY` 重置；不写 IndexedDB/localStorage。 |
| 父与子同时勾选，N 怎么算？ | N = 勾选框数量（父子各 1）；检测模组用 Set 去重只跑一次。文案强调「所选文件夹范围」。 |
| `rootFolder` 与 `groupPath` 末段相同怎么办？ | 按 `formatModFullPath` 现有重叠算法去重，不产生 `功能/功能/X` 双段。 |
| folder 模式下父节点按什么排？ | 按节点名；叶子节点的卡片仍按 `rootFolder` 优先比较，符合 B3。 |
| `modId` 模式没有 Nexus ID 的模组排哪？ | 排最后（哨兵 `Number.MAX_SAFE_INTEGER`），同级再按名称。 |
| 429 响应带 `Retry-After` 但解析失败？ | 忽略该头，退回指数退避 + 抖动；不阻塞检测。 |
| 并发到底 6 还是 8？ | 取 **6 worker / 12 网络槽**：既落在 PRD 的 6–8 区间，又严格守住旧测试 `maxActive ≤ concurrency*2 = 12`；若要升 8 需同步改断言，本轮不做。 |
| 是否新增虚拟滚动库？ | 否。理由见 §5。 |
| 本轮是否改悬浮菜单 / Portal / fixed？ | 否。仅更多操作菜单加两行，Portal 代码不动。 |

---

## 11. 验收清单（给工程师）

- [ ] `npm test`：704 基线 + v23 新增用例全绿。
- [ ] `npm run typecheck` / `npm run build` 通过。
- [ ] 图二复现数据：`Animal Husbandry`、`BusLocations`、`CustomCaskMod`、`BetterJunimos` 全部位于 `②功能` 节点之下，不再顶层并排。
- [ ] 同一排序按钮连点 4 次回到「名称 A–Z」，菜单文案依次为 名称/状态/文件夹/Nexus ID。
- [ ] 勾选父节点后所有后代 checkbox 为 checked；单独勾子节点出现半选；折叠/展开不影响勾选。
- [ ] 0 勾选时按钮文案「检测全部」且请求数=全量模组；≥1 勾选时仅请求所选子树模组，重复 modId 只查一次 files+GraphQL。
- [ ] 检测中显示 `done/total`，分母=所选范围；检测后仅在有 outdated 时切到「状态优先」。
- [ ] 勾选文件夹前后 `selectedPackIds`（含 `mod:`）与 `selectedUpdateIds` 逐项相等。
- [ ] 搜索页仍是平铺分组，未出现树节点；`package.json` 依赖未变。
