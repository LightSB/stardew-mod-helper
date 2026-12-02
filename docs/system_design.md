# 星露谷 N 网模组管理 PWA — v59 增量设计：移动体验根治 + 启动削峰

> 架构师：高见远（Gao） · 基线：v58 / commit `312036a` · 状态：**仅设计，不含代码实现**
> 本文所有行号基于 `312036a` 实际源码逐文件核对；主理人给出的线索已独立复核，**确认 3 条、纠正 2 条、补充 5 条新根因**。
> 目标：解决「移动慢/工具内重启」「移动目标拍平不分层」「启动慢」三个真实体验问题。

---

## 0. 读码基线（TL;DR）

| 主理人线索 | 复核结论 | 关键证据 |
|---|---|---|
| `:383 collectMoveTargets` 全库拍平，`:233-266` 递归整库 + 归档目录 | ✅ **确认** | `FileManagerPage.tsx:233-267` 拼 `prefix/node.name` 全路径 label；`:1261-1309` 一个 `<ul>` 全量渲染 |
| `fmMove:1267` 每次 `buildArchiveIndex(mods)` | ✅ **确认，但需限定** | `useAppState.tsx:1266-1268`；**仅 target 为 `archiveRef` 时触发**，非所有移动 |
| `loadAllMods` `getAll()` 全量 Blob + `normalizeTreeNodes` 递归 | ⚠️ **部分纠正** | `dbService.ts:109-112` 确为一次性 `getAll()`；但 `getAll()` 是单次事务、Blob 通常不复制字节。**更重的 CPU 在 `normalizeTreeNodes`（`:48-84`）与首屏 `collectMoveTargets`（`:383`）对全库 fileTree 的遍历** |
| 启动多全量派生 | ✅ **确认并扩展** | `FileManagerPage.tsx:277/294/326/383/463/477/485` 共 7+ 个 `useMemo` 在首屏同步算，其中 `collectMoveTargets` 与归档视图的 `buildArchiveIndex` 是全库 fileTree 级 |
| 「重启」= OOM | ⚠️ **高度疑似，无法仅凭代码 100% 定性** | 证据链见 §1.1；给出验证方法，且 P0 方案对 OOM/非 OOM 同样有效 |

**一句话结论**：三个问题不是三个 bug，而是**同一个架构缺陷的三种表现**——「全库全量结构 + 全库全量派生 + 每次操作重复全量」。根治 = 把「全量拍平」改成「按需层级」，把「逐项重复事务」改成「单事务批量」，把「首屏全库派生」改成「打开时才派生」。

---

# Part A 系统设计

## 1. 三个问题各自根因（独立复核）

### 1.1 问题1：点移动很慢、多点几次工具内重启

#### 已确认的根因链（按对内存/CPU 的贡献排序）

**① 批量移动 = N 次完整数据库事务 + N 次含 Blob 的结构化克隆（最大内存放大器）**

`FileManagerPage.tsx:1268-1290` 的批量分支：

```ts
for (const ref of moveBatchRefs) {
  const result = await actions.fmMove(ref, target.ref);   // 每个源一次
  ...
}
```

每次 `fmMove` 走到 `commitFMMods`（`useAppState.tsx:1197-1216`）→ `await dbService.saveMods(changed)`。
`saveMods`（`dbService.ts:84-106`）在一个 `readwrite` 事务里 `store.put(mod)`；IndexedDB 的结构化克隆会**克隆整个 LocalMod 对象图，包括 fileTree 里每个节点的 `data: Blob`**。iOS WKWebView 对大 Blob 的克隆可能短暂持有额外 backing store。移动 N 项 = N 次克隆 + N 次事务提交，**内存峰值随 N 线性叠乘**。这是「点几次就重启」的最可疑直接来源。

**② 每次 `fmMove` 都重建整库归档索引**

`useAppState.tsx:1266-1268`：

```ts
const writeTarget = isArchiveRef(targetDir)
  ? resolveArchiveWriteTarget(buildArchiveIndex(mods), mods, targetDir)
  : null;
```

`buildArchiveIndex`（`archiveTree.ts:179-312`）遍历**所有 mod 的全部节点**，为每个文件建一个 `ArchiveNode` + 一个 `FlatFileItem`（`:248-252`，`blob: node.data` 仅引用、不读字节），还建 `byPath: Map` 与 `childMaps: WeakMap`。对 50 个 mod × 2000 文件即是 10 万级短命对象 × N 次 → GC 抖动 + 峰值。
**限定条件**：只有归档目标（`__archive__`）触发。挂载点视图内的移动不触发；但归档视图下选择器把合成目录混进目标列表，所以**归档视图批量移动最容易复现**。

