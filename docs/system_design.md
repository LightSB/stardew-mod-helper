# 架构级整改：可行性评估 + 大改设计 + 有序任务列表（v61 / 面向 commit 3fd50de v60）

> 架构师：高见远（Gao）　|　输入：用户逐字诉求 + 主理人探查线索　|　性质：**只评估与设计，不改任何代码**
> 结论一句话：**"把文件夹移动到归档目录后看不到"不是刷新/勾选 Bug，而是两套地址系统（虚拟归档路径 vs 真实节点）结构性错位；靠打补丁做不出 Filza 体验。推荐路线1 —— 废弃归档投影视图，全面回到真实树，并把 sourcePath 一次性实体化进 fileTree，让用户仍看得到"前置/功能/美化"父层。**

---

## 0. 先给主理人的四个诚实结论（结论先行）

1. **根因确认（比线索更精确）**：归档视图用 `archivePath`（由不可变 `sourcePath` + 当前 fileTree 相对路径推导）寻址，而所有写入用 `modId::nodeId`（真实节点）寻址。移动只改 fileTree、不改 sourcePath，因此"写入落点"与"视图里的目标目录"必然错位。v58/v59/v60 的三层补丁只是在错位之上贴创可贴。
2. **路线3（继续打补丁）做不出 Filza** —— 明确"做不了"，不硬设计。
3. **路线1 能 100% 做到"移动/删除任何文件夹和文件且移动后可见"**，且能通过"sourcePath 实体化"保住"前置/功能/美化"父层 —— 推荐。
4. **代价必须说清**：跨模组同名父目录不再合并成一个（Filza 本来也不合并）；老数据要一次性迁移；打包语义要重新对齐；133 个测试文件中归档视图相关断言要迁移。

---

## Part A · 可行性评估

### 1. 复核：数据模型与两套视图（读码证据）

#### 1.1 数据模型（`src/types/workspace.ts:98`）
- `LocalMod` 平级存于 `localMods[]`，**每模组一棵独立 `fileTree: FSTreeNode[]`**，`FSTreeNode` 有稳定 `nodeId`、`data?: Blob`；模组之间没有统一真实根树。
- `sourcePath?: string`（`:161`）是 zip 内 manifest 所在父路径的**纯字符串元数据**，由 `zipService.ts:284` 写入：`folderPath+'/'` 或 `'__root__/'`。它**不是树节点**。
- `groupPath`（`zipService.ts:281`）、`rootFolder`（末级目录名）都是元数据。
- `isPlainFolder`（`:156`）区分真实模组 / 普通文件夹 / 散文件桶；`isRealMod()` 守卫以此为准。

#### 1.2 两套视图（所有怪问题的结构性来源）

| 视图 | 开关 | 数据函数 | 父目录性质 | 寻址系统 |
|---|---|---|---|---|
| 归档视图（默认） | `nav.view==='archive'` 且库内任一 mod 有 `sourcePath`（`FileManagerPage.tsx:316-317`） | `buildArchiveIndex(mods)`（`archiveTree.ts:179`） | `isSynthetic=true` 合成节点，`ref={modId:'__archive__',nodeId:archivePath}` 哨兵；跨模组同段合并 | `archivePath`（虚拟） |
| 挂载点视图（v45 兼容） | 其余情况 | `listVirtualChildren(path,mods)`（`virtualFS.ts:114`）/ `buildFolderTree`（`folderTree.ts:102`，仅本地库页） | 全是真实 `FSTreeNode` | `modId::nodeId`（真实） |

- 归档路径唯一公式（`archiveTree.ts:4, 259-293`）：`完整路径 = normalize(sourcePath) + '/' + fileTree内相对路径`。`deriveSourcePath`（`:78`）对老记录用 `groupPath + rootFolder` 兜底。
- 归档树里，真实目录节点会覆盖合成段的哨兵 ref（`archiveTree.ts:277-283`），但没有真实节点对应的纯路径段永远是合成节点。

