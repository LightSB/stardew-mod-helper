# 星露谷模组管理 PWA — 工作区减负 / 排序实证 / 报告记事本 / 打包父目录 / 归档项数 · 增量系统设计（v52）

> 架构师：高见远（Gao） · 基线：v51 工作树（**104 文件 / 1052 项全绿**，本次设计前已本地复跑确认） · 纯前端 PWA / iOS 15.4+ Safari·WKWebView / IndexedDB
> 性质：**UI 减项 + 排序口径补齐 + 报告视图升维 + 打包语义变更 + 显示口径修正**；零新增依赖，不改 `SCHEMA_VERSION`（=4），不改持久化格式，不碰磁盘数据。
> 产物：`docs/system_design-v52.md`（本文）、`docs/class-diagram-v52.mermaid`、`docs/sequence-diagram-v52.mermaid`。**只设计，不写业务代码、不提交 git。**
> 红线：旧功能 / 文案 / `aria-label` / `data-testid` 除本文 §0 与 §9 明确列出的最小适配外逐字保留；1052 项须在适配清单内全绿，新增用例另计；严禁改断言掩盖真实回归；iOS 15.4 不用 Popover API / `<dialog>` / `:has()`。

---

## 0. 需求逐条复核（先复核起点，再定口径）

| # | 用户诉求（原文要点） | 代码复核结论（已逐文件核对） | 本轮动作 |
|---|---|---|---|
| 1a | 去掉红框「按 ID 勾选」卡片 | 属实：`IdAutoSelect.tsx` 由 `FileManagerPage.tsx:819-823`（`searchExpanded && showIds`）与 `LocalModLibrary.tsx:221-223`（`showIds`）两处渲染 | 两处**停止渲染**；组件文件保留但不接入（降低回归面）；`showIds` 存储键常量保留 |
| 1b | 更多操作里的「按 ID 勾选」同步去除 | 属实：`LibraryActionsMenu.tsx:464-471` 为**无条件渲染**的 `MenuRow`；`FMMoreMenu` 透传，`FileManagerPage.tsx:774,776` 与 `LocalModLibrary.tsx:194,196` 接线 | 移除该 `MenuRow`；`showIds`/`onToggleIds` props **保留为可选弃用壳**（旧测试字面量零改） |
| 1c | 粘贴 ID 默认勾选也不显示，直接去掉 | 属实：`LibrarySearch.tsx:300-320` 的 250ms 防抖 effect 调 `actions.selectByIds`；action 本身（`useAppState.tsx:1901-1924`）正常 | **只删自动勾选 effect**；`selectByIds` action、`parseIdListQuery`、`searchLibraryByIds` 命中显示全保留（待明确 Q1，推荐保留） |
| 1d | 去掉底部搜索按钮（与顶部重复） | 属实：`FMTaskBar.tsx:160-162` 常态第 2 格 + 必填 `onSearch`，`FileManagerPage.tsx:1150` 传 `setSearchExpanded(true)` | 常态 7 格 → **6 格**；`onSearch` prop 降为可选弃用；顶部 `FMSearchBar` 展开/收起锚点逐字不动 |
| 2 | 顶部「清空」同时清空自动勾选 | 属实：`FMSearchBar.tsx:47-56` 当前仅 `onChange('')`；`clearPackSelection`（`useAppState.tsx:1087-1092`）只清 `selectedPackIds` 且持久化 `[]` | `FMSearchBar` 新增可选 `onClear`；FM 页传入**仅在 `selectedPackIds.length>0` 时**调用的包装，避免「已清空 0 个勾选」噪音；不碰其余四套 |
| 3 | 底部排序 / 更多操作排序切换点了没作用 | 属实：两处均正确调 `setLibrarySort(nextSortMode(sort))`（`FileManagerPage.tsx:775,1149`）；**根因** `librarySort.ts:173-182` `compareVirtualNodesBySort` 内 `void mode`，四模式全按名称排 | 让排序在 FM 文件列表**真正产生顺序差异**（子树派生排序键，§1.2），并给 toast 可见反馈；卡片树比较器 `compareModsBySort`/`compareNodesBySort` 一行不动 |
| 4 | 重复报告改成「新页面像记事本那样可浏览」 | 属实：现为常驻折叠卡 `DedupeReportPanel.tsx`（`max-h-56`）+ `FMMoreMenu.tsx:126-152` 的 `max-w-md` Portal 小弹窗；`UploadZone.tsx:87-92` 第三处宿主 | 新增**全屏记事本页** `DedupeReportPage.tsx`；FM 两个宿主统一到该页；`UploadZone` 行为零改（保 v44 断言） |
| 5 | packSelected 打包带父文件夹（图二） | 属实：`packSelected`（`useAppState.tsx:1853-1885`）调 `packTreeToZip(mods, cb)` 默认 `wrapRootFolder=true`；`resolveModFolderName` 取末级 `rootFolder`；`sourcePath` 才是完整父链 | `packTreeToZip` 增加**可选第 5 参 `pathResolver`**（默认缺省=旧行为）；`packSelected` 传 `resolvePackRelativePath`；`fmCompress` **不同步**（§1.4） |
| 6 | 图三子文件夹为何都是「0 项」 | 属实：`FMNodeRow.tsx:36-37` 读 `node.source?.children.length`；归档视图里由 `sourcePath` 前缀投影出的合成目录 `source` 缺失，故 0 | `ArchiveNode`/`VirtualNode` 增可选 `childCount`，`toArchiveVirtualNode` 注入，`nodeMeta` 优先读它；口径=**直接子项数**（待明确 Q3，推荐值） |

> 说明：用户图一红框内是「按 ID 勾选」卡片，图一顶部「搜索：1915 999」+「清空」是 `FMSearchBar`；两者相邻但不是同一组件。**顶部搜索框与「清空」按钮本身保留**，只把「清空」的副作用扩展为同时清打包勾选。

---

## Part A · 系统设计

### 1. 实现方案与选型

#### 1.1 关键决策 1：减项改动走「保留接口壳、移除渲染/触发」路线

**核心约束**：1052 项断言里有大量**只传 props、只查锚点、只查纯函数**的用例（`v14`/`v13`/`v21`/`v20`/`v12` 等传 `showIds`/`onToggleIds`；`v40` 断言 `selectByIds` 不被调用；`v4` 测 `idSelect` 纯集合）。若把接口删除或把 action 删掉，会无谓波及几十条断言。

| 维度 | 方案 A：彻底删除文件/接口/action | **方案 B：保留接口壳，移除渲染与触发（推荐）** |
|---|---|---|
| 用户可见效果 | ✅ | ✅（卡片、菜单行、底部按钮、自动勾选全部消失） |
| action 层既有断言（v25-qa-action / v4） | ❌ 需删测试 | ✅ 零改动 |
| props 老调用点（v12/v13/v14/v20/v21） | ❌ TS 与断言连锁 | ✅ props 可选保留，零改动 |
| 存储键 `sdmh.showIds`（v24-U1b） | ❌ 需改 config | ✅ 常量保留，零改动 |
| 未来回滚成本 | 高 | 低（恢复渲染即可） |
| 结论 | 不采纳 | **采纳** |

**落地要点**：

1. `IdAutoSelect.tsx` 文件保留（无 import、无渲染）。`tsconfig` 未开 `noUnusedLocals`，未引用文件不参与构建报错；如工程后续开启，采用「文件保留 + 顶部注释标记 v52 弃用」而非删除。
2. `LibraryActionsMenu` 的 `showIds`/`onToggleIds` 改为**可选**且不再读取：`showIds?: boolean; onToggleIds?: () => void;`，组件解构中删除 `showIds`/`onToggleIds`，`IdCheckIcon` 本地函数保留（无引用不报错）。删除 `MenuRow` 整段（原 464-471 行），**不新增分隔线**，保证其余菜单行 DOM 顺序逐字不变。
3. `FMTaskBar` 的 `onSearch` 改为可选并**不再渲染**「搜索」格；`SearchIcon` import 保留（多选态未用它，可留作弃用兼容，若 lint 严格则移除该 import 但要同步改 v46 对图标数量的断言——当前无此断言，两种皆可，本文推荐保留 import 零风险）。
4. `LibrarySearch` 删除 effect（300-320 行）与 `lastAutoSelectRef`/`selectByIds` 局部别名；`hits`/`tree`/`folderOnlyHint` 的 ID 命中显示链路**逐字保留**。`useMemo`/`useEffect`/`useRef` import 中 `useEffect` 若无其他用途可保留（TS 未开 `noUnusedLocals`）。
5. `FMSearchBar` 的 `onClear` 是**新增可选 prop**，按钮 `aria-label="清空搜索"`、文案「清空」、显示条件 `value.length > 0` 全部不变；只在 `onClick` 内追加 `onClear?.()`。

