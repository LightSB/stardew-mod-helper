# 空库悖论（161 条记录却显示空库）只读诊断 + 根治设计

> 架构师：高见远（Gao）　|　性质：**只读设计，不改任何源码**（实现由工程师完成）
> 证据基线：`73bf414`(v64 引入 FsRoot/迁移) → `e2c623f`(v65 打包修复) → `f57fb34`(v66 重命名)
> 一句话结论：**坏的不是一个“记录数”，而是唯一持有真实树的 FsRoot 节点数组为空。根层展示只读 FsRoot.fileTree，统计读 mods.length，二者同源不同口径；迁移的 `done` 幂等 + “空树索引直接 continue” + “空→空守恒通过”三件事叠加，把“空 FsRoot + 161 条索引”写成了永久正确状态。**

---

## 1. Implementation Approach（含根因定论、自愈策略、根治方案）

### 1.1 根因定论（证据链）

| # | 事实 | 证据位置 |
|---|---|---|
| 1 | 根层 `children = listVirtualChildren(path=[], mods)`；`children.length===0` 渲染「本地模组库还是空的」；统计 `共 {mods.length} 个模组与文件夹`、大小 `mods.reduce(totalSize)` 独立计算 | `src/components/workspace/FileManagerPage.tsx:307, :1249-1256, :1273, :446-448` |
| 2 | `listVirtualChildren` 对 `path=[]`：`isLegacyMountPath()` 因 `path.length===0` 必为 false；只要 `getFsRoot(mods)` 非空就进入 FsRoot 分支，`level = fsRoot.fileTree`，`unified = level.map(...)` | `src/utils/virtualFS.ts:52-57, :144-164` |
| 3 | FsRoot 分支在根层额外拼接 `legacyMounts(mods)`，而该函数**只收 `fileTree.length>0` 的非 fs-root 记录**；v64 后正常索引记录 `fileTree=[]`，故此项必为空 | `src/utils/virtualFS.ts:41-46, :161-163` |
| 4 | **判别性推论**：若 FsRoot 完全缺失，走 `:166-168` 的 `safeMods.map(toMountNode)`，161 条记录会显示成 161 个挂载点，**不可能出现截图中的空态**。因此坏库的确切形态是 **FsRoot 存在、但其 `fileTree` 为空/非数组**，且其余记录全是空树索引。（161 = 1 个空 FsRoot + 160 条索引，与截图数字吻合） | `src/utils/virtualFS.ts:31-34, :144-168` |
| 5 | 迁移幂等：`existing.status==='done' && schemaVersion===7` 时**第一行就 return**，启动每日调用也不再检查数据健康 | `src/utils/unifiedTreeMigration.ts:327-333`；`src/services/dbService.ts:333-339, :304-307` |
| 6 | 即使强制重跑也不修复：`role==='mod' && fileTree.length===0` 的记录直接 `continue`，不参与 tree 归并；若 FsRoot 树为空且无 legacy 树，则 `tree=[]` | `src/utils/unifiedTreeMigration.ts:372-384, :358-364` |
| 7 | 守恒校验用 `raws.map(m => m.fileTree)`：空索引贡献空集合 → `空⊆空` 判定通过，**不会拦截错误**；随后 `buildFsRoot([])` 落库并把 meta 再次写成 `done` | `src/utils/unifiedTreeMigration.ts:409-444` |
| 8 | 该缺陷是 v64 首次引入时的设计漏洞：`git log -- src/utils/unifiedTreeMigration.ts` 只有 `73bf414` 一次提交，后续 v65/v66 均未触碰迁移与 `listVirtualChildren` | git 证据（v65 stat 仅 PackPanel/useAppState/zipService/packSelection；v66 stat 仅 FMTaskBar/FileManagerPage） |

**为什么永久卡死**：`done` 标记表达的是“我跑过一次”，而不是“库是健康的”。启动链路 `loadAllMods({unified:true}) → ensureUnifiedTree()` 每次都命中幂等早退；即使手工清掉标记，重跑也会再次产出空 FsRoot 并重新写下 `done`。这是一个自我确认的闭环，用户侧表现为“解压完不显示，却有记录，刷新仍在”。

**能触发该状态的数据形态（穷举）**

