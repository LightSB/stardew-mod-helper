# v21 修正 + UI 调整系统设计

> 架构师：高见远（Gao） · 基于 v20 的定向修正，不重构既有功能
> 目标：消除「待更新勾选 / 打包勾选 / 下载页勾选」三套勾选的视觉与语义混乱，修正排版与交互，彻底移除批量打开。
> 约束：**不写代码**，仅交付可直接执行的设计决定、接口签名与任务分解。

---

## 0. 回传摘要（给主理人）

| 项 | 决定摘要 |
|---|---|
| 核心勾选态 | 新增 `selectedUpdateIds: string[]`（LocalMod.id UUID，会话内存）。检测完成后全量替换为所有 outdated 的 LocalMod.id；本地库卡片用「卡片边框高亮 + 状态行 chip 点击」表达；**检测流程不再写下载页 `mod:` 勾选**。打包勾选 `selectedPackIds` 的 UUID 项原样保留，二者字段隔离。 |
| 排序 | `sort` 从 LocalModLibrary 局部 state 提升为全局会话字段 `librarySort: SortMode`；`checkUpdates` 成功结束时 dispatch `SET_LIBRARY_SORT('status')`，outdated 自动排前。 |
| 排版 | OutdatedActions 改为 Fragment、去掉 `mt-3`/`flex-1`；LocalModLibrary 顶部按钮改为「2 等分第一行 + 3 等分第二行」的两行 grid。 |
| 复制待更新 ID | `copyOutdatedIds` 复制同时 `setIdsInput(text)`；不跳转、不识别。「去下载页」按钮职责不变。 |
| 批量打开 | 彻底删除：`batchOpenSelected` action、`utils/batchOpen.ts`、`config.batchOpen`，并**整体删除 BatchActionBar**（其全选/取消全选能力并入悬浮菜单，避免重复控件）。 |
| 悬浮菜单 | 新增 `FloatingSelectionMenu.tsx`：仅下载页且有已加载模组时显示，Portal 到 body，右侧垂直居中 fixed，展开「全选 / 取消全选 / 复制已选链接」；外部点击与 Esc 关闭，定位 clamp + safe-area。 |
| ModCard | 删除顶部 checkbox；改为点击标题（h3 内 button，`aria-pressed`，选中高亮 + ✓）切换 `mod:` 勾选；「N 网 ↗」保持为 h3 的兄弟节点，点击不触发选中。 |
| 任务 | 5 个任务，T01 为基础（类型/reducer/config 清理），T05 为测试回归。无新增第三方依赖。 |

---

# Part A：系统设计

## 1. 实现方案（逐项最终决定）

### 1.1 核心难点

1. **同一字段承载三种语义**是 v20 视觉错乱的根因：`selectedPackIds` 里既有本地库打包 UUID，又有下载页 `mod:数字`。检测更新把 `mod:` 项写进去后，用户在本地库卡片上看到的是「打包框被勾上了」，误判为 Better Junimos（有新版本）没被勾选。
2. **排序是局部 state、检测是全局 action**：检测完成后没有回调通道通知 LocalModLibrary 切到 `status` 排序。
3. **嵌套 flex-1 导致畸形换行**：外层 `flex flex-wrap` + `OutdatedActions` 自带 `mt-3 flex flex-wrap gap-2` + 两按钮 `flex-1`，宽度计算相互干扰。
4. **iOS fixed containing block**：`.app-card` 的 `backdrop-filter` 会使内部 `position: fixed` 相对卡片定位，悬浮按钮必须复用已有 Portal 方案（`utils/portal.ts` / `components/ui/Portal.tsx`）。
5. **删除功能的连带面**：批量打开涉及 action、执行器、config、4 个测试文件，需一次性收口避免残留引用。

### 1.2 决定总表

