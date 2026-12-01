# 星露谷模组管理 PWA — 原始文件树浏览 / 垃圾过滤 / 所见即所得压缩 · 增量系统设计（v51）

> 架构师：高见远（Gao） · 基线：v50 工作树（98 测试文件 / **1019 项全绿**，已本地复跑确认） · 纯前端 PWA / iOS 15.4+ Safari·WKWebView / IndexedDB
> 性质：**虚拟视图层新增 + 导入判定共享化 + 压缩分支增量**；零新增依赖，不改 `SCHEMA_VERSION`（=4），不改磁盘持久化格式。
> 产物：`docs/system_design-v51.md`（本文）、`docs/class-diagram-v51.mermaid`、`docs/sequence-diagram-v51.mermaid`。**只设计，不写业务代码、不提交 git。**
> 红线：旧功能 / 文案 / `aria-label` / `data-testid` 除本文明确列出的最小适配外逐字保留；1019 项测试须全绿；严禁改断言掩盖真实回归。

---

## 0. 需求逐条复核（先复核起点，再定口径）

| # | 用户诉求（拆解） | 代码复核结论 | 本轮动作 |
|---|---|---|---|
| 1 | 完整真实文件树：zip 里什么层级就显示什么层级 | 属实：`virtualFS.listVirtualChildren([], mods)` 只返回 `safeMods.map(toMountNode)`，**每个 LocalMod 一个挂载点**；`splitTreeByManifests` 对条目 `slice(prefix.length)` 剥掉了 `Mods/`、`CP/` 等上层前缀（`zipService.ts:207-211`）。根层是"模组列表"不是"原始文件夹树"。 | 新增**归档原始树视图**（默认），从 `sourcePath` + `fileTree` 无损还原层级；不碰导入拆解 |
| 2 | 只去 macOS 垃圾、其他全保留 | `isSystemEntry()` 已覆盖 `__MACOSX`/`.DS_Store`/`Thumbs.db`/`._*`；逐环节审计见 §1.2，**当前过滤一致、无遗漏**。但 `Thumbs.db` 不是 macOS 垃圾。 | 判定下沉为共享 util；`Thumbs.db` **移出**过滤集合（严守"其他全保留"），列为待明确 Q2 |
| 3 | 压缩所见即所得：选哪文件夹压哪文件夹整棵 | 真实子目录已由 v45 `wrapRootFolder=false` 实现（`Docs/a.txt`）；但**合成父文件夹不存在可选实体**，且当前根层看不到原始层级。 | 真实节点压缩分支逐字不动；新增**合成目录归档打包**分支；`packTreeToZip` 签名/默认值零改 |
| 4 | **（补充）「前置」多层嵌套**：模组文件夹在 zip 里嵌在「前置」等父文件夹内部，压缩时也是这么压的 | 复核确认成立：`sourcePath` 写的是 `location.folderPath`（manifest 所在文件夹的**完整** zip 相对路径），不是末级 `rootFolder`；v50 挂载点只显示 `rootFolder`（末段）才造成"平铺"观感。专项复核见 §1.1.1。 | 归档视图逐层还原 `前置 → SomeMod → 子目录 → 文件`；压缩顶层=所选目录、`前置/SomeMod/...` 内部层级原样；**无需改结论框架** |

---

## Part A · 系统设计

### 1. 实现方案与选型

#### 1.1 关键决策 1：导入数据模型 vs 虚拟视图层 —— **推荐路线 C（无损归档视图聚合）**

**先给出核心事实**：`LocalMod.fileTree` 虽被 strip 掉 manifest 前缀，但 `LocalMod.sourcePath` **完整保留了该前缀**（`Mods/Alpha/`、`Mods/Plain/`、`__root__/`）。对任一 zip：

```
每个文件在 zip 内的原始路径 = normalize(sourcePath) + '/' + （该文件在 fileTree 中相对模组根的路径）
```

`splitTreeByManifests` 的 slice 与 `collectOrphanEntries` 的归桶，恰好把整包条目做了**互斥且完备的分区**（claimed 集合 + orphans 桶），因此 `sourcePath + fileTree` 是原始路径集合的**无损分解**。路线 B 担心的"跨 mod 重建复杂、可能仍非真正的文件树"，在本数据模型下可用纯函数精确还原，无需重解 manifest、无需猜测层级。

| 维度 | 路线 A：改导入（整包/顶层文件夹建 LocalMod） | 路线 B：仅按 `groupPath` 粗聚合 | **路线 C：无损归档视图（推荐）** |
|---|---|---|---|
| 用户看到的就是 zip 原始层级 | ✅ | ⚠️（`groupPath` 只是父文件夹，桶内 strip 仍丢层；`Pack/Plain/` 会被压成 `Pack/`） | ✅（`sourcePath + fileTree` 逐文件精确还原） |
| 只去垃圾、其他全保留 | ✅ | ✅ | ✅ |
| 数据迁移 / 磁盘格式 | ❌ 需要迁移，动摇 1019 项夹具 | ✅ 零 | ✅ 零 |
| 测试风险 | 极高（v34/v44/v16/v18/v40/v3/v5/v6/parser 等导入断言全变） | 低 | **低（导入层零改动）** |
| 检测 / 去重 / manifest 编辑 / ID 勾选 | ❌ 需重构（一个 LocalMod 多 manifest 要聚合 modId/uniqueId/版本） | ✅ 不变 | ✅ 不变 |
| 复制 / 移动 / 编辑 | 天然单 mod | ⚠️ 跨 mod 语义需重定义 | 真实节点沿用旧语义；**合成目录只读**（视图，非实体） |
| 压缩所见即所得 | 天然 | ⚠️ 需重定义包裹语义 | 真实节点沿用 v45；合成目录新增归档打包分支 |
| 结论 | 不采纳（收益可由 C 达成，代价不可接受） | 不采纳（不满足第一验收目标） | **采纳** |

**路线 C 的诚实边界**：合成父文件夹（如 `Mods/`、`Pack/`）是**派生视图**，不提供改名 / 删除 / 移动（它们是 `sourcePath` 的投影，不是独立实体）；为满足用户三点诉求并保全红线，这是必要且合理的功能边界。若后续产品要求"合成文件夹也可改名并回写所有子模组"，属于新的数据模型需求，应另立版本。

**实现形态**：新增纯函数模块 `src/utils/archiveTree.ts`，产出 `ArchiveNode` 树；`FileManagerPage` 在归档视图下用它计算 `children` / 面包屑 / 导航 ref；`virtualFS.ts` **零改动**，旧挂载点视图以兼容模式保留（测试夹具无 `view` 字段时自动走旧视图，保证 1019 项零改动全绿；真实初始状态为归档视图）。

#### 1.1.1 专项复核：「前置」多层嵌套场景（用户补充需求）

> 结论先行：**路线 C 对"前置（父）→ 模组文件夹 → 子文件夹 → 文件"100% 覆盖**，导入层零改动即可满足；发现两处防御性边界，最小修正均落在新增的 `archiveTree.ts` 内，不触碰红线。

**A. `sourcePath` 是否含「前置」层 —— 含，且是完整 zip 相对路径**