| 形态 | 是否能产生截图的空态 | 说明 |
|---|---|---|
| A. FsRoot 存在但 `fileTree=[]`，其余均为空树索引，meta done | ✅ **本次实况** | 迁移在 `tree=[]` 时产出（证据 5-7）；或 FsRoot 树被不经级联的操作清空后索引残留 |
| B. FsRoot 完全缺失 + 全部空树索引 + meta done | ❌（会显示 161 个挂载点） | 但下钻任一挂载点为空，且迁移不会重建 → 仍属坏库，需纳入自愈判定 |
| C. FsRoot 缺失 + 部分记录仍有非空 fileTree | ❌ | 旧库兼容视图可见；迁移会正常重建（前提 meta 非 done） |
| D. FsRoot 有树，但索引 `treeRootId` 悬空 | ❌（分类层可见，卡片/打包失效） | 轻量“重链接”即可，无需全量重建 |
| E. 导入无有效条目（`fsTree.length===0`） | ❌ | `zipService.ts:401-403, :545-547` 只在非空时产 FsRoot；此时 `incoming=outcome.mods`（完整树），后续可被迁移重建 |
| F. 导入时 `stateRef.current.localMods` 尚未水合 FsRoot | ❌（但会丢旧树） | `useAppState.tsx:920-943, :1015-1040` 用固定 id 的 `outcome.fsRoot` 覆写旧 FsRoot，老索引悬空。属相邻风险，必须一并根治 |

**v62/v66 已独立核实**：v62 修的是“读取失败误报空库”（`dbService.ts:333-339`、`useAppState.tsx:2888-2921`），本次截图无失败提示条、161 条确已水合；v66 仅新增重命名，未触及展示/迁移链路。

### 1.2 自愈重建策略（最关键）

**设计原则：不 bump schemaVersion（保持 7）、不 clear、不 delete、不覆盖未列入的记录；先只读诊断，再按快照优先级重建，最后单事务写入 + 独立 meta 记录。**

#### (a) 启动健康判定（纯函数，在任何展示之前）

```
dataRecords = mods.filter(m => m && m.id !== FS_ROOT_ID && m.role !== 'fs-root')
hasRealData = dataRecords.some(m =>
    m.fileTree?.length > 0 || m.fileCount > 0 || m.totalSize > 0 || !!m.manifest || !!m.sourcePath)
fsRoot      = getFsRoot(mods)
treeOk      = !!fsRoot && Array.isArray(fsRoot.fileTree) && fsRoot.fileTree.length > 0
legacyTrees = dataRecords.filter(m => m.fileTree?.length > 0)

NEEDS_HEAL   = hasRealData && !treeOk && legacyTrees.length === 0   // 本次坏库命中
NEEDS_RELINK = hasRealData && treeOk && dataRecords.some(m =>
    m.treeRootId && !findNode(fsRoot.fileTree, m.treeRootId))       // 廉价的悬空修复
```

命中 `NEEDS_HEAL` 时**必须突破 meta done 幂等**：在 `loadAllMods({unified:true})` 中，把健康守卫放在 `ensureUnifiedTree()` **之前**（健康库仍走原幂等路径，零额外写入）。不修改 `done` 语义，而是新增独立出口 `runUnifiedTreeSelfHeal()`。

#### (b) 重建源优先级与可用性核实

| 优先级 | 数据源 | 可用性判断 | 说明 |
|---|---|---|---|
| P0 | 当前 `FsRoot.fileTree` | 非空即健康，不重建 | — |
| P1 | **`unifiedTreeSnapshot`**（schema7） | meta 存在、`schemaVersion===7`、`mods` 为数组、且其中**任一记录 fileTree 非空** | v64 首次迁移的写前快照（`unifiedTreeMigration.ts:349-356`）。同版本绝不覆盖；只有 `clearAll(true)` 才删除。本次用户有 161 条数据 → 未被清空 → **大概率仍在且含原始树 + Blob** |
| P2 | **`treeConvergenceSnapshot`**（schema6） | 同上，schema===6 | v62 收敛写前快照（`dbService.ts:226-234`），同样永不覆盖；若库早于 v62，是第二道保险。需经 `normalizeLegacyTree()` 再归并 |
| P3 | 当前非 fs-root 记录中 `fileTree.length>0` 的残留 | 存在即用 | 迁移已支持；若存在则 `NEEDS_HEAL` 不成立（会走常规迁移） |
| P4 | 以上皆空 | 无 Blob 可恢复 | **诚实兜底，见 (e)** |

