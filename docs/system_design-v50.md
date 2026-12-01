# 星露谷模组管理 PWA — 底部固定 / 编辑器 iOS 化 / 挂载点操作修复 · 增量系统设计（v50）

> 架构师：高见远（Gao） · 基线：v49 工作树（约 1001 项测试，`FMClipboardItem.nodeId: string`，`.fm-task-bar` 为 `sticky`） · 纯前端 PWA / iOS 15.4+ Safari·WKWebView / IndexedDB
> 性质：**UI 布局层 + 编辑器组件层 + FM 数据层小范围扩展**；零新增依赖，不改 `SCHEMA_VERSION`，不改持久化磁盘格式。
> 产物：`docs/system_design-v50.md`（本文）、`docs/class-diagram-v50.mermaid`、`docs/sequence-diagram-v50.mermaid`。**只设计，不写业务代码、不提交 git。**
> 红线：既有功能 / 文案 / `aria-label` / `data-testid` 除本文明确列出的最小适配外逐字保留；约 1001 项测试须全绿。

---

## 0. 需求逐条复核（先纠正起点假设，再定设计口径）

| # | 用户诉求 | 起点假设 | 代码复核结论 | 本轮动作 |
|---|---|---|---|---|
| 1 | 图一 TabBar 固定底部 | 可能也要改 | `TabBar.tsx:34` 已是 `fixed inset-x-0 bottom-0 z-40` + `paddingBottom: env(safe-area-inset-bottom)`，按钮 `min-h-[56px]`。**已满足需求**。 | **零改动**，仅列为验收基线 |
| 2 | 图二 FM 任务栏固定底部 | `sticky` 随滚动、内容不足时留在内容流 | `index.css:214-221` 用 `sticky` + `bottom: calc(56px + safe)`；`FMTaskBar.tsx:122,152` 的 JSX className 也带字面 `sticky`。sticky 只在滚动容器生效，内容不足时确实停在设计位置之外的文档流中。 | CSS + JSX 同步改 `fixed`，两副栏（常态 7 格 / 多选 8 格）共用同一 class |
| 3 | 图三 → 图四编辑器 | 共用搜索栏，替换框常驻 | `JsonEditDialog` / `ManifestEditDialog` 共用 `EditorSearchBar` + `useTextSearch`；替换值常驻第二行输入框，`textarea` 无行号、继承字体。 | 新建共用编辑器页面组件族；`useTextSearch` **零改动**；替换改为点击按钮后弹独立输入弹窗 |
| 4 | 图五去掉 ⓘ | 删 `FMNodeRow` 的 Info 按钮即可 | `FMNodeRow.tsx:93-106` 确有 `.fm-row-info` 按钮（`aria-label=信息 X`）；菜单同时由长按（`useFMGesture`）与桌面右键（`onContextMenu`）触发。 | 删按钮 JSX，保留 `onInfo` 可选 prop 与两条既有菜单路径；列明触屏可达性影响 |
| 5 | 图五复制/剪切/移动无效 | 挂载点被过滤 | 完全属实：`FileManagerPage.tsx:322-324` `copyableItems` 过滤 `nodeId !== null`；`:460-468` `openMovePicker` 拒绝挂载点；`useAppState.tsx:1144-1146` 剪贴板要求 `nodeId` 非空字符串；`:1202` `fmMove` 拒绝挂载点。 | **采纳方案 (a)**：支持整包（挂载点）复制/剪切/移动，数据层小范围扩展 |
| 6 | 压缩包名「所选文件」→「Mods」 | 可能多选一律 Mods | `useAppState.tsx:1352-1355`：多选取 `currentDir`，虚拟根下为空，兜底 `'所选文件'`。`fmActions.test.tsx:373` 锁定 `'所选文件.zip'`，`:404` 另锁 `packSelected` 的 `'Mods.zip'`。 | **只改兜底字符串**为 `'Mods'`，保留 `currentDir` 优先级（理由见 §1.5） |

---

## Part A · 系统设计

### 1. 实现方案与选型理由

#### 1.1 底部固定：fixed 化与层级

**CSS（`src/index.css`）** — 把 `.fm-task-bar` 从 sticky 改为 fixed，并显式声明水平对齐：

```css
.fm-task-bar {
  @apply fixed inset-x-4 mx-auto flex max-w-2xl items-stretch gap-0.5 rounded-2xl border p-1.5;
  bottom: calc(56px + env(safe-area-inset-bottom));  /* TabBar 高度 + 安全区 */
  z-index: 30;                                        /* 保持测试断言，低于 TabBar z-40 */
  border-color: var(--app-border);
  background-color: var(--app-surface);
  box-shadow: 0 -6px 18px -14px rgba(15, 23, 42, 0.25);
}
```

**JSX（`FMTaskBar.tsx`）** — 两处早返回分支的 `"fm-task-bar sticky z-30"` 改为 `"fm-task-bar fixed z-30"`（或直接抽成 `const BAR_CLASS = 'fm-task-bar fixed z-30'` 供两处复用，杜绝漂移）。**7 格 / 8 格标签、`aria-label`、按钮回调、禁用 toast 逻辑一字不改。**

**层级关系（自上而下，禁止上调）**

