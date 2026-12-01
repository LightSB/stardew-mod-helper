# 星露谷模组管理 PWA — 右上角统一「更多操作」+ 勾选逻辑合并 · 增量系统设计（v48）

> 架构师：高见远（Gao） · 基线 `c33798d`（v48 工作树干净；v47 已落地，978 处 `it/test` 声明，用户口径约 986 项） · 纯前端 PWA / iOS 15.4+ Safari·WKWebView / IndexedDB
> 性质：**UI 交互层 + 状态门面层**；数据层（virtualFS / 8 个 FM action / reducer 既有 action / dbService / packTreeToZip）零改动，零新增依赖，零存储迁移，不改 `SCHEMA_VERSION`。
> 产物：`docs/system_design-v48.md`（本文）、`docs/class-diagram-v48.mermaid`、`docs/sequence-diagram-v48.mermaid`。**只设计，不写业务代码、不提交 git。**

---

## Part A · 系统设计

### 1. 实现方案与选型理由

#### 1.1 复核结论（先纠正三条起点假设）

| # | 复核项 | 实际代码事实 | 对设计的影响 |
|---|---|---|---|
| 1 | 底部任务栏「更多操作」是否承载独立内容 | **否**。`FMTaskBar` 第 8 格 `onMore` → `FileManagerPage.openMoreMenu()`（L552-554）→ `querySelector('[aria-label="更多操作"]').click()`。该 `[aria-label="更多操作"]` 属于 `LibraryActionsMenu` **自己的触发按钮**（L341-356）。两处入口打开的是**同一个菜单**，没有第二套条目。 | 内容收敛无需搬运条目，只需**换触发源**：把 DOM 伪点击改为 React 受控状态。 |
| 2 | `FMMoreMenu` 是不是弹出菜单 | **不是**。它是常驻的 `div.app-card` 文件操作组 + 内嵌 `LibraryActionsMenu`（后者自带触发按钮 + Portal 面板）。`fm-more-anchor`（L744-786）里的「检测全部」+「更多操作 ▾」是**始终可见的横条**，才是截图里"文件夹下方的更多操作"。 | 要把文件操作组**移进同一个 Portal 面板**，横条整段删除；不是"改个定位"。 |
| 3 | 五套勾选是否真的需要物理合并 | 四套字段语义与生命周期不同：`selectedPackIds`（含 `mod:` 命名空间，唯一持久化）、`selectedUpdateIds`（检测结果自动全量替换）、`checkedFolderKeys`（三态、子树展开）、`fmSelectedNodeKeys`（会话态、虚拟节点键）。且 `v33-ui` 明确锁定「打包选中 ∪ 文件夹勾选 → 文件夹三态」、`v46/v47` 明确锁定「五套严格隔离」。 | **否决物理合并为单一数组**。采用「**统一 Hook 门面 + 底层四字段兼容**」：用户看到一套勾选、一次清空、一个计数；底层 action/持久化/旧测试契约逐字保留。 |

#### 1.2 两项核心决策

| 决策 | 方案 | 理由 / 红线 |
|---|---|---|
| **右上角 ⋯ 统一菜单** | 给 `LibraryActionsMenu` 增加**可选** `triggerMode='external' | 'self'`（默认 `self`）+ 受控 `open/onOpenChange` + `anchorRef` + `headerContent`。`FMMoreMenu` 改为**纯宿主**：把原文件操作组作为 `headerContent` 塞进同一个 Portal 面板。`FMNavBar` 的 ⋯ 变成唯一触发器（`aria-label="更多操作"`）。删除 `fm-more-anchor` 整段与任务栏第 8 格。 | `v10~v24` 有**大量测试直接挂载 `LibraryActionsMenu` 并点击 `[aria-label="更多操作"]`**。「默认 self 模式零行为变化」是保住这批数百项断言的唯一稳妥路径；不重写、不复制菜单行、不新增依赖。 |
| **勾选合并** | 新增 `useUnifiedSelection`（统一门面）+ `selectionKeys.ts` 追加 5 命名空间编解码；`useFMSelection` 退化为**兼容适配器**（行为逐字不变）。新增「清空全部勾选」走门面 `clear('all')`；入口/退出/全选/反选/计数统一从门面读取。 | 满足验收「看起来只有一套勾选、不再互相打架」，同时不触碰 reducer 既有 12 个勾选 action、不触碰 `persistableSelection`、不触碰 v33 联动语义。 |

#### 1.3 菜单：组件结构与状态流

