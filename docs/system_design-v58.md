# 星露谷 N 网模组管理 PWA — v58 增量设计 + 有序任务列表

> 架构师：高见远（Gao） · 基线：v57 / commit `840a2ba` · 状态：**仅设计，不含代码实现**
> 本文所有行号基于 `840a2ba` 实际源码（已逐文件核对）。
> 说明：用户列出的文件路径与仓库实际一致；最初目录列举被工具 100 条上限截断，已用内容搜索重新定位确认。

---

## 0. 读码结论摘要（先给主理人吃定心丸）

动笔前已通读 6 大类共 30+ 个文件。三个最关键的事实：

1. **「恢复底部删除/移动按钮」的页面侧接线其实还在。** `FileManagerPage.tsx:1374-1375` 仍在传 `canDelete / onDelete`，`:1398` 仍在传 `onMove`，`FMTaskBarProps` 里 `onDelete/canDelete/onMove/canMove` 也还在。v56 只是**删掉了组件内部的 `<TaskButton>` 渲染**。所以本轮 UI 改动量比预期小，核心难点不在按钮，而在**合成目录的数据层可写化**。
2. **合成目录（归档投影）不是"一个节点"，而是"一个 archivePath 前缀下的真实节点集合"**，且可能横跨多个 LocalMod。这是本次唯一真正的设计难点，见 §2.2。
3. **删除缓存功能虽然"没作用"，但代码路径是完整闭环的**（UI→props→action→dbService→测试），必须按 §2.1 的清单逐层拆干净，否则会留下 `noUnusedLocals` 编译错误或 type 残留。

另有一处**必须提醒主理人**：`FM_GESTURE` 7 键被 `tests/v54-gesture.test.ts` 与 `tests/v53-row-remove-swipe.test.ts` 以 `Object.keys(...).toHaveLength(7)` 冻结。删右滑后 `minDeltaX:60` 将**没有任何生产代码引用**。设计给出两个方案（见 §2.3 / §7-Q1），默认按"保留 7 键字面量"执行以守住硬约束。

---

## 1. 需求逐项落点

### 1.1 需求1：移除清理缓存功能

| 文件 | 函数/组件 | 当前行为 | 目标行为 |
|---|---|---|---|
| `src/types/cacheCleanup.ts` | 整个文件 | 定义 `CacheScanResult` / `CacheCleanResult` / `CompactOutcome` | **整文件删除** |
| `src/components/workspace/CacheCleanupDialog.tsx` | 默认导出组件 | 扫描→预览→确认→单事务清理，z-[60] Portal | **整文件删除** |
| `src/components/workspace/LibraryActionsMenu.tsx` | `import:16,20`、`props:78-79`、`解构:260-261`、`state:264-265`、`MenuRow:557-569`、`Dialog 渲染:608-614` | 两 prop 同时传入时渲染「清理缓存」行并挂对话框 | 删除全部 6 处；`ExpandIcon` **保留**（`:451/:464` 检测全部/所选仍在用） |
| `src/services/dbService.ts` | `import:3`、`getAllModKeys:160-163`、`compactMods:176-250` | 只取主键 + 原子重建 | 删除；`SCHEMA_VERSION=4`、`saveMods`、`loadAllMods`、`openDB` 等**全部保留** |
| `src/hooks/useAppState.tsx` | `import:38`、`AppActions:197-201`、`readStorageUsage:248-259`、`isProgressBusy:261-264`、`cleanupBusyRef:522-523`、`scanCache:2401-2442`、`cleanCache:2444-2496`、`actions:2590-2591`、`依赖数组:2661-2662` | 完整扫描/清理能力 | 删除全部 9 处。`readStorageUsage` 与 `isProgressBusy` 经全仓 Grep 确认**仅缓存清理使用**，一并删 |
| `src/components/workspace/FileManagerPage.tsx` | `FMMoreMenu` 传参 `:981-982` | 透传 scan/clean | 删 2 行 |
| `src/components/workspace/LocalModLibrary.tsx` | `LibraryActionsMenu` 传参 `:194-195` | 透传 scan/clean | 删 2 行 |
| `tests/v53-cache-cleanup.test.ts` | 全文件 | 7 项数据层断言 | **整文件删除** |
| `tests/v53-cache-cleanup-ui.test.tsx` | 全文件 | UI 断言 | **整文件删除** |

> `FMMoreMenu.tsx` **不用改**：它通过 `...menuProps` 透传，父级不传即自然消失。

### 1.2 需求2：恢复底部「删除 / 移动」+ 任意文件/文件夹可删可移

| 文件 | 函数/组件 | 当前行为 | 目标行为 |
|---|---|---|---|
| `src/components/workspace/FMTaskBar.tsx` | 多选态渲染 `:136-168`、常态 `:171-194` | 两态均**不渲染**删除/移动（props 仍是兼容壳） | 多选态恢复「删除」「移动」两格（常态策略见 §7-Q2）；**不恢复复制/剪切/粘贴** |
| `src/components/workspace/FileManagerPage.tsx` | `SYNTHETIC_DELETE_HINT:128`、`openMovePicker:685-700`、`handleDeleteSelected:726-761`、`handleMoveSelected:767-779`、`canEditHere:332`、`collectMoveTargets:218-235`、`FMTaskBar 传参:1368-1404` | 合成目录跳过/拒绝，提示"只读"；移动目标只含真实节点 | 合成目录可删可移；目标集合扩展；保留二次确认；数据源仍只认 `fmSelectedNodeKeys` |
| `src/utils/fmDeleteTargets.ts` | `classifyDeleteTargets:29-64` | `isArchiveRef(ref)` 直接 `skipped++` | 接收归档索引，把合成 ref **展开为真实节点 ref** 后分类 |
| `src/utils/archiveTree.ts` | `buildArchiveIndex:179-310`、`collectSubtreeModIds:421-444` | 只提供索引与 modId 收集 | 新增"合成 ref → 真实可写目标"解析（见 §2.2） |
| `src/hooks/useAppState.tsx` | `fmMove:1282-1363`、`fmDeleteSelected:1491-1552` | `fmMove` 对 `__archive__` 源/目标均 `NOT_FOUND`；删除已支持真实节点与整包 | `fmMove` 支持合成目标解析；删除沿用现有单事务出口，仅吃展开后的 targets |
| `src/utils/virtualFS.ts` | `isInSubtree:201-217` | 合成 ref 恒返回 false | 增加 archivePath 前缀判断，禁止合成目录移入自身子树 |