**③ 每次 `fmMove` 的树操作与统计都是 O(整棵 mod 树)**

`fsTree.findNode`（`:348-361`）、`deleteNode`（`:326-345`）、`insertNode`（`:276-297`，**递归 map 所有目录层级**）、`withUpdatedStats → computeStats`（`useAppState.tsx:289-292` + `fsTree.ts:378-393`）。批量 N 次 = N × 全树遍历/数组重建。

**④ 每次 dispatch 触发整页全库派生重算（主理人未列出的放大器）**

`commitFMMods` 每次 dispatch `REPLACE_LOCAL_MODS` + `CLEAR_FM_SELECTION`；reducer（`workspaceReducer.ts:515-530`）返回**新的 `localMods` 数组**。于是 `FileManagerPage` 里所有以 `mods` 为依赖的 `useMemo` 全部失效重算：

`:277 modById`、`:294 deepHits`、`:326 archiveIndex`、`:353 children`、`:361 crumbNames`、`:383 moveTargets`、`:463 buildFolderTree`、`:472 rootNodes`、`:476 realModCount`、`:477 outdatedCount`、`:485 batchMods`、`:525 selectedRefs`。

其中 `moveTargets = collectMoveTargets(mods, archiveIndex)` 与归档索引是**全库 fileTree 级**遍历。N 次移动 = N 次上述级联。

**⑤ 选择器一次渲染上千个按钮**

`moveTargets.map()`（`:1261-1309`）为每个目录生成一个 `<button>` + 闭包 + `aria-label`（含完整长路径字符串）。iOS WKWebView 上一次挂载上千节点的布局/绘制 + 字符串分配，本身就能造成明显卡顿与内存尖峰。

**⑥ 无防重入（主理人未列出，可能是「多点几次」的直接触发器）**

`onClick`（`:1266-1303`）与 `handleMoveSelected`（`:811-834`）都没有 `isMoving` 锁；异步 `fmMove` 进行中再次点击会**并发启动第二轮甚至第三轮批量循环**，事务与索引构建叠乘。用户描述「多点几次就自动重启」与此高度吻合。

#### 「重启」是否 OOM：判定与验证

- **判定**：表现是「工具内重启」而非白屏/报错——若是 JS 异常，React 会停在错误态或空白页；若是 PWA 被系统 jetsam 杀进程，则会从启动流程重新加载（闪烁启动态、状态从 IndexedDB 恢复），与用户描述一致。**结论：OOM/jetsam 是最合理解释，但需实机确认**。
- **验证方法（交给主理人/测试）**：Safari 远程调试 → Memory Graph 看 `fmMove` 前后 JS Heap 与 Blob backing store；监听 `pagehide` / `visibilitychange` / `window.onunhandledrejection` 打点；复现时若 `localStorage`/IndexedDB 数据完好且页面从 `hydrateLibrary` 重放，即坐实 jetsam。
- **设计立场**：不把方案押在「一定是 OOM」上。§3 的 P0 同时消除 CPU 长任务、事务次数、对象分配与 DOM 规模，**无论是否 OOM 都有效**。

### 1.2 问题2：移动页面拍平、不符合常理

✅ **线索完全确认**。`collectMoveTargets`（`FileManagerPage.tsx:233-267`）：

- `walk()` 把每层目录拼成 `prefix/node.name` **完整路径字符串** label（`:251`）；
- 归档索引再按 `node.archivePath` 全路径追加（`:258-265`）；
- 用 `refToKey` 去重、真实节点先入列（`:236-243`）。

于是用户在**一个 `<ul>` 里同时看到**挂载点名、`assets`、`assets/Horizontal doors`、`i18n`、合成目录全路径……没有层级、没有面包屑、没有「当前目录」的概念，也无法区分「挂载点 / 真实目录 / 归档合成目录」。

用户要的 Filza 式交互是：**先看到顶层 → 点进去看子层 → 面包屑可回退 → 底部按钮「移动到当前文件夹」**。这个范式在本仓库已有现成实现可复用（`listVirtualChildren` + `Breadcrumb` + `fm-row` 行样式 + 归档视图的 `listArchiveChildren`），不需要引入新组件库。

### 1.3 问题3：启动加载慢

⚠️ **线索部分纠正**：`getAll()` 不是唯一/最大瓶颈，真正的首屏成本是「读全库 → 递归重建全树 → 再全库派生一遍」。