| 层 | 组件 | 定位 / z-index |
|---|---|---|
| 顶部状态栏 | `StatusBar` | `sticky top-0 z-40` |
| 顶部导航栏 | `FMNavBar` | `sticky top-[calc(64px+safe)] z-30` |
| 文件列表 | `.fm-body` / `.fm-node-list` | 常规文档流 |
| **多选 / 常态任务栏** | `FMTaskBar` ×1（两副互斥渲染） | **`fixed bottom-[calc(56px+safe)] z-30`** |
| 全局 TabBar | `TabBar` | `fixed bottom-0 z-40`（已满足，零改动） |
| 菜单 / 模态 / 替换弹窗 | Portal | `fixed inset-0 z-50` / 替换弹窗 `z-[60]` |

- **物理不重叠**：TaskBar 的 `bottom` 恰为 TabBar 的 `min-h-[56px] + safe-area`，两栏贴合；层级上 TaskBar `z-30` < TabBar `z-40` 满足 `v47-filza-tap:257` 断言。
- **内容留白**：`App.tsx:24` 的 `main` 已有 `pb-40`（160px），大于两栏合计高度（约 56 + 60 + safe ≈ 116 + safe）。**结论：不改 `App.tsx`**，避免叠加出过大空白；真机若末行仍被遮挡，再单独给 `.fm-body` 追加 `pb-20`（列为验收项 Q1）。
- **图一结论**：TabBar 本就固定，本轮**不改代码**，只在真机清单中确认"下载页 / 工作区页均底部常驻"。

#### 1.2 编辑器：图四风格 + 替换弹窗 + iOS 键盘规避

**按钮零丢失映射**（用户要求"按钮照搬"）：

| 图三既有 | 图四目标位置 | 保留的 `data-testid` / `aria-label` |
|---|---|---|
| 标题「编辑 xxx.json」+ 右上「取消」 | 顶栏左「取消」 | `aria-label="取消编辑文件"` / `"取消编辑 manifest"` |
| 搜索框 + ↑/↓ + 计数 | 顶栏中搜索框；底栏左「上一个 / 下一个」+ 右「计数」 | `search-input` / `search-prev` / `search-next` / `search-count` 全保留 |
| 「替换为」输入框 + 替换 + 全部替换 | 底栏「替换 / 全部替换」按钮；点击弹独立输入窗 | `replace-one` / `replace-all` 按钮保留；`replace-input` 移入弹窗 |
| 底部「保存 / 取消」 | 顶栏右「存储」（可见文字按图四），保留原保存 `aria-label` | `aria-label="保存文件"` / `"保存 manifest"` **不变** |

> 图四键盘上方的 iOS 系统工具图标属于系统输入法，非本应用功能，**不照搬**；本轮只照搬可见的应用内按钮与交互形态。

**组件拆分与状态流**

```
JsonEditDialog / ManifestEditDialog（薄包装：注入差异 props）
   └── TextFileEditor（新，共用编辑器页面，唯一持有 text / error / saving / search）
         ├── EditorHeader（新）
         │     ├── 「取消」→ onCancel（aria-label 由 prop 注入）
         │     ├── EditorSearchField（新，根带 data-testid="editor-search-bar"）
         │     │     └── input[type=search] data-testid="search-input"（iOS 原生清除 ×）
         │     └── 「存储」→ handleSave（aria-label 由 prop 注入）
         ├── CodeEditorWithGutter（新）
         │     ├── pre.editor-gutter  ← useMemo 生成 "1\n2\n…\nN" 单文本节点
         │     └── textarea（保留各自 data-testid / aria-label / text-[11px] / font-family:inherit）
         ├── EditorToolBar（新，shrink-0，贴底）
         │     ├── 上一个 / 下一个（search-prev / search-next）
         │     ├── 计数（search-count）
         │     └── 替换 / 全部替换（replace-one / replace-all）→ setReplaceMode('one'|'all')
         ├── ReplaceInputDialog（新，fixed 居中 z-[60]）
         │     └── input data-testid="replace-input" + 确定 / 取消 → onReplaceOne/All(value)
         └── useTextSearch(text, textareaRef)（零改动：matches / move / replaceOne / replaceAll / countLabel）
```

- **两弹窗共用**：`JsonEditDialog` 与 `ManifestEditDialog` 各只剩约 15 行，向 `TextFileEditor` 传 `title / nodeId / initialText / readError / onCancel / onSave / cancelLabel / saveLabel / textareaTestId / hintText`。写入口仍分别是 `writeTextFile` / `writeManifest`，`WriteTextFileResult` / `WriteManifestResult` 契约不变。
- **状态归属**：`text`、`error`、`saving`、`replaceMode`、`replacement` 全部只在 `TextFileEditor` 内部；`useTextSearch` 的 `query/activeIndex` 继续由 hook 管理。取消 / 保存失败时文本保留、弹窗不关的行为逐字保留。

**行号实现与性能（推荐方案）**

1. 行号列用**一个 `<pre>` 文本节点**承载 `1\n2\n…\nN`（`useMemo([text])` 生成），而非每行一个 `<span>`：万行文本也只有 1 个 DOM 节点，避免大 JSON 卡顿。
2. textarea 设 `wrap="off"` + `overflow-x-auto`，关闭软换行，保证「逻辑行 ↔ 行号」严格 1:1。
3. gutter 与 textarea 使用**相同 `line-height` 与等宽字体**；`onScroll` 时 `gutter.scrollTop = textarea.scrollTop`（同步纵向滚动）。
4. **字体兼容技巧**：等宽字体加在**父容器** `.editor-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace }`，textarea 仍保留内联 `style.fontFamily = 'inherit'` 与 className `text-[11px]`。于是视觉是等宽（图四），且 `v32-ui:130-139` 的「不含 font-mono / text-[11px] / inherit」断言**无需改动**。