#### 1.3 移动/删除写入路径（`useAppState.tsx`）
- `fmMove`（`:1301-1410`）：归档目标先经 `resolveArchiveWriteTarget`（`archiveTree.ts:590`）解析为 `{真实 modId, 真实 nodeId, ensureDirs}`，再在真实 fileTree 上 `deleteNode`+`insertNode`，`commitFMMods` 单事务落库。**全程不改 sourcePath**（代码多处注释强调）。
- `fmMoveBatch`（`:1423-1652`）：同上，单工作副本 + 单事务。
- `fmPaste`（`:1655`）、`fmDeleteSelected`（`:1780`）、`fmCompress`（`:1853`）同样是真实节点操作；合成 ref 经 `resolveArchiveNodeRefs`（`archiveTree.ts:522`）展开为跨模组真实 ref。
- `archiveOpScope.ts`（v60）：`resolveArchiveOpRefs` / `describeArchiveOpScope` / `pruneStaleSelectionKeys` / `describeHiddenSelectionScope` —— 在投影视图上叠加的"操作范围守卫"。
- 视图层对应防护：`FileManagerPage.tsx` 的 `visibleOperationKeys`/`operationKeys`（`:364-382`）、换层勾选自愈 `useEffect`（`:393-406`）、`workspaceReducer.ts:473-508` 的 `SET_FM_NAV` 换层清勾选。

### 2. 根因：为什么"移动过去不显示"（证据链）

以归档视图中把节点移动到合成目录 `前置/` 为例：

1. 列表来自 `listArchiveChildren(buildArchiveIndex(mods), currentArchivePath)`（`FileManagerPage.tsx:347-354`）。
2. 目标 ref 是 `archiveRef('前置')`（合成，`__archive__` 哨兵）。
3. `resolveArchiveWriteTarget` 把它转成真实落点，三条分支：
   - **分支①**（`archiveTree.ts:609-615`）：子树内有真实目录 → 锚定其真实 ref。节点被插到该真实目录下 → 归档投影里它出现在**更深一层**（如 `前置/CP/config/节点`），用户回 `前置/` 看不到。
   - **分支②③**（`:617-651`）：纯合成空壳 → 选承载 mod，用 `full - sourcePath基准` 算 `ensureDirs`，在承载 mod 的 fileTree 上补建目录链。因目标路径往往比承载 mod 的 sourcePath 更短或不同源，节点投影到 `sourcePath/补建段/节点`，与所选目标 `前置/` **完全不同**。
4. 落库后 `mods` 变化 → `buildArchiveIndex` 用**未变的 sourcePath** 重新投影 → 节点出现在"旧 sourcePath + 新相对路径"，而非用户选择的目标归档目录。
5. **本质：地址系统不一致。** 视图用 `archivePath`（虚拟、由不可变元数据推导），写入用 `modId::nodeId`（真实）。二者不可能对齐 —— 这不是刷新时机问题，也不是勾选残留问题。反复出现的三个症状（移动后找不到 / 跨模组误卷入 / 勾选残留）是同一个根因的三种表现。

> 结论：**路线3 在数学上无法消除错位**，只能把错位藏得更深。v58→v59→v60 补丁越叠越厚（resolveArchiveWriteTarget → 层级选择器 → 操作范围守卫 → 换层清勾选 → 可见层白名单 → 失效勾选自愈）已印证。

### 3. 三条路线评估（诚实）

#### 路线1：废弃归档视图，全面回到真实树（挂载点视图）—— ✅ 推荐（完整版）
- **能否做到 Filza 体验**：能。移动/删除/新建/复制全部是真实 `FSTreeNode` 操作，终点 nodeId 就是视图里目标目录节点 id，**移动后必然在目标目录可见**（含整包 nodeId=null 分支、跨 mod 移动的接收树）。
- **"前置/功能/美化"父层能否保住**：能，通过**sourcePath 实体化**（见 §4.2）。归档投影路径 = `sourcePath + fileTree相对路径`；实体化只是把 sourcePath 段变成真实节点放到 fileTree 外层，**路径信息完全等价**，只是从"合并语义"变"并列语义"。
- **代价**：① 跨模组同名父目录不再合并（Filza 本就不合并）；② 一次性数据迁移；③ 打包语义要重新对齐；④ 归档相关测试断言迁移。

