# 星露谷模组管理 PWA — 缓存清理 / 左滑移除模组 · 增量系统设计（v53）

> 架构师：高见远（Gao） · 基线：v52 工作树（**111 文件 / 1080 项全绿**，按题述基线；本轮只做设计、零代码改动未复跑） · 纯前端 PWA / iOS 15.4+ Safari·WKWebView / IndexedDB
> 性质：**数据回收能力 + 行内手势移除**；零新增依赖，不改 `SCHEMA_VERSION`（=4），不改持久化格式，不碰 meta store，不改任何既有 reducer 分支。
> 产物：`docs/system_design-v53.md`（本文）、`docs/class-diagram-v53.mermaid`、`docs/sequence-diagram-v53.mermaid`。**只设计，不写业务代码、不提交 git。**
> 红线：旧功能 / 文案 / `aria-label` / `data-testid` 除本文 §9 明确列出的最小适配外逐字保留；1080 项须全绿（新增另计）；iOS 15.4 不用 Popover API / `<dialog>` / `:has()`。

---

## 0. 需求逐条复核（先复核起点，再定口径）

| # | 用户诉求（原文） | 代码复核结论（逐文件核对） | 本轮动作 |
|---|---|---|---|
| 1a | 「删除的模组是不是还会占用？」 | 属实。`removeLocalMod`（`useAppState.tsx:1576`）确实 `dispatch REMOVE_LOCAL_MOD` + `void dbService.deleteMod(id)`；`commitWholeModTransfer:1217`、`clearLocalLibrary:2268` 也都写 DB。**但 `deleteMod` 只是 `store.delete`（`dbService.ts:115-119`）**：iOS WKWebView 的 IndexedDB 落在 SQLite，删除只标记记录/产生空闲页，数据库文件不缩小 → 用户感知「删了还占空间」 | 新增**原子重建式压缩**（读出全部 → 单事务 clear → 原样写回），让空闲页可被复用/回收 |
| 1b | 「加一个缓存清理，清掉那些删除的」 | 当前无任何清理入口；`legacyStorageCleanup.ts` 只在 `main.tsx:10-17` 启动时清 `sdmh.github*` 遗留键，**与模组占用无关** | 新增「清理缓存」入口 + 扫描预览对话框；范围见 §1.1（**排除** SW cache / localStorage 业务键） |
| 1c | 「目前模组库里的不影响那种」 | 核心验收点。以 `state.localMods`（水合自 `loadAllMods`）为**唯一保留白名单**；先校验 `stateIds ⊆ dbIds`，缺失即拒绝清理 | 重建事务只用白名单过滤；**原始记录不经 `normalizeLocalMod` 直接 `put`**，Blob 字节与持久化格式逐字保持 |
| 2 | 「左滑文件夹时可以移除该模组」 | `useFMGesture.ts` 现有 `isSwipeBack` 是**左边缘起手向右滑**（`ΔX ≥ +60`）返回；`FileManagerPage.tsx:552-561` 的 `handleDelete` 仅 `nodeId!==null` 时生效，挂载点无 `onDelete`（742 行） | 新增**反向、行内**判定 `isRowRemoveSwipe`（`ΔX ≤ −64`、起手 `x>30`）：左滑文件夹行露出红色「移除」按钮 → 点击确认 → `actions.removeLocalMod(ref.modId)` |
| 2b | 合成目录只读 | `menuHandlersFor`（`FileManagerPage.tsx:716-745`）对 `isSynthetic===true` 只返回选择/压缩；`VirtualNode.isSynthetic`、`ARCHIVE_MOD_ID='__archive__'`（`archiveTree.ts:12`）是唯一哨兵 | 手势侧同样**禁止**移除并给只读提示；`v51-fm-archive-ui` 菜单断言零改 |

---

## Part A · 系统设计

### 1. 实现方案与选型

#### 1.1 关键决策 1：清理范围——只做「IndexedDB 有效记录重建」，其余一律排除

| 候选范围 | 纳入 | 理由 |
|---|---|---|
| **已删记录的空间回收（VACUUM 式重建）** | ✅ **纳入（核心）** | 这是用户感知的根因：`store.delete` 只让 SQLite 产生空闲页；只有「读出全部 → 清空 → 写回」能让空间重新可用。iOS 无 `IDBDatabase` 的 VACUUM API，零新增依赖下这是唯一路径。 |
| **孤儿记录（DB 有、`state.localMods` 无）** | ✅ **纳入（同一事务顺带）** | 历史 `SET_LOCAL_MODS` 整库替换 / 上传中途失败可能留下无主记录。以当前 state 为白名单，重建时**不写回**即清除；无需单独的删除事务，天然原子。 |
| **当前库模组 / Blob / meta** | ❌ **绝不删** | 白名单校验 + 原样 `put`；事务只开 `mods` 一个 store，`meta`（`schemaVersion` / `selectedPackIds`）零触碰。 |
| Service Worker precache / workbox caches | ❌ **排除自动删除** | `vite.config.ts:100` 已有 `cleanupOutdatedCaches:true`；主动删当前 precache 会**破坏离线启动**（首页/chunk 全在 precache 中），收益小、风险大。只做只读诊断也不做（避免给「删了没变化」的错觉）。 |
| localStorage `sdmh.history` / `apiKey` / `theme` 等业务键 | ❌ 排除 | 业务数据不是缓存，且体积为 KB 级；删除会破坏既有功能与 `v19` 断言。 |
| localStorage `sdmh.github*` 遗留键 | ❌ 排除（本功能不重复做） | `legacyStorageCleanup.ts` 启动时已清且幂等；本功能再跑一次零收益，且 `v19-legacy-storage:L7` 锁定该模块不碰 IndexedDB。 |
| API 响应 / 图片缓存 | ❌ 不存在 | 项目设计上 SW 只缓存应用壳、绝不缓存 API 响应（`vite.config.ts:42`）。 |

**结论：一个动作，内部两级。** 用户侧只有一个「清理缓存」，预览里同时显示「残留 N 条 · 当前库 M 个模组」，确认后一次事务把「孤儿清除 + 完整压缩」一起做完。理由：单独做「只清孤儿」几乎不回收 SQLite 空间，会让用户以为问题没解决；拆成两个菜单项增加认知负担。

**入口形态：先扫描预览再确认（推荐）。** 入口放在 ⋯「更多操作」菜单**数据组**，紧邻「清空本地库」（放在其**前**，非破坏性操作在前）。理由：① 用户明确不要设置页；② 该事务需要把全部 Blob 读进内存（峰值约 2× 库大小），必须先告知并让用户放弃；③ 预览给出可核对的「残留 N / 库 M / 当前占用」；④ 一键直清对不可逆操作过于激进。`LibraryActionsMenu` 新增**可选** `onScanCache` / `onCleanCache`，仅在两者都传入时渲染新 `MenuRow`；`FMMoreMenu` 通过既有 `{...menuProps}` 自动透传（零改），`LocalModLibrary` 与 `FileManagerPage` 两个宿主都接线（同一 ⋯ 组件，避免一个宿主有、一个没有）。

