# v55 增量系统设计 · 删除入口收敛 / 勾选 Toggle / 长按菜单 / 编辑器可视性

> 架构师：高见远（Gao）　基线：v54（commit `8576f95`）　状态：v55 已实现（工程师寇豆码），待 QA 全量回归
> 【实现回填】Q1–Q7 全部按主理人拍板的架构师默认值落地；typecheck 与 v55 新增/v54/v50 冻结回归自检全绿。
> 两处历史 UI 断言因需求行为变更过时（v53-row-remove-ui 抽屉、v50-fm-mount-ops 常态格数），按分工留给 QA 同步，详见交付摘要遗留风险。
> 本文遵循仓库既有版本化文档惯例（`system_design-v54.md` 等），不覆盖历史文档。
> 交付前由主理人统一重新发布上线（本设计不涉及发布动作）。

---

## 0. 读码结论速览（设计依据）

| 区域 | 现状关键事实 |
|---|---|
| 统一勾选 | `useUnifiedSelection` 五命名空间 `local/nexus/update/folder/node`；`clear('all')` 同批次清四字段；`count/selectAll/invert/clear` 已齐备 |
| 左滑删除 | `FM_GESTURE` 7 键冻结（含 `rowRemoveMinDeltaX=64`）；`isRowRemoveSwipe` 纯函数被 v53/v54 测试锁定；`onRowRemoveSwipe` → `handleRowRemoveSwipe` → `revealedKey` → `FMNodeRow` 红色抽屉 → `handleRemoveMod` → `removeLocalMod` |
| 底栏 | 常态 6 格（v52 已删搜索）；多选 8 格（全选/反选/复制/剪切/移动/压缩/清空勾选/完成）；`fixed`，`bottom: calc(56px + safe-area)`，`z-30` |
| 全选/清空 | `handleSelectAll` 按搜索态分流：搜索态写第一套 `selectedPackIds` + toast；浏览态写第五套 `selection.selectAll(visibleKeys)`。`clear('all')` 只在 ⋯ 菜单「清空全部勾选」 |
| 长按菜单 | `FMNodeMenu` 居中卡片、纯文字 8 项、仅「删除」红字；无图标/分组/类型标识 |
| 剪贴板 | v50 数据层 `fmCopy/fmCut/fmPaste/fmMove` 已覆盖挂载点 + 普通文件夹（`nodeId !== null` 走 `fsTree.deleteNode/insertNode`）；`fmMove` 拒绝 `kind !== 'dir'`；多选移动只取 `selectedRefs[0]`；粘贴入口只在底栏 + `FMClipboardBar` |
| 删除 API | `dbService.deleteMod(id)` 删整包；`saveMods(mods)` 单事务原子写；`actions.deleteNode(modId,nodeId)` 经 `editTree` 落库；`removeLocalMod` 同步清 `selectedPackIds` 持久化 |
| 编辑器 | `useTextSearch` 已产出 `matches: {start,end}[]` 与 `activeIndex`，仅用于计数/定位/替换；`CodeEditorWithGutter` 单文本节点行号 + `textarea wrap="off"` + `overflow-x-auto`，字号 11px；`index.css` 有全局 `textarea:focus {font-size:16px !important}`；`index.html` viewport 已 `maximum-scale=1,user-scalable=no` |

**硬约束复核**：7 个手势常量键值不变；五套勾选门面不改签名；文件层级只过滤 `__MACOSX`/`._*`/`.DS_Store`（保留 `Thumbs.db`）；无设置页、只保留下载/工作区两 Tab；TabBar/TaskBar 固定；更多操作仍在右上角 ⋯；`NodeRef={modId,nodeId}`，`nodeId=null` 为挂载点；既有结果文案不改。

---

## 1. 需求逐项落点