#### 路线2：保留两套视图，归档父目录全部实体化为真实节点 —— ⚠️ 半可行，不推荐
- 导入时把 sourcePath 段建成真实节点、取消合成节点/哨兵/投影索引。
- **致命矛盾**：跨模组同名父目录（两个 zip 都有 `Mods/美化/`）——
  - 合并成一个真实目录 → `FSTreeNode` 不含 modId，靠"在哪个 mod.fileTree 里"隐含归属；跨模组共享目录需要新建"共享容器"数据模型，删除/移动产生跨模组歧义，等于重构 LocalMod，工作量与风险极大。
  - 不合并 → 每个模组一棵树，回到路线1。
- 保留两套视图还让用户继续面对"我到底在哪个视图"，与"不懂合成目录、只要 Filza"直接冲突。
- **结论**：要么退化成路线1，要么引入共享树模型（不建议）。不推荐。

#### 路线3：维持投影视图继续打补丁 —— ❌ 做不了
- 合成目录永远是"路径段投影"，没有真实承载实体；"移动后落在所选目录"在没有共享真实目录的前提下无解（§2 已证）。
- 可以继续减轻症状（更强的确认框、更准的路径回退），但**永远做不出 Filza 体验**。按用户"做不了就直说"的要求，明确写"做不了"，不设计。

### 4. 推荐方案（路线1 完整版：单真实树 + sourcePath 实体化）

#### 4.1 用户将看到什么
- 进入文件管理器只有一个视图：一棵真实文件树。根为"全部文件"，其下是各模组的真实内容。
- 打开某个模组，看到它 zip 内的**完整原始层级**：`Mods →（前置 / 功能 / 美化 / NPC相关）→ 模组文件夹 → …`，这些父目录**都是可点、可移动、可删除、可新建的真实文件夹**。
- 若两个 zip 都带"美化"，会看到两个并列的"美化"目录（各自独立真实节点）——与 Filza 一致（Filza 也不会把两个来源的同名目录合并）。
- 没有 `__archive__`、"归档根（合并视图）"、二次确认"聚合了 N 个模组"等虚拟概念。

#### 4.2 移动/删除真实语义（为什么移动后一定可见）
- 移动 = 从源 `LocalMod.fileTree` 中 `deleteNode`，`insertNode` 到目标真实目录（跨 mod 则写入目标 mod 的 fileTree），单事务落库。
- 视图直接遍历真实 fileTree 渲染；插入的终点 nodeId 就是目标目录节点 id，因此**重新渲染后节点必在目标目录**。
- 删除 = `deleteNode`，视图重算后节点消失。整包移动/删除走既有两阶段提交。
- 不再需要 `resolveArchiveWriteTarget` / `resolveArchiveNodeRefs` / `archiveOpScope` / 可见层白名单 / 换层清勾选（随归档视图一起下线）。

#### 4.3 sourcePath 实体化（迁移）设计
- 新增纯函数 `materializeSourcePath(mod): LocalMod`：取 `deriveSourcePath(mod)` 拆段，从内向外包成真实 `FSTreeNode` 链（每层新 `nodeId`、稳定），最内层 `children = 原 fileTree`；**原节点 nodeId 与 data 引用原样保留**；写标记 `sourcePathMaterialized=true` 保证幂等。
- 触发时机：`hydrateLibrary()` 读取后、`HYDRATE_LIBRARY` dispatch 前一次性迁移（与 v59 游标化加载合流）；新导入在 `buildLocalMod` 阶段同步实体化。
- 失败回退：单 mod 迁移异常则保留原 mod 不迁移（老视图兜底字段仍在），记录日志、不阻断整库；下次启动重试。
- 幂等：`sourcePathMaterialized` 为真或 fileTree 顶层已等于 sourcePath 首段时跳过。
- `sourcePath` 字段**保留不删**（供搜索兼容、去重、老代码兜底），但不再是视图地址来源。

#### 4.4 对多关键词搜索的影响与保障（硬约束）
- **四个函数代码零改动**：`matchesLibraryMod`、`findDeepNodeHits`、`parseIdListQuery`、`searchLibraryByIds`（`librarySearch.ts`）——口径零回归。
- 实体化只改变输入数据（fileTree 多父链节点）：`collectFileTreeStrings`/`findDeepNodeHits` 会**新增**对父链段（如 `前置`、`Mods/美化`）的命中，属正向增强；**原有命中一条不丢**（子串匹配，字段仍在）。
- 若主理人要求"命中数完全一致"，唯一做法是给父链节点加搜索豁免标记（不推荐，破坏一致性）；本方案按"口径零回归 + 命中只增不减"承诺。
- 保障：新增搜索零回归测试（见 §8）。