| # | 用户需求 | 根因 | 最终决定 | 理由 |
|---|---|---|---|---|
| 1 | 自动勾选错位 | `checkUpdates` 写 `mod:` 到 `selectedPackIds`，本地库卡片显示的是打包 UUID 框 | **新增独立 `selectedUpdateIds`（UUID 数组）**；检测完成全量写入所有 outdated 的 `LocalMod.id`；本地库卡片以「边框高亮 + 状态行可点 chip」显示/切换；**移除检测对 `mod:` 命名空间的所有写入（含 `CLEAR_MOD_SELECT`）** | 三套语义彻底字段隔离；用户要的「勾选在本地库直观看到」由独立字段承担，不再复用打包框；下载页勾选回归为纯用户手动行为 |
| 1 | 排序 | `sort` 是 LocalModLibrary 局部 state，action 无法触达 | `librarySort` 提升为全局会话字段；`checkUpdates` 成功结束 dispatch `SET_LIBRARY_SORT('status')`；菜单排序项改调 `actions.setLibrarySort` | 单一数据源、可在 action 层直接测试，无需回调透传或 effect 监听 |
| 2 | 图二排版 | OutdatedActions 自带 `mt-3` + `flex-1` 嵌套 | 两行 grid：第一行 2 等分（检测全部 / 打包所选）；第二行 3 等分（复制待更新 ID / 去下载页 / 更多操作）。OutdatedActions 退化为 Fragment（两按钮 `w-full`，无 `flex-1`/`mt-3`） | 5 个控件视觉等宽、无嵌套宽度竞争；保留 aria-label 减少测试改动 |
| 3 | 复制后不粘贴 | `copyOutdatedIds` 只写剪贴板 | 复制同时 `setIdsInput(text)`；**不切 tab、不调 resolveMods**；「去下载页」仍独立负责 填入 + 跳转 + 识别 | 满足「保留两个独立按钮」；填入是幂等副作用，识别时机仍由用户掌握 |
| 4 | 去掉批量打开 | iOS 多弹窗体验差 | **彻底删除** `batchOpenSelected` action、`utils/batchOpen.ts`、`config.batchOpen`；并整体删除 `BatchActionBar.tsx` | 用户倾向彻底删除；全选/取消全选并入悬浮菜单后，保留条形组件会造成重复控件与新的视觉混乱 |
| 5 | 右侧悬浮按钮 | 常驻按钮占版面 | 新增 `FloatingSelectionMenu.tsx`：Portal 到 body；`fixed` 右侧垂直居中；仅 `tab==='download' && mods.length>0` 渲染；点击展开「全选 / 取消全选 / 复制已选链接」；外部点击 + Esc 关闭；位置 clamp；safe-area 内边距 | 复用既有 Portal 规避 iOS containing block；一个入口承载全部批量能力 |
| 6 | 图四去勾选框 | 卡片顶部 checkbox 突兀 | 删除 checkbox 区块；h3 内放 `<button aria-pressed>`（选中时高亮底 + ✓ chip）；「N 网 ↗」`<a>` 保持 h3 的**兄弟**节点 | button 与 a 非祖先关系，点击链接天然不触发选中；无需 stopPropagation |

### 1.3 架构模式

沿用现有「`useAppState` 单一 Provider + `workspaceReducer` 纯 reducer + 组件仅消费 `useApp()`」模式，不引入新状态库、不引入 UI 库。新增能力全部落在：reducer action → useAppState action → 组件三层，保持既有测试注入方式（`captured.actions` / `captured.state`）可用。

---

## 2. 文件清单

### 新增

| 路径 | 职责 |
|---|---|
| `src/components/FloatingSelectionMenu.tsx` | 下载页右侧悬浮菜单：触发按钮 + Portal 菜单 + 定位/关闭逻辑 |
| `tests/v21-fix.test.tsx` | v21 修正回归：新字段/action、排序、填入、标题选中、悬浮菜单、删除项静态检查 |

### 修改