1. `dbService.loadAllMods`（`:109-112`）：单个只读事务 `store.getAll()` 一次取回全部记录。IndexedDB 对 Blob 的结构化克隆通常**不复制字节**（只建 wrapper），但在 iOS 上成千上万个 wrapper + 单次超长任务是实打实的主线程阻塞。
2. `normalizeLocalMod` → `normalizeTreeNodes`（`normalizeLocalMod.ts:48-84`）：为每个节点**新建对象 + 新建 children 数组**，O(总节点数) 分配。它不读 Blob 字节，但不能视为零成本。
3. **首屏真正被浪费的一次全库遍历**：`FileManagerPage.tsx:383` `moveTargets = collectMoveTargets(mods, archiveIndex)` 在虚拟根（只该显示挂载点）时**仍然递归全库 fileTree**。这个值只在移动选择器打开时才需要，是纯粹的首屏浪费。
4. `archiveIndex`（`:326-329`）：仅在 `archiveView` 时构建，挂载点视图不构建——**这一点现有代码已经做对，不能回退**。
5. `buildFolderTree`（`:463`）、`collectOutdatedModIds`（`:477`）、`batchMods`（`:485`）：O(mod 数) 级别，成本远小于 fileTree 遍历，首屏保留问题不大。
6. `validateSilent`（`useAppState.tsx:2448-2460`）启动即发网络校验，与 hydrate 竞争主线程/网络；非主因但可后置。

**风险提示（必须写进设计）**：
- 「游标分页」只改善**卡顿**，不减少**总数据量**；
- 「首屏只加载元数据」需要**双存储 + 操作门控**，改动覆盖所有写路径，风险高，**本轮不做（列 P2）**；
- 任何优化不得以丢数据/坏 Blob 为代价——见 §7 硬约束。

### 1.4 技术选型与架构模式（沿用，零新增依赖）

| 层 | 选择 | 决定 |
|---|---|---|
| UI | React 18.3 + TypeScript 5.6 + Tailwind 3.4 | 沿用，不引入组件库、不引入虚拟列表库 |
| 状态 | Context + `useReducer`（`useAppState.tsx` / `workspaceReducer.ts`） | 沿用；新 `fmMoveBatch` 走既有 `AppActions` + 既有 `REPLACE_LOCAL_MODS` |
| 纯逻辑 | `src/utils/*` | 新增 `moveTargetTree.ts` 承载层级枚举纯函数，便于单测 |
| 模态 | 现有 `Portal` + `.modal-mask` + `.app-card` | z-index / iOS 15.4 兼容性零改 |
| 测试 | Vitest 2 + jsdom + fake-indexeddb | 新增 3~4 个 v59 测试文件 |
| 架构 | 单向数据流：`组件 → actions → reducer → 组件` | 不变；副作用（toast / IDB / dispatch）只在 action 层 |

---

## 2. 移动目标选择器重新设计

### 2.1 交互规格（Filza 式逐级浏览）

```
┌─ 移动到文件夹 ──────────────────── [取消]
│ 面包屑：全部文件 / [CP] Automatic Door / assets   ← Breadcrumb 复用，点任一级回退
│
│ 📁 归档根（合并视图）                    ›   ← 唯一的"合成视图"入口
│ 📁 [CP] Automatic Door自动门              ›   ← 挂载点（nodeId=null）
│ 📁 前置                                  ›
│ 📁 assets                                ›
│ ...                                          ← 只显示当前层，典型 10~50 行
│
│ [ 移动到当前文件夹：assets ]                 ← 底部固定，选中"当前目录本身"
└─────────────────────────────────────────
```

1. **进入子目录**：点行 → cursor 下移一层；只重算当前层 children。
2. **返回上级**：面包屑点击任一级；另有导航条左箭头（复用 `FMNavBar` 风格，可选）。
3. **选中当前目录**：底部主按钮「移动到当前文件夹」→ 以 cursor 对应的 `NodeRef` 作为 target 提交。
4. **面包屑/路径显示**：mount 用 `pathDisplayNames(path, mods)`；归档用 `archivePathDisplayNames(segments, mods)`。
5. **自环防护**：进入与确认前用 `isInSubtree(source, candidateTarget, mods)`（多选时 any）判定；命中则行尾显示「不可移入」、底部按钮禁用并给出既有提示文案（不新增结果文案）。
6. **防重入**：组件内 `movingRef` + `isMoving` state；提交后置灰全部按钮，结果回来后统一关闭，禁止二次提交。
7. **关闭即卸载**：`setMovePickerOpen(false)` → Portal 子树卸载 → 惰性索引 ref 一并清空释放内存。

