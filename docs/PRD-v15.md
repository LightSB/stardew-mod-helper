# PRD v15 — 星露谷模组下载助手 PWA（增量需求）

## 〇、项目信息

| 项 | 内容 |
| --- | --- |
| Language | 简体中文 |
| Project Name | `stardew_mod_helper` |
| 技术栈 | 沿用现有 Vite + React + TypeScript + Tailwind CSS；本变更不引入新依赖、不改变持久化结构 |
| 文档性质 | **增量 PRD**：仅描述 v15 本次变更，历史功能不在范围内 |
| 主要场景 | iOS Safari 手机端；`<main>`（App.tsx:23）为唯一滚动容器，window 滚动，无独立 `overflow` 容器 |
| 原始需求复述 | ①关闭文件浏览后不要回到本地模组库顶部，回到点击浏览前的位置；②模组库搜索结果改为按「整个模组文件夹」展示，命中文件名/Nexus ID 时显示其所在文件夹，文件夹下多个模组可展开浏览或单独勾选打包，也可整体勾选打包，子模组用 manifest.Name 展示，展示的文件数/大小/目录口径与本地库对齐；③打包默认压缩包名改为 `Mods.zip`。 |

---

## 一、变更概览

本次交付 3 项需求，均以既有数据为基础、零新增网络请求：

| 编号 | 需求 | 优先级 | 一句话 |
| --- | --- | --- | --- |
| R1 | 浏览位置记忆 | P0 | 进浏览记 `window.scrollY`，关浏览后恢复到点击前的位置 |
| R2 | 搜索结果按文件夹单元分组 | P0（核心） | 搜索命中文件/元数据 → 显示其所属父文件夹单元，可整组勾选、展开、单勾、浏览、拉取 |
| R3 | 打包文件名固定 `Mods.zip` | P0 | 去掉日期与 `stardew-mods-pack` 前缀 |

伴随约束（不新增编号，见第三节第 4 条）：「去打包（已选 N）」、云端拉取、空态、零网络约束全部保留；勾选唯一数据源仍是 `selectedPackIds`。

---

## 二、需求池

### R1 — 浏览位置记忆（P0）

**R1-a｜记录与恢复（P0）**

- Given 本地模组库列表已滚动到位置 `S`（`S > 0`），用户点击某卡片的「进入浏览」
- When 进入 `FileTreeExplorer` 后点击「关闭浏览」，列表视图重新渲染完成
- Then `window.scrollY` 恢复为 `S`（允许 ±2px 误差），**不得回到顶部**

**R1-b｜存储位置与边界（P0）**

- 在 `AppState` 新增会话内存字段 `libraryScrollY: number`（初值 0）；**不写入** localStorage / IndexedDB，刷新后归零
- 记录时机：`openFolder(modId)` 触发进入浏览前，取当前 `window.scrollY` 写入
- 恢复时机：`state.explorer.modId` 由非 null 变回 null 且列表已挂载后，用 `useLayoutEffect` 在首帧绘制前 `window.scrollTo(0, libraryScrollY)`，避免 iOS Safari 闪一下顶部
- Given 处于浏览态
- When 在浏览内部进入子目录 / 返回上级 / 面包屑跳转（`navigateInto`、`navigateUp`）
- Then 不改写 `libraryScrollY`；退出后仍恢复到最初进入前的位置

**R1-c｜异常边界（P0）**

- Given 列表内容变化（上传 / 删除 / 清空）导致最大可滚动距离变小
- When 退出浏览
- Then 恢复位置取 `min(S, document 最大可滚动距离)`，不出现越界空白
- Given 刷新页面或切换 Tab 后返回
- When 查看滚动位置
- Then **不要求**恢复历史位置（内存态，允许回顶部）

**R1-d｜搜索页浏览返回（P1，可选增强）**

- Given 搜索结果列表滚动到位置 `S`
- When 从结果项进入浏览再关闭
- Then 搜索结果列表恢复到 `S`；复用同一机制，用独立字段避免与 R1-a 互相覆盖

---

### R2 — 搜索结果按文件夹单元分组（P0，核心）

**R2-a｜命中判定扩展到文件树（P0）**

