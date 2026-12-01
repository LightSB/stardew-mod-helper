# 星露谷模组管理 PWA — 批量问题修复（长按/返回/编辑器/浮层/全选/搜索/报告）· 增量系统设计（v54）

> 架构师：高见远（Gao） · 基线：v53 工作树（**1111 项 / 115 文件全绿**，本轮只做设计、零代码改动未复跑） · 纯前端 PWA / iOS 15.4+ Safari·WKWebView / IndexedDB
> 性质：**7 类交互/渲染缺陷修复**；零新增依赖，不改 `SCHEMA_VERSION`（=4），不改持久化格式，不碰五套勾选的数据层定义，不改任何既有文案 / `aria-label` / `data-testid`（仅本文 §9 明确列出的最小断言适配）。
> 产物：`docs/system_design-v54.md`（本文）、`docs/class-diagram-v54.mermaid`、`docs/sequence-diagram-v54.mermaid`。**只设计，不写业务代码、不提交 git。**
> 红线：1111 项须全绿（新增另计）；iOS 15.4 不用 Popover API / `<dialog>` / `:has()`；`FM_GESTURE` 既有 7 键逐字冻结（含 `Object.keys(...).length===7` 断言）。

---

## 0. 需求逐条复核（先复核代码事实，再定口径）

| # | 用户诉求（原文要点） | 代码复核结论（逐文件核对） | 根因判定 | 本轮动作 |
|---|---|---|---|---|
| 1 | 长按弹菜单时被选中文字、弹系统弹窗 | `useFMGesture.ts` touch 挂 `<ul {...listHandlers}>` 冒泡、无 `preventDefault`/`user-select:none`；`FMNodeRow` 名称在 `.fm-row-name`(<button> 内)；`onContextMenu` 已 `preventDefault` 但**挡不住 iOS touch callout/选区**；`.desc-scroll` 特意 `user-select:text` | iOS WKWebView 长按 `<button>` 内文本触发 `-webkit-touch-callout` + text selection；`contextmenu` 与 touch callout 不同源 | **CSS 为主**：仅 `.fm-node-list` 后代 `user-select:none` + `-webkit-touch-callout:none`；长按回调清选区；不动 `.desc-scroll` |
| 2 | 文件夹内右滑返回不生效 | `gestureEnabled`(`:655`) 下钻后 `browsing=true` 已启用；`isSwipeBack` 需 `start.x≤30, ΔX≥60, ≤500ms`；`listHandlers` **只挂 `<ul>`**，而下钻后新增 `Breadcrumb`+`FMClipboardBar` 在 `<ul>` 之外；`v46/v53` 锁定 7 常量值与 length=7 | 主因①下钻后左边缘 touch 起点落在 Breadcrumb/ClipboardBar 区域不冒泡到 `<ul>`；②阈值过严 + iOS 系统边缘手势抢占 | 监听提升到 `.fm-list-section`；**新增独立** `isSwipeBackRelaxed`（不放进 `FM_GESTURE`）；保留 `navigateUp` 与导航栏 ← 兜底 |
| 3 | 编辑器：点下一个弹键盘 / 光标对不齐 / 字很大 / 工具条与顶栏固定 | `useTextSearch.move()` `:103` 有 `textarea.focus()`；`index.css:309-311` `textarea:focus{font-size:16px!important}`；工具条在正文**下方**；`revealMatch` 实时读 computed | **一个 focus 触发三现象**：focus→弹键盘→字号跳 16px→行号(11px)与正文错位、字变大 | 去掉 `focus()`；保留 `setSelectionRange`+`revealMatch`；工具条**上移到顶栏下方**（dialog 已 fixed，天然固定） |
| 4 | 图三四角多出方块 | `PackPanel.tsx:107` 包装层 `modal-scroll`（`bg:var(--app-surface)`、无圆角），内层 `app-card`（rounded-2xl）→ 方形背景从圆角四角露出 | 容器背景叠加 | 包装层换成透明背景可滚类 `.pack-overlay-scroll`，按钮/文案/testid 零改 |
| 5 | 全选只勾 1 个、无提示 | `FileManagerPage:1273` `onSelectAll→selection.selectAll(visibleKeys)`（**第五套 node**）；搜索树勾选读 `selectedPackIds`（**第一套**，`LibrarySearch:327-330`）；口径串台 | 两套勾选口径不同 | 搜索态分流写第一套 `actions.setPackSelect(hitIds,true)` + toast；浏览态维持第五套；零串台 |
| 6 | 文件夹内搜索没反应 | `:964` `searchMode && !browsing` 才渲染搜索结果；`:1009` `!searchMode || browsing` 渲染文件列表；下钻后 `browsing=true` → 搜索被覆盖 | 渲染条件被 `browsing` 门控 | 搜索态优先：结果条件去 `!browsing`、列表条件改 `!searchMode`；path 不变 → 天然回原位 |
| 7 | 重复报告半屏、看不到退出；去常驻卡只留 ⋯ 入口 | `DedupeReportPage:119` 内容区用 `modal-scroll`（`max-h-[45vh]`）+ `flex-1` → 只占 45vh；外层无 safe-area；`FileManagerPage:937-945` 有常驻卡 | `max-h-45vh` 与 flex-1 冲突 + 无安全区 | 内容区去掉 `modal-scroll` 限高、外层 `h-[100dvh]`+safe-area；删常驻卡段，`DedupeReportPanel.tsx` 保留兼容壳、⋯ 入口保留 |

> 说明：视频/截图本架构师不可见，以上依据主理人逐帧观察 + 本人逐文件复核。凡有歧义见 §5，均给推荐默认值，不阻塞开工。

---

## Part A · 系统设计

### 1. 实现方案与选型

#### 1.1 决策 1：长按系统弹窗 —— CSS 定点禁选 + 选区清除，不做全局 `preventDefault`