> 快照可用性关键事实：`unifiedTreeSnapshot` 与 `treeConvergenceSnapshot` 都只写一次、不覆盖、不被迁移回退清除；`clearAll(true)` 是唯一清除路径，而 `clearLocalLibrary()` 才会调用它（`useAppState.tsx:2870-2884`）。用户库仍有 161 条，说明未执行清空 → **先按 P1 恢复，实测报告快照命中情况**。注意快照可能是更早时点的状态，因此必须与当前非空树**归并**而非“替换”，否则会丢快照之后的导入。

#### (c) 可执行重建步骤（顺序不可换）

1. **只读预检** `inspectLibrary(db)`：读 mods + 三个 meta 键（unifiedTree / unifiedTreeSnapshot / treeConvergenceSnapshot / 新增 heal meta），产出 `{needsHeal, needsRelink, sources, blobRefCount}`，零写入。
2. **写前安全快照**：把当前 mods 原样 put 到新 meta 键 `unifiedTreeHealSnapshot`（结构化克隆，Blob 不 JSON 化；同键已存在绝不覆盖）。原有两个快照一律保留。
3. **取种子**：P1 快照全部记录（**含快照中的 fs-root 记录本身**）→ P2 快照（逐条 `normalizeLegacyTree`）→ P3 当前残留 → 当前 FsRoot 树。`mergeByPath` 逐棵归并（目录按名合并、同路径文件 `-2`、nodeId/Blob 按引用）。
4. **守恒校验**：对每个来源分别 `collectBlobRefs`，其并集必须全部出现在归并树中（同一遍内存内按对象身份，不跨来源假设同一 Blob 相同身份）；不通过 → 整批不写、heal meta 记 failed、下次重试。
5. **重建 FsRoot**：`buildFsRoot(mergedTree, importKey, existingRoot)` 保留 `addedAt` 等用户字段；`mergeByPath` 天然保持“前置→模组→文件”层级、单份、不重复、不丢层。
6. **重链接索引（只增改指针与统计）**：对每个数据记录，若原 `treeRootId` 在新树中仍存在则保留；否则 `buildIndexRecord(record, mergedTree, importKey)` 用 `sourcePath → groupPath/rootFolder` 推导路径重新定位；其余字段（manifest、检测、note、勾选 id、originalName…）一律 spread 原样透传。定位不到的记录**保留不动**并把 id 记入 `unresolvedIds`（不删、不造树）。
7. **单事务写入**：`saveMods([newFsRoot, ...relinkedRecords])` —— 仅 put 列出的 id，零 delete、零 clear。
8. **最后写独立 meta** `unifiedTreeHeal = {schemaVersion:7, status, source, mergedFiles, relinked, unresolvedIds, finishedAt}`；`unifiedTree` 原 done 标记不动（避免制造新一批“标记 done 但实际坏”）。写失败 → meta failed + 保留安全快照，下次启动重试。
9. **写后复检**：重新执行 (a)；若仍 `NEEDS_HEAL`，展示显式错误横幅（**不再显示“本地模组库还是空的”**），禁用会污染树的编辑/移动/打包操作，提供“重试 / 从安全快照回退 / 重新上传原 zip”入口。

#### (d) 零丢失保证与回退

- 全程 `rawGetAllMods()` / `loadMeta()` 原生结构化克隆，`mergeByPath` 只改包裹结构不复制字节；`saveMods` 单事务 put；无任何 `deleteMod(s)` / `clear()`。
- 新增 `rollbackUnifiedTreeHeal()`：仅把 `unifiedTreeHealSnapshot` 中的 id 原样 put 回，清 heal meta，保留原 `unifiedTree`/两套迁移快照，可重复回退；与既有 `rollbackUnifiedTree(includeConvergence)` 并存、互不影响。
- 索引记录数、名字、manifest 元数据、检测状态、勾选 id 一字不改；仅 `treeRootId`/`manifestNodeId`/`fileCount`/`totalSize` 按真实树重算。