- Given 本地模组 A 的 `fileTree` 内存在文件名或路径片段 `25144`，但 A 的 name / author / uniqueId / rootFolder / updateKeys / nexusModIds 均不含 `25144`
- When 搜索 `25144`
- Then 结果列出 A 所属的文件夹单元（整组），不再漏掉「文件名命中」
- 匹配规则：大小写不敏感、子串匹配；范围 = 现有元数据字段 ∪ `fileTree` 节点名与路径片段；空 query 返回全部单元；云端项无 fileTree，仍只匹配元数据

**R2-b｜文件夹单元聚合与退化（P0）**

- Given 多个 `LocalMod` 的 `groupPath` 相同（如均为 `Mods/25144`）
- When 其中任一命中
- Then 合并为**一个文件夹单元**，单元内包含该 `groupPath` 下的**全部子模组**（含未命中的），子模组数 = 组内数量
- Given 某 `LocalMod` 的 `groupPath` 为空，或其 `groupPath` 为通用容器名（`Mods`）且组内子模组数 = 1
- When 命中它
- Then 退化为「自身即单元」，单元标题用 `rootFolder`，展开后仅一个子模组（避免被上卷到 `Mods` 大杂烩，见第三节第 2 条）

**R2-c｜单元展示字段与本地库对齐（P0）**

- Given 文件夹单元含子模组 A(10 文件/100KB)、B(20 文件/200KB)
- When 渲染该单元
- Then 副信息显示「2 个子模组 · 30 个文件 · 300 KB · 目录 `Mods/25144`」；合计文件数/大小 = 组内子模组求和；目录路径用 `formatModFullPath` 口径（与本地库卡片一致）
- 单元标题：文件夹名（父路径末段）；展开后每个子模组行用 `mod.name`（即 manifest.Name），符合「子文件夹以 manifest.json 里的模组名展示」

**R2-d｜单元交互（P0）**

- **整体勾选/取消**：Given 单元含 3 个可勾选子模组；When 点击整体勾选；Then 3 个 id 加入 `selectedPackIds`，「去打包（已选 N）」+3；再次点击则全部移出；不产生重复 id；不可勾选的云端项跳过
- **展开/折叠**：默认折叠；展开显示子模组列表（名称、作者、文件数、大小、单独勾选框）
- **单模组勾选**：Given 单元内子模组 A 已勾选；When 单独取消 A；Then 仅从 `selectedPackIds` 移除 A，单元勾选框呈半选态（indeterminate）
- **浏览**：Given 子模组 A 有 `fileTree`；When 点击 A 的「浏览」；Then 进入 `FileTreeExplorer` 且 `explorer.modId = A.id`
- **云端未拉取**：Given `includeCloud = true` 且命中云端未拉取项；When 展示；Then 该项不可勾选、显示「拉取」按钮，沿用现有 `pullFromCloud` 逻辑；拉取成功后可勾选

**R2-e｜既有行为回归（P0）**

- Given 搜索页已勾选若干模组；When 点击「去打包（已选 N）」；Then 仍走现有 `packSelected()`，行为不变
- Given 仅输入搜索词、未点拉取；When 实时过滤；Then 零网络请求
- Given 无命中；When 展示；Then 保留现有 `EmptyState` 与文案

---

### R3 — 打包文件名固定 `Mods.zip`（P0）

- Given 任意勾选集合；When 点击打包并下载；Then 下载文件名为 **`Mods.zip`**，不再含日期、不再使用 `stardew-mods-pack` 前缀
- Given 本地已存在 `Mods.zip`；When 再次打包下载；Then 由浏览器自动命名为 `Mods (1).zip`，**应用不做自定义去重**
- Given 历史已下载文件；When 本次改名生效；Then 不影响已有文件；`packTreeToZip` 内部按 `groupPath` 组织目录的逻辑不变
- Given 打包中 / 完成 / 失败；When 观察进度与 toast；Then 与现状一致

---

## 三、关键决策与边界

### 1. 浏览位置记忆（R1）

- **语义确认**：用户所指「关闭浏览后不回顶部」= 从列表某处点「浏览」，关闭后列表恢复到**点击前**的滚动位置；不是记忆浏览内部的目录层级。
- **存储**：新增 `libraryScrollY: number` 到 `AppState`（会话内存态，不持久化）。进浏览记录 `window.scrollY`，退出用 `useLayoutEffect` 恢复，避免首帧闪顶。
- **边界**：浏览态内部导航不改写该值；切 Tab、刷新后不要求恢复；列表变短时取 `min(S, 最大滚动距离)`。
- **为何不用 ref**：位置需跨「列表卸载 → 重挂载」存活，且要与 `explorer.modId` 的 reducer 切换同生命周期，放 state 更稳；但因为不该跨刷新，故排除 localStorage。