| 代码事实 | 位置 | 取值（`前置/SomeMod/manifest.json`） |
|---|---|---|
| `folderSegments = segments.slice(0, -1)`；`folderPath = folderSegments.join('/')` | `zipService.ts:163-164` | `folderPath = '前置/SomeMod'`（**完整父链**） |
| `rootFolder = folderSegments[folderSegments.length - 1]` | `zipService.ts:165` | `rootFolder = 'SomeMod'`（**仅末段**，这是 v50 挂载点平铺观感的来源） |
| `sourcePath: location.folderPath.length > 0 ? \`${location.folderPath}/\` : '__root__/'` | `zipService.ts:289` | `sourcePath = '前置/SomeMod/'` ✅ **不是** `SomeMod/` |
| `groupPath: parentFolderPath(location.folderPath)` | `zipService.ts:286` | `groupPath = '前置'`（只到父一级，故路线 B 不够用） |
| slice 前缀 `prefix = location.folderPath + '/'` | `zipService.ts:195/418` | fileTree 内为 `manifest.json`、`content/a.txt`（剥离的是 `前置/SomeMod/`，**只剥这一层前缀**） |

**B. 还原公式逐文件验算**

| fileTree 相对路径 | 还原结果 | 与 zip 原始路径 |
|---|---|---|
| `manifest.json` | `前置/SomeMod` + `/` + `manifest.json` = `前置/SomeMod/manifest.json` | ✅ 逐字一致 |
| `content/a.txt` | `前置/SomeMod` + `/` + `content/a.txt` = `前置/SomeMod/content/a.txt` | ✅ 逐字一致 |
| 深层 `a/b/c.txt` | `前置/SomeMod/a/b/c.txt` | ✅ 任意深度一致 |

**C. 多层孤儿目录的 `rootOf()` 是否保留完整父链 —— 保留**

- `前置/readme.txt` → `dirs=['前置']` → `rootOf('前置')` 的 parent 为 `''` → 桶根 `前置`。
- `前置/子目录/x` → `dirs=['前置','前置/子目录']` → `rootOf('前置/子目录')` 的 parent `前置 ∈ dirSet` → 上溯为 `前置` → parent `''` → 桶根 `前置`。**两条进同一个 `前置` 桶**。
- `buildPlainFolderMod('前置', …)`（`zipEntryClassifier.ts:185-187,260`）：`prefix='前置/'`，落树相对路径为 `readme.txt`、`子目录/x`，`sourcePath='前置/'` → 归档还原得 `前置/readme.txt`、`前置/子目录/x`，**父链完整，没有被压成单层桶**。
- 这正是 §1.1 批评路线 B 的坑：路线 B 只看 `groupPath`（此处为 `''`）或末级 `rootFolder`（普通文件夹为 `前置`），无法保住桶内的 `子目录` 与模组层；**路线 C 靠 `sourcePath` 完整前缀规避了它**。

**D. 压缩是否保留完整嵌套 —— 保留**

`collectArchiveFiles(mods, ['前置'])` 遍历全部 LocalMod（含 manifest 模组 `前置/SomeMod/` 与普通文件夹 `前置/`），用严格前缀 `full === P || full.startsWith(P + '/')` 命中 `前置/SomeMod/manifest.json`、`前置/SomeMod/content/a.txt`、`前置/子目录/x`，顶层取 `basename('前置')='前置'`，写包路径分别为 `前置/SomeMod/…`、`前置/子目录/x`。**顶层=所选文件夹，内部多层原样** ✅。`sanitizeFileName` 只去 `<>:"/\|?*` 与控制符，**中文段名逐字保留**。

**E. 剥层陷阱核查**

- `APP_CONFIG.libraryGrouping.genericContainerSegments = ['Mods']`（`config/index.ts:50`），**不含「前置」**，也没有其他会被误剥的通用词。
- 归档视图**一律不调用** `stripGeneric:true`：Q1 已定 `archiveTree` 直接用 `sourcePath` 原样；老数据兜底用 `modPathSegments(mod, { stripGeneric:false })`（§1.5）。「前置」「Mods」均完整保留。

**F. 复核发现的两处防御性边界（均不推翻结论，最小修正落在新增模块）**

| # | 边界 | 影响 | 最小修正（守住红线） |
|---|---|---|---|
| G1 | 老记录（v44 前无 `sourcePath`）的兜底 `modPathSegments` 带**相邻同名段去重**（`format.ts:78-88` 的 overlap 消除）。若 zip 真有 `前置/前置/` 或 `Mods/Mods/`，会少一层。 | 仅影响旧数据兜底，**新导入路径不受影响** | `archiveTree.deriveSourcePath` 缺 `sourcePath` 时改用**原样拼接** `groupPath + '/' + rootFolder`（不去重），仅对 `groupPath` 调 `stripGeneric:false` 的段归一；`format.ts` 零改动 |
| G2 | 同时选中祖先与后代归档目录（如 `前置` + `前置/SomeMod`）会产生重叠写入，`buildTreeFromPaths` 同名 latter-wins。 | UI 同一视图只能选兄弟，实际难触发；仍需防 | `collectArchiveFiles` 入口做**前缀抑制**：paths 中若 P1 是 P2 的严格前缀则丢弃 P2，只保留最外层；纯函数内完成，导入层零改动 |

> 关于"多 manifest 嵌套归属"：已复核 `splitTreeByManifests` 的 `excludedFolders`（`zipService.ts:192-205`）会把严格更深 manifest 文件夹整棵从父模组剔除；`前置/SomeMod` 与 `前置/SomeMod/SubMod` 分别得到 `sourcePath='前置/SomeMod/'`、`'前置/SomeMod/SubMod/'`，归档树合并后仍是正确嵌套，**无归属错误**。

#### 1.2 关键决策 2：macOS 垃圾过滤清单与范围

**最终过滤集合（唯一来源：新增 `src/utils/systemEntry.ts` 的 `isSystemEntry`）**

| 段名 / 模式 | 是否过滤 | 理由 |
|---|---|---|
| `__MACOSX`（任意层级路径段，大小写原样） | ✅ 过滤 | macOS 解压元数据目录 |
| `._*`（AppleDouble，任意层级） | ✅ 过滤 | macOS 资源分支伴生文件 |
| `.DS_Store`（任意层级） | ✅ 过滤 | macOS 文件夹视图缓存 |
| `Thumbs.db` | ❌ **不过滤**（本轮从集合移除） | Windows 缩略图缓存，**非 macOS 垃圾**；用户明确"其他文件都保留显示"。见 Q2 |
| 其他任意文件 / 文件夹（含 `*.txt`、`docs/`、`Mods/`、隐藏文件如 `.gitignore`） | ❌ 不过滤 | "传什么显示什么" |

**逐环节一致性审计（复核结论：当前实现已一致生效，无遗漏；仅需抽取共享判定源防漂移）**

| 环节 | 调用点 | 现状 | 结论 |
|---|---|---|---|
| ① 中央目录枚举建 `entryByName` | `zipService.ts:333-337` | `isSystemEntry(path)` 已过滤 | ✅ 生效（下游 skeleton / 逐组解压 / 孤儿桶全部继承此过滤） |
| ② skeleton 构造 | `zipService.ts:346-350` | 来源已过滤 | ✅ 间接生效 |
| ③ `findAllManifestLocations` | `zipService.ts:155` | 显式过滤 | ✅ 生效（垃圾里藏 manifest 也不会被识别） |
| ④ `splitTreeByManifests` | `zipService.ts:196-211` | 输入 skeleton 已过滤 | ✅ 间接生效 |
| ⑤ 逐组解压 / `buildModFromLocation` | `zipService.ts:422-442` | items 来自 `entryByName` | ✅ 间接生效 |
| ⑥ 孤儿归桶 / `buildPlainFolderMod` | `zipService.ts:356/478`、`zipEntryClassifier.ts:100-144` | 输入已过滤 | ✅ 间接生效 |
| ⑦ `buildTreeFromEntries` | `zipService.ts:556-558` | 显式过滤 | ✅ 生效（保留，不动） |
| ⑧ `findManifestPath` | `zipService.ts:581/605` | 显式过滤 | ✅ 生效（保留，不动） |
| ⑨ `buildTreeFromPaths` | `fsTree.ts:144` | **故意不做业务过滤** | ⚠️ 保持不动：`v4-extra.test.ts:154-156` 锁定"fsTree 自身不过滤"；归档树构建时**再防御性调用一次共享判定** |

