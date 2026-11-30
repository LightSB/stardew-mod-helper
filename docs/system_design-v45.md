# 星露谷模组管理 PWA — Filza 式应用内文件管理器 · 系统架构设计与任务分解（v45）

> 架构师：高见远（Gao） · 基线 v44=`7812675`（HEAD，896 测试全绿） · 纯前端 PWA / iOS Safari 15.4+ / IndexedDB
> 性质：增量改造，零存储迁移、零新增依赖。本文只做设计，不含实现与 git 提交。
> 产物：`docs/system_design-v45.md`、`docs/class-diagram-v45.mermaid`、`docs/sequence-diagram-v45.mermaid`（沿用仓库版本化惯例，不覆盖历史文件）。

---

## Part A · 系统设计

### 1. 实现方案与选型理由

**核心决策：选 (a) 视图层聚合虚拟根树，明确拒绝 (b) 存储重构。**

| 维度 | (a) 视图层聚合【推荐】 | (b) 单一树存储重构 |
|---|---|---|
| IndexedDB | schema 不动（`SCHEMA_VERSION=4`、`mods`/`meta` 两 store） | 需升版 + Blob 数据迁移，丢失风险高 |
| 896 测试 | `fsTree`/`folderTree`/搜索/reducer 既有测试零改动 | 大面积夹具与精确键集断言失效 |
| 跨包移动 | 两个 `LocalMod.fileTree` 各改一次 + 单事务落库 | 需重写全部写入口 |
| 回滚 | reducer 纯函数 + IDB 单事务 `onabort` | 需自建事务边界 |

每个 `LocalMod` 继续各自持有 `fileTree`，在**视图层**合成虚拟根：

```
VirtualRoot ([])
├── 挂载点 {modId:M1, nodeId:null}          ← displayName ?? name
│   ├── dir/ → FSTreeNode(nodeId:d1) → file.txt(nodeId:f1, data:Blob)
│   └── manifest.json
└── 挂载点 {modId:M2, nodeId:null}          ← isPlainFolder 普通文件夹 / sourcePath='__root__/' 散文件
```

**唯一性与定位口径**：`NodeRef = {modId, nodeId}`，`nodeId === null` 表示挂载点（mod 根）。
`FMPath = NodeRef[]`：`[]`=虚拟根，首段恒为挂载点，其后各段 `modId` 与首段相同。
`modId` **不写进** `FSTreeNode`，而由「它在哪个 mod 的 `fileTree` 里」隐含——这是跨包移动可安全搬运的关键：移动只改两棵树的归属，节点 `nodeId` 原样保留；复制必须 `cloneSubtree` 重生成整棵子树 `nodeId`，否则同包内容易出现重复 ID。

**跨包移动/复制的搬运链路**：`findNode(源树,nodeId)` → 校验 `isInSubtree` → `deleteNode` → `uniqueName(目标兄弟,name)` → `insertNode(目标树, 目标父 id|null, node)` → 变更 mod 集合交 `dbService.saveMods()` **单事务 put** → 成功后一次 `REPLACE_LOCAL_MODS` dispatch。任一校验失败直接返回原 state（天然原子）；事务 `onabort` 则不 dispatch，UI 保持旧态。

**架构模式**：单向数据流 + MVVM 变体。`utils/virtualFS.ts` 为无副作用视图模型层（纯函数、可单测）；`workspaceReducer` 单一状态源；`useAppState` 唯一命令/副作用边界（沿用 `writeManifest` 的「先落库成功后才 dispatch」范式）；组件只渲染与转发事件。

**复用不改**：编辑/预览走 `ManifestEditDialog`/`JsonEditDialog`/`ImagePreviewDialog` 与唯一写入口 `writeManifest`/`writeTextFile`，点击行为分派（manifest→编辑、json→编辑、图片/文本→预览、二进制→下载弹窗）抽为共享常量，全部文案不变。