#### 1.2 关键决策 2：事务安全——「读→清→写」必须在**同一个 IDB 事务的同一个任务**内完成

**最大陷阱**：IndexedDB 事务在回调返回且没有挂起请求时会**自动提交**。若在 `getAll()` 成功后 `await` 一下再 `clear()`，事务已关闭，`clear` 会抛 `TransactionInactiveError`，或在更糟的实现里出现「清空了但没写回」的丢数据事故。

**唯一正确算法（`dbService.compactMods(keepIds)`）**：

```
openDB() → db.transaction('mods','readwrite')
  store.getAll()                              // 读原始记录（不 normalize）
  ├─ onsuccess（同步、无 await、无微任务）：
  │    records = request.result               // 原始 LocalMod[]，Blob 仍在
  │    kept = records.filter(r => keepSet.has(r.id))
  │    if (kept.length !== keepIds.length) → mismatch：不发任何写请求，事务自然提交，返回 { ok:false }
  │    store.clear()                          // 与 put 在同一事务、同一任务连续入队
  │    for (const mod of kept) store.put(mod) // 结构化克隆原样写回；禁止逐条 await
  ├─ oncomplete → resolve({ ok:true, kept, dropped })
  └─ onerror / onabort → reject（IDB 已回滚全部写；调用方零 dispatch）
```

| 安全性质 | 保障方式 |
|---|---|
| 中途失败零数据丢失 | `clear` + 全部 `put` 同属一个 `readwrite` 事务；任一 request 失败 → `onabort` → SQLite 回滚到事务前状态 |
| 不误删当前库 | `keepIds` = `stateRef.current.localMods[].id`；进入写阶段前校验 `kept.length === keepIds.length`（`stateIds ⊆ dbIds`），否则 **mismatch，零写** |
| 持久化格式零改 | `getAll()` 拿到的是原始存储记录，**不经过 `normalizeLocalMod`**，直接 `put` 回；`meta` store 根本不打开 |
| Blob 完好 | 结构化克隆往返（`v4-db.test.ts:D2` 已证明 Blob 字节不变）；新增用例再验一次重建后仍是 `Blob` 且字节全等 |
| 不并发写坏 | `useAppState` 加 `cleanupBusyRef` 单飞锁；`uploadProgress`/`packProgress` 处于非 `done` 态时禁止启动；`state.libraryHydrated === false` 时禁止启动 |
| 内存峰值 | `getAll()` + `put()` 约 2× 库大小；预览页在大库时明确提示「清理期间请保持 App 在前台，不要切换应用」。零新增依赖下无可避免（新增临时 store 需升 DB version，红线禁止） |
| 释放量口径 | `navigator.storage.estimate()` 可用时取清理前后 `usage` 差值（clamp ≥0）；不可用则 **不承诺 MB**，toast 用「以系统显示为准」 |

**清理后状态同步**：成功后 `await loadAllMods()` 并 `dispatch({ type: 'SET_LOCAL_MODS', mods })`（既有 action，只替换 `localMods`，**不动** `selectedPackIds` / `HYDRATE_LIBRARY` 的水合重置副作用）；若这次读取失败则静默跳过——此时内存态本来就等于白名单，不影响正确性。失败路径**零 dispatch**。

#### 1.3 关键决策 3：左滑移除——反向手势 + 露出按钮 + 复用既有 action

**手势判别（四条通道完全互斥）**：

| 通道 | 起手 | ΔX | \|ΔY\| | 时长 | 结果 |
|---|---|---|---|---|---|
| 边缘返回（既有） | `x ≤ 30` | `≥ +60`（向右） | `< 40` | `≤ 500ms` | `navigateUp` |
| **行移除（新增）** | `x > 30` | `≤ −64`（向左） | `< 40` | `≤ 500ms` | 露出红色「移除」按钮 |
| 长按（既有） | 任意，单指 | 位移 `≤ 10` | — | `500ms` | 操作菜单 |
| 纵向滚动 | 任意 | 不足 64 | `≥ 40` | — | 不判定，正常滚动 |

- 新增常量 `FM_GESTURE.rowRemoveMinDeltaX = 64`；起手条件复用 `start.x > FM_GESTURE.edgeStartX`（30）。**旧 6 个常量键值逐字冻结**，`v46-filza-ui:222-226` 的 `toBe` 零改。
- `isRowRemoveSwipe(start, end)` 为纯函数，ΔX 符号与 `isSwipeBack` 天然互斥；即使起手在边缘也不会双触发。单指 / `enabled` / 长按取消沿用 hook 现有逻辑。
- hit-test 继续用 `[data-fm-key]` + `nodeByKey`，**不逐行挂监听**（保 iOS 滚动性能）。命中后 `suppressClickRef=true` 再回调，吞掉抬手后的 click，避免误打开文件夹；菜单关闭/移除完成时调用既有 `resetSuppressClick()` 清残留。

**交互形态：推荐 (a) 行内左滑露出红色「移除」按钮，点击后才 `window.confirm`。** 理由：① iOS 惯例（邮件/备忘录），用户可反悔；② 移除的是**整个模组**且不可恢复，直接 confirm（方案 b）误触代价过高；③ 与现有 `handleDelete` / `clearLocalLibrary` 统一用 `window.confirm`，零新弹窗组件、iOS WKWebView 稳定。降级方案：若真机出现 transform/click 时序问题，保留同一纯函数改走 (b) 直接 confirm，但必须先让用户拍板（§5 Q1）。

**「移除该模组」的精确语义（推荐默认）**：**任何真实文件夹行**（挂载点 `isMountPoint=true` **或**子文件夹）左滑都移除其所在**整个模组**，即 `actions.removeLocalMod(node.ref.modId)`；文件行不响应。理由：用户原话是「移除该模组」；真实子文件夹的 `ref.modId` 唯一指向其所属 LocalMod，删子文件夹应复用既有 `deleteNode`（菜单已提供），不是本次手势的诉求。确认文案报出模组名：`确定移除模组「{name}」？该模组的所有文件将从本机删除，不可恢复。`

**合成目录禁止**：`node.isSynthetic === true || node.ref.modId === ARCHIVE_MOD_ID`（`__archive__`）时**不露出按钮**，给只读 toast「合成目录只读，无法移除模组」（复用 `handleDisabledHint` 口径）。理由：合成目录是 `sourcePath` 前缀投影，可能横跨多个真实 LocalMod，没有唯一 `modId`，「移除该模组」在该行上无定义，误放行会一次删掉多个模组数据；v51 已在菜单层确立「只支持选择/压缩」。