| # | 需求 | 主要文件 | 函数 / 组件 | 当前行为 | 目标行为 |
|---|---|---|---|---|---|
| 1 | 移除左滑删除 | `src/hooks/useFMGesture.ts`、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/FMNodeRow.tsx`、`src/index.css` | `isRowRemoveSwipe`、`FMGestureOptions.onRowRemoveSwipe`、`handleRowRemoveSwipe`、`revealedKey`、`dismissReveal`、`handleRemoveMod`、`FMNodeRow.onRemoveMod`、`.fm-row--revealed` | 行内左滑 ΔX≤−64 露出红色「移除模组」抽屉，点击整包删除 | 手势层不再触发删除；行不再露出抽屉；左滑仅吞掉抬手 click 防误开。纯函数与 7 键常量保留供回归 |
| 2 | 底部删除按钮删所选 | `src/components/workspace/FMTaskBar.tsx`、`src/components/workspace/FMIcons.tsx`、`src/components/workspace/FileManagerPage.tsx`、`src/hooks/useAppState.tsx`、`src/utils/fmDeleteTargets.ts`(新) | `FMTaskBar` 常态/多选栏、`handleDeleteSelected`、`fmDeleteSelected`、`classifyDeleteTargets` | 底栏无删除；单删在长按菜单；整包删在左滑抽屉 | 常态栏 + 多选栏各加「删除」；对 `fmSelectedNodeKeys` 批量删除；挂载点=整包、真实节点=删节点；二次确认后单事务落库并清 node 勾选 |
| 3 | 全选/清空合并 toggle | `src/components/workspace/FMTaskBar.tsx`、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/FMMoreMenu.tsx`(仅核对) | `TaskButton`、`allSelected`、`handleToggleSelectAll`、`handleSelectAll` | 多选栏两按钮；搜索态全选写第一套、浏览态写第五套；`clear('all')` 在 ⋯ | 单按钮按 `allSelected` 切换「全选/清空勾选」；清空路径与全选路径**同作用域镜像**（搜索清命中集、浏览 `clear('node')`）；`clear('all')` 仍只在 ⋯ |
| 4 | 长按菜单排版 | `src/components/workspace/FMNodeMenu.tsx`、`src/components/workspace/FMIcons.tsx`、`src/index.css` | `FMNodeMenu`、新增 `onPaste/canPaste` | 居中卡片 + 8 条纯文字 + 删除红字 | 头部（图标+类型徽标+名称）+「操作」2 列图标宫格 + 分隔的「危险操作」删除整行；8 项文案逐字不变；新增可选「粘贴到此处」 |
| 5 | 文件夹剪切/粘贴/复制/移动 | `src/components/workspace/FileManagerPage.tsx`、`src/hooks/useAppState.tsx`、`src/components/workspace/FMNodeMenu.tsx`、`src/components/workspace/FMTaskBar.tsx` | `menuHandlersFor`、`openMovePicker`、`handleMoveSelected`、`fmMove`、`fmPaste` | v50 数据层已覆盖普通文件夹；UI 缺长按粘贴；`fmMove` 拒文件；多选移动只取首个 | 确认覆盖表见 §2.5；补长按粘贴；`fmMove` 放开文件；多选移动逐个执行并汇总结果；合成目录仍只读 |
| 6 | 搜索关键词高亮 | `src/components/ui/EditorHighlightLayer.tsx`(新)、`src/components/ui/CodeEditorWithGutter.tsx`、`src/components/ui/TextFileEditor.tsx`、`src/hooks/useTextSearch.ts`、`src/index.css` | `search.matches`、`search.activeIndex`、`EditorHighlightLayer` | `matches` 只驱动计数/定位/替换，正文无视觉高亮 | textarea 背后叠加只读高亮层；普通匹配绿底、当前匹配琥珀底；`pointer-events:none`、滚动同步、光标/选区零影响 |
| 7 | 编辑器不出横向滚动 | `src/components/ui/CodeEditorWithGutter.tsx`、`src/components/ui/EditorToolBar.tsx`、`src/components/ui/EditorHeader.tsx`、`src/utils/editorGutter.ts`(新)、`src/index.css` | `wrap="off"`、`syncScroll`、`buildWrappedLineNumbers`、工具条 flex | 长行靠 textarea 横滑；工具条 `shrink-0` 窄屏可能溢出 | 代码区软换行；行号按**可视行**生成（续行留白）；工具条允许换行；根容器 `overflow-x:hidden` / `max-w-[100vw]` |
| 8 | 编辑器字号减一号 | `src/components/ui/CodeEditorWithGutter.tsx`、`src/utils/editorGutter.ts`、`src/index.css` | `--editor-code-font-size`、`.editor-code textarea:focus` | 代码与行号 11px / `leading-relaxed`(≈1.625) | 统一 10px / line-height 1.5；focus 仍 10px（高精度覆盖全局 16px 规则，viewport 已禁缩放） |

---

## 2. 关键设计决策

### 2.1 左滑删除如何干净移除（且不伤右滑 / 长按）

**决策：保留冻结契约，移除产品线路线。**

1. **保留不动**：`FM_GESTURE` 7 个键（含 `rowRemoveMinDeltaX: 64`）逐字保留；`isRowRemoveSwipe` 保持导出；`utils/fmRowRemove.ts` 与 `canRemoveModByRow` 保留为**兼容壳**（v53/v54 纯函数测试继续绿）。`FM_GESTURE_RELAXED` 4 键不动。
2. **移除接线**：
   - `FMGestureOptions` 删除 `onRowRemoveSwipe?`；`useFMGesture` 的 `callbacksRef` 与解构同步移除。
   - `onTouchEnd` 的 `else if (onRowRemoveSwipe ... )` 改为 **`else if (isRowRemoveSwipe(start, end)) { suppressClickRef.current = true; }`**——只吞抬手 click，不回调、不露抽屉。理由：iOS 在大幅左滑后偶发补发 click，不吞会误开文件夹；这一支仍与两条右滑判定符号互斥（`ΔX ≤ −64` vs `ΔX ≥ +45/+60`），不影响返回手势。
   - `onTouchStart`/`onTouchMove`/长按定时器/`shouldSuppressClick`/`resetSuppressClick` **零改动**。
3. **页面清理**：`FileManagerPage` 删除 `revealedKey`、`revealedKeyRef`、`handleRowRemoveSwipe`、`dismissReveal`、`handleRemoveMod`、`handleRemoveModRef`、`SYNTHETIC_REMOVE_HINT`、`canRemoveModByRow` import、清 revealed 的 `useEffect`、`rowCallbacks` 中的 `onRemoveMod/onDismissReveal`。
4. **行与样式清理**：`FMNodeRow` 删除 `revealed/removeLabel/onRemoveMod/onDismissReveal` 四个 props、`revealed` class 拼接、`onClick` 收起分支、红色抽屉按钮；`index.css` 删除 `.fm-row--revealed`、`.fm-row--revealed .fm-row-content`、`.fm-row-remove` 三段。`data-fm-key`、checkbox `stopPropagation`、桌面右键菜单、长按菜单**逐字保留**。