| 路径 | 改动要点 |
|---|---|
| `src/types/domain.ts` | `AppState` 增加 `selectedUpdateIds: string[]`、`librarySort: SortMode` |
| `src/types/workspace.ts` | 新增并导出 `SortMode = 'name' \| 'status'`；`WorkspaceState` 同步增加两字段 |
| `src/hooks/workspaceReducer.ts` | 新增 `TOGGLE_UPDATE_SELECT` / `SET_UPDATE_SELECT` / `SET_LIBRARY_SORT`；`REMOVE_LOCAL_MOD` 与 `HYDRATE_LIBRARY` 清理 `selectedUpdateIds`；`SortMode` 从 `types/workspace` 引入 |
| `src/hooks/useAppState.tsx` | 删 `batchOpenSelected` 及 `buildBatchOpenPlan`/`runBatchOpen` 引用；`checkUpdates` 改写（不写 `mod:`、全量写 `selectedUpdateIds`、`SET_LIBRARY_SORT('status')`）；新增 `toggleUpdateSelect`/`setUpdateSelect`/`setLibrarySort`；`copyOutdatedIds` 增加 `setIdsInput`；`AppActions` 接口同步 |
| `src/utils/outdatedMods.ts` | 新增 `collectOutdatedLocalIds(localMods): string[]`（LocalMod.id，去重保序）；保留 `collectOutdatedModIds` |
| `src/components/workspace/LocalModLibrary.tsx` | 顶部按钮改两行 grid；`sort` 改用 `state.librarySort` + `actions.setLibrarySort`；`OutdatedActions` 置于第二行 |
| `src/components/workspace/OutdatedActions.tsx` | 根容器改 Fragment；按钮去 `flex-1`/`mt-3`，改 `w-full`；aria-label 不变 |
| `src/components/workspace/LocalModCard.tsx` | 状态行新增「待更新勾选」chip（仅 outdated 可点，`toggleUpdateSelect(mod.id)`）；`mod.updateStatus==='outdated' && selectedUpdateIds.includes(mod.id)` 时卡片加高亮边框 |
| `src/components/workspace/LibraryActionsMenu.tsx` | `SortMode` 改为从 `types/workspace` 导入并再导出（兼容旧 import）；触发按钮补 `w-full`；`onToggleSort` 语义不变 |
| `src/components/ModCard.tsx` | 删顶部 checkbox（原 161–171 行）；标题改为 h3 内 button + 选中样式；保留 N 网链接为兄弟节点 |
| `src/App.tsx` | 移除 `BatchActionBar` import 与渲染；挂载 `<FloatingSelectionMenu />` |
| `src/config/index.ts` | 删除 `batchOpen` 配置块 |
| `tests/v20-selection.test.ts` | 删除批量打开计划/执行器相关用例 |
| `tests/v20-actions.test.tsx` | B2/B3/B4 断言改为新字段；删除批量打开用例 |
| `tests/v20-flow.test.tsx` | 链路 A/B 改写：标题选中、悬浮菜单、复制填入；移除批量打开断言 |

### 删除

| 路径 | 原因 |
|---|---|
| `src/components/BatchActionBar.tsx` | 功能并入悬浮菜单，避免重复控件 |
| `src/utils/batchOpen.ts` | 批量打开彻底移除，无其他引用 |

> 保留：`src/utils/selectionKeys.ts`（下载页 `mod:` 编解码仍由 ModCard / 悬浮菜单 / `copySelectedModLinks` 使用）、`persistableSelection` 的 `mod:` 过滤（防止下载页勾选落盘）。

---

## 3. 数据结构与接口

### 3.1 类图