| 方案 | 评价 | 采纳 |
|---|---|---|
| 全局 `user-select:none` | 误伤 `.desc-scroll`（说明区需选字）、编辑器 textarea | ❌ |
| React `onTouchStart` 里 `preventDefault()` | React 17+ 在 root 上对 touchstart/touchmove 默认 **passive**，合成事件中 `preventDefault` 无效且告警；强行原生非 passive 监听有吞滚动风险 | ❌ |
| **仅 `.fm-node-list` 后代禁选 + callout，长按回调清选区** | 选择器精确避开 `.desc-scroll`；`user-select:none` 不影响 touch 滚动/click；`onContextMenu preventDefault` 已覆盖桌面端 | ✅ |

- 追加 CSS（**只追加规则，不改既有 `.fm-row`/`.fm-node-list` 规则**）：
  ```
  .fm-node-list, .fm-node-list * { user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
  ```
- `useFMGesture` 长按 timer 回调在 `onLongPress(node)` 前加 `window.getSelection()?.removeAllRanges()`（存在性守卫），清除 iOS 已生成的蓝色选区。
- 点击/滚动/长按菜单零影响：`FMNodeRow` 的 `<button onClick>`、勾选框 `stopPropagation`、500ms 长按 timer 全部不动。

#### 1.2 决策 2：返回手势 —— 监听容器提升 + 独立放宽纯函数（7 常量冻结）

**监听提升**：`FileManagerPage` 把 `{...listHandlers}` 从 `<ul class="fm-node-list">`(`:1031`) 移到外层 `<section class="fm-list-section">`(`:1010`)。Breadcrumb / ClipboardBar / 列表 / hint 区域内的左边缘右滑都能冒泡触发；`<ul>` 去掉 spread 防双重触发。长按仍靠 `[data-fm-key]` 命中（只存在于行内），不受影响。

**阈值放宽（关键约束）**：`v46-filza-ui.test.tsx:222-226`、`v53-row-remove-swipe.test.ts:56-63` 锁定 `FM_GESTURE` 7 键的值 **且 `Object.keys(FM_GESTURE).length===7`** —— 因此**不改、不扩** `FM_GESTURE`。新建 `src/utils/fmGestureRelaxed.ts`：

| 判定 | 起手 x | ΔX | \|ΔY\| | 时长 | 方向 |
|---|---|---|---|---|---|
| 原 `isSwipeBack`（冻结） | ≤30 | ≥+60 | <40 | ≤500ms | — |
| **新 `isSwipeBackRelaxed`** | **≤45** | **≥+45** | **<40** | **≤800ms** | **ΔX>\|ΔY\|（横向主导）** |

`onTouchEnd` 判定改为 `isSwipeBack(start,end) || isSwipeBackRelaxed(start,end)`。与行移除（`ΔX≤−64`）符号天然互斥；与长按（位移≤10）、纵向滚动（`|ΔY|≥40` 不判）不冲突。iOS 系统边缘手势（x 极小处）Web 层无法根治，靠放宽起手到 45px + 导航栏 ← 兜底缓解（§5 Q5）。

#### 1.3 决策 3：编辑器四合一 —— 一处 `focus()` 是三现象总开关

- **去键盘/去放大/去错位**：删除 `move()` 中 `textarea.focus()`。DOM 的 `setSelectionRange(start,end)` 不依赖 focus 即可设置选区；不 focus → 不触发 `textarea:focus{font-size:16px}` → 字号稳定 11px → 行号列与正文行高 1:1、不再跳动。`revealMatch` **算法保留不动**（它实时读 computed，v32-ui:282 的 `scrollTop=130` 断言因此保持绿）。
- **顶部固定布局**：`TextFileEditor` 把 `<EditorToolBar>` 从 `CodeEditorWithGutter` **下方上移到 `EditorHeader` 之后、正文之前**。整个 dialog 已是 `fixed inset-0 flex-col`，顶栏与工具条均为 `shrink-0`，天然不随正文滚动、不被键盘挤走（键盘只遮底部，顶部始终可见可点）。吻合用户"做不到 Filza 贴键盘就统一移到顶部"的明确选择。
- **数据流不变**：`TextFileEditor` 持有 `search=useTextSearch(text,textareaRef)` → 分发给 `EditorHeader`(query/countLabel)、`EditorToolBar`(countLabel/hasQuery/hasMatches/callbacks)、`CodeEditorWithGutter`。无新增 props / state。
- **既有契约零改**：`edit-dialog-fullscreen`/`editor-search-bar`/`search-input`/`editor-toolbar`/`search-prev`/`search-next`/`search-count`/`replace-one`/`replace-all`/`json-textarea`/`manifest-textarea` 与全部 aria-label 逐字保留；v50 测试只校验 `toolbar.contains(id)`（`:102-108`），不校验 DOM 顺序 → 上移零影响。v32-ui:250 `expect(focus).toHaveBeenCalled()` 是**唯一必须最小适配**的断言（改 `not.toHaveBeenCalled()`，见 §9）。

#### 1.4 决策 4：图三四角 —— 换掉带背景的包装层

`PackPanel.tsx:107` `<div className="modal-scroll w-full max-w-md">{panel}</div>` → `<div className="pack-overlay-scroll w-full max-w-md">{panel}</div>`；追加 CSS `.pack-overlay-scroll{max-height:80vh;overflow-y:auto;background:transparent;}`。露出四角的方形背景消失，只剩 `app-card` 一张圆角卡片。内层 `section`、全部按钮/文案/`aria-label="打包所选浮层"`/`aria-label="关闭打包浮层"` 零改。

#### 1.5 决策 5：全选分流 —— 搜索态第一套 + 提示，浏览态第五套，零串台