### 2.2 数据源：从「全库拍平」改为「按需展开当前层级」

新增纯函数模块 `src/utils/moveTargetTree.ts`：

```ts
type MoveCursor =
  | { kind: 'root' }
  | { kind: 'mount'; path: FMPath }        // path[0] 必为 nodeId=null 的挂载点
  // archive 游标必须同时记住「导航路径」与「最后进入项的真实 ref」：
  // 真实目录用 node.ref 写入（复用既有写入路径），合成目录用 archiveRef(path)。
  | { kind: 'archive'; path: string; targetRef: NodeRef };  // path='' 时 targetRef=archiveRef('')

interface MoveTargetEntry {
  ref: NodeRef;          // 作为"移动目标/写入目标"的 ref
  navRef: NodeRef;       // 作为"下钻导航"的 ref（归档层恒为 archiveRef）
  name: string;
  count: number;         // 直接子项数，展示 "N 项"
  isSynthetic: boolean;  // 是否归档合成目录
  blocked: boolean;      // 自环命中
}

listMoveRootEntries(mods): MoveTargetEntry[]        // [归档根] + 全部挂载点
listMoveChildren(mods, cursor, archiveIndex?): MoveTargetEntry[]
cursorTarget(cursor): NodeRef | null                // root → null（不可确认）；mount → {modId,nodeId}；archive → archiveRef(path) 或真实 ref
```

- **挂载点层**：`listVirtualChildren(path, mods)`，过滤 `kind==='dir'`，用 `decorateVirtualNodesForSort` + `compareVirtualNodesBySort` 排序（与主列表同口径）。**只读当前层，不递归**。
- **归档层**：`listArchiveChildren(index, path ? [path] : [])`，过滤 `kind==='dir'`；真实节点取 `node.ref`，合成节点取 `archiveRef(node.archivePath)`（与现有 `collectMoveTargets:263` 口径一致）。
- **惰性索引**：归档索引只在用户**首次进入「归档根」**时构建一次：
  - 若当前页面已在归档视图（`FileManagerPage:326` 已有 `archiveIndex`），直接复用，**零构建**；
  - 否则由页面提供 `getMoveArchiveIndex(): ArchiveIndex`，内部 `useRef` 缓存，按 `mods` 引用失效；关闭选择器时清空 ref。
  - **挂载点浏览路径永远不构建 archiveIndex**——这是打开选择器不卡的关键。

### 2.3 三种场景覆盖

| 场景 | 根 | 逐级下钻 | 提交的 target ref |
|---|---|---|---|
| 挂载点视图目录 | 虚拟根 → 各 mod 挂载点 | `listVirtualChildren` 按 `FMPath` 逐级 | `{modId, nodeId}`（挂载点 `nodeId=null`） |
| 归档视图合成/真实目录 | 「归档根」条目 | `listArchiveChildren` 按 archivePath 逐级 | 真实目录用 `node.ref`；合成目录用 `archiveRef(path)`；归档根用 `archiveRef('')` |
| 跨 mod | 两个入口天然并列在同一根层 | 各自独立 cursor，互不串台 | target 与 source 不要求同 mod，`fmMoveBatch` 沿用既有跨包语义 |

### 2.4 复用与新增组件

| 组件/工具 | 复用方式 |
|---|---|
| `Breadcrumb`（`components/workspace/Breadcrumb.tsx:38-63`） | 直接传 `path/names/onJump` 的纯展示模式 |
| `FMIcons.FolderIcon` / `ChevronIcon` | 行图标，与本地模组库视觉一致 |
| `fm-row tree-row` / `fm-row-meta`（`index.css:192-222`） | 行样式，零新增 CSS（最多加一行 `.move-target-footer`） |
| `listVirtualChildren` / `pathDisplayNames` / `isInSubtree` / `refToKey`（`virtualFS.ts`） | 挂载点层级与自环 |
| `listArchiveChildren` / `archivePathDisplayNames` / `archiveRef` / `isArchiveRef`（`archiveTree.ts`） | 归档层级与合成 ref |
| `Portal`（`components/ui/Portal.tsx`） | 模态挂载，沿用 `.modal-mask` z-50 |
| **`MoveTargetTree.tsx`（新）** | 唯一新组件：cursor 状态、面包屑、当前层列表、底部确认、防重入 |
| **`moveTargetTree.ts`（新）** | 纯函数：根层/子层枚举、cursor→target、排序与 blocked 标记 |

