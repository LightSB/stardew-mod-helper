# 模型级重构设计：单一真实树 + 逐模组索引（v64 / 面向 commit 1e1ac38 v63）

> 架构师：高见远（Gao）　|　性质：**只读设计，不改任何源码**　|　输入：用户当面拍板的铁律 + v60/v61/v62/v63 源码与 git 证据
> 一句话结论：**当前模型把「一个 manifest 一个 LocalMod」当成组织单位，分类层只活在每棵模组树内部、展示层又用末级模组名再套一层挂载点，所以同一个分类必然被复制 N 份且模组名重复；只有让「一整棵真实树」成为唯一数据持有者、把 manifest 降级为指向这棵树的索引记录，才能一次根治。**

---

## 1. 根因定论（一句话 + 证据）

**一句话**：当前模型中「树」挂在每个 manifest 切片上，而「挂载点名」取自 manifest 所在末级文件夹，二者叠加必然产生 `CheckCompatibility → 前置 → CheckCompatibility → 文件`；strip 与不 strip 只是把病换成「丢分类层」或「重复分类层」，都不可能得到唯一一棵完整原样树。

读码/git 证据（均已核实）：

| 证据 | 位置 | 事实 |
|---|---|---|
| 按 manifest 切 N 份 | `src/services/zipService.ts:143-174` `findAllManifestLocations` | 每个 `manifest.json` 生成一个 `location`，`rootFolder`=末级文件夹名 |
| 每切片建一个模组 | `zipService.ts:184-208` `splitTreeByManifests`、`:215-291` `buildModFromLocation` | v63 起 `items` 保留 zip **完整相对路径**，`fileTree = buildTreeFromPaths(items)` → 每个 LocalMod 的树顶层都是 `前置/`；同时 `rootFolder = CheckCompatibility` |
| 展示层再套一层 | `src/utils/virtualFS.ts:54-68` `mountPointName`、`:110-137` `listVirtualChildren([])` | 挂载点名取 `rootFolder`；虚拟根把每个 LocalMod 当独立挂载点 → `CheckCompatibility`(挂载) → `前置`(树顶) → `CheckCompatibility`(真实目录) |
| v60 的另一种错 | git `3fd50de4` `splitTreeByManifests` | 有 `prefix` strip，`fileTree` 顶层是文件 → 分类层 `前置/` **完全丢失** |
| v61 投影已证伪 | git `e73fe0c` 删除 `archiveTree.ts`/`archiveOpScope.ts` | 合成目录与真实树脱节导致「移动后目标不显示」，用户明确反对投影视图 |

**结论**：矛盾不在展示层，在「LocalMod 同时承担 *树容器* 与 *检测/勾选单元*」这一双重身份。必须拆开。

---

## 2. 推荐方案

### 2.1 三方向评估

| 方向 | 单份原样树 | 移动/删除所见即所写 | 逐模组检测/卡片/勾选 | 迁移风险 | 判定 |
|---|---|---|---|---|---|
| **A** 一包一 LocalMod，内嵌 N 个 manifest 元数据 | ✓（需压平挂载层） | ✓ | ✗ 需把 `checkingIds`/`selectedPackIds`/卡片全部改到子记录，等于重写检测域 | 中（要识别同包） | 不推荐：把风险从树挪到检测域 |
| **B** 保留 N LocalMod + 整包展示视图 | 视图可像 | ✗ 投影与真实树两套地址，v61 已因「移动后不显示」废弃 | ✓ | 低 | **明确否决**，用户已定性 |
| **C** 唯一真实树实体 + N 条 manifest 索引记录 | ✓ | ✓（操作直接落在这棵树上，零映射） | ✓ 全部保留在原 id 上 | 低（按路径归并，不需识别同包） | **推荐** |

### 2.2 推荐 C 的精确定义