---

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/utils/virtualFS.ts` | NodeRef/FMPath/VirtualNode/DeepNodeHit + 虚拟根聚合、ref 编解码、子树判定、同名规整 |
| `src/components/workspace/FileManagerPage.tsx` | 主页面：虚拟根列表 / 下钻 / 面包屑 / 工具栏 / 双模式搜索 |
| `src/components/workspace/FMNodeRow.tsx` | 单行：勾选框、类型图标、点击行为分派、行内操作 |
| `src/components/workspace/FMSearchBar.tsx` | 顶部搜索：多 ID 模式 250ms 防抖 + 关键词模式深度命中 |
| `src/components/workspace/FMClipboardBar.tsx` | 单一剪贴板槽位展示 / 粘贴 / 清空 |
| `src/components/workspace/FMMoreMenu.tsx` | 「更多操作」菜单宿主，收拢既有功能入口 |
| `tests/virtualFS.test.ts` | ref 编解码、聚合、同名、子树、深度命中单测 |
| `tests/fmActions.test.tsx` | move/copy/paste 事务、回滚、五套勾选隔离 |

**修改**

| 路径 | 改动 |
|---|---|
| `src/types/workspace.ts` | 新增 FM 类型；`WorkspaceState` 增 `fmNav`/`fmClipboard`/`fmSelectedNodeKeys`（会话态） |
| `src/hooks/workspaceReducer.ts` | 新增 6 个 action；`REMOVE_LOCAL_MOD`/`HYDRATE_LIBRARY` 清理 FM 会话态 |
| `src/hooks/useAppState.tsx` | 实现 8 个 FM action 并接入 `actions`/deps 数组 |
| `src/types/domain.ts` | `AppActions` 接口补成员 |
| `src/services/dbService.ts` | 新增 `saveMods()`：一个 `readwrite` 事务 put 全部，监听 `oncomplete/onerror/onabort` |
| `src/utils/fsTree.ts` | 新增纯函数 `insertNode`、`cloneSubtree`（既有签名不动） |
| `src/utils/librarySearch.ts` | 新增 `findDeepNodeHits`，复用 `collectFileTreeStrings`，仅定位不勾选 |
| `src/components/workspace/Breadcrumb.tsx` | 支持 `FMPath`（兼容旧 `string[]`） |
| `src/components/workspace/WorkspacePanel.tsx` | 三分段替换为 `FileManagerPage`；「打包所选」改为工具栏唤起 `PackPanel` 浮层 |
| `src/components/workspace/PackPanel.tsx` | 支持浮层模式（原面板与全部文案保留） |
| `src/App.tsx` | 工作区 Tab 路由到新页面，双 Tab 结构不变 |

**删除**：无。`FileTreeExplorer.tsx`/`LibrarySearch.tsx`/`LibraryActionsMenu.tsx`/`DedupeReportPanel.tsx` 全部保留，后者条目以 props/函数形式被 `FMMoreMenu` 复用，降低回归面。

---

### 3. 数据结构与接口

```ts
type NodeRef = { modId: string; nodeId: string | null };  // null = 挂载点
type FMPath  = NodeRef[];                                 // [] = 虚拟根
interface VirtualNode {
  ref: NodeRef; name: string; kind: 'dir' | 'file'; isMountPoint: boolean;
  size: number; mime?: string; source?: FSTreeNode; mod?: LocalMod;
}
interface FMClipboardItem { modId: string; nodeId: string }
interface FMClipboard { mode: 'copy' | 'cut'; items: FMClipboardItem[] }
interface FMNavState { path: FMPath; returnPath: FMPath | null; scrollY: number }
interface DeepNodeHit { modId: string; nodeId: string; name: string; path: string }
type FMSelectedNodeKeys = string[];                        // 元素为 refToKey(ref)

// utils/virtualFS.ts（纯函数）
refToKey(ref: NodeRef): string                 // `${modId}::${nodeId ?? '@root'}`
parseRefKey(key: string): NodeRef | null
buildVirtualRoot(mods: LocalMod[]): VirtualNode
listVirtualChildren(path: FMPath, mods: LocalMod[]): VirtualNode[]
resolveRef(ref: NodeRef, mods: LocalMod[]): FSTreeNode | null
findNodeByPath(path: FMPath, mods: LocalMod[]): VirtualNode | FSTreeNode | null
collectDescendantIds(node: FSTreeNode): Set<string>
isInSubtree(source: NodeRef, target: NodeRef, mods: LocalMod[]): boolean
uniqueName(siblings: FSTreeNode[], desired: string): string   // -2/-3，绝不覆盖
findDeepNodeHits(mods: LocalMod[], q: string): DeepNodeHit[]     // 仅定位、不勾选