```mermaid
classDiagram
    class AppState {
        +string idsInput
        +TabKey tab
        +ParsedMod[] mods
        +LocalMod[] localMods
        +string[] selectedPackIds
        +string[] selectedUpdateIds
        +SortMode librarySort
        +string[] checkingIds
    }
    class WorkspaceState {
        +LocalMod[] localMods
        +string[] selectedPackIds
        +string[] selectedUpdateIds
        +SortMode librarySort
    }
    class SortMode {
        <<type>>
        name
        status
    }
    class WorkspaceAction {
        <<union>>
        TOGGLE_UPDATE_SELECT(localId)
        SET_UPDATE_SELECT(ids, selected)
        SET_LIBRARY_SORT(sort)
        REMOVE_LOCAL_MOD(id)
        HYDRATE_LIBRARY(mods, meta)
        TOGGLE_MOD_SELECT(modId)
        SET_MOD_SELECT(modIds, selected)
    }
    class AppActions {
        +checkUpdates(force?) Promise~void~
        +toggleUpdateSelect(localId) void
        +setUpdateSelect(ids, selected) void
        +setLibrarySort(sort) void
        +copyOutdatedIds() Promise~void~
        +goOutdatedToDownload() Promise~void~
        +toggleModSelect(modId) void
        +setModSelect(modIds, selected) void
        +copySelectedModLinks() Promise~void~
        -batchOpenSelected() REMOVED
    }
    class OutdatedUtils {
        +collectOutdatedModIds(localMods) number[]
        +collectOutdatedLocalIds(localMods) string[]
    }
    class SelectionKeys {
        +modKey(modId) string
        +isModKey(key) boolean
        +splitSelection(ids) SelectionSplit
        +persistableSelection(ids) string[]
    }
    class LocalModLibrary {
        -SortMode sort
        +render() JSX
    }
    class LocalModCard {
        +LocalMod mod
        +isPackSelected() boolean
        +isUpdateSelected() boolean
    }
    class ModCard {
        +ParsedMod mod
        +onTitleClick() void
    }
    class FloatingSelectionMenu {
        -boolean open
        -Position position
        +updatePosition() void
        +handleOutside(event) void
        +render() JSX
    }
    class Portal {
        +getPortalRoot() HTMLElement
        +render(children) JSX
    }

    AppState *-- WorkspaceState : 展开合并
    AppState --> SortMode : librarySort
    WorkspaceState --> SortMode : librarySort
    WorkspaceAction --> AppState : reducer 变更
    AppActions --> WorkspaceAction : dispatch
    AppActions --> OutdatedUtils : 检测/复制待更新
    AppActions --> SelectionKeys : 下载页勾选编解码
    LocalModLibrary --> AppActions : 检测/切排序
    LocalModLibrary --> LocalModCard : 渲染单元
    LocalModCard --> AppActions : togglePackSelect/toggleUpdateSelect
    ModCard --> AppActions : toggleModSelect
    FloatingSelectionMenu --> AppActions : setModSelect/copySelectedModLinks
    FloatingSelectionMenu --> Portal : Portal 到 body
```

### 3.2 新增/修改的 state 字段

| 字段 | 类型 | 初值 | 持久化 | 语义 |
|---|---|---|---|---|
| `selectedUpdateIds` | `string[]` | `[]` | **否**（会话内存，同 `libraryScrollY`） | 待更新勾选态，元素为 `LocalMod.id` UUID；只由检测流程与本地库状态行 chip 写入 |
| `librarySort` | `SortMode` | `'name'` | **否** | 本地库排序模式；检测完成自动切 `'status'`；用户可手动切回 |

### 3.3 新增/修改/删除的 action 签名

```ts
// AppActions（src/hooks/useAppState.tsx）
toggleUpdateSelect(localId: string): void;          // 新增：仅内存
setUpdateSelect(ids: string[], selected: boolean): void; // 新增：仅内存，selected=true 时全量替换
setLibrarySort(sort: SortMode): void;               // 新增：仅内存
copyOutdatedIds(): Promise<void>;                   // 修改：复制 + setIdsInput(text)，不跳 tab
checkUpdates(force?: boolean): Promise<void>;       // 修改：见下方流程
// 删除：batchOpenSelected(): void
```

```ts
// WorkspaceAction（src/hooks/workspaceReducer.ts）
| { type: 'TOGGLE_UPDATE_SELECT'; localId: string }
| { type: 'SET_UPDATE_SELECT'; ids: string[]; selected: boolean }
| { type: 'SET_LIBRARY_SORT'; sort: SortMode }
// 既有 action 附带处理：
// REMOVE_LOCAL_MOD: 从 selectedUpdateIds 移除该 localId
// HYDRATE_LIBRARY:  selectedUpdateIds = []，librarySort = 'name'
```

**Reducer 语义约束（关键）**

- `SET_UPDATE_SELECT(selected=true)`：**先清空再写入**（`selectedUpdateIds = 去重后的 ids`），不是追加——避免上一轮检测的残留勾选。
- `SET_UPDATE_SELECT(selected=false)`：仅从 `selectedUpdateIds` 移除给定 ids。
- `TOGGLE_UPDATE_SELECT`：仅允许对 `updateStatus === 'outdated'` 的本地模组生效；非法/不存在的 id 返回原 state。
- `SET_LIBRARY_SORT`：只接受 `'name' | 'status'`，非法值忽略。
- 上述三个 action **绝不触碰 `selectedPackIds`**；`TOGGLE_MOD_SELECT`/`SET_MOD_SELECT`/`CLEAR_MOD_SELECT` 保留原语义（仅 `mod:` 命名空间），但 `checkUpdates` 不再调用后两者。