引入 **一个唯一真实树实体 `FsRoot`**（LocalMod 形态，固定 id、带 `role:'fs-root'`），它持有全库唯一一棵 `fileTree`，顶层就是 `前置/功能/美化`，与 zip 相对路径逐字一致；原 N 个 LocalMod **降级为纯索引记录**（`role:'mod'`、`fileTree: []`），只保留 manifest 元数据、检测状态、勾选 id，并用 `treeRootId` / `manifestNodeId` 指向 FsRoot 树中的节点。

- FM 虚拟根**直接列出 FsRoot 树顶层节点**（`前置/功能/美化`），不显示包名挂载层 → 所见即 `前置 → 模组 → 文件`。
- 移动/删除/打包/编辑**全部只改 FsRoot 树**；索引记录的 nodeId 因移动不改 id 而天然保持有效，无需映射。
- 检测/卡片/勾选仍以原 LocalMod.id 为单位，语义、文案、范围零变化 —— **无退化**。
- 老数据迁移按 **zip 相对路径归并**，不再需要「同包识别」或 `addedAt` 时间窗猜测（详见 §5）。

关键取舍（必须写清）：
- 多次导入的 zip 会**并入同一棵全局树**，同名路径按既有 `uniqueName` 规则加 `-2`（与把两个包解压进同一 Mods 目录等价）。这是唯一的可观察行为变化；用户场景是「一个大 zip」，不受影响。
- 索引记录不再自带 `fileTree`；所有依赖 `mod.fileTree` 的写入口改走 `FsRoot`（清单见 §6），这是本次改造的真正工作量所在。

---

## 3. 数据结构设计

```mermaid
classDiagram
    class FSTreeNode {
        +string nodeId
        +string name
        +"dir|file" kind
        +FSTreeNode[] children
        +Blob data
        +number size
        +string mime
    }
    class LocalMod {
        +string id
        +string name
        +"fs-root|mod" role
        +FSTreeNode[] fileTree
        +string treeRootId
        +string manifestNodeId
        +string importKey
        +Manifest manifest
        +number[] nexusModIds
        +UpdateStatus updateStatus
        +string groupPath
        +string sourcePath
        +boolean isPlainFolder
        +number fileCount
        +number totalSize
    }
    class FsRootRecord {
        <<LocalMod role=fs-root>>
        +固定 id = FS_ROOT_ID
        +fileTree = 唯一真实树
        +manifest = null
        +不参与检测_勾选_卡片
    }
    class ModIndexRecord {
        <<LocalMod role=mod>>
        +fileTree = 空数组
        +treeRootId 指向模组根
        +manifestNodeId 指向 manifest
        +保留全部检测与展示元数据
    }
    class NodeRef {
        +string modId
        +string nodeId
    }
    class VirtualNode {
        +NodeRef ref
        +string name
        +boolean isMountPoint
        +FSTreeNode source
    }
    class UnifiedTreeMeta {
        +number schemaVersion
        +"done|failed" status
        +string startedAt
        +number scanned
        +number merged
        +number failed
        +string[] failedIds
    }
    class UnifiedTreeSnapshot {
        +string takenAt
        +number schemaVersion
        +LocalMod[] mods
    }
    class UnifiedTreeMigration {
        +ensureUnifiedTree() Promise~UnifiedTreeMeta~
        +rollbackUnifiedTree() Promise~number~
        +mergeByPath(root, trees) MergeReport
        +restorePrefixForStripped(mod) FSTreeNode[]
    }
    class virtualFS {
        +listVirtualChildren(path, mods) VirtualNode[]
        +pathDisplayNames(path, mods) string[]
        +isInSubtree(src, dst, mods) boolean
    }
    class zipService {
        +parseModsZip(file, mode) ModParseOutcome
        +packTreeToZip(mods, ...wysiwyg) Blob
    }
    class dbService {
        +loadAllMods() LocalMod[]
        +saveMods(mods) void
        +rawGetAllMods() LocalMod[]
    }
    class updateService {
        +detectAllUpdates(mods) void
    }
    class librarySearch {
        +findDeepNodeHits(mods, q) DeepNodeHit[]
        +searchLibrary(mods, state) LibraryHit[]
    }

    LocalMod <|-- FsRootRecord
    LocalMod <|-- ModIndexRecord
    LocalMod "1" *-- "0..*" FSTreeNode : fileTree（仅 FsRoot 非空）
    FsRootRecord "1" <-- "0..*" ModIndexRecord : treeRootId / manifestNodeId 指向
    FsRootRecord "1" <-- "0..*" NodeRef : modId 恒为 FS_ROOT_ID
    VirtualNode "1" *-- "1" NodeRef
    NodeRef "0..*" --> FSTreeNode : nodeId
    UnifiedTreeMigration --> UnifiedTreeMeta : 写状态（最后）
    UnifiedTreeMigration --> UnifiedTreeSnapshot : 写快照（最先）
    UnifiedTreeMigration --> dbService : 单事务 put / rollback
    UnifiedTreeMigration --> FsRootRecord : 归并产出
    virtualFS --> FsRootRecord : 虚拟根直接列顶层节点
    zipService --> FsRootRecord : 导入产出单一树
    zipService --> ModIndexRecord : 逐 manifest 索引
    updateService --> ModIndexRecord : 逐条检测（id 不变）
    librarySearch --> FsRootRecord : 仅名字匹配
```