**落点**：`useFMGesture` 仅新增可选回调 `onRowRemoveSwipe?: (node: VirtualNode) => void`（内部用 `nodeByKey` 解析后回调，与 `onLongPress` 同构）；纯判定 `src/utils/fmRowRemove.ts` 提供 `canRemoveModByRow(node)`（dir + 真实 modId + 非合成）；`FMNodeRow` 新增**可选** `revealed` / `removeLabel` / `onRemoveMod` / `onDismissReveal`，不传时 DOM 逐字不变；`FileManagerPage` 持有局部 `revealedKey`（会话态，不持久化），在缓存回调里用 `revealedKeyRef` 判定「已露出时点行 = 收起」以保持 `memo` 回调引用稳定（`v48-memo-stability` 零改）。抽屉动画用 CSS `transform/transition`（iOS 15.4 安全），**不用** `:has()` / `<dialog>` / Popover API。

#### 1.4 组件结构图

```
App / useAppState
 ├─ stateRef.current.localMods        ← 清理白名单唯一来源
 ├─ actions.scanCache() / cleanCache() ← 新增；cleanupBusyRef 单飞锁
 └─ workspaceReducer                   ← 零改（复用 SET_LOCAL_MODS / REMOVE_LOCAL_MOD）

dbService（IndexedDB，仅 mods / meta）
 ├─ getAllModKeys()                    ← 新增；getAllKeys，不读 Blob
 └─ compactMods(keepIds)               ← 新增；单事务 getAll→clear→原样 put

LibraryActionsMenu（⋯ 唯一菜单，数据组）
 ├─ [既有] 导出清单 / 格式选择 / 清空本地库 / 后缀…（文案顺序零改）
 ├─ [新增·可选] MenuRow「清理缓存」       ← onScanCache + onCleanCache 同时传入才渲染
 └─ [新增] CacheCleanupDialog（Portal + fixed inset-0 z-[60]，role=dialog）
        idle → scanning → preview → cleaning → done/error

FMMoreMenu（...menuProps 透传，零改）
FileManagerPage ─┬─ onScanCache/onCleanCache 接线
                ├─ useFMGesture（+ onRowRemoveSwipe / isRowRemoveSwipe）
                ├─ revealedKey（局部）
                └─ FMNodeRow（+ revealed / removeLabel / onRemoveMod / onDismissReveal）
LocalModLibrary ─── 同样接线（共享菜单组件）
FMNodeRow ───────── 红「移除」按钮仅在 revealed 时挂载；touch/click stopPropagation
```

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/types/cacheCleanup.ts` | `CacheScanResult` / `CacheCleanResult` / `CompactOutcome` 运行时类型（不进持久化） |
| `src/utils/fmRowRemove.ts` | 纯函数 `canRemoveModByRow(node)`；真实目录白名单、合成目录黑名单 |
| `src/components/workspace/CacheCleanupDialog.tsx` | 扫描预览 / 进度 / 完成 / 失败重试对话框（Portal，iOS 15.4 安全） |
| `tests/v53-cache-cleanup.test.ts` | 原子重建 / 孤儿 / Blob / meta / abort 回滚 / mismatch / 幂等 |
| `tests/v53-cache-cleanup-ui.test.tsx` | 入口位置、预览、取消、确认、失败、忙锁禁用 |
| `tests/v53-row-remove-swipe.test.ts` | `isRowRemoveSwipe` / `canRemoveModByRow` 纯函数边界 |
| `tests/v53-row-remove-ui.test.tsx` | 露出/确认/取消/合成目录/文件行/纵向滚动/返回手势/长按隔离 |
| `docs/class-diagram-v53.mermaid` / `docs/sequence-diagram-v53.mermaid` | 配套图 |

**修改**

| 路径 | 改动 | 红线 / 注意 |
|---|---|---|
| `src/services/dbService.ts` | 新增 `getAllModKeys()`、`compactMods(keepIds)`；既有 7 个 API 零改 | 事务只开 `mods`；`SCHEMA_VERSION` 保持 4；不引入 `normalizeLocalMod` |
| `src/hooks/useAppState.tsx` | `AppActions` 加 `scanCache` / `cleanCache`（实现 + `useMemo` 两处）；新增 `cleanupBusyRef`；成功仅 `SET_LOCAL_MODS` | `removeLocalMod` / `clearLocalLibrary` / `hydrateLibrary` / `commitWholeModTransfer` / `deleteNode` **一行不改** |
| `src/components/workspace/LibraryActionsMenu.tsx` | 新增可选 `onScanCache` / `onCleanCache`；数据组「清空本地库」**之前**条件渲染「清理缓存」行；持有对话框开关 | 其余菜单行文案 / 顺序 / `aria-label` / `data-testid` 逐字不动 |
| `src/components/workspace/FileManagerPage.tsx` | 菜单接线；`useFMGesture` 传 `onRowRemoveSwipe`；`revealedKey` 状态与稳定回调；确认后调 `actions.removeLocalMod` | `handleDelete` / `menuHandlersFor` / 五套勾选 / `FMTaskBar` 格数 / `data-testid` 零改 |
| `src/components/workspace/LocalModLibrary.tsx` | 共享菜单同样传两个可选回调 | 其余 UI 零改 |
| `src/hooks/useFMGesture.ts` | `FM_GESTURE` 追加 1 键；新增纯函数 `isRowRemoveSwipe`；`FMGestureOptions` 加可选回调；`onTouchEnd` 追加分支 | 旧 6 常量值、`isSwipeBack` / 长按 / suppressClick 逻辑零改；不 preventDefault |
| `src/components/workspace/FMNodeRow.tsx` | 4 个**可选** props；`revealed` 时内容左移 + 红按钮；按钮 stopPropagation | 未传时 DOM / `aria-label` / `data-fm-key` 逐字不变；`memo` 保持 |
| `src/index.css` | **追加** `.fm-row--revealed .fm-row-content` 位移与 `.fm-row-remove` 样式 | 不改既有 `.fm-row` / `.fm-node-list` 规则；不用 `:has()` |
| `src/config/index.ts` | **核对零改**（`storageKeys` 全冻结；占用预估走平台 API，不加键） | 不改 `db` / `SCHEMA_VERSION` / 任何 storage key |
| `vite.config.ts` / `package.json` / `src/hooks/workspaceReducer.ts` / `src/utils/legacyStorageCleanup.ts` / `src/utils/archiveTree.ts` / `src/utils/virtualFS.ts` | **零改**（核对项） | 红线 |

### 3. 数据结构与接口

完整类图见 `docs/class-diagram-v53.mermaid`，摘要：

```mermaid
classDiagram
  class CacheScanResult {
    +dbKeys: string[]
    +orphanIds: string[]
    +missingIds: string[]
    +stateCount: number
    +usageBytes?: number
    +canProceed: boolean
    +blockReason?: string
  }
  class CacheCleanResult {
    +ok: boolean
    +kept: number
    +dropped: number
    +usageBefore?: number
    +usageAfter?: number
    +reclaimedBytes?: number
  }
  class CompactOutcome {
    +ok: boolean
    +kept: number
    +dropped: number
  }
  class dbService {
    +SCHEMA_VERSION: number = 4
    +getAllModKeys() Promise~string[]~
    +compactMods(keepIds) Promise~CompactOutcome~
    +loadAllMods() Promise~LocalMod[]~
    +note: "单事务 getAll→clear→原样 put；不 open meta"
  }
  class useAppState {
    +cleanupBusyRef: boolean
    +scanCache() Promise~CacheScanResult~
    +cleanCache() Promise~CacheCleanResult~
    +note: "成功仅 SET_LOCAL_MODS；失败零 dispatch"
  }
  class CacheCleanupDialog {
    +phase: "scanning"|"preview"|"cleaning"|"done"|"error"
    +onConfirm() Promise~void~
    +onCancel() void
  }
  class LibraryActionsMenu {
    +onScanCache?() Promise~CacheScanResult~
    +onCleanCache?() Promise~CacheCleanResult~
    +note: "两者都传才渲染清理缓存行"
  }
  class FMGestureOptions {
    +enabled: boolean
    +onSwipeBack() void
    +onLongPress(node) void
    +onRowRemoveSwipe?(node) void
  }
  class useFMGesture {
    +FM_GESTURE.rowRemoveMinDeltaX: number = 64
    +isSwipeBack(start, end) boolean
    +isRowRemoveSwipe(start, end) boolean
    +note: "ΔX 符号互斥；命中后 suppressClick=true"
  }
  class fmRowRemove {
    +canRemoveModByRow(node) boolean
    +note: "dir + 真实 modId + 非合成"
  }
  class FMNodeRow {
    +revealed?: boolean
    +removeLabel?: string
    +onRemoveMod?() void
    +onDismissReveal?() void
    +note: "不传时 DOM 逐字不变"
  }
  class FileManagerPage {
    +revealedKey: string|null
    +handleRowRemoveSwipe(node) void
    +handleRemoveMod(node) void
  }
  class VirtualNode {
    +ref: NodeRef
    +kind: "dir"|"file"
    +isMountPoint: boolean
    +isSynthetic?: boolean
  }
  class workspaceReducer {
    +SET_LOCAL_MODS(mods)
    +REMOVE_LOCAL_MOD(id)
    +note: "零改；复用既有分支"
  }

  CacheScanResult <.. useAppState : 扫描产出
  CacheCleanResult <.. useAppState : 清理产出
  useAppState --> dbService : scanCache / cleanCache
  dbService --> CompactOutcome : compactMods 产出
  LibraryActionsMenu --> CacheCleanupDialog : 条件挂载
  CacheCleanupDialog ..> useAppState : onScanCache / onCleanCache
  useAppState --> workspaceReducer : 成功 SET_LOCAL_MODS
  FileManagerPage --> LibraryActionsMenu : 两个可选回调
  FileManagerPage --> useFMGesture : onRowRemoveSwipe
  useFMGesture --> VirtualNode : nodeByKey 解析
  useFMGesture ..> fmRowRemove : 页面侧消费 eligibility
  FileManagerPage --> FMNodeRow : revealed / onRemoveMod
  FileManagerPage --> useAppState : removeLocalMod(ref.modId)
  useAppState --> workspaceReducer : REMOVE_LOCAL_MOD