### 1.3 需求3：去除右滑返回（保住 `<` 与面包屑）

| 文件 | 函数/组件 | 当前行为 | 目标行为 |
|---|---|---|---|
| `src/hooks/useFMGesture.ts` | `isSwipeBack:33-44`、`FMGestureOptions.onSwipeBack:74`、`callbacksRef:125-126`、`onTouchEnd:205-206` | 左边缘右滑调 `onSwipeBack` | 删判定/选项/回调/分支；**长按与 click suppress 状态机逐字保留** |
| `src/utils/fmGestureRelaxed.ts` | 全文件 | 只服务放宽档右滑 | **整文件删除**（全文件无其它消费者） |
| `src/components/workspace/FileManagerPage.tsx` | `useFMGesture` 调用 `:820-826`、`navigateUp:803-807`、`FMNavBar onBack:957`、`Breadcrumb onJump:1106` | 四路都会返回 | 只删 `:822` 的 `onSwipeBack: navigateUp`；`navigateUp` 仍供 `<` 使用，面包屑不动 |
| `tests/v54-gesture.test.ts`、`tests/v53-row-remove-swipe.test.ts`、`tests/v46-filza-ui.test.tsx` | 右滑相关 describe/断言 | 断言 `isSwipeBack*` 与 7 键 | 删右滑用例与 import；**保留 7 键冻结断言**（默认方案） |

### 1.4 需求4：移除无效功能或代码（保守清单见 §2.4）

`menuHandlersFor`（`FileManagerPage:896-926`，已 `void`）、`FMClipboardBar`（永远 return null）、`IdCheckIcon`（`:120-121` 已 `void`）、FMIcons 中 7 个零引用图标、`FMTaskBar` 中 `SearchIcon + void`、弃用壳 props 等。

### 1.5 需求5：全面检查工具问题

见 §3，共发现 **12 项**（P0×2 / P1×5 / P2×5）。

### 1.6 需求6：性能优化

见 §2.5，按收益/风险排序的 **8 个可落地点**，另列出 5 处**已有优化，禁止回退**。

---

## 2. 关键设计决策（重点）

### 2.1 清理缓存的完整删除边界（防残留）

按"类型 → 组件 → service → hook → 调用点 → 测试"六层逆序拆，**每层都要 Grep 复核**：

```
① types/cacheCleanup.ts            [DELETE 文件]
② CacheCleanupDialog.tsx           [DELETE 文件]
③ dbService.ts                     [DELETE import:3 + getAllModKeys + compactMods]
④ useAppState.tsx                  [DELETE import:38 / 接口 197-201 / readStorageUsage /
                                    isProgressBusy / cleanupBusyRef / 两个函数 /
                                    actions 对象 2 行 / 依赖数组 2 行]
⑤ LibraryActionsMenu.tsx           [DELETE import:16,20 / props 2 行 / 解构 2 行 /
                                    state 1 行 / MenuRow 12 行 / Dialog 渲染 6 行]
⑥ FileManagerPage.tsx:981-982      [DELETE 2 行]
   LocalModLibrary.tsx:194-195     [DELETE 2 行]
⑦ tests/v53-cache-cleanup*.ts(x)  [DELETE 2 文件]
```

**边界防误删清单（已 Grep 验证）**：
- `dbService.SCHEMA_VERSION`、`saveMods`、`loadAllMods`、`clearAll`、`saveMeta/loadMeta`：**保留**。
- `useAppState.isProgressBusy` / `readStorageUsage`：全仓仅缓存清理引用 → 可删。
- `LibraryActionsMenu.ExpandIcon`：`ExpandIcon` 在 `:451` 与 `:464` 仍被「检测全部/检测所选」使用 → **必须保留**。
- `FMMoreMenu.tsx`：`...menuProps` 透传，无需改。
- `useToast` / `Portal` / `formatError` / `formatFileSize`：通用依赖，被其它组件使用 → **保留**。
- 验收命令：`npx tsc --noEmit` 必须零错误（`noUnusedLocals` 会抓出所有残留 import）。

### 2.2 合成目录「删除 / 移动」的语义与实现（核心难点）

#### 2.2-A 先说清合成目录到底是什么

`buildArchiveIndex`（`archiveTree.ts:179-310`）把每个 mod 的 `deriveSourcePath(mod) + fileTree 相对路径` 投影成归档树：

- 合成目录：`isSynthetic: true`、`ref = { modId: '__archive__', nodeId: <archivePath> }`、**没有对应 FSTreeNode**（`archiveTree.ts:201-221`）。
- 真实节点：同路径上的 `isSynthetic` 会被真实 FSTreeNode **覆盖**为 `false`，ref 换成 `{modId: 真实id, nodeId: 真实nodeId}`（`:275-281`）。
- **同一个合成归档目录可能横跨多个 LocalMod**（例：`前置/` 下同时有 M1 的 `CP/` 与 M2 的 `config.json`）。

因此："删除 `前置/`" 的真实语义 = **删除 `前置/` 归档路径前缀下、横跨所有 mod 的全部真实 FSTreeNode**；"移动 `前置/`" = 把所有这些真实节点逐个移动到目标。

#### 2.2-B 新增纯函数（放在 `archiveTree.ts`，只解析不写库）

签名（设计级，非实现代码）：

```
resolveArchiveNodeRefs(index: ArchiveIndex, ref: NodeRef): NodeRef[]
```