### 字段契约（新增，全部可选，老记录零迁移即可读）

| 字段 | 归属 | 语义 |
|---|---|---|
| `role?: 'fs-root' \| 'mod'` | LocalMod | 缺省视作 `'mod'`（`normalizeLocalMod` 保守透传）。`fs-root` 是唯一树持有者 |
| `treeRootId?: string \| null` | 索引记录 | 该模组根目录在 FsRoot 树中的 nodeId；打包/删除/路径展示的根 |
| `manifestNodeId?: string \| null` | 索引记录 | manifest.json 文件节点 nodeId；改写 manifest 的唯一寻址依据 |
| `importKey?: string` | 两类 | 同一次导入共享的批次 UUID（仅审计/未来按包回退，不参与分组） |
| `FS_ROOT_ID` | config 常量 | 固定 UUID，避免与用户 id 冲突 |

`isRealMod()` 增加 `role !== 'fs-root'` 守卫；其余检测/去重/勾选统计口径不变。

---

## 4. 关键机制落地规则

### 4.1 展示：虚拟根如何出现 `前置 → 模组 → 文件`

1. `listVirtualChildren([])` 不再 `mods.map(toMountNode)`，而是取 `FsRoot.fileTree` 顶层节点，逐个转成 `VirtualNode`：`ref={modId: FS_ROOT_ID, nodeId: node.nodeId}`、`isMountPoint=false`、名字取真实节点名。**根层不再有挂载点/包名一层**。
2. 下钻路径 `FMPath` 首段即真实分类节点 ref，其后逐段真实 nodeId；`listVirtualChildren` 走通用 `findNode` 下钻，删除「首段挂载点不消耗层级」的特例（保留对历史 `nodeId:null` 会话路径的兼容兜底：等同 FsRoot 根层）。
3. `pathDisplayNames` 不再注入 `mountPointName`，面包屑最左保留 `全部文件` 占位，其后逐级为真实节点名 → `全部文件 / 前置 / CheckCompatibility`。
4. `hitToPath`（搜索跳转）按 FsRoot 树名逐段定位，不再合成挂载段；`moveTargetTree` 的根节点列表与 FM 根列表同源。
5. 校验目标：一个含 `前置/CheckCompatibility/manifest.json` 与 `前置/其他模组/…` 的 zip 导入后，FM 根 = [`前置`,`功能`,`美化`]，进 `前置` = [`CheckCompatibility`,`其他模组`]，进模组 = [`manifest.json`,…]。**逐字、单份、不丢层、无重复模组名**。

### 4.2 移动 / 删除 / 打包：所见即所写