---

## 4. 程序调用流程

### 4.1 流程一：检测更新 → 排序 + 待更新勾选

```mermaid
sequenceDiagram
    participant U as 用户
    participant L as LocalModLibrary
    participant A as useAppState.checkUpdates
    participant S as detectAllUpdates
    participant R as workspaceReducer
    participant C as LocalModCard
    participant T as Toast

    U->>L: 点击「检测全部」
    L->>A: checkUpdates(false)
    A->>R: SET_CHECKING_IDS(all localIds)
    loop 每个本地模组
        A->>S: detectAllUpdates(mods, apiKey, cb)
        S-->>A: cb(id, UpdateDetectionResult)
        A->>R: APPLY_UPDATE_RESULT(id, result)
        A->>A: dbService.saveMod(状态写盘)
    end
    A->>A: collectOutdatedLocalIds(stateRef.current.localMods)
    A->>R: SET_UPDATE_SELECT(outdatedLocalIds, true)
    A->>R: SET_LIBRARY_SORT('status')
    Note over A,R: 不再 dispatch CLEAR_MOD_SELECT / SET_MOD_SELECT
    A->>R: SET_CHECKING_IDS([])
    A->>T: "检测完成：N 个有新版本，已自动勾选"
    R-->>L: state.librarySort='status'
    L->>L: sorted 按 statusOrder(outdated=0) 重排
    L->>C: 渲染：outdated 在前 + 边框高亮 + chip「待更新 ✓」
```

### 4.2 流程二：点标题选中 → 复制已选链接

```mermaid
sequenceDiagram
    participant U as 用户
    participant M as ModCard (h3>button)
    participant F as FloatingSelectionMenu
    participant A as useAppState
    participant R as workspaceReducer
    participant K as selectionKeys
    participant P as Portal(document.body)
    participant T as Toast

    U->>M: 点击标题（非「N 网 ↗」）
    M->>A: toggleModSelect(modId)
    A->>R: TOGGLE_MOD_SELECT(modId)
    R-->>M: selectedPackIds 含 mod:{id}
    M->>M: aria-pressed=true + 选中高亮/✓
    U->>F: 点击右侧悬浮按钮「复制已选链接」
    F->>P: createPortal(菜单, body)
    F->>F: updatePosition(): right+safe-area, top clamp
    F-->>U: 展开菜单（全选 / 取消全选 / 复制已选链接）
    U->>F: 点击「复制已选链接」
    F->>A: copySelectedModLinks()
    A->>K: splitSelection(selectedPackIds).modIds
    K-->>A: number[] modIds
    A->>A: copyText(modIds.map(apiPath.modPage).join('\n'))
    A->>T: "已复制 N 条主页链接"
    F->>F: setOpen(false)
    Note over F: 外部 mousedown/click 与 Esc 同样关闭菜单
```

> 两份图同步落盘：`docs/sequence-diagram-v21.mermaid`（流程一）、`docs/sequence-diagram-v21-select-copy.mermaid`（流程二）。

---

## 5. 风险与边界 / Anything UNCLEAR

### 5.1 风险与边界