> 归档树构建兜底：`archiveTree.ts` 还原路径后，对每段调用 `isSystemEntry` 再过滤一次。这样即便未来新增导入路径忘了前置过滤，浏览层也不会出现垃圾；同时不影响 `fsTree` 的纯函数契约。

#### 1.3 关键决策 3：压缩语义改造

**统一口径**：`所见即所得 = 压缩包顶层就是被选中的那个文件夹，内部层级与屏幕所见逐层一致`。

| 选择对象 | 入口 / 产物 | 本轮改动 |
|---|---|---|
| 真实子目录 / 文件 | `fmCompress` → `packTreeToZip(pseudoMods, cb, hasMountPoint, wrapFlags)`，`wrapFlags=false` 以节点自身为根（`Docs/a.txt`） | **零改动**（v45 断言全绿） |
| 挂载点（Legacy 视图） | 以 `mountPointName` 包一层，与 `packSelected` 产物一致 | **零改动**（v45/v46/v50 断言全绿） |
| **合成归档目录**（如 `Mods/`、`Mods/Alpha`） | 新增分支：`archiveTree.collectArchiveFiles(mods, paths)` 收集 `{path: 顶层/相对层级, blob}` → `buildTreeFromPaths` 组伪树 → 复用 `packTreeToZip(pseudo, cb, false)` | **仅新增分支** |
| `PackPanel`「打包所选」 | `packSelected()` → `packTreeToZip(mods, cb)` 默认 `wrapRootFolder=true`，文件名 `Mods.zip`（`buildPackFileName()`） | **完全不动**（红线） |

- `wrapRootFolder` 默认值、`modWrapFlags` 语义与签名**均不改**；合成目录分支传入 `false` 只是既有参数的既有用法。
- 合成目录打包的"顶层"= 所选目录路径的**末段 basename**（`sanitizeFileName` 净化，空串回退 `Mods`）；多选同名顶层沿用 `-2` 去重（在 `collectArchiveFiles` 里预先规整，避免依赖 `packTreeToZip` 的首节点 override 语义）。
- 混合勾选（合成目录 + 真实节点 + 挂载点）仍是**单次 packTreeToZip / 单个 zip / 单次下载**，产物名口径与 v50 一致：单选取所选名，多选取当前目录名，兜底 `Mods.zip`。
- 空目录不产生 zip 条目（`computeStats`/`packTreeToZip` 既有行为），与 packSelected 一致。

#### 1.4 关键决策 4：既有功能保全

| 功能 | 保全机制 |
|---|---|
| 更新检测（nexusModIds / manifest） | LocalMod 完全不变；`updateService.checkOneUpdate` 只读 `manifest`/`nexusModIds`，归档视图不产生新 LocalMod |
| 去重（uniqueId / 名称） | `modDedupe.classifyDedupe` 输入仍是原 LocalMod 数组；归档树是运行时派生、不入库、不参与去重 |
| manifest 编辑 / 文本编辑 / 搜索 / 深度命中 | 节点 `ref` 仍是真实 `{modId, nodeId}`，`writeManifest`/`writeTextFile`/`findDeepNodeHits` 全部零改动；深度命中跳转适配为归档路径（仅导航，不改命中口径） |
| ID 自动勾选 / 四套勾选 | `selectedPackIds` / `selectedUpdateIds` / `folderTreeUi` / `librarySearch` 零改动；第五套勾选 key 仍为 `refToKey(ref)`（合成目录用 `__archive__::<path>`，不污染前四套） |
| 复制 / 剪切 / 移动 / 编辑 / 搜索 | 真实节点沿用 v45/v50 全部 action；合成目录在菜单里不提供这些条目（只保留「打开」「压缩」） |
| "一个 LocalMod 内含多个 manifest 如何聚合 modId" | **本路线不产生该情形**，问题不成立。若未来走路线 A：需在 `buildModFromLocation` 聚合 `updateKeys` 的并集到 `nexusModIds`、并以首个 manifest 为 `uniqueId` 代表，同时改造 `checkOneUpdate` 的多 ID 逐项检测——本轮明确不采纳 |

#### 1.5 关键决策 5：存量数据迁移

**策略：零迁移、零改库、兼容展示。**

- 不改 `SCHEMA_VERSION`、不改 `normalizeLocalMod` 的必填字段；`sourcePath`/`groupPath` 是 v44 既有可选字段，`normalizeLocalMod.ts:163-179` 已逐字透传。
- 老记录若缺 `sourcePath`（v44 之前），`archiveTree` 用兜底推导路径 —— **必须 `stripGeneric:false`**，否则用户诉求里的 `Mods/` 顶层会被 `APP_CONFIG.libraryGrouping.genericContainerSegments=['Mods']` 剥掉；「前置」不在该集合内，天然安全。推导出的路径同样无损纳入归档树。
- **（补充修正 G1）** 兜底函数 `deriveSourcePath` 在拼接 `groupPath + rootFolder` 时**不做相邻同名段去重**（`modPathSegments` 的 overlap 消除会误伤 `前置/前置/`、`Mods/Mods/` 这类真实层级）。归档视图以"逐字还原 zip"为最高优先，宁可保留重复段，也不能吞层。详见 §1.1.1-F。
- `FMNavState.view` 为**可选会话字段**，不进 localStorage / IndexedDB；`HYDRATE_LIBRARY` 重置为 `'archive'`。老用户升级后首次打开直接进入原始文件树，旧数据一条不丢、不会崩溃。
- 旧视图兼容：`view === 'mods'` 或字段缺失时走 v45 挂载点视图（测试夹具天然命中此分支）。

#### 1.6 组件结构图

```
FileManagerPage
 ├─ FMNavBar（面包屑：archivePathDisplayNames / pathDisplayNames 二选一）
 ├─ FMMoreMenu（v48 条目逐字不变；不新增菜单项）
 ├─ fm-body
 │   ├─ FMSearchBar ── LibrarySearch / deepHits（hitToPath 归档适配）
 │   ├─ Breadcrumb ── archive 段名 or 旧 ref 段名
 │   └─ ul.fm-node-list ── FMNodeRow×N（ref/navRef/source 注入）
 │        children = archiveView ? listArchiveChildren(index, segs)
 │                               : listVirtualChildren(path, mods)  ← 旧路径零改动
 ├─ FMNodeMenu（合成目录：onOpen/onCompress；真实节点：7 项逐字保留）
 ├─ 编辑/预览/移动选择器（真实节点专用，零改动）
 └─ FMTaskBar（fixed，7/8 格逐字不变；压缩回调按节点类型分流）
        │
        ▼ useAppState
   fmCompress(refs)
     ├─ ref.modId==='__archive__' → collectArchiveFiles → packTreeToZip(pseudo, cb, false)
     └─ 其他 → 既有 v45/v50 分支（零改动）

纯函数层（新增，零副作用）
 archiveTree.ts ── buildArchiveIndex / listArchiveChildren / archivePathDisplayNames
                  / collectArchiveFiles / archivePathOfNode / isArchiveRef
 systemEntry.ts ── isSystemEntry（移除 Thumbs.db，zipService 复用）
```