```
FMNavBar (⋯, aria-label="更多操作", aria-expanded, aria-controls)
   │ onMore() → setMoreOpen(v => !v)
   ▼
FileManagerPage  ── moreOpen: boolean（组件内会话态，不进 WorkspaceState）
   │ open / onOpenChange / anchorRef=moreBtnRef / 全部既有回调透传
   ▼
FMMoreMenu（纯宿主，不再渲染常驻 app-card 横条）
   │ triggerMode="external" + headerContent=<文件操作组>
   ▼
LibraryActionsMenu（external 模式：不渲染自己的触发按钮）
   └── Portal → body ≈ div[role=menu][data-testid=fm-more-panel] z-50
         ├─ headerContent: 检查更新 / 关闭浏览 / 添加文件 / 新建文件夹 / 清空全部勾选
         └─ 原 3 组菜单行：检测全部·检测所选·按 ID 勾选·复制待更新 ID·重复报告
                          排序切换·全部展开·全部折叠
                          导出清单+格式·清空本地库·批量后缀·只改勾选模组名称
```

**统一菜单条目清单**（两处旧入口的全部条目，逐字保留文案与 `aria-label`）：

| 组 | 条目 | 来源 | 条件 |
|---|---|---|---|
| 文件操作 | 检查更新 | `FMMoreMenu` 常驻组 | 始终 |
| 文件操作 | 关闭浏览 | 同上 | `browsing` |
| 文件操作 | 添加文件 / 新建文件夹 | 同上 | `browsing && currentModId` |
| 文件操作 | ~~清空勾选~~ → **清空全部勾选**（新增，见 §1.4） | 同上 | 统一计数 > 0 |
| 操作 | 检测全部 / 检测所选 / 按 ID 勾选 / 复制待更新 ID / 重复报告 | `LibraryActionsMenu` | 回调可选，未传不渲染 |
| 排序 | 排序切换 / 全部展开 / 全部折叠 | 同上 | 同上 |
| 数据 | 导出清单 + MD/JSON/CSV、清空本地库、批量追加名称后缀、只改勾选模组名称 | 同上 | 同上 |
| 附属 | 重复报告详情（独立 Portal 弹窗） | `FMMoreMenu.reportOpen` | 点「重复报告」后 |

「检测全部」原为横条里的独立按钮；`LibraryActionsMenu` **本来就有同名菜单行**（L376-387），故直接删除横条按钮，不新增条目、不改文案。检测中的 `检测中 x/y` 进度由新增可选 `checkAllBusy` / `checkAllSubtitle` 透传到该行副标题。

**历史 Bug 的针对性防护**：

| 历史症状 | 根因 | 本轮防线 |
|---|---|---|
| 点 ⋯ 无反应 | `openMoreMenu()` 靠 `querySelector` 找按钮再 `.click()`；按钮条件渲染/未挂载时静默失败 | 删除 DOM 伪点击；`moreOpen` 为 React 单一真值；⋯ 自带 `aria-expanded`，点击必翻转 |
| 点 ⋯ 立刻又关 / 关不掉 | 面板 Portal 到 body 后，锚点按钮在 `containerRef` 之外，被外部点击判定误关，随后 ⋯ 的 onClick 又打开 | external 模式的 `handleOutside` **显式排除 `anchorRef.current`**；锚点点击只由 ⋯ 自己处理一次 |
| 菜单被 StatusBar 遮挡 | 面板 z-index 低于 StatusBar z-40，或被 `.app-card` 的 `backdrop-filter` 困在 containing block | Portal 到 body + `z-[50]`；沿用 `updatePosition()` 以**锚点 rect**计算，top clamp 到 `max(SAFE_TOP, nav 下沿)`，下方空间 <200 且上方更宽裕时上翻 |
| 关闭后吞点击 | 全屏遮罩残留 / 首次点击被遮罩消费 | **不加遮罩**（沿用 `LibraryActionsMenu` 现有"外部 mousedown/click + Escape"模式）；面板卸载即监听器清理、`body.style.overflow` 复原；保留 `resetSuppressClick()` 供节点菜单使用 |
| iOS 安全区 | 底部 TabBar 与顶部刘海 | 沿用 `SAFE_TOP=56 / SAFE_BOTTOM=76` clamp，并叠加 `env(safe-area-inset-*)`；面板 `max-w-[calc(100vw-2rem)]`、`overscroll-contain`；面板内滚动不再挂 capture scroll 监听（v14 已修） |

**底部任务栏第 8 格处理（建议）**：常态栏删除「更多操作」按钮，7 格 `flex-1` 自动均分；多选态 8 格原样不动。观感：图标间距略增、与 iOS「文件」App 的"底部操作 + 右上 ⋯"心智一致；`v46-filza-ui` 的 `allByLabel('更多操作')` 断言由 **FMNavBar ⋯ 改用该 aria-label** 继续满足，无需改测试。`onMore` prop 保留为可选弃用字段（不渲染），避免潜在外部调用点编译失败。

#### 1.4 勾选：统一模型、语义、迁移与取舍

**问题诊断（用户说"自动勾错"的真实来源）**：