- `FMTaskBar.onSelectAll`（`:1273`）按场景分流：
  - **浏览态**（`!searchMode`）：维持 `selection.selectAll(visibleKeys)`（第五套 node，零改）。
  - **搜索态**（`searchMode`）：用**与 `LibrarySearch` 完全同口径**的纯函数算命中模组 id（FM 页新增 `const searchHitIds = useMemo(...)`：`parseIdListQuery(query)` 命中走 `searchLibraryByIds(mods,ids)`，否则 `searchLibrary(mods,{query})`，再 `map(h=>h.id)` 且经 `mods` map 过滤仅保留存在的真实本地模组 → 与 `LibrarySearch:311-317` 的 `byId.get(hit.id)` 口径一致），调 `actions.setPackSelect(searchHitIds, true)`，并 `pushToast('已勾选 N 个模组：A、B、C')`（数量 + 前 3 个名称，见 §5 Q1）。
- **零串台**：搜索态只调 `setPackSelect`（写 `selectedPackIds`），**绝不**经 `selection.set/selectAll`（它们走 node 作用域、受 `activeScope` 守卫会写第五套）。`useUnifiedSelection.ts`、`workspaceReducer`、五套勾选定义全部零改。
- `LibrarySearch.tsx` 树里的 `checkedModIds=selectedPackIds`（`:327-330`）因此立即显示 N 个勾中，用户"勾了 1 个"消失。
- `onInvert`（反选）同样按场景分流（搜索态对第一套做差集），见 §5 Q10；浏览态零改。

#### 1.6 决策 6：搜索任意层级可用 —— 渲染条件去 `browsing` 门控

- `:964` `searchMode && !browsing` → `searchMode`；`:1009` `!searchMode || browsing` → `!searchMode`。
- 搜索结果（`LibrarySearch` + `deepHits`）在任意层级输入即显示；`findDeepNodeHits` / `searchLibrary` 均为**全库**搜索、不依赖当前 path，天然满足。
- **回原位**：搜索期间不修改 `nav.path`；清空 query 即回到当前浏览目录 → v15/v45 的 `handleCloseBrowse`/`returnPath` 逻辑零改仍绿。
- 点击命中后的体验：推荐"导航即退出搜索"（`handleDeepHit`/`onOpenMod` 导航同时 `actions.setLibraryQuery('')`），否则搜索态优先会遮住刚定位的目录（§5 Q3 待拍板，默认采用）。

#### 1.7 决策 7：重复报告 —— 真全屏 + 去常驻卡 + 兼容壳

- `DedupeReportPage`：内容区 `:119` 的 `modal-scroll`(max-h-45vh) 改为 `min-h-0 flex-1 overflow-y-auto overscroll-contain`（不限高）；外层 `:77` 加 `h-[100dvh]` 与 safe-area（`paddingTop/Bottom: env(safe-area-inset-*)` via inline style，与编辑器同款写法）；header `shrink-0` 保持，返回按钮恒定可见；z-[60] 不改。aria / 文案 / 按钮零改。
- 去常驻卡：删除 `FileManagerPage.tsx:937-945` 的 `DedupeReportPanel` 常驻区整段（含 wrapper）与 `:79` 的 import；`DedupeReportPanel.tsx` **文件与 props 零改保留为兼容壳**（v44/v45/v47/v52 直接挂载测试不回归）；`FMMoreMenu` 的 `[role=menuitem][aria-label="重复报告"]` 入口保留（菜单内详情展示属"更多操作里"，保留）。

#### 1.8 组件结构图