### 2. 文件列表（相对路径）

**新增**

| 路径 | 职责 |
|---|---|
| `src/utils/systemEntry.ts` | macOS 垃圾判定的唯一来源：`isSystemEntry(name)`（`__MACOSX`/`._*`/`.DS_Store`） |
| `src/utils/archiveTree.ts` | 归档树纯函数：索引构建 / 下钻 / 面包屑 / 路径收集 / 兜底路径推导 / 归档 ref 判定 |
| `tests/v51-archive-tree.test.ts` | 完整层级还原 / 垃圾过滤 / `__root__` 扁平化 / 同名目录合并 |
| `tests/v51-import-junk.test.ts` | 真实 zip → 归档树的垃圾过滤与"其他全保留"端到端 |
| `tests/v51-compress-wysiwyg.test.ts` | 合成目录 / 真实节点 / 混合勾选压缩产物；PackPanel 产物不变 |
| `tests/v51-fm-archive-ui.test.tsx` | 归档视图根层、逐级下钻、面包屑、合成目录菜单与压缩回调 |
| `tests/v51-legacy-compat.test.ts` | 旧数据无 `sourcePath` 兜底、`view` 缺失走兼容视图、HYDRATE 重置 |
| `docs/class-diagram-v51.mermaid` / `docs/sequence-diagram-v51.mermaid` | 设计图（本文配套） |

**修改**

| 路径 | 改动 | 红线 / 注意 |
|---|---|---|
| `src/types/workspace.ts` | `FMNavState.view?: 'archive' \| 'mods'`；`VirtualNode` 追加可选 `navRef?` / `isSynthetic?` / `archivePath?`；`NodeRef` 追加注释说明 `__archive__` 哨兵 | 所有新字段**可选**，旧字面量与测试夹具零改动 |
| `src/services/zipService.ts` | `SYSTEM_SEGMENTS` 移除 `Thumbs.db`；`isSystemEntry` 改为从 `systemEntry.ts` 再导出（或本地转调）；其余逐字不动 | `buildTreeFromEntries` / `findManifestPath` 的显式过滤保留；v34/v44 断言不动 |
| `src/hooks/workspaceReducer.ts` | `initialState.fmNav` 与 `HYDRATE_LIBRARY` 重置处补 `view:'archive'`；`SET_FM_NAV` 透传 `view` | 仅会话态；`fmClipboard` / `fmSelectedNodeKeys` 重置口径不变 |
| `src/hooks/useAppState.tsx` | `fmNavigate` 透传 `view`；`fmCompress` 增加 `__archive__` 引用分支并复用 `collectArchiveFiles` + `packTreeToZip`；`hitToPath` 相关导航由页面侧适配 | fmCopy/fmCut/fmPaste/fmMove/packSelected/其余 actions **零改动** |
| `src/components/workspace/FileManagerPage.tsx` | `children` / `crumbNames` / `handleOpen` 的目录导航 / `menuHandlersFor` 合成目录分支 / `handlePaste` 与添加入口的可用态 / 深度命中跳转适配 | 五套勾选、`⋯` 菜单条目、任务栏、`data-testid`、`aria-label` 逐字不动 |

**复用不改（红线）**：`utils/virtualFS.ts`、`utils/fsTree.ts`、`utils/folderTree.ts`、`utils/librarySearch.ts`（除新增归档 helper 外）、`utils/modDedupe.ts`、`utils/idSelect.ts`、`utils/selectionKeys.ts`、`hooks/workspaceReducer.ts` 除上述 `view` 三处、`hooks/useFMGesture.ts`、`hooks/useTextSearch.ts`、全部编辑器组件、`StatusBar`/`TabBar`/`App`、`services/*` 其余部分、`vite.config.ts`、`package.json`。

### 3. 数据结构与接口

完整类图见 `docs/class-diagram-v51.mermaid`，摘要：

```mermaid
classDiagram
  class LocalMod {
    +id: string
    +fileTree: FSTreeNode[]
    +sourcePath?: string
    +groupPath?: string
    +rootFolder: string
    +isPlainFolder?: boolean
  }
  class ArchiveIndex {
    +roots: ArchiveNode[]
    +byPath: Map~string, ArchiveNode~
    +filesByPrefix(path) FlatFileItem[]
  }
  class ArchiveNode {
    +name: string
    +archivePath: string
    +kind: "dir" | "file"
    +isSynthetic: boolean
    +ref: NodeRef
    +navRef: NodeRef
    +source?: FSTreeNode
    +size: number
  }
  class NodeRef {
    +modId: string
    +nodeId: string | null
    +note: "__archive__ 为合成目录哨兵"
  }
  class FMNavState {
    +path: FMPath
    +returnPath: FMPath | null
    +scrollY: number
    +view?: "archive" | "mods"
  }
  class SystemEntry {
    +isSystemEntry(name: string) boolean
  }
  class ArchiveTreeModule {
    +buildArchiveIndex(mods) ArchiveIndex
    +listArchiveChildren(index, segments) ArchiveNode[]
    +archivePathDisplayNames(segments, mods) string[]
    +collectArchiveFiles(mods, paths) FlatFileItem[]
    +archivePathOfNode(mod, nodeId) string | null
    +isArchiveRef(ref) boolean
  }
  class ZipService {
    +parseModsZip(file, mode, cb) ModParseOutcome
    +packTreeToZip(mods, cb, wrapRootFolder, modWrapFlags) Blob
    +isSystemEntry(name) boolean
  }
  class FileManagerPage {
    +archiveView: boolean
    +children: VirtualNode[]
    +renderNode(node) ReactElement
  }
  class useAppState {
    +fmNavigate(path) void
    +fmCompress(refs) Promise~void~
    +packSelected() Promise~void~
  }

  ArchiveTreeModule ..> ArchiveIndex : 构建
  ArchiveTreeModule ..> ArchiveNode : 产出
  ArchiveTreeModule ..> SystemEntry : 防御性过滤
  ArchiveTreeModule ..> LocalMod : 只读 sourcePath/fileTree
  ArchiveIndex *-- ArchiveNode
  ArchiveNode --> NodeRef : ref=真实目标 / navRef=归档段
  FMNavState --> NodeRef : FMPath = NodeRef[]
  ZipService ..> SystemEntry : 再导出/转调
  FileManagerPage --> ArchiveTreeModule : archiveView 时调用
  FileManagerPage --> useAppState : 零新增 action
  useAppState --> ArchiveTreeModule : fmCompress 归档分支
  useAppState --> ZipService : 复用既有 packTreeToZip
```

**关键签名（新增 / 变更）**