> 净效果：删除只剩两个入口——长按菜单单删、底栏批量删（需求 2）。「移除模组」语义并入底栏删除的挂载点分支。

### 2.2 底部删除按钮与五套勾选门面如何对接

**数据源唯一**：只认第五套 `fmSelectedNodeKeys`（`useUnifiedSelection` 的 `node` 作用域）。搜索态第一套勾选**不参与删除**——搜索结果只做定位/打包，删除仍回到列表勾选，避免改勾选语义。

**分类纯函数**（新增 `src/utils/fmDeleteTargets.ts`，便于单测）：

```
classifyDeleteTargets(keys: string[], mods: LocalMod[]): {
  nodeRefs: NodeRef[];      // nodeId !== null 且真实存在
  wholeModIds: string[];    // nodeId === null 的真实 LocalMod（整包）
  skipped: number;          // 合成/解析失败/不存在
}
```

- 用 `parseRefKey` 解码，**不得**手写 `modId::nodeId` 字符串。
- `isArchiveRef(ref)` 或 `node.isSynthetic === true` → `skipped`，toast `合成目录只读，无法删除`（复用既有「合成目录只读，…」口径）。
- `nodeId === null` 且 `modId` 在 `mods` 中 → 整包删除，走 `actions.removeLocalMod(modId)` 同口径（含 `selectedPackIds` 持久化清理）。
- `nodeId !== null` 且 `fsTree.findNode` 命中 → 节点删除。

**批量落库**（在 `useAppState` 新增 `fmDeleteSelected(targets)`，不新增 reducer action）：

1. 对 `nodeRefs` 按 `modId` 分组，用 `fsTree.deleteNode` 逐树删除（同包多节点在同树链式处理），`withUpdatedStats` 重算。
2. `await dbService.saveMods(changed)` **单事务**；整包删除另走 `dbService.deleteMod(id)`（沿用 `commitWholeModTransfer` 的两阶段口径：先写变更树，再删源模组）。
3. 成功后一次性 dispatch `REPLACE_LOCAL_MODS` + 各 `REMOVE_LOCAL_MOD` + `CLEAR_FM_SELECTION`；失败零 dispatch。返回 `FMOpResult`（`{ok,count}` / `{ok:false,reason,message}`）。

**删除语义矩阵**：

| 场景 | 行为 | 二次确认 |
|---|---|---|
| 多选 N 个文件/文件夹（真实节点） | 删除 N 个节点，文件夹含整棵子树 | 是，统一一次确认 |
| 多选含挂载点（`nodeId=null`） | 整包删除该模组；与同批节点删除合并提交 | 是，确认文案单独点名模组数 |
| 单个文件/文件夹（长按菜单既有「删除」） | 保持原 `handleDelete` 与文案逐字不变 | 是（既有 `window.confirm`） |
| 合成归档目录 | 跳过 + `合成目录只读，无法删除` | 否 |
| 搜索态（query 非空） | 底栏删除按钮可点但无 node 勾选 → `请先勾选要删除的文件或文件夹` | 否 |
| 空勾选 | 同上提示（走 `onDisabledHint` 的「可点 + toast」口径，不静默 disabled） | 否 |

确认文案（新增，既有文案不改）：
- 仅节点：`确定删除选中的 {N} 项？（文件夹将包含其中所有内容）此操作不可撤销。`
- 含整包：`确定删除选中的 {N} 项？其中包含 {M} 个模组（整个模组及其所有文件将被删除），此操作不可撤销。`

删除成功后：清 node 勾选（门面 `clear('node')` 复位 `phase`，不触碰其余四套）；`setPreview(null)`、`setImageNode(null)`；保留当前浏览路径（若正在浏览的目录被删，`deleteNode` 已有的 explorer 路径回退逻辑生效）。

### 2.3 全选 / 清空合并 toggle：统一状态来源，避免搜索态分流冲突

**单一状态来源**：`allSelected` 由「当前全选作用域的同一集合」派生，在 `FileManagerPage` 计算后传给 `FMTaskBar`：

- 搜索态：`searchHitIds`（与 v54 相同的 `searchLibraryByIds/searchLibrary` + `fileCount>0` 过滤）。`allSelected = searchHitIds.length > 0 && searchHitIds.every(id => state.selectedPackIds.includes(id))`。
- 浏览态：`visibleKeys`（当前 `children` 的 `node:...` 统一键）。`allSelected = visibleKeys.length > 0 && visibleKeys.every(k => selection.isSelected(k))`——**必须走门面 `isSelected`**，避免手拼 legacy key 漂移。

**toggle 处理**（`handleToggleSelectAll`）：

```
if (allSelected) {
  if (searchMode) actions.setPackSelect(searchHitIds, false);   // 只清搜索命中集，不碰第五套
  else selection.clear('node');                                 // 只清第五套
  return;
}
handleSelectAll();                                              // 原逻辑逐字复用（含 toast）
```