**删除**：`MoveTarget` interface（`FileManagerPage.tsx:222-226`）、`collectMoveTargets`（`:228-267`）、`moveTargets` useMemo（`:383`）。

---

## 3. 性能根治方案（重点，可落地）

### 3.1 P0 — 必须做（解决重启/卡顿/拍平）

#### P0-1 新增 `fmMoveBatch`：单索引、单事务、单 dispatch

**新 action 签名**（`AppActions`）：

```ts
fmMoveBatch(
  sources: NodeRef[],
  targetDir: NodeRef,
  archiveIndex?: ArchiveIndex | null,
): Promise<FMMoveBatchResult>;

// FMMoveBatchResult（types/workspace.ts，与 FMOpResult 并列）
type FMMoveBatchResult =
  | { ok: true; count: number; succeeded: NodeRef[]; failed: MoveFailure[] }
  | { ok: false; reason: 'NOT_FOUND' | 'SELF_SUBTREE' | 'SAVE_FAILED'; message: string;
      succeeded: NodeRef[]; failed: MoveFailure[] };
interface MoveFailure { ref: NodeRef; reason: ...; message: string }
```

**算法（严格保持现有语义）**：

1. `const mods = stateRef.current.localMods` 快照一次；`working = new Map(mods.map(m => [m.id, m]))` 作为**唯一工作副本**。
2. `archiveIndex` 只解析一次：`isArchiveRef(targetDir) ? (传入的 index ?? buildArchiveIndex(mods)) : null`；`resolveArchiveWriteTarget(index, mods, targetDir)` **调用一次**，得到 `resolvedTarget` + `ensureDirs`（确保目录链只补建一次）。
3. 对 `sources` 逐个执行与 `fmMove:1260-1391` **完全同构**的逻辑，但读写都走 `working`：
   - 原始 ref 上 `isInSubtree`（合成自环判断必须在归一前）；
   - 归一后再判一次；
   - `findNode / deleteNode / insertNode / uniqueName / withUpdatedStats`；
   - 整包源（`nodeId===null`）收集到 `wholeModSources`，走两阶段（写目标成功后再 `deleteMod`），沿用 `commitWholeModTransfer` 口径。
   - 单项失败**不中断**其余项，记入 `failed`；沿用既有 `result.message` 文案。
4. 末尾一次性 `await dbService.saveMods(changed)`；成功才 `dispatch(REPLACE_LOCAL_MODS)` + `CLEAR_FM_SELECTION` + 整包 `REMOVE_LOCAL_MOD`；失败零 dispatch（天然回滚）。
5. **不 push 成功 toast**（由页面按既有文案汇总），失败消息由页面逐条 toast，保持结果文案逐字不变。

**兼容性硬要求**：`fmMove` **保持现有签名与行为不动**（`tests/fmActions.test.tsx:149-202` 冻结了 `saveMods` 调用次数=1、参数顺序 `['m1','m2']`、返回 `{ok:true,count:1}` 等）。P0 阶段 `fmMove` 可原样保留；`fmMoveBatch` 通过抽取共享纯函数 `planMoveOnWorking` 避免逻辑漂移（不做也无妨，重复但安全）。

**页面接线**：`MoveTargetTree` 确认时——
- `sources.length === 1` → 仍调 `actions.fmMove`（保留「已移动 ${finalName}」文案）；
- `sources.length > 1` → 调 `actions.fmMoveBatch(sources, target.ref, isArchiveRef(target.ref) ? getMoveArchiveIndex() : null)`。**只有归档目标才惰性取索引**，挂载点目标绝不触发生成；成功 toast `已移动 ${succeeded} 项`（逐字沿用 `:1283`），失败逐条 toast `result.message`。

**收益**：N 次 `buildArchiveIndex` → 0~1 次；N 次 IDB 事务 → 1 次；N 次 dispatch → 1 次；N 次全库派生 → 1 次。

#### P0-2 层级选择器（见 §2）

一次上千按钮 → 单层 ~10~50 行；打开时挂载点路径**零全库遍历**。

#### P0-3 删除首屏无用的 `collectMoveTargets`

`FileManagerPage.tsx:383` 与 `:222-267` 整体删除。归档索引继续只在 `archiveView` 构建（`:326-329` 已是正确实现，保持不动）。

#### P0-4 防重入

`MoveTargetTree` 内 `movingRef.current` 锁 + `isMoving` 禁用态；页面 `handleMoveSelected` 打开选择器前若上一轮未结束则直接 return（一般已由选择器卸载保证）。

#### P0-5 `fmMove` 可选第三参（顺带）