算法：
1. `!isArchiveRef(ref)` → 原样返回 `[ref]`（兼容真实节点/挂载点）。
2. `path = normalize(ref.nodeId)`；`index.byPath.get(path)` 不存在 → 返回 `[]`。
3. DFS 子树，收集满足 `node.ref.modId !== '__archive__' && typeof node.ref.nodeId === 'string'` 的**真实 ref**。
4. 用 `${modId}::${nodeId}` 去重（保序）。
5. **祖先抑制**：同一 mod 内若 A 的 archivePath 是 B 的严格前缀，删 B（复用 `suppressAncestorPaths` 思路，但 key 带 modId 防跨包误吞）。
6. 返回真实 `NodeRef[]`。空数组表示"该合成目录子树内没有可写实体"。

配套第二个纯函数（供移动目标解析）：

```
resolveArchiveWriteTarget(index, mods, archiveRef): { modId: string; nodeId: string | null } | null
```

算法（**选承载 mod + 锚定真实目录**）：
1. 取 `node = index.byPath.get(path)`。
2. 优先取子树内**第一个真实目录节点**的 ref（`isSynthetic === false && kind === 'dir'`）→ 直接返回其 `{modId, nodeId}`。
3. 否则取子树内任一真实节点所属 mod 作为承载 mod，取该 mod 的 `deriveSourcePath` 作为基准，把 `archivePath` 去掉基准前缀后剩下的段，在该 mod 的 `fileTree` 上**逐段确保真实目录链**；返回末段目录的 `{modId, nodeId}`。
4. 子树完全为空（纯合成空壳）→ 承载 mod 取 `mods` 中首个真实 mod（或当前浏览 mod），走第 3 步建完整目录链。
5. 任何一步找不到承载 mod → 返回 `null`，UI 提示"目标目录为空，无法作为移动目标"。

> 这是低风险的关键：**不改写任何 mod 的 `sourcePath`**（它是整包属性，改了会误伤包外内容），只在承载 mod 的 fileTree 内补真实目录链。`buildArchiveIndex` 已有的"真实目录覆盖合成哨兵"逻辑（`:277-281`）会自然让新建目录成为可见真实目录，所见即所得。

#### 2.2-C 删除链路改动

1. `classifyDeleteTargets(keys, mods, archiveIndex?)` 增加第三参数（可选，保持旧单测签名兼容）。
2. 循环内遇到 `isArchiveRef(ref)`：调用 `resolveArchiveNodeRefs(index, ref)`，把返回值并入 `nodeRefs`（**不再 `skipped++`**）；解析为空才 `skipped++`。
3. `nodeRefs` 出口用 `Set<modId::nodeId>` 全局去重（防止"勾选了合成目录 + 它下面的真实节点"被删两次）；`wholeModIds` 继续用现有去重。
4. `FileManagerPage.handleDeleteSelected` 把已有的 `archiveIndex` 传入（`:732`）；`targets.skipped > 0` 时的 `SYNTHETIC_DELETE_HINT` 改为更准确的"部分项目已失效被跳过"（**注意：既有结果 toast 文案逐字不动的约束针对检测结果文案；此处是删除提示，需主理人确认，见 §7-Q3**）。
5. 数据层 `fmDeleteSelected` **不改**：它已经按 `nodeRefs` 分组、单事务 `saveMods` + `deleteMod`、失败零 dispatch（`:1491-1552`）。
6. **删除后导航自愈（P0 必做）**：删除的是当前所在的合成目录时，`archiveSegments`（`:289-299`）仍指向已消失的 archivePath，会出现"卡在空目录"。删除成功后校验 `index.byPath.has(currentArchivePath)`，不存在则 `fmNavigate(effectivePath.slice(0, -1))` 逐级回退到最近存在的祖先（直到 `[]`）。

#### 2.2-D 移动链路改动

1. `handleMoveSelected`（`:767-779`）：删除 `filter(!isArchiveRef)` 与只读提示；`selectedRefs` 全部经 `resolveArchiveNodeRefs` 展开为真实 refs（真实节点原样、合成目录展开），去重后写入 `moveBatchRefs`。
2. `openMovePicker`（`:685-700`）随 `menuHandlersFor` 一起删除（它是死代码，见 §2.4）；批量路径是唯一入口。
3. `collectMoveTargets(mods, archiveIndex?)`（`:218-235`）扩展：在原有"挂载点 + 真实各级目录"之后，追加归档索引中 `kind === 'dir'` 的目录目标：
   - 真实目录节点 → label 用其 archivePath；
   - 合成目录节点 → `ref = archiveRef(archivePath)`，label 用 archivePath；
   - 用 `Set` 按 `refToKey` 去重（真实目录与同路径合成目录只会留一个，且真实优先）。
4. `useAppState.fmMove`（`:1282-1363`）开头新增目标归一：
   ```
   const targetRef = isArchiveRef(targetDir)
     ? resolveArchiveWriteTarget(buildArchiveIndex(stateRef.current.localMods), mods, targetDir)
     : targetDir;
   if (!targetRef) return { ok:false, reason:'NOT_FOUND', message:'未找到目标文件夹' };
   ```
   之后**现有逻辑逐字不动**（整包/真实节点、同包/跨包、`uniqueName`、`commitFMMods` 单事务全部复用）。
5. 自环防护：`isInSubtree`（`virtualFS.ts:201-217`）增加——若 `source` 与 `target` 都是 `isArchiveRef`，且 `targetPath === sourcePath || targetPath.startsWith(sourcePath + '/')` → 返回 true（拒绝），文案沿用现有的 `'不能将文件夹移动到自身或其子目录中'`。
6. 批量移动当前是 `for await actions.fmMove(...)`（`:1251-1259`），N 次事务；列为 §2.5 的性能优化项，但**本轮可先不做**，功能正确性不受影响。

#### 2.2-E 底部按钮交互

- **入口**：`FMTaskBar` 多选态恢复两格（推荐），常态是否也显示见 §7-Q2。
- **图标**：直接复用 `FMIcons.DeleteIcon`（`:162-170`）与 `MoveIcon`（`:193-201`），**不要新建图标**。
- **数据源**：`canDelete={selectedKeys.length > 0}` / `canMove={selectedKeys.length > 0}` 已在调用点；空勾选走 `onDisabledHint('删除'|'移动')`，文案 `DISABLED_HINTS:144,148` 已存在，逐字复用。
- **二次确认**：删除沿用 `handleDeleteSelected` 的 `window.confirm`；移动沿用目标选择器（本身即"二次确认"），无需再加 confirm。
- **不恢复**复制/剪切/粘贴：底栏与 `FMClipboardBar` 都不加，数据层 `fmCopy/fmCut/fmPaste` **保留**（大量测试直接调用，且是既有能力）。