**iOS 键盘规避（推荐稳妥方案）**

1. **正文区不被顶起**：编辑器根保持 `fixed inset-0 z-50 flex h-[100dvh] flex-col`（现有 `edit-dialog-fullscreen` 契约不动）；顶栏、底栏 `shrink-0`，正文 `flex-1 min-h-0`。键盘弹出使 `100dvh` 收缩时，底栏自动贴在键盘上方，不被遮挡。
2. **替换输入不常驻**：点「替换 / 全部替换」先 `document.activeElement?.blur()` 收起当前键盘，再打开 `ReplaceInputDialog`；弹窗用 `position:fixed; inset:0; z-[60]; display:flex; align-items:center; justify-content:center`，输入行**垂直居中**而非贴底，键盘弹出后仍在可视区中部。
3. **增强（可选）**：监听 `visualViewport.resize`，把弹窗内容 `translateY` 校正到可视区中心；真机若 `100dvh` 不随键盘更新，则用 `visualViewport.height` 动态设置根容器高度作为降级。
4. **不使用** `Popover API` / `<dialog>` / `:has()`（iOS 15.4 兼容红线）；保留 `env(safe-area-inset-*)`。

#### 1.3 ⓘ 移除与菜单可达性

- 删除 `FMNodeRow.tsx:93-106` 的 `.fm-row-info` 按钮与 `InfoIcon` 引用；`onInfo` prop **保留为可选且不渲染**，`FileManagerPage.getRowCallbacks` 的 `onInfo` 回调保持不动（兼容 `v48-memo-stability` 的 mock 组件）。
- **菜单可达性保障**：① 触屏长按 500ms（`useFMGesture` → `setMenuNode`，`v46` 已有断言）；② 桌面右键 `onContextMenu`（`FMNodeRow.tsx:56-60`，已存在）。两条路径均**零改动**，菜单 7 项文案逐字不变。
- **影响（须在评审确认）**：触屏失去"单击 ⓘ 直接看操作"的显式入口。推荐默认不新增入口（避免破坏 `⋯` 菜单条目清单与文案红线）；如需补偿，见待明确项 Q4。

#### 1.4 挂载点复制 / 剪切 / 移动：采纳方案 (a)

**语义定义**（Filza 心智：勾了就能操作）：

| 操作 | 挂载点（`nodeId === null`）语义 |
|---|---|
| 复制 | 剪贴板记录 `{modId, nodeId: null}`；粘贴时把源 mod 的整个 `fileTree` 克隆进目标目录，以 `mountPointName(mod)` 统一包裹一层（多根节点时必需），源 mod 不变。 |
| 剪切 / 移动 | 先按上述把整包内容写入目标目录，成功后**删除源 mod 实体**（`REMOVE_LOCAL_MOD` + `dbService.deleteMod`），并同步清理 `selectedPackIds` 与该 mod 的持久化。 |

**数据层改动范围（尽量收敛）**

| 文件 | 改动 | 红线 / 注意 |
|---|---|---|
| `src/types/workspace.ts` | `FMClipboardItem.nodeId: string → string \| null`（注释：`null` = 挂载点） | `FMPath` / `VirtualNode` / `FMOpResult` 不变 |
| `src/hooks/useAppState.tsx` · `setFMClipboard` | 过滤条件放宽为 `modId` 非空 && (`nodeId === null` 或非空字符串)；toast 文案不变 | 原有非空字符串用例行为不变 |
| `src/hooks/useAppState.tsx` · `fmPaste` | 源解析分支：`nodeId===null` 时取 `mod.fileTree` 全体；copy 走 `cloneSubtree` 逐根克隆并包一层；cut 走删除源 mod | 现有子项路径**零改动**，逐项跳过/同名规整/事务回滚口径不变 |
| `src/hooks/useAppState.tsx` · `fmMove` | 放开 `source.nodeId === null`；整包移动复用 `isInSubtree`（同 mod 内拒绝，跨 mod 允许） | `isInSubtree` 已处理挂载点：**无需修改 virtualFS** |
| `src/hooks/useAppState.tsx` · 提交 | 新增整包 cut/move 的两阶段提交：先 `saveMods(目标)` 成功，再 `deleteMod(源)` + dispatch；任一失败零 dispatch、源保留 | 与 `commitFMMods` 单事务语义分离，避免半途状态 |
| `src/components/workspace/FileManagerPage.tsx` | `copyableItems` 去掉 `.filter(nodeId !== null)`；`canCopy = selectedRefs.length > 0`；`openMovePicker` 去掉 `nodeId===null` 拒绝；`menuHandlersFor` 的 `onCopy/onCut/onMove` 放开挂载点 | `onRename` / `onDelete` 仍禁止挂载点；`DISABLED_HINTS` 文案不改（改后不再触发） |
| `src/components/workspace/FMClipboardBar.tsx` | **不改**（只读 `items.length` 与 `mode`） | — |

**风险与缓解**