- `fmMove` / `fmMoveBatch`：source/target 一律是 FsRoot 树上的真实 `NodeRef`，沿用现有 `deleteNode + insertNode + 单事务 saveMods`；**目标 nodeId 就是用户点进去的目录节点**，重渲染后必然可见。跨「模组」移动在本模型下就是同树移动，无需逐模组映射。
- 整包 ref（`nodeId:null`）：仅作为历史剪贴板/会话兼容；语义收敛为「FsRoot 整棵树」，禁止移入自身子树；新 UI 不再产生该 ref。
- `fmDeleteSelected`：在 FsRoot 树上删除节点子树；若被删子树包含某索引记录的 `treeRootId` 或 `manifestNodeId`，**同一事务**删除对应索引记录（保持「移除模组」既有语义）；否则只删文件。
- 勾选/限制：仍严格限定「当前可见层」，导航换层清勾选、失效勾选自愈 —— 零改动。
- 打包：`packTreeToZip(..., wysiwyg=true)` 不变，改为喂 FsRoot 子树（库卡片打包按 `treeRootId` 取子树；FM 压缩按可见节点取子树）；zip 内路径就是树上所见路径，不加任何前缀。
- 统计同步：一次树变更提交后，用 `syncIndexStats(fsRoot, mods)` 按 `treeRootId` 重算受影响索引记录的 `fileCount`/`totalSize`；与树写入同一事务。
- manifest / 文本编辑（`LocalModCard:92`、`writeManifest`、`writeTextFile`）：改为按 `manifestNodeId` / 原 nodeId 在 FsRoot 树中定位，写回 FsRoot 并同步索引记录的 manifest 字段；不再 `findManifestPath(mod.fileTree)`。

### 4.3 检测更新与模组卡片：无退化

- `detectAllUpdates` 仍遍历 `isRealMod` 记录；FsRoot 被排除，**N 条索引记录逐条检测**，原 id、`nexusModIds`、`lastCheckedAt`、`degraded` 文案、缓存 TTL、降级分支一字不改。
- `LocalModCard` 仍按索引记录渲染：名称、作者、版本、N 网 id、勾选、翻译、检测 chip 全部不变；仅「编辑 manifest」入口改走 `manifestNodeId`。
- 唯一差异：卡片显示的目录路径由 `treeRootId` 在 FsRoot 树上现算（等价 `groupPath/rootFolder`），移动后自动跟随，不会出现「路径写死、移动后失真」。
- 退化评估：**无退化**。方向 A 才会退化为整包级检测或需重写检测域；C 保留逐模组粒度。

### 4.4 搜索：保持「仅名字匹配」

- `findDeepNodeHits` 改为遍历 **FsRoot 唯一树**，判定仍是 `node.name.toLowerCase().includes(query)`（`v63` 用户已授权的收紧口径**逐字保留**），`path` 字段仅用于跳转、不参与判定；不再因祖先 `前置/` 让所有后代误命中。
- `parseIdListQuery` / `searchLibraryByIds` 语义不变。
- `searchLibrary` 的元数据字段匹配不变；`collectFileTreeStrings` 的**路径串**不再纳入（索引记录 `fileTree=[]` 自然为空），需要文件/文件夹名命中卡片时改用共享的 `collectNodeNames(fsRoot.fileTree)`（**只收 name、不收 path**），与深度搜索同源，避免重新引入前缀噪声。
- 多关键词：查询仍按 trim + lowercase 子串语义逐词判定，不引入新打分/排序。

---

## 5. 老数据迁移（最高风险，可执行收敛规则）

### 5.1 核心简化：按路径归并，不识别同包

用户问「可否按 groupPath/sourcePath 把同包模组重建为一棵树、如何识别同包」。**答案：不需要识别同包。** 每条老记录贡献自己的「zip 完整相对路径树」，把所有记录按路径合并进同一棵 FsRoot 树，分类层自然重建。`sourcePath`/`groupPath` 只用于**补全 v60 被 strip 掉的前缀**，不用于分组决策 —— 因此不存在 `addedAt` 时间窗猜测、不存在误合并两个 zip 的风险，也没有「zip 名未持久化」的障碍（已核实：现有 LocalMod **没有**任何 zip 名字段）。