### 2.3 右滑返回移除后如何保住 `<` 与面包屑；手势状态机最小改动

**只改 4 个文件的 6 个点，状态机其余部分逐字不动**：

| 位置 | 改动 |
|---|---|
| `useFMGesture.ts:12-13` | 删 `isSwipeBackRelaxed` import |
| `useFMGesture.ts:32-44` | 删 `isSwipeBack` 纯函数 |
| `useFMGesture.ts:74` / `:125-126` | 删 `FMGestureOptions.onSwipeBack` 与 `callbacksRef` 中的字段 |
| `useFMGesture.ts:205-206` | 删 `if (isSwipeBack(...) \|\| isSwipeBackRelaxed(...)) { onSwipeBack() }` 整个分支；**`:207-211` 的 `isRowRemoveSwipe` 防误开分支保留** |
| `fmGestureRelaxed.ts` | 整文件删除 |
| `FileManagerPage.tsx:822` | 删 `onSwipeBack: navigateUp` |

**必须逐字保留（不可顺手删）**：
- `navigateUp`（`:803-807`）→ 仍被 `FMNavBar onBack`（`:957`）使用，即用户要求的 `<` 兜底。
- `Breadcrumb path/names/onJump`（`:1106`）→ 面包屑返回完全独立。
- `onLongPress` / `nodeByKey` / `shouldSuppressClick` / `resetSuppressClick`、`clearLongPress`、enabled 切换 effect（`:136-145`）：虽然长按菜单已下线（`onLongPress` 传 no-op），但**click suppress 仍在实际工作**（`:854` 调 `shouldSuppressClick()` 防误开），且 `isRowRemoveSwipe` 分支仍会置位 suppress，删了会导致 iOS 大幅左滑后误打开文件夹。
- `FM_GESTURE` 常量 **7 键冻结**（见下）。

**常量失效说明（明确回答用户要求）**：
- 随右滑删除而**失去生产引用**的键：`FM_GESTURE.minDeltaX = 60`（仅 `isSwipeBack` 使用）。
- 仍被 `isRowRemoveSwipe` / 长按使用、必须保留：`edgeStartX=30`、`maxDeltaY=40`、`maxDurationMs=500`、`longPressMs=500`、`longPressMoveTolerance=10`、`rowRemoveMinDeltaX=64`。
- `fmGestureRelaxed.ts` 的 `FM_GESTURE_RELAXED` 四键随整文件删除而消失。
- **默认执行方案**：保留 `FM_GESTURE` 7 键字面量不动（守住"严格 7 键"硬约束与现有测试），`minDeltaX` 作为"历史冻结键"由注释标明无引用；若主理人希望彻底删键，见 §7-Q1。

### 2.4 死代码删除清单（保守，附引用证据）

| 目标 | 证据（行号/文件） | 结论 |
|---|---|---|
| `menuHandlersFor` + `void menuHandlersFor` | `FileManagerPage:896-926`，无调用方，`:926` 显式 `void` | **删** |
| 连带 `handleRename` / `openMovePicker` / `handleDelete` | 三者仅被 `menuHandlersFor` 引用（`:658-663 / :685-700 / :665-675`） | **删** |
| `handleDownload` | 除 `menuHandlersFor` 外还被预览弹窗 `:1215` 使用 | **保留** |
| `FMClipboardBar` 组件 + import + 渲染块 | `FileManagerPage:81,1108-1114`；`fmCopy/fmCut` 无 UI 入口 → `clipboard.items` 恒空 → 组件恒 `return null`（`FMClipboardBar:17-20`） | **删**（见 §7-Q4） |
| 连带 `handlePaste` | 删 `FMClipboardBar` 后仅剩 FMTaskBar 弃用 `onPaste`；删除调用点传参后可删 | **删** |
| `FMIcons` 中 7 个零引用图标 | `InfoIcon:31`、`PasteIcon:120`、`CopyIcon:173`、`CutIcon:183`、`RenameIcon:204`、`DownloadIcon:214`、`PasteToIcon:224`；全仓仅定义处命中 | **删**；`DeleteIcon`/`MoveIcon` **保留**（底部按钮要用） |
| `IdCheckIcon` + `void IdCheckIcon` | `LibraryActionsMenu:111-118,120-121` | **删** |
| `LibraryActionsMenu` 弃用壳 props | `showIds:36`、`onToggleIds:39`、`onExpandAll:54`、`onCollapseAll:55`；全仓仅类型声明命中，`onExpandAll/onCollapseAll` 的两个调用点（`:991-992`、`LocalModLibrary:212-213`）传入后组件并未解构 | **删 props + 4 处传参** |
| `FMTaskBar` 的 `SearchIcon + void` | `FMTaskBar:16-26` | **删 import + void** |
| `FMTaskBar` 其它弃用 props | `clipboardCount/canPaste/onSearch/onMore/onPaste/onCopy/onCut/canCopy` 仍被 `FileManagerPage:1368-1404` 传入且被 `tests/v55-delete-selection.test.tsx:89-99,121-132` 直接挂载 | **本轮保留**（删要改测试，收益低） |
| `useFMSelection.ts` | `FileManagerPage` 不直接用，但 v47/v48 多个测试直接挂载 | **保留**（有引用的兼容层） |
| 数据层 `fmCopy/fmCut/fmPaste/fmClearClipboard` | `tests/fmActions.test.tsx`、`tests/v50-fm-mount-ops.test.tsx`、`tests/v57-round2-qa.test.tsx` 直接调用 | **坚决保留**（用户也要求不删数据层能力） |
| `IdAutoSelect` / `DedupeReportPanel` 兼容壳 | 文件与 action 保留供旧测试挂载（`FileManagerPage:1024,1034-1035` 注释） | **保留** |
| `APP_CONFIG.storageKeys.showIds` | `tests/v19-legacy-storage.test.ts` 依赖 | **保留** |