关键取舍：
- **绝不把合并按钮接到 `clear('all')`**。全局清仍是 ⋯ 菜单「清空全部勾选」（`onClearAllSelection`），其文案/计数展示不动。
- 搜索态清空只清命中集，保留命中集外的历史第一套勾选——与 v54「只写命中集」严格对称，避免「清空把别处勾的也清了」。
- 空集合（空文件夹 / 无命中）：按钮 label 固定 `全选`，点击走 `onDisabledHint('全选')` → `当前没有可勾选的项目`。
- `FMTaskBar` 保留 `onSelectAll/onClear` 为**可选弃用 props**（与 `onSearch/onMore` 同策略），仅在未提供 `onToggleSelectAll` 时回退旧渲染，保证旧 mock 挂载不炸。

### 2.4 长按菜单排版方案

- **容器**：仍为 `Portal` + `fixed inset-0 z-50`，`role="dialog"`、`aria-label={`操作 ${node.name}`}`、遮罩点击关闭、`item.run()` 前 `onClose()`——全部不变。
- **头部**：左侧类型图标（文件夹/文件/挂载点用 `FolderIcon/FileIcon`），中间截断名称 + 小徽标（`模组` / `文件夹` / `文件`），右侧「关闭」。
- **操作区**：`role="group" aria-label="操作"`，`grid grid-cols-2 gap-1`，每项为 `图标 + 文案` 的 `tap-target`（≥44px）。顺序：`选择 / 粘贴到此处 / 复制 / 剪切 / 移动 / 压缩 / 改名 / 下载`。
- **危险区**：`border-t` 分隔，`删除` 独占整行，红字 + 浅红底 + 垃圾桶图标，置于最底部，避免与普通操作误触。
- **文案冻结**：原 8 项 `选择/复制/剪切/移动/压缩/改名/下载/删除` 逐字不变；新增项用既有的 `粘贴到此处`（与底栏同文案）。过滤规则仍是 `typeof run === 'function'`。
- **新增 props（可选）**：`onPaste?`、`canPaste?`。仅在剪贴板非空且当前目录可写时传入并渲染；不传时 DOM 与 v54 等价（只是排版变化）。
- **CSS**：新增 `.fm-node-menu` / `.fm-node-menu-grid` / `.fm-node-menu-danger` 于 `@layer components`，复用 `app-card`、`--app-surface`、`--app-error`；不新增 z-index 层级。

### 2.5 文件夹复制 / 剪切 / 粘贴 / 移动：覆盖确认与补齐

| 对象 | 复制 | 剪切 | 粘贴 | 移动 | 结论 |
|---|---|---|---|---|---|
| 挂载点 `nodeId=null` | ✅ v50 | ✅ v50 | ✅ v50（`fmPaste` 克隆整包） | ✅ v50（`fmMove` 两阶段） | 已覆盖 |
| 普通文件夹 `nodeId!==null` | ✅ v50 | ✅ v50 | ✅ v50（`cloneSubtree` / `insertNode`） | ✅ v50（同包/跨包） | 数据层已覆盖 |
| 普通文件 | ✅ 多选栏 | ✅ 多选栏 | ✅ v50 | ❌ `fmMove` 拒 `kind!=='dir'` | **补齐** |
| 合成归档目录 | ❌ 只读 | ❌ 只读 | ❌ 只读 | ❌ 只读 | 保持只读 |

补齐三项：
1. **长按菜单补「粘贴到此处」**（§2.4）：粘贴此前只在底栏与 `ClipboardBar`，文件内长按目录即可粘贴，路径更短。写入仍只走 `actions.fmPaste(currentTargetRef)`，合成目录守卫不变。
2. **`fmMove` 放开文件**：`useAppState.fmMove` 中 `node.kind !== 'dir'` 改为 `!node` 判定即可（`fsTree.deleteNode/insertNode` 对文件天然支持），toast 文案 `已移动 {finalName}` 不变。
3. **多选移动不再只取首个**：新增 `handleMoveSelected`，打开一次目标选择器，选中目标后对 `selectedRefs` 逐个 `await actions.fmMove(ref, target)`，汇总 `ok` 数量；失败项逐条 toast（沿用 `result.message`），成功的清勾选由 `commitFMMods` 完成。`canMove` 仍为 `selectedRefs.length > 0`。

### 2.6 编辑器搜索高亮实现（textarea + 叠加层）

**不替换 textarea**，在其下层叠一个只读渲染层：

1. **结构**（`CodeEditorWithGutter` 内）：`.editor-code` 改为 `relative`；右侧新增 `.editor-input-wrap`（`relative flex-1 min-w-0 overflow-hidden`），内含：
   - `<EditorHighlightLayer text matches activeIndex />`：`absolute inset-0 pointer-events-none overflow-hidden aria-hidden="true"`，与 textarea 使用**同一套** `font-family / font-size / line-height / padding / white-space / overflow-wrap`。
   - `<textarea>`：保持受控、`onChange`、`onScroll`、`setSelectionRange`、`data-testid`、`aria-label` 全不变；仅新增 ` spellCheck={false}` 已有，不改值语义。
