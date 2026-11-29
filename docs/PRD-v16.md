# PRD v16 — 星露谷模组下载助手 PWA（增量需求）

## 〇、项目信息

| 项 | 内容 |
| --- | --- |
| Language | 简体中文 |
| Project Name | `stardew_mod_helper` |
| 技术栈 | 沿用现有 Vite + React + TypeScript + Tailwind CSS；本变更不引入新依赖、不改持久化结构与勾选数据源 |
| 文档性质 | **增量 PRD**：仅描述 v16 本次变更（R1、R2），v12–v15 已验证功能不在范围内 |
| 主要场景 | iOS Safari 手机端；`<main>` 为唯一滚动容器；工作区三分段（本地模组库 / 模组库搜索 / 打包所选） |
| 原始需求复述 | ①搜索输入关键词后，父文件夹单元展开应只列出**真正命中的子模组**，而非整组全部子模组（图一：搜 `239` 展开却把 29 个子模组全列出）；②模组 zip 上传后须能看到**哪个模组文件夹里的哪些文件无法解析**，而非只在红色 toast 里看到数量与一条错误原因（图二）。 |

---

## 一、变更概览

本次交付 2 项 P0 需求，均基于既有数据、零新增网络请求：

| 编号 | 需求 | 优先级 | 一句话 |
| --- | --- | --- | --- |
| R1 | 搜索命中过滤到具体子模组 | P0（核心） | 关键词过滤文件夹单元的 children，只留命中项；空词恢复全部 |
| R2 | 解析失败明细面板 | P0 | 上传失败清单落会话态，用可展开/可关闭的持久面板列出模组文件夹路径 + 文件路径 + 原因 |

伴随约束（不新增编号，见第三节第 6 条）：搜索页整体勾选 / 单勾 / 浏览 / 拉取 / 零网络 / 去打包、上传成功模组 / 重复提示 / 进度条、v12–v15 已验证逻辑全部保留；勾选唯一数据源仍是 `selectedPackIds`。

---

## 二、需求池

### R1 — 搜索命中过滤到具体子模组（P0，核心）

**R1-a｜children 只保留命中子模组（P0）**

- Given 父文件夹单元「闲鱼28个功能模组28r」下有 29 个子模组，仅子模组 X 的元数据或 fileTree 含 `239`
- When 搜索框输入 `239`
- Then 结果仍显示该父文件夹单元，展开后 **children 只列出子模组 X**（不再列出整组 29 个）
- 命中口径与 `searchLibrary` 完全一致：元数据（name / manifest.Name / author / uniqueId / rootFolder / updateKeys / nexusModIds）∪ fileTree 节点名与路径，大小写不敏感子串匹配

**R1-b｜空关键词保持 v15 行为（P0）**

- Given 搜索框为空（或仅空白）
- When 展示任一文件夹单元并展开
- Then children 为该单元**全部子模组**，与 v15 现状一致；副信息统计不变

**R1-c｜父文件夹名命中的退化（P0）**

- Given 关键词命中父文件夹名（unitKey / title），但没有任何子模组通过 R1-a 口径单独命中
- When 搜索
- Then 仍显示该文件夹单元，children **退化为该单元全部子模组**（按父名命中展示整组），不得出现"有单元但展开为空"的空单元
- 父名命中判定须与子模组命中共用同一归一化 query（trim + 小写），口径唯一

**R1-d｜统计随可见 children 重算（P0）**

- Given 某单元过滤后仅剩 N 个命中子模组
- When 渲染单元副信息
- Then「N 个子模组 · Σ文件数 · Σ大小」按**过滤后的 children** 计算；目录路径仍用 `formatModFullPath` 口径
- 复用现有 `pushUnit` 的求和逻辑（childCount = children.length，fileCount / totalSize = reduce children），children 变更自动带动统计，不新增计算口

**R1-e｜云端与交互回归（P0）**

- Given 云端单元命中
- When 展示
- Then 云端单元 children 仍为命中的云端项（单条），**不受本次过滤影响**；「拉取」入口与不可勾选规则不变
- Given 搜索页已勾选若干模组
- When 过滤关键词变化 / 点击「去打包（已选 N）」
- Then 整体勾选 / 单勾 / 浏览 / 去打包 / 空态 / 零网络约束与 v15 一致；`selectedPackIds` 仍是唯一勾选源

---

### R2 — 解析失败明细面板（P0）

**R2-a｜skipped 数据增强（P0）**

- Given zip 内某模组 manifest slice 解析失败（如 `JSON Parse error`）
- When `parseModsZip` 的 try/catch 写入 `outcome.skipped`
- Then 该项在现有 `name`（末级名，保留 `rootFolder || file.name` 口径）与 `reason` 之外，新增两个**可选**字段：
  - `folderPath`：模组文件夹相对 zip 路径，取 `slice.location.folderPath`
  - `path`：失败文件在 zip 内完整路径，取 `slice.location.manifestPath`
- Given 整包级失败（无可识别 manifest、单 zip 整体异常）无 location
- When 写入 skipped
- Then `folderPath` / `path` 留空（undefined），不伪造路径
- 类型由 `{ name, reason }` 扩展为 `{ name, reason, folderPath?, path? }`；可选字段保证对既有调用向后兼容

**R2-b｜会话态保存最近一次失败清单（P0）**

- 在 `AppState` 新增会话内存字段 `lastParseIssues: Array<{ name, reason, folderPath?, path? }>`（初值 `[]`）
- **不写入** localStorage / IndexedDB，刷新页面后清空
- folder-zip（约 703 行）与 single-zip（约 789 行）两个上传分支：解析拿到 `skipped` 后写入该字段，作为面板数据源
- 清空时机（两条均采纳）：① **下次上传开始**时（进入上传动作、确认候选文件后）清空旧清单；② 用户在面板点「关闭 / 清除」时清空