```

**关键签名（新增 / 变更）**

```ts
// src/types/cacheCleanup.ts（纯运行时，绝不持久化）
interface CacheScanResult {
  dbKeys: string[];
  orphanIds: string[];          // DB 有、state 无 → 重建时不写回
  missingIds: string[];         // state 有、DB 无 → 拒绝清理（防止丢 UI 数据）
  stateCount: number;
  usageBytes?: number;          // navigator.storage.estimate() 可用时
  canProceed: boolean;          // missingIds.length === 0 && !busy && hydrated
  blockReason?: string;
}
interface CacheCleanResult {
  ok: boolean; kept: number; dropped: number;
  usageBefore?: number; usageAfter?: number; reclaimedBytes?: number;
}
interface CompactOutcome { ok: boolean; kept: number; dropped: number; }

// src/services/dbService.ts（既有 API 全冻结）
function getAllModKeys(): Promise<string[]>;                  // getAllKeys('mods')
function compactMods(keepIds: string[]): Promise<CompactOutcome>; // 见 §1.2 算法

// src/hooks/useAppState.tsx
interface AppActions {
  /* 既有全部逐字保留 */
  scanCache(): Promise<CacheScanResult>;
  cleanCache(): Promise<CacheCleanResult>;
}

// src/hooks/useFMGesture.ts（旧 6 键逐字冻结）
const FM_GESTURE = { edgeStartX:30, minDeltaX:60, maxDeltaY:40,
  maxDurationMs:500, longPressMs:500, longPressMoveTolerance:10,
  rowRemoveMinDeltaX:64 } as const;
function isRowRemoveSwipe(start: TouchPoint, end: TouchPoint): boolean;
interface FMGestureOptions { /* 既有 */ onRowRemoveSwipe?: (node: VirtualNode) => void; }

// src/utils/fmRowRemove.ts
function canRemoveModByRow(node: VirtualNode): boolean;