### 2. 搜索按文件夹分组（R2，核心）

- **命中判定**：「显示包含该文件名 / Nexus ID 的整个模组文件夹」→ 命中范围必须在现有元数据之外补充 `fileTree` 节点名/路径；命中后显示其**所属父文件夹单元**，而非只显示命中的那一个子模组。
- **单元粒度**：采用 `groupPath` 聚合（复用 zipService.ts:363-378 的 `{parentPath, parentName, childIds}` 口径）：父文件夹为单元 → 展开看子模组 → 可整体勾选或单独勾选。对 `groupPath` 为空的模组退化为「自身即单元」。
- **防误聚合**：若 `groupPath` 为通用容器名（如 `Mods`）且组内仅 1 个子模组，则退化为自身单元、标题用 `rootFolder`；否则单包会被错误聚到 `Mods`，与用户「整个模组文件夹」预期不符。
- **子模组展名**：统一用 `mod.name`（源自 manifest.Name），与用户「子文件夹以 manifest.json 里的模组名展示」一致。
- **统计口径**：合计文件数/大小 = 组内子模组求和；目录路径用 `formatModFullPath`，与本地库卡片顶部「共 N 个模组 · 总大小」同口径。
- **交互**：整体勾选 = 按 `childIds` 批量写入 `selectedPackIds`（Set 语义去重）；单勾 = 单 id 写入；两者共享同一数据源，不新增勾选字段，天然不冲突。

### 3. 打包命名（R3）

- **结论**：固定 `Mods.zip`，**不保留日期**——用户明确「默认为 Mods，比如 Mods.zip」，日期会让每次下载文件名变化，与「默认固定名」意图冲突。
- **重名**：交给浏览器自动加 `(1)`；不写自定义覆盖/去重逻辑（避免误删用户已有文件）。
- **影响面**：仅改 `buildPackFileName()` 的返回与 `pack.fileNamePrefix` 的使用；不触碰 `packTreeToZip` 内部目录结构、进度与 toast。历史文件不受影响。

### 4. 边界与回归

- 搜索页改成文件夹单元后，以下必须保留且行为不变：「去打包（已选 N）」按钮、云端「拉取」、空态、零网络约束。
- 整体勾选与单模组勾选都只写 `selectedPackIds`，**不引入第二份勾选态**；整体勾选需跳过不可勾选的云端项，避免把无法打包的 id 塞进打包集合。
- 本变更不修改本地模组库的平铺卡片（v12 决策），`groupPath` 仅用于搜索页分组展示。

---

## 四、待确认问题

> 已按「能合理默认就默认」处理；以下均给出默认值，仅 1 项需用户拍板（标注阻塞程度）。

| # | 问题 | 默认处理 | 阻塞程度 |
| --- | --- | --- | --- |
| Q1 | 「整个模组文件夹」边界是否严格等于 `groupPath` 父文件夹？zip 直接是 `Mods/25144/manifest.json` 时，`groupPath` 会是 `Mods`，可能把全库聚成一组 | 默认按第三节第 2 条防误聚合规则：`groupPath` 为 `Mods` 且组内仅 1 个子模组时退化为自身单元、用 `rootFolder` 作标题 | **中**（若实际 zip 结构多样，需用户确认通用容器名清单） |
| Q2 | 打包名是否彻底固定为 `Mods.zip`（无日期） | 默认固定；若希望保留日期请告知 | 低 |
| Q3 | 搜索页浏览退出是否也要恢复滚动位置 | 默认「是」，作为 R1-d（P1）实现，与本地库体验一致 | 低 |
| Q4 | 单元勾选框半选态表现 | 默认用 indeterminate 方块；端上不支持时降级为实心勾 + 文案「部分勾选」 | 低 |

**阻塞项说明**：Q1 是本 PRD 唯一可能影响 R2 实现正确性的点，建议由用户/架构师在开工前确认一次实际 zip 目录形态（是否存在「只有单个 manifest 且顶层为 Mods」的包）；若确认无此形态，可直接采用默认规则，无需返工。