#### (e) P4 无快照时的诚实兜底（必须用户拍板，见 §5）

没有含 Blob 的快照时，**字节在物理上已不存在**（空树索引不持有 Blob），任何代码都无法凭 359MB 的汇总数字还原内容。可行的最小损失方案：用索引记录保留的 `sourcePath/groupPath/rootFolder/fileCount/totalSize` 构造**元数据骨架树**（目录层级 + 占位文件节点，`data` 缺失、`size=0`），使 160 条记录可见、可选、可重新上传覆盖；同时明确标注“文件内容需重新上传原 zip”。绝不静默生成空文件并声称已恢复。

### 1.3 根治方案候选与推荐

| 方案 | 做法 | 优点 | 缺点 | 判定 |
|---|---|---|---|---|
| **A（推荐）** | 保留 v64 迁移不动；新增独立“健康守卫 + 自愈重建”层 + 导入不变量 + 展示兜底；schema 保持 7 | 健康库零写入；坏库精准自愈；快照优先级明确；可独立回退；符合“禁止叠加补丁”的真正含义（把漏洞变成显式不变量） | 新增一个模块/两个 meta 键；归并与重链接逻辑需与迁移共享 helper | **推荐** |
| B | 修改 `runUnifiedTreeMigration` 的幂等条件，把“空树有数据”纳入强制重跑，并把快照重建并入迁移 | 单一入口 | 一次性迁移与周期性自愈混在一起；判定过松会误伤健康库；`done` 语义被稀释；回退路径耦合 | 备选，不推荐 |
| C | `schemaVersion 7→8` 让全库重跑 | 改动最小 | 所有健康库都被重写；在 359MB 真实数据上再赌一次，正是用户最怕的“又制造一批标记 done 但实际坏” | **明确否决** |

**A 的三个根治动作**

1. **导入落库不变量**（`zipService.ts` + `useAppState.tsx`）：
   - `indexMods.length > 0 ⇒ fsRoot 存在且 fsRoot.fileTree.length > 0`；违反则该批不落库、写入 skipped（明确原因），绝不产生孤儿索引。
   - 导入前**从 DB 现读 FsRoot**（新增只读 `dbService.getFsRootMod()`）与 `workingMods` 合并，消除 `stateRef` 未水合时用固定 id 覆写旧树的风险（形态 F）。
   - `fsTree.length===0` 时保持现有 `incoming=outcome.mods` 语义，并在导入后触发一次轻量健康复检。
2. **迁移幂等漏洞**：在 `runUnifiedTreeMigration` 写库前增加终态断言 `tree.length>0 || 数据记录全空`；不满足则**不写 `done`**，改 status=`failed` + reason=`EMPTY_TREE_WITH_DATA`，从源头杜绝新的“坏但标记 done”。健康库的早退路径保持不变。
3. **展示兜底**（`virtualFS.ts` + `FileManagerPage.tsx`）：FsRoot 分支根层若 `level=[]` 且存在 `hasRealData` 的数据记录，返回 `dataRecords.map(toMountNode)` 作为**只读占位视图**（名字走既有 `mountPointName`，筛选口径不变），并给出“文件树待恢复”横幅；`listVirtualChildren` 与 `pathDisplayNames` 共用同一判定，避免面包屑与列表错位。此兜底只保证“不谎报空库”，不替代自愈。

---

## 2. File List（影响面：需改动文件）