```ts
// 唯一新增哨兵：合成目录的 modId
const ARCHIVE_MOD_ID = '__archive__';

// 类型增量（全部可选，旧字面量零改动）
interface FMNavState { path: FMPath; returnPath: FMPath | null; scrollY: number; view?: 'archive' | 'mods'; }
interface VirtualNode { /* 既有字段 */ navRef?: NodeRef; isSynthetic?: boolean; archivePath?: string; }

// 归档树纯函数
interface ArchiveNode {
  name: string;                 // 当前层显示名（真实节点=node.name；合成目录=路径段）
  archivePath: string;          // 从归档根起完整路径，'/' 分隔
  kind: 'dir' | 'file';
  isSynthetic: boolean;         // true=sourcePath 投影出的父目录，无 FSTreeNode
  ref: NodeRef;                 // 勾选/编辑目标：真实节点={modId,nodeId}；合成目录={__archive__, archivePath}
  navRef: NodeRef;              // 下钻目标：恒为归档段 {__archive__, archivePath}
  source?: FSTreeNode;
  size: number;
  mime?: string;
}
function buildArchiveIndex(mods: LocalMod[]): ArchiveIndex;
function listArchiveChildren(index: ArchiveIndex, segments: string[]): ArchiveNode[];
function archivePathDisplayNames(segments: string[], mods: LocalMod[]): string[];
function collectArchiveFiles(mods: LocalMod[], archivePaths: string[]): FlatFileItem[]; // path 已含顶层+去重
function archivePathOfNode(mod: LocalMod, nodeId: string): string | null;
function isArchiveRef(ref: NodeRef | null | undefined): boolean;

// 共享判定
function isSystemEntry(name: string): boolean; // __MACOSX / ._* / .DS_Store（不含 Thumbs.db）
```

**状态字段表**

| 字段 | 位置 | 会话/持久 | 本轮改动 |
|---|---|---|---|
| `fmNav.view` | `WorkspaceState.fmNav` | **会话**，`enumerable:false` 语义随 fmNav | ✅ 新增可选字段；初始/HYDRATE = `'archive'`；不写磁盘 |
| `fmNav.path/returnPath` | 同上 | 会话 | ❌ 零改动；归档段用 `{modId:'__archive__', nodeId:'<path>'}` 复用既有编码 |
| `VirtualNode.navRef/isSynthetic/archivePath` | 渲染派生 | 会话 | ✅ 新增可选字段，不进 state |
| `fmSelectedNodeKeys` / `selectedPackIds` / `selectedUpdateIds` / `folderTreeUi` | `WorkspaceState` | 会话 | ❌ 零改动；合成目录 key = `__archive__::<path>`，仅第五套 |
| `fmClipboard` | `WorkspaceState` | 会话 | ❌ 零改动；合成目录不进剪贴板 |
| `LocalMod.sourcePath/groupPath/fileTree` | IndexedDB | 持久 | ❌ 零改动（只读消费） |
| `SCHEMA_VERSION` | `dbService.ts` | 持久 | ❌ 保持 4 |

### 4. 程序调用流程

**① 导入 → 归档树还原 → 逐级浏览（完整版见 `docs/sequence-diagram-v51.mermaid`）**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant Z as parseModsZip
  participant S as systemEntry
  participant A as archiveTree
  participant P as FileManagerPage
  participant V as virtualFS(旧视图)
  U->>Z: 上传 zip
  Z->>S: 中央目录逐条 isSystemEntry（__MACOSX/._*/.DS_Store）
  S-->>Z: 仅垃圾被丢弃，其余保留
  Z->>Z: manifest 分组 / 孤儿归桶（既有拆解不变）
  Z-->>U: LocalMod[]（sourcePath + 剥离后的 fileTree）
  U->>P: 进入文件管理器（view='archive', path=[]）
  P->>A: buildArchiveIndex(mods)
  A->>A: 每段 normalize(sourcePath) + fileTree 相对路径拼回原始路径
  A->>S: 防御性再过滤一次路径段
  A-->>P: roots（合成目录 Mods/ + __root__ 散文件直达根）
  P-->>U: 显示 zip 原始层级（父→子→子→文件）
  U->>P: 点击「Mods」→「Alpha」→「content」
  P->>A: listArchiveChildren(index, ['Mods','Alpha','content'])
  A-->>P: ArchiveNode[]（ref=真实节点，navRef=归档段）
  P->>P: fmNavigate([...path, node.navRef])，面包屑=archivePathDisplayNames
```

**② 合成目录压缩：所见即所得**

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant P as FileManagerPage
  participant H as useAppState.fmCompress
  participant A as archiveTree
  participant Z as packTreeToZip
  participant D as downloadBlobFile
  U->>P: 勾选合成目录「Mods」→ 点压缩
  P->>H: fmCompress([{modId:'__archive__',nodeId:'Mods'}])
  H->>A: collectArchiveFiles(mods, ['Mods'])
  A->>A: 遍历全部 mod：normalize(sourcePath) ∪ fileTree 相对路径
  A->>A: 取前缀 'Mods/' 下全部文件；顶层='Mods'，同名 -2 规整
  A-->>H: FlatFileItem[]（path='Mods/Alpha/manifest.json' …）
  H->>H: buildTreeFromPaths(items) → pseudoMod(rootFolder='Mods')
  H->>Z: packTreeToZip([pseudoMod], cb, false)
  Z-->>H: Blob（zip 内以 Mods/ 为顶，内部层级原样）
  H->>D: downloadBlobFile(blob, 'Mods.zip')
  Note over H: 真实节点 / 挂载点仍走 v45 旧分支，PackPanel 走 wrapRootFolder=true，全部零改动
```

**③ 存量数据兼容（无迁移）**

```mermaid
sequenceDiagram
  autonumber
  participant DB as IndexedDB
  participant N as normalizeLocalMod
  participant A as archiveTree
  participant R as workspaceReducer
  DB->>N: 旧记录（v44 前，无 sourcePath）
  N->>N: 必填字段兜底；可选字段逐字透传
  N-->>A: LocalMod（sourcePath 缺失）
  A->>A: modPathSegments(mod, {stripGeneric:false}) 兜底推导，保留 Mods 顶层
  A-->>A: 归档树仍完整，零崩溃零丢失
  R->>R: HYDRATE_LIBRARY → fmNav={path:[],returnPath:null,scrollY:0,view:'archive'}
  Note over R: SCHEMA_VERSION 保持 4；磁盘格式零变化
```

### 5. Anything UNCLEAR（待拍板，均给推荐默认值，工程师按推荐实现，不阻塞）