| 风险 | 缓解 |
|---|---|
| 删除源 mod 影响打包 / 更新检测 / 去重日志 | 提交时同步移除 `selectedPackIds` 并写 `persistableSelection`；`dedupeLog` / 检测结果下次检测自然刷新；不写磁盘新字段 |
| 两阶段写入中断造成半途状态 | 先写目标再删源；`deleteMod` 失败时仅提示，不回滚目标（源仍在，用户可重试），不产生数据丢失 |
| 整包 copy 后多根节点层级变化 | 统一以 `mountPointName` 包一层，`uniqueName` 防重名；解压结构与 `packTreeToZip` 的产物口径一致 |
| 子项既有路径回归 | 所有新增逻辑走 `nodeId===null` 独立分支，不改任何 `findNode/deleteNode/insertNode` 既有调用 |

#### 1.5 压缩包名口径

**推荐：只把兜底字符串 `'所选文件'` 改成 `'Mods'`，保留 `currentDir` 优先级。**

- 现状 `rawName = pseudoMods.length > 1 ? currentDir : (rootFolder || currentDir)`：虚拟根多选时 `currentDir === ''`，才走到兜底。改兜底即可精准命中用户看到的 `'所选文件.zip'`。
- 在具名目录内多选时保留真实目录名（如 `Docs.zip`），比一律 `Mods` 更符合 Filza"打包当前文件夹"心智，且不改动已有 `currentDir` 语义与 `fmActions.test.tsx:344` 等断言。
- 实现只需 `useAppState.tsx:1355` 一处：`... .trim() || 'Mods'`。若用户坚持"多选一律 Mods"，把 `:1352` 改为 `pseudoMods.length > 1 ? 'Mods' : ...`（见 Q5）。