#### 1.2 关键决策 2：排序真正生效 —— 子树派生键 + 可见反馈

**为什么不能直接改比较器**：`VirtualNode` 的普通节点只有 `FSTreeNode`（无 `updateStatus`/`nexusId`），合成目录连 `source` 都没有。直接读 `node.mod?.updateStatus` 只有挂载点有效，其余节点仍平局。

| 方案 | 做法 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| A：只加 toast | 保持名称排序，点击后提示「已切换排序」 | 零风险 | 用户要的是**顺序真的变**，只是提示会被认为敷衍 | 不采纳（作为配套反馈保留） |
| B：**子树派生排序键** | 在 `FileManagerPage` 构造 `children` 时按当前 mods/归档索引给每个节点附 3 个可选键；比较器按模式消费 | 真实可见顺序差异；旧夹具无键→自动回退名称排序，断言零改 | 需在页面侧注入一次派生（纯函数） | **采纳** |
| C：按 size/mime 排 | 用现有字段凑差异 | 无需派生 | 语义误导（用户点的是状态/文件夹/ID） | 不采纳 |

**四模式口径（`VirtualNode` 排序键）**：

| 模式 | 键 | 取值口径 | 无值时 |
|---|---|---|---|
| `name` | — | `kindOrder`（dir 先）→ `name.localeCompare(zh-CN)`，与现有完全一致 | — |
| `status` | `sortStatusRank` | 0 = 该节点子树内**任一真实模组** `updateStatus === 'outdated'`；1 = 否则。0 排前，组内按名称 | 缺省 1（与名称排序等价） |
| `folder` | `sortFolderPath` | 归档视图 = `ArchiveNode.archivePath`；兼容视图挂载点 = `formatModFullPath(mod)`；文件节点 = 父路径 + 自身名。按 `localeCompare(zh-CN)` | 缺省回退名称 |
| `modId` | `sortModId` | 子树内所有真实模组 `nexusModIds` 中的**最小正整数**；数字升序 | `Number.MAX_SAFE_INTEGER`（排最后），再按名称 |

- **`kindOrder`（文件夹在文件前）在所有模式下仍是第一关键字**，保持 Filza 惯例与 `v45/v46` 行序断言。
- **子树模组来源**：归档视图用新增纯函数 `archiveTree.collectSubtreeModIds(index, node)`（沿 `ArchiveNode.children` 递归收集真实 `ref.modId`，合成目录的 `ref` 是 `__archive__` 不计入）；兼容视图用 `[node.ref.modId]`（挂载点）或 `node.mod?.id`。
- **注入点**：`FileManagerPage.children` 的 `useMemo` 内，`list.map(toArchiveVirtualNode|identity)` 后统一调用 `decorateVirtualNodesForSort(nodes, mods, archiveIndex, archiveView)`；返回浅拷贝新节点，**不改原数组、不写 state、不进持久化**。
- **比较器改造**：`compareVirtualNodesBySort` 去掉 `void mode`，按上表逐模式比较；`if (leftKey === undefined || rightKey === undefined) → 落到名称`，确保旧夹具零改。
- **可见反馈**：`FileManagerPage` 新增 `handleToggleSort`（供底部排序按钮与 ⋯ 菜单「排序切换」共用）：`const next = nextSortMode(sort); actions.setLibrarySort(next); pushToast(\`已切换排序：${SORT_LABELS[next]}\`, 'info');`。`SORT_LABELS` 仍是唯一文案来源。**只在 FM 页加 toast**，LocalModLibrary 的排序入口零改（`v12/v23` 断言不受影响）。
- **搜索态覆盖**：`LibrarySearch` 新增可选 `sort?: SortMode`（默认 `'name'`），`SearchTreeRow.children` 用 `compareNodesBySort`、`mods` 用 `compareModsBySort` 排序；FM 页在搜索态传 `sort`。默认 `'name'` 与现有 `localeCompare` 顺序一致，`v25/v26/v44` 零改；切到 `status/folder/modId` 时命中树也真的重排——直接回应用户「在搜索页点了没反应」的观感。

#### 1.3 关键决策 3：重复报告「记事本式新页面」

**目标**：像记事本一样可浏览——全屏纸面、序号、按批次分组、路径分行、等宽/合适行距、可滚动；不是小弹窗。

**组件结构**：

```
FileManagerPage
 ├─ 常驻摘要卡 DedupeReportPanel（aria-label="重复报告"，仍恰好 1 份，折叠态不变）
 │    └─ onOpenReport?: () => void   ← 点击「展开重复报告」时打开新页（不改文案/aria-label）
 ├─ FMMoreMenu（⋯ 菜单「重复报告」入口逐字不变）
 │    └─ onOpenReportPage?: () => void  ← 传入时委托 FM 页，不再自开旧 Portal 小弹窗
 └─ {reportPageOpen && <DedupeReportPage .../>}   ← 唯一全屏页实例

DedupeReportPage（新增，Portal + fixed inset-0 z-[60]，role=dialog/aria-modal）
 ├─ header：标题「重复报告」+「共 N 处」+「返回」(aria-label="关闭重复报告页面")
 │          +「清空报告」(aria-label="清空重复报告"，仅 onClearDedupe 存在时渲染)
 └─ body：按 batchId 分组；每组 <ol> 序号条目
          ├─ ① {DUPE_KIND_LABELS[kind]} · {formatDate(timestamp)}
          ├─ {hint}（全中文，直接来自数据）
          ├─ 现有路径：{existing.path}   ← 独立一行、break-all、等宽
          └─ 新导入路径：{incoming.path} ← 独立一行、break-all、等宽
```

- **样式**：复用 `modal-scroll`（`overscroll-contain`）与 CSS 变量 `--app-surface/--app-surface-raised/--app-text/--app-muted/--app-border`；正文 `max-w-3xl mx-auto leading-relaxed`，路径行 `font-mono break-all`。**不用** `<dialog>` / `:has()` / Popover API；`fixed inset-0` + Portal 在 iOS 15.4 WKWebView 稳定。
- **状态流**：**不新增 `WorkspaceState` 字段**。`reportPageOpen` 是 `FileManagerPage` 局部 `useState(false)`；`FMMoreMenu` 在未传 `onOpenReportPage` 时保留自己的局部 `reportOpen`（独立使用场景不回归）。数据仍只读 `state.dedupeLog`。
- **入口统一**：三宿主策略——

| 宿主 | 当前行为 | v52 行为 | 既有测试影响 |
|---|---|---|---|
| `FileManagerPage` 常驻卡 | 展开内联列表 | 折叠摘要保留；展开=打开新页 | `v47-filza-tap` 计数断言零改 |
| `FMMoreMenu` Portal 小弹窗 | `max-w-md` 内嵌 `DedupeReportPanel` | 委托 FM 新页；未传委托 prop 时保留旧弹窗 | `v48-unified-more-menu` 菜单项断言零改 |
| `UploadZone` | 自身折叠卡 | **完全不动**（不传 `onOpenReport`） | `v44-dedupe-log` 展开/关闭断言零改 |

- **关闭 / 清空语义**（务必区分，用户要「保留 onClearDedupe 语义」）：

| 按钮 | aria-label | 行为 | 是否动 `dedupeLog` |
|---|---|---|---|
| 常驻卡「关闭」 | `关闭重复报告`（不变） | 调 `onClose`（= `clearDedupeLog`），卡消失 | ✅ 清空（旧语义逐字保留） |
| 新页「返回」 | `关闭重复报告页面`（新） | 仅 `setReportPageOpen(false)` | ❌ 不清 |
| 新页「清空报告」 | `清空重复报告`（新） | 先 `onClearDedupe?.()` 再关闭页面 | ✅ 清空 |
| 新页遮罩点击 / Escape | — | 仅关闭页面 | ❌ 不清 |