1. `selectedPackIds` 一个数组混装 `UUID`（打包/改名）与 `mod:n`（下载页），`copySelectedModLinks` 用 `splitSelection` 拆、`appendNameSuffixToSelected` 按 UUID 过滤 —— 同一"勾选"在不同页含义不同；
2. 检测完成 `SET_UPDATE_SELECT` **全量替换** `selectedUpdateIds`，模组名自动高亮，用户误以为自己勾了；
3. v33 设计上把 `folderCheckedModIds ∪ selectedPackIds` 用作文件夹三态，打包勾选会"顺带"点亮文件夹勾 —— 与"检测范围"直觉冲突；
4. FM 多选 `modId::nodeId` 与模组卡勾选互不相通，同一模组出现两种勾选反馈。

**统一数据模型（5 命名空间，互不冲突）**：

```ts
type UnifiedScope = 'local' | 'nexus' | 'update' | 'folder' | 'node';
type UnifiedKey =
  | `local:${uuid}`              // → selectedPackIds 中的裸 UUID（持久化）
  | `nexus:${number}`            // → selectedPackIds 中的 'mod:<n>'（不持久化）
  | `update:${uuid}`             // → selectedUpdateIds
  | `folder:${string}`           // → folderTreeUi.checkedFolderKeys（原键已带 folder: 前缀）
  | `node:${uuid}::${nodeId|@root}`; // → fmSelectedNodeKeys（去掉 node: 前缀即 refToKey）
```

编解码只在新增的 `src/utils/selectionKeys.ts` 追加纯函数（`encodeSelectionKey / decodeSelectionKey / toLegacyKey / fromLegacyKey`），既有 `modKey / isModKey / splitSelection` **一字不改**。

| 统一键 | 底层字段 | 写路由（复用既有 action） | 清路由 | 持久化 |
|---|---|---|---|---|
| `local:*` | `selectedPackIds` | `togglePackSelect` / `setPackSelect` | `clearPackSelection` | ✅ 经 `persistableSelection` 白名单，磁盘格式仍是裸 UUID |
| `nexus:*` | `selectedPackIds` | `toggleModSelect` / `setModSelect` | `clearPackSelection` 的 `mod:` 分支 | ❌ |
| `update:*` | `selectedUpdateIds` | `toggleUpdateSelect` / `setUpdateSelect` | `setUpdateSelect(当前 ids, false)` | ❌ |
| `folder:*` | `folderTreeUi.checkedFolderKeys` | `setFolderCheck` | `clearFolderCheck` | ❌（展开态独立持久化，勾选不落盘） |
| `node:*` | `fmSelectedNodeKeys` | `fmToggleSelect` / `setFMSelection` | `clearFMSelection` | ❌（`enumerable:false`） |

**统一 UI 语义**：

- **一个 phase**：`idle ⇄ selecting`，由门面持有；`enter(scope)` 记住当前作用域（FM→node、下载页→nexus、库→local），`exit(scope='node')` **只清当前作用域**（保持 v47 适配器契约）；
- **一个计数**：`count('all')` = 四字段去重计数之和，显示在 ⋯ 菜单标题/「清空全部勾选」副标题与 FM 摘要行 `已选 N 项`；
- **一个清空**：菜单项「清空全部勾选」→ `clear('all')` 一次调用四个清路由；任务栏多选态「清空勾选」仍是 `clear('node')`（上下文清空，测试契约保留）；
- **全选/反选**：统一 `selectAll(keys) / invert(keys)`，keys 必须是**当前可见项**且同作用域；跨作用域调用直接拒绝并 toast，避免"勾到别的页"；
- **跨页一致**：切换 tab / 进入浏览 / 搜索态时 ⋯ 菜单自动关闭，计数从门面实时派生；检测自动勾选的 `update:*` 在计数中单独标注「待更新 N」，不混入 `local:` 打包数；
- **不改 v33 联动**：文件夹三态仍按 `folderCheckedModIds ∪ selectedPackIds` 计算（旧测试锁定）；门面在 UI 文案上明确区分「文件夹检测范围」与「打包勾选」，不再让两个语义共用一个未标注的勾选框暗示。

**迁移策略**：旧持久化 `selectedPackIds` 原样由 `hydrateLibrary → persistableSelection` 读入；门面在读时把裸 UUID 编码为 `local:`、把 `mod:n` 编码为 `nexus:`，写时解码回原格式。**磁盘格式零变化、无 SCHEMA_VERSION 变更、无一次性迁移代码。**

**取舍说明（必须在评审中确认）**：