`fmMove(source, targetDir, archiveIndex?)`：传入时跳过 `buildArchiveIndex`。单源路径由页面传入选择器的惰性索引，做到**单次移动也零重建**。第三参可选，旧调用零影响。

### 3.2 P1 — 可选（按主理人排期决定）

| 项 | 做法 | 收益 | 风险/评估 |
|---|---|---|---|
| P1-1 启动游标化 | `dbService.loadAllMods` 由 `getAll()` 改 `openCursor()`，在每次 `onsuccess` 里 `normalizeLocalMod(cursor.value)` 后 `cursor.continue()`，最后一次 dispatch | 把一个长任务拆成 N 个事件循环 tick，**主线程不再长时间无响应**；总耗时不降 | 低。`fake-indexeddb` 支持游标；数据格式零改；**必须保留一次 `HYDRATE_LIBRARY` dispatch**，不做渐进式局部 hydrate（避免操作看到半库） |
| P1-2 `normalizeLocalMod` 快路径 | dbService 写入时打 `__normalized` 版本戳；读时已打戳且结构合法则跳过 `normalizeTreeNodes` | 省 O(总节点) 对象分配 | 中。改变持久化字段、需覆盖所有写路径；**默认本轮不做**，仅当 P1-1 后 profiling 仍显示 normalize 占主导再上 |
| P1-3 首屏非紧急派生后置 | `useDeferredValue(mods)` 用于 `tree`/`outdatedCount`/`batchMods`；`validateSilent` 由启动 effect 改 `setTimeout(...,0)` | 首帧更早 | 低。计数可能晚一帧，**不改文案/语义** |
| P1-4 单层行数上限 | 单层 >200 行时截断并提示「当前文件夹项目较多，请缩小层级」 | 防极端目录 GC | 低。不改数据、只改展示 |
| P1-5 复用页面已算索引 | 归档视图下 picker 直接吃 `FileManagerPage:326` 的 `archiveIndex` | 归档视图打开 picker 零构建 | 低，已包含在 P0-2 |

### 3.3 P2 — 仅记录，本轮不做

- **元数据 sidecar**：`meta` store 存轻量库索引，首屏先渲染元数据、后台拉全量并门控操作。收益大但改动覆盖所有写路径，且必须防止"未水合完就操作"导致数据不一致。
- **Blob 句柄化**：fileTree 只存 blob key、字节独立存储。是内存最优解，但破坏 `saveMods` 单事务原子性与 pack/export 路径，需独立评审。
- **虚拟列表库**（react-window 等）：新增依赖 + iOS 滚动兼容风险；单层按需展开后已无必要。

---

## 4. iOS 内存 / 渲染注意

1. **大 Blob**：新代码禁止 `blob.arrayBuffer()` / `FileReader` / `JSON.stringify(mods)`；`buildArchiveIndex` 的 `flatFiles` 只持有引用（现有语义，保持）。
2. **零新增依赖**：不引入虚拟列表库；单层渲染把 DOM 规模从「全库目录数」降到「当前层子项数」。
3. **memo 与稳定回调**：`MoveTargetTree` 的行抽成 `memo` 子组件；`onOpen/onSelect` 用 `useCallback`；`listMoveChildren` 用 `useMemo([mods, cursor, archiveIndex])`——**避免每次点击重算整棵**。
4. **模态生命周期**：沿用 `Portal` + `.modal-mask`（z-50），关闭即卸载；惰性 archiveIndex ref 在关闭时置 null，主动释放。
5. **iOS 15.4 兼容**：禁止 `<dialog>` / Popover API / `:has()`；只用现有 class 与 CSS 变量。
6. **z-index 不变**：不动 `index.css:198-204` 的层级规范；新模态沿用 `.modal-mask` z-50，不加更高层级。
7. **点击抑制**：行按钮 `tap-target` 维持 ≥44px；防重入期间 `pointer-events` 不因 disabled 静默吞点击（沿用 `DISABLED_HINTS` 精神，给出可见提示）。
8. **异步收尾**：`fmMoveBatch` 完成前组件可能被卸载（用户点取消）；提交后统一关闭，不在 unmount 后 setState。
9. **层级过滤**：复用 `isSystemEntry`（`systemEntry.ts`，只过滤 `__MACOSX` / `._*` / `.DS_Store`），**不得新增过滤规则，`Thumbs.db` 必须保留**。

---

## 附录 A：数据结构与接口（classDiagram）

见 `docs/class-diagram-v59.mermaid`（同时写入 `docs/class-diagram.mermaid`）。

## 附录 B：程序调用流程（sequenceDiagram）