> 新页 `aria-label` 用「重复报告浏览」而非「重复报告」，避免与常驻卡/`v47` 的「恰好 1 份」计数冲突。

#### 1.4 关键决策 4：packSelected 带父文件夹 —— 可选 pathResolver

**路径口径（唯一公式）**：

```
包内前缀 P(mod) = 逐段 sanitize( deriveSourcePath(mod) )   // 例：前置/SomeMod
  deriveSourcePath 有 sourcePath → 原样归一（__root__ 视为空）
  无 sourcePath / 归一后为空 → 回退 rootFolder（旧行为）
zip 内文件 = P(mod) + '/' + 该文件相对 fileTree 根的路径
```

- **共享父级自然合并**：`前置/A/...` 与 `前置/B/...` 是两个 mod 的 P，写入同一 `前置/` 树，不产生 `前置/前置/` 或 `前置-2`；与 v51 的 `sourcePath=完整 folderPath` 事实一致。
- **逐段净化**：复用与 `sanitizeFileName` 同规则的本地纯函数（每段单独净化，避免整串中的 `/` 被当非法字符删掉）；中文段名逐字保留。
- **同名 -2**：`packTreeToZip` 的 `used` map 改以完整路径为键；重复时把后缀加到**最后一段**（`前置/SomeMod` → `前置/SomeMod-2`），保持旧 `-2` 意图。
- **实现方式对比**：

| 方案 | 做法 | 对既有测试 | 结论 |
|---|---|---|---|
| A：改 `packTreeToZip` 语义（默认带 sourcePath） | 默认值改 | ❌ `v45-compress-path` 全部失效，属掩盖回归 | 不采纳 |
| B：**新增可选第 5 参 `pathResolver`** | 缺省 `undefined` → 逐字旧路径；仅 `packSelected` 传 | ✅ 老调用点零改；`fmActions` 断言 `call[2]===undefined` 仍成立 | **采纳** |
| C：`packSelected` 自建伪树再 `packTreeToZip(...,false)` | 不动 zipService | ⚠️ 需重写 -2 与分组，代码量大且易错 | 不采纳 |

- **`fmCompress` 是否同步？结论：不同步。** 理由：① `fmCompress` 是 v51 明确的「所见即所得 = 顶层就是被选中的那个文件夹」，勾选 `SomeMod` 就该得到 `SomeMod/...`；② 归档视图勾选合成目录 `前置` 已经由 `collectArchiveFiles` 产出 `前置/...`，用户目标已达成；③ 同步会破坏 `v45-compress-path` 的 `Docs/a.txt` 与 `fmActions` 的 `Docs.zip` 断言，属真实回归。用户图二走的是「去打包 → packSelected」，正是本轮改的那条路径。

#### 1.5 关键决策 5：归档目录项数 —— 直接子项数

- **口径**：显示**直接子项数**（子文件夹 + 文件，与 compat 视图 `node.source.children.length` 完全同义），**不**显示递归文件数。图三每个 `[CP] ...` 是 `sourcePath` 投影出的合成目录，`children` 里至少有 `manifest.json` 等，故从 0 变成真实值。
- **实现**：`ArchiveNode` 新增可选 `childCount?: number`，`buildArchiveIndex` 完成后对 `byPath` 全部节点回填 `node.childCount = node.children.length`（O(N)，不改树结构）；`toArchiveVirtualNode` 注入 `childCount: node.childCount`；`FMNodeRow.nodeMeta` 改：
  ```
  const count = typeof node.childCount === 'number'
    ? node.childCount
    : (Array.isArray(node.source?.children) ? node.source.children.length : 0);
  return `${count} 项`;
  ```
- **兼容**：compat 视图节点无 `childCount`，走原分支，`v46-filza-ui.test.tsx:245` 的 `'0 项'` 断言零改。
- **`subtreeCount` 不做**：用户标签是「N 项」且 Filza 惯例为直接子项；递归数放在待明确 Q3 兜底。

#### 1.6 组件结构图