```
FileManagerPage
 ├─ FMNavBar（← 返回兜底，零改）
 ├─ section.fm-list-section  ← 【v54】{...listHandlers} 上移到这里（原在 ul）
 │    ├─ Breadcrumb / FMClipboardBar（下钻后出现，现也能接收右滑）
 │    └─ ul.fm-node-list → FMNodeRow（CSS 禁选 + callout）
 ├─ useFMGesture ← isSwipeBack || isSwipeBackRelaxed（新纯函数，7 常量冻结）
 │                 长按回调 removeAllRanges()
 ├─ LibrarySearch（搜索态命中树，读 selectedPackIds）
 ├─ searchHitIds useMemo → actions.setPackSelect + pushToast（搜索态全选）
 ├─ DedupeReportPage（真全屏；常驻卡已删，⋯ 入口保留）
 └─ PackPanel overlay → .pack-overlay-scroll（透明背景）
TextFileEditor
 ├─ EditorHeader（顶栏固定）
 ├─ EditorToolBar（【v54】上移到顶栏下，固定）
 ├─ CodeEditorWithGutter（flex-1，行号 1:1）
 └─ useTextSearch.move() 去掉 focus()
```

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/utils/fmGestureRelaxed.ts` | `FM_GESTURE_RELAXED` 常量 + 纯函数 `isSwipeBackRelaxed`（独立于冻结的 `FM_GESTURE`） |
| `tests/v54-gesture.test.ts` | 放宽阈值边界 + 与左滑移除/长按/滚动互斥 + 7 常量冻结断言 |
| `tests/v54-editor.test.tsx` | `move` 不 focus、工具条 DOM 顺序、既有 testid/aria 冻结、CSS 禁选契约 |
| `tests/v54-search-selection.test.tsx` | 搜索态全选写第一套 + toast、浏览态第五套零改、任意层级搜索渲染、回原位 |
| `tests/v54-report-pack.test.tsx` | 报告真全屏（源码断言无限高/有 safe-area）、常驻卡 0 份、⋯ 入口保留、浮层透明背景 |
| `docs/class-diagram-v54.mermaid` / `docs/sequence-diagram-v54.mermaid` | 配套图 |

**修改**

| 路径 | 改动 | 红线 / 注意 |
|---|---|---|
| `src/index.css` | **追加** 2 条：`.fm-node-list, .fm-node-list *` 禁选/callout；`.pack-overlay-scroll` 透明可滚 | 不改既有 `.fm-row`/`.fm-node-list`/`.desc-scroll`/`textarea:focus` 规则（v32:84-91 断言零改） |
| `src/hooks/useFMGesture.ts` | 导入 `isSwipeBackRelaxed`；`onTouchEnd` 组合判定；长按回调 `removeAllRanges()` | **7 键冻字不动、不加第 8 键**；`isRowRemoveSwipe`/suppressClick/长按逻辑零改 |
| `src/components/workspace/FileManagerPage.tsx` | `{...listHandlers}` 上移 section；`searchHitIds`+全选/反选分流+toast；搜索渲染条件；删常驻卡段与 import；`handleDeepHit`/`onOpenMod` 导航清 query（Q3） | 五套勾选定义、菜单 7 项、`FMTaskBar` 格数、`handleDelete`/`handleRemoveMod`、全部 testid/aria 零改 |
| `src/hooks/useTextSearch.ts` | `move()` 删 `textarea.focus()`（1 行） | `findTextMatches`/`revealMatch`/`replaceOne`/`replaceAll`/`countLabel` 零改；v32:282 断言保持绿 |
| `src/components/ui/TextFileEditor.tsx` | `<EditorToolBar>` 上移到 header 之后 | 其余布局/props/state 零改 |
| `src/components/workspace/PackPanel.tsx` | overlay 包装层 className → `pack-overlay-scroll` | 内层 section、按钮、文案、aria 零改 |
| `src/components/workspace/DedupeReportPage.tsx` | 内容区去 `modal-scroll`；外层加 `h-[100dvh]`+safe-area | 全部 aria/文案/按钮/分组逻辑零改 |
| `src/components/workspace/LibrarySearch.tsx` | **核对零改**（命中口径被 FM 复用，自身不动） | 红线 |
| `src/hooks/useUnifiedSelection.ts` / `src/hooks/workspaceReducer.ts` / `src/components/workspace/FMMoreMenu.tsx` | **核对零改** | 红线（勾选门面/reducer/⋯ 入口） |
| `index.html` / `package.json` / `vite.config.ts` / `src/config/index.ts` | **核对零改**（viewport 已有 `maximum-scale=1,user-scalable=no,viewport-fit=cover`；零新增依赖） | 红线 |

### 3. 数据结构与接口

完整类图见 `docs/class-diagram-v54.mermaid`，摘要：

```mermaid
classDiagram
  class FM_GESTURE {
    +edgeStartX: number = 30
    +minDeltaX: number = 60
    +maxDeltaY: number = 40
    +maxDurationMs: number = 500
    +longPressMs: number = 500
    +longPressMoveTolerance: number = 10
    +rowRemoveMinDeltaX: number = 64
    +note: "7 键逐字冻结"
  }
  class FM_GESTURE_RELAXED {
    +edgeStartX: number = 45
    +minDeltaX: number = 45
    +maxDeltaY: number = 40
    +maxDurationMs: number = 800
    +note: "独立对象，不进 FM_GESTURE"
  }
  class fmLegacySwipe {
    +isSwipeBack(start, end) boolean
    +isRowRemoveSwipe(start, end) boolean
  }
  class fmGestureRelaxed {
    +isSwipeBackRelaxed(start, end) boolean
    +note: "ΔX>abs(ΔY) 横向主导"
  }
  class useFMGesture {
    +listHandlers: FMGestureHandlers
    +onTouchEnd() "isSwipeBack || relaxed"
    +note: "长按清 getSelection"
  }
  class useTextSearch {
    +move(direction) void
    +note: "删 focus()；setSelectionRange+revealMatch 保留"
  }
  class TextFileEditor {
    +header: EditorHeader
    +toolbar: EditorToolBar
    +editor: CodeEditorWithGutter
    +note: "toolbar 上移 header 之后"
  }
  class FileManagerPage {
    +searchHitIds: string[]
    +onSelectAll() void
    +searchMode: boolean
    +browsing: boolean
    +note: "搜索态写第一套；浏览态第五套"
  }
  class DedupeReportPage {
    +onClose() void
    +note: "去 max-h-45vh + safe-area 真全屏"
  }
  class PackPanel {
    +overlay: boolean
    +note: "wrapper 用 pack-overlay-scroll"
  }
  FM_GESTURE <.. fmLegacySwipe : 阈值来源
  FM_GESTURE_RELAXED <.. fmGestureRelaxed : 阈值来源
  useFMGesture --> fmLegacySwipe : isSwipeBack
  useFMGesture --> fmGestureRelaxed : 组合判定
  FileManagerPage --> useFMGesture : listHandlers 挂 section
  FileManagerPage --> useTextSearch : 间接(编辑器)
  TextFileEditor --> useTextSearch : move 无 focus
  FileManagerPage --> DedupeReportPage : ⋯ 入口唯一
  FileManagerPage --> PackPanel : overlay
```

**关键签名（新增 / 变更）**

```ts
// src/utils/fmGestureRelaxed.ts
export const FM_GESTURE_RELAXED = { edgeStartX:45, minDeltaX:45, maxDeltaY:40, maxDurationMs:800 } as const;
export function isSwipeBackRelaxed(start: TouchPoint, end: TouchPoint): boolean; // import type from useFMGesture

// src/hooks/useFMGesture.ts —— 仅 onTouchEnd 判定变更
if (isSwipeBack(start,end) || isSwipeBackRelaxed(start,end)) callbacksRef.current.onSwipeBack();

// src/hooks/useTextSearch.ts —— move() 内删除一行
// textarea.focus();  ← 删除；setSelectionRange / revealMatch 保留