2. **渲染**：`matches` 按 `[start,end)` 切片， React children 顺序输出 `text.slice(cursor,start)` → `<mark class="editor-match">` → … → 尾部；`activeIndex` 对应片段用 `editor-match--active`。**用 React 节点，禁止 `dangerouslySetInnerHTML`**；标记 `color: transparent`，只留背景，正文仍由 textarea 绘制，避免双份文字与字重漂移。尾部补 `\n` 保证末行高度一致。
3. **滚动同步**：扩展现有 `syncScroll`，除 `gutter.scrollTop` 外同步 `highlight.scrollTop`（软换行后 `scrollLeft` 恒 0，无需同步）。
4. **iOS 兼容**：层用 `absolute inset-0` + `overflow:hidden`，不依赖 `:has()`、不用 `position:fixed`、不改 `transform`；`-webkit-touch-callout` 不作用于 textarea（保持 `user-select:text`）。
5. **光标对齐**：textarea 自身字体/行高/内边距与高亮层由同一 CSS 变量驱动；`useTextSearch.move` 的「不 focus、只 setSelectionRange + revealMatch」逐字保留（v54/T03 断言不破）。
6. **性能**：`matches.length === 0` 时高亮层不渲染 mark（只渲染空层或整段纯文本）；大文件由 `useMemo` 复用切片结果，不在滚动时重算。
7. **CSS 变量**：`:root` 增 `--editor-match-bg: rgba(95,174,87,.28)`、`--editor-match-active-bg: rgba(251,191,36,.45)`；`:root.dark` 给对应低透明值。

### 2.7 编辑器防横向滚动 + 字号减一号（具体到属性/数值）

**字号**：新增 `:root { --editor-code-font-size: 10px; --editor-code-line-height: 1.5; }`（暗色同值）。textarea / gutter / highlight 三处统一 `font-size: var(--editor-code-font-size); line-height: var(--editor-code-line-height);`，移除 `text-[11px] leading-relaxed` 的硬编码。

**iOS 放大规避**：全局 `textarea:focus { font-size:16px !important }` **保留**（v54 源码断言逐字存在）；在 `index.css` 末尾追加更高优先级规则：

```css
.editor-code textarea:focus {
  font-size: var(--editor-code-font-size) !important;
}
```

`index.html` 已有 `maximum-scale=1, user-scalable=no`，不会触发页面缩放；三处同字号，聚焦时不错位；`revealMatch` 已读 `getComputedStyle`，无需改算法（仅需把逻辑行号换成可视行号，见下）。

**防横滑**：

- 代码区：`wrap="off"` → `wrap="soft"`；textarea `overflow-x: hidden; white-space: pre-wrap; overflow-wrap: break-word;`（去掉 `overflow-x-auto`）。
- 行号：`src/utils/editorGutter.ts` 新增纯函数 `buildWrappedLineNumbers(text, maxCols)`：逐逻辑行用等宽估算（ASCII=1、CJK=2 单位）计算 `rows = max(1, ceil(units/maxCols))`，首行写行号、续行写 `''`，`join('\n')`；`maxCols` 由 `.editor-input-wrap` 宽度 / 单字符宽推导。`maxCols` 非有限值（jsdom / 首帧无宽度）时退化为 1 行/逻辑行——**v50 的 `gutter.textContent === '1\n2\n3\n4'` 断言继续成立**。
- `revealMatch`：滚动目标从「逻辑行号 × 行高」改为「目标 offset 之前的可视行数 × 行高」，复用同一 `buildWrappedLineNumbers` 的计数；`setSelectionRange` 参数仍传原始 offset，零变化。
- 工具条：`EditorToolBar` 根 `flex flex-wrap`；按钮 `shrink-0` 保留但允许换行；`editor-header` 三子项加 `min-w-0`。
- 根容器：`edit-dialog-fullscreen` 加 `max-w-[100vw] overflow-x-hidden`；`.editor-code` 保持 `overflow-hidden`。
- **测试影响**：`tests/v50-editor-ios.test.tsx:100` 的 `wrap === 'off'` 断言需随本需求更新为 `'soft'`（唯一需要改的历史断言，写入 T04）。其余 testid / aria / DOM 顺序 / 行号单文本节点 / 滚动同步断言全部保持。

---

## 3. 文件清单

### 新增

| 路径 | 用途 |
|---|---|
| `src/utils/fmDeleteTargets.ts` | 删除目标分类纯函数（nodeRefs / wholeModIds / skipped） |
| `src/utils/editorGutter.ts` | 软换行后的可视行号生成 + 可视行计数（供 `revealMatch` 复用） |
| `src/components/ui/EditorHighlightLayer.tsx` | 编辑器只读高亮叠加层 |
| `tests/v55-delete-selection.test.tsx` | 删除分类、批量落库、toggle 语义回归 |
| `tests/v55-editor-highlight.test.tsx` | 高亮切片、active 态、字号/软换行/行号回归 |

### 修改