```
FileManagerPage
 ├─ FMNavBar（逐字不改）
 ├─ FMMoreMenu（⋯ 唯一入口；"按 ID 勾选"行移除；dedupe 委托新页）
 ├─ FMSearchBar（+ onClear；清空时联动 clearPackSelection）
 ├─ [移除] IdAutoSelect 卡片（两宿主均不再渲染）
 ├─ DedupeReportPanel（常驻摘要；+ onOpenReport）
 ├─ LibrarySearch（去自动勾选 effect；+ sort 可选）
 ├─ ul.fm-node-list → FMNodeRow（+ childCount 显示口径）
 ├─ DedupeReportPage（新增：全屏记事本）
 └─ FMTaskBar（常态 6 格：去「搜索」；排序/上传/打包/粘贴/压缩保留）

纯函数 / 服务层
 ├─ librarySort.ts    ── decorateVirtualNodesForSort / compareVirtualNodesBySort（去 void mode）
 ├─ archiveTree.ts    ── childCount 回填 / collectSubtreeModIds / resolvePackRelativePath
 ├─ zipService.ts     ── packTreeToZip(+ pathResolver)（默认行为冻结）
 └─ useAppState.tsx   ── packSelected 传 resolver；其余 action 零改
```

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/components/workspace/DedupeReportPage.tsx` | 全屏记事本式重复报告浏览页（分组 / 序号 / 路径分行 / 关闭 / 清空） |
| `tests/v52-search-clear.test.tsx` | 顶部「清空」联动清打包勾选；其余四套不变；底部搜索格与 ID 卡片/菜单行缺席 |
| `tests/v52-sort-effective.test.tsx` | 四模式在 FM 文件列表与搜索树产生真实不同顺序；toast 文案 |
| `tests/v52-dedupe-page.test.tsx` | 新页打开 / 分组 / 内容 / 返回不清 / 清空报告清；两入口统一 |
| `tests/v52-pack-parent-folder.test.ts` | `前置/SomeMod/...` 产物、共享父级合并、老数据/`__root__` 回退、`-2` |
| `tests/v52-archive-child-count.test.tsx` | 归档合成目录显示真实直接子项数；compat 视图仍 `0 项` |
| `docs/class-diagram-v52.mermaid` / `docs/sequence-diagram-v52.mermaid` | 设计图（本文配套） |

**修改**

| 路径 | 改动 | 红线 / 注意 |
|---|---|---|
| `src/types/workspace.ts` | `VirtualNode` 追加可选 `childCount?` / `sortStatusRank?` / `sortFolderPath?` / `sortModId?` | 全部可选，旧字面量与夹具零改动 |
| `src/utils/archiveTree.ts` | `ArchiveNode.childCount?` + `buildArchiveIndex` 回填；新增 `collectSubtreeModIds` / `resolvePackRelativePath` | 纯函数；不读 Blob、不改入参；不碰 v51 路径公式 |
| `src/utils/librarySort.ts` | `compareVirtualNodesBySort` 去 `void mode` 并按 §1.2 实现；新增 `decorateVirtualNodesForSort` | `compareModsBySort` / `compareNodesBySort` / `SORT_LABELS` / `nextSortMode` 零改 |
| `src/components/workspace/FMSearchBar.tsx` | 新增可选 `onClear`，「清空」onClick 追加调用 | 文案 / `aria-label` / 显示条件逐字不动 |
| `src/components/workspace/FMTaskBar.tsx` | 常态删「搜索」格；`onSearch` 改可选弃用 | 其余 6 格文案 / `aria-label` / z-30 / badge 逐字不动 |
| `src/components/workspace/LibraryActionsMenu.tsx` | 删「按 ID 勾选」`MenuRow`；`showIds`/`onToggleIds` 改可选弃用 | 不新增分隔线；其余菜单行顺序与文案逐字不动 |
| `src/components/workspace/LibrarySearch.tsx` | 删 250ms 自动勾选 effect；新增可选 `sort` 并对 children/mods 排序 | ID 命中显示、`folderOnlyHint`、去打包按钮文案逐字不动 |
| `src/components/workspace/DedupeReportPanel.tsx` | 新增可选 `onOpenReport`；展开按钮在传值时改为打开新页 | 未传时行为逐字不变（UploadZone 路径） |
| `src/components/workspace/FMMoreMenu.tsx` | 新增可选 `onOpenReportPage`；传值时用 FM 新页替代旧 Portal 小弹窗 | 「重复报告」菜单行逐字不动；未传时旧弹窗保留 |
| `src/components/workspace/FileManagerPage.tsx` | 删 ID 卡片渲染与 `showIds` state；`FMSearchBar` 接 `onClear`；`handleToggleSort`；`children` 注入排序键；`reportPageOpen` + `DedupeReportPage`；传 `sort` 给 `LibrarySearch` | 五套勾选、`⋯` 其余条目、`data-testid`、`aria-label`、任务栏其余格逐字不动 |
| `src/components/workspace/LocalModLibrary.tsx` | 删 ID 卡片渲染与 `showIds` state；菜单不再传 ID 相关 props | 其余 UI / 文案零改 |
| `src/services/zipService.ts` | `packTreeToZip` 新增可选第 5 参 `pathResolver`，缺省逐字旧行为；`-2` 后缀加到最后一段 | 签名前 4 参、默认值、流式/进度/`writeZip` 零改 |
| `src/hooks/useAppState.tsx` | `packSelected` 传 `pathResolver`（第 3 参显式 `undefined`） | `selectByIds` action、`clearPackSelection`、其余 action 零改 |
| `tests/...`（适配清单见 §9） | 逐条最小适配 | 只改被明确列出的断言，不得删断言掩盖 |

**复用不改（红线）**：`src/utils/systemEntry.ts`、`src/utils/virtualFS.ts`、`src/utils/fsTree.ts`、`src/utils/folderTree.ts`、`src/utils/idSelect.ts`、`src/utils/selectionKeys.ts`、`src/utils/modDedupe.ts`、`src/hooks/workspaceReducer.ts`（零改）、`src/hooks/useFMGesture.ts`、`src/hooks/useUnifiedSelection.ts`、全部编辑器/预览组件、`StatusBar`/`TabBar`/`App`/`PackPanel`/`UploadZone`（UploadZone 仅零改复用）、`vite.config.ts`、`package.json`、`index.css`。

### 3. 数据结构与接口

完整类图见 `docs/class-diagram-v52.mermaid`，摘要：

```mermaid
classDiagram
  class VirtualNode {
    +ref: NodeRef
    +name: string
    +kind: "dir" | "file"
    +isMountPoint: boolean
    +source?: FSTreeNode
    +childCount?: number
    +sortStatusRank?: number
    +sortFolderPath?: string
    +sortModId?: number
  }
  class ArchiveNode {
    +name: string
    +archivePath: string
    +isSynthetic: boolean
    +children: ArchiveNode[]
    +childCount?: number
    +ref: NodeRef
  }
  class ArchiveTreeModule {
    +collectSubtreeModIds(index, node) string[]
    +resolvePackRelativePath(mod) string
    +buildArchiveIndex(mods) ArchiveIndex
    +note: "childCount=children.length（直接子项）"
  }
  class LibrarySortModule {
    +SORT_LABELS: Record~SortMode,string~
    +decorateVirtualNodesForSort(nodes, mods, index, archiveView) VirtualNode[]
    +compareVirtualNodesBySort(a, b, mode) number
    +compareModsBySort(a, b, mode) number
    +note: "旧夹具缺排序键 → 回退名称排序"
  }
  class FMSearchBar {
    +value: string
    +onChange(value) void
    +onClear?() void
    +note: "aria-label=清空搜索 不变"
  }
  class FMTaskBar {
    +onSort() void
    +onSearch?() void
    +note: "常态 6 格，搜索格移除"
  }
  class LibraryActionsMenu {
    +showIds?: boolean
    +onToggleIds?() void
    +note: "ID 勾选行已移除，props 弃用保留"
  }
  class LibrarySearch {
    +sort?: SortMode
    +note: "自动勾选 effect 移除；ID 命中显示保留"
  }
  class DedupeReportPage {
    +entries: DedupeLogEntry[]
    +onClose() void
    +onClearDedupe?() void
    +note: "全屏 Portal；aria-label=重复报告浏览"
  }
  class DedupeReportPanel {
    +entries: DedupeLogEntry[]
    +onClose() void
    +onOpenReport?() void
  }
  class FMMoreMenu {
    +onOpenReportPage?() void
    +onShowDedupe() void
  }
  class FileManagerPage {
    +reportPageOpen: boolean
    +handleToggleSort() void
    +handleSearchClear() void
  }
  class ZipService {
    +packTreeToZip(mods, cb, wrapRootFolder, modWrapFlags, pathResolver?) Blob
    +resolveModFolderName(mod) string
    +sanitizeFileName(name, fallback) string
  }
  class useAppState {
    +packSelected() Promise~void~
    +selectByIds(input) void
    +clearPackSelection() void
  }
  class DedupeLogEntry {
    +kind: DedupeKind
    +batchId: string
    +timestamp: string
    +incoming: ModRef
    +existing: ModRef
    +hint: string
  }

  ArchiveTreeModule ..> ArchiveNode : 回填 childCount
  ArchiveNode --> VirtualNode : toArchiveVirtualNode 注入
  LibrarySortModule ..> VirtualNode : 派生/消费排序键
  FileManagerPage --> LibrarySortModule : handleToggleSort / children
  FileManagerPage --> FMSearchBar : onClear
  FileManagerPage --> FMTaskBar : 6 格
  FileManagerPage --> FMMoreMenu : onOpenReportPage
  FileManagerPage --> DedupeReportPage : reportPageOpen
  FileManagerPage --> LibrarySearch : sort
  DedupeReportPanel ..> DedupeReportPage : onOpenReport
  FMMoreMenu ..> DedupeReportPage : onOpenReportPage
  DedupeReportPage --> DedupeLogEntry : 只读 state.dedupeLog
  useAppState --> ZipService : packSelected 传 pathResolver
  useAppState --> ArchiveTreeModule : resolvePackRelativePath
```

**关键签名（新增 / 变更）**

```ts
// 全部为可选字段，旧字面量零改动
interface VirtualNode {
  /* 既有字段 */
  childCount?: number;        // 直接子项数（归档视图注入）
  sortStatusRank?: number;    // 0=子树含 outdated，1=否则
  sortFolderPath?: string;    // archivePath / formatModFullPath(mod)
  sortModId?: number;         // 子树最小 nexusModId
}

// archiveTree.ts（纯函数）
interface ArchiveNode { /* 既有字段 */ childCount?: number; }
function collectSubtreeModIds(index: ArchiveIndex, node: ArchiveNode): string[];
function resolvePackRelativePath(mod: LocalMod | null | undefined): string; // 前缀，不含文件名

// librarySort.ts（纯函数）
function decorateVirtualNodesForSort(
  nodes: VirtualNode[], mods: LocalMod[],
  index: ArchiveIndex | null, archiveView: boolean,
): VirtualNode[];
function compareVirtualNodesBySort(a: VirtualNode, b: VirtualNode, mode: SortMode): number;

// zipService.ts（第 5 参可选；前 4 参与默认值冻结）
function packTreeToZip(
  mods: LocalMod[], onProgress?: ProgressCallback,
  wrapRootFolder = true, modWrapFlags?: boolean[],
  pathResolver?: (mod: LocalMod) => string,
): Promise<Blob>;

// packSelected 的调用形态（第 3 参显式 undefined，保证既有断言 call[2]===undefined）
packTreeToZip(mods, cb, undefined, undefined, resolvePackRelativePath);