// src/components/workspace/FMNodeRow.tsx（全部可选）
interface FMNodeRowProps {
  /* 既有 */ revealed?: boolean; removeLabel?: string;
  onRemoveMod?: () => void; onDismissReveal?: () => void;
}
```

**状态字段表**

| 字段 | 位置 | 会话/持久 | 本轮改动 |
|---|---|---|---|
| `SCHEMA_VERSION` | `dbService.ts` | 持久 meta | ❌ 保持 4 |
| `mods` store 记录结构 / Blob | IndexedDB | 持久 | ❌ **零改**；重建时原始记录直接 `put` |
| `meta` store（schemaVersion / selectedPackIds） | IndexedDB | 持久 | ❌ 零改；事务只开 `mods` |
| `state.localMods` | `WorkspaceState` | 会话（水合自 DB） | ✅ 成功仅 `SET_LOCAL_MODS` 同步；不动其它字段 |
| `state.uploadProgress` / `packProgress` | `WorkspaceState` | 会话 | ❌ 零改；只读作为忙锁守卫 |
| `state.libraryHydrated` | `WorkspaceState` | 会话 | ❌ 零改；为 false 时拒绝清理 |
| `cleanupBusyRef` | `useAppState` useRef | 会话 | ✅ 新增单飞锁 |
| `cacheCleanupOpen` | `LibraryActionsMenu` useState | 会话 | ✅ 新增 |
| `phase` / `scan` | `CacheCleanupDialog` useState | 会话 | ✅ 新增；不持久化清理结果 |
| `revealedKey` | `FileManagerPage` useState | 会话 | ✅ 新增；导航/菜单/搜索态变化时清空 |
| `FM_GESTURE` | `useFMGesture` | 常量 | ✅ 追加 1 键；旧 6 键值冻结 |
| `storageKeys.*` | `config/index.ts` | 常量 | ❌ 全冻结 |

### 4. 程序调用流程

**① 缓存清理（完整版见 `docs/sequence-diagram-v53.mermaid`）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant M as LibraryActionsMenu
  participant D as CacheCleanupDialog
  participant A as useAppState
  participant DB as dbService / IndexedDB
  participant R as workspaceReducer
  U->>M: ⋯ → 数据组 → 清理缓存
  M->>D: 挂载对话框（phase=scanning）
  D->>A: scanCache()
  A->>A: 忙锁 / 水合态 / uploadProgress 守卫
  A->>DB: getAllModKeys()
  DB-->>A: dbKeys
  A->>A: orphanIds = dbKeys - stateIds; missingIds = stateIds - dbKeys
  A-->>D: CacheScanResult(canProceed)
  D-->>U: 预览「残留 N 条 · 当前库 M 个模组」
  alt missingIds 非空 / 忙 / 未水合
    D-->>U: 确认禁用 + blockReason「请刷新后重试」
  else 用户点「开始清理」
    D->>A: cleanCache()
    A->>DB: compactMods(stateIds)（单事务）
    DB->>DB: getAll() → filter → clear() → put()×M（无 await）
    alt 任一 put / clear 失败
      DB--xA: onerror/onabort（IDB 已回滚）
      A-->>D: 失败；零 dispatch
      D-->>U: 失败提示 + 重试
    else oncomplete
      DB-->>A: { ok:true, kept:M, dropped:N }
      A->>DB: loadAllMods() 只读校验
      A->>R: SET_LOCAL_MODS(mods)
      A-->>D: CacheCleanResult(含 estimate 差值)
      D-->>U: 完成 toast「回收 N 条残留，重建 M 个模组」
    end
  end
```

**② 左滑移除模组**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant Row as FMNodeRow / ul.fm-node-list
  participant G as useFMGesture
  participant P as FileManagerPage
  participant C as window.confirm
  participant A as useAppState
  participant R as workspaceReducer
  participant DB as dbService
  U->>Row: 文件夹行向左滑（ΔX≤-64、|ΔY|<40、≤500ms）
  Row->>G: touch 冒泡（data-fm-key）
  G->>G: isRowRemoveSwipe=true；isSwipeBack=false；清长按定时器
  G->>G: suppressClick=true（吞抬手 click）
  G->>P: onRowRemoveSwipe(node)
  P->>P: canRemoveModByRow(node)?
  alt 合成目录 / 文件行
    P-->>U: 只读 toast（合成目录）/ 无动作；不露出
  else 真实文件夹行
    P->>Row: setRevealedKey(key) → 红色「移除」按钮
    U->>Row: 点「移除模组 {name}」
    Row->>P: onRemoveMod()（stopPropagation + resetSuppressClick）
    P->>C: confirm(`确定移除模组「${name}」？…不可恢复。`)
    alt 取消
      P->>Row: setRevealedKey(null)
    else 确认
      P->>A: removeLocalMod(node.ref.modId)
      A->>R: REMOVE_LOCAL_MOD（清五套勾选/剪贴板/导航/selectedPackIds）
      A->>DB: deleteMod(modId) + saveMeta(selectedPackIds)
      P->>Row: setRevealedKey(null) + 清预览/图片态
    end
  end
```

### 5. Anything UNCLEAR（待拍板，均给推荐默认值，按推荐实现不阻塞）

| # | 待明确 | 推荐默认值 | 影响 / 变更点 |
|---|---|---|---|
| Q1 | 左滑是「露出按钮再点确认」还是「滑到阈值直接 confirm」？ | **(a) 露出按钮 + 点击确认**。移除整个模组不可恢复，iOS 惯例应先露出可反悔 | 若选 (b)，保留 `isRowRemoveSwipe` 纯函数，页面直接 confirm；须用户明确拍板后才改 |
| Q2 | 子文件夹行左滑是删子文件夹还是移除整个模组？ | **移除整个模组**（用户原话「移除该模组」）。删子文件夹已有菜单「删除」入口，无需手势重复 | 确认文案带**模组名**而非子文件夹名，避免误解；`removeLocalMod(ref.modId)` |
| Q3 | 清理范围是否包含 SW cache / localStorage？ | **都不包含**。SW 只缓存应用壳，删了破坏离线且 `cleanupOutdatedCaches` 已处理；localStorage 全是业务键或已启动清理的遗留键 | §1.1 清单逐项锁定；新增用例断言不调用 `caches.delete` / `localStorage.clear` |
| Q4 | 入口形态：一键清理 vs 扫描预览？ | **先扫描预览再确认**（一个入口、一次确认） | 新增 `CacheCleanupDialog`；忙/未水合/缺记录时确认禁用 |
| Q5 | 是否拆「只清孤儿」与「完整压缩」两个菜单项？ | **不拆**。内部两级、用户一个动作 | 只清孤儿不回收 SQLite 空间，拆开会让用户误判 |
| Q6 | 释放量是否承诺具体 MB？ | **仅当 `navigator.storage.estimate()` 可用且差值 >0 时**显示「约 X MB」；否则「以系统显示为准」 | iOS 的 SQLite 空闲页未必立即反映到 `usage`，禁止夸大 |
| Q7 | 清理结果是否持久化？ | **不持久化**。纯会话 UI 态，不写 localStorage / meta，不加 storage key | 符合「不改持久化格式」；刷新后可再次清理且幂等 |
| Q8 | 文件行左滑？ | **不响应**。用户说的是文件夹；文件级删除已有菜单 | `canRemoveModByRow` 仅 `kind==='dir'` |
| Q9 | 大库（>500MB）是否硬拒绝清理？ | **不硬拒绝**，预览提示内存峰值与「保持前台」；忙锁/一致性校验才是硬条件 | 无临时 store 可做分块原子重建（升 DB version 是红线） |
| Q10 | 左滑移除是否改为 async 等 DB 删除成功？ | **不改 `removeLocalMod`**。复用既有 action，错误行为与库页删除按钮一致 | 红线要求既有 action 零改；如需强一致属独立需求 |

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@^18.3.1`、`react-dom@^18.3.1`、`vite@^5.4.10`、`vite-plugin-pwa@^0.20.5`、`tailwindcss@^3.4.14`、`vitest@^2.1.9`、`fake-indexeddb@^6.2.8`（新增测试复用）。`navigator.storage.estimate()` 为平台 API 并做存在性守卫；**不引入** indexeddb 封装库、手势库、弹窗库、图标库。