| 风险 | 处理 |
|---|---|
| iOS 悬浮按钮被 `.app-card` 的 `backdrop-filter` 困住 | 复用 `Portal`（`getPortalRoot()` → `document.body`）渲染触发按钮与菜单；SSR/jsdom 自动降级原位渲染 |
| 悬浮按钮与底部 TabBar / 顶部 StatusBar 重叠 | z-index 取 30（低于 Toast 的 70、TabBar 的 40，保证菜单不被 TabBar 遮挡时可局部调至 45）；纵向锚点 clamp 到 `[SAFE_TOP=56, viewportH - SAFE_BOTTOM(76) - menuH]`；右侧偏移 `12px + env(safe-area-inset-right)`；不锁背景滚动（小菜单，避免 iOS 滚动抖动），仅监听 resize 重算 |
| 选中态与打包态混淆 | `selectedUpdateIds`（UUID）与 `selectedPackIds`（UUID + `mod:`）是两个字段；LocalModCard 的打包框只读 `selectedPackIds`，待更新 chip 只读 `selectedUpdateIds`； reducer 三套 action 互不交叉写入；`persistableSelection` 仍只过滤 `mod:`，`selectedUpdateIds` 永不落库 |
| outdated 但无 `nexusModIds` 的模组 | 会出现在 `selectedUpdateIds` 并高亮，但不在 `copyOutdatedIds` / `goOutdatedToDownload` 的数字 ID 列表中（下载页以 N 网 ID 为准）。**决定**：接受此边界，不额外提示，避免噪音 |
| 检测失败（异常分支） | `catch` 中不改 `selectedUpdateIds` 与 `librarySort`；仅 toast 错误。保证「检测完成」才切换排序与勾选 |
| 删除批量打开的残留引用 | 静态回归测试断言 `src` 内不再出现 `batchOpenSelected` / `buildBatchOpenPlan` / `runBatchOpen` / `config.batchOpen`；`tests/v20-selection.test.ts` 对应用例删除 |
| 测试改动量 | 约 15 个用例：v20-selection 删 2–3；v20-actions 改 4、删 1–2；v20-flow 改 4；v21-fix 新增 6–8。全部沿用既有 `mountProvider`/`captured` 注入方式 |

### 5.2 待明确事项与决定（不阻塞）

1. **`selectedUpdateIds` 是否持久化？** → 决定：否。刷新后 `updateStatus` 仍从 IndexedDB 恢复，但勾选态需重新检测；它是一次性操作反馈，不是用户资产。
2. **待更新勾选能否手动取消？** → 决定：能。点击 LocalModCard 状态行 chip 切换（仅 outdated 可点）；不新增按钮，避免再次堆控件。
3. **复制待更新 ID 后是否自动跳转？** → 决定：否。仅填入 `idsInput`；跳转仍由「去下载页」按钮独立负责，保持两个按钮语义清晰。
4. **OutdatedActions 组件保留还是内联？** → 决定：保留组件但退化为 Fragment，两个按钮的 `aria-label`（`复制待更新 ID` / `去下载页`）不变，最小化测试与 DOM 契约变动。
5. **`SortMode` 定义放哪里？** → 决定：上移到 `src/types/workspace.ts`；`LibraryActionsMenu` 以 `export type { SortMode }` 兼容旧 import，避免循环依赖。
6. **悬浮菜单是否锁背景滚动？** → 决定：不锁（与 LibraryActionsMenu 的大面板不同）；位置只随 resize 更新，不随 scroll 更新（触发按钮本身 fixed）。
7. **是否保留 BatchActionBar 的精简版？** → 决定：不保留。全选/取消全选/计数合并进悬浮菜单头部，杜绝重复控件。

---

# Part B：任务分解

## 6. 所需依赖包

**无新增第三方依赖。** 复用现有：React + TypeScript、Tailwind CSS、Vitest + React Testing Library、既有 `Portal` / `selectionKeys` / `outdatedMods` 模块。

## 7. 任务列表（按依赖排序，≤5 个）

### T01 · 状态与类型基础设施
- **源文件**：`src/types/domain.ts`、`src/types/workspace.ts`、`src/hooks/workspaceReducer.ts`、`src/config/index.ts`；删除 `src/utils/batchOpen.ts`
- **依赖**：无
- **优先级**：P0
- **内容**：新增 `selectedUpdateIds` / `librarySort` 两字段与 `SortMode` 类型；新增 3 个 reducer action 与 `REMOVE_LOCAL_MOD`/`HYDRATE_LIBRARY` 清理逻辑；删除 `config.batchOpen` 与 `utils/batchOpen.ts`；保证 `createWorkspaceInitialState` 初值正确（`[]` / `'name'`）