// 组件新增可选 props
interface FMSearchBarProps { /* 既有 */ onClear?: () => void; }
interface FMTaskBarProps { /* 既有 */ onSearch?: () => void; } // 不再渲染
interface LibraryActionsMenuProps { showIds?: boolean; onToggleIds?: () => void; } // 弃用壳
interface DedupeReportPanelProps { entries; onClose; onOpenReport?: () => void; }
interface FMMoreMenuProps { /* 既有 */ onOpenReportPage?: () => void; }
interface LibrarySearchProps { /* 既有 */ sort?: SortMode; }
```

**状态字段表**

| 字段 | 位置 | 会话/持久 | 本轮改动 |
|---|---|---|---|
| `state.selectedPackIds` | `WorkspaceState` | 会话 + `saveMeta` 持久化 | ❌ 结构零改；新增「顶部清空」写口（复用 `clearPackSelection`） |
| `state.librarySort` | `WorkspaceState` | 会话 | ❌ 零改；FM 新增共用 `handleToggleSort` 仅多一次 dispatch + toast |
| `state.dedupeLog` | `WorkspaceState` | 会话 | ❌ 零改；新页只读 |
| `state.fmSelectedNodeKeys` 等其余四套 | `WorkspaceState` | 会话 | ❌ 零改；顶部清空不触碰 |
| `APP_CONFIG.storageKeys.showIds` | `config/index.ts` | 常量 | ❌ 零改（v24-U1b 契约） |
| `reportPageOpen` | `FileManagerPage` 局部 `useState` | 会话，不持久化 | ✅ 新增 |
| `VirtualNode` 四个可选键 | 渲染派生 | 会话，不进 state | ✅ 新增 |
| `SCHEMA_VERSION` | `dbService.ts` | 持久 | ❌ 保持 4 |

### 4. 程序调用流程

**① 搜索 / 顶部清空联动（完整版见 `docs/sequence-diagram-v52.mermaid`）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant SB as FMSearchBar
  participant P as FileManagerPage
  participant A as useAppState
  participant LS as LibrarySearch
  U->>SB: 粘贴 1915, 2400
  SB->>P: onChange(query)
  P->>A: setLibraryQuery(query)
  A-->>LS: hits 按 ID 命中显示（searchLibraryByIds）
  Note over LS: 自动勾选 effect 已移除：不再调 selectByIds
  U->>SB: 点「清空搜索」
  SB->>A: onChange('')
  SB->>P: onClear?.()
  P->>P: 仅当 selectedPackIds.length>0
  P->>A: clearPackSelection()
  A->>A: CLEAR_ALL_PACK_SELECT + saveMeta([]) + toast
  Note over A: selectedUpdateIds / folderTreeUi / fmSelectedNodeKeys 零触碰
```

**② 排序切换产生真实差异**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant TB as FMTaskBar / ⋯菜单
  participant P as FileManagerPage
  participant L as librarySort
  participant R as workspaceReducer
  U->>TB: 点「排序」/「排序切换」
  TB->>P: onSort
  P->>L: nextSortMode(sort) → status
  P->>R: SET_LIBRARY_SORT
  P->>P: pushToast('已切换排序：状态优先')
  P->>L: decorateVirtualNodesForSort(children, mods, archiveIndex, archiveView)
  L->>L: 子树 mod → sortStatusRank / sortFolderPath / sortModId
  P->>L: [...nodes].sort(compareVirtualNodesBySort(_, _, 'status'))
  L-->>P: outdated 子树置顶，其余按名称
  P-->>U: 列表顺序可见变化 + toast 反馈
```

**③ 重复报告新页（两入口统一）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant M as ⋯ / 常驻摘要卡
  participant P as FileManagerPage
  participant D as DedupeReportPage
  participant S as state.dedupeLog
  U->>M: 点「重复报告」/「展开重复报告」
  M->>P: onOpenReportPage / onOpenReport
  P->>P: setReportPageOpen(true)
  P->>D: render(entries = state.dedupeLog)
  D->>S: 按 batchId 分组只读
  D-->>U: 全屏记事本（序号 / 分组 / 路径分行 / 可滚动）
  alt 点「返回」或遮罩 / Escape
    D->>P: onClose() → setReportPageOpen(false)
    Note over S: dedupeLog 不清空
  else 点「清空报告」
    D->>P: onClearDedupe()
    P->>S: CLEAR_DEDUPE_LOG
    D->>P: onClose()
  end
```

**④ packSelected 带父目录 + 归档项数**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant LS as LibrarySearch
  participant PP as PackPanel
  participant H as useAppState.packSelected
  participant T as archiveTree.resolvePackRelativePath
  participant Z as packTreeToZip
  participant D as downloadBlobFile
  U->>LS: 勾选「前置」下 ContentPatcher → 去打包（已选 1）
  LS->>PP: onGoPack
  PP->>H: packSelected()
  H->>T: resolvePackRelativePath(mod) → '前置/ContentPatcher...'
  H->>Z: packTreeToZip(mods, cb, undefined, undefined, resolver)
  Z->>Z: 逐段 sanitize；shouldWrap=true → 前缀 + 相对路径
  Z-->>H: Blob（前置/ContentPatcher.../manifest.json）
  H->>D: downloadBlobFile(blob, 'Mods.zip')
  Note over H,Z: fmCompress 不传 resolver，v45 所见即所得零改
  U->>P: 进入归档目录「①前置」
  P->>T: buildArchiveIndex → childCount = children.length
  T-->>P: 合成目录 [CP] xxx 的 childCount > 0
  P-->>U: 行尾显示「N 项」而非 0
```

### 5. Anything UNCLEAR（待拍板，均给推荐默认值，按推荐实现不阻塞）

| # | 待明确 | 推荐默认值 | 影响 / 变更点 |
|---|---|---|---|
| Q1 | 去掉自动勾选后，`searchLibraryByIds` 的**按 ID 搜索命中显示**是否保留？ | **保留**。用户只说「默认选中也不显示，直接去掉」，讲的是勾选副作用；命中树是搜索本身 | `LibrarySearch` 只删 effect；`v44-search` 命中/文件夹标注断言保留，仅勾选断言改为 `[]` |
| Q2 | 「按 ID 勾选」卡片是只在 FM 工作区去掉，还是连 LocalModLibrary 一起？ | **两处都去掉**（同一功能；且菜单行是共享组件，只去一处会留下无法开启的孤儿入口） | `LocalModLibrary.tsx` 同步删渲染；`v24-U1` 适配 |
| Q3 | 「N 项」是直接子项数还是递归文件数？ | **直接子项数**（文件夹 + 文件），与 compat 视图 `source.children.length` 同义 | `childCount = children.length`；不做 `subtreeCount` |
| Q4 | `packSelected` 是否影响 `fmCompress`？ | **不影响**。fmCompress 是「选哪个文件夹压哪个文件夹」的所见即所得；图二走的是 packSelected | `fmCompress` 一行不改；`v45`/`fmActions` 零改 |
| Q5 | `sourcePath === '__root__/'`（散文件虚拟文件夹）如何打包？ | **回退 `rootFolder`**（旧行为），不生成空前缀或根目录散文件 | `resolvePackRelativePath` 归一后为空即回退 |
| Q6 | 老数据无 `sourcePath` 时？ | **回退 `rootFolder`**，逐字旧产物；不尝试 `groupPath` 猜测（避免误加父层） | 老库零迁移 |
| Q7 | 搜索态是否也要响应排序切换？ | **要**。`LibrarySearch` 接收可选 `sort`，默认 `'name'`；这样图一搜索页点排序也有反应 | 默认顺序不变，`v25/v26/v44` 零改 |
| Q8 | 顶部「清空」在勾选数为 0 时是否也弹 toast？ | **不弹**（FM 侧加 `length>0` 守卫），避免清空纯文本时噪音 | `clearPackSelection` 本身零改 |
| Q9 | 新页是否替代 `UploadZone` 的折叠卡？ | **不替代**。该卡由 `v44-dedupe-log` 锁定且位于上传区语境；只把 FM 两个宿主统一到新页 | `UploadZone` 零改 |
| Q10 | 排序 toast 文案是否算「既有文案」需冻结？ | 属**新增文案**，取 `SORT_LABELS[next]` 唯一来源：`已切换排序：${label}` | 仅 FM 页新增；不覆盖任何旧文案 |

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@^18.3.1`、`vite@^5.4.10`、`vite-plugin-pwa@^0.20.5`、`tailwindcss@^3.4.14`、`vitest@^2.1.9`、`@zip.js/zip.js@~2.25.1`、`jszip@^3.10.1`（测试 oracle）。排序键派生、记事本页、路径解析全部用现有纯函数与 Tailwind/CSS 变量；不引入路由库、虚拟列表、图标库或 UI 框架。

### 7. 任务列表（5 个，按依赖顺序；T05 为集成回归枢纽）

**T01 · 契约与纯函数基座**（P0，依赖：无）
文件：`src/types/workspace.ts`（`VirtualNode` 四个可选字段）、`src/utils/archiveTree.ts`（`childCount` 回填 / `collectSubtreeModIds` / `resolvePackRelativePath`）、`src/utils/librarySort.ts`（排序键派生与比较器骨架）、`src/config/index.ts`（核对 `showIds` 键零改）、`package.json`（核对零新增）
验收：`npm run typecheck` 通过；`v51-archive-tree` / `v51-compress-wysiwyg` / `v51-legacy-compat` 全绿；旧字面量构造 `VirtualNode` 零改；`SCHEMA_VERSION` 不变；零新增依赖。