### 5.2 三种历史形态与判定（签名驱动，不靠版本号）

| 形态 | 签名 | 处理 |
|---|---|---|
| v63 完整路径树 | `fileTree` 顶层链包含 `sourcePath` 分段，无 `::mat::`、无整链重复 | 按现有路径直接归并 |
| v61/v62 父链实体化 | `hasRedundantMatChain(mod)` 为真（schema6 的 `ensureTreeConvergence` 已先跑） | 先复用 `convergeSourcePath` 剥离工具层冗余，再归并；用户真实分类目录不动 |
| v60 strip 树 | 顶层链**不含** `sourcePath` 分段（树顶是文件或模组内目录） | 用 `splitSourceSegments(sourcePath ?? groupPath+'/'+rootFolder)` 构造新目录层包在树外，再归并；原节点 nodeId 与 Blob 引用原样保留 |

### 5.3 迁移步骤（顺序不可换）

1. 入口 `ensureUnifiedTree()`，schemaVersion 7；若 meta `status==='done'` 且版本一致 → 直接返回（幂等）。
2. 先执行既有 `ensureTreeConvergence()`（schema6，失败吞掉照常读），保证 mat 冗余已剥离。
3. `rawGetAllMods()`（原生结构化克隆，Blob 不 JSON 化）。
4. **写前快照**：键 `unifiedTreeSnapshot`；同 schema 快照已存在则**绝不覆盖**（中途失败重试时以最初快照为唯一回退依据）；写失败即中止、零写入。
5. 逐条转换（单条失败不阻断整库）：
   - 形态判定 → 得到带完整相对路径的树；
   - `mergeByPath` 归并：目录按名字合并子节点；**文件遇到同路径不覆盖**，走 `uniqueName` 加 `-2/-3`，并在报告中记录；nodeId 与 Blob **按引用**保留；
   - 以 `sourcePath`（或兜底 `groupPath/rootFolder`）定位模组根目录 → `treeRootId`；在其下按 basename `manifest.json` 定位文件节点 → `manifestNodeId`（找不到置 null 并标记，记录保留不丢）；
   - 产出索引记录 `{...raw, role:'mod', fileTree:[], treeRootId, manifestNodeId, importKey}`；**note/originalName/updateStatus/lastCheckedAt 等一切用户数据原样透传**。
6. **全局守恒校验**：输入所有 Blob 引用必须在归并树中原样出现（按引用身份集合相等）；任一不符 → 整批不写、状态 failed、下次重试。
7. 单事务写入：FsRoot（若无则新建）+ 全部成功转换的索引记录；**失败记录保持磁盘原样**，不 overwrite、不 delete。
8. 最后写 meta `unifiedTree`（含 `failedIds`）；`failed>0` 状态为 failed，下次启动仅重试失败 id。

### 5.4 回退 / 幂等 / 零丢失保证

- `rollbackUnifiedTree()`：从快照把记录原样 `put` 回 mods，清除 `unifiedTree` 状态；**只覆盖快照中出现的 id**，不 clear、不删除快照外数据；回退顺序为「先回退 schema7，再按需回退 schema6」。
- 幂等三重：meta done 标记、记录 `role` 标记、归并函数对已归并路径的重写是无副作用的（同 nodeId 不新增）。
- 失败单条保留原记录可重试；`normalizeLocalMod` 对新增字段保守透传，回退后旧版本读取零异常。
- **不做** clear/delete/overwrite 未变更记录；任何一步抛错都停在写库之前或停在快照可回退状态。

---

## 6. 影响面

### 6.1 需改动文件（相对路径）