| 路径 | 变更要点 |
|---|---|
| `src/hooks/useFMGesture.ts` | 删 `onRowRemoveSwipe` 接线；左滑只吞 click；7 键与纯函数不动 |
| `src/components/workspace/FileManagerPage.tsx` | 清左滑态；接入 `handleDeleteSelected`/`handleToggleSelectAll`/`allSelected`；长按菜单传 `onPaste/canPaste`；`handleMoveSelected` 批量移动 |
| `src/components/workspace/FMNodeRow.tsx` | 删 4 个抽屉 props 与红色按钮，保留 data-fm-key / checkbox / 右键菜单 |
| `src/components/workspace/FMTaskBar.tsx` | 两栏各加「删除」；多选栏全选+清空合并为 toggle；新增 `canDelete/allSelected/onToggleSelectAll/onDelete` |
| `src/components/workspace/FMNodeMenu.tsx` | 分组宫格 + 图标 + 危险区；新增可选 `onPaste/canPaste`；文案不变 |
| `src/components/workspace/FMIcons.tsx` | 新增 `DeleteIcon/CopyIcon/CutIcon/MoveIcon/RenameIcon/DownloadIcon/PasteToIcon`（零 emoji） |
| `src/hooks/useAppState.tsx` | 新增 `fmDeleteSelected`；`fmMove` 放开文件 |
| `src/components/ui/CodeEditorWithGutter.tsx` | 叠加高亮层、软换行、10px 变量、可视行号、scroll 同步扩展 |
| `src/components/ui/TextFileEditor.tsx` | 透传 `matches/activeIndex`；根容器加 `max-w-[100vw] overflow-x-hidden` |
| `src/components/ui/EditorToolBar.tsx` | `flex-wrap` + 按钮不溢出 |
| `src/components/ui/EditorHeader.tsx` | 子项 `min-w-0` |
| `src/hooks/useTextSearch.ts` | `revealMatch` 改用可视行计数（对外 API/文案零改） |
| `src/index.css` | 删抽屉 3 段；加 `.fm-node-menu*`、`--editor-*`、`editor-match*`、focus 覆盖规则；保留禁选/callout 与 `textarea:focus` 源码断言 |
| `src/utils/fmRowRemove.ts` | 仅加 `@deprecated` 注释，**不删**（v53 测试依赖） |
| `tests/v50-editor-ios.test.tsx` | 唯一断言更新：`wrap === 'soft'` |

### 保持零改

`src/hooks/useUnifiedSelection.ts`、`src/hooks/useFMSelection.ts`、`src/utils/selectionKeys.ts`、`src/utils/fmGestureRelaxed.ts`、`src/components/TabBar.tsx`、`src/components/workspace/FMSearchBar.tsx`、`src/components/workspace/FMClipboardBar.tsx`、`src/components/workspace/FMMoreMenu.tsx`、`src/services/dbService.ts`、`src/utils/virtualFS.ts`、`src/utils/fsTree.ts`、`src/types/workspace.ts`。

---

## 4. 有序任务列表（≤5 项，按依赖排序）

### T01 · 共享基础设施与纯函数（P0，无依赖）

- **源文件**：`src/components/workspace/FMIcons.tsx`、`src/index.css`、`src/utils/fmDeleteTargets.ts`(新)、`src/utils/editorGutter.ts`(新)、`src/utils/fmRowRemove.ts`(仅注释)
- **内容**：新增 7 个内联 SVG 图标；新增 `--editor-*` / `--editor-match-*` 变量与 focus 覆盖、菜单样式、高亮样式；删除抽屉 CSS；落地两个纯函数并补单测锚点。
- **验收**：`FM_GESTURE` 7 键与 `FM_GESTURE_RELAXED` 4 键断言不变；`index.css` 仍含 `.desc-scroll{user-select:text}` 与 `textarea:focus{font-size:16px!important}`。

### T02 · FM 交互层：删除 / Toggle / 手势 / 菜单 / 剪贴板（P0，依赖 T01）

- **源文件**：`src/hooks/useFMGesture.ts`、`src/components/workspace/FMNodeRow.tsx`、`src/components/workspace/FMTaskBar.tsx`、`src/components/workspace/FMNodeMenu.tsx`、`src/hooks/useAppState.tsx`、`src/components/workspace/FileManagerPage.tsx`
- **内容**：覆盖需求 1–5。左滑接线移除；`fmDeleteSelected` 与分类删除；底栏两栏「删除」；全选/清空 toggle；长按菜单重排 + 粘贴；`fmMove` 放开文件 + 多选批量移动。
- **验收**：搜索态全选 toast（数量 + 前 3 名称）逐字不变；浏览态仍走第五套；⋯「清空全部勾选」仍调 `clear('all')`；合成目录只读提示不变；右滑返回双档与长按 500ms 行为不变。

### T03 · 编辑器：高亮 + 软换行 + 字号（P1，依赖 T01；与 T02 无文件重叠）

- **源文件**：`src/components/ui/EditorHighlightLayer.tsx`(新)、`src/components/ui/CodeEditorWithGutter.tsx`、`src/components/ui/TextFileEditor.tsx`、`src/components/ui/EditorToolBar.tsx`、`src/components/ui/EditorHeader.tsx`、`src/hooks/useTextSearch.ts`
- **内容**：覆盖需求 6–8。
- **验收**：`testid/aria/DOM 顺序` 冻结清单全在；点「下一个」仍不 `focus()`；`setSelectionRange` 入参为原始 offset；行号仍为单文本节点；10px/1.5 且聚焦不跳 16px；高亮层不吞点击。

### T04 · 回归、断言更新与联调自检（P1，依赖 T02 + T03）