**T02 · UI 减项与顶部清空联动**（P0，依赖：T01）
文件：`src/components/workspace/FMSearchBar.tsx`、`src/components/workspace/FMTaskBar.tsx`、`src/components/workspace/LibraryActionsMenu.tsx`、`src/components/workspace/LibrarySearch.tsx`、`src/components/workspace/IdAutoSelect.tsx`（弃用注释）、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/LocalModLibrary.tsx`、`tests/v52-search-clear.test.tsx`
验收：卡片/菜单行/底部搜索格/自动勾选全部消失；顶部「清空」同时清 `selectedPackIds` 且不动其余四套；`v25-qa-action` / `v4` / `v40-workspace-settings:228` 零改通过；§9 适配清单内旧断言逐条改完且全绿。

**T03 · 排序真正生效 + 归档项数显示**（P0，依赖：T01）
文件：`src/utils/librarySort.ts`、`src/utils/archiveTree.ts`、`src/components/workspace/FileManagerPage.tsx`（`handleToggleSort` / `children` 派生 / 传 `sort`）、`src/components/workspace/LibrarySearch.tsx`、`src/components/workspace/FMNodeRow.tsx`、`tests/v52-sort-effective.test.tsx`、`tests/v52-archive-child-count.test.tsx`
验收：四模式在 FM 列表与搜索树均有可观察顺序差异；toast 文案取 `SORT_LABELS`；归档合成目录显示真实直接子项数；compat 视图仍 `0 项`；`v23-ui` / `v12-feature-ui` / `v46-filza-ui:245,475` 零改通过。

**T04 · 重复报告记事本式新页与入口统一**（P1，依赖：T01）
文件：`src/components/workspace/DedupeReportPage.tsx`（新）、`src/components/workspace/DedupeReportPanel.tsx`、`src/components/workspace/FMMoreMenu.tsx`、`src/components/workspace/FileManagerPage.tsx`、`tests/v52-dedupe-page.test.tsx`
验收：⋯ 与常驻摘要卡两入口打开同一全屏页；按 `batchId` 分组、序号、路径分行、可滚动；「返回」不清日志、「清空报告」清日志；`UploadZone` 零改；`v44-dedupe-log` / `v47-filza-tap:224-242` / `v48-unified-more-menu` 零改通过；iOS 15.4 不用 `<dialog>`/`:has()`/Popover API。

**T05 · packSelected 父目录 + 全量回归 + 文档**（P0，依赖：T02, T03, T04）
文件：`src/services/zipService.ts`、`src/hooks/useAppState.tsx`、`src/utils/archiveTree.ts`（`resolvePackRelativePath` 定稿）、`tests/v52-pack-parent-folder.test.ts`、`tests/v45-compress-path.test.ts`（回归零改核对）、`tests/fmActions.test.tsx`（回归零改核对）、`docs/system_design-v52.md`、`docs/class-diagram-v52.mermaid`、`docs/sequence-diagram-v52.mermaid`
验收：packSelected 产物含 `前置/ContentPatcher.../...`，共享父级合并无重复层；老数据/`__root__` 回退旧行为；`fmCompress` 与 `Mods.zip` 零改；`npm test` ≥ 1052 项全绿（新增另计）；`npm run build` 通过；iOS 15.4 清单逐项打勾。

```mermaid
graph LR
  T01[T01 契约/纯函数基座] --> T02[T02 UI 减项 + 清空联动]
  T01 --> T03[T03 排序生效 + 项数]
  T01 --> T04[T04 重复报告新页]
  T02 --> T05[T05 打包父目录 + 全量回归 + 文档]
  T03 --> T05
  T04 --> T05
  T01 -.纯函数回归.-> T05
