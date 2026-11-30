# 星露谷模组管理 PWA — Filza 4.0 式交互重构 · 系统架构设计与任务分解（v46）

> 架构师：高见远（Gao） · 基线 v45=`c6f2eba`（928 测试全绿） · 纯前端 PWA / iOS Safari 15.4+ / IndexedDB
> 性质：**纯 UI / 交互层重构**，数据层零改动、零新增依赖、零存储迁移。本文只做设计，不含实现与 git 提交。
> 产物：`docs/system_design-v46.md`、`docs/class-diagram-v46.mermaid`、`docs/sequence-diagram-v46.mermaid`（沿用仓库版本化惯例，不覆盖历史文件）。

---

## Part A · 系统设计

### 1. 实现方案 + 选型理由

**核心决策：只改视图层，数据层一个字节都不动。** v45 已把虚拟根树、8 个 FM action、`saveMods` 单事务、`packTreeToZip` 流式压缩全部做扎实；本轮所有用户诉求（返回栏 / 左滑 / 长按菜单 / 干净行 / 图标任务栏 / 搜索展开）都能用**现有 action + 组件内会话态**实现，无需碰 reducer / useAppState / services。

**为什么这样切分**（对照两条红线）：

| 诉求 | 落地方式 | 数据层影响 |
|---|---|---|
| 顶部 Filza 返回栏 | 新增 `FMNavBar`，复用 `fmNavigate(path.slice(0,-1))` | 无 |
| 左滑返回 | 新增 `useFMGesture`，调同一 `navigateUp()` | 无 |
| 长按 / ⓘ 菜单 | 新增 `FMNodeMenu`，复用现有 7 个 handler | 无 |
| 行干净化 | 重写 `FMNodeRow`，去行内文字按钮与常显勾选框 | 无 |
| 底部图标任务栏 | 新增 `FMTaskBar`，入口转调既有 action / 菜单 | 无 |
| 搜索展开 | `FMSearchBar` 加折叠态，解析逻辑原样 | 无 |

**关键层级：两个底栏不打架（用户重点）。**

```
┌─────────────────────────── 视口 ───────────────────────────┐
│ StatusBar  sticky top-0 z-40（无 blur，v42 红线保留）      │  ← 全局，不动
│ FMNavBar   sticky top-[StatusBar高] z-30  ‹上级 | 当前 | 搜索/编辑/更多│  ← 页面内新增
│ ── 文件列表（每行：蓝文件夹SVG + 名称 + 日期/权限 + ⓘ + ›）│
│ FMTaskBar  sticky bottom-[56px+safe] z-30（选择/排序/搜索/上传/更多/打包）│ ← 页面内新增
│ TabBar     fixed bottom-0 z-40（下载/工作区 + safe-area）  │  ← 全局，不动
└───────────────────────────────────────────────────────────┘
```
- `FMTaskBar` **只在 `FileManagerPage` 内渲染**（工作区 tab），下载页不出现；`z-30 < TabBar z-40`，`bottom: calc(56px + env(safe-area-inset-bottom))` 吸附在 TabBar 正上方，二者物理不重叠。
- `App.tsx` 的 `main` 内边距由 `pb-32`(128px) 调到 `pb-40`(160px)，为双底栏留出空间，末行文件不被遮；StatusBar 与 TabBar 本身**一行代码不改**。

**组件拆分策略**：大改 2 个（`FileManagerPage` 布局骨架、`FMNodeRow` 行）、小改 2 个（`FMSearchBar` 折叠、`App.tsx` 内边距）、新增 5 个（`FMNavBar`/`FMTaskBar`/`FMNodeMenu`/`FMIcons`/`useFMGesture`）、复用 3 个（`FMMoreMenu`/`FMClipboardBar`/`Breadcrumb`）。**所有点击分派逻辑（`handleOpen` 的 manifest→编辑 / json→编辑 / 图片→预览 / 文本→只读 / 二进制→下载弹窗）整体保留，只换触发入口。**