### 2.5 性能优化点清单（按 收益 / 风险 排序）

| 序 | 优先级 | 文件与位置 | 问题 | 做法 | 风险 |
|---|---|---|---|---|---|
| 1 | **P0** | `useAppState.tsx:952-954`、`:1044` | 导入 zip 内多 mod 时 `for...of` 逐个 `void dbService.saveMod(mod)` → N 个独立 IDB 事务、fire-and-forget、失败不可见、可能只落部分 | 改成**一次** `await dbService.saveMods(incoming)`（已有单事务实现），catch 后沿用同一句 `'本地保存失败，刷新后可能丢失'` toast | 低（失败 toast 条数由 N 变 1，见 §7-Q5） |
| 2 | **P0** | `librarySearch.ts:310-344` `findDeepNodeHits` | 每个 mod 先 `collectFileTreeStrings(tree)` 全树遍历+建数组+`.some(toLowerCase)`，命中再 `walk` 第二次全树遍历；**搜索框每次按键都跑两遍** | 合并为**单次 DFS**：在遍历中同时判断 `name/path` 是否命中并 push（已命中子树仍需收集后代，逻辑不变） | 低（纯函数，可用现有 `v16-search` 测试锁定） |
| 3 | **P1** | `FileManagerPage.tsx:264-278,435,990,1141,479-482` | `realModCount`、`mods.reduce(totalSize)`、`collectOutdatedModIds(mods)`、`selectedRefs`（`map+filter(mods.some)`）每次 render 重算；后者是 O(选中数×mods) | 逐项加 `useMemo`（依赖精确到 `mods` / `selectedKeys`）；`selectedRefs` 内 `mods.some` 改用 `useMemo` 的 `modById` Map | 低（纯派生，无副作用） |
| 4 | **P1** | `FileManagerPage.tsx:833-866` `getRowCallbacks` | `Map` 只增不删；重命名/切换目录后旧 key 永久驻留，长会话内存增长 | 依赖 `children` 变化时重建 Map（或超过 `children.length*2` 时清空重建） | 低（回调引用稳定性需保持，用 `v48-memo-stability.test.tsx` 验证） |
| 5 | **P1** | `FileManagerPage.tsx:1251-1259` 批量移动 | N 个 ref 串行 `await actions.fmMove`，每个各自 dispatch + `saveMods`，N 个事务且中途失败不可回滚 | 新增数据层 `fmMoveBatch(refs[], targetRef)`：一次解析全部源 → 一次 `saveMods` → 一次 dispatch；UI 保留逐条失败 toast 口径 | 中（涉及数据层新 action，建议本轮只做 1~4，此项列下轮） |
| 6 | **P2** | `folderTree.ts:61-89` `finalizeNode` | 每个节点都 `collectSubtreeMods` 递归拷贝全部后代，再对子节点重复 → 最坏 O(节点数×子树大小) | 改为后序遍历一次，自底向上合并子结果（保持 DFS 顺序与去重语义） | 中（输出顺序需与现有测试逐字一致） |
| 7 | **P2** | `archiveTree.ts:238` `addFile` | `level.findIndex(name)` 线性查同名；构造大归档索引时重复 | 改用已存在的 `mapFor(parent).has(node.name)` O(1) 判定后再取下标 | 低 |
| 8 | **P2** | `archiveTree.ts:303-308` `filesByPrefix` | 每次调用 filter 全量 `flatFiles` | 可选：按 `/` 建前缀 Map 缓存；调用频率低（压缩/打包时），**不必本轮做** | 低 |

**已有优化，禁止回退（读码确认）**：
- `FMNodeRow` 已 `memo`（`:108`）+ 父级 `getRowCallbacks` 缓存回调（`:828-866`）→ 大列表不整表重渲染。
- `archiveIndex` / `tree` / `children` / `crumbNames` 均已 `useMemo`（`:285,422,312,320`）。
- `useUnifiedSelection` 的五个 Set 派生均 `useMemo`（`:63-68`），`isSelected` 为 O(1)。
- 手势监听挂在列表容器统一冒泡（`useFMGesture:113-116`），不逐行注册。
- `dbService.saveMods` 已是单事务（`:85-107`），FM 落地已走它。
- `ImagePreviewDialog.tsx:42-47` 与 `download.ts:42-48,149-151` 均已正确 `revokeObjectURL`。

---

## 3. 发现的问题清单（需求5）