- ✅ 优点：986 项测试主体零改动；四大功能（下载页打包、待更新检测、文件夹树检测、FM 文件操作）的既有 action 与副作用逐字保留；新入口只有一套 API，用户视角"一套勾选"。
- ⚠ 代价：底层仍是四个字段，reducer 未物理合并；`clear('all')` 是四次 dispatch（同一 React 批次，UI 只重渲一次）；若未来要新增第五种选择语义，需在门面追加命名空间而不是直接写 state。
- ❌ 明确否决：把四字段合成一个 `unifiedSelectedKeys` 并改写 reducer —— 会同时破坏 `v20-selection`、`v21-fix`、`v23/v26/v33/v35`、`v46/v47` 的字段级断言与持久化白名单，风险远大于收益。

---

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/hooks/useUnifiedSelection.ts` | 统一勾选门面：5 命名空间 / phase / count / isSelected / toggle / selectAll / invert / clear(scope) |
| `tests/v48-unified-more-menu.test.tsx` | ⋯ 单入口、面板条目齐全、锚点定位/关闭/吞点击、任务栏 7 格 |
| `tests/v48-unified-selection.test.tsx` | 编解码往返、门面清全部、作用域隔离、旧适配器兼容 |

**修改**

| 路径 | 改动 |
|---|---|
| `src/components/workspace/LibraryActionsMenu.tsx` | **追加** `triggerMode / open / onOpenChange / anchorRef / headerContent / checkAllBusy`；默认 self 模式行为零变化；external 模式不渲染自身触发按钮、外部点击排除锚点、`requestClose()` 统一收口 |
| `src/components/workspace/FMMoreMenu.tsx` | 变为宿主：文件操作组移入 `headerContent`，透传 `open/anchorRef/onOpenChange`；新增「清空全部勾选」条件项；dedupe 详情 Portal 保留 |
| `src/components/workspace/FMNavBar.tsx` | 加 `moreOpen / moreButtonRef`；⋯ 的 `aria-label` 改为「更多操作」并补 `aria-expanded / aria-haspopup / aria-controls`；「选择」按钮不动 |
| `src/components/workspace/FMTaskBar.tsx` | 常态删除第 8 格「更多操作」，7 格均分；多选态 8 格不变；`onMore` 保留为可选弃用 prop |
| `src/components/workspace/FileManagerPage.tsx` | 删 `fm-more-anchor` 整段与 `moreMenuRef/openMoreMenu`；新增 `moreOpen/moreBtnRef`；接 `useUnifiedSelection`；菜单宿主置顶渲染；切页自动关菜单 |
| `src/hooks/useFMSelection.ts` | 退化为 `useUnifiedSelection` 的 node 作用域适配器，对外签名与行为逐字不变（v47 测试直接依赖） |
| `src/utils/selectionKeys.ts` | 追加统一键编解码纯函数；既有三个导出零改动 |
| `src/index.css` | 补 `z-index` 规范注释与 `.fm-more-panel` 样式（沿用 `app-card`），不改既有层级 |
| `tests/v47-filza-tap.test.tsx` | **1 处最小适配**：「检查更新」用例先点 ⋯ 再点条目（断言意图不变） |

**复用不改（红线）**：`hooks/workspaceReducer.ts`、`hooks/useAppState.tsx` 的 actions 实现、`services/*`、`utils/virtualFS.ts`、`utils/folderTree.ts`、`StatusBar.tsx`、`TabBar.tsx`、`App.tsx`、`PackPanel.tsx`、`FloatingSelectionMenu.tsx`、`LocalModLibrary.tsx`、`FMNodeRow.tsx`、`useFMGesture.ts`。

---

### 3. 数据结构与接口

完整类图见 `docs/class-diagram-v48.mermaid`，摘要：

```mermaid
classDiagram
  class FileManagerPage {
    -moreOpen: boolean
    -moreBtnRef: RefObject
    -selection: UnifiedSelectionApi
    +openMoreMenu() void
    +closeMoreMenu() void
  }
  class FMNavBar {
    +moreOpen: boolean
    +moreButtonRef: RefObject
    +onMore() void
    +onToggleEdit() void
  }
  class FMTaskBar {
    -normalSlots: number
    +onMore() void
  }
  class FMMoreMenu {
    +open: boolean
    +anchorRef: RefObject
    +onOpenChange(next) void
    +onClearAllSelection() void
  }
  class LibraryActionsMenu {
    +triggerMode: string
    +open: boolean
    +anchorRef: RefObject
    +headerContent: ReactNode
    +updatePosition() void
    +requestClose() void
  }
  class useUnifiedSelection {
    +phase: string
    +activeScope: string
    +count(scope) number
    +isSelected(key) boolean
    +toggle(key, on) void
    +selectAll(keys) void
    +invert(keys) void
    +clear(scope) void
    +enter(scope) void
    +exit() void
  }
  class useFMSelection {
    +phase: string
    +toggle(key, on) void
    +selectAll(keys) void
  }
  class selectionKeys {
    +encodeSelectionKey(scope, raw) UnifiedKey
    +decodeSelectionKey(key) DecodedKey
    +toLegacyKey(key) string
    +fromLegacyKey(scope, raw) UnifiedKey
    +modKey(modId) string
    +splitSelection(ids) SelectionSplit
  }
  class WorkspaceState {
    +selectedPackIds: string[]
    +selectedUpdateIds: string[]
    +checkedFolderKeys: string[]
    +fmSelectedNodeKeys: string[]
  }
  FileManagerPage --> FMNavBar : onMore
  FileManagerPage --> FMTaskBar : 7/8 slots
  FileManagerPage --> FMMoreMenu : props + anchorRef
  FileManagerPage --> useUnifiedSelection : selection
  FMMoreMenu --> LibraryActionsMenu : external + headerContent
  useFMSelection ..> useUnifiedSelection : adapter
  useUnifiedSelection --> selectionKeys : encode/decode
  useUnifiedSelection --> WorkspaceState : route to 4 fields
```

**关键签名**

```ts
// LibraryActionsMenu（仅追加，默认 self）
interface LibraryActionsMenuExternalAddendum {
  triggerMode?: 'self' | 'external';       // default 'self'
  open?: boolean;                           // external 受控
  onOpenChange?: (next: boolean) => void;   // external 受控
  anchorRef?: RefObject<HTMLElement | null>;
  headerContent?: ReactNode;                // 面板顶部文件操作组
  checkAllBusy?: boolean;                   // "检测中 x/y"
  checkAllSubtitle?: string;
}

// 统一门面
interface UnifiedSelectionApi {
  phase: 'idle' | 'selecting';
  activeScope: UnifiedScope;
  count(scope?: UnifiedScope | 'all'): number;
  isSelected(key: UnifiedKey): boolean;
  toggle(key: UnifiedKey, on?: boolean): void;
  set(keys: UnifiedKey[], on: boolean): void;
  selectAll(keys: UnifiedKey[]): void;
  invert(keys: UnifiedKey[]): void;
  clear(scope?: UnifiedScope | 'all'): void; // default 'all'（门面）；适配器 exit 默认 node
  enter(scope?: UnifiedScope): void;
  exit(scope?: UnifiedScope): void;
}

// 编解码（纯函数，追加到 selectionKeys.ts）
encodeSelectionKey(scope: UnifiedScope, raw: string): UnifiedKey;
decodeSelectionKey(key: UnifiedKey): { scope: UnifiedScope; raw: string } | null;
toLegacyKey(key: UnifiedKey): string;
fromLegacyKey(scope: UnifiedScope, raw: string): UnifiedKey;
```

**状态字段表（底层零新增字段）**

| 字段 | 位置 | 统一键 | 会话/持久 | 本轮是否改动 |
|---|---|---|---|---|
| `selectedPackIds` | `WorkspaceState` | `local:*` + `nexus:*` | UUID 持久；`mod:` 会话 | ❌ 不改 |
| `selectedUpdateIds` | `WorkspaceState` | `update:*` | 会话 | ❌ 不改 |
| `folderTreeUi.checkedFolderKeys` | `WorkspaceState` | `folder:*` | 会话（展开态另存） | ❌ 不改 |
| `fmSelectedNodeKeys` | `WorkspaceState` | `node:*` | 会话（`enumerable:false`） | ❌ 不改 |
| `moreOpen` | `FileManagerPage` useState | — | 会话 | ✅ 新增，不进 state |
| `phase / activeScope` | `useUnifiedSelection` useState | — | 会话 | ✅ 新增，不进 state |

---

### 4. 程序调用流程

**① ⋯ 统一菜单（完整版见 `docs/sequence-diagram-v48.mermaid`）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant N as FMNavBar(⋯)
  participant P as FileManagerPage
  participant H as FMMoreMenu
  participant L as LibraryActionsMenu(external)
  participant D as document
  U->>N: 点击 ⋯
  N->>P: onMore()
  P->>P: setMoreOpen(v => !v)
  P->>H: open / anchorRef / 全部回调
  H->>L: triggerMode=external + headerContent=文件操作组
  L->>L: updatePosition()：以 ⋯ rect + safe-area clamp
  L->>D: 注册 mousedown/click/Escape；锁 body scroll
  L-->>U: Portal z-50 单面板（无遮罩）
  U->>L: 点「检查更新」
  L->>L: requestClose() → onOpenChange(false)
  L->>P: onCheckUpdate()
  P->>U: dispatch sdmh:check-update + toast
  Note over D: 锚点被排除在外部判定外 → 点 ⋯ 不会"开了又关"
  U->>D: 点面板外空白
  D->>L: handleOutside → onOpenChange(false) → 监听/overflow 清理
```

**② 统一勾选状态机**

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> selecting: ⋯/导航栏/任务栏 选择 → enter(scope)
  selecting --> selecting: toggle/selectAll/invert → 只写当前 scope
  selecting --> idle: exit(scope) → 只清当前 scope
  selecting --> selecting: 清空全部勾选 → clear('all') 清四字段，phase 回 idle
  note right of selecting
    activeScope ∈ local | nexus | update | folder | node
    计数 count('all') 恒定从四字段实时派生
  end note
```

**③ 清空全部勾选**

```mermaid
sequenceDiagram
  autonumber
  U->>P: ⋯ → 清空全部勾选
  P->>S: selection.clear('all')
  S->>A: clearPackSelection()  // local + nexus
  S->>A: setUpdateSelect(selectedUpdateIds, false)
  S->>A: clearFolderCheck()
  S->>A: clearFMSelection()
  A-->>P: 单次 React 批次 → 四字段归零
  P->>U: 摘要行/菜单副标题计数归零；phase → idle
```

---

### 5. Anything UNCLEAR（待拍板，均给出推荐默认值）

| # | 待明确 | 推荐默认值 | 影响 |
|---|---|---|---|
| Q1 | 底部任务栏第 8 格如何处置 | **删除后 7 格均分**；`onMore` 保留为可选弃用 prop；多选态 8 格不动 | 用户观感见 §1.3；`v46` 断言由 ⋯ 的 aria-label 兜住 |
| Q2 | 横条里的「检测全部」独立按钮是否一起收进 ⋯ | **一起收进**（菜单已有同名行）；横条整段删除 | 若保留则"底部仍有按钮"，与"唯一入口"验收冲突 |
| Q3 | ⋯ 菜单是否加全屏遮罩 | **不加**；沿用外部点击 + Escape + z-50 面板 | 加遮罩会复现"关闭后吞点击"历史 bug |
| Q4 | 「清空勾选」语义 | 任务栏多选态仍清 node（旧契约）；⋯ 菜单改「清空全部勾选」清四字段 | 避免旧测试回归，同时给用户真正的"一键全清" |
| Q5 | 检测后自动勾选 `update:*` 是否保留 | **保留行为**（v21 测试锁定），但在统一计数中独立标注「待更新 N」，不与打包数相加显示 | 根治"自动勾错"的视觉误读，不动 reducer |
| Q6 | 下载页 / 本地库旧页面的「更多操作」是否也收敛 | **本轮不动**（`LocalModLibrary` 已不在 `WorkspacePanel` 渲染链上，仅历史测试直接挂载）；保持 `self` 模式 | 控制改动面，守住 986 项测试 |

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@^18.3.1`、`vite@^5.4.10`、`vite-plugin-pwa@^0.20.5`、`tailwindcss@^3.4.14`、`vitest@^2.1.9`。统一门面、Portal、锚点定位全部用现有原生 API；不引入 popover / 虚拟列表 / 状态库。

### 7. 任务列表（5 个，按依赖顺序）

**T01 · 基础设施与统一勾选契约**（P0，依赖：无）
文件：`package.json`（核对零新增依赖，不改）、`src/index.css`（z-index 规范 + `.fm-more-panel`）、`src/utils/selectionKeys.ts`（追加编解码）、`src/hooks/useUnifiedSelection.ts`（新）、`tests/v48-unified-selection.test.tsx`（新）
验收：5 命名空间编解码往返 100%；`persistableSelection` 与 `modKey/splitSelection` 行为不变；门面 `clear('all')` 路由到四个既有清 action；`npm run typecheck` 通过。

**T02 · 统一菜单宿主与外锚受控模式**（P0，依赖：T01）
文件：`src/components/workspace/LibraryActionsMenu.tsx`、`src/components/workspace/FMMoreMenu.tsx`、`src/components/workspace/FMNavBar.tsx`、`tests/v48-unified-more-menu.test.tsx`（新）
验收：`self` 模式 DOM 契约逐字不变（v10~v24 直接挂载测试全绿）；external 模式单面板、锚点定位、safe-area clamp、外部点击/Escape 关闭、不吞点击；⋯ `aria-label="更多操作"` + `aria-expanded`。

**T03 · 页面接线与底部入口收敛**（P0，依赖：T01、T02）
文件：`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/FMTaskBar.tsx`、`src/index.css`、`tests/v48-unified-more-menu.test.tsx`（扩）、`tests/v47-filza-tap.test.tsx`（1 处适配）
验收：`fm-more-anchor` 整段消失；常态任务栏 7 格、多选态 8 格；⋯ 可打开含**全部旧条目**的唯一菜单；「检查更新」派发事件与 toast 不变；切页/搜索/多选态变化自动关菜单；z-30/z-50 层级断言不变。

**T04 · 勾选语义收口与一键全清**（P0，依赖：T01、T03）
文件：`src/hooks/useFMSelection.ts`、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/FMMoreMenu.tsx`、`tests/v48-unified-selection.test.tsx`（扩）、`tests/v47-selection.test.tsx`（回归）
验收：`useFMSelection` 适配器行为逐字不变（exit 只调 `clearFMSelection`）；统一计数 = 四字段之和且 `update:*` 单列；「清空全部勾选」一次清空四字段；跨作用域勾选被拒绝并 toast；v33 文件夹联动语义不变。

**T05 · 全量回归与 iOS 真机验收**（P0，依赖：T02、T03、T04）
文件：`tests/`（全量运行）、`docs/system_design-v48.md`（验收结论回填）、`docs/class-diagram-v48.mermaid`、`docs/sequence-diagram-v48.mermaid`
验收：`npm test` ≥ 986 项全绿；`npm run build` 通过；iOS 15.4 手测清单：主屏启动 → ⋯ 单入口 → 面板不被刘海遮挡 → 点外关闭后二次点击生效 → 多选/清空/打包/检测四功能互不串台。

```mermaid
graph LR
  T01[T01 契约/Hook基础设施] --> T02[T02 外锚菜单宿主]
  T01 --> T03[T03 页面接线/底部收敛]
  T02 --> T03
  T01 --> T04[T04 勾选收口/全清]
  T03 --> T04
  T02 --> T05[T05 全量回归+真机]
  T03 --> T05
  T04 --> T05
```

### 8. 共享知识（跨文件约定）

1. **唯一触发器**：FM 页面内「更多操作」只允许 `FMNavBar` 的 ⋯；任何组件不得再用 `querySelector('[aria-label="更多操作"]').click()`。
2. **受控菜单口径**：external 模式 `open` 完全由父级持有；内部所有关闭动作走 `requestClose()` = `onOpenChange(false)`；禁止 external 模式下写内部 open state。
3. **外部点击判定**：必须同时排除 `menuRef` 与 `anchorRef`；锚点点击只由锚点自己的 onClick 处理，避免双翻转。
4. **z-index**：StatusBar `z-40` < NavBar/TaskBar `z-30` < TabBar `z-40 fixed bottom` < Portal 菜单/模态 `z-50`；⋯ 菜单**无遮罩**，卸载即释放 `body.style.overflow` 与全部监听。
5. **勾选命名空间**：`local / nexus / update / folder / node` 五前缀；编解码只在 `selectionKeys.ts`；任何 UI 不得直接拼 `mod:` 或 `::`（既有 `virtualFS.refToKey` 除外）。
6. **持久化红线**：磁盘 `selectedPackIds` 仍是裸 UUID 数组；`persistableSelection` 过滤 `mod:`；`folderTreeUi.checkedFolderKeys` / `fmSelectedNodeKeys` 永不落盘；不改 `SCHEMA_VERSION`。
7. **兼容红线**：`LibraryActionsMenu` 默认 `self`；`useFMSelection` 对外签名不变；`FMMoreMenu` 既有可选 props 全部保留；文案 / `aria-label` / `data-testid` 除 Q4 外逐字不变。
8. **React 批次**：`clear('all')` 的四次 dispatch 在同一事件批次内，不在中间 `await`；避免中间态闪烁。
9. **iOS 15.4**：不使用 `Popover API` / `:has()` / `Dialog` 新特性；`env(safe-area-inset-*)`、`position:fixed`、`overscroll-contain` 均已在 v13/v14 验证可用。

### 9. 测试计划

**必须不回归（现有套件主体零修改）**

| 测试文件 | 锁定内容 |
|---|---|
| `tests/v10-integration.test.ts`、`v11-integration.test.ts`、`v12-feature-ui.test.ts`、`v12-bugfix.test.ts`、`v13-fix.test.ts`、`v14-ui.test.ts`、`v14-extra.test.ts` | `LibraryActionsMenu` self 模式触发按钮、面板结构、定位、滚动锁、格式按钮、外部点击/Esc → **self 模式不动即可全绿** |
| `tests/v20-flow.test.tsx`、`v20-selection.test.ts`、`v21-fix.test.tsx` | `mod:` 命名空间、`splitSelection`、待更新自动勾选、复制 ID → 门面只做编解码封装 |
| `tests/v23-ui.test.tsx`、`v24-ui.test.tsx`、`v26-folder-check.test.ts`、`v33-ui.test.tsx`、`v35-folder-expand.test.tsx` | 文件夹三态/展开态/检测范围（含 v33 的 ∪ 语义）→ 本轮不改联动 |
| `tests/v46-filza-ui.test.tsx` | 任务栏 8 标签全局存在（由 ⋯ 兜住）、sticky 层级、点击分派、五套隔离 |
| `tests/v47-selection.test.tsx`、`v48-memo-stability.test.tsx` | hook 适配器行为、多选态 8 格、`memo(FMNodeRow)` 回调稳定 |
| `tests/v47-filza-tap.test.tsx` | 导入模态、报告常驻、手势/勾选不冒泡、disabled toast、⋯ 菜单内「检查更新」→ **1 处最小适配** |
| `tests/fmActions.test.tsx`、`v40-workspace-settings.test.tsx`、`v45-compress-path.test.ts` | 数据层/设置层零改动 |

**唯一预期测试改动**：`tests/v47-filza-tap.test.tsx` 的「更多操作内的『检查更新』派发真实检查事件」用例，在 `byLabel('检查更新')` 前加一步点击 ⋯（`await click(byLabel('更多操作'))`），并补断言菜单已关闭。断言目标（事件类型 + toast 文案）逐字保留。

**新增测试**

`tests/v48-unified-more-menu.test.tsx`：
- ⋯ 是 FM 页面唯一「更多操作」入口；面板一次点击展开，包含旧两处全部条目（逐条断言 aria-label）；
- `fm-more-anchor` 不存在，底部常态任务栏 7 格、多选态 8 格；
- 展开后 `aria-expanded=true`；点 ⋯ 关闭（不双翻转）；点面板外关闭且`body.style.overflow` 复原；Escape 关闭；
- 锚点 `getBoundingClientRect` 被 mock 时 top ≥ SAFE_TOP 且 left 在视口内；面板 `z-50`、无全屏遮罩；
- 关闭后立刻点文件行仍能 `fmNavigate`（不吞点击）；
- 切 tab / 搜索态变化 → 面板自动卸载。

`tests/v48-unified-selection.test.tsx`：
- 5 命名空间 encode→decode→toLegacy 往返；`mod:42` 与 UUID、`folder:*`、`uuid::nodeId` 互不冲突；
- 门面 `clear('all')` 调用四个清 action 各一次，且 `selectedPackIds` 内 `mod:` 也被清；
- `enter('node') / exit()` 仍只调 `clearFMSelection`（兼容 v47）；跨作用域 `toggle` 被忽略并 toast；
- `count('all')` 与 `count('update')` 口径；`selectAll/invert` 只写当前 scope；
- 持久化断言：`local:*` 写回时仍经 `persistableSelection`，磁盘数组为裸 UUID。

### 10. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| `LibraryActionsMenu` external 改造误伤 self 模式 | 所有新 props 可选且默认 self；T02 先跑 v10~v24 全量再继续；不改动任何既有行 JSX |
| 986 项测试因条目移入面板而失败 | 唯一已知冲突是 `v47-filza-tap` 的「检查更新」用例（先展开菜单）；T03 单独适配并复跑；其余用 ⋯ aria-label 兜住 v46 |
| 面板被 StatusBar / 导航栏遮挡 | Portal + z-50 + 锚点 rect clamp；真机清单首项验证；若异常降级为 `position:fixed; top: calc(64px + env(safe-area-inset-top))` 常量兜底 |
| 旧缓存导致看不到新入口 | v47 强更机制保持不动；本轮不改 `vite.config.ts` / `version.json` |
| 统一计数与旧文案并存造成新混淆 | 「待更新 N」单列标注；摘要行沿用旧文案格式，仅在末尾追加统一计数；不改任何旧文案 |

---

## 给工程师的实现顺序摘要

1. **先跑一次 `npm test` 记基线**（应为全绿），再动 T01。
2. **T01**：`selectionKeys.ts` 追加编解码 → `useUnifiedSelection.ts` 建门面（先只做路由，不改任何 UI）→ `index.css` 补 z-index 注释 → 新增门面单测，类型检查通过。
3. **T02**：`LibraryActionsMenu` 加可选 external 能力（**self 默认**）→ `FMMoreMenu` 改宿主、`headerContent` 承载文件操作组 → `FMNavBar` ⋯ 改 aria-label/受控 → 立刻回归 v10~v24 菜单测试。
4. **T03**：`FileManagerPage` 删 `fm-more-anchor` 与 DOM 伪点击 → 接 `moreOpen/moreBtnRef` → `FMTaskBar` 删常态第 8 格 → 适配 `v47-filza-tap` 一处 → 回归 v46/v47/v48 页面测试。
5. **T04**：`useFMSelection` 委托门面（node 作用域）→ ⋯ 菜单上「清空全部勾选」→ 统一计数 → 回归 v20/v21/v23/v26/v33/v35 勾选测试。
6. **T05**：全量 `npm test` + `npm run build` + iOS 15.4 真机清单；把结论回填本文与两份 `.mermaid`。
7. **红线提醒**：全程不改 reducer / dbService / virtualFS / folderTree / `persistableSelection`；不改任何旧文案与 `aria-label`（Q4 的「清空全部勾选」除外）；发现新冲突先回退该子步骤，不要用"顺手改测试断言"掩盖行为回归。