| 类别 | 文件 | 改动摘要 |
|---|---|---|
| 新增 | `src/utils/unifiedTreeSelfHeal.ts` | `inspectLibrary` / `runUnifiedTreeSelfHeal` / `rollbackUnifiedTreeHeal` / 快照优先级与守恒 |
| 契约 | `src/types/workspace.ts` | 新增 `UnifiedTreeHealMeta`、`LibraryHealthReport`、`TreeSourceKind`；不改既有 `UnifiedTreeMeta`/`UnifiedTreeSnapshot` |
| 配置 | `src/config/index.ts` | 新增 `unifiedTreeHealMetaKey`、`unifiedTreeHealSnapshotMetaKey`；**schemaVersion 保持 7、IDB version 保持 1** |
| 数据层 | `src/services/dbService.ts` | 只读诊断端口、heal meta 读写、`loadAllMods({unified:true})` 在迁移前插入健康守卫、只读 `getFsRootMod()` |
| 迁移 | `src/utils/unifiedTreeMigration.ts` | 导出共享 helper（`mergeByPath`/`buildIndexRecord`/`collectBlobRefs`/`buildFsRoot` 已导出）；写前终态断言；不改早退语义 |
| 导入 | `src/services/zipService.ts`、`src/hooks/useAppState.tsx` | 不变量断言、DB 现读 FsRoot、fire-and-forget 写失败不产生孤儿索引、消费健康报告显示横幅 |
| 展示 | `src/utils/virtualFS.ts`、`src/components/workspace/FileManagerPage.tsx` | 空树有数据时的挂载点兜底；健康横幅；坏态禁用编辑/移动/打包/重命名 |
| 测试 | `tests/unifiedTreeSelfHeal.test.ts`（新）、`tests/qa-yan-v67-empty-fsroot-e2e.test.tsx`（新） | 覆盖形态 A/B/D/F、快照 P1/P2/P4、守恒、幂等、回退 |
| 回归 | `tests/unifiedTreeMigration.test.ts`、`tests/qa-yan-v64-final-probe.test.ts`、`tests/v64-fsroot-fm.test.ts`、`tests/qa-yan-v64-pack-probe.test.tsx`、`tests/qa-yan-v66-rename-e2e.test.tsx`、`tests/qa-v62-import-probe.test.ts`、`tests/v57-import-e2e.test.tsx` | 断言零回归；**现有断言不改语义，只新增坏库场景** |
| 文档 | `docs/system_design.md`、`docs/class-diagram.mermaid`、`docs/sequence-diagram.mermaid` | 本设计 |

**明确不改**：搜索仅名字匹配（`findDeepNodeHits`）、勾选语义与可见层作用域、两个 Tab、过滤集合（`__MACOSX`/`._*` 过滤、`.DS_Store` 过滤、`Thumbs.db` 保留）、移动/删除/打包 wysiwyg、v66 重命名、`isRealMod` 排除 fs-root。

---