### 7. 任务列表（5 个，按依赖顺序；T05 为集成回归枢纽）

**T01 · 契约与数据层基座**（P0，依赖：无）
文件：`src/types/cacheCleanup.ts`（新）、`src/services/dbService.ts`（`getAllModKeys` / `compactMods`）、`src/hooks/useAppState.tsx`（`AppActions` 签名 + `cleanupBusyRef` + `scanCache` / `cleanCache` 实现）、`src/config/index.ts`（核对零改）、`package.json`（核对零依赖）
验收：`npm run typecheck` 通过；`tests/v4-db.test.ts` 零改全绿；`SCHEMA_VERSION===4`、meta 零触碰；先写 `v53-cache-cleanup.test.ts` 锁住「事务回滚零丢失 + Blob 字节全等 + 孤儿不写回」（见 §1.2）。

**T02 · 清理缓存 UI 与入口**（P0，依赖：T01）
文件：`src/components/workspace/CacheCleanupDialog.tsx`（新）、`src/components/workspace/LibraryActionsMenu.tsx`（数据组条件行）、`src/components/workspace/FileManagerPage.tsx`（接线）、`src/components/workspace/LocalModLibrary.tsx`（接线）、`src/components/workspace/FMMoreMenu.tsx`（核对透传零改）、`tests/v53-cache-cleanup-ui.test.tsx`
验收：⋯ 数据组出现「清理缓存」且紧邻「清空本地库」；先预览后确认；取消不调用 `cleanCache`；失败可重试；忙/未水合/缺记录时禁用确认；`v48-unified-more-menu` / `v40-workspace-settings` / `v19-legacy-storage` 零改通过。

**T03 · 左滑手势与行露出**（P0，依赖：T01）
文件：`src/hooks/useFMGesture.ts`（新纯函数 + 可选回调）、`src/utils/fmRowRemove.ts`（新）、`src/components/workspace/FMNodeRow.tsx`（可选 props + 红按钮）、`src/index.css`（追加类）、`tests/v53-row-remove-swipe.test.ts`、`tests/v53-row-remove-ui.test.tsx`
验收：左滑阈值边界全命中；与右滑返回/长按/纵向滚动零串台；合成目录与文件行不露出；不传新 props 时 DOM 逐字不变；`v46-filza-ui` / `v47-filza-tap` / `v48-memo-stability` / `v50-fm-mount-ops` 零改通过；iOS 15.4 仅用 transform/transition。

**T04 · 移除语义与既有路径隔离**（P0，依赖：T03）
文件：`src/components/workspace/FileManagerPage.tsx`（`handleRowRemoveSwipe` / `handleRemoveMod` / `revealedKey` 生命周期 / confirm）、`src/utils/fmRowRemove.ts`（终稿）、`src/hooks/useAppState.tsx`（核对 `removeLocalMod` 零改）、`src/hooks/workspaceReducer.ts`（核对零改）、`tests/v53-row-remove-ui.test.tsx`（补确认/取消/五套勾选清理断言）
验收：子文件夹行也传 `ref.modId` 移除整模组；确认文案含模组名；`REMOVE_LOCAL_MOD` 既有的第五套勾选/剪贴板/导航/selectedPackIds 清理照常；菜单「删除」与挂载点 `onDelete` 缺失的现状零改；`v51-fm-archive-ui` 合成目录断言零改。

**T05 · 全量回归 + 文档 + 真机清单**（P0，依赖：T02, T04）
文件：`docs/system_design-v53.md`、`docs/class-diagram-v53.mermaid`、`docs/sequence-diagram-v53.mermaid`、`tests/v4-db.test.ts`（零改核对）、`tests/v52-*.test.*`（零改核对）、`package.json` / `vite.config.ts`（零改核对）
验收：`npm test` ≥ 1080 项全绿（新增另计）、`npm run typecheck` + `npm run build` 通过；§9 适配清单逐条打勾；iOS 15.4 真机清单逐项通过；零新增依赖 / 零持久化格式变更。

```mermaid
graph LR
  T01[T01 契约与数据层基座] --> T02[T02 清理缓存 UI 与入口]
  T01 --> T03[T03 左滑手势与行露出]
  T03 --> T04[T04 移除语义与隔离]
  T02 --> T05[T05 全量回归 + 文档]
  T04 --> T05
  T01 -.纯函数/DB 回归.-> T05
```

### 8. 共享知识（跨文件约定）

1. **白名单唯一来源**：`keepIds = stateRef.current.localMods[].id`。绝不从「历史 groupPath / dedupeLog / 上传进度」推断有效模组；`missingIds` 非空即拒绝清理，宁可不做也不猜。
2. **事务纪律（最高优先级）**：`getAll()` 的 `onsuccess` 里**同步连续**发 `clear()` 与全部 `put()`，中间**禁止** `await` / `Promise.then` / 任何微任务，否则事务自动提交 → 数据全丢。`onerror` / `onabort` 一律 reject，调用方零 dispatch。
3. **记录原样写回**：`compactMods` 读到的记录不得经过 `normalizeLocalMod`；Blob 用结构化克隆写回；`meta` store 不打开；`SCHEMA_VERSION` 与持久化格式零改。
4. **可选 prop 兼容壳**：所有新增 props / actions 均为可选；未传时**不渲染**新行、新按钮，旧 DOM / `aria-label` / `data-testid` 逐字不变。这是 1080 项低风险通过的前提。
5. **手势符号互斥**：返回 `ΔX ≥ +60`（右），行移除 `ΔX ≤ −64`（左）；两个纯函数永不同时为真。纵向优先（\|ΔY\|≥40 不判定）；长按位移 >10px 照旧取消。
6. **click 抑制闭环**：行移除命中时置 `suppressClick=true`；`onRemoveMod` / `onDismissReveal` 都调用 `resetSuppressClick()`，避免 iOS 抬手无 click 时标志残留吞掉下一次点击。
7. **memo 稳定**：`getRowCallbacks` 按 key 缓存；`revealedKey` 通过 `revealedKeyRef` 在回调内读取，**不得**把 `revealed` 塞进缓存回调的依赖导致引用变化（会破坏 `v48-memo-stability`）。
8. **只读合成目录**：`isSynthetic===true || ref.modId==='__archive__'` 一律禁止移除——投影可能横跨多个 LocalMod，没有唯一 modId；提示文案复用「合成目录只读，…」口径。
9. **不承诺精确释放量**：iOS SQLite 空闲页未必立即反映到 `storage.estimate()`；无差值时不写 MB。清理结果不持久化、不写日志、不改 meta。
10. **禁止掩盖回归**：§9 之外的旧断言若失败，先回退对应子步骤并复核本文，**不得**改断言掩盖真实行为回退。

### 9. 测试计划

**必须保持绿（零修改，覆盖 1080 项主体）**