见 `docs/sequence-diagram-v59.mermaid`（同时写入 `docs/sequence-diagram.mermaid`）。

---

# Part B 任务分解

## 5. 文件清单（相对路径）

### 新增

| 文件 | 职责 |
|---|---|
| `src/utils/moveTargetTree.ts` | `MoveCursor` / `MoveTargetEntry` / `listMoveRootEntries` / `listMoveChildren` / `cursorTarget` 纯函数；只列当前层 |
| `src/components/workspace/MoveTargetTree.tsx` | 层级选择器 UI：面包屑、当前层列表、底部确认、自环禁用、防重入 |
| `tests/v59-move-contract.test.ts` | 层级纯函数：根层/子层/归档层/cursor→target/自环/过滤 |
| `tests/v59-fm-move-batch.test.tsx` | 批量单事务：saveMods 1 次、dispatch 1 次、索引 0~1 次、部分失败语义 |
| `tests/v59-move-tree.test.tsx` | UI：只渲染当前层、进入/回退、选中当前目录、防重入、无拍平长列表 |
| `tests/v59-startup-perf.test.tsx` | 启动：首屏不构建全量 targets；游标 hydrate 单次 dispatch（P1） |

### 修改

| 文件 | 改动点 |
|---|---|
| `src/components/workspace/FileManagerPage.tsx` | 删 `MoveTarget`/`collectMoveTargets`/`moveTargets`；替换 `:1251-1314` 选择器为 `<MoveTargetTree>`；新增 `getMoveArchiveIndex`（惰性 ref，按 mods 失效、关闭清空）；单源/多源分流；防重入 |
| `src/hooks/useAppState.tsx` | `AppActions` 加 `fmMoveBatch`；实现单工作副本 + 单事务 + 单 dispatch；`fmMove` 加可选第三参 `archiveIndex`（P0-5）；P1 时 `validateSilent` 后置 |
| `src/types/workspace.ts` | 新增 `FMMoveBatchResult` / `MoveFailure`；`FMOpResult` 三值 reason 不变 |
| `src/services/dbService.ts` | **P1**：`loadAllMods` 游标化；持久化格式零改 |
| `src/utils/normalizeLocalMod.ts` | **P1 可选**：已归一化快路径（默认不做，见 §3.2） |
| `src/index.css` | 原则上零改；如需底部确认栏，仅新增一条 `.move-target-footer`（不改任何 z-index） |

### 删除

**无文件删除**（`collectMoveTargets` 是 `FileManagerPage.tsx` 内的函数，按行删除即可）。

## 6. 有序任务列表（按依赖排序）

**依赖包（零新增）**：React 18.3 / TypeScript 5.6 / Tailwind 3.4 / Vite 5 / Vitest 2 / fake-indexeddb 6 —— 全部已在 `package.json`，`vite.config.ts` / `tsconfig.json` / `vitest.config.ts` 不改。本仓库为既有项目增量改造，**T01 承担"基础设施"角色**：确认零新增依赖与零入口改动，先落地共享契约与测试护栏。

| ID | 任务名 | 源文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T01** | 基础设施：共享契约 + 测试护栏 | `src/utils/moveTargetTree.ts`（新）、`src/types/workspace.ts`、`tests/v59-move-contract.test.ts`（新）、`tests/v59-fm-move-batch.test.tsx`（骨架）、`package.json`/`vitest.config.ts`（确认零改） | 无 | **P0** |
| **T02** | 批量移动单事务（根治 N 次重建/事务/dispatch） | `src/hooks/useAppState.tsx`、`src/types/workspace.ts`、`tests/v59-fm-move-batch.test.tsx` | T01 | **P0** |
| **T03** | 层级移动目标树 + 页面接线（删拍平） | `src/components/workspace/MoveTargetTree.tsx`（新）、`src/components/workspace/FileManagerPage.tsx`、`src/index.css`、`tests/v59-move-tree.test.tsx`（新） | T01, T02 | **P0** |
| **T04** | 启动加载削峰（游标化 + 快路径评估） | `src/services/dbService.ts`、`src/utils/normalizeLocalMod.ts`、`tests/v59-startup-perf.test.tsx`（新） | T01 | P1 |
| **T05** | 首屏派生延后与防重入回归 | `src/hooks/useAppState.tsx`（`validateSilent` 后置、`fmMove` 第三参）、`src/components/workspace/FileManagerPage.tsx`（`useDeferredValue`）、`tests/v59-perf-regression.test.tsx`（新） | T02, T03, T04 | P1 |