| 层 | 文件 | 改动 |
|---|---|---|
| 契约 | `src/types/workspace.ts` | 新增 `role` / `treeRootId` / `manifestNodeId` / `importKey` / `UnifiedTreeMeta` / `UnifiedTreeSnapshot`；`isRealMod` 排除 fs-root |
| 配置 | `src/config/index.ts` | `schemaVersion 6→7`；新增 `unifiedTreeMetaKey` / `unifiedTreeSnapshotMetaKey` / `fsRootId` |
| 归一化 | `src/utils/normalizeLocalMod.ts` | 透传新字段（缺省 `'mod'`） |
| 导入 | `src/services/zipService.ts` | `parseModsZip` 产出 1 FsRoot + N 索引记录；`buildModFromLocation` 改产索引；保留 skip/budget/进度/文案/分组口径；`packTreeToZip` 入参适配 |
| 归档 | `src/utils/zipEntryClassifier.ts` | `buildPlainFolderMod` 产索引记录 + FsRoot 路径归并 |
| 迁移 | `src/services/dbService.ts`、`src/utils/unifiedTreeMigration.ts`（新）、`src/utils/sourcePathMaterialize.ts`（复用） | 快照/归并/守恒/单事务/回退/幂等 |
| 视图 | `src/utils/virtualFS.ts`、`src/utils/moveTargetTree.ts`、`src/components/workspace/FileManagerPage.tsx` | 虚拟根列真实顶层节点、路径无挂载层、`hitToPath` 适配 |
| 操作 | `src/hooks/useAppState.tsx`、`src/utils/fmDeleteTargets.ts` | FM 操作落 FsRoot；索引记录同步；`writeManifest`/`writeTextFile`/`packSelected` 改寻址 |
| 卡片 | `src/components/workspace/LocalModCard.tsx` | manifest 编辑走 `manifestNodeId` |
| 检测 | `src/services/updateService.ts` | 仅加 fs-root 排除守卫（经 `isRealMod` 已覆盖则零改动） |
| 搜索 | `src/utils/librarySearch.ts` | 深度命中遍历 FsRoot、仅 name；`collectNodeNames` 共享 |
| 文档 | `docs/system_design.md`、`docs/class-diagram.mermaid`、`docs/sequence-diagram.mermaid` | 本设计 |

### 6.2 测试更新

- 新增：`unifiedTreeMigration.test.ts`（三形态判定、按路径归并、Blob 守恒、同路径 -2、幂等、失败保留、快照回退）。
- 改写断言（原「N 个模组各自完整树」改为「1 FsRoot 完整树 + N 索引」）：`tests/qa-v62-import-probe.test.ts`、`tests/v61-materialize.test.ts`、`tests/qa-v62-convergence-probe.test.ts`、`tests/qa-yan-round2-independent.test.ts`、`tests/v57-import-e2e.test.tsx`。
- 视图/操作：`tests/virtualFS.test.ts`、`tests/v61-filza-visibility.test.tsx`、`tests/v61-qa-dom-visibility.test.tsx`、`tests/v50-fm-mount-ops.test.tsx`、`tests/v59-move-contract.test.ts`、`tests/v59-move-tree.test.tsx`。
- 搜索/打包/检测：`tests/v61-search-zero-regression.test.ts`、`tests/qa-v62-search-probe.test.ts`、`tests/v61-pack-wysiwyg.test.ts`、`tests/v23-update-speed.test.ts`、`tests/v37-status-chip.test.tsx`。
- 不回归：ID 搜索、勾选语义、降级文案、过滤集合（`__MACOSX`/`._*`/`.DS_Store` 过滤，`Thumbs.db` 保留）相关断言原样保留。

### 6.3 schema 演进

- `APP_CONFIG.db.schemaVersion`: 6 → 7；**物理 IDB version 保持 1**（stores 不变）。
- 保留 schema5/6 的 meta 键不动，形成可链式的回退路径；新增 `unifiedTree` / `unifiedTreeSnapshot` 两键。
- 新增字段全部可选，旧版本代码读到新记录仍可正常工作（向后兼容）。

---

## 7. 任务分解（按依赖顺序，5 个任务）