| # | 严重度 | 位置 | 问题 | 建议 |
|---|---|---|---|---|
| 1 | **P0** | `virtualFS.ts:201-217` | `isInSubtree` 对合成 ref 恒 false（`resolveRef` 找不到 `__archive__` mod），合成目录**可移入自身子目录**，造成归档投影自环/重复 | §2.2-D-5 增加 archivePath 前缀判断 |
| 2 | **P0** | `FileManagerPage.tsx:289-311` + §2.2-C | 删掉当前所在的合成目录后 `archiveSegments` 仍指向消失路径 → 列表空白、用户卡死 | 删除成功后逐级回退到最近存在的祖先，直到 `[]` |
| 3 | **P1** | `FileManagerPage.tsx:748-760` | 删除成功后无条件 `selection.clear('node')`，会连"跳过未删"的勾选一起清掉 | 只清本次成功删除的 key（或明确接受"全清"并在 §7-Q7 拍板） |
| 4 | **P1** | `useAppState.tsx:1549` | `fmDeleteSelected` 返回 `count = nodeRefs.length + wholeModIds.length`；合成目录展开且祖先/后代同时勾选时计数虚高 | 展开阶段先去重（§2.2-C-3），`count` 用去重后长度 |
| 5 | **P1** | `FileManagerPage.tsx:1251-1259` | 批量移动 N 次串行事务，中途失败前 N-1 项已落库，无回滚 | 见 §2.5 序5（可下轮） |
| 6 | **P1** | `useAppState.tsx:952-954,1044` | 导入 zip 多 mod 逐个 `saveMod` fire-and-forget，部分落库 + 多 toast | 见 §2.5 序1（本轮修） |
| 7 | **P1** | `FileManagerPage.tsx:833` | `rowCallbacksRef` Map 永不清空，长会话内存增长 | 见 §2.5 序4 |
| 8 | **P2** | `librarySearch.ts:338` | `collectFileTreeStrings(tree).some(...)` 对**每个** mod 都全树扫描，即使 query 只匹配 1 个 mod | 见 §2.5 序2 |
| 9 | **P2** | `folderTree.ts:61-89` | `finalizeNode` 子树 mods 重复拷贝，O(n²) | 见 §2.5 序6 |
| 10 | **P2** | `fmDeleteTargets.ts:48` | `wholeModIds.includes(id)` 循环去重，O(n²)（数据规模小，可不动） | 可用 Set，低优先 |
| 11 | **P2** | `virtualFS.ts:44` | 归档路径恰好等于 `@root` 时 `parseRefKey` 会误解析为 `nodeId:null`（挂载点），极端边界 | 加白名单：`modId === '__archive__'` 时不吃 ROOT_TOKEN |
| 12 | **P2** | `FileManagerPage.tsx:64-68` + `useFMGesture.ts:207-211` | 桌面右键 `preventDefault` + no-op；iOS 大幅左滑仅吞 click。行为符合现状但**极易被后续误当死代码删掉** | 在设计/代码注释中显式标注"防误开仍在工作" |

---

## 4. 文件清单

### 4.1 删除（6 个整文件 + 若干文件内删除）
```
src/types/cacheCleanup.ts                    [整文件]
src/components/workspace/CacheCleanupDialog.tsx [整文件]
src/utils/fmGestureRelaxed.ts                [整文件]
tests/v53-cache-cleanup.test.ts              [整文件]
tests/v53-cache-cleanup-ui.test.tsx          [整文件]
src/components/workspace/FMClipboardBar.tsx  [整文件，见 §7-Q4]
（以下为文件内删除，非整文件）
src/components/workspace/FMIcons.tsx          → 7 个零引用图标
```

### 4.2 修改（17）
```
src/hooks/useAppState.tsx              缓存清理全删 / fmMove 合成目标 / 导入 saveMods 单事务
src/services/dbService.ts              删 getAllModKeys + compactMods + import
src/components/workspace/LibraryActionsMenu.tsx   删缓存行/对话框/props/弃用壳/IdCheckIcon
src/components/workspace/LocalModLibrary.tsx      删 onScanCache/onCleanCache/onExpandAll/onCollapseAll
src/components/workspace/FileManagerPage.tsx      ★主战场：删缓存传参、删 menuHandlersFor 组、
                                                  合成目录可删可移、扩展 moveTargets、恢复底栏按钮、
                                                  删右滑接线、删 FMClipboardBar、派生 useMemo、删后导航自愈
src/components/workspace/FMTaskBar.tsx            恢复删除/移动两格 + 删 SearchIcon void
src/components/workspace/FMMoreMenu.tsx           仅当删 onExpandAll/onCollapseAll 传参时（可选）
src/hooks/useFMGesture.ts                          删右滑判定/选项/回调/分支
src/utils/fmDeleteTargets.ts                       合成目录展开为真实 ref + 去重
src/utils/archiveTree.ts                           + resolveArchiveNodeRefs / resolveArchiveWriteTarget
src/utils/virtualFS.ts                             isInSubtree 合成前缀判断 + @root 边界
src/utils/librarySearch.ts                         findDeepNodeHits 单遍历
src/utils/folderTree.ts                            finalizeNode 后序聚合（P2，可延后）
src/types/workspace.ts                             isSynthetic 注释从"只读"改为"投影"
tests/v54-gesture.test.ts                          删右滑用例 / 保留 7 键冻结
tests/v53-row-remove-swipe.test.ts                 删 isSwipeBack import + 用例
tests/v46-filza-ui.test.tsx                        删 isSwipeBack import + 用例
tests/v55-delete-selection.test.tsx                更新"底栏不渲染删除"断言为"恢复渲染"
```

### 4.3 新增（0 个生产文件）
合成目录解析函数并入 `archiveTree.ts`，避免新文件与 import 面扩张。测试可新增 `tests/v58-archive-mutation.test.ts`（建议，非强制）。

### 4.4 设计文档（本次产出）
```
docs/system_design-v58.md                 [本文件]
docs/class-diagram-v58.mermaid
docs/sequence-diagram-v58.mermaid
```

---

## 5. 有序任务列表（≤5，按依赖排序）

> 每个任务都 ≥3 个文件；T01 承担"基础设施/类型/测试基线"清理角色；T04 与 T02/T03 可并行。

### T01 · 缓存清理下线 + 死代码基线清理（P0，无依赖）
- **源文件**：`src/types/cacheCleanup.ts`(删)、`src/components/workspace/CacheCleanupDialog.tsx`(删)、`src/services/dbService.ts`、`src/hooks/useAppState.tsx`、`src/components/workspace/LibraryActionsMenu.tsx`、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/LocalModLibrary.tsx`、`src/components/workspace/FMIcons.tsx`、`tests/v53-cache-cleanup.test.ts`(删)、`tests/v53-cache-cleanup-ui.test.tsx`(删)
- **依赖**：无
- **验收**：`npx tsc --noEmit` 零错误；`npx vitest run` 除 v53-cache-cleanup 外全绿；全仓 Grep `scanCache|cleanCache|CompactOutcome|CacheScanResult` 零命中

### T02 · 合成目录可写化数据层（P0，依赖 T01）
- **源文件**：`src/utils/archiveTree.ts`、`src/utils/fmDeleteTargets.ts`、`src/utils/virtualFS.ts`、`src/hooks/useAppState.tsx`、`src/types/workspace.ts`、`tests/v58-archive-mutation.test.ts`(新增)
- **依赖**：T01
- **验收**：新增纯函数对"合成目录跨 mod / 祖先+后代同选 / 空合成目录"三类夹具返回正确；`fmMove(合成源→真实目标)` 与 `(真实源→合成目标)` 各一条用例通过；`isInSubtree` 自环用例通过

### T03 · 恢复底部删除/移动 + 删后导航自愈（P0，依赖 T02）
- **源文件**：`src/components/workspace/FMTaskBar.tsx`、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/FMClipboardBar.tsx`(删)、`tests/v55-delete-selection.test.tsx`、`src/components/workspace/FMMoreMenu.tsx`(可选)
- **依赖**：T02
- **验收**：多选态可见「删除」「移动」两格；空勾选点击走 `DISABLED_HINTS`；二次确认存在；数据源仅 `fmSelectedNodeKeys`；合成目录删除后不卡空目录；不出现「复制/剪切/粘贴」按钮