// src/components/workspace/FileManagerPage.tsx
const searchHitIds: string[];                     // useMemo，与 LibrarySearch 同口径、仅真实本地模组
const handleSelectAll = (): void => {
  if (searchMode) { actions.setPackSelect(searchHitIds, true); pushToast(`已勾选 ${searchHitIds.length} 个模组：${names3}`); }
  else selection.selectAll(visibleKeys);           // 浏览态零改
};
```

**状态字段表**

| 字段 | 位置 | 会话/持久 | 本轮改动 |
|---|---|---|---|
| `FM_GESTURE`（7 键） | `useFMGesture` | 常量 | ❌ 冻结（含 length===7） |
| `FM_GESTURE_RELAXED` | `fmGestureRelaxed.ts` | 常量 | ✅ 新增独立对象 |
| `selectedPackIds`（第一套） | `WorkspaceState` | 持久 meta | ✅ 搜索态全选中由 `setPackSelect` 写；格式零改 |
| `fmSelectedNodeKeys`（第五套） | `WorkspaceState` | 会话 | ❌ 浏览态全选语义零改；搜索态不写 |
| `nav.path` / `returnPath` | `WorkspaceState` | 会话 | ❌ 零改（搜索不改 path → 回原位） |
| `query` / `librarySearch.query` | `WorkspaceState` | 会话 | ⚠️ 仅"导航即退出搜索"时清空（Q3） |
| `SCHEMA_VERSION` / 其它四套勾选 | meta / state | 持久/会话 | ❌ 全冻结 |

### 4. 程序调用流程

完整序列见 `docs/sequence-diagram-v54.mermaid`，关键流程：

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant P as FileManagerPage
  participant G as useFMGesture
  participant N as FMNodeRow
  participant E as TextFileEditor
  participant S as useTextSearch

  Note over U,N: ① 长按禁系统弹窗
  U->>N: 文件夹行长按
  N->>G: touch 冒泡(命中 data-fm-key)
  G->>G: 500ms timer → getSelection().removeAllRanges()
  G->>P: onLongPress(node) → 自定义菜单
  Note right: CSS user-select:none + callout:none 已阻断系统菜单

  Note over U,G: ② 下钻后右滑返回
  U->>P: Breadcrumb 区域左边缘右滑(ΔX=50,700ms)
  P->>G: section 容器接收 touch 冒泡
  G->>G: isSwipeBack=false / isSwipeBackRelaxed=true
  G->>P: onSwipeBack → navigateUp → fmNavigate(path-1)

  Note over U,S: ③ 编辑器点下一个
  U->>E: 点工具栏「下一个」
  E->>S: move(1)
  S->>S: setActiveIndex / setSelectionRange / revealMatch(无 focus)
  Note right: 键盘不弹、字号不跳 16px、行号对齐；顶部工具条固定可见

  Note over U,P: ④ 搜索态全选
  U->>P: 输入关键词(搜索态) → 点「全选」
  P->>P: searchHitIds = 命中模组 id
  P->>P: actions.setPackSelect(hitIds, true) [第一套]
  P->>U: toast「已勾选 N 个模组：A、B、C」
```

### 5. Anything UNCLEAR（待拍板，均给推荐默认值，按推荐实现不阻塞）