> **P0 完成即可发布验证三个用户问题**；T04/T05 按主理人排期决定是否同批上线。每次改动都要重新发布上线（主理人负责）。

## 7. 共享约定（不可破坏的硬约束）

1. **发布**：每次改动重新发布上线，主理人负责。
2. **结构**：不设页；保留两 Tab；不改勾选语义、检测范围、结果文案。
3. **层级过滤**：只过滤 `__MACOSX` / `._*` / `.DS_Store`（`isSystemEntry` 唯一来源），**保留 `Thumbs.db`**；新树不得新增过滤。
4. **勾选**：五套勾选兼容；FM 只写第五套 `fmSelectedNodeKeys`；`refToKey`（`virtualFS.ts:25-29`）是 key 唯一来源，禁止另写编码。
5. **哨兵**：`nodeId=null` = 挂载点；`modId='__archive__'` = 合成；`@root` 仅是 refToKey 的 key 串（`parseRefKey` 已对 `__archive__` 特判，不得回退）。
6. **v58 能力**：合成目录可删可移**不能回退**；自环防护（`isInSubtree` 合成前缀判定）、删后自愈**不能回退**。
7. **写入语义**：**绝不改写 `sourcePath`**（`resolveArchiveWriteTarget` 的纪律）；合成目标经承载 mod + `ensureDirs` 补建真实目录链。
8. **数据完整性**：`dbService.saveMods` 单事务原子写；失败零 dispatch；不读 Blob 字节、不 `JSON.stringify` 模组；Blob 只传引用。
9. **文案**：`已移动 ${finalName}`（单选）、`已移动 ${succeeded} 项`（多选）、失败用 `result.message`、`部分项目已失效被跳过` —— 逐字保留。
10. **兼容**：`fmMove` 签名/`FMOpResult` 三值 reason（`NOT_FOUND`/`SELF_SUBTREE`/`SAVE_FAILED`）不变；`tests/fmActions.test.tsx:149-202` 必须全绿。
11. **iOS / z-index**：沿用 `.modal-mask` z-50；禁 `<dialog>` / Popover / `:has()`；`index.css:198-204` 层级规范不动。
12. **排序**：新列表与主列表同口径（`decorateVirtualNodesForSort` + `compareVirtualNodesBySort`），避免"看起来不一样"。

## 8. 待明确事项（需主理人拍板）

| # | 问题 | 架构师建议 |
|---|---|---|
| Q1 | 层级树的根是「模组挂载点」还是「归档根」？ | **两者并列**在根层（归档根作为第一项）；默认入口跟随当前 view（`archiveView` 先展开归档根，否则先看到挂载点）。若只能选一个，建议挂载点（覆盖大多数场景），归档根保留为可点入口 |
| Q2 | 归档视图里"真实目录"行点进去，走归档投影还是对应 mod 的真实 fileTree？ | **走归档投影**（保持 v57 语义）；确认时用 `node.ref` 真实 ref 提交，复用既有写入路径 |
| Q3 | 是否允许选中「归档根」（`archiveRef('')`）作为移动目标？ | v58 `resolveArchiveWriteTarget` 已支持 root 分支，建议**能力保留**；UI 可加二次确认，但不得回退 v58 可移能力 |
| Q4 | 批量移动是否需要硬上限？ | 建议不设硬限；若单次 >50 个源给一次提示（引导分次），但不强制截断 |
| Q5 | P1-1 游标化是否本轮一起做？ | 若主理人要求"本轮必须显著改善启动慢"，把 T04 提 P0；否则 P0-3（删全量 targets）已能去掉首屏一次全库遍历 |
| Q6 | 是否接受 P2 的「元数据 sidecar / Blob 句柄化」？ | 涉及全部写路径与 pack/export，风险高，**建议单独评审、不在 v59 做** |
| Q7 | 「重启」是否需要先实机取证再改？ | 建议**边改边取证**：P0 改动同时消除了 OOM 的主要放大器，取证不影响修复方向 |

## 附录 C：任务依赖图

见 `docs/sequence-diagram-v59.mermaid` 末尾与 `docs/class-diagram-v59.mermaid`（任务图也在 `docs/system_design-v59.md` 保留一份 Mermaid）：

```mermaid
graph LR
  T01[T01 契约+护栏 P0] --> T02[T02 批量单事务 P0]
  T01 --> T03[T03 层级选择器 P0]
  T02 --> T03
  T01 --> T04[T04 启动削峰 P1]
  T02 --> T05[T05 后置与回归 P1]
  T03 --> T05
  T04 --> T05
```