## 3. Data Structures and Interfaces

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
        +"fs-root|mod" role
        +FSTreeNode[] fileTree
        +string treeRootId
        +string manifestNodeId
        +string sourcePath
        +number fileCount
        +number totalSize
        +Manifest manifest
    }
    class FsRootRecord {
        <<LocalMod role=fs-root>>
        +固定 id = FS_ROOT_ID
        +fileTree = 唯一真实树
    }
    class ModIndexRecord {
        <<LocalMod role=mod>>
        +fileTree 恒为空
        +treeRootId 指向真实节点
    }
    class UnifiedTreeMeta {
        +number schemaVersion
        +"done|failed" status
        +string[] failedIds
    }
    class UnifiedTreeSnapshot {
        +number schemaVersion
        +LocalMod[] mods
    }
    class UnifiedTreeHealMeta {
        +number schemaVersion
        +"done|failed" status
        +TreeSourceKind source
        +number mergedFiles
        +number relinked
        +string[] unresolvedIds
        +string finishedAt
    }
    class TreeSourceKind {
        <<enumeration>>
        UNIFIED_SNAPSHOT
        CONVERGENCE_SNAPSHOT
        CURRENT_RECORDS
        METADATA_ONLY
    }
    class LibraryHealthReport {
        +boolean needsHeal
        +boolean needsRelink
        +TreeSourceKind[] availableSources
        +number dataRecordCount
        +boolean fsRootExists
        +number fsRootTreeSize
    }
    class UnifiedTreeSelfHeal {
        +inspectLibrary(db) Promise~LibraryHealthReport~
        +runUnifiedTreeSelfHeal(db, report) Promise~UnifiedTreeHealMeta~
        +rollbackUnifiedTreeHeal(db) Promise~number~
        -takeSafetySnapshot(db, mods) Promise~void~
        -collectSeeds(db, sources) FSTreeNode[][]
        -relinkIndexes(tree, records) LocalMod[]
        -assertConservation(inputs, output) void
    }
    class UnifiedTreeMigration {
        +runUnifiedTreeMigration(db) Promise~UnifiedTreeMeta~
        +buildFsRoot(tree, key, base) LocalMod
        +mergeByPath(root, trees) MergeReport
        +buildIndexRecord(raw, tree, key) LocalMod
        +collectBlobRefs(trees) Set~object~
    }
    class dbService {
        +loadAllMods(options) Promise~LocalMod[]~
        +rawGetAllMods() Promise~LocalMod[]~
        +getFsRootMod() Promise~LocalMod~
        +saveMods(mods) Promise~void~
        +loadMeta(key) Promise~T~
        +saveMeta(key, value) Promise~void~
    }
    class virtualFS {
        +getFsRoot(mods) LocalMod
        +listVirtualChildren(path, mods) VirtualNode[]
        +fallbackMountsWhenTreeEmpty(mods) VirtualNode[]
        +pathDisplayNames(path, mods) string[]
    }
    class zipService {
        +parseModsZip(file, mode) ModParseOutcome
    }
    class FileManagerPage {
        +children VirtualNode[]
        +healthBanner LibraryHealthReport
    }

    LocalMod <|-- FsRootRecord
    LocalMod <|-- ModIndexRecord
    FsRootRecord "1" *-- "0..*" FSTreeNode : fileTree
    ModIndexRecord "0..*" --> FsRootRecord : treeRootId / manifestNodeId
    UnifiedTreeSelfHeal --> LibraryHealthReport : 产出只读诊断
    UnifiedTreeSelfHeal --> UnifiedTreeHealMeta : 最后写状态
    UnifiedTreeSelfHeal --> UnifiedTreeSnapshot : 优先种子 P1
    UnifiedTreeSelfHeal --> dbService : 结构化克隆 / 单事务 put
    UnifiedTreeSelfHeal --> UnifiedTreeMigration : 复用归并/重链接/守恒
    UnifiedTreeMigration --> UnifiedTreeMeta : done 早退 + 终态断言
    dbService --> UnifiedTreeSelfHeal : 健康守卫先于 ensureUnifiedTree
    virtualFS --> FsRootRecord : 空树时改列挂载点兜底
    virtualFS --> ModIndexRecord : 只读占位视图
    FileManagerPage --> virtualFS : 列表与面包屑同源
    zipService --> FsRootRecord : 导入不变量
    TreeSourceKind <.. UnifiedTreeHealMeta
    TreeSourceKind <.. LibraryHealthReport