| # | 待明确 | 推荐默认值 | 影响 / 变更点 |
|---|---|---|---|
| Q1 | 全选 toast 是否列名称 | **数量 + 前 3 个名称**（超 3 个用「…」） | 只影响 toast 文案，新增断言按此 |
| Q2 | 搜索态下浏览列表是否仍显示 | **隐藏，搜索结果独占**（`!searchMode` 才渲染列表） | 用户"搜索没反应"要结果明确；回原位靠 path 不变 |
| Q3 | 点击搜索命中后是否自动退出搜索态 | **是**（导航同时 `setLibraryQuery('')`） | 否则搜索态优先会遮住定位目录；需监控 v15/v45/v51 命中导航测试 |
| Q4 | 长按是否加原生非 passive `preventDefault` | **不加**，CSS + 清选区已足，避免吞滚动 | iOS 真机若仍弹，再评估（不阻塞本轮） |
| Q5 | 系统边缘手势抢占能否根治 | **Web 层不能**，靠放宽起手 x≤45 + 导航栏 ← 兜底 | 真机清单重点验证；WKWebView 原生配置不在本仓 |
| Q6 | 主动点正文编辑时 iOS 强制 16px 放大 | **接受**（iOS 必要之恶，此时本就要弹键盘）；仅搜索定位态不放大 | v32 `textarea:focus` 规则零改；行号错位在搜索定位态已消除 |
| Q7 | 当前匹配是否需要可见高亮 overlay | **一期不做**（选区设置保留，聚焦时可见） | 零新增依赖下 overlay 复杂；如强需求另立需求 |
| Q8 | 工具条贴键盘 vs 顶部固定 | **顶部固定**（用户已明确二选一接受后者） | 上移 DOM，无需 visualViewport 联动 |
| Q9 | 浮层限高 | **80vh** | 超高内容可滚，四角干净 |
| Q10 | 搜索态「反选」是否分流 | **是**，按第一套做差集；浏览态零改 | 与全选口径一致，避免再次串台 |

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@^18.3.1`、`react-dom@^18.3.1`、`vite@^5.4.10`、`vite-plugin-pwa@^0.20.5`、`tailwindcss@^3.4.14`、`vitest@^2.1.9`。`isSwipeBackRelaxed` 复用 `useFMGesture.ts` 导出的 `TouchPoint` 类型；**不引入** 手势库 / 弹窗库 / 高亮库。`window.getSelection()` 为平台 API 并作存在性守卫。

### 7. 任务列表（5 个，按依赖顺序；T05 为集成回归枢纽）

**T01 · 共享基座：样式契约 + 放宽手势工具 + 零依赖核对**（P0，依赖：无）
文件：`src/index.css`（追加 2 条）、`src/utils/fmGestureRelaxed.ts`（新）、`index.html`（核对零改）、`package.json`（核对零依赖）、`tests/v54-gesture.test.ts`（阈值部分）
验收：`.fm-node-list` 禁选/callout 与 `.pack-overlay-scroll` 规则就位且 `.desc-scroll`/`textarea:focus` 规则零改（v32:84-91 绿）；`isSwipeBackRelaxed` 边界（45/46、44/45、|ΔY|、801ms、横向主导）全绿；`FM_GESTURE` 7 键与 length===7 断言（v46:222-226 / v53:56-63）零改通过；typecheck 通过。

**T02 · 长按与返回手势修复**（P0，依赖：T01）
文件：`src/hooks/useFMGesture.ts`（组合判定 + 清选区）、`src/components/workspace/FileManagerPage.tsx`（`{...listHandlers}` 上移 section / `<ul>` 去 spread）、`src/components/workspace/FMNodeRow.tsx`（核对零改）、`tests/v54-gesture.test.ts`（补互斥）
验收：下钻后 Breadcrumb 区右滑返回；放宽档命中、原档仍绿；与行移除(ΔX≤−64)/长按(≤10px)/纵向滚动(≥40px)零串台；v46-filza-ui / v47-filza-tap / v48-memo-stability / v53-row-remove-swipe / v53-row-remove-ui 零改通过；未传新逻辑时 DOM/testid 逐字不变。

**T03 · 编辑器四合一**（P0，依赖：T01）
文件：`src/hooks/useTextSearch.ts`（删 focus）、`src/components/ui/TextFileEditor.tsx`（工具条上移）、`src/components/ui/CodeEditorWithGutter.tsx`（核对零改）、`src/components/ui/EditorHeader.tsx` / `EditorToolBar.tsx` / `EditorSearchField.tsx`（核对零改）、`tests/v54-editor.test.tsx`
验收：点「下一个」不 focus、键盘不弹；`setSelectionRange` 与 `revealMatch` 仍调用（v32:249/278/282 除 focus 断言外全绿）；工具条在 header 之后、正文之前且全部 testid/aria 保留（v50:91-109 / v32 零改）；替换弹窗 blur/visualViewport（v50:139-191）零改；唯一适配 v32:250 → `not.toHaveBeenCalled()`。

**T04 · 搜索 / 全选 / 报告 / 浮层正确性**（P0，依赖：T01）
文件：`src/components/workspace/FileManagerPage.tsx`（`searchHitIds`、全选/反选分流、搜索渲染条件、删常驻卡与 import、Q3 导航清 query）、`src/components/workspace/DedupeReportPage.tsx`（真全屏）、`src/components/workspace/PackPanel.tsx`（透明包装层）、`src/components/workspace/LibrarySearch.tsx` / `src/hooks/useUnifiedSelection.ts` / `src/components/workspace/FMMoreMenu.tsx`（核对零改）、`tests/v54-search-selection.test.tsx`、`tests/v54-report-pack.test.tsx`
验收：搜索态全选写 `selectedPackIds`+toast、浏览态仍第五套、零串台；任意层级搜索可见、回原位零回归；报告页无限高/safe-area/返回可见、常驻卡 0 份、⋯ 入口保留；浮层四角干净。v20/v21/v23/v25/v33/v46/v47/v48 勾选联动、v15/v45 回原位、v44/v52 报告语义按 §9 适配后全绿。

**T05 · 全量回归 + 文档 + 真机清单**（P0，依赖：T02, T03, T04）
文件：`docs/system_design-v54.md`、`docs/class-diagram-v54.mermaid`、`docs/sequence-diagram-v54.mermaid`、`tests/v4-db.test.ts`（零改核对）、`package.json`/`vite.config.ts`/`src/config/index.ts`（零改核对）
验收：`npm test` ≥ 1111 项全绿（新增另计）、`npm run typecheck` + `npm run build` 通过；§9 适配清单逐条打勾；iOS 15.4 真机清单通过；零新增依赖 / 零持久化格式 / 7 常量冻结。

```mermaid
graph LR
  T01[T01 共享基座] --> T02[T02 长按+返回手势]
  T01 --> T03[T03 编辑器四合一]
  T01 --> T04[T04 搜索/全选/报告/浮层]
  T02 --> T05[T05 全量回归+文档]
  T03 --> T05
  T04 --> T05
  T01 -.纯函数/样式契约.-> T05