**手势库选型：零新增，用原生 touch 事件。** iOS 15.4 对 `touchstart/touchmove/touchend` 支持完整、无 polyfill 负担；引入手势库（如 `@use-gesture`）反而增加 PWA precache 体积并带来 15.4 兼容验证成本。图标同理：**内联 SVG**（`FMIcons.tsx`），延续 `TabBar.tsx` 的 `TabIcon` 写法，用户此前要求去 emoji，本轮 `FMNodeRow` 的 📁📄 一并替换。

---

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/components/workspace/FMNavBar.tsx` | Filza 顶部返回栏：‹上级目录名 / 当前目录名 / 搜索·编辑·更多 |
| `src/components/workspace/FMTaskBar.tsx` | 工作区页面内 Filza 图标任务栏（选择/排序/搜索/上传/更多/打包/粘贴） |
| `src/components/workspace/FMNodeMenu.tsx` | 长按 / ⓘ 共用的操作菜单（复制/剪切/移动/压缩/改名/下载/删除） |
| `src/components/workspace/FMIcons.tsx` | 内联 SVG 图标集（文件夹/文件/ⓘ/›/选择/排序/搜索/上传/更多/打包/剪贴板） |
| `src/hooks/useFMGesture.ts` | 长按识别 + 屏幕左边缘右滑返回（阈值 / 冲突规避 / click 抑制） |
| `tests/v46-filza-ui.test.tsx` | 手势、菜单、任务栏可达性、搜索折叠、五套隔离、文案逐字 |

**修改**

| 路径 | 改动 |
|---|---|
| `src/components/workspace/FileManagerPage.tsx` | 布局骨架换成 Filza 三段；抽菜单 / 多选 / 搜索展开会话态；接 `navigateUp`；逻辑与文案保留 |
| `src/components/workspace/FMNodeRow.tsx` | 重写为干净行：去 7 文字按钮与常显勾选框，加 ⓘ/›、长按回调、多选勾选槽；保留 `查看文件 ${name}`/`进入文件夹 ${name}` aria-label |
| `src/components/workspace/FMSearchBar.tsx` | 加 `expanded`/`onToggle` 折叠态；输入框与清空文案、aria-label 逐字保留 |
| `src/index.css` | 新增 `.fm-nav-bar`/`.fm-task-bar`/`.fm-row`/`.fm-folder-icon` 等；**不改 body padding-top、不改 StatusBar blur** |
| `src/App.tsx` | `main` `pb-32`→`pb-40`（仅此一处） |

**复用不改**：`FMMoreMenu.tsx`、`FMClipboardBar.tsx`、`Breadcrumb.tsx`、`PackPanel.tsx`、全部 `services/*`、`utils/virtualFS.ts`、`hooks/workspaceReducer.ts`、`hooks/useAppState.tsx`、`types/workspace.ts`。**删除：无。**

---

### 3. 数据结构与接口

**不新增任何持久化 / reducer state。** 下列均为 `FileManagerPage` 组件内 `useState`（会话态，刷新即失，不进 `WorkspaceState`，不碰五套勾选）：

| 状态 | 类型 | 用途 | 是否持久化 |
|---|---|---|---|
| `menuNode` | `NodeRef \| null` | 长按 / ⓘ 当前目标 | 否 |
| `searchExpanded` | `boolean` | 搜索框展开态 | 否 |
| `multiSelectMode` | `boolean` | 是否显示勾选框（进入"选择"模式） | 否 |
| `suppressClickRef` | `useRef<boolean>` | 长按后一次性抑制 click 打开 | 否 |
| 手势轨迹 | `useRef<{x,y,t}>` | touch 起手点 / 长按定时器 | 否 |

**五套勾选隔离论证**：菜单 7 项与多选勾选全部只写 `fmSelectedNodeKeys`（key = `refToKey` 带 `modId::` 前缀）；`selectedPackIds` / `mod:${id}` / `selectedUpdateIds` / `checkedFolderKeys` 仅在「打包所选 / 检测所选 / 下载页」各自原路径写入，彼此无交叉连线。

**新增组件 Props（TypeScript 接口）**

```ts
// FMNavBar
interface FMNavBarProps {
  crumbNames: string[];                 // pathDisplayNames(path, mods)
  canGoUp: boolean;                     // path.length > 0
  onBack: () => void;                   // → navigateUp()
  onToggleSearch: () => void;
  onToggleEdit: () => void;             // 进入/退出多选模式
  onMore: () => void;                   // 打开 FMMoreMenu
  editActive: boolean;
}

// FMTaskBar
interface FMTaskBarProps {
  clipboardCount: number;
  multiSelectMode: boolean;
  onSelect: () => void; onSort: () => void; onSearch: () => void;
  onUpload: () => void; onMore: () => void; onPack: () => void;
  onPaste: () => void; onCompress: () => void;
  canPaste: boolean; canCompress: boolean;
}

// FMNodeMenu —— 与 FMNodeRow 现有 7 个回调一一对应，文案逐字不变
interface FMNodeMenuProps {
  node: VirtualNode;
  onClose: () => void;
  onCopy?/onCut?/onMove?/onCompress?/onRename?/onDelete?/onDownload?: () => void;
}

// FMNodeRow（重写）
interface FMNodeRowProps {
  node: VirtualNode;
  selected: boolean;
  multiSelectMode: boolean;
  onToggleSelect: (s: boolean) => void;
  onOpen: () => void;
  onLongPress: () => void;             // 长按 → setMenuNode
  onInfo: () => void;                  // ⓘ → setMenuNode（同一菜单）
  // 其余 7 个动作回调保留，但不再渲染行内文字按钮
}

// useFMGesture
interface FMGestureOptions {
  enabled: boolean;                     // 非编辑态 / 非搜索展开 / path.length>0
  onSwipeBack: () => void;
  onLongPress: (e: TouchEvent) => void;
}
```

类图见 `docs/class-diagram-v46.mermaid`：新增 5 个 UI 类只依赖 `VirtualNode`/`NodeRef` 与 `FMNodeRow` 既有回调；**与 `FMActions`/`FMSelection` 只有事件转发关系，无状态写入**。

---

### 4. 程序调用流程

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant G as useFMGesture
    participant P as FileManagerPage
    participant N as FMNavBar
    participant R as FMNodeRow
    participant M as FMNodeMenu
    participant T as FMTaskBar
    participant S as useAppState(既有action)

    Note over U,G: ① 左滑返回（屏幕左边缘起手）
    U->>G: touchstart(clientX≤30) + touchmove + touchend
    G->>G: ΔX≥60 ∧ |ΔY|<40 ∧ 时长≤500ms ∧ 单指 ∧ enabled
    G->>P: onSwipeBack() → navigateUp()
    P->>S: fmNavigate(path.slice(0,-1))
    S-->>P: SET_FM_NAV（会话态，returnPath 保留）

    Note over U,M: ② 长按 / ③ ⓘ（同一菜单）
    U->>R: 长按 500ms 或 点 ⓘ
    R->>G: onLongPress / 直接 onInfo
    G->>P: setMenuNode(ref)（suppressClick=true 防误开）
    P->>M: 渲染菜单（复用 7 handler）
    U->>M: 点「复制/剪切/移动/压缩/改名/下载/删除」
    M->>S: 转调既有 action（只写 fmSelectedNodeKeys）
    M->>P: onClose() → setMenuNode(null)

    Note over U,T: ④ 底部任务栏
    U->>T: 点 选择/排序/搜索/上传/更多/打包/粘贴
    T->>P: 转调 setMultiSelect/setSort/展开搜索/fileInput/FMMoreMenu/onGoPack/fmPaste

    Note over U,P: ⑤ 搜索展开
    U->>N: 点搜索图标
    N->>P: setSearchExpanded(true) → FMSearchBar 展开
    P->>P: parseIdListQuery + 250ms 防抖 selectByIds + findDeepNodeHits（原样）
```

完整时序见 `docs/sequence-diagram-v46.mermaid`。

---

### 5. 风险与降级

- **手势 vs 滚动冲突**：左滑仅当 `touchstart.clientX ≤ 30`（屏幕左边缘 30px 起手）且 touch 目标在文件列表容器内；`|ΔY| < 40` 排除竖向滚动；`passive` 监听，返回判定在 `touchend`，不 `preventDefault` 影响滚动；编辑态 / 搜索展开 / 菜单打开 / 虚拟根一律 `enabled=false`。文件名完整显示，行内无横向滚动需求，冲突面极小。
- **长按 vs 点击**：长按 500ms 定时器，`touchmove` 位移 >10px 或提前 `touchend` 即取消；触发后置 `suppressClickRef=true`，`FMNodeRow.onOpen` 首次点击被吞掉并复位，杜绝长按误打开。
- **iOS 15.4 Safari**：原生 touch 事件 + `useRef`，无新 API；SVG 内联无外部字体/图标依赖；保留左上角返回按钮作为手势失败时的**双通道兜底**。
- **双底栏遮挡**：`FMTaskBar` z-30 吸附于 TabBar(z-40) 上方，`main pb-40`；小屏（iPhone SE）真机验证末行不被遮。
- **测试 DOM 契约迁移**：`v13-fix`/`v17-json-edit` 的 `查看文件 xxx` 针对 `FileTreeExplorer`（不动，零影响）；`FMNodeRow` 保留同一 aria-label 防 v45+ 用例挂；`v40` 依赖的 `[aria-label="文件管理器"]`、`搜索模组库`、`打包所选` **文案与标签全部保留**——"打包所选"直接做成 `FMTaskBar` 图标按钮（保留 `textContent`），使 v40 零改。行内 7 按钮移入菜单后，仅极少数按文案直接点行的用例改为"先触发菜单再点文案"。
- **降级**：手势异常 → 返回栏按钮可用；菜单异常 → 保留 `FMClipboardBar` 与原选择条兜底；深度命中过多仍只显前 30 条。

---

## Part B · 任务分解

### 6. 依赖包

**零新增。** 手势用原生 `touchstart/move/end` + `useRef`；图标用内联 SVG；React 18 / TS 5 / Vite 5 / Vitest 2 / Tailwind 3 全沿用。备选（本轮否决）：`@use-gesture/react` 功能强但增大 precache 体积且需 15.4 额外验证，收益不足。

### 7. 任务列表（≤5，按依赖顺序）

**T01 · Filza 视觉地基与页面骨架**（P0，依赖：无）
文件：`src/components/workspace/FMIcons.tsx`(新)、`FMNavBar.tsx`(新)、`FMTaskBar.tsx`(新)、`src/index.css`(改)、`src/App.tsx`(改)、`FileManagerPage.tsx`(布局骨架)
交付：双底栏层级与 z-index/安全区、顶部返回栏、底部图标条、SVG 图标集；保持 v42 红线（body 无 padding-top、StatusBar 无 blur）；`pb-32→pb-40`。

**T02 · 干净文件行与操作菜单**（P0，依赖：T01）
文件：`FMNodeRow.tsx`(重写)、`FMNodeMenu.tsx`(新)、`FileManagerPage.tsx`(菜单/多选状态接线)
交付：Filza 行（蓝文件夹 SVG + 名称 + 日期/权限 + ⓘ + ›），去行内 7 文字按钮与常显勾选框；长按/ⓘ 弹同一菜单；点击分派与 7 项文案逐字不变；只写第五套勾选。

**T03 · 手势与搜索交互**（P0，依赖：T01、T02）
文件：`src/hooks/useFMGesture.ts`(新)、`FileManagerPage.tsx`、`FMSearchBar.tsx`
交付：边缘左滑返回（阈值/冲突规避/双通道兜底）、长按识别与 click 抑制、搜索折叠展开（多 ID 自动勾选 + 深度命中 + 空态文案原样）。

**T04 · 既有入口收拢与文案回归**（P1，依赖：T01、T02；可与 T03 并行）
文件：`FMMoreMenu.tsx`、`FMClipboardBar.tsx`、`Breadcrumb.tsx`、`tests/v46-filza-ui.test.tsx`(新)
交付：检测全部/所选、去重报告、批量后缀、导出清单、复制待更新ID、排序、展开折叠、清空库、打包所选、上传 zip 全部可达且按钮/结果文案逐字不变；新增 UI 测试覆盖手势/菜单/任务栏/五套隔离。

**T05 · 集成回归与真机手测**（P0，依赖：T03、T04）
文件：`FileManagerPage.tsx`(收口)、`tests/v40-workspace-settings.test.tsx`(最小断言校验)、`tests/fmActions.test.tsx`(回归确认)
交付：928+ 测试全绿、双底栏不打架验证、iOS 15.4 手测清单（左滑/长按/双底栏/安全区）。

```mermaid
graph LR
    T01[T01 视觉地基/骨架] --> T02[T02 干净行/菜单]
    T01 --> T03[T03 手势/搜索]
    T02 --> T03
    T01 --> T04[T04 入口收拢/文案]
    T02 --> T04
    T03 --> T05[T05 集成回归]
    T04 --> T05
```

### 8. 共享知识（跨文件约定）

1. **双底栏**：`FMTaskBar`=页面内 `sticky bottom-[56px+safe] z-30`，仅工作区渲染；`TabBar`=全局 `fixed bottom-0 z-40`；`main pb-40`；StatusBar 无 blur、body 无 padding-top。
2. **菜单口径**：7 项文案逐字不变；按节点过滤沿用现有规则（挂载点无改名/删除，文件无移动，复制/剪切仅非挂载点目录）；ⓘ 与长按打开同一菜单。
3. **手势阈值**：边缘起手 `clientX≤30`、`ΔX≥60`、`|ΔY|<40`、`≤500ms`、单指、列表区内、非编辑态；长按 `500ms` + 位移 `<10px` + `suppressClick` 一次性抑制。
4. **返回语义**：`navigateUp() = fmNavigate(path.slice(0,-1))`；虚拟根不可返回；`关闭浏览` 仍走 `nav.returnPath` 回原位（保留入口）。
5. **日期/权限展示**：纯视图派生，不写数据层。目录显示「文件夹 · drwxr-xr-x」，文件显示「大小 · -rw-r--r--」；真实日期数据源见待明确事项。
6. **图标**：内联 SVG（`FMIcons`），禁 emoji；Filza 蓝用 `brand` 色变量，暗色主题复用现有 `--app-*` 变量。
7. **点击分派**：`MANIFEST_BASENAME`/`JSON_BASENAME`/`isImageFile`/`isTextFile` 与 `handleOpen` 原样保留，仅换触发入口；唯一写入口仍 `writeManifest`/`writeTextFile`。
8. **五套勾选**：FM 只写 `fmSelectedNodeKeys`（`modId::` 前缀）；打包所选仅写 `selectedPackIds`，检测仅写 `selectedUpdateIds`，文件夹仅写 `checkedFolderKeys`，下载页仅写 `mod:`。
9. **零迁移**：不改 `SCHEMA_VERSION`、不加 store、不加 `LocalMod` 字段、不加持久化键。

### 9. 待明确事项（需用户 / 主理人拍板）

1. **日期/权限真实值**：`LocalMod`/`VirtualNode` 无时间戳字段且数据层不可改。架构建议「目录=类型+静态权限位、文件=大小+静态权限位、日期列显示 `—` 或省略」；若必须显示真实日期，需指定数据源（当前无可用时间字段）。
2. **顶部是否替换全局 StatusBar**：建议保留 StatusBar，Filza 返回栏作为其下第二行 sticky；若用户要纯 Filza 单栏外观，需确认是否在 FM tab 隐藏 StatusBar 的字体/主题按钮（会牺牲全局入口）。
3. **多选模式进入方式**：建议「长按菜单含『选择』+ 任务栏『选择』按钮」双进入；需确认长按是否直接进多选。
4. **左滑返回层级**：建议回**父目录**（`path.slice(0,-1)`）；回虚拟根继续用「关闭浏览」入口。
5. **"打包所选"入口位置**：建议直接放 `FMTaskBar`（保 v40 测试零改 + 文案逐字）；若坚持收进「更多」，需接受 v40 断言相应调整。