### T04 · 右滑返回移除 + 手势状态机收敛（P1，依赖 T01；可与 T02/T03 并行）
- **源文件**：`src/hooks/useFMGesture.ts`、`src/utils/fmGestureRelaxed.ts`(删)、`src/components/workspace/FileManagerPage.tsx`、`tests/v54-gesture.test.ts`、`tests/v53-row-remove-swipe.test.ts`、`tests/v46-filza-ui.test.tsx`
- **依赖**：T01
- **验收**：右滑不再触发返回；`<` 与面包屑返回各一条手测/单测通过；长按 suppress 与左滑防误开用例仍绿；`FM_GESTURE` 7 键断言保持通过

### T05 · 性能优化与全量回归（P1，依赖 T02/T03/T04）
- **源文件**：`src/hooks/useAppState.tsx`、`src/utils/librarySearch.ts`、`src/utils/folderTree.ts`(P2 可延后)、`src/components/workspace/FileManagerPage.tsx`、`tests/v16-search.test.ts`、`tests/v48-memo-stability.test.tsx`
- **依赖**：T02、T03、T04
- **验收**：导入多 mod zip 只产生 1 次 `saveMods` 调用（spy 验证）；搜索命中结果与优化前逐字一致；memo 稳定性测试通过；全量 `npx vitest run` 通过

### 5.1 任务依赖图

```mermaid
graph LR
  T01[T01 缓存清理下线+基线清理] --> T02[T02 合成目录可写化数据层]
  T01 --> T04[T04 右滑返回移除]
  T02 --> T03[T03 恢复底部删除/移动]
  T03 --> T05[T05 性能优化+全量回归]
  T04 --> T05
```

---

## 6. 共享约定（跨文件，工程师必须遵守）

### 6.1 勾选与数据源
- FM 删除/移动目标 **只认第五套** `fmSelectedNodeKeys`，经 `useUnifiedSelection` 的 node 作用域读写；**绝不读** `selectedPackIds` / `mod:${id}` / `selectedUpdateIds` / `checkedFolderKeys`。
- 第五套 key 编码唯一来源 `refToKey(ref) = ${modId}::${nodeId ?? '@root'}`（`virtualFS.ts:24-28`），禁止手写拼接。
- NodeRef 哨兵：`nodeId === null` = 挂载点（整包语义）；`modId === '__archive__'` = 合成归档投影；`@root` 仅用于 key 字符串，**不是** nodeId 实体。

### 6.2 合成目录约定
- `ARCHIVE_MOD_ID = '__archive__'` 唯一来源 `archiveTree.ts:13`。
- 合成 ref 的 `nodeId` 是**从归档根起的完整 archivePath**（`/` 分隔，无首尾斜杠），不是 FSTreeNode id。
- 合成目录"删除"= 删其 archivePath 前缀下**所有真实 FSTreeNode**（跨 mod 展开）；"移动"= 展开为真实节点逐个移动；**不修改 `sourcePath`**。
- 合成目录作为移动目标时，通过 `resolveArchiveWriteTarget` 选承载 mod 并补真实目录链。

### 6.3 UI 与手势
- z-index 不变：TabBar `z-40` / TaskBar `z-30` / Portal 菜单 `z-50` / 替换弹窗 `z-[60]`（清理弹窗已删，其余不动）。
- 底部 FM 任务栏固定；更多操作只走右上角 ⋯（`FMMoreMenu` external 受控）；不新增设置页；保留「下载 / 工作区」两个 Tab。
- 手势：`FM_GESTURE` 7 键 `30/60/40/500/500/10/64` 冻结；删右滑后 `minDeltaX` 无生产引用但保留键；`isRowRemoveSwipe` 与 click suppress **不得删除**。
- iOS 15.4 Safari：禁用 `<dialog>` / Popover API / `:has()`；新 UI 沿用 Portal + fixed + Tailwind。
- 文件层级"传什么显示什么"，只过滤 `__MACOSX` / `._*` / `.DS_Store`，**保留 `Thumbs.db`**。

### 6.4 数据与文案
- **既有结果 toast 文案逐字不动**（下载/检测/打包/导入等）；本轮新增的删除/移动提示如需改字，走 §7-Q3 拍板。
- IndexedDB 写入纪律：多 mod 变更一律走 `dbService.saveMods` **单事务**；失败零 dispatch、UI 保持旧态；`compactMods` 删除后不再有第二个原子重建路径。
- `SCHEMA_VERSION = 4` 不变；不新增持久化字段；删除/移动只改 `fileTree` + `fileCount/totalSize`（`withUpdatedStats`）。

---

## 7. 待明确事项（请主理人拍板）