```

---

## 4. Program Call Flow

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant App as useAppState / hydrateLibrary
    participant DB as dbService.loadAllMods
    participant HG as unifiedTreeSelfHeal
    participant MIG as unifiedTreeMigration
    participant VF as virtualFS
    participant FM as FileManagerPage
    participant ZS as zipService

    rect rgb(235,245,255)
    Note over App,VF: 启动：健康守卫突破 meta done 幂等（本次坏库自动恢复）
    App->>DB: loadAllMods({unified:true})
    DB->>HG: inspectLibrary(db) 只读扫描 mods + 4 个 meta 键
    HG-->>DB: {needsHeal:true, needsRelink:false, sources:[UNIFIED_SNAPSHOT]}
    alt needsHeal = true（空 FsRoot + 空树索引）
        DB->>HG: runUnifiedTreeSelfHeal(db, report)
        HG->>DB: rawGetAllMods() → 写 unifiedTreeHealSnapshot（绝不覆盖）
        HG->>DB: 读 unifiedTreeSnapshot(P1) → treeConvergenceSnapshot(P2) → 当前残留(P3)
        HG->>HG: normalizeLegacyTree → mergeByPath 归并（nodeId/Blob 按引用）
        HG->>HG: 守恒校验（输入 Blob 并集 ⊆ 归并树）
        HG->>HG: buildFsRoot(mergedTree)；逐条重链 treeRootId/manifestNodeId
        HG->>DB: saveMods([FsRoot, ...relinked]) 单事务（零 delete / 零 clear）
        HG->>DB: 写 unifiedTreeHeal meta（最后一步；原 unifiedTree done 不动）
        DB->>HG: inspectLibrary 复检
        HG-->>DB: needsHeal:false
    else needsHeal = false
        DB->>MIG: ensureUnifiedTree()（健康库仍走 done 早退，零写入）
    end
    DB-->>App: LocalMod[]（1 FsRoot 有树 + N 索引）
    App->>FM: HYDRATE_LIBRARY 单次 dispatch
    end

    rect rgb(240,255,240)
    Note over U,ZS: 导入：不变量先守，DB 现读 FsRoot，杜绝孤儿索引与新空树
    U->>ZS: 上传 zip
    ZS->>ZS: fsTree 非空才产 fsRoot；indexMods 非空 ⇒ fsRoot 必非空
    ZS-->>App: ModParseOutcome
    App->>DB: getFsRootMod() 现读旧树（不依赖未水合的 stateRef）
    App->>App: mergeByPath(旧树, 新树) → 不变量断言
    App->>DB: saveMods([root, ...indexMods]) 单事务后 dispatch
    end

    rect rgb(255,250,235)
    Note over U,FM: 展示：空树但有真实记录时不撒谎
    U->>FM: 进入文件管理器根层
    FM->>VF: listVirtualChildren([], mods)
    VF->>VF: fsRoot 存在但 fileTree 为空 且 hasRealData
    VF-->>FM: dataRecords.map(toMountNode) 只读占位 + 恢复中横幅
    FM-->>U: 列表不再显示「本地模组库还是空的」
    end

    rect rgb(255,240,240)
    Note over App,DB: 失败/回退：原记录原样保留
    alt 守恒失败或事务失败
        HG->>DB: 写 heal meta failed，不动任何用户记录
        HG-->>App: needsHeal 仍 true → 横幅 + 重试/重传/回退入口
    else 用户请求回退
        App->>HG: rollbackUnifiedTreeHeal()
        HG->>DB: 仅把 healSnapshot 中的 id put 回，清 heal meta
    end
    end
```

---

## 5. Anything UNCLEAR / 风险与待确认

| # | 必须拍板的问题 | 推荐 | 不拍板的后果 |
|---|---|---|---|
| 1 | **P4 无任何含 Blob 快照时**：是否允许构造“元数据骨架树”（层级可见、文件为空、标注需重传）？ | 允许骨架 + 显式提示重传；绝不静默伪装成已恢复 | 工程师可能按“重建成功”处理，用户以为 359MB 还在，二次伤害 |
| 2 | 自愈未成功时，是否禁用 FM 编辑/移动/删除/打包/重命名？ | 禁用破坏性操作，仅保留重传与回退 | 在坏树上继续写入会污染快照，使后续恢复更困难 |
| 3 | 是否接受“不 bump schemaVersion、新增两个 meta 键”的修复形态？ | 接受（避免全库重写） | 若坚持 bump 到 8，所有健康库都会被重跑，脱离本次“数据零丢失”目标 |
| 4 | 恢复横幅与“重新上传原 zip”入口放在哪？ | FM 页顶部常驻，坏态时替代空态卡 | 位置未定会拖慢实现；按推荐实现即可，不影响数据安全 |

**无需拍板**：分类树层级、搜索口径、勾选语义、两个 Tab、过滤集合、打包 wysiwyg、v66 重命名 —— 全部保持现状。

---

## 6. Required Packages（依赖）

无新增第三方依赖。复用现有：React + TypeScript + Vite + IndexedDB 原生 API + vitest（`package.json` 现有依赖）。

---

## 7. Task List（按依赖顺序，≤5 个任务）

### T01 基础设施：健康契约、只读诊断端口与启动接线
- **源文件**：`src/config/index.ts`、`src/types/workspace.ts`、`src/services/dbService.ts`、`src/hooks/useAppState.tsx`、`tests/unifiedTreeSelfHeal.test.ts`（新建夹具骨架）
- **依赖**：无　**优先级**：P0
- 新增两个 meta 键与 `UnifiedTreeHealMeta`/`LibraryHealthReport` 类型；实现 `inspectLibrary` 只读扫描与 `getFsRootMod()`；`loadAllMods({unified:true})` 在 `ensureUnifiedTree()` 前插入守卫接线（此任务只接通只读诊断，不改行为）；schemaVersion 保持 7。