- **源文件**：`tests/v55-delete-selection.test.tsx`(新)、`tests/v55-editor-highlight.test.tsx`(新)、`tests/v50-editor-ios.test.tsx`(改 1 行)、`docs/system_design-v55.md`(状态回填)
- **内容**：跑 `npm test` + `npm run build`；核对五套勾选计数、结果文案、过滤口径（`__MACOSX`/`._*`/`.DS_Store` 过滤，`Thumbs.db` 保留）、两 Tab 与固定底栏、层级与 z-index。
- **验收**：全绿；无横向滚动回归；无新增设置页 / 底部入口。

### 任务依赖图

```mermaid
graph LR
  T01[T01 共享基础设施] --> T02[T02 FM 交互层]
  T01 --> T03[T03 编辑器三件套]
  T02 --> T04[T04 回归与联调]
  T03 --> T04
```

---

## 5. 共享约定（跨文件常量 / 类型 / key）

1. **手势常量**：`FM_GESTURE` 严格 7 键，`Object.keys().length === 7`，键值 `30/60/40/500/500/10/64`；`FM_GESTURE_RELAXED` 严格 4 键 `45/45/40/800`。`isRowRemoveSwipe` 继续导出，仅用于吞 click，不再有删除副作用。
2. **勾选键管线**：`refToKey(ref)` → `fromLegacyKey('node', key)` → `selection.isSelected/toggle/clear`。禁止在页面层手写 `` `${modId}::${nodeId}` `` 或拼接 `node:` 前缀；`selectionKeys.ts` 的 `MOD_KEY_PREFIX='mod:'`、`folder:` 归一化零改。
3. **五套隔离**：FM 只写 `fmSelectedNodeKeys`；搜索态全选/清空只写 `selectedPackIds`；`clear('all')` 仅 ⋯ 菜单；删除只影响 node 作用域 + 被删整包对应的 `selectedPackIds` 清理。
4. **NodeRef 语义**：`{modId,nodeId}`；`nodeId === null` = 挂载点（整包）；`modId === '__archive__'` = 合成视图，只读；`refToKey` 的 `@root` 哨兵不变。
5. **过滤口径**：只过滤 macOS 垃圾 `__MACOSX`、`._*`、` .DS_Store`；**保留 `Thumbs.db`**；任何改动不得扩大过滤集。
6. **层级/文案**：TabBar `z-40 fixed bottom-0`（56px + safe-area）；TaskBar `z-30 fixed bottom: calc(56px + safe-area)`；Portal 菜单/模态 `z-50`；替换弹窗/全屏报告 `z-[60]`。结果文案与既有 toast 逐字不动；新增文案只在 §2.2 给出。
7. **编辑器变量**：`--editor-code-font-size: 10px`、`--editor-code-line-height: 1.5`、`--editor-match-bg`、`--editor-match-active-bg`；三处文本层必须引用同一变量；`.editor-code textarea:focus` 覆盖全局 16px 规则。
8. **操作结果类型**：FM 事务统一 `FMOpResult = {ok:true,count} | {ok:false,reason:'NOT_FOUND'|'SELF_SUBTREE'|'SAVE_FAILED',message}`；删除复用该形状，不新增结果枚举。
9. **发布约定**：本任务每次改动后由主理人重新发布上线；工程师不做发布动作。

---

## 6. 待明确事项（需主理人/用户拍板）

| # | 歧义 | 本设计默认取值 | 备选 |
|---|---|---|---|
| Q1 | 「底部菜单栏增加删除按钮」是两栏都加还是仅多选栏 | **两栏都加**（常态栏 6→7 格，多选栏 8 格不变）；常态栏无勾选时给 toast | 仅多选栏加 |
| Q2 | 挂载点的删除语义 | **整包删除**（复用 `removeLocalMod` 口径 + 强确认） | 拒绝删除并提示「请在模组库移除」 |
| Q3 | 长按菜单是否新增「粘贴到此处」 | **新增**（剪贴板非空且目录可写时显示），补齐需求 5 的粘贴入口 | 不新增，粘贴仍只在底栏 |
| Q4 | 多选「移动」选中多项时 | **逐个移动并汇总结果** | 仅第一项（当前行为）或 >1 时禁用提示 |
| Q5 | `wrap="off"` → `soft` 需更新 v50 历史断言 | **更新**（唯一断言变更），换取真正无横向滑动 | 保留 `off`，用 CSS `white-space:pre-wrap` 覆盖（不动断言但语义隐晦） |
| Q6 | 10px 在 iOS 上是否过小 | **10px**（明确的「再小一号」） | 11px（若实机可读性不足） |
| Q7 | 搜索态底栏删除按钮 | **可点但提示先勾选**（不把第一套勾选当删除目标） | 搜索结果直接可删（会改勾选语义，不建议） |

---

## 附录 A · 类图（增量部分）