### T02 · 检测流程与待更新动作
- **源文件**：`src/hooks/useAppState.tsx`、`src/utils/outdatedMods.ts`、`src/components/workspace/OutdatedActions.tsx`
- **依赖**：T01
- **优先级**：P0
- **内容**：`checkUpdates` 移除 `CLEAR_MOD_SELECT`/`SET_MOD_SELECT`，改为 `SET_UPDATE_SELECT(outdatedLocalIds, true)` + `SET_LIBRARY_SORT('status')`；新增 `toggleUpdateSelect`/`setUpdateSelect`/`setLibrarySort` 并在 `AppActions` 与 Provider value 中导出；删除 `batchOpenSelected` 及其 import；`copyOutdatedIds` 增加 `setIdsInput(text)`；新增 `collectOutdatedLocalIds`；OutdatedActions 改 Fragment + `w-full`

### T03 · 本地库 UI 修复
- **源文件**：`src/components/workspace/LocalModLibrary.tsx`、`src/components/workspace/LocalModCard.tsx`、`src/components/workspace/LibraryActionsMenu.tsx`
- **依赖**：T01、T02
- **优先级**：P0
- **内容**：两行 grid 排版；`sort` 改用 `state.librarySort` 与 `actions.setLibrarySort`；LocalModCard 待更新 chip 与边框高亮；LibraryActionsMenu 的 `SortMode` 改为 re-export、触发按钮 `w-full`

### T04 · 下载页交互改造
- **源文件**：`src/components/ModCard.tsx`、`src/components/FloatingSelectionMenu.tsx`（新增）、`src/App.tsx`；删除 `src/components/BatchActionBar.tsx`
- **依赖**：T01
- **优先级**：P0
- **内容**：删 ModCard checkbox、标题 button 选中（h3 内、N 网链接为兄弟）；实现悬浮菜单（Portal、定位 clamp、safe-area、外部点击/Esc 关闭）；App 挂载并移除 BatchActionBar

### T05 · 测试调整与回归
- **源文件**：`tests/v20-selection.test.ts`、`tests/v20-actions.test.tsx`、`tests/v20-flow.test.tsx`、`tests/v21-fix.test.tsx`（新增）
- **依赖**：T02、T03、T04
- **优先级**：P1
- **内容**：改 B2/B3/B4 与链路 A/B 断言；新增 v21 回归：检测排序+勾选、两态隔离、复制填入、标题选中不触发链接、悬浮菜单关闭与定位、删除项静态检查；全量 `npm test` 通过

## 8. 共享知识（给工程师）

- 三态勾选速记：**打包 = `selectedPackIds` 里的 UUID（持久化）**；**下载页选中 = `selectedPackIds` 里的 `mod:数字`（不持久化）**；**待更新勾选 = `selectedUpdateIds` 里的 UUID（不持久化）**。任何跨态写入都视为 bug。
- 下载页 modId 编解码必须走 `selectionKeys.ts`，禁止在别处拼接 `'mod:'`。
- 待更新 ID 的数字口径走 `collectOutdatedModIds`（`nexusModIds[0]`）；待更新**勾选**口径走 `collectOutdatedLocalIds`（`LocalMod.id`）。两者不可互换。
- 所有新 state 均为会话内存，不写 localStorage / IndexedDB；只有打包勾选沿用 `persistableSelection` 写盘。
- 检测完成 = `detectAllUpdates` 正常返回；异常分支不改排序与勾选。
- Toast 文案约定：`检测完成：N 个有新版本，已自动勾选` 保留；`copyOutdatedIds` 成功文案追加「已填入下载页输入框」以免用户困惑。
- 无障碍：选中反馈除颜色外必须有 `aria-pressed` / ✓ 图标或 chip 文案；悬浮菜单 `aria-haspopup="menu"` + `aria-expanded`。

## 9. 任务依赖图

```mermaid
graph LR
    T01[T01 状态与类型基础设施] --> T02[T02 检测流程与待更新动作]
    T01 --> T03[T03 本地库 UI 修复]
    T01 --> T04[T04 下载页交互改造]
    T02 --> T03
    T02 --> T05[T05 测试调整与回归]
    T03 --> T05
    T04 --> T05
```

> 类图同步落盘：`docs/class-diagram-v21.mermaid`。