// utils/fsTree.ts（新增）
insertNode(tree: FSTreeNode[], parentId: string | null, node: FSTreeNode): FSTreeNode[]
cloneSubtree(node: FSTreeNode): FSTreeNode                      // 整棵子树重生成 nodeId

// services/dbService.ts
saveMods(mods: LocalMod[]): Promise<void>                       // 单事务原子写

// workspaceReducer.ts 新增 action
| { type:'SET_FM_NAV'; nav: FMNavState }
| { type:'SET_FM_SELECTION'; keys: string[]; selected: boolean }
| { type:'CLEAR_FM_SELECTION' }
| { type:'SET_FM_CLIPBOARD'; clipboard: FMClipboard | null }
| { type:'REPLACE_LOCAL_MODS'; mods: LocalMod[] }

// useAppState / AppActions 新增
fmNavigate(path: FMPath): void
fmToggleSelect(key: string, selected: boolean): void
fmCopy(items: FMClipboardItem[]): void
fmCut(items: FMClipboardItem[]): void
fmClearClipboard(): void
fmMove(source: NodeRef, targetDir: NodeRef): Promise<FMOpResult>
fmPaste(targetDir: NodeRef): Promise<FMOpResult>
fmCompress(refs: NodeRef[]): Promise<void>
type FMOpResult = { ok:true; count:number }
                | { ok:false; reason:'NOT_FOUND'|'SELF_SUBTREE'|'SAVE_FAILED'; message:string }
```

类图要点见 `docs/class-diagram-v45.mermaid`：`VirtualFS` 依赖 `NodeRef`/`FSTreeNode`；`FMActions` 依赖 `VirtualFS`+`dbService`+`packTreeToZip`；`FileManagerPage` 依赖 `FMActions`；**第五套 `FMSelection` 与既有四套勾选无任何连线**。

---

### 4. 程序调用流程（四条时序图，详见 `docs/sequence-diagram-v45.mermaid`）

#### 4.1 浏览下钻

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant P as FileManagerPage
    participant V as VirtualFS
    participant S as useAppState
    participant R as workspaceReducer
    U->>P: 点击挂载点 / 文件夹
    P->>V: listVirtualChildren(fmNav.path, localMods)
    V->>V: resolveRef → 取 mod.fileTree / fsTree.listChildren
    V-->>P: VirtualNode[]（含 isMountPoint 标记）
    P->>S: fmNavigate([...path, ref])
    S->>R: SET_FM_NAV（记录 scrollY / returnPath）
    P->>P: 渲染面包屑 + 目录列表
    U->>P: 点击文件
    alt manifest.json
        P->>P: ManifestEditDialog → writeManifest
    else .json
        P->>P: JsonEditDialog → writeTextFile
    else 图片/文本
        P->>P: ImagePreviewDialog / 文本预览
    else 二进制
        P->>P: 下载弹窗
    end
```

#### 4.2 复制粘贴

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant P as FileManagerPage
    participant S as useAppState
    participant V as VirtualFS
    participant D as dbService
    participant R as workspaceReducer
    U->>P: 勾选节点 → 复制（或剪切）
    P->>S: fmCopy(items) / fmCut(items)
    S->>R: SET_FM_CLIPBOARD {mode, items}【会话态】
    U->>P: 进入目标文件夹 → 粘贴
    P->>S: fmPaste(targetDir)
    S->>V: 逐 item: resolveRef → cloneSubtree → uniqueName
    V-->>S: changedMods[]（源、目标两棵新树）
    S->>D: saveMods(changedMods)【单事务】
    alt onabort / onerror
        D-->>S: reject
        S-->>P: {ok:false, SAVE_FAILED}（零 dispatch，UI 不变）
    else oncomplete
        D-->>S: resolve
        S->>R: REPLACE_LOCAL_MODS + CLEAR_FM_SELECTION
        opt mode==='cut'
            S->>R: SET_FM_CLIPBOARD null
        end
    end
```

#### 4.3 移动

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant P as FileManagerPage
    participant S as useAppState
    participant V as VirtualFS
    participant D as dbService
    participant R as workspaceReducer
    U->>P: 选中 → 移动 → 选目标文件夹
    P->>S: fmMove(source, targetDir)
    S->>V: isInSubtree(source, targetDir, localMods)?
    alt 移入自身子树
        V-->>S: true
        S-->>P: {ok:false, SELF_SUBTREE}（零落库、零 dispatch）
    else 合法
        S->>V: findNode → deleteNode → uniqueName → insertNode
        V-->>S: changedMods[]
        S->>D: saveMods(changedMods)【单事务】
        alt 事务失败
            D-->>S: reject → S 保持旧 state（原子回滚）
        else 成功
            D-->>S: resolve
            S->>R: REPLACE_LOCAL_MODS + CLEAR_FM_SELECTION
        end
    end
```