#### 4.5 对既有能力的影响
| 能力 | 影响 | 处理 |
|---|---|---|
| 打包（所见即所得） | 实体化后若仍叠加 `pathResolver`（`resolvePackRelativePath` 用 sourcePath）会双重路径 | packSelected 取消 pathResolver，改以真实树顶层为 zip 顶层（`wrapRootFolder=false` + `topOverride`）；`fmCompress` 归档分支删除，子目录压缩以节点自身为根（既有逻辑保留） |
| 解压/导入 | 新导入需实体化 | `buildLocalMod` 统一走实体化；导入分级/分组/去重报告口径不变（groupPath/rootFolder/sourcePath 仍写入） |
| 更新检测 | 无依赖（`updateService` 不读 sourcePath） | 不动 |
| 重复报告 | 用 uniqueId/name（`modDedupe` 不读 sourcePath） | 不动 |
| 过滤规则 | 只过滤 `__MACOSX`/`._*`/`.DS_Store`，保留 `Thumbs.db` | 迁移只动树结构，不碰过滤；`systemEntry.ts` 不动 |
| 五套勾选 | 第五套勾选 key 语义从 archivePath 变真实 nodeId（更稳） | 其余四套零改动；`refToKey`/`parseRefKey` 保留兼容 |
| toast 文案 / z-index / 两个 Tab / 无设置页 | 全部保留 | 不动 |

#### 4.6 工作量分级
- **P0（必做，一次到位）**：数据模型去哨兵 + 单真实树视图 + 移动/删除真实可见 + 实体化迁移 + 打包对齐 + 搜索口径锁定 + 核心回归测试。
- **P1（可随版本迭代）**：全局单根导航体验优化（面包屑/搜索跳转适配）、性能（大库实体化的启动削峰）、归档旧数据清理工具。

### 5. "做不了 / 有代价"的诚实清单
1. **做不了**：让多个来源的同名父目录合并成"一个真实共享目录"且删除/移动无跨模组歧义 —— 除非把 LocalMod 重构成共享树模型，代价与风险过大，不建议。用户将看到并列同名目录。
2. **做不了**：让老数据 100% 还原成"跨模组合并视图" —— sourcePath 是单字符串，只能按 `/` 拆段实体化（重复段可保留），"合并"这一视图语义必然丢失。
3. **有代价**：老 zip 原始层级能按路径段还原，但若原 zip 含特殊字符/大小写混用，实体化节点名沿用 `splitSegments` 原样保留，可能与 `sanitizeFileName` 打包后的名字略有差异（不影响可读性）。
4. **有代价**：历史数据里用户已移动过节点（fileTree 变了但 sourcePath 未变），实体化会把"旧 sourcePath 父链"包在"已变动的 fileTree"外 —— 展示与当前归档投影结构一致，不会"更错"，但用户需理解父链来自导入时的原始路径。
5. **有代价**：133 个测试文件中归档视图相关断言需迁移；这是本改动的**主要工作量**，不是代码本身。
6. **有代价**：SCHEMA_VERSION 建议从 4 升到 5（新增 `sourcePathMaterialized` 标记）；迁移在读取层完成，IDB 物理格式不变，回退只需清标记并可重建（数据无损）。

---

## Part B · 全面问题清单 / 优化清单 / 测试策略

### 6. 全面问题清单（用户需求7，按严重度）