```

### 8. 共享知识（跨文件约定）

1. **减项不删接口**：`selectByIds` action、`appConfig.storageKeys.showIds`、`IdAutoSelect.tsx` 文件、`onSearch`/`showIds`/`onToggleIds` props 全部保留为兼容壳；只移除**渲染与自动触发**。这是 1052 项低风险通过的关键。
2. **五套勾选隔离**：顶部「清空」只写 `selectedPackIds`（复用 `clearPackSelection`），**绝不**碰 `selectedUpdateIds` / `folderTreeUi` / `fmSelectedNodeKeys` / 第五套以外的任何状态；`fmActions` 的隔离断言不得改。
3. **排序键是渲染派生**：`VirtualNode` 的四个可选键不进 `WorkspaceState`、不持久化；旧夹具缺键时比较器必须回退名称排序；`kindOrder`（dir 先）永远是第一关键字。
4. **路径公式唯一来源**：包内前缀 = 逐段净化的 `deriveSourcePath(mod)`；`sourcePath` 是完整 `folderPath`（含「前置」），**不是**末级 `rootFolder`；只有缺字段或 `__root__` 才回退 `rootFolder`。`packTreeToZip` 前 4 参与默认值冻结，第 5 参仅 `packSelected` 使用。
5. **childCount 口径**：= `ArchiveNode.children.length`（直接子项），仅归档视图注入；compat 视图继续读 `source.children.length`；不做递归计数。
6. **报告语义三分**：常驻卡「关闭」= 清日志（旧）；新页「返回」= 只关页；新页「清空报告」= 清日志 + 关页。新页 `aria-label="重复报告浏览"` 与常驻卡「重复报告」不得混用。
7. **入口唯一性**：FM 页的 ⋯ 是「更多操作」唯一触发器；「重复报告」菜单行与「排序切换」菜单行文案/位置逐字不动；新页不新增菜单项。
8. **iOS 15.4**：全屏页用 `Portal + fixed inset-0 + z-[60]`，不用 `<dialog>` / Popover API / `:has()`；滚动用 `modal-scroll` 与 `overscroll-contain`；路径行 `break-all` 防中文长名溢出。
9. **禁止掩盖回归**：§9 未列出的断言若因改动失败，先回退对应子步骤并复核设计，不得直接改断言。

### 9. 测试计划

**必须保持绿（零修改，覆盖 1052 项主体）**

| 测试文件 | 锁定内容 | 本轮处理 |
|---|---|---|
| `v34-zip` / `v40-zip-native` / `v44-full-extract` / `v18-zip` / `parser` / `p1-orphan-budget-skip` | 导入拆解 / 垃圾过滤 / 预算 | 导入层零改 → 零改通过 |
| `v51-archive-tree` / `v51-import-junk` / `v51-compress-wysiwyg` / `v51-fm-archive-ui` / `v51-legacy-compat` | 归档树、所见即所得压缩、兼容 | 仅追加可选字段/纯函数 → 零改通过 |
| `virtualFS` / `v23-folder-tree` / `v26-folder-check` / `v16-search` / `v4`（idSelect 部分） | ref 编解码、挂载点、ID 纯函数 | 零改动通过 |
| `v25-qa-action` / `v4.test.ts:151` | `selectByIds` action 层真实写入与提示 | action 保留 → 零改通过 |
| `v40-workspace-settings:222-232` | 关键词不触发 `selectByIds`、四套勾选不变 | 零改通过 |
| `v45-compress-path` / `fmActions`（除新增断言外） | `packTreeToZip` 默认包裹、`-2`、`Mods.zip`、`fmCompress` | 前 4 参与默认值冻结 → 零改通过 |
| `v23-ui:224` / `v12-feature-ui:642,689` | 本地库排序（卡片树） | 比较器零改、toast 仅 FM → 零改通过 |
| `v34-dedupe` / `v44-dedupe-log` / `v48-unified-more-menu` / `v47-filza-tap:224-242` | 去重日志、上传区面板、菜单项、常驻卡唯一性 | UploadZone 零改、新页 aria-label 分离 → 零改通过 |
| `v46-filza-ui:237-252`（项数） | compat 视图 `'0 项'` | `childCount` 缺省回退 → 零改通过 |

**预期最小适配（逐条，均只改被列出的断言，不删断言）**

| # | 测试文件:行 | 原断言 | 适配后 |
|---|---|---|---|
| A1 | `tests/v24-ui.test.tsx:141-158` U1 | `showIds=true` → `[aria-label="按 ID 勾选模组"]` 非空；点菜单「按 ID 勾选」→ localStorage true 且卡片出现 | 改为断言该卡片**恒为 null**、菜单**不含**「按 ID 勾选」行；`U1b:160-162`（storage key）**零改** |
| A2 | `tests/v13-fix.test.ts:483-489` | 取标题为「按 ID 勾选」的 menuitem 做 mousedown+click，断言 `onToggleIds` 调 1 次 | 取「排序切换」行做同样的 mousedown+click 序列（验证菜单不误关），删 `onToggleIds` 断言；其余断言零改 |
| A3 | `tests/v47-filza-tap.test.tsx:245-262` | 搜索展开 + `showIds=true` → 卡片出现 | 改为卡片恒不出现；展开入口由 `allByLabel('搜索')[0]` 改 `byLabel('展开搜索')` |
| A4 | `tests/v48-unified-more-menu.test.tsx:203-207` | 标题列表含 `'按 ID 勾选'` | 列表删该项，其余 5 项逐字保留 |
| A5 | `tests/v46-filza-ui.test.tsx:443-447` | 8 个入口含 `'搜索'` | 改 7 个（去 `'搜索'`，保留「打包所选」textContent 断言） |
| A6 | `tests/v46-filza-ui.test.tsx:466-473` | `allByLabel('搜索')[0]` 展开搜索 | 改 `byLabel('展开搜索')`；`搜索模组库`/`收起搜索` 锚点断言零改 |
| A7 | `tests/v25-features.test.tsx:250-266`、`281-294` | `selectByIds` 被调 1 次 | 改 `not.toHaveBeenCalled()`；命中显示 Alpha/Beta/Gamma 与防抖去重语义改为「只展示一次命中、不勾选」 |
| A8 | `tests/v25-qa-boundary.test.tsx:186-199` | 逐字符输入仅触发一次 `selectByIds` | 改「逐字符输入全程不触发 `selectByIds`，命中树稳定」；`201-211` 零改 |
| A9 | `tests/v44-search.test.tsx:112-127` | `selectedPackIds` 等于 `['real']` | 改 `[]`；「文件夹只显示不勾选 + `[data-testid="entry-kind"]`」断言零改；`129-140` 零改 |

> `v14-ui` / `v14-extra` / `v12-bugfix` / `v13-fix` / `v20-flow` / `v20-actions` / `v21-fix` 中只传 `showIds`/`onToggleIds` 字面量的用例**零改**（props 保留为可选）。若实测某处因 `MenuRow` 减少导致按序号取菜单项失败，改为按**标题文本**定位，不得删除校验。

**新增测试（要点）**

- `tests/v52-search-clear.test.tsx`：① 卡片/菜单行/底部搜索格均不存在；② 粘贴 ID 只命中显示不勾选；③ 点「清空搜索」后 `query===''` 且 `selectedPackIds===[]`，`selectedUpdateIds`/`folderTreeUi.checkedFolderKeys`/`fmSelectedNodeKeys` 逐项不变；④ 勾选为 0 时清空不弹 toast。
- `tests/v52-sort-effective.test.tsx`：① 构造 `outdated`/`latest` 混合节点，四种模式得到四组不同顺序（至少 status 与 name 不同、folder 与 modId 不同）；② dir 先于 file 恒定；③ 无排序键的旧节点仍按名称；④ 底部与 ⋯ 两入口都 dispatch 正确模式并 toast `SORT_LABELS` 文案；⑤ 搜索树传 `sort` 后顺序变化。
- `tests/v52-dedupe-page.test.tsx`：① 两个入口均打开唯一 `[aria-label="重复报告浏览"]`；② 按 `batchId` 分组、`DUPE_KIND_LABELS` 文案、两侧路径分行可见；③ 「返回」不清 `dedupeLog`；④ 「清空报告」清日志并关闭；⑤ 常驻卡仍恰好 1 份 `[aria-label="重复报告"]`。
- `tests/v52-pack-parent-folder.test.ts`：JSZip oracle 验 `前置/ContentPatcher-1915/manifest.json` 形态；两个 mod 共享 `前置` 不重复层；同名 mod 得 `前置/SomeMod-2/...`；无 `sourcePath` 与 `__root__` 回退旧产物；`packTreeToZip` 不传 resolver 的旧用例仍绿。
- `tests/v52-archive-child-count.test.tsx`：归档视图合成目录 `前置/[CP] xxx` 显示真实 `N 项`（>0），compat 视图仍 `0 项`；`NodeMeta` 不递归计数。

**iOS 15.4 真机验收清单**：主屏启动 → 工作区无「按 ID 勾选」卡、无底部搜索按钮 → 粘贴 ID 只看到命中树、不被自动勾选 → 点顶部「清空」文本与打包勾选同清 → 点底部/⋯ 排序，列表顺序与 toast 同时变化 → 归档目录「①前置」显示真实「N 项」 → ⋯「重复报告」打开全屏记事本、可滚动、返回不清/清空报告清 → 搜索树勾选模组「去打包」所得 `Mods.zip` 解压含 `前置/模组文件夹/...` → FM「压缩所选」仍所见即所得 → 其余入口/文案/勾选照常。

### 10. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| 有人把「减项」做成删文件 / 删 action | §1.1 对比表与 §8-1 为决策依据；兼容壳保留是 1052 项低风险通过的前提 |
| 排序键在挂载点视图取不到 mod | 缺省键 → 比较器回退名称排序（与 v51 一致），toast 仍给反馈；不崩 |
| 归档目录 `childCount` 回填时机 | `buildArchiveIndex` 返回前一次性对 `byPath` 回填；纯函数不改入参；`v51` 用例零改 |
| 报告页与常驻卡 aria-label 撞车 | 新页固定 `重复报告浏览`，常驻卡保留 `重复报告`；`v47` 计数断言零改 |
| `packTreeToZip` 新参被误传成第 3 参 | `packSelected` 显式 `packTreeToZip(mods, cb, undefined, undefined, resolver)`；`fmActions:403` 锁定 `call[2]===undefined` |
| 老数据无 `sourcePath` 被误加父层 | Q5/Q6 明确回退 `rootFolder`；新单测锁定；零迁移、零改库 |
| 搜索态排序改动波及旧断言 | `sort` 默认 `'name'`；`v25/v26/v44` 零改通过 |
| 适配清单外的断言失败 | 先回退对应子步骤并复核本文；**禁止改断言掩盖行为回归** |

---

## 给工程师的实现顺序摘要

1. **先跑 `npm test` 记基线（104 文件 / 1052 项全绿），再动 T01。**
2. **T01**：`workspace.ts` 加 4 个可选字段 → `archiveTree.ts` 回填 `childCount`、加 `collectSubtreeModIds`/`resolvePackRelativePath`（纯函数，先写单测锁住「前置/SomeMod」公式）→ `librarySort.ts` 加派生与比较器骨架（**旧夹具缺键必须回退名称**）→ 核对 `config`/`package.json` 零改。
3. **T02**：先把三个「渲染/触发」开关关掉（ID 卡片两处、菜单行、底部搜索格、LibrarySearch effect），再给 `FMSearchBar` 加 `onClear` 并在 FM 页接 `clearPackSelection`（**加 `length>0` 守卫**）→ 按 §9 A1–A9 逐条适配断言，改一条跑一条。
4. **T03**：在 FM `children` 注入排序键、抽 `handleToggleSort` 共享给底栏与 ⋯（toast 用 `SORT_LABELS`）→ `FMNodeRow` 读 `childCount` → `LibrarySearch` 接可选 `sort`（默认 name）→ 跑 `v46/v23/v12/v25/v44` 回归。
5. **T04**：新建 `DedupeReportPage`（Portal + fixed inset-0 + z-[60]，不用 `<dialog>`），给 `DedupeReportPanel`/`FMMoreMenu` 加可选委托 prop，FM 页持有唯一 `reportPageOpen` → **`UploadZone` 一行不改** → 跑 `v44-dedupe-log`/`v47`/`v48`。
6. **T05**：`packTreeToZip` 加可选第 5 参（前 4 参与默认值冻结；`-2` 加到最后一段）→ `packSelected` 显式 `undefined, undefined, resolver` → `fmCompress` 一行不改 → 全量 `npm test` + `npm run build` + iOS 15.4 清单 → 结论回填本文与两份 `.mermaid`。
7. **红线提醒**：全程不改 `virtualFS.ts`/`fsTree.ts`/`folderTree.ts`/`idSelect.ts`/`workspaceReducer.ts`/五套勾选/`SCHEMA_VERSION`/`package.json`；不改任何未列出的旧文案、aria-label、data-testid；发现冲突先回退该子步骤，**绝不用改断言掩盖行为回归**。

---

## 11. 实现结论回填（工程师 · 寇豆码 Kou）

### 11.1 任务状态

| 任务 | 状态 | 关键落点 |
|---|---|---|
| T01 契约与纯函数基座 | ✅ 完成 | `VirtualNode` 四可选键；`childCount` 回填；`collectSubtreeModIds` / `resolvePackRelativePath`；排序键派生 + 四模式比较器（缺键回退名称）。先写 `tests/v52-pack-parent-folder.test.ts` 锁住「前置/SomeMod」公式，6 条纯函数测试先行通过。 |
| T02 UI 减项与顶部清空联动 | ✅ 完成 | 四处渲染/触发全关：`IdAutoSelect` 两宿主、菜单「按 ID 勾选」行、底栏搜索格、250ms 自动勾选 effect。`FMSearchBar.onClear` + FM 页 `length>0` 守卫。A1~A9 逐条适配、改一条跑一条。 |
| T03 排序生效 + 归档项数 | ✅ 完成 | `handleToggleSort` 共享底栏与 ⋯（toast 取 `SORT_LABELS`）；FM `children` 派生排序键；`FMNodeRow.nodeMeta` 优先 `childCount`；`LibrarySearch.sort` 默认 `'name'`。**发现并修复真实缺口**：命中树顶层 `tree.roots` 原本未参与排序，现仅在 `sort !== 'name'` 时排序，保证旧顺序零改。 |
| T04 重复报告新页 | ✅ 完成 | `DedupeReportPage` Portal + `fixed inset-0 z-[60]` / `aria-label="重复报告浏览"`；两入口统一 FM 唯一 `reportPageOpen`；语义三分；`UploadZone` 零改。 |
| T05 packSelected 父目录 + 回归 + 文档 | ✅ 完成 | `packTreeToZip` 第 5 参 `pathResolver` 可选、前 4 参与默认值冻结、`-2` 加到最后一段；`packSelected` 显式 `undefined, undefined, resolver`；`fmCompress` / `Mods.zip` 零改；本文与两份 mermaid 回填。 |

### 11.2 验证结果

- 基线：`npm test` = **104 文件 / 1052 项全绿**（动手前实测）。
- 交付：`npm test` = **109 文件 / 1080 项全绿**（原 1052 + 新增 28：v52 五个测试文件 9+4+6+5+4=28）。
- `npx tsc --noEmit` 通过；`npm run build` 通过（仅有既存 >500kB chunk 提示）。
- 全局一致性审查：**IS_PASS: YES**（详见 11.4）。
- 新增测试文件：`v52-pack-parent-folder.test.ts`、`v52-search-clear.test.tsx`、`v52-sort-effective.test.tsx`、`v52-dedupe-page.test.tsx`、`v52-archive-child-count.test.tsx`。

### 11.3 §9 A1~A9 适配清单（逐条）

| # | 文件:行（适配后） | 改动 |
|---|---|---|
| A1 | `tests/v24-ui.test.tsx:143` | U1 改断言卡片恒 null + 菜单不含「按 ID 勾选」；U1b 存储键零改。 |
| A2 | `tests/v13-fix.test.ts:483` | 取「排序切换」行做 mousedown+click，断言 `onToggleSort` 1 次；连带修复因 V13-13 中断导致的 V13-15 级联失败。 |
| A3 | `tests/v47-filza-tap.test.tsx:246` | 卡片恒不出现；展开入口改 `byLabel('展开搜索')`。 |
| A4 | `tests/v48-unified-more-menu.test.tsx:204` | 标题列表删「按 ID 勾选」，其余 5 项逐字保留。 |
| A5 | `tests/v46-filza-ui.test.tsx:444` | 8 入口改 7（去「搜索」），「打包所选」textContent 断言保留。 |
| A6 | `tests/v46-filza-ui.test.tsx:468` | 展开入口改 `byLabel('展开搜索')`；两锚点零改。 |
| A7 | `tests/v25-features.test.tsx:252,282` | 两处 `selectByIds` 断言改 `not.toHaveBeenCalled()`；命中显示保留。 |
| A8 | `tests/v25-qa-boundary.test.tsx:187` | 逐字符输入全程不触发 `selectByIds`，命中树稳定；`202-212` 零改。 |
| A9 | `tests/v44-search.test.tsx:113` | `selectedPackIds` 改 `[]`；文件夹标注与 `130-141` 零改。 |

**清单外适配 2 项（透明记录）**：`tests/v48-unified-more-menu.test.tsx:300` 与 `tests/v50-fm-mount-ops.test.tsx:167` 的「常态 7 格」断言同步为 6 格。二者是设计 §0-1d / §2 明确要求的 **7 格 → 6 格** 口径，不是掩盖行为回归；多选态 8 格断言零改。除此之外无清单外失败。

### 11.4 全局一致性审查

1. **减项彻底且接口壳保留**：全库仅 `IdAutoSelect.tsx` 自声明与注释提及组件，两宿主零 import / 零渲染；`selectByIds` action、`storageKeys.showIds`、`onSearch`/`showIds`/`onToggleIds` props 全保留；底栏 6 格、无 `aria-label="搜索"`。
2. **顶部清空只清第五套之外的一组**：`handleSearchClear` 仅在 `selectedPackIds.length>0` 时调 `clearPackSelection`；`selectedUpdateIds`/`folderTreeUi`/`fmSelectedNodeKeys` 不变（新测试逐项断言）。
3. **排序四模式可观察差异**：比较器四组顺序互异；dir 恒先；旧夹具缺键四模式均回退名称；底栏与 ⋯ 两入口 dispatch 正确并 toast `SORT_LABELS`。
4. **报告页**：两入口唯一实例；`aria-label="重复报告浏览"` 与常驻卡「重复报告」分离；返回不清 / 清空报告清 / 常驻卡关闭清；`UploadZone` 零 diff。
5. **打包**：产物含 `前置/ContentPatcher.../...`，共享父级无重复层，同名 `-2` 加末段，老数据/`__root__` 回退 `rootFolder`；`fmCompress` 与 `buildPackFileName` 零改；`packTreeToZip` 前 4 参与默认值冻结。
6. **数据层零串台**：`workspaceReducer.ts`、五套勾选数据层、`SCHEMA_VERSION`、持久化白名单、`package.json`、`vite.config.ts` 全部零 diff。
7. **无重复实现 / 循环依赖**：`librarySort → archiveTree → types/workspace` 单向；`zipService` 不反向依赖 `archiveTree`，路径解析由 `useAppState` 注入。

### 11.5 给 QA 的重点回归提示

- iOS 15.4 真机：⋯ 与常驻卡两入口打开全屏记事本，滚动顺滑、长中文路径不溢出；返回不清日志、清空报告清日志；常驻卡「关闭」仍清日志。
- 打包链路：搜索树勾选「前置」下模组 → 去打包 → `Mods.zip` 解压含 `前置/模组文件夹/...`；FM「压缩所选」仍所见即所得（`Docs/a.txt` 形态）。
- 排序：底栏与 ⋯ 各点一次，列表/命中树顺序与 toast 同时变化；老库无 `sourcePath` 时退化为名称序。
- 归档视图：合成目录行尾显示真实「N 项」；compat 视图空目录仍「0 项」。
- 清空：顶部清空同时清文本与打包勾选；勾选为 0 时不弹 toast；其余四套勾选保持。

### 11.6 已知遗留

- `LibrarySearch` 非嵌入态的说明段落仍含「粘贴多个模组 ID 将自动勾选命中的本地模组」旧文案：该文案未在 §9 适配清单内，按「不改任何未列出的旧文案」红线逐字保留；实际行为已改成只命中显示。如需修订，属独立文案变更请求。
- 既有 Vite chunk >500kB 提示为基线既存，非本轮引入。