---

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/components/ui/TextFileEditor.tsx` | 共用编辑器页面：持有 text/error/saving/replaceMode，串联顶栏 / 正文 / 底栏 / 替换弹窗 |
| `src/components/ui/EditorHeader.tsx` | 顶栏：取消 / 搜索字段 / 存储 |
| `src/components/ui/EditorSearchField.tsx` | 顶栏搜索框，根保留 `data-testid="editor-search-bar"` |
| `src/components/ui/CodeEditorWithGutter.tsx` | 行号列 + textarea + 滚动同步 |
| `src/components/ui/EditorToolBar.tsx` | 底栏：上一个 / 下一个 / 计数 / 替换 / 全部替换 |
| `src/components/ui/ReplaceInputDialog.tsx` | fixed 居中替换输入弹窗（z-[60]） |
| `tests/v50-editor-ios.test.tsx` | 新编辑器结构 / 替换弹窗 / 行号 / 两弹窗共用 |
| `tests/v50-fm-mount-ops.test.tsx` | 挂载点复制 / 剪切 / 移动 / ⓘ 移除 / 底栏 fixed |

**修改**

| 路径 | 改动 |
|---|---|
| `src/components/workspace/JsonEditDialog.tsx` | 退化为 `TextFileEditor` 薄包装，注入 json 侧 props |
| `src/components/workspace/ManifestEditDialog.tsx` | 同上，注入 manifest 侧 props |
| `src/components/workspace/FMTaskBar.tsx` | 两处 JSX `sticky` → `fixed`（或抽 `BAR_CLASS`），其余逐字不变 |
| `src/index.css` | `.fm-task-bar` 改 fixed + 水平对齐；z-index 规范注释追加 v50 条目 |
| `src/components/workspace/FMNodeRow.tsx` | 删 `.fm-row-info` 按钮与 `InfoIcon` 引用；`onInfo` 保留可选 |
| `src/components/workspace/FileManagerPage.tsx` | 复制/剪切/移动放开挂载点；`canCopy` 口径；`openMovePicker` 放开；`menuHandlersFor` 放开 |
| `src/hooks/useAppState.tsx` | 剪贴板类型放宽后的过滤、整包 paste/move 分支、两阶段提交、压缩包名兜底 |
| `src/types/workspace.ts` | `FMClipboardItem.nodeId: string \| null` |
| `tests/v32-ui.test.tsx` | 编辑器结构断言最小适配（见 §9） |
| `tests/fmActions.test.tsx` | `所选文件.zip` → `Mods.zip` 一处断言适配 |
| `tests/v46-filza-ui.test.tsx`、`tests/v47-filza-tap.test.tsx` | ⓘ 相关用例改走长按路径（见 §9） |

**复用不改（红线）**：`hooks/useTextSearch.ts`、`hooks/workspaceReducer.ts`、`hooks/useFMGesture.ts`、`utils/virtualFS.ts`、`utils/selectionKeys.ts`、`TabBar.tsx`、`App.tsx`、`StatusBar.tsx`、`Portal.tsx`、`services/*`、`vite.config.ts`、`package.json`。

---

### 3. 数据结构与接口

完整类图见 `docs/class-diagram-v50.mermaid`，摘要：

```mermaid
classDiagram
  class TextFileEditor {
    -text: string
    -error: string
    -saving: boolean
    -replaceMode: "one" | "all" | null
    -replacement: string
    -textareaRef: RefObject
    -search: TextSearchResult
    +applyReplacement(next) void
    +handleSave() Promise
    +openReplace(mode) void
  }
  class EditorHeader {
    +cancelLabel: string
    +saveLabel: string
    +saving: boolean
  }
  class EditorSearchField {
    +query: string
    +countLabel: string
    +onQueryChange(v) void
  }
  class CodeEditorWithGutter {
    +text: string
    +textareaTestId: string
    +ariaLabel: string
    +lineNumbers: string
    +syncScroll() void
  }
  class EditorToolBar {
    +countLabel: string
    +hasMatches: boolean
    +onPrev() void
    +onNext() void
    +onReplace(mode) void
  }
  class ReplaceInputDialog {
    +mode: "one" | "all"
    +onConfirm(value) void
    +onCancel() void
  }
  class useTextSearch {
    +query: string
    +matches: TextMatch[]
    +count: number
    +countLabel: string
    +move(direction) void
    +replaceOne(value) string
    +replaceAll(value) string
  }
  class JsonEditDialog {
    +props: TextFileEditorProps
  }
  class ManifestEditDialog {
    +props: TextFileEditorProps
  }
  class FMClipboardItem {
    +modId: string
    +nodeId: string | null
  }
  class FMTaskBar {
    +BAR_CLASS: string
    +multiSelectMode: boolean
  }
  class FMNodeRow {
    +onInfo?: () => void
  }
  TextFileEditor *-- EditorHeader
  TextFileEditor *-- EditorSearchField
  TextFileEditor *-- CodeEditorWithGutter
  TextFileEditor *-- EditorToolBar
  TextFileEditor *-- ReplaceInputDialog
  TextFileEditor --> useTextSearch : 复用，零改动
  JsonEditDialog --> TextFileEditor : 薄包装
  ManifestEditDialog --> TextFileEditor : 薄包装
  FMTaskBar ..> FMClipboardItem : 不改 items 结构读取
```

**关键签名（新增 / 变更）**

```ts
// TextFileEditor：两个业务弹窗共用的唯一入口
interface TextFileEditorProps {
  title: string;
  nodeId: string;
  initialText: string;
  readError?: string;
  hintText: string;                 // 各自的说明文字，逐字沿用旧文案
  cancelLabel: string;              // '取消编辑文件' | '取消编辑 manifest'
  saveLabel: string;                // '保存文件' | '保存 manifest'
  textareaTestId: string;           // 'json-textarea' | 'manifest-textarea'
  onCancel: () => void;
  onSave: (nodeId: string, text: string) => Promise<{ ok: boolean; message?: string }>;
}

// 类型放宽（唯一的数据契约改动）
interface FMClipboardItem { modId: string; nodeId: string | null; } // null = 挂载点
```

**状态字段表**

| 字段 | 位置 | 会话/持久 | 本轮改动 |
|---|---|---|---|
| `text / error / saving / replaceMode / replacement` | `TextFileEditor` useState | 会话 | ✅ 新增（从两弹窗合并为一份） |
| `query / activeIndex` | `useTextSearch` useState | 会话 | ❌ 零改动 |
| `fmClipboard.items[].nodeId` | `WorkspaceState.fmClipboard` | 会话（`enumerable:false`） | ⚠ 类型放宽为 `string \| null`，磁盘格式不变 |
| `fmSelectedNodeKeys` 等五套勾选 | `WorkspaceState` | 会话 | ❌ 零改动 |

---

### 4. 程序调用流程

**① 编辑器：搜索 → 替换弹窗 → 保存（完整版见 `docs/sequence-diagram-v50.mermaid`）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant D as Json/ManifestEditDialog
  participant E as TextFileEditor
  participant S as useTextSearch
  participant R as ReplaceInputDialog
  participant A as writeTextFile / writeManifest
  U->>D: 点击 JSON 文件
  D->>E: 注入 props（含各自 aria-label / testid）
  E->>S: useTextSearch(text, textareaRef)
  U->>E: 顶栏输入 "grass"
  E->>S: setQuery → matches / countLabel="1 / 11"
  U->>E: 底栏「下一个」
  E->>S: move(1) → textarea.setSelectionRange + revealMatch
  U->>E: 底栏「替换」
  E->>E: blur 当前焦点，setReplaceMode('one')
  E->>R: fixed 居中弹窗（z-60），replace-input 自动聚焦
  U->>R: 输入替换词 → 点「确定」
  R->>E: onConfirm(value)
  E->>S: replaceOne / replaceAll(value) → nextText
  E->>E: applyReplacement(nextText) → setText + 清 error
  R-->>E: 关闭弹窗，键盘收起，底栏仍在原位
  U->>E: 顶栏「存储」
  E->>A: onSave(nodeId, text)
  A-->>E: {ok:true} → onCancel() 关闭；{ok:false} → 保留文本与错误
```

**② 挂载点复制 / 剪切 / 粘贴**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant P as FileManagerPage
  participant H as useAppState
  participant DB as dbService
  U->>P: 勾选挂载点 [BL] Desert → 点「复制」
  P->>H: fmCopy([{modId:'m1', nodeId:null}])
  H->>H: setFMClipboard 放宽过滤 → SET_FM_CLIPBOARD
  H-->>U: toast「复制 1 项」（不再提示"请先勾选"）
  U->>P: 进入目标目录 →「粘贴到此处」
  P->>H: fmPaste({modId:'m2', nodeId:'d9'})
  H->>H: nodeId===null 分支：cloneSubtree 逐根克隆 + mountPointName 包一层
  H->>DB: saveMods(目标 mod)
  DB-->>H: ok → REPLACE_LOCAL_MODS
  Note over H: cut 模式再 deleteMod(源) + 清 selectedPackIds
```

**③ 多选态底栏固定（布局流）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant C as CSS(.fm-task-bar fixed)
  participant T as TabBar(fixed z-40)
  participant B as .fm-body
  U->>B: 滚动长文件列表
  B->>B: 列表在文档流内滚动
  Note over C: TaskBar bottom=calc(56px+safe)，脱离滚动容器，恒定贴底
  Note over T: TabBar bottom=0，两栏物理贴合不重叠
  U->>C: 点「完成」→ 退出多选
  C->>C: 同一 fixed 容器改渲染常态 7 格，位置不变
```

---

### 5. Anything UNCLEAR（待拍板，均给推荐默认值，工程师按推荐实现，不阻塞）

| # | 待明确 | 推荐默认值 | 影响 / 变更点 |
|---|---|---|---|
| Q1 | 底栏 fixed 后是否需要额外 `padding-bottom` | **不改 `App.tsx`**，沿用 `main pb-40`（160px > 两栏合计 ≈116px+safe）；真机若末行被遮挡，仅给 `.fm-body` 加 `pb-20` | 避免与 pb-40 叠加出大空白 |
| Q2 | 图一 TabBar 是否改动 | **零改动**（已 fixed bottom-0 z-40）；仅在真机清单确认两页均底部常驻 | 守红线、减少回归面 |
| Q3 | 「存储」是否改动保存按钮文案 | 可见文字按图四改「存储」，但 **`aria-label` 保持 `保存文件` / `保存 manifest` 逐字不变**；`v32/v29/v17/v12` 均按 label 点击，故不受影响 | 满足用户视觉要求 + 保测试契约 |
| Q4 | ⓘ 删除后是否需要补偿入口 | **不新增**（长按 + 桌面右键已可达）；若评审要求补偿，在 `⋯` 菜单追加「所选操作」会破坏条目清单，故默认否决 | 触屏用户失去单击入口，需在验收说明中标注 |
| Q5 | 压缩包名是否多选一律 `Mods` | **只改兜底字符串**（`'所选文件'` → `'Mods'`），保留 `currentDir` 优先级 | 精准命中虚拟根多选场景，最小改动；一律 Mods 的改法见 §1.5 末句 |
| Q6 | 整包 cut/move 是否删除源 mod 实体 | **删除**（符合 Filza"移动即源消失"心智），并同步清理 `selectedPackIds` + 持久化 | 若评审认为过重，降级为"仅支持整包 copy，cut/move 保持 toast 提示"——但会违背用户"勾了就能操作" |
| Q7 | 替换弹窗键盘仍异常时的降级 | 先按 §1.2 居中 fixed + blur + dvh；真机若失败，改用 `visualViewport.height` 动态校正；**最后手段**才 `window.prompt`（体验差，但系统级键盘最稳） | 保障"不受键盘影响"的验收底线 |

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@^18.3.1`、`vite@^5.4.10`、`vite-plugin-pwa@^0.20.5`、`tailwindcss@^3.4.14`、`vitest@^2.1.9`。行号、弹窗、fixed 定位全部用原生 DOM/CSS + 现有 `Portal` / `useTextSearch`；不引入虚拟列表、代码编辑器或弹窗库。

### 7. 任务列表（5 个，按依赖顺序）

**T01 · 基础设施与契约**（P0，依赖：无）
文件：`src/index.css`（`.fm-task-bar` fixed + z 规范注释）、`src/components/workspace/FMTaskBar.tsx`（两处 `sticky` → `fixed` / 抽 `BAR_CLASS`）、`src/types/workspace.ts`（`FMClipboardItem.nodeId` 放宽）、`package.json`（核对零新增，不改）
验收：`npm run typecheck` 通过；`v47-filza-tap:255-262` 的 `z-30` 断言仍绿；7/8 格标签、`aria-label`、禁用 toast 逐字不变。

**T02 · 编辑器共用页面与替换弹窗**（P0，依赖：T01）
文件：`src/components/ui/TextFileEditor.tsx`（新）、`EditorHeader.tsx`、`EditorSearchField.tsx`、`CodeEditorWithGutter.tsx`、`EditorToolBar.tsx`、`ReplaceInputDialog.tsx`（均新）、`src/components/workspace/JsonEditDialog.tsx`、`ManifestEditDialog.tsx`、`tests/v50-editor-ios.test.tsx`（新）、`tests/v32-ui.test.tsx`（最小适配）
验收：两弹窗同风格且按钮零丢失；顶栏取消/存储 + 搜索框、底栏上一个/下一个/计数/替换/全部替换、正文行号 1:1；点替换先收键盘再弹居中窗；`useTextSearch` 零改动；`v29/v34/v17/v12/v26` 编辑器断言全绿（按 §9 适配清单）。

**T03 · ⓘ 移除与菜单可达性**（P0，依赖：T01）
文件：`src/components/workspace/FMNodeRow.tsx`、`src/components/workspace/FMIcons.tsx`（仅核对 `InfoIcon` 其他引用后决定是否保留导出）、`tests/v46-filza-ui.test.tsx`、`tests/v47-filza-tap.test.tsx`、`tests/v48-memo-stability.test.tsx`（回归）
验收：`.fm-row-info` DOM 不存在；长按与桌面右键仍能弹「操作 X」菜单且 7 项文案逐字不变；memo 回调稳定性断言不变。

**T04 · 挂载点复制 / 剪切 / 移动**（P0，依赖：T01、T03）
文件：`src/hooks/useAppState.tsx`、`src/components/workspace/FileManagerPage.tsx`、`src/utils/virtualFS.ts`（仅核对，预期不改）、`tests/v50-fm-mount-ops.test.tsx`（新）、`tests/fmActions.test.tsx`（回归 + 新增整包用例）、`tests/v47-selection.test.tsx`（回归）
验收：勾选挂载点后 `canCopy=true`，点复制/剪切/移动不再出现"请先勾选"toast；整包 copy/cut/move 事务与 `selectedPackIds` 清理正确；子项既有路径与五套勾选零回归。

**T05 · 压缩包名 + 全量回归 + iOS 真机**（P0，依赖：T02、T04）
文件：`src/hooks/useAppState.tsx`（兜底 `'Mods'`）、`tests/fmActions.test.tsx`（1 处断言适配）、`docs/system_design-v50.md`、`docs/class-diagram-v50.mermaid`、`docs/sequence-diagram-v50.mermaid`
验收：`npm test` ≥ 1001 项全绿；`npm run build` 通过；iOS 15.4 真机清单（见 §9）逐项打勾。

```mermaid
graph LR
  T01[T01 基础设施/契约] --> T02[T02 编辑器共用页面]
  T01 --> T03[T03 ⓘ 移除/菜单可达]
  T01 --> T04[T04 挂载点复制剪切移动]
  T03 --> T04
  T02 --> T05[T05 包名/全量回归/真机]
  T04 --> T05
```

### 8. 共享知识（跨文件约定）

1. **层级常量**：StatusBar `z-40` < NavBar/TaskBar `z-30` < TabBar `z-40 fixed bottom-0` < Portal 菜单/模态 `z-50` < 替换弹窗 `z-[60]`。TaskBar `bottom = 56px + safe-area`，与 TabBar 物理贴合。
2. **编辑器唯一真值**：`text` / `replaceMode` / `replacement` 只存在 `TextFileEditor`；两业务弹窗只做 props 注入，**不得再各自持有编辑态**。
3. **搜索逻辑冻结**：`useTextSearch.ts` 零改动；任何替换流程都通过 `replaceOne/replaceAll` 返回新文本，再由 `applyReplacement` 交给受控 textarea。
4. **testid / aria-label 冻结**：`search-input / search-prev / search-next / search-count / replace-one / replace-all / replace-input / json-textarea / manifest-textarea / edit-dialog-fullscreen / 保存文件 / 保存 manifest / 取消编辑文件 / 取消编辑 manifest` 全部保留；可见「保存」改「存储」不改 label。
5. **挂载点编码**：`nodeId === null` 唯一表示挂载点，`refToKey` 用 `@root` 哨兵；剪贴板放宽后仍用同一编码，**不得新造哨兵**。
6. **事务口径**：子项操作沿用 `commitFMMods` 单事务；整包 cut/move 走"先写目标、后删源"两阶段，失败零中间 dispatch。
7. **iOS 15.4**：不用 `Popover API` / `<dialog>` / `:has()`；`env(safe-area-inset-*)`、`100dvh`、`fixed`、`overscroll-contain` 均已在 v13/v14/v34 验证。
8. **零依赖 / 零迁移**：不改 `package.json`、`SCHEMA_VERSION`、持久化白名单；`FMClipboardItem` 类型放宽不影响磁盘格式。

### 9. 测试计划

**必须不回归（现有套件主体零修改）**

| 测试文件 | 锁定内容 | 本轮处理 |
|---|---|---|
| `v10~v24`、`v26-blob-failure`、`v33-ui`、`v35-folder-expand`、`v40-workspace-settings` | 通用 UI、Blob 失败文案、文件夹联动、工作区结构 | 零改动，直接全绿 |
| `v29-ui.test.tsx`（`:233-318`） | 计数实时更新、循环定位、`setSelectionRange`、`editor-search-bar` 不含 fixed/sticky 且在 textarea 之前、保存调用 | `editor-search-bar` testid 放顶栏字段容器且 class 不含 fixed/sticky → **零改动通过** |
| `v34-ui.test.tsx`（`:158-195`）、`v17-json-edit.test.ts`、`v12-feature-ui.test.ts`、`v26-blob-failure` | 全屏 dialog、textarea testid、保存/取消 aria-label、错误保留 | props 注入保持契约 → **零改动通过** |
| `v46-filza-ui.test.tsx`、`v47-filza-tap.test.tsx`、`v48-unified-more-menu.test.tsx`、`v48-memo-stability.test.tsx` | 按钮入口、层级、手势、⋯ 菜单、勾选隔离 | 仅 ⓘ 相关用例适配（见下） |
| `fmActions.test.tsx`、`v45-compress-path.test.ts` | 子项移动/复制/剪切/粘贴事务、单包与混合压缩产物 | 子项路径零改动；1 处包名断言适配 |

**必要的最小测试适配（共 3 类）**

| 测试 | 断言变化 | 意图保持 |
|---|---|---|
| `v32-ui.test.tsx:92-125` | 「两行 flex-wrap、`replace-input` 在第二行、`space-y-2`」改为「顶栏 `editor-search-bar` 含 `search-input`；底栏 `editor-toolbar` 含 `replace-one/replace-all`；点开替换弹窗后 `replace-input` 在弹窗内」；按钮外观类断言可随新设计保留 | 仍断言 testid / 四个 aria-label / 保存按钮存在 |
| `v32-ui.test.tsx:148-217`（及同类替换用例） | 在 `change(replace-input)` 前插入 `click(replace-one)` 或 `click(replace-all)` 打开弹窗 | 替换结果、计数、`setSelectionRange`、特殊字符断言逐字不变 |
| `v46:228/247/305/470`、`v47:279-291` | 把 `byLabel('信息 X')` 点击改为长按路径（`touchstart` + `advanceTimersByTime(500)`）；`:228/247` 的存在断言改为"不存在 `信息 X`"并补一条"长按可达" | 菜单 7 项与压缩回调断言不变 |
| `fmActions.test.tsx:373` | `'所选文件.zip'` → `'Mods.zip'` | `:404` 的 `packSelected → Mods.zip` 及其他产物断言不动 |

**新增测试**

`tests/v50-editor-ios.test.tsx`：
- 两个弹窗渲染出同结构：顶栏「取消 + search-input + 存储」、正文行号与 textarea、底栏「上一个/下一个/计数/替换/全部替换」；
- 行号节点数量恒为 1（`<pre>`），行号与 `text.split('\n').length` 一致；`wrap="off"`；滚动同步被调用；
- 点「替换 / 全部替换」先 `blur()` 再挂载 `ReplaceInputDialog`，弹窗 `z-[60]` 居中；确认后调用 `replaceOne/replaceAll`，取消不改动文本；
- 键盘场景：mock `visualViewport.height` 变小时弹窗仍在可视区；保存成功关闭、失败保留文本（沿用旧断言）。

`tests/v50-fm-mount-ops.test.tsx`：
- `.fm-task-bar` className 含 `fixed` 且 `z-30`，与 TabBar `bottom-0 z-40` 层级正确；多选 / 常态两副栏均 fixed；
- 不存在 `[aria-label^="信息 "]`；长按仍弹「操作 X」；右键仍弹；
- 勾选挂载点后 `canCopy=true`，点复制/剪切/移动不出现 DISABLED_HINTS toast；
- 整包 copy → paste 生成包一层 `mountPointName` 的节点；整包 cut/move 后源 mod 被删除且 `selectedPackIds` 清理；事务失败源保留；
- 虚拟根多选压缩产物名为 `Mods.zip`，具名目录多选仍为该目录名。

**iOS 15.4 真机验收清单**：主屏启动 → 下载页 / 工作区页 TabBar 均底部常驻 → 长列表滚动时 TaskBar 恒定贴底且末行不被遮挡 → 多选态 8 格与常态 7 格位置不跳 → JSON 编辑顶栏输入 / 底栏替换弹窗弹出时键盘不遮工具条 → 保存仍写回合法 JSON → 长按文件夹弹菜单 → 勾选挂载点后复制/剪切/移动可用 → 多选压缩得到 `Mods.zip`。

### 10. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| 编辑器结构改动触发多处测试断言 | 保留全部 testid/aria-label；行号用父容器 mono 兼顾 v32 字体断言；仅 §9 列出的 4 处最小适配，禁止"顺手改断言"掩盖行为回归 |
| iOS 键盘仍遮挡底栏 | 按 Q7 三级降级：居中 fixed + blur → visualViewport 校正 → `window.prompt` 兜底 |
| fixed 任务栏遮挡末行 | 沿用 `pb-40`；真机验证后按 Q1 仅给 `.fm-body` 加 `pb-20`，不动 App |
| 整包 cut/move 删除源 mod 影响其他功能 | 严格两阶段提交 + `selectedPackIds` 同步清理；Q6 可在评审时降级为仅 copy |
| 1001 项测试因 ⓘ 删除失败 | 仅 4 类用例适配，全部改走长按路径；菜单条目与回调断言逐字保留 |

---

## 给工程师的实现顺序摘要

1. **先跑一次 `npm test` 记基线（应全绿），再动 T01。**
2. **T01**：`index.css` 改 `.fm-task-bar` 为 fixed（`bottom: calc(56px + safe)`、z-30）→ `FMTaskBar.tsx` 两处 `sticky`→`fixed` → `workspace.ts` 放宽 `FMClipboardItem.nodeId` → 回归 v47 层级断言。
3. **T02**：先建 `useTextSearch` 之上的 `TextFileEditor` 骨架（**不要碰 hook**）→ 依次接顶栏、行号正文、底栏、替换弹窗 → 两个业务弹窗改薄包装（注入各自 label/testid/文案）→ 适配 `v32-ui` 结构用例 → 回归 v29/v34/v17/v12/v26。
4. **T03**：删 `FMNodeRow` 的 ⓘ 按钮（保留 `onInfo` prop）→ 把 v46/v47 的 ⓘ 用例改走长按 → 回归菜单 7 项与 memo 稳定性。
5. **T04**：`useAppState` 放宽剪贴板过滤 → 加 `nodeId===null` 的 paste/move 分支与两阶段提交 → `FileManagerPage` 放开 `copyableItems`/`openMovePicker`/`menuHandlersFor` → 新增 v50 挂载点用例 → 回归 `fmActions` 子项路径。
6. **T05**：`useAppState:1355` 兜底改 `'Mods'` → 适配 `fmActions:373` → 全量 `npm test` + `npm run build` + iOS 真机清单，结论回填本文与两份 `.mermaid`。
7. **红线提醒**：全程不改 `useTextSearch` / reducer / `virtualFS`（预期）/`TabBar` / `App.tsx` / `package.json` / `SCHEMA_VERSION`；不改任何旧文案、aria-label（Q3 仅改可见文字）与既有 data-testid；发现冲突先回退该子步骤，不要用改断言掩盖行为回归。