```mermaid
classDiagram
  class UnifiedSelectionApi {
    <<interface>>
    +phase: UnifiedPhase
    +activeScope: UnifiedScope
    +count(scope): number
    +isSelected(key): boolean
    +selectAll(keys): void
    +clear(scope): void
  }
  class FMGestureOptions {
    <<interface>>
    +enabled: boolean
    +onSwipeBack(): void
    +onLongPress(node): void
    +nodeByKey(key): VirtualNode
    -onRowRemoveSwipe(): void
  }
  class FMTaskBarProps {
    <<interface>>
    +allSelected: boolean
    +canDelete: boolean
    +onToggleSelectAll(): void
    +onDelete(): void
    +onSelectAll?(): void
    +onClear?(): void
  }
  class FMNodeMenuProps {
    <<interface>>
    +node: VirtualNode
    +onPaste?(): void
    +canPaste?: boolean
    +onDelete?(): void
  }
  class FmDeleteTargets {
    <<module>>
    +classifyDeleteTargets(keys, mods): DeleteClassification
  }
  class DeleteClassification {
    +nodeRefs: NodeRef[]
    +wholeModIds: string[]
    +skipped: number
  }
  class AppActions {
    +fmDeleteSelected(targets): Promise~FMOpResult~
    +fmMove(source, target): Promise~FMOpResult~
    +fmPaste(target): Promise~FMOpResult~
    +deleteNode(modId, nodeId): void
    +removeLocalMod(id): void
  }
  class TextSearchResult {
    +query: string
    +matches: TextMatch[]
    +activeIndex: number
    +countLabel: string
    +move(direction): void
  }
  class EditorHighlightLayer {
    +text: string
    +matches: TextMatch[]
    +activeIndex: number
    +renderMarks(): ReactNode[]
  }
  class CodeEditorWithGutter {
    +text: string
    +lineNumbers: string
    +matches: TextMatch[]
    +activeIndex: number
    +syncScroll(): void
  }
  class EditorGutterUtil {
    <<module>>
    +buildWrappedLineNumbers(text, maxCols): string
    +countVisualRows(text, maxCols): number
  }

  UnifiedSelectionApi <.. FMTaskBarProps : allSelected 派生自门面
  FMGestureOptions ..> FmDeleteTargets : 左滑分支仅吞 click，不再调用删除
  FMTaskBarProps --> AppActions : onDelete / onToggleSelectAll
  FMNodeMenuProps --> AppActions : onPaste / onDelete
  FmDeleteTargets --> DeleteClassification : 产出
  FmDeleteTargets --> AppActions : fmDeleteSelected
  TextSearchResult --> EditorHighlightLayer : matches / activeIndex
  TextSearchResult --> CodeEditorWithGutter : revealMatch 用可视行
  EditorHighlightLayer --|> CodeEditorWithGutter : 叠加于 textarea 下层
  EditorGutterUtil ..> CodeEditorWithGutter : 行号/可视行
```

## 附录 B · 时序图（关键新增流程）

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant TB as FMTaskBar
  participant FP as FileManagerPage
  participant US as useUnifiedSelection
  participant DT as fmDeleteTargets
  participant AA as useAppState / actions
  participant DB as dbService

  %% 需求1：左滑只吞 click
  U->>FP: touchstart + left swipe (ΔX≤−64)
  FP->>FP: isRowRemoveSwipe()=true → suppressClick=true
  Note over FP: 无 onRowRemoveSwipe 回调、无抽屉、无删除

  %% 需求3：全选/清空 toggle（搜索态）
  U->>TB: 点击 toggle（label=全选 or 清空勾选）
  TB->>FP: onToggleSelectAll()
  alt 搜索态
    FP->>FP: allSelected = searchHitIds ⊆ selectedPackIds
    alt allSelected
      FP->>AA: setPackSelect(searchHitIds,false)
    else
      FP->>AA: setPackSelect(searchHitIds,true) + toast
    end
  else 浏览态
    FP->>US: isSelected(visibleKeys...) 派生 allSelected
    alt allSelected
      FP->>US: clear('node')
    else
      FP->>US: selectAll(visibleKeys)
    end
  end

  %% 需求2：批量删除
  U->>TB: 点击「删除」
  TB->>FP: onDelete()
  FP->>US: selectedKeys = state.fmSelectedNodeKeys
  FP->>DT: classifyDeleteTargets(keys, mods)
  DT-->>FP: {nodeRefs, wholeModIds, skipped}
  alt 无目标
    FP-->>U: toast 请先勾选要删除的文件或文件夹
  else 有目标
    FP->>U: window.confirm(删除确认文案)
    U-->>FP: 确认
    FP->>AA: fmDeleteSelected(targets)
    AA->>DB: saveMods(changed) 单事务
    AA->>DB: deleteMod(整包 modId)（如有）
    DB-->>AA: ok
    AA->>AA: REPLACE_LOCAL_MODS + REMOVE_LOCAL_MOD + CLEAR_FM_SELECTION
    AA-->>FP: {ok:true,count}
    FP->>US: clear('node') 复位 phase
    FP-->>U: toast 已删除 N 项
  end

  %% 需求5：多选移动
  U->>TB: 点击「移动」→ 选择目标
  TB->>FP: onMove()
  loop 每个 selectedRef
    FP->>AA: fmMove(ref, target)
    AA-->>FP: FMOpResult
  end
  FP-->>U: 汇总 toast（成功数 / 失败逐条）

  %% 需求6-8：编辑器搜索高亮
  U->>FP: 打开文本编辑 → 输入关键词
  FP->>FP: TextFileEditor → useTextSearch(text, ref)
  FP->>FP: matches/activeIndex → EditorHighlightLayer 叠加渲染 <mark>
  U->>TB: 点击「下一个」
  TB->>FP: search.move(1)
  FP->>FP: setSelectionRange(原始 offset) + revealMatch(可视行)
  Note over FP: 不调用 focus()；高亮层 scrollTop 与 textarea 同步
```