| # | 待明确 | 推荐默认值 | 影响 / 变更点 |
|---|---|---|---|
| Q1 | "传什么显示什么"是否包含 zip 顶层那层**单文件夹外壳**（很多 zip 包一层同名目录，如 `MyMod/manifest.json`） | **保留、不剥**：根层就显示 `MyMod/`，点进去再看到内部。这是"传什么显示什么"的字面要求；`/` 剥离只发生在**本地库文件夹树**（`folderTree.ts`，`stripGeneric:true`），归档视图**不用**该口径 | `archiveTree` 直接用 `sourcePath` 原样；不做任何"智能去重外壳" |
| Q2 | `Thumbs.db` 是否还过滤 | **不过滤**（非 macOS 垃圾）。过滤集合只剩 `__MACOSX`/`._*`/`.DS_Store` | `zipService.SYSTEM_SEGMENTS` 删一项；无测试依赖该行为（已 grep 全量确认） |
| Q3 | 合成父文件夹能否改名 / 删除 / 移动 | **只读**（仅「打开」「压缩」）。它是 `sourcePath` 的投影，不是独立实体；强行编辑需回写多个 LocalMod，属于新数据模型需求 | `menuHandlersFor` 对 `isSynthetic` 节点不提供 copy/cut/move/rename/delete；真实节点 7 项逐字不变 |
| Q4 | 大小写是否敏感（`__macosx` / `.ds_store`） | **保持大小写敏感**（与既有 `isSystemEntry` 一致），避免误伤用户正常命名 | 不改判定语义，守红线 |
| Q5 | 归档路径段是否要转义 `/` 防歧义 | 路径段直接用原始段名（/'/' 分隔），**不转义**；`nodeId` 仅作导航 key，不参与持久化 | 极端文件名含 `/` 在 zip 规范里即为分隔符，不构成歧义 |
| Q6 | 是否给普通用户暴露"归档视图 / 挂载点视图"切换 | **本轮不新增 UI 开关**；`view` 是内部会话字段，默认 `'archive'`，`'mods'` 仅作旧夹具 / 兼容回退 | 不动 v48 `⋯` 菜单 7 项 + 文件操作组，零测试风险 |

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@^18.3.1`、`vite@^5.4.10`、`vite-plugin-pwa@^0.20.5`、`tailwindcss@^3.4.14`、`vitest@^2.1.9`、`@zip.js/zip.js@~2.25.1`、`jszip@^3.10.1`（测试 oracle）。归档树、路径拼接、打包全部用现有纯函数与 `packTreeToZip`；不引入虚拟列表、路径库或 UI 组件库。

### 7. 任务列表（5 个，按依赖顺序）

**T01 · 基础设施与契约**（P0，依赖：无）
文件：`src/utils/systemEntry.ts`（新）、`src/types/workspace.ts`（`FMNavState.view` / `VirtualNode` 可选字段 / `__archive__` 注释）、`src/services/zipService.ts`（移除 `Thumbs.db`、`isSystemEntry` 转调共享 util）、`package.json`（核对零新增，不改）
验收：`npm run typecheck` 通过；`v34-zip` / `v40-zip-native` / `v44-full-extract` 的垃圾过滤断言仍绿；`v4-extra` 的"fsTree 自身不过滤"仍绿；零新增依赖、`SCHEMA_VERSION` 不变。

**T02 · 归档树纯函数层**（P0，依赖：T01）
文件：`src/utils/archiveTree.ts`（新）、`tests/v51-archive-tree.test.ts`（新）、`tests/v51-import-junk.test.ts`（新）、`src/utils/format.ts`（仅核对 `modPathSegments`，预期不改）
验收：对 `Mods/Alpha`（manifest） + `Mods/Plain`（孤儿桶） + 根散文件 + `__MACOSX/._x` 的复合包，归档树逐层为 `Mods → {Alpha, Plain}` + 根散文件，垃圾全无、正常文件一个不少；`sourcePath` 缺失时兜底推导且保留 `Mods` 顶层；纯函数不改入参。

**T03 · 导航状态与视图集成**（P0，依赖：T02）
文件：`src/components/workspace/FileManagerPage.tsx`、`src/hooks/workspaceReducer.ts`、`src/hooks/useAppState.tsx`（仅 `fmNavigate` 透传 `view`）、`tests/v51-fm-archive-ui.test.tsx`（新）
验收：真实初始 `view='archive'` 根层显示原始文件夹；逐级下钻与面包屑逐层正确；合成目录菜单只有「打开/压缩」；`view` 缺失时走旧挂载点视图；`virtualFS.test.ts` / v46 / v47 / v48 / v50 UI 套件**零改动全绿**。

**T04 · 所见即所得压缩**（P0，依赖：T03）
文件：`src/hooks/useAppState.tsx`（`fmCompress` 的 `__archive__` 分支）、`tests/v51-compress-wysiwyg.test.ts`（新）、`tests/v45-compress-path.test.ts`（回归）、`tests/fmActions.test.tsx`（回归）、`src/services/zipService.ts`（仅核对 `packTreeToZip` / `sanitizeFileName`，预期不改）
验收：勾选合成目录 `Mods` 得 `Mods/Alpha/...`、`Mods/Plain/...`；勾选 `Alpha` 得 `Alpha/...`；真实子目录产物仍 `Docs/a.txt`；挂载点仍套源包名；混合勾选单次下载、同名 `-2`；`packSelected` 仍 `Mods.zip` 且套 `rootFolder`。

**T05 · 存量兼容 + 全量回归 + 文档**（P0，依赖：T04）
文件：`src/utils/normalizeLocalMod.ts`（核对，预期不改）、`tests/v51-legacy-compat.test.ts`（新）、`docs/system_design-v51.md`、`docs/class-diagram-v51.mermaid`、`docs/sequence-diagram-v51.mermaid`
验收：`npm test` ≥ 1019 项全绿（新增用例另计）；`npm run build` 通过；旧记录（无 `sourcePath`）正常展示；HYDRATE 后 `view='archive'`；iOS 15.4 真机清单见 §9 逐项打勾。

```mermaid
graph LR
  T01[T01 基础设施/契约] --> T02[T02 归档树纯函数]
  T02 --> T03[T03 导航与视图集成]
  T03 --> T04[T04 所见即所得压缩]
  T04 --> T05[T05 存量兼容/全量回归/文档]
  T02 -.回归.-> T05