```

> 并行提示：T02 与 T04 都改 `FileManagerPage.tsx` 的**不同段落**（T02 手势接线 / T04 搜索+全选+报告），落地时按顺序串行合入该文件，其余文件互不重叠。

### 8. 共享知识（跨文件约定）

1. **7 常量冻结**：`FM_GESTURE` 既有 7 键值与 `Object.keys().length===7` 是硬约束；放宽阈值一律放独立 `FM_GESTURE_RELAXED`，禁止往 `FM_GESTURE` 加键。
2. **CSS 精确作用域**：禁选规则只在 `.fm-node-list` 后代；`.desc-scroll`(user-select:text)、`textarea:focus`(16px) 两条既有规则逐字保留（v32 源码断言）。
3. **focus 是编辑器总开关**：本轮"弹键盘/字变大/行号错位"三现象同源于 `move()` 的 `focus()`；删它即同时消解，`revealMatch`/`setSelectionRange` 算法不动（v32:282 保持绿）。
4. **五套勾选零串台**：搜索态全选/反选只写 `selectedPackIds`（第一套）经 `actions.setPackSelect`；浏览态仍第五套经 `selection.*`；`useUnifiedSelection` 的 `activeScope` 守卫不可绕过或改写。
5. **搜索口径唯一来源**：`parseIdListQuery` + `searchLibrary`/`searchLibraryByIds`（`utils/librarySearch.ts`）+ `mods` map 过滤，FM 全选与 LibrarySearch 树必须同口径，否则"勾的不是看到的"。
6. **搜索不碰 path**：搜索态切换不改 `nav.path`/`returnPath`，回原位天然成立；若采用 Q3，清空的是 query 而非 path。
7. **兼容壳纪律**：`DedupeReportPanel.tsx` 保留为零改兼容壳；常驻卡只删宿主渲染段，不删文件/props；`FMMoreMenu` ⋯ 入口是唯一打开方式。
8. **可选/条件兼容**：本轮不新增任何组件的必需 props；新增 CSS 类独立追加；未触发场景的 DOM / aria-label / data-testid 逐字不变。
9. **禁止掩盖回归**：§9 之外的旧断言失败先回退对应子步骤并复核本文，不得改断言掩盖真实行为回退。

### 9. 测试计划

**必须保持绿（零修改，覆盖 1111 项主体）**

| 测试文件 | 锁定内容 | 本轮处理 |
|---|---|---|
| `v4-db.test.ts` | dbService / Blob / SCHEMA_VERSION=4 | 全零改 → 绿 |
| `v46-filza-ui.test.tsx:208-226` | `isSwipeBack` 边界 + 7 常量值 + length | 冻结 → 绿 |
| `v53-row-remove-swipe.test.ts:26-63` | 行移除阈值 + 7 常量 | 冻结 → 绿 |
| `v48-memo-stability` / `v47-filza-tap` / `v50-fm-mount-ops` / `v51-fm-archive-ui` | 长按菜单 / 吞 click / memo / 合成目录 | 手势逻辑兼容 → 绿（报告常驻断言见适配 A2） |
| `v32-ui.test.tsx:80-91,144-228,254-283` | iOS 16px CSS 规则 / 字体契约 / 替换 / revealMatch scrollTop=130 | CSS 与算法不动 → 绿（focus 断言见 A1） |
| `v50-editor-ios.test.tsx` 全系 | 顶栏/行号/底栏/testid/替换 blur/visualViewport | DOM 顺序不影响 `contains` → 绿 |
| `v20/v21/v23/v25/v33/v46/v47/v48` 勾选联动 | 五套勾选写入 | 搜索态分流仅 searchMode=true 生效 → 绿 |
| `v15/v45` 回原位 + `v44-dedupe-log` | returnPath / 兼容壳挂载 | path 零改 / 壳零改 → 绿 |

**预期最小适配（逐条；只允许改下列断言，其余失败视为回归）**

| # | 测试文件:行 | 风险点 | 允许的最小适配 |
|---|---|---|---|
| A1 | `tests/v32-ui.test.tsx:250` | `expect(focus).toHaveBeenCalled()` 因删 focus 失败 | 改为 `expect(focus).not.toHaveBeenCalled()`；`setSelection`/`scrollTop` 断言（249/251/282）**零改** |
| A2 | `tests/v52-dedupe-page.test.tsx:152-155,177-182,186-202` | 常驻卡已删，「常驻卡恰好 1 份」「展开重复报告打开页面」失败 | 152-155 改为断言常驻卡 0 份 + ⋯ 菜单入口存在；177-182/186-202 的打开方式由「展开重复报告」改为 ⋯ `[role=menuitem][aria-label="重复报告"]`；分组/序号/语义断言逐字保留 |
| A3 | `tests/v47-filza-tap.test.tsx:224-241` | 报告常驻 1 份断言因删卡失败 | `[aria-label="重复报告"]` 期望由 1 改为 0；其余「无双份 / 模态开关」语义保留 |
| A4 | 命中导航类（v15/v45/v51，若断言 query 保持） | 若采用 Q3「导航清 query」 | 仅在与命中导航直接相关的用例追加 `setLibraryQuery('')` 期望；`fmNavigate` 断言零改。若不采用 Q3 则无适配 |

> A1–A4 之外任何失败都视为真实回归，先回退对应子步骤。A2/A3 是本轮适配重点（去常驻卡是用户明确要求）。

**新增测试（要点）**

- `tests/v54-gesture.test.ts`：① `isSwipeBackRelaxed` 起手 45/46、ΔX 44/45、|ΔY| 39/40、799/801ms、ΔX≤|ΔY| 为 false；② 与 `isRowRemoveSwipe` 符号互斥、与 `isSwipeBack` 旧边界逐字不变；③ `FM_GESTURE` 7 键 + length===7。
- `tests/v54-editor.test.tsx`：① 点 `search-next` 后 `focus` spy 未被调用、`setSelectionRange` 被调用；② `editor-toolbar` 在 `editor-search-bar` 之后、`json-textarea` 之前（DOM 顺序）；③ 全部 testid/aria 冻结清单存在；④ 源码断言 `index.css` 禁选规则与 `.desc-scroll`/`textarea:focus` 共存。
- `tests/v54-search-selection.test.tsx`：① 搜索态点全选 → `setPackSelect(hitIds,true)` 调用且 hitIds 为命中真实模组、toast 含数量；② 浏览态点全选仍 `selection.selectAll(visibleKeys)`、无 `setPackSelect`；③ 搜索态反选差集（Q10）；④ 在 `browsing=true` 下输入 query 仍渲染搜索树、不渲染文件列表；⑤ 清空 query 回原 `nav.path`；⑥ 未命中文件夹不写勾选。
- `tests/v54-report-pack.test.tsx`：① 报告内容区 className 不含 `modal-scroll`/`max-h-[45vh]`、外层含 `h-[100dvh]` 与 safe-area；② 常驻卡 0 份、⋯ 菜单入口 1 个、返回按钮 aria 存在；③ 浮层 wrapper 用 `pack-overlay-scroll` 且 CSS `background:transparent`，按钮/文案/aria 冻结。

**iOS 15.4 真机验收清单**：长按文件夹行只弹自定义菜单、无蓝色选区/系统弹窗；说明区 `.desc-scroll` 仍可选字；文件夹内 Breadcrumb 区右滑返回、行左滑移除仍互斥、纵向滚动正常；编辑器点「下一个」不弹键盘、行号与正文对齐、字不放大、顶栏与工具条固定可见；主动点正文编辑时键盘弹出属预期；搜索态下钻后输入关键词即出结果、全选勾中全部命中并有 toast；重复报告全屏、返回按钮可见；打包浮层四角干净；离线启动与五套勾选/打包勾选与修复前一致。

### 10. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| 放宽返回阈值误吞斜向/横向操作 | `ΔX>\|ΔY\|` 横向主导 + `\|ΔY\|<40`；与行移除符号相反；四组互斥用例锁死 |
| iOS 系统边缘手势仍抢占最边缘 | 起手放宽到 45px 让用户不必贴边 + 导航栏 ← 兜底（Q5，Web 层无法根治） |
| 禁选 CSS 误伤说明区选字 | 选择器严格限定 `.fm-node-list` 后代；`.desc-scroll` 源码断言零改 |
| 工具条上移破坏既有 DOM 断言 | v50 仅 `contains` 校验、v32 仅 spy 校验；逐一核对后仅 A1 需适配 |
| 搜索态全选串台第五套 | 只调 `setPackSelect`，绝不走 `selection.*`；零串台用例锁死 |
| 搜索态优先导致定位后看不到目录 | Q3「导航即退出搜索」；若用户否决则保留搜索态优先并接受需手动清空（不阻塞） |
| 去常驻卡致旧报告测试失败 | A2/A3 是明确授权的最小适配，其余报告语义逐字保留 |
| 清单外旧断言失败 | 回退对应子步骤并复核本文；**禁止改断言掩盖行为回归** |

---

## 给工程师的实现顺序摘要

1. **先记基线**（1111 项 / 115 文件全绿），本轮零代码改动交付前自己实测一遍；全程不动 `SCHEMA_VERSION`/持久化/五套勾选定义/7 常量/locale 文案。
2. **T01**：追加 2 条 CSS（禁选 + `.pack-overlay-scroll`）与 `fmGestureRelaxed.ts`；先写阈值单测锁住边界与 7 常量冻结；`index.html`/`package.json` 只核对零改。
3. **T02**：`useFMGesture` 组合 `isSwipeBack || isSwipeBackRelaxed` 并在长按回调清选区；`FileManagerPage` 把 `{...listHandlers}` 从 `<ul>` 上移到 `<section class="fm-list-section">`、`<ul>` 去 spread；四通道互斥逐项真机验证。
4. **T03**：`useTextSearch.move()` 删 `textarea.focus()`（**仅此一行**，保留 `setSelectionRange`/`revealMatch`）；`TextFileEditor` 把 `EditorToolBar` 上移到 `EditorHeader` 之后；v32:250 唯一适配为 `not.toHaveBeenCalled()`，其余 testid/aria/替换弹窗零改。
5. **T04**：`FileManagerPage` 搜索态全选/反选分流写 `selectedPackIds`+toast（浏览态第五套零改）、搜索渲染条件去 `browsing` 门控、删常驻卡段与 import、按 Q3 导航清 query；`DedupeReportPage` 去 `max-h-45vh`+safe-area 真全屏；`PackPanel` wrapper 换透明可滚类；A2/A3 授权适配后全绿。
6. **T05**：按 §9 逐条核对，跑 `npm test`/`typecheck`/`build`，过 iOS 15.4 清单，最后回填本文与两份 `.mermaid`。
7. **红线提醒**：7 常量冻结、`FM_GESTURE` 不加键、`.desc-scroll`/`textarea:focus` 规则不碰、`DedupeReportPanel.tsx` 保留兼容壳、⋯ 入口保留、零新增依赖；发现冲突先回退子步骤，绝不用改断言掩盖行为回归。

---

> 待主理人/用户拍板：**Q3（点击搜索命中是否自动退出搜索态）** 与 **Q1（全选 toast 是否含名称）** 最影响产品体感，建议优先确认；其余按推荐默认值实现不阻塞。

---

## 【工程师回填 · v54 实现交付结论】（寇豆码 / Kou）

- **Q1 / Q3 已由主理人拍板并按推荐实现**：Q1 = 搜索态全选 toast「已勾选 N 个模组：前 3 名称（超 3 加 …）」；Q3 = 命中导航时追加 `actions.setLibraryQuery('')`，`returnPath` / `fmNavigate` 语义零改。
- **基线**：改动前 `npm test` = 1111 项 / 113 文件全绿（本环境实测文件数为 113，设计文首记 115 为当时口径）。
- **交付结果**：`npm test` = **1138 项 / 117 文件全绿**（新增 27 项：v54-gesture 10 + v54-editor 4 + v54-search-selection 6 + v54-report-pack 7）；`npx tsc --noEmit` exit 0；`npm run build` 成功（仅 bundle >500kB 的既有告警）。
- **§9 适配清单执行**：A1（v32:250 focus → not）、A2（v52-dedupe-page 常驻 0 份 + ⋯ 入口打开）、A3（v47-filza-tap 常驻 1→0）、A4（v40:246 命中导航 query 清空）。
- **A1 同类额外适配**：`v29-ui.test.tsx:280` 同为删 `focus()` 致失败的 focus 断言，按 A1 同口径改 `not.toHaveBeenCalled()`（setSelectionRange 断言零改）。
- **Q2 连带适配**：`v53-row-remove-ui.test.tsx:⑨` 第二次 render 因测试内残留 `query='zzz'` 进入搜索态；Q2「搜索结果独占、隐藏列表」下无文件行可 touch，改为断言列表容器/行不存在 + `enabled===false`（核心手势禁用语义零改，非行为回归）。
- **红线复核**：`git diff` 核对 `workspaceReducer` / `useAppState`（既有 action）/ `services` / `virtualFS` / `archiveTree` / `FM_GESTURE` 7 常量 / `useUnifiedSelection` / `FMNodeRow` / `LibrarySearch` / `DedupeReportPanel`（兼容壳）/ `FMMoreMenu` / `StatusBar` / `TabBar` / `App` / `vite.config` / `package.json` / SCHEMA_VERSION / 持久化格式 / 五套勾选定义 / `removeLocalMod` / `UploadZone` 全部零改；未提交 git。
- **FIXME（真机）**：iOS 15.4 WKWebView 最边缘系统手势仍靠 x≤45 放宽 + 导航栏 ← 兜底（Q5，Web 层不可根治），需真机清单逐项验收。