#### 4.4 压缩

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant P as FileManagerPage
    participant S as useAppState
    participant V as VirtualFS
    participant Z as packTreeToZip(zip.js 流式)
    U->>P: 勾选节点 → 压缩
    P->>S: fmCompress(refs)
    S->>V: 逐 ref resolveRef → FSTreeNode[]（仅所选子树）
    S->>R: SET_PACK_PROGRESS {phase:'packing'}
    S->>Z: packTreeToZip(nodes, progressCb)【逐条目流式】
    Z-->>S: Blob（真实字节预算，不整包入内存）
    S->>S: download(blob, name.zip) + SET_PACK_PROGRESS done
    S-->>P: ProgressBar 完成态，复用既有打包文案
```

---

### 5. 风险与降级（输出项 8）

- **OOM 红线**：压缩只解析被选中的 `NodeRef`，逐节点 `resolveRef` 得 `FSTreeNode[]`，交既有 `packTreeToZip` 走 zip.js native 流式；**禁止** `Promise.all(blob.arrayBuffer())`、禁止整库 `arrayBuffer`；沿用 v41 `zipBackend` 的 `readBlob` 字节预算与 `maxEntries=200000`。
- **跨包事务性**：`saveMods` 必须一个事务内多个 `put`，`onabort` 拒绝 → 不 dispatch；绝不循环 `saveMod`。`await` 期间禁用操作按钮防并发双写。
- **五套勾选隔离**：`fmSelectedNodeKeys` 只由 `SET_FM_SELECTION`/`CLEAR_FM_SELECTION` 触碰；key 带 `modId::` 前缀，与 UUID/`mod:`/`folder:`/`mod:id` 形态天然不撞；`persistableSelection` 与 `HYDRATE_LIBRARY` 均不写 FM 态。
- **存量 IndexedDB 零迁移**：不加 `LocalMod` 字段、不加 store、不改 `SCHEMA_VERSION`；FM 状态全部会话内存。
- **初始态精确键集测试**：新增字段沿用 `dedupeLog`/`folderTreeUi` 的 `Object.defineProperty(enumerable:false)` 手法，再由 `useAppState.createInitialState` 补回为普通字段，避免破坏既有精确键断言。
- **测试迁移**：`FileTreeExplorer`/`LibrarySearch`/`LibraryActionsMenu` 既有测试完全保留；新行为只加测试文件；确需改断言时仅限 reducer 初始态 2 条。
- **iOS 15.4**：不引入新 API；Blob 由原生 IndexedDB 结构化克隆承担，`makeNodeId` 已有 UUID 兜底；无新 CSS 依赖。
- **降级**：`saveMods` 失败仅 toast 既有「本地保存失败，刷新后可能丢失」；深度命中过多时只展示前 N 条并提示收窄关键词。

---

## Part B · 任务分解

### 6. 依赖包

**零新增**：`zip.js`（`services/zipBackend.ts`）、`packTreeToZip`（`services/zipService.ts`）、`ProgressBar` 已存在直接复用；无 iOS 15.4 兼容负担。React 18 / TS 5 / Vite 5 / Vitest 2 / Tailwind 3 全部沿用。

### 7. 任务列表（≤5，按依赖顺序）

**T01 · 数据与状态地基**（P0，依赖：无）
文件：`src/types/workspace.ts`、`src/hooks/workspaceReducer.ts`、`src/services/dbService.ts`、`src/utils/virtualFS.ts`、`src/utils/fsTree.ts`
交付：FM 类型 + 6 个 action + `saveMods` 单事务 + `insertNode`/`cloneSubtree` + 虚拟树纯函数；处理初始态非枚举技巧与 `HYDRATE_LIBRARY`/`REMOVE_LOCAL_MOD` 清理。

**T02 · 动作/命令层**（P0，依赖：T01）
文件：`src/hooks/useAppState.tsx`、`src/types/domain.ts`、`src/utils/librarySearch.ts`、`tests/fmActions.test.tsx`
交付：8 个 FM action，「先落库后 dispatch」+ 失败零 dispatch；`findDeepNodeHits`；多 ID 防抖勾选复用 `selectByIds` 语义（只写 `selectedPackIds`）。

**T03 · 文件管理器主页面**（P0，依赖：T01、T02）
文件：`FileManagerPage.tsx`(新)、`FMNodeRow.tsx`(新)、`FMSearchBar.tsx`(新)、`FMClipboardBar.tsx`(新)、`Breadcrumb.tsx`(改)
交付：虚拟根浏览/下钻/返回、面包屑、双滚动位置、第五套多选、点击行为分派、双模式搜索、剪贴板条；空态保留「未找到匹配模组，找到 N 个文件夹」。

**T04 · 更多操作 + 压缩 + 打包浮层**（P1，依赖：T01、T02；可与 T03 并行）
文件：`FMMoreMenu.tsx`(新)、`LibraryActionsMenu.tsx`(改)、`PackPanel.tsx`(改)、`ProgressBar.tsx`(复用校验)、`tests/virtualFS.test.ts`(新)
交付：既有功能（检测全部/所选、去重报告、批量后缀、导出清单、复制过期ID、排序、展开/折叠、清空库）入口收拢且文案不改；压缩接 `fmCompress`；`PackPanel` 浮层化；纯函数单测。

**T05 · 集成与回归**（P0，依赖：T03、T04）
文件：`src/App.tsx`、`WorkspacePanel.tsx`、`TabBar.tsx`、`hooks/workspaceReducer.ts`(收口)
交付：工作区 Tab 切到新页面、工具栏跳转打包、关闭浏览回原位、896+ 测试全绿、iOS 15.4 手测清单。

```mermaid
graph LR
    T01[T01 数据/状态地基] --> T02[T02 动作层]
    T01 --> T03[T03 主页面]
    T01 --> T04[T04 更多操作/压缩]
    T02 --> T03
    T02 --> T04
    T03 --> T05[T05 集成回归]
    T04 --> T05