```

### 8. 共享知识（跨文件约定）

1. **原始路径唯一公式**：`原始路径 = normalize(sourcePath 去掉尾部 '/') + '/' + 相对 fileTree 根的路径`；`sourcePath === '__root__/'` 时前缀为空（散文件**直达归档根**，不再套 zip 文件名虚拟文件夹）。`sourcePath` 是 `findAllManifestLocations.folderPath` 的**完整父链**（如 `前置/SomeMod/`），**不是**末级 `rootFolder`（`SomeMod`）；任何"只取末段"的写法都是剥层 bug。
   - **禁止剥层**：归档视图一律不做 `stripGeneric`；「前置」「Mods」及任意多层父目录逐字保留。`collectArchiveFiles` 选 `前置` 时须同时收集 `前置/SomeMod/`（manifest 模组）与 `前置/`（孤儿桶）两类 LocalMod。
   - **前缀抑制**：`collectArchiveFiles` 多选路径时丢弃被其他路径严格包含的后代路径，只保留最外层，避免重叠写入（§1.1.1-F/G2）。
2. **`__archive__` 哨兵**：仅用于合成目录的 `NodeRef.modId` 与 `refToKey`；真实节点一律用真实 `modId`/`nodeId`。**不得新造第二种哨兵**；`parseRefKey` 已能往返，无需修改。
3. **过滤唯一来源**：`systemEntry.isSystemEntry` = `__MACOSX` / `._*` / `.DS_Store`；`Thumbs.db` 不再过滤。`fsTree.buildTreeFromPaths` 故意不过滤（v4-extra 红线），归档树在拼路径后**再防御性过滤一次**。
4. **视图兼容**：`archiveView = nav.view === 'archive'`；字段缺失或 `'mods'` → v45 挂载点视图。所有既有 UI 测试夹具天然命中兼容分支，**不得为其补 `view` 字段**。
5. **合成目录只读**：不进剪贴板、不改第五套勾选以外任何状态；`fmCopy`/`fmCut`/`fmPaste`/`fmMove`/`renameNode`/`deleteNode` 收到 `__archive__` ref 时由 UI 层拦截（数据层这些 action 零改动）。
6. **压缩口径**：`packTreeToZip` 签名与默认值冻结（`wrapRootFolder=true`），合成目录仅传 `false`；`packSelected` 与 `Mods.zip` 冻结；单选/多选包名口径沿用 v50。
7. **零迁移**：`SCHEMA_VERSION=4`；`FMNavState.view` 不持久化；`normalizeLocalMod` 必填字段不动；旧数据缺 `sourcePath` 用 `deriveSourcePath` 兜底（**不剥 `Mods`、不做相邻同名段去重**，保留 `前置/前置/`、`Mods/Mods/` 这类真实层级）。
8. **iOS 15.4**：不用 `Popover API` / `<dialog>` / `:has()`；归档树为纯 JS 计算，无新 DOM/CSS 能力依赖。

### 9. 测试计划

**必须保持绿（零修改，预计覆盖 1019 项主体）**

| 测试文件 | 锁定内容 | 本轮处理 |
|---|---|---|
| `v34-zip` / `v40-zip-native` / `v38-oom` / `v41-zip-budget` / `v18-zip` / `v16-parse` / `parser` / `p1-orphan-budget-skip` | parseModsZip 拆解、manifest 预读缓存、预算、垃圾过滤、失败隔离 | 导入层零改动 → 零改动通过 |
| `v44-full-extract` / `v44-dedupe-log` / `v44-search` | 两阶段全量解压、孤儿归桶、去重日志、搜索标注 | 零改动通过 |
| `v45-compress-path` / `fmActions` | `packTreeToZip` 默认包裹、-2 去重、FM 子项/整包事务、`Mods.zip` 兜底 | 零改动通过 |
| `virtualFS.test.ts` / `v23-folder-tree` / `v26-folder-check` / `v16-search` / `v25-id-select` | ref 编解码、挂载点视图、文件夹树勾选、搜索与 ID 勾选 | `virtualFS` 零改动 → 零改动通过 |
| `v46-filza-ui` / `v47-filza-tap` / `v47-selection` / `v48-*` / `v50-fm-mount-ops` / `v50-editor-ios` | 菜单 / 手势 / 五套勾选 / 编辑器 / 挂载点操作 / fixed 底栏 | 夹具无 `view` → 兼容视图 → 零改动通过 |

**预期变更（本设计目标为 0 处；若实测出现必须回退对应子步骤，禁止改断言掩盖回归）**

| 测试 | 风险点 | 处理原则 |
|---|---|---|
| 任何对 `fmNav` 做**整对象 `toEqual`** 的用例（当前全量 grep 未发现） | 新增 `view:'archive'` | 若出现，改为 `toMatchObject` 并保留原断言字段，不得删除断言 |
| 任何断言 `Thumbs.db` 被过滤的用例（当前全量 grep 未发现） | 过滤集合收缩 | 若出现，先与用户确认 Q2，不得直接改断言 |

**新增测试（要点）**

- `tests/v51-archive-tree.test.ts`：① 复合包逐层还原（`Mods/Alpha/content/a.txt` 等），顺序/名字与 zip 逐字一致；② `__root__` 散文件直达根，不再出现 zip 文件名虚拟层；③ 垃圾在任意层级均不出现，`.DS_Store`/`._*`/`__MACOSX` 全覆盖；④ 两个 mod 共享 `Mods/` 父目录时合并为同一节点、不产生 `Mods-2`；⑤ 空目录、深层（≥4 层）嵌套；⑥ 纯函数不改入参；⑦ **前置嵌套专项**（见下方端到端用例）。
- `tests/v51-import-junk.test.ts`：JSZip 造真实包（含顶层单文件夹外壳 + 多层垃圾 + 正常同名文件）→ `parseModsZip` → `buildArchiveIndex`，断言"垃圾零残留 + 正常文件零丢失 + 层级零重组"。
- `tests/v51-compress-wysiwyg.test.ts`：合成目录单压 / 多压 / 与真实节点混合；zip 顶层=所选目录 basename；`-2` 去重；`packTreeToZip` 默认参数用例全绿；`buildPackFileName()==='Mods.zip'`；**前置嵌套压缩专项**（见下方端到端用例）。
- `tests/v51-fm-archive-ui.test.tsx`：根层原始文件夹；点合成目录下钻 + 面包屑；合成目录菜单无 copy/cut/move/rename/delete；压缩回调收到 `__archive__` ref；`view` 缺失时旧根层挂载点仍可见。
- `tests/v51-legacy-compat.test.ts`：无 `sourcePath`/`groupPath` 老记录不崩；HYDRATE 后 `view='archive'`；`normalizeLocalMod` 字段逐字透传；**老记录 `前置/前置/` 兜底不被同名段去重吞层**（G1）。

**端到端专项用例：「前置」多层嵌套（贯穿 v51-archive-tree + v51-compress-wysiwyg）**

造包（JSZip，模拟用户"当初就是这么压的"）：

```
前置/SomeMod/manifest.json          {"Name":"SomeMod","UniqueID":"some.mod","UpdateKeys":["Nexus:2400"]}
前置/SomeMod/content/patch.json     {}
前置/SomeMod/content/deep/a.txt     A
前置/子目录/readme.txt              R
前置/readme.txt                     TOP
__MACOSX/._junk                     junk
loose.txt                           L
```

断言链：

1. `parseModsZip` → 真实模组 `sourcePath==='前置/SomeMod/'`、`rootFolder==='SomeMod'`、`groupPath==='前置'`；普通文件夹 `sourcePath==='前置/'`；`__root__` 桶装 `loose.txt`。
2. `buildArchiveIndex` 根层**只出现 `前置`**（不出现平铺的 `SomeMod`），`SomeMod` 必须在 `前置` 的子层；下钻路径为 `前置 → SomeMod → content → deep → a.txt`；面包屑逐字为 `['前置','SomeMod','content','deep']`。
3. 普通文件夹层为 `前置 → 子目录 → readme.txt` 与 `前置 → readme.txt` 并存；`__MACOSX/._junk` 全程不可见；`loose.txt` 直达归档根。
4. 勾选合成目录 `前置` → `fmCompress([{modId:'__archive__',nodeId:'前置'}])` → 下载 zip 内的文件路径**恰为** `前置/SomeMod/manifest.json`、`前置/SomeMod/content/patch.json`、`前置/SomeMod/content/deep/a.txt`、`前置/子目录/readme.txt`、`前置/readme.txt`；**不含** `loose.txt`、`._junk`，**不出现** `SomeMod/manifest.json`（剥层）或 `前置/前置/…`（重复层）。
5. 勾选 `前置/SomeMod` → zip 顶层为 `SomeMod/`，内部仍为 `content/patch.json`、`content/deep/a.txt`（"顶层=所选文件夹"口径）。
6. 同时传 `['前置','前置/SomeMod']` → 前缀抑制生效，产物与仅选 `前置` 完全一致（G2）。

**iOS 15.4 真机验收清单**：主屏启动 → 文件管理器根层看到 zip 原始文件夹（含 `Mods/` 顶层外壳）→ 逐层点进父→子→子→文件，面包屑与层级一致 → `__MACOSX`/`._*`/`.DS_Store` 不可见、`Thumbs.db` 可见 → 勾选合成文件夹压缩，下载包内以该文件夹为顶且内部层级完整 → 勾选真实子目录压缩仍为 `Docs/a.txt` 形态 → `PackPanel` 打包仍得 `Mods.zip` → 编辑 manifest / 搜索 / ID 勾选 / 五套勾选照常 → 退出重开（HYDRATE）旧数据仍在且默认归档视图。

### 10. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| 有人把路线 A 当成"更彻底"而改导入 | 本文 §1.1 取舍表为决策依据：A 会让 1019 项夹具与存量数据同时动摇；第一验收目标已由 C 100% 达成 |
| `sourcePath` 缺失导致层级错乱（含「前置」老数据） | `deriveSourcePath` 兜底原样拼接、**不剥 `Mods` 也不做相邻同名段去重**；再不行退化到旧挂载点视图（不崩） |
| 合成目录压缩跨 mod 收集时重复 / 漏文件 | 以 `claimed + orphans` 的互斥完备性为不变式；`collectArchiveFiles` 用前缀严格匹配 `path === P || path.startsWith(P + '/')`，同时收集 `前置/SomeMod/` 与 `前置/` 两类 mod，并做 `-2` 去重；新增用例逐文件比对 |
| 「前置」嵌套被误剥到根层 | 归档视图禁用 `stripGeneric`；`sourcePath` 取完整 `folderPath` 而非末段 `rootFolder`；`v51-archive-tree` 专项断言根层只有 `前置`、无平铺 `SomeMod` |
| 祖先 + 后代同时勾选压缩重叠（G2） | `collectArchiveFiles` 入口做前缀抑制，只保留最外层路径；专项用例 6 锁定产物等价 |
| 归档段 `nodeId` 含 `/` 与 `refToKey` 冲突 | `::` 仍是唯一分隔符，`nodeId` 不含 `::`；`parseRefKey` 零改动 |
| `view` 新字段引发意外断言 | 可选字段 + UI 夹具不补字段；整对象断言改 `toMatchObject`（当前 grep 未发现） |
| 用户后来要求合成目录可编辑 | 明确为下一版本的数据模型需求；本版只做只读视图 + 压缩，不破坏当前红线 |

---

## 给工程师的实现顺序摘要

1. **先跑 `npm test` 记基线（98 文件 / 1019 项全绿），再动 T01。**
2. **T01**：新建 `systemEntry.ts`（三件套垃圾判定，`Thumbs.db` 移除）→ `workspace.ts` 加三个可选字段/注释 → `zipService.ts` 转调共享判定（`buildTreeFromEntries`/`findManifestPath` 的显式过滤保留）→ 回归 v34/v40/v44/v4-extra。
3. **T02**：新建 `archiveTree.ts`，**先实现 `原始路径 = sourcePath + 相对路径` 这一公式并写单测锁死（用 `前置/SomeMod` 夹具，确保根层是 `前置` 而非平铺 `SomeMod`）**，再接下钻/面包屑/文件收集/旧数据兜底（兜底不去重相邻同名段）→ 跑 v51-archive-tree 与 v51-import-junk。
4. **T03**：`workspaceReducer` 两处 reset + `SET_FM_NAV` 透传 `view` → `useAppState.fmNavigate` 透传 → `FileManagerPage` 只在 `children`/`crumbNames`/目录导航/合成目录菜单/深度命中处加归档分支（**`virtualFS.ts` 一行不改**）→ 回归 v46/v47/v48/v50 与 `virtualFS.test.ts`。
5. **T04**：`fmCompress` 增加 `__archive__` 分支：`collectArchiveFiles`（**含前缀抑制**，同时收集 `前置/SomeMod/` 与 `前置/` 两类 mod）→ `buildTreeFromPaths` → `packTreeToZip(pseudo, cb, false)` → 下载；真实节点/挂载点/`packSelected` 三条旧路径一行不改 → 回归 v45-compress-path 与 fmActions。
6. **T05**：核对 `normalizeLocalMod` 零改动 → 补 legacy 用例 → 全量 `npm test` + `npm run build` + iOS 15.4 真机清单 → 结论回填本文与两份 `.mermaid`。
7. **红线提醒**：全程不改 `virtualFS.ts` / `fsTree.ts` / `folderTree.ts` / `librarySearch.ts` / 五套勾选 / `⋯` 菜单条目 / `packSelected` / `SCHEMA_VERSION` / `package.json`；不改任何旧文案、aria-label、data-testid；**发现冲突先回退该子步骤，绝不用改断言掩盖行为回归**。

---

## 11. 实现回填（工程师：寇豆码 / Kou）

> 状态：**T01~T05 全部完成**。不改 git、不改依赖、不改 SCHEMA_VERSION、不改任何既有断言。

### 11.1 交付与验证结果

| 项目 | 结果 |
|---|---|
| 基线 | 98 文件 / **1019 项全绿**（改动前实测） |
| 最终 | 103 文件 / **1044 项全绿**（新增 5 个测试文件、25 项） |
| `npx tsc --noEmit` | 通过 |
| `npm run build` | 通过（Vite 5.4 + PWA generateSW，仅既有 chunk > 500 kB 提示） |
| 既有断言改动 | **0 处** |
| 导入层 / `parseModsZip` | **零改动**（路线 C） |
| 全局一致性审查 | **IS_PASS: YES**（见 11.3） |

### 11.2 关键实现点与必要偏差

1. **G1**：`deriveSourcePath` 缺 `sourcePath` 时用 `groupPath + '/' + rootFolder` 原样拼接，显式不复用 `modPathSegments` 的相邻同名段去重；`前置/前置/`、`Mods/Mods/` 逐字保留。
2. **G2**：`collectArchiveFiles` 入口 `suppressAncestorPaths` 丢弃被严格包含的后代路径与完全重复路径；空串（归档根）吸收全部后代。
3. **导航 ref 语义**：归档段 `nodeId` 是**从根起的完整路径**（逐层累积），当前层只取路径数组末段做 `listArchiveChildren`；面包屑对每段取 basename。该口径保证 `前置 → 前置/SomeMod → …` 不产生重复前缀。
4. **偏差 A（数据门槛）**：`archiveView = nav.view === 'archive' && mods.some(m => typeof m.sourcePath === 'string')`。会话态仍按设计默认为 `'archive'`，但整库均为 v44 前无 `sourcePath` 的老记录时展示层回退到 v45 挂载点视图——这是满足「既有 UI 断言零改动」与 §8-4「旧夹具命中兼容分支」的必要最小偏差；只要库中有任意 `sourcePath` 记录，全部模组（含老记录 G1 兜底）统一进归档树。
5. **偏差 B**：`createInitialState` 的 `fmNav` 显式补 `view:'archive'`（否则展开会丢掉 reducer 初值）；`REMOVE_LOCAL_MOD` 重置导航时保留原 `view`，避免删模组后意外切回兼容视图。
6. **偏差 C**：归档视图内粘贴 / 新建文件 / 新建文件夹的写入目标取当前真实 `ArchiveNode.ref`，合成目录仍只读拦截；兼容视图的目标 key 逐字不变。
7. **压缩**：`fmCompress` 先 `collectArchiveFiles`，按顶层名分组后逐组 `buildTreeFromPaths`，再一次 `packTreeToZip(..., cb, false)`、单次下载；顶层 `-2` 在收集阶段完成，避免 `topOverride` 改错同名顶层。真实节点 / 挂载点 / `packSelected` 三条旧路径零改动。

### 11.3 全局一致性审查结论

- 跨文件导入无缺失、无循环：`archiveTree → systemEntry ← zipService`，`useAppState / FileManagerPage → archiveTree`。
- 五套勾选零串台：合成目录仅用第五套 `__archive__::<path>`，不进剪贴板、不进其余四套。
- 垃圾过滤三件套唯一来源 `systemEntry.isSystemEntry`；`Thumbs.db` 可见；`fsTree.buildTreeFromPaths` 仍不过滤（归档层防御性再过滤）。
- `virtualFS.ts` 等红线文件零改动；`⋯` 菜单条目、旧文案、aria-label、data-testid 零改动；`packSelected` 仍 `Mods.zip`。
- iOS 15.4：未引入 Popover API / `<dialog>` / `:has()`；新增逻辑均为纯 JS 计算。
- **IS_PASS: YES**。两轮审查：第 1 轮发现归档路径累积导致的层级重复与合成 ref 写入目标问题，已修复并复跑全量绿。