| 测试文件 | 锁定内容 | 本轮处理 |
|---|---|---|
| `v4-db.test.ts` | dbService 既有 7 API、Blob 往返、upsert/delete | 只新增导出，既有 import/断言零改 |
| `v19-legacy-storage.test.ts` | 遗留键清理、业务键保留、L7「零 IndexedDB 引用」 | `legacyStorageCleanup.ts` 零改 → 全绿 |
| `v46-filza-ui.test.tsx:207-226` | `isSwipeBack` 边界 + 旧 6 个 `FM_GESTURE` 常量值 | 新增第 7 键不改旧键值；纯函数独立 → 零改 |
| `v47-filza-tap.test.tsx` / `v48-memo-stability.test.tsx` | 长按菜单、吞 click、memo 回调引用稳定 | 新 props 可选；`revealedKeyRef` 不破坏缓存 → 零改 |
| `v50-fm-mount-ops.test.tsx` / `v51-fm-archive-ui.test.tsx` | 挂载点菜单无删除、合成目录仅选择/压缩 | 菜单层零改；手势侧独立禁止 → 零改 |
| `v48-unified-more-menu.test.tsx` / `v40-workspace-settings.test.tsx` | ⋯ 菜单条目文本、设置页 | 新行仅传 props 时渲染；mock actions 不传 → 零改 |
| `v34-dedupe` / `v44-*` / `v45-*` / `v52-*` 全系 | 去重、打包、排序、归档、项数 | 相关文件零改 → 全绿 |

**预期最小适配（逐条；本轮预估 0 条，列出监控点——若失败只允许改下列断言）**

| # | 测试文件:行 | 风险点 | 允许的最小适配 |
|---|---|---|---|
| A1 | `tests/v48-unified-more-menu.test.tsx:203-211` | 若「清理缓存」被无条件渲染，标题列表多一项 | 保持 `toContain` 逐条不变，**禁止删断言**；正确修法是恢复「props 同时传入才渲染」 |
| A2 | `tests/v48-memo-stability.test.tsx`（Row mock 的 props 接口） | mock 未声明新 props，TS 层若开启严格检查可能报错 | 现 `tsconfig` 仅编译 `src`，测试文件不参与 `tsc -b`；**零改**。禁止改 mock 以删减校验 |
| A3 | `tests/v46-filza-ui.test.tsx:222-226` | 若把 `FM_GESTURE` 整对象重写且漏键 | 恢复旧 6 键值；**禁止改 `toBe` 期望值** |
| A4 | `tests/v47-filza-tap.test.tsx`（touch 序列） | 若新分支错误调用 `preventDefault` 或吞掉长按 click | 修实现（保持 passive、仅新分支置 suppress），**不改测试** |

> 除 A1–A4 外，任何失败都视为真实回归，必须先回退子步骤。

**新增测试（要点）**

- `tests/v53-cache-cleanup.test.ts`（node + fake-indexeddb）：① 3 个 mod（含 Blob）写入 + 1 个孤儿 → `compactMods(keepIds)` 后只剩 3 个、孤儿消失；② 重建后 `data instanceof Blob` 且 `arrayBuffer()` 逐字节相等；③ `meta` 的 `schemaVersion=4` / `selectedPackIds` 不变；④ mock 在一次 `put` 上抛错 → promise reject，重开库后**原 4 条（含孤儿）全在**；⑤ `keepIds` 含 DB 中不存在的 id → `ok:false,dropped:0`，零写；⑥ 连续执行两次，第二次 `dropped===0`；⑦ `scanCache` 在 `uploadProgress` 非 done 时 `canProceed=false`，且未调用 `getAll`。
- `tests/v53-cache-cleanup-ui.test.tsx`：① 「清理缓存」行在数据组且紧邻「清空本地库」，未传 props 时不存在；② 点开先 `scanCache`，预览显示残留 N / 库 M；③ 取消不调用 `cleanCache`；④ 确认后经历 `cleaning` 并显示成功 toast；⑤ `cleanCache` reject → 错误态 + 重试按钮，对话框不关闭；⑥ 忙/缺记录时确认按钮 disabled；⑦ 源码断言未调用 `caches.delete` / `localStorage.clear()`。
- `tests/v53-row-remove-swipe.test.ts`：① `start.x=30` false / `31` true；② `ΔX=-63` false / `-64` true；③ 右滑与边缘右滑 `isRowRemoveSwipe=false` 且 `isSwipeBack` 逐字旧行为；④ `|ΔY|=40` false / `39` true；⑤ `501ms` false；⑥ `canRemoveModByRow`：真实目录 true、挂载点 true、文件 false、`isSynthetic=true` false、`ref.modId='__archive__'` false。
- `tests/v53-row-remove-ui.test.tsx`：① 文件夹行左滑 → 红「移除」按钮出现、`fmNavigate` 未调用、菜单未弹；② 点按钮 + confirm true → `removeLocalMod` 以**所属 modId** 调用（子文件夹行亦同）；③ confirm false → 零移除、露出收起；④ 合成目录左滑 → 不露出 + 只读 toast；⑤ 文件行左滑无动作；⑥ 纵向滑动 >40px 不露出且正常滚动；⑦ 边缘右滑仍 `navigateUp` 且不露出；⑧ 长按仍弹同一菜单；⑨ 多选/搜索/菜单打开时手势禁用。

**iOS 15.4 真机验收清单**：⋯ 数据组出现「清理缓存」→ 点开显示残留/库数量 → 取消无副作用 → 确认期间 App 不卡死（大库提示保持前台）→ 完成 toast → 刷新后库内模组全部仍在、Blob 文件可打开、五套勾选与打包勾选与清理前一致 → 文件管理器内对文件夹行左滑露出红按钮 → 点击确认后整个模组消失、导航自动回退 → 合成目录左滑只提示不删除 → 左边缘右滑返回、长按菜单、纵向滚动、多选态全部照常 → 离线启动仍可用（SW precache 未被本功能删除）。

### 10. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| `await` 插进 `getAll` 与 `clear` 之间 → 事务自动提交、数据全丢 | §1.2 算法 + §8-2 纪律；代码评审逐行核对；abort 回滚用例锁死 |
| 大库内存峰值约 2×，iOS WKWebView 被系统杀进程 | 预览提示、单飞锁、upload/pack busy 拒绝；不做分块（升 DB version 是红线）；若真机失败 → 事务 abort 原状保留，用户可重试 |
| `state.localMods` 落后于 DB 导致误判孤儿 | `missingIds` 校验 + 未水合/忙时拒绝；先刷新再清理的 blockReason |
| iOS SQLite 文件尺寸不立刻缩小，用户仍觉「没用」 | toast 不承诺 MB；说明「空闲空间已可供后续写入复用，系统显示以实际回收为准」；Q6 口径 |
| 新增 prop 破坏 `memo` 引用稳定 | `revealedKeyRef` 读状态；新 props 全部可选；`v48-memo-stability` 零改通过 |
| 左滑与滚动/返回/长按冲突 | ΔX 符号相反 + `|ΔY|<40` + 单指 + `enabled` 门控；四组断言分别锁住 |
| 合成目录误删多个模组 | `canRemoveModByRow` 双重黑名单 + 只读 toast；`v51` 菜单断言零改 |
| 清单外旧断言失败 | 回退对应子步骤并复核本文；**禁止改断言掩盖行为回归** |