```

### 8. 共享知识（跨文件约定）

1. **节点引用编码**：`refToKey = ${modId}::${nodeId ?? '@root'}`；`parseRefKey` 用 `split('::')`；modId/nodeId 均 UUID，不含 `::`。剪贴板与第五套选中统一用此 key。
2. **路径口径**：`FMPath` 是 ref 数组而非字符串；展示路径用 `name`/`displayName`，`/` 仅出现在 `DeepNodeHit.path`（相对 mod 根）。
3. **同名规则**：一律加后缀 `-2`、`-3`…（扩展名前），**绝不静默覆盖**；移动、粘贴、新建统一走 `uniqueName`。
4. **剪贴板生命周期**：单一槽位、会话态、不持久化；`copy` 保留到用户清空/替换，`cut` 粘贴成功后清空；`HYDRATE_LIBRARY` 重置为空。
5. **进度/文案口径**：压缩复用 `phase:'packing'` 与既有 `ProgressBar`；按钮、确认、Toast 文案沿用现有常量，不新造。
6. **原子回滚**：reducer 纯计算失败 → 返回原 state；IDB 事务 `onabort` → 不 dispatch；两步都失败时 UI 零变化。
7. **写入口唯一**：编辑只经 `writeManifest`/`writeTextFile`；FM 不新增任何 Blob 写入路径。
8. **导航状态**：`fmNav.returnPath` 记住进入前位置，关闭浏览据此回原位；`libraryScrollY`/`librarySearchScrollY` 双滚动位继续保留。
9. **挂载点显示名**：`displayName ?? name ?? rootFolder`；普通文件夹/散文件按 v44 `isPlainFolder`/`sourcePath==='__root__/'` 聚合。

### 9. 待明确事项（需用户/主理人拍板）

1. 「打包所选」浮层是否读取 FM 第五套多选？**架构建议：不读**，保持与 `selectedPackIds` 隔离；若需读须明确两套选中如何合流。
2. 挂载点展示名优先级是否确认为 `displayName ?? name`，散文件虚拟夹是否固定显示「根目录散文件」。
3. 剪贴板源 mod 在粘贴前被删除/清空库时，静默跳过并提示计数差异是否可接受。
4. 压缩默认 zip 文件名取「选中文件夹名」还是固定「所选文件.zip」。