| # | 严重度 | 问题 | 位置 | 本轮处理 |
|---|---|---|---|---|
| P-01 | **严重（根因）** | 归档视图 archivePath 与写入 nodeId 地址系统错位 → 移动后不显示 | `archiveTree.ts:179,590`; `useAppState.tsx:1301` | ✅ 本轮根治（路线1） |
| P-02 | 严重 | 合成目录删除/移动跨模组展开，静默卷入未勾选真实内容 | `archiveTree.ts:522`; `archiveOpScope.ts:116` | ✅ 随归档视图下线消除 |
| P-03 | 严重 | 整包 cut/移动到自身 mod 需两阶段提交，删源失败时目标已写、不可回滚 | `useAppState.tsx:1266,1412` | ⚠️ 保留并补测试；属既有取舍，本轮不改语义 |
| P-04 | 中 | 归档视图合成层不可新建/编辑（`canEditHere=false`），用户困惑 | `FileManagerPage.tsx:420-429` | ✅ 随合成概念下线 |
| P-05 | 中 | 归档视图下编辑/写入目标在合成层回退 `archiveRef`，易写错目录（v57 已在修） | `FileManagerPage.tsx:425-428` | ✅ 下线 |
| P-06 | 中 | 多视图切换导致面包屑/勾选/导航 ref 错位，补丁堆积（v57/v60 多次修） | `FileManagerPage.tsx:324-343`; `workspaceReducer.ts:473` | ✅ 单视图后消失 |
| P-07 | 中 | `fmMoveBatch` 混合整包源 + 节点源时，整包源 mod 随后 deleteMod，源树重复插入风险已靠 `wholeModIds` 守卫，边界复杂 | `useAppState.tsx:1471-1526` | ⚠️ 补测试，保留 |
| P-08 | 低 | `parseRefKey` 对 `__archive__::@root` 特例（v58 问题11）在路线1后成为死逻辑 | `virtualFS.ts:45-50` | ✅ 清理 |
| P-09 | 低 | `normalizeLocalMod` 对 sourcePath 无结构校验，脏字符串可能产生怪异归档段 | `normalizeLocalMod.ts:177-179` | ⚠️ 补防御性校验（P1） |
| P-10 | 低 | 归档索引每次 mods 变化重建（useMemo 依赖 mods），大库有成本 | `FileManagerPage.tsx:318-321` | ✅ 下线后消除 |
| P-11 | 低 | `fmCompress` 归档分支构造伪 mod（`__archive__:top`）逻辑与单真实树不一致 | `useAppState.tsx:1883-1922` | ✅ 下线 |

### 7. 优化清单（用户需求8，按收益/风险排序）

| # | 收益 | 风险 | 优化点 | 文件与做法 |
|---|---|---|---|---|
| O-01 | 高 | 低 | 单一真实树，删除归档索引重建与全部补丁层 | 下线 `archiveTree` 投影/合成逻辑、`archiveOpScope.ts`、`moveTargetTree` 归档分支；减少每次渲染 `buildArchiveIndex` |
| O-02 | 高 | 低 | 移动/删除/复制语义统一为真实节点操作，取消二次确认弹窗 | `useAppState.tsx` 删 `resolveArchiveWriteTarget`/ensureDirs 分支（保留 `ensureTargetDirs` 供普通新建） |
| O-03 | 中 | 低 | 实体化迁移与 v59 游标化加载合流，避免二次全库遍历 | `dbService.loadAllMods` + `hydrateLibrary` 内逐条 `materializeSourcePath`，一次 dispatch |
| O-04 | 中 | 中 | 全局单根导航：面包屑/深度命中跳转改为真实路径 | `FileManagerPage.tsx` 的 `archiveHitToPath` 改为真实 nodeId 路径；`FMNavBar`/`Breadcrumb` 适配 |
| O-05 | 低 | 低 | 搜索深度命中随实体化增强（父链可搜、可跳转） | 不改 `librarySearch.ts`，仅导航适配 |
| O-06 | 低 | 低 | 清理死代码：`__archive__` 哨兵、`@root` 特例、归档根二次确认文案 | `virtualFS.ts`, `moveTargetTree.ts`, `FileManagerPage.tsx` |

### 8. 测试策略（用户需求9：测试好再发布）