| # | 问题 | 默认方案 | 备选 |
|---|---|---|---|
| **Q1** | `FM_GESTURE.minDeltaX=60` 随右滑删除后无引用，但 7 键被测试冻结 | **保留 7 键字面量**（守硬约束），注释标"历史冻结键" | 删键变 6 键，同步改 `v54-gesture`/`v53-row-remove-swipe` 的长度断言 |
| **Q2** | 底部「删除/移动」只在多选态显示，还是常态也显示？ | **仅多选态**（与 v55 历史一致，无勾选即无目标；用户先进"选择"再勾） | 常态也显示两格（空勾选点提示），但常态 5 格会变 7 格，iOS 窄屏拥挤 |
| **Q3** | 删除/移动提示文案：现有 `SYNTHETIC_DELETE_HINT='合成目录只读，无法删除'` 与 `'合成目录只读，无法移动'` 仍需保留吗？ | 合成目录可删可移后，这两句**不再出现**；`skipped>0` 时改为新文案"部分项目已失效被跳过" | 若主理人要求"结果文案逐字不动"覆盖所有 toast，则保留旧串但语义会误导 |
| **Q4** | `FMClipboardBar` 是否本轮删除？ | **删**（剪贴板恒空，组件恒 return null，已确认零可见行为） | 保留组件文件、只删渲染块（保留兼容测试） |
| **Q5** | 导入多 mod 改 `saveMods` 单事务后，失败 toast 由 N 条变 1 条 | 接受（文案逐字不变，仅条数变） | 保持逐条 `saveMod`（放弃性能收益） |
| **Q6** | 合成目录作为**移动目标**是否本轮支持？（用户说"任何文件或文件夹都能删除或移动"，未明说目标范围） | **支持**（§2.2-B 的 `resolveArchiveWriteTarget`），最贴合"任意层级" | 仅支持合成目录作**源**；目标仍限真实目录/挂载点（实现量减半，但用户可能觉得"移不进去"） |
| **Q7** | 删除成功后是否清空全部 node 勾选？ | **清空**（沿用现有 `selection.clear('node')`） | 只清本次成功删除的 key（需处理 skipped 项保留） |

---

## 8. 类图（设计级）

```mermaid
classDiagram
  class ArchiveIndex {
    +roots: ArchiveNode[]
    +byPath: Map~string, ArchiveNode~
    +filesByPrefix(path: string): FlatFileItem[]
  }
  class ArchiveNode {
    +name: string
    +archivePath: string
    +kind: dir_or_file
    +isSynthetic: boolean
    +ref: NodeRef
    +navRef: NodeRef
    +children: ArchiveNode[]
    +childCount: number
  }
  class ArchiveResolver {
    <<new in archiveTree.ts>>
    +resolveArchiveNodeRefs(index, ref): NodeRef[]
    +resolveArchiveWriteTarget(index, mods, ref): WriteTarget
  }
  class DeleteClassification {
    +nodeRefs: NodeRef[]
    +wholeModIds: string[]
    +skipped: number
  }
  class FmDeleteTargets {
    +classifyDeleteTargets(keys, mods, index): DeleteClassification
  }
  class AppActions {
    +fmDeleteSelected(targets): Promise~FMOpResult~
    +fmMove(source, targetDir): Promise~FMOpResult~
    +fmCopy(items)
    +fmCut(items)
    +fmPaste(dir)
  }
  class FMTaskBar {
    +multiSelectMode: boolean
    +canDelete: boolean
    +onDelete: function
    +canMove: boolean
    +onMove: function
  }
  class FMGesture {
    -isRowRemoveSwipe(start, end): boolean
    -shouldSuppressClick(): boolean
  }
  class FileManagerPage {
    -handleDeleteSelected(): void
    -handleMoveSelected(): void
    -collectMoveTargets(mods, index): MoveTarget[]
    -navigateUp(): void
  }
  ArchiveIndex "1" o-- "many" ArchiveNode
  ArchiveResolver ..> ArchiveIndex : reads
  ArchiveResolver ..> FmDeleteTargets : ref expands
  FmDeleteTargets --> DeleteClassification : produces
  FileManagerPage --> FmDeleteTargets : classify
  FileManagerPage --> FMTaskBar : renders
  FileManagerPage --> AppActions : calls
  FileManagerPage --> FMGesture : listHandlers
  FMGesture ..> FileManagerPage : shouldSuppressClick
```

## 9. 时序图（关键操作）

```mermaid
sequenceDiagram
  actor U as 用户
  participant P as FileManagerPage
  participant R as ArchiveResolver
  participant D as classifyDeleteTargets
  participant A as AppActions
  participant DB as dbService
  participant G as useFMGesture

  Note over U,G: 场景A 删除合成目录 + 删除后自愈
  U->>P: 多选态勾选「前置/」→ 点底栏「删除」
  P->>D: classifyDeleteTargets(fmSelectedNodeKeys, mods, archiveIndex)
  D->>R: resolveArchiveNodeRefs(index, __archive__::前置)
  R-->>D: 真实 NodeRef 数组（跨 mod 去重+祖先抑制）
  D-->>P: nodeRefs / wholeModIds / skipped
  P->>U: window.confirm 二次确认
  U-->>P: 确认
  P->>A: fmDeleteSelected(targets)
  A->>DB: saveMods(changed) + deleteMod(whole) 单事务
  DB-->>A: ok
  A-->>P: FMOpResult{ok,count}
  P->>P: 校验 currentArchivePath 仍存在，否则逐级回退 effectivePath
  P->>U: toast 已删除 N 项

  Note over U,G: 场景B 移动合成目录到合成目标
  U->>P: 勾选「前置/」→ 点「移动」→ 选目标「Mods/」
  P->>R: resolveArchiveNodeRefs(源) 展开为 refs
  loop 每个 ref
    P->>A: fmMove(ref, archiveRef("Mods"))
    A->>R: resolveArchiveWriteTarget(index, mods, target)
    R-->>A: 承载 mod + 真实目录链
    A->>DB: saveMods 单事务
  end
  P->>U: toast 已移动 N 项

  Note over U,G: 场景C 右滑返回已移除，左箭头与面包屑仍可用
  U->>G: 在列表区右滑
  G-->>U: 无返回动作（isSwipeBack 分支已删）
  U->>P: 点 FMNavBar 的左箭头 / 面包屑
  P->>A: fmNavigate(path.slice(0,-1))
  Note over G: 长按 suppress / isRowRemoveSwipe 防误开仍工作
```

---

> **交付纪律提醒（给主理人）**：本轮改动完成后需重新发布上线；不新增设置页；两个 Tab 不变；既有结果 toast 逐字不动；五套勾选语义不变。