**R2-c｜持久化详情面板（P0）**

- Given 最近一次上传有 N > 0 个失败项
- When 上传完成
- Then 在**上传区（UploadZone）内、ProgressBar 下方**显示一个可展开 / 可关闭的持久面板（非 toast），标题类似「N 个文件无法解析（点击查看）」
- 展开后逐条列出三项：`模组文件夹路径`（folderPath，缺失显示「—」）、`文件路径`（path，缺失显示 name / zip 文件名）、`失败原因`（reason 原文）
- 面板默认展开；支持「折叠 / 展开」切换（仅收起视觉、数据保留）与「关闭」（清除 `lastParseIssues`）
- Given 用户在本地模组库分段上传后切到「模组库搜索」或「打包所选」分段
- When 再切回本地模组库
- Then 面板仍在（会话态跨分段保留）

**R2-d｜toast 与面板的关系（P0）**

- **保留**原 3 秒 toast 作为即时反馈，文案改为引导查看面板，例如「N 个文件无法解析，详情见上传区下方」
- toast 继续自动消失（`AUTO_DISMISS_MS = 3000` 不变）；面板提供持久详情，二者互补，不相互替代
- 原「只显示数量 + `skipped[0].reason`」的丢信息行为被本条取代

**R2-e｜边界（P0）**

- Given 0 个失败项
- When 上传完成
- Then **不显示面板**，也不写失败 toast（沿用现状：0 失败无提示）
- 云端拉取失败**不纳入** `lastParseIssues`（本次只管本地 zip 解析，云端另算，保持范围聚焦）
- 刷新页面后面板消失（会话态不保留）
- 上传成功模组入库、重复提示、进度条（reading / unzip / manifest / done）行为与现状一致；坏包隔离逻辑不变

---

## 三、关键决策与边界

### 1. R1 语义确认
「过滤到子模组」= 输入关键词后，文件夹单元的 children 只显示**命中该关键词的子模组**；空关键词时保持 v15 行为（显示全部子模组）。单元是否出现、单元标题、目录路径口径均不变，仅改 children 的内容。

### 2. R1 匹配口径与唯一判定源
children 过滤复用 `searchLibrary` 同一套字段口径（元数据 ∪ fileTree，大小写不敏感子串）。建议抽出统一判定函数（如 `matchesLibraryQuery(mod, normalizedQuery)`，复用 `matches` + `collectFileTreeStrings` 的字段集合）供 `searchLibrary` 与 `groupLibraryHits` 共用，杜绝两处口径漂移。实现上可将命中与父名退化统一收敛到 `searchLibrary` 产出 hits 的阶段，`groupLibraryHits` 的 children 改为从 hits 按 unitKey 取，而非 `safeMods.filter` 全部兄弟。

### 3. R1 统计口径
childCount / fileCount / totalSize 随过滤后的 children 重算，让统计反映当前可见结果；直接复用现有 `pushUnit` 求和，children 变更自动带动，无需新增计算。

### 4. R1 父名命中退化
父文件夹名命中但无子模组单独命中时，退化为「按父名命中、显示全部子模组」，避免空单元。判定用与子模组一致的归一化 query。

### 5. R1 云端不受影响
云端单元独立成单元，children 维持单条命中项，不套用本地子模组过滤；「拉取」与不可勾选规则不变。

### 6. 解析失败详情（R2）逐条结论
- **数据增强**：skipped 增加可选 `folderPath` / `path`，name 保留末级名，向后兼容；无 location 的失败留空。
- **状态位置**：放 `AppState` 会话内存字段 `lastParseIssues`（上传动作在 `useAppState` 内发生、需跨分段展示，放组件内会丢），不持久化。
- **清空**：下次上传开始 + 手动关闭，两条都做。
- **展示**：UploadZone 内 ProgressBar 下方的持久面板（可展开 / 可折叠 / 可关闭），逐条列「模组文件夹路径 + 文件路径 + 失败原因」。
- **toast**：保留但改为引导文案；面板才是详情载体。
- **边界**：0 失败不显示；云端拉取失败不纳入；刷新不保留。

### 7. 边界与回归
搜索页原有整体勾选 / 单勾 / 浏览 / 拉取 / 零网络 / 去打包按钮必须保留且行为不变；上传成功模组、重复提示、进度条行为不变；勾选唯一数据源仍是 `selectedPackIds`，不引入第二份勾选态；本地模组库平铺卡片不改；v12–v15 已验证逻辑一律不动。

---

## 四、待确认问题

> 能合理默认的均已给默认值，**均不阻塞开工**；如无异议按默认执行，无需逐项回复。

| # | 问题 | 默认值 | 阻塞程度 |
| --- | --- | --- | --- |
| Q1 | 父文件夹名命中是否要正式纳入 `searchLibrary` 的匹配字段（当前只匹配子模组字段，不含 groupPath） | 纳入为**退化分支**：仅当无子模组命中时才按父名命中返回整组，不改变正常命中优先级 | 低（建议知会架构师，按默认实现即可） |
| Q2 | 失败面板上传完成后默认展开还是默认收起 | 默认**展开**，让用户第一眼看到失败明细；可手动折叠 | 低 |
| Q3 | 失败项较多时（如 > 20 条）是否设展示上限 | 不设硬上限，全部列出、面板内可滚动；避免漏看 | 低 |