#### 8.1 测试分层
1. **迁移测试**（纯函数）：`materializeSourcePath` 幂等性、老记录 sourcePath 缺失兜底、重复段保留、Blob 引用不变、nodeId 稳定、失败回退。
2. **真实树移动/删除可见性测试**（核心）：构造 mods，调用 `fmMove`/`fmMoveBatch` 后，用新视图函数（遍历真实 fileTree）断言"目标目录下可见 / 源目录消失"，覆盖同 mod / 跨 mod / 整包 / 文件 / 合成层已取消。
3. **搜索零回归测试**：对同一批 mods（实体化前 vs 后）断言 `matchesLibraryMod` 命中集合、`findDeepNodeHits` 原命中不丢、`parseIdListQuery`/`searchLibraryByIds` 结果一致；多关键词组合与 ID 列表用例覆盖。
4. **打包语义测试**：实体化后 packSelected / fmCompress 产出的 zip 内路径 = 用户所见树路径，无双重前缀；老数据迁移后打包一致。
5. **历史数据兼容测试**：`normalizeLocalMod` 对 v44 前无 sourcePath 记录、普通文件夹、散文件桶、脏数据的处理；老测试夹具零回归。
6. **UI 集成测试**：单视图导航、面包屑、勾选（第五套）、移动选择器、删除确认、两个 Tab 不变、无设置页、toast 文案不变。

#### 8.2 关键用例清单
- TC1 归档根/合成目录下把文件夹移到另一真实目录 → 立即在目标目录可见。
- TC2 跨 mod 移动文件 → 目标 mod 可见、源 mod 消失、Blob 字节不变。
- TC3 重命名/删除后再移动 → ref 不失效、无"所选项目已失效"。
- TC4 整包移动到另一 mod → 以真实目录包裹可见，源 mod 删除。
- TC5 移动自身子树 → 被 SELF_SUBTREE 拒绝（真实路径判定，无存档歧义）。
- TC6 老记录（无 sourcePath）迁移后父链兜底正确、搜索命中不丢。
- TC7 多关键词 "前置 美化 2400" 命中集合与迁移前一致（只增不减）。
- TC8 ID 列表搜索与 `Thumbs.db` 保留、系统垃圾过滤口径不变。
- TC9 packSelected 产物路径 = 所见树（无 `sourcePath` 双重前缀）。
- TC10 iOS 15.4 兼容：无 `<dialog>`/Popover/`:has()`；z-index 不变。

---

## Part C · 文件清单与有序任务列表

### 9. 文件清单（相对 `src/`）

**新增**
- `src/utils/sourcePathMaterialize.ts`：实体化迁移纯函数（materializeSourcePath / 幂等判定 / 兜底）。

**修改**
- `src/types/workspace.ts`：新增 `sourcePathMaterialized?: boolean`；`VirtualNode`/`NodeRef` 去 `__archive__` 语义（保留字段兼容）。
- `src/utils/normalizeLocalMod.ts`：透传 `sourcePathMaterialized`，sourcePath 防御校验。
- `src/services/dbService.ts`：`SCHEMA_VERSION` 4→5；`loadAllMods` 内接入实体化（或由 hydrate 层接入）。
- `src/services/zipService.ts`：`buildLocalMod` 阶段实体化；`packTreeToZip` / `packSelected` 取消 pathResolver 双重前缀（以真实树为准）。
- `src/hooks/useAppState.tsx`：删归档目标解析与 `ensureDirs` 分支；FM 操作统一真实节点；`fmCompress` 删归档分支；hydrate 迁移接入。
- `src/utils/virtualFS.ts`：删 `isInSubtree` 合成分支、`@root` 特例；导航改真实路径。
- `src/components/workspace/FileManagerPage.tsx`：删归档视图分支、archiveIndex、可见层白名单/勾选自愈；单一真实树渲染；`archiveHitToPath` 改真实路径。
- `src/components/workspace/FMNavBar.tsx` / `Breadcrumb.tsx` / `FMNodeRow.tsx` / `MoveTargetTree.tsx`：去合成/归档文案与二次确认，适配真实树。
- `src/utils/moveTargetTree.ts`：删归档游标分支，仅保留挂载点/真实目录。
- `src/utils/librarySort.ts`：去合成节点排序装饰归档分支（保留真实节点排序）。

**删除 / 退役**
- `src/utils/archiveTree.ts`（若保留仅留 `deriveSourcePath` / `collectArchiveFiles` 供迁移与兼容，其余下线）
- `src/utils/archiveOpScope.ts`（随合成概念下线）

**测试（新增/修改）**
- 新增 `tests/v61-materialize.test.ts`、`tests/v61-filza-visibility.test.tsx`、`tests/v61-search-zero-regression.test.ts`、`tests/v61-pack-wysiwyg.test.ts`
- 修改 `tests/v51-archive-tree.test.ts`、`tests/v58-archive-mutation.test.ts`、`tests/v59-*.test.*`、`tests/v60-archive-op-scope.test.ts`（随归档下线迁移/退役）