---

## 给工程师的实现顺序摘要

1. **先记录基线**（111 文件 / 1080 项全绿），再动 T01。本轮零代码改动，交付前必须自己实测一遍基线。
2. **T01**：先写 `v53-cache-cleanup.test.ts` 锁住事务回滚与 Blob 字节；再实现 `getAllModKeys` / `compactMods`。**`getAll().onsuccess` 内同步连续 `clear()` + `put()`，中间绝不 `await`**；不 normalize、不开 meta、不动 `SCHEMA_VERSION`。随后加 `scanCache` / `cleanCache` 与 `cleanupBusyRef`，忙/未水合/missing 一律拒绝。
3. **T02**：`LibraryActionsMenu` 的数据组在「清空本地库」**前**加条件行（`onScanCache` + `onCleanCache` 都传才渲染），对话框自带扫描/预览/进度/失败态；FM 与 LocalModLibrary 两宿主接线，`FMMoreMenu` 靠既有 spread 透传零改。确认只调 `actions.cleanCache`，取消绝不调用。
4. **T03**：`useFMGesture` 加第 7 个常量与 `isRowRemoveSwipe`（旧 6 键冻结），`onTouchEnd` 在 `isSwipeBack` 之后追加分支并置 suppressClick；新建 `fmRowRemove.ts`；`FMNodeRow` 加 4 个可选 props，红按钮仅 `revealed` 时挂载且 stopPropagation；`index.css` 只追加类。
5. **T04**：FM 页用 `revealedKey` + `revealedKeyRef` 接手势，`canRemoveModByRow` 过滤（合成目录给只读 toast），确认文案带模组名，`removeLocalMod(ref.modId)`——**子文件夹行也传所在模组 id**。不改 `removeLocalMod` / `workspaceReducer` / 菜单 `onDelete` 现状。
6. **T05**：按 §9 逐条核对零改清单与新增用例，跑 `npm test` / `npm run typecheck` / `npm run build`，真机过 iOS 15.4 清单，最后回填本文与两份 `.mermaid`。
7. **红线提醒**：全程不改 `SCHEMA_VERSION`、持久化格式、meta store、`legacyStorageCleanup.ts`、`vite.config.ts`、`package.json`、五套勾选与既有文案/aria-label/data-testid；发现冲突先回退子步骤，**绝不用改断言掩盖行为回归**。

---

## 11. 实现回填（工程师：寇豆码 / Kou）

> 状态：**T01~T05 全部完成**。零 git 提交；零新增依赖；零持久化格式变更。

### 11.1 交付结论

| 任务 | 状态 | 交付物 |
|---|---|---|
| T01 契约与数据层基座 | ✅ 完成 | `src/types/cacheCleanup.ts`、`dbService.getAllModKeys/compactMods`、`useAppState.scanCache/cleanCache` + `cleanupBusyRef`；测试先写后实现 |
| T02 清理缓存 UI 与入口 | ✅ 完成 | `CacheCleanupDialog.tsx`、`LibraryActionsMenu` 条件行（清空本地库之前）、两个宿主接线；`FMMoreMenu` 靠 `{...menuProps}` 透传零改 |
| T03 左滑手势与行露出 | ✅ 完成 | 第 7 常量 + `isRowRemoveSwipe` + 可选回调、`fmRowRemove.ts`、`FMNodeRow` 4 个可选 props、`index.css` 仅追加类 |
| T04 移除语义与既有路径隔离 | ✅ 完成 | `revealedKey`/`revealedKeyRef`、合成目录只读、确认文案带模组名、子文件夹行传 `ref.modId`；`removeLocalMod`/reducer/菜单 onDelete 零改 |
| T05 全量回归 + 文档 | ✅ 完成 | 全量测试、typecheck、build、§9 清单核对、两份 mermaid 回填 |

### 11.2 验证结果

- 基线：**1080 项 / 109 文件全绿**（实现前实测）。
- 实现后：**1111 项 / 113 文件全绿**（新增 31 项：7 数据层 + 7 清理 UI + 7 手势纯函数 + 10 行移除 UI）。
- `npm run typecheck`：通过；`npm run build`：通过（仅既有 500 kB chunk 体积提示，非本轮引入）。
- §9 监控点 A1~A4：**零适配**。`v48-unified-more-menu`、`v48-memo-stability`、`v46-filza-ui`、`v47-filza-tap` 全部零改全绿。
- 清单外失败：**无**。

### 11.3 事务安全说明（最高红线）

`compactMods` 在 `getAll().onsuccess` 内**同步连续**发出 `store.clear()` 与全部 `store.put(mod)`，中间零 `await` / 零 `Promise.then` / 零微任务；记录为 `getAll()` 原样对象，不经 `normalizeLocalMod`，Blob 由结构化克隆写回。只开 `mods` store，`meta` 从未打开。白名单校验 `kept.length === keepIds.length` 失败即零写；同步抛错时显式 `transaction.abort()`，`onerror`/`onabort` 一律 reject。§9 用例 ④（mock `put` 抛错 → 重开库原 4 条全在）已实测通过——这是「删了库还在」的反面保险。

### 11.4 全局一致性审查

**IS_PASS: YES**。依据：① 事务零 await + abort 回滚零丢失（用例 ①③④）；② mismatch 零写（用例 ⑤）；③ Blob 字节全等且原始字段保留（用例 ②）；④ meta/持久化零触碰（用例 ③ + `git diff --name-only` 零改清单）；⑤ 清理只清孤儿、库内完好（用例 ①⑥）；⑥ 条件行未传 props 时旧 DOM 不变（v48 + 新增 ①）；⑦ 四通道互斥（纯函数用例 + v46/v47）；⑧ 合成目录禁止移除（纯函数 + UI）；⑨ memo 引用稳定（v48 零改）；⑩ 既有文案/aria-label/data-testid 零改（全量 1080 项零改全绿）。

### 11.5 与设计的偏差

无功能偏差。测试环境实现细节一处：数据层用例 ⑦（`scanCache` 忙守卫）在 jsdom 环境中运行，jsdom 自带 Blob 不可被 fake-indexeddb 结构化克隆，故测试内将全局 `Blob` 替换为 Node Blob（与 `v4-db.test.ts` 的 node 环境等价）；生产代码零影响。