### T02 自愈重建核心（含快照优先级与回退）
- **源文件**：`src/utils/unifiedTreeSelfHeal.ts`（新建）、`src/utils/unifiedTreeMigration.ts`（终态断言 + 共享 helper 复用）、`src/services/dbService.ts`（heal meta 读写）、`tests/unifiedTreeSelfHeal.test.ts`、`tests/qa-yan-v67-empty-fsroot-e2e.test.tsx`（新建）
- **依赖**：T01　**优先级**：P0
- 按 §1.2 实现 P1→P2→P3→P4 种子、守恒、重链接、单事务写、失败保留、写后复检与独立回退；覆盖形态 A/B/D 与快照缺失分支。

### T03 导入落库根治
- **源文件**：`src/services/zipService.ts`、`src/hooks/useAppState.tsx`（导入段）、`src/utils/unifiedTreeMigration.ts`（导出不变量 helper）、`tests/qa-v62-import-probe.test.ts`、`tests/v57-import-e2e.test.tsx`
- **依赖**：T01（可与 T02 并行）　**优先级**：P0
- `indexMods 非空 ⇒ FsRoot 非空` 断言；导入前 DB 现读 FsRoot 防固定 id 覆写；保存失败不产生孤儿索引；形态 F 回归断言。

### T04 展示兜底与坏态交互护栏
- **源文件**：`src/utils/virtualFS.ts`、`src/components/workspace/FileManagerPage.tsx`、`src/components/workspace/FMTaskBar.tsx`、`tests/v64-fsroot-fm.test.ts`、`tests/qa-yan-v66-rename-e2e.test.tsx`
- **依赖**：T01（最终验收依赖 T02）　**优先级**：P0
- 空树 + 真实记录时返回只读挂载点占位；`pathDisplayNames` 同源；横幅与破坏性操作禁用；搜索/勾选/重命名既有断言零回归。

### T05 回归收口与验收
- **源文件**：`docs/system_design.md`、`docs/class-diagram.mermaid`、`docs/sequence-diagram.mermaid`、`tests/unifiedTreeMigration.test.ts`、`tests/qa-yan-v64-final-probe.test.ts`、`tests/qa-yan-v64-pack-probe.test.tsx`
- **依赖**：T02、T03、T04　**优先级**：P0
- 全量回归：161 条坏库自愈后层级逐字正确、Blob 引用守恒、统计与列表一致；schema/meta 与使用说明落档。

---

## 8. Shared Knowledge（工程师必读）

- 真实树**只在 FsRoot**（`id===FS_ROOT_ID` 或 `role==='fs-root'`）；索引记录 `fileTree` 恒空，任何新增写入口都必须改 FsRoot 并同步索引统计。
- 标识与数据保持：`nodeId` 不随改名变化；`mergeByPath` 目录按名合并、同路径文件 `-2`；Blob 只按引用传递，禁止 `JSON.stringify`。
- 索引 records 全字段 spread 保留；只允许更新 `treeRootId`/`manifestNodeId`/`fileCount`/`totalSize`。
- 事务纪律：`saveMods` 单事务；绝不 `clear()`、绝不 `deleteMod(s)` 用户记录；快照只写一次不覆盖。
- meta 纪律：`schemaVersion` 保持 7；`unifiedTree` done 不动；新增 `unifiedTreeHeal*` 两键；状态永远最后写。
- 健康判定唯一来源为 `inspectLibrary()`；展示兜底与自愈判定共用同一 `hasRealData` 口径，禁止各自实现。
- 既有不回归清单：搜索仅 `node.name` 匹配；勾选只认当前可见层；两个 Tab；`__MACOSX`/`._*` 过滤、`.DS_Store` 过滤、`Thumbs.db` 保留；打包 wysiwyg；v66 重命名。

---

## 9. Task Dependency Graph

```mermaid
graph TD
    T01[T01 健康契约与只读诊断基础设施] --> T02[T02 自愈重建核心]
    T01 --> T03[T03 导入落库根治]
    T01 --> T04[T04 展示兜底与护栏]
    T02 --> T05[T05 回归收口与验收]
    T03 --> T05
    T04 --> T05
```