### 10. 有序任务列表（依赖优先，≤5 任务，每任务≥3 文件）

#### T01 · 数据模型与迁移基础设施　【P0】【依赖：无】
- 源文件：`src/types/workspace.ts`、`src/utils/sourcePathMaterialize.ts`(新)、`src/utils/normalizeLocalMod.ts`、`src/services/dbService.ts`
- 交付：实体化纯函数 + 幂等标记 + SCHEMA_VERSION 5 + 读取层迁移接入；搜索四函数不动。

#### T02 · 导入与打包对齐　【P0】【依赖：T01】
- 源文件：`src/services/zipService.ts`、`src/utils/fsTree.ts`、`src/utils/librarySort.ts`
- 交付：新导入实体化；打包取消 sourcePath 双重前缀、以真实树所见即所得；过滤口径不变。

#### T03 · 操作层去哨兵　【P0】【依赖：T01】
- 源文件：`src/hooks/useAppState.tsx`、`src/utils/virtualFS.ts`、`src/utils/moveTargetTree.ts`、`src/utils/fmDeleteTargets.ts`(退役归档分支)
- 交付：FM 移动/删除/复制/压缩统一真实节点、移动后可见；归档目标解析与跨模组展开下线；`archiveOpScope.ts` 退役。

#### T04 · 视图层单一真实树　【P0】【依赖：T01, T03】
- 源文件：`src/components/workspace/FileManagerPage.tsx`、`FMNavBar.tsx`、`Breadcrumb.tsx`、`FMNodeRow.tsx`、`MoveTargetTree.tsx`
- 交付：单一真实树视图、面包屑/深度跳转改真实路径、去二次确认与合成文案、五套勾选兼容、两个 Tab/无设置页不变。

#### T05 · 测试与回归　【P0】【依赖：T01-T04】
- 源文件：`tests/v61-materialize.test.ts`、`tests/v61-filza-visibility.test.tsx`、`tests/v61-search-zero-regression.test.ts`、`tests/v61-pack-wysiwyg.test.ts` + 修改归档相关旧测试
- 交付：§8 全部用例通过；`npm run test` 全绿；`npm run build` 通过；发布前人工在 iOS 15.4 真机验证移动可见性。

### 11. 共享约定与硬约束（跨文件、不可破坏）
- 所有 FM 操作只接受真实 `NodeRef`（`modId::nodeId`）；`nodeId===null` 仅表示整包挂载点。
- `sourcePath` 保留为元数据但**不得**再作为任何视图/写入的地址来源。
- 实体化节点必须保留原子节点 `nodeId` 与 `data` Blob 引用；迁移只动结构、不碰字节。
- 搜索四函数代码零改动；口径零回归、命中只增不减。
- 过滤只排 `__MACOSX`/`._*`/`.DS_Store`，保留 `Thumbs.db`。
- 五套勾选隔离不变；toast 文案、检测范围、z-index、两个 Tab、无设置页全部不动。
- iOS 15.4 禁用 `<dialog>`/Popover/`:has()`；零新增运行时依赖；数据完整性优先（事务失败零 dispatch）。
- SCHEMA_VERSION 5，迁移在读取层、物理格式不变、可回退。

### 12. 待明确事项（需主理人拍板）
1. **确认接受"跨模组同名父目录不再合并"**（用户说不懂合成目录只要 Filza → 据此推断可接受；若用户其实依赖"前置/"聚合视图，需重新权衡）。
2. **确认搜索"命中只增不减"可接受**（父链节点会新增命中；若要求绝对数量一致需加豁免标记，不推荐）。
3. **确认打包语义改为"所见即所得"**（取消 sourcePath 前缀叠加）符合用户"与正常文件管理器一样"的预期。
4. **确认 SCHEMA_VERSION 升 5**（读取层迁移）可接受。
5. **真机回归范围**：是否需在 iOS 15.4 真机验证移动可见性后再发布（建议必测）。

---

## 附：类图与时序图
见 `docs/class-diagram.mermaid` 与 `docs/sequence-diagram.mermaid`（本次整改后的目标模型）。