```mermaid
graph TD
    T01[T01 数据契约与配置地基] --> T02[T02 导入链路改产单一树]
    T01 --> T03[T03 老数据收敛迁移与回退]
    T03 --> T04[T04 FM 展示与操作层适配]
    T02 --> T05[T05 卡片/检测/搜索/打包收口与回归]
    T04 --> T05
```

### T01 数据契约与配置地基
- **源文件**：`src/types/workspace.ts`、`src/config/index.ts`、`src/utils/normalizeLocalMod.ts`
- **依赖**：无　**优先级**：P0
- 定义 `role`/`treeRootId`/`manifestNodeId`/`importKey`、两个 meta 类型、`FS_ROOT_ID`；schemaVersion 7 + meta keys；`isRealMod` 排除 fs-root；normalize 透传新字段。

### T02 导入链路改产单一树
- **源文件**：`src/services/zipService.ts`、`src/utils/zipEntryClassifier.ts`、`tests/qa-v62-import-probe.test.ts`
- **依赖**：T01　**优先级**：P0
- `parseModsZip` 一次导入产出 1 FsRoot（完整相对树）+ N 索引记录；普通文件夹/散文件桶同样归入 FsRoot；skip/budget/进度/分组/重复报告文案不变；新增「根层逐字等于分类层」断言。

### T03 老数据收敛迁移与回退
- **源文件**：`src/utils/unifiedTreeMigration.ts`（新）、`src/services/dbService.ts`、`src/utils/sourcePathMaterialize.ts`、`tests/unifiedTreeMigration.test.ts`（新）
- **依赖**：T01（可与 T02 并行）　**优先级**：P0
- 按 §5 实现：形态签名 → 补前缀 → 按路径归并 → Blob 守恒 → 快照 → 单事务 → meta 状态 → 回退 → 幂等；失败单条保留。

### T04 FM 展示与操作层适配
- **源文件**：`src/utils/virtualFS.ts`、`src/utils/moveTargetTree.ts`、`src/components/workspace/FileManagerPage.tsx`、`src/hooks/useAppState.tsx`（FM 操作段）、`src/utils/fmDeleteTargets.ts`
- **依赖**：T03　**优先级**：P0
- 虚拟根直接列 FsRoot 顶层节点；`hitToPath`/面包屑/移动目标树适配；移动/删除/压缩落 FsRoot 并同步索引统计；勾选作用域零改。

### T05 卡片/检测/搜索/打包收口与回归
- **源文件**：`src/components/workspace/LocalModCard.tsx`、`src/hooks/useAppState.tsx`（写入/打包段）、`src/utils/librarySearch.ts`、`src/services/updateService.ts`、§6.2 测试清单
- **依赖**：T02、T04　**优先级**：P0
- manifest 编辑改 `manifestNodeId`；`packSelected` 按 `treeRootId`；深度搜索遍历 FsRoot 且仅 name；检测域排除 fs-root；全量回归。

---

## 8. 风险与待确认

| 项 | 说明 | 不拍板的后果 |
|---|---|---|
| 多次导入合并进同一棵全局树 | 本设计默认合并，同名路径 `-2`（等价解压到同一 Mods 目录）。若用户要求「每次导入独立成盘、FM 根多一层包名」则需回退到方向 A 的挂载语义 | 维持默认即可，无阻塞；若事后改主意需再做一次迁移 |
| 索引记录 `fileTree` 置空 | 所有依赖它的写入口已在 §6.1 列全，必须逐项改；漏改会静默失败 | 工程师需按清单核对，不可只改展示层 |
| 迁移失败态 | 失败记录原样保留并写 `failedIds`；UI 应提示「可重试」，不谎报成功 | 若忽略 failedIds，用户老数据看似迁移完成但树不完整 |
| 打包目标 | 库卡片打包取 `treeRootId` 子树（顶层为模组文件夹），FM 压缩取可见节点子树；两者均不加前缀 | 若混用会重新出现多余父层，违反所见即所得 |

**无需用户拍板**的部分：分类树形态、逐模组检测粒度、搜索收紧口径、迁移快照/回退策略 —— 均按已拍板铁律与 v63 既有授权执行。
