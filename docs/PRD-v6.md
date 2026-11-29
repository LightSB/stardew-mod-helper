# 星露谷模组下载助手 — 增量 PRD（v6.0）

> 文档版本：v6.0（增量文档）　|　产品经理：许清楚（Xu）　|　基线：v5.0 PRD（R57–R64 已交付）
> 阅读约定：本文**只描述本次变更**，不重复 v1–v5 全文。标注规则：
> **【修复】**= 修掉现有缺陷；**【改造】**= 在已有能力上换实现 / 换语义 / 删展示；**【新增】**= 现有版本没有、本次从零做；**【交付】**= 工程配置 / 交付动作，非应用内功能。编号沿用 `R65` 起。
>
> ⚠️ **给架构师的四个重点预警**（用户反复强调，务必逐条落实，勿误判为打补丁）：
> 1. **manifest 全局识别是核心重构（R70，不是小补丁）**：抛弃「顶层文件夹 = 一个模组」的拆分逻辑，改为「以每个 `manifest.json` 所在文件夹为模组边界」；一个 zip 内多个 manifest 必须全部识别为多个模组并支持展开浏览。
> 2. **检测去第三态（R69）**：用户明确「不要提示什么无法检测了」；对外只保留「有新版本 vX / 已是最新版」两态，删除 `unknown` /「无法检测」/「N 网该模组暂无可下载文件」等所有第三态文案，降级也要温和、不误导、不出现禁用词。
> 3. **前置要精确且带 ID（R66）**：只显示「精确前置」——内置知识库命中或 Requirements BBCode 中明确带 N 网 ID 者；每条必须显示模组名 + ID 并可点开 N 网；普通说明文字一律不得当前置；同时删除 iOS 翻译按钮与 Requirements / Notes 区块展示。
> 4. **翻译贴合 Wiki 但不可编造（R71）**：只允许内置有把握的中文 Wiki 通用译名做术语校正；不确定的词保留通用机翻译法，**严禁编造不存在的 Wiki 译名**；术语表做成可维护数据文件。

---

## 1. 变更概述

**一句话**：修掉「打开后还得重新输入 Key 才校验」的启动遗漏，把下载页前置收敛为「精确清单 + 模组 ID」并移除 iOS 翻译 / Requirements / Notes，简化上传说明与 Toast 刷屏，重排本地模组卡片布局，把更新检测重写为版本对比两态，将 manifest 识别升级为「全局递归定位、一个 zip 拆多个子模组并展开浏览」的核心重构，叠加星露谷 Wiki 术语校正的翻译，并预置好 GitHub 私有仓库参数（用户后续自填 token）。

### 1.1 本次范围（用户一条长消息去重后 8 项，逐条全部覆盖）

| 变更 | 主题 | 类型 | 对应需求 | 用户原话要点 |
| --- | --- | --- | --- | --- |
| 修复 1 | 打开工具自动校验本机已存的 N 网 API Key | 【修复】 | R65 | "打开工具后自动校验本机已存的 n 网 api key，而不是打开之后还需要我重新输入 api key 才会校验" |
| 改造 2 | 下载页模组识别后：去掉 iOS 翻译 / Requirements / Notes，只显示精确前置 + 前置模组 ID | 【改造】 | R66 | "去掉 iOS 翻译和 requirements 和 notes，只显示模组所需前置，需要精确前置，不要加一些其他东西，并将所需前置的模组 ID 显示出来" |
| 改造 3 | 上传说明简化，去掉冗长识别说明与逐模组 Toast | 【改造】 | R67 | "去掉图一的那段识别说明，上传说明改为简要说明" |
| 修复 4 | LocalModCard：文件信息右移、翻译名称按钮下移、布局合理 | 【修复】 | R68 | "把文件大小文件数量改为在右侧空白地方显示"、"翻译名称那里要将模组名翻译更贴合星露谷…按钮尽量下移到让模组名显示的更全一点"、"页面布局要合理" |
| 修复 5 | "N 网该模组暂无可下载文件"原因 + 检测重写为版本对比两态 | 【修复】 | R69 | "n 网该模组暂无可下载文件是什么原因？应该检测后提示为已是最新版或有可下载文件才对吧？"、"用 manifest.json 版本号跟 N 网版本检查…不要提示什么无法检测了…修正好并实机测试好" |
| 修复 6 | manifest 识别不准：全局搜索 + 父文件夹多子模组一起显示并展开 | 【修复·核心重构】 | R70 | "应该全局搜索文件夹内的 manifest.json 判定其所在位置的整个文件夹为整个模组文件夹，模组父文件夹下有多个子文件夹模组可以一起显示在识别界面并提供展开选项" |
| 新增 7 | 翻译贴合星露谷（参考 Wiki） | 【新增】 | R71 | "翻译名称那里要将模组名翻译更贴合星露谷，可以参考星露谷 wiki" |
| 交付 8 | GitHub 私有仓库参数预置（主理人已建好，用户后续给 token） | 【交付】 | R72 | "先帮我建一个私有仓库，做好仓库名和分支跟根路径，最后我提供一个 token 给你之后就能同步" |

### 1.2 受影响的现有对象（供对照，不展开重写）

- **改造 / 删展示**：`ModCard.tsx`（去 iOS 翻译按钮、说明区翻译两态，R66）；`PrerequisiteList.tsx`（从 Requirements/Notes 区块改为精确前置 + ID 清单，R66）；`UploadZone.tsx`（简化说明、删 manifest 明细，R67）；`LocalModCard.tsx`（布局重排、去 unknown 文案行，R68/R69）。
- **修复 / 重构**：`useAppState.tsx`（新增启动一次性自动校验 effect、简化 `pushManifestToasts`，R65/R67）；`zipService.ts` 的 `parseModsZip` / `findManifestPath`（全局 manifest 定位 + 多模组拆分，R70，**核心重构**）；`updateService.ts` 的 `decideUpdateStatus` / `detectModUpdate` / `UPDATE_MESSAGES`（两态重写，R69）。
- **新增模块**：`src/data/sdvGlossary.ts`（星露谷术语对照表，R71）；翻译服务增加术语校正环节（R71）；精确前置解析纯函数（R66）；全局 manifest 定位结果结构（R70）。
- **配置 / 交付**：`config/index.ts` 的 `APP_CONFIG.github` 预置 owner/repo/branch/basePath，`workspaceReducer.ts` 的 `defaultGitHubSettings()` 引用这些默认值（R72）。
- **保持不动**：下载 Tab / 工作区主流程，`buildDownloadPlan` / `runPlanAndRecord` 的 v1 语义，Premium 降级策略，API Key 与 GitHub token 隐私铁律，**非 Premium 铁律（检测只读 `files.json`，绝不调 `download_link.json`）**，IndexedDB 持久化与 GitHub 同步机制本身（除 R72 默认值外），v5 已删历史 Tab 的状态（不复活）。

---

## 2. 变更需求池（R65 起）

> P0 = Must have（用户明确要求 / 必修缺陷 / 必做交付）　P1 = Should have　P2 = Nice to have

| 编号 | 需求 | 类型 | 优先级 | 验收要点 |
| --- | --- | --- | --- | --- |
| **R65** | 启动自动校验已存 API Key | 【修复】 | **P0** | 应用启动时若 localStorage 有非空 Key 则自动 `validate()` 一次，成功后 `keyStatus='valid'`、用户无需重输；空 Key 不弹"请先填写"Toast；失败 / 无网络静默降级为 invalid/error 并给对应文案、不打断使用；用一次性标记 + ref 避免与组件防抖重复触发与 effect 循环。 |
| **R66** | 精确前置清单 + 模组 ID（去 iOS 翻译 / Requirements / Notes） | 【改造】 | **P0** | 说明区去掉 iOS 翻译按钮（保留在线翻译 / 原文两态）；删除 Requirements / Notes 区块展示；只显示「精确前置」（知识库命中或 Requirements BBCode 中明确带 N 网 ID），每条显示"名称 · ID 1915"并可点开 N 网；无精确前置显示"该模组未标注明确前置"；普通说明文字不得当前置；解析为纯函数、可单测。 |
| **R67** | 上传说明简化 + 去逐模组 Toast | 【改造】 | P0 | 上传区只保留一句简要说明；删除大小阈值 / manifest 识别明细 / 未找到数量等冗长文案；删除或大幅简化 `pushManifestToasts`，不再逐模组弹"已识别 manifest"刷屏；进度反馈仍保留。 |
| **R68** | LocalModCard 布局重排 | 【修复】 | P0 | 文件信息（文件数 / 大小 / 目录）移到卡片右侧空白区；"翻译名称"按钮下移、不再与模组名同行抢宽；模组名完整显示（可换行 2 行、去 truncate 或加空间）；勾选框 / 名称 / 信息 / 翻译按钮 / 状态 chip / 操作按钮分区清晰，iOS 触控友好。 |
| **R69** | 更新检测重写为版本对比两态 | 【修复】 | **P0** | 依据 `manifest.Version` 与 `files.json` 最新文件 version 对比；只输出「有新版本 vX / 已是最新版」两态；删除 `unknown`、"无法检测"、"N 网该模组暂无可下载文件"等第三态文案；files 空 / 失败 / 无 modId 走温和降级且不出现禁用词、不误导；**实机测试通过**；只读 `files.json`、不调 `download_link.json`。 |
| **R70** | manifest 全局识别 + 多子模组拆分与展开 | 【修复·核心重构】 | **P0** | 全局递归搜索 zip 内所有 `manifest.json`（大小写不敏感、跳过 `__MACOSX`/`.DS_Store`/`._*`）；每个 manifest 所在文件夹 = 一个独立模组，fileTree = 其整个子树；一个 zip 多个 manifest → 全部识别为多个 LocalMod；提供父文件夹分组展开查看；保留 single-zip 兼容；不再用"顶层文件夹拆分"逻辑。 |
| **R71** | 翻译贴合星露谷 Wiki（术语校正） | 【新增】 | P0 | 内置星露谷术语对照表数据文件（en→zh，Wiki 通用译名）；在线翻译结果做术语校正替换；模组名称与说明翻译均受益；不确定的词保留通用译法，严禁编造 Wiki 译名；术语表可维护、便于扩充。 |
| **R72** | GitHub 私有仓库参数预置 | 【交付】 | **P0** | `APP_CONFIG.github` 预置 `defaultOwner='LightSB'`、`defaultRepo='stardew-mods-cloud'`、`defaultBranch='main'`、`defaultBasePath='mods/'`；配置面板 owner/repo/branch/basePath 预填，用户只需填 token 即可同步；token 由用户后续在应用内自配，不进代码 / 不进日志；仓库 `mods/` 根路径已建好。 |

> 说明：本次 8 项均为用户"全部明确要求"，故主体需求全为 P0。第 7 节的增强推荐为 P1/P2 建议，不进本次 P0。

---

## 3. 各变更详细说明与交互 / 视觉预期

### 3.1 R65【修复】打开工具自动校验本机已存的 API Key

**现状与根因（主理人已定位）**：`useAppState.tsx` 的启动 effect（约 L1540）只调用 `hydrateLibrary()`，从未对已存的 `storedKey` 调用 `validate()`；`createInitialState`（约 L182–L193）里 `keyMessage` 写着"密钥已保存在本机，将自动识别"，但 `keyStatus` 停在 `'unset'`，文案只是"承诺"却没有真正触发校验。用户只能重新输入 Key，组件防抖才发起校验。

**修复方案**：
- 在 `AppStoreProvider` 新增**一次性启动校验 effect**：读取 `storedKey`（即 localStorage 中的 Key，非空）且当前 `keyStatus === 'unset'` 时，调用一次 `validate()`（或抽一个专用 `validateSilent()`，见下）。
- **避免重复 / 循环**：`validate` 依赖 `state.apiKey`（useCallback），effect **不得把 `validate` 放进依赖数组**造成反复触发；用已有的 `hydratedOnceRef` 同款的一次性 ref（如 `autoValidatedOnceRef`）保证只跑一次；内部读 `stateRef.current` 取最新值判断。若用独立 `validateSilent`，其依赖需稳定（token/key 从 ref 或参数传入）。
- **静默语义**：启动自动校验**不弹"请先填写 API Key"**（空 Key 直接跳过、不调用）；校验中可复用 `checking` 态与"正在识别…"文案；成功后 `keyStatus='valid'` 并显示用户名 / Premium 状态（可保留成功 Toast 或改为安静的状态行更新，见 Q1）；失败 / 401 / 429 / 网络错误按现有 `formatError` 归一化文案静默设为 `invalid` / `error`，**不打断使用、不弹阻断式提示**。
- **与 R57 防抖去重**：`ApiKeyPanel` 的 700ms 防抖只在**用户实际输入 / 粘贴**时触发；启动自动校验是一次性补跑。二者不得对同一 Key 在短时间内重复请求——可在 `validate` 内保留"上次已校验 key"的去重判断，或让启动校验结果写入去重 ref。

**交互 / 视觉预期**：打开工具后，API Key 面板状态行直接从"密钥已保存在本机，将自动识别"过渡到"有效 · {用户名}"（或失败文案）；用户无需触碰输入框即可开始下载 / 检测。

### 3.2 R66【改造】下载页：精确前置清单 + 模组 ID，去掉 iOS 翻译 / Requirements / Notes

**现状**：`ModCard.tsx` 说明区有"在线翻译 / 原文 / iOS 翻译"三态 chip（约 L149–L201）；标签行有"需前置 N 项"（约 L212）；底部 `<PrerequisiteList info={mod.requirementsInfo} />` 渲染 Requirements / Notes 双区块（`utils/requirements.ts` 的 BBCode 解析结果）。`modParser.ts` 的 `detectPrerequisites()` 仍保留但已不用于展示。

**改造要点**：

**(a) 说明区去 iOS 翻译**
- 删除 `ModCard.tsx` 中"iOS 翻译"按钮、`handleIosTranslate`、`iosHint` 相关状态与提示文案。
- **保留"在线翻译"与"原文"两态**（简洁翻译入口）；在线翻译结果本次叠加 R71 术语校正。在线失败时降级为"保留原文 + Toast 提示"，不再引导 iOS 翻译（因该入口已移除，见 Q2）。
- 说明区滚动能力（`max-h` + `overflow-y-auto`）保持不变。

**(b) 删除 Requirements / Notes 区块展示**
- `PrerequisiteList.tsx` 不再渲染 Requirements 段落文本与 Notes 段落；其标题 chip、展开收起中的 Notes 区块全部移除。
- `utils/requirements.ts` 的 `extractNotes` / `NotesItem` 在下载页不再用于展示（是否保留函数供其他用途见 Q3）；`ParsedMod.requirementsInfo.notes` 不再被 UI 消费。
- 标签行"需前置 N 项"的计数来源同步改为"精确前置"数量（见下），不再用 `requirementsInfo.requirements.length`。

**(c) 精确前置的定义与解析（核心）**
- **数据源**：内置精确前置知识库（`src/data/prerequisites.ts` 的 `PREREQUISITE_DB`，含 SMAPI 2400、Content Patcher 1915、GMCM 5098、SpaceCore 1349、Farm Type Manager 1924、Json Assets 2616、SVE 3758 等可信 ID）**与** `Mod.description` BBCode 中 Requirements 段落里明确出现的 N 网 modId（复用 `extractModIdsFromText`）**交叉匹配**。
- **命中规则（严格、精确）**：
  1. 从 Requirements 段落文本中提取 N 网 modId（`nexusmods.com/stardewvalley/mods/<id>` 或 `[url=...]` 中的 ID）；每个 ID 即一条精确前置，名称优先取知识库中该 ID 对应的 `name`，未命中知识库则显示"模组 {id}"。
  2. 对 Requirements 段落纯文本，用知识库条目的 `name` / `aliases` 做**严格匹配**（英文按词边界、别名完整匹配），命中且该条目 `modId` 非空者，补为精确前置。
  3. **不再无条件注入 SMAPI 基线**：仅当 Requirements 文本明确提到 SMAPI（或含其 ID 2400）时才显示，避免"加其他东西"（见 Q4）。
  4. 去重按 `modId` 保序；`modId: null` 的名称型知识库条目（如 Custom Music）**不作为精确前置展示**，因其无 ID、不满足"显示模组 ID"要求（见 Q5）。
  5. **普通说明文字不当前置**：Requirements 段落之外的正文、含糊措辞（如"需要一点时间"）一律不进入前置清单。
- 建议新增纯函数（放 `utils/requirements.ts` 或新建 `utils/precisePrerequisites.ts`）：`extractPrecisePrerequisites(description, db): PrecisePrerequisite[]`，无副作用、可被单测覆盖。

**(d) 每条前置显示 ID + 可点击**
- `PrerequisiteList.tsx` 改为渲染「所需前置 · N 项」清单：每条一行，格式 **"Content Patcher · ID 1915"**（名称 + ID chip），整条或 ID 部分为可点击链接跳 `apiPath.modPage(id)`（N 网模组页）；有知识库 `note` 的可作次要小字（可选，避免噪声）。
- **无精确前置**时显示一行轻量提示："该模组未标注明确前置"。

**视觉预期**：卡片底部前置区块更短、更干净——只有带 ID 的精确前置条目，无 Notes、无来源 chip、无冗长文本；沿用浅色田园风 chip 与 44px 触控区。

### 3.3 R67【改造】上传说明简化 + 去逐模组 Toast

**现状**：`UploadZone.tsx` 底部有一大段说明（约 L111–113：">100MB 提示 / >300MB 确认 / IndexedDB / 同步到云端"）以及"已识别 manifest：…逐模组列表"（L114–125）和"N 个模组未找到 manifest.json…"（L126–130）；`useAppState.tsx` 的 `pushManifestToasts`（L145–162）对每个已识别模组弹一条"已识别 manifest：…"Toast，并在缺失时再弹一条——多模组时严重刷屏。

**改造要点**：
- **上传说明改为简要**：`UploadZone.tsx` 保留一句简明文案，如"上传把 Mods 文件夹所有模组文件夹一起压缩的 zip，工具会自动识别每个模组"。删除大小阈值明细（100MB / 300MB）与 IndexedDB / 云端长解释（大小超限预警仍由 `ProgressBar` 与上传流程内部处理，只是不再在这段文字里长篇描述，见 Q6）。
- **删除识别明细区**：移除"已识别 manifest：逐模组拼接"与"N 个模组未找到 manifest.json"两段 `<p>` 展示。
- **简化 `pushManifestToasts`**：删除逐模组 `pushToast`，改为**至多一条汇总 Toast**，如"已识别 N 个模组"（失败 / 缺失时可在同一条里用一句带过，如"已识别 N 个模组，M 个未找到 manifest"）；或直接不弹 Toast、仅靠进度条与模组库列表反馈（推荐，见 Q7）。
- **保留**：上传 / 解压进度、损坏 zip 的错误 Toast（这是错误而非识别明细，保留）。

**视觉预期**：上传卡片简洁——标题 + 一句说明 + 上传按钮 + 进度条；识别结果直接体现在下方模组库列表，不再有长文字块与 Toast 轰炸。

### 3.4 R68【修复】LocalModCard 布局重排

**现状**：`LocalModCard.tsx` 顶部为一行 `flex`（约 L80–L127）：勾选框 + 模组名按钮（内含"📁 名称"、译文、`X 个文件 · 大小 · 目录 XXX` 信息行）+ "翻译名称"按钮同行右侧。模组名用 `truncate` 单行截断，长名显示不全；翻译按钮抢占横向空间；文件信息挤在模组名下方，而卡片右侧留白。

**改造要点（分区清晰、移动端友好）**：
- **a) 文件信息右移**：把"X 个文件 · 大小 · 目录 XXX"从模组名按钮内移出，放到**卡片右侧空白区**（与模组名同一水平带的右侧），左对齐名称、右对齐信息（窄屏可折行到下一行，右对齐或左对齐均可，见 Q8）。
- **b) 翻译名称按钮下移**：将"翻译名称"按钮从模组名同行移到**模组名下方**的独立操作区（与译文切换、「复制名称」等在一起），不再与模组名抢宽度。
- **c) 模组名完整显示**：去掉 / 放宽 `truncate`，允许长名**换行显示最多 2 行**（`line-clamp-2` 语义），给名称足够横向空间；译文态下"原名："提示同样不截断。
- **d) 分区**：建议自上而下——
  1. 顶行：勾选框 ｜ 模组名（可 2 行）｜ 右侧文件信息；
  2. 次行：翻译名称 / 原文切换按钮（含失败时的复制名称 + iOS 引导，但注意 R71 术语校正叠加）；
  3. 状态行：更新状态 chip、同步状态 chip、检测中指示（R69 后无 unknown chip）；
  4. 操作行：更新检测 / 打开 N 网 / 移除。
- 所有按钮保持 ≥44px 触控区；沿用浅色田园风。

> 注：R68 里"翻译更贴合星露谷"的语义由 **R71** 承担（术语校正），本条只负责按钮位置与名称显示空间。

### 3.5 R69【修复】更新检测重写为版本对比两态（核心，去第三态）

**现状与根因（主理人已定位）**：`updateService.ts` 的 `UPDATE_MESSAGES.noFiles='N 网该模组暂无可下载文件'`（约 L10）、`noManifest='缺少 manifest 或更新键，无法检测'`（约 L12）；`decideUpdateStatus` 在 `latest` 为空时返回 `unknown` + `noFiles`（约 L111–117）；`detectModUpdate` 在 `successes` 为空时返回 `unknown`（约 L196–203）；`LocalModCard` 的 `statusMeta.unknown.label='无法检测'`（约 L13）且渲染 `checkError` 说明行。用户在卡片上看到"N 网该模组暂无可下载文件"兜底文案——本质是部分模组（如 [AT]/[CP] 汉化补丁）的 `files.json` 结构特殊或 modId / 版本比对异常，被压成笼统第三态。

**改造方案（核心重写）**：

**(a) 检测依据明确**
- 以本地 / 云端模组的 `manifest.Version` 与 N 网对应模组（由 `nexusModIds` 定位）的 `files.json` 最新文件 `version` 做**版本号对比**（复用 `compareVersions`，语义化逐段比较）。
- `pickLatestFile` 回退链（primary → Main/Update 分类 + 时间 → 首项）保持，确保能拿到最新文件版本。

**(b) 两态输出**
- 有新版本（本地版本 < 线上版本）→ **`有新版本 v{线上版本}`**；
- 无新版本（相等或本地更高）→ **`已是最新版`**。
- **删除 `unknown` 状态与所有第三态文案**：`UPDATE_MESSAGES.noFiles` / `noManifest` 不再作为 UI 文案；`LocalModCard` 的 `statusMeta` 去掉 `unknown`；删除 unknown 的 `checkError` 说明行；删除"无法检测"字样。

**(c) 温和降级（不误导、不出现禁用词）**
- `files.json` 返回空 / 请求失败 / 无 modId / 无 manifest 时，**不再显示"无法检测"**，改用两态之一 + 可选轻量注记（推荐主理人倾向）：
  - 无 modId / 无有效 UpdateKeys → 显示**"已是最新版（未获取到线上版本）"**，避免误导用户以为已核对；
  - files 空 / 网络失败 → 显示**"已是最新版（暂未获取到线上版本，稍后可重新检测）"**；
  - 两态 `status` 只保留 `latest` / `outdated`，降级信息放独立可选字段（如 `note` / `degraded`），不新增第三态枚举（见 Q9）。
- **绝不出现**："无法检测"、"N 网该模组暂无可下载文件"、"缺少 manifest 或更新键，无法检测"等字样。

**(d) 实机测试要求（用户强调"修正好并实机测试好"）**
- QA 需用**真实结构的 mock**（`files.json` / `manifest.json` 真实样例，含汉化补丁 [AT]/[CP] 系列结构）做**集成测试**，覆盖：
  1. manifest 版本低于线上 → "有新版本 vX"；
  2. 版本等于 / 高于线上 → "已是最新版"；
  3. files 空 / 网络失败 / 无 modId → 合理温和降级文案，且无禁用词；
  4. 回归：检测过程**未调用 `download_link.json`**（非 Premium 铁律）。
- 主理人已实测 Nexus API v1 CORS 开放、`files.json` 结构正常，测试可基于真实响应样例。

**视觉预期**：卡片状态 chip 只有绿色"已是最新版"与橙色"有新版本 vX"两种；outdated 时"查看新版本"按钮跳 N 网；无灰色"无法检测"chip 与灰底说明行。

### 3.6 R70【修复·核心重构】manifest 全局识别 + 多子模组拆分与展开

**现状与根因（主理人已定位）**：`zipService.ts` 的 `parseModsZip`（约 L70–L195）在 `folder-zip` 模式按「顶层文件夹 = 一个模组」拆分（`folders` set 取每段第一个 `segments[0]`，约 L90–L118）；`findManifestPath`（约 L214–L261）用 BFS、限深 3 层、只取**第一个** manifest。一个父文件夹下有多个子文件夹模组时，整个顶层被当成一个模组，子模组丢失。v5 的 R60 只是"限深递归找第一个"，无法解决多子模组。

**这是本次核心重构，不是补丁**。改造方案：

**(a) 全局递归搜索**
- 解压后对 zip 内**全部非系统条目**做全局扫描，找出所有 `manifest.json`（大小写不敏感；跳过 `__MACOSX` / `.DS_Store` / `._*` 等系统项）。
- 不再用"顶层文件夹拆分"决定模组边界。

**(b) 以 manifest 所在文件夹为模组边界**
- 每个 `manifest.json` **所在的文件夹即判定为一个独立模组**；该模组的 `fileTree` = 该文件夹下的**整个子树**（含该文件夹内所有子文件夹 / 文件）。
- `rootFolder` 取该文件夹名（相对 zip 内的末级文件夹名，或相对根的完整路径——落点见 Q10；与打包 / 云端目录名规则保持一致）。
- `name` / `version` / `author` / `updateKeys` / `uniqueId` 从该 `manifest.json` 解析（复用 `parseManifestObject` / `extractManifest` 语义）。
- **父子 manifest 去重归属**：若某父文件夹与其子文件夹都有 manifest，则子文件夹各自的模组优先，父模组 `fileTree` 需排除已被子模组认领的子树，避免同一文件被计入两个模组（见 Q11）。

**(c) 一个 zip 多个 manifest → 多个 LocalMod**
- 所有命中的 manifest 全部生成 `LocalMod`，一起加入模组库 / 识别界面；`ModParseOutcome` 增加分组信息（父文件夹 → 子模组 id 列表），供展开 UI 使用。

**(d) 提供"展开选项"**
- 在识别 / 模组库界面，若同一父文件夹下识别出多个子模组，**分组显示父文件夹，提供展开 / 收起**列出子模组（复用现有 `LibrarySearch` / `LocalModLibrary` 卡片列表承载，如一个"父文件夹"分组头 + 展开后的子模组卡片，见 Q12）。
- 展开状态为 UI 局部 / `AppState` 轻量字段（不写回模组数据）。

**(e) single-zip 兼容**
- 单个模组 zip（manifest 在根或浅层，或只有一层同名外壳）仍识别为 **1 个模组**；全局搜索天然覆盖该场景（只找到一个 manifest），无需单独特殊拆分。

**(f) 保持**
- 失败隔离（坏包 / 加密包进 `skipped`）、去重提示（`uniqueId` / 名称）、打包 `packTreeToZip` 与文件树模型（`FSTreeNode`）不变；只读不改用户文件。

**视觉预期**：上传一个含多个子模组文件夹的 zip 后，模组库出现一个父文件夹分组，展开可见多个子模组卡片，每张带名称 / 版本 / 文件数 / 更新状态；R67 后不再有逐模组 Toast 刷屏。

### 3.7 R71【新增】翻译贴合星露谷（参考中文 Wiki）

**现状**：`translationService.ts` 走 MyMemory 在线翻译、`LocalModCard` / `ModCard` 直接展示机翻结果；星露谷专有名词常被误译（如 Junimo 被译成"朱尼摩"等）。

**改造方案**：
- **新增数据文件** `src/data/sdvGlossary.ts`：星露谷术语对照表（en → zh），只收录**有把握的中文 Wiki 通用译名**，例如（以最终核实为准）：
  - Junimo → 祝尼魔；Sprinkler → 洒水器；Fish Pond → 鱼塘；Seasonal → 季节；Content Patcher → 内容修补器（或按 Wiki 保留英文，见 Q13）等。
  - 每条建议结构 `{ en, zh, note? }`；对不确定译名**不录入**，保留通用译法。
- **术语校正环节**（在 `translationService` 内、`translateText` 产出译文后执行）：
  - 推荐方案：**翻译前对专有名词做保护**——把命中的英文专名替换为稳定占位符，翻译后还原为 Wiki 译名；同时可辅以**常见误译的后处理替换表**（如把机翻的"朱尼摩/朱尼莫"统一为"祝尼魔"）。
  - 校正对**模组名称与说明文本**均生效（R66 保留的在线翻译、R68 的翻译名称共用同一服务）。
  - 校正为**纯函数**、可被单测覆盖；术语表与校正逻辑分离，便于扩充。
- **强约束**：不编造 Wiki 译名；对拿不准的词保留通用机翻译法；不外发任何额外数据（仍只外发文本）。
- **可维护性**：术语表作为独立数据文件，后续版本只增改数据、不动翻译流程。

**视觉预期**：翻译后的名称 / 说明中，星露谷专有名词呈现为中文 Wiki 通用译名，读者一眼能懂；不会因生造译名产生困惑。

### 3.8 R72【交付】GitHub 私有仓库参数预置

**主理人已完成**：创建私有仓库 `LightSB/stardew-mods-cloud`，默认分支 `main`，模组根路径 `mods/`（已建 `mods/.gitkeep`）。

**改造方案**：
- `config/index.ts` 的 `APP_CONFIG.github` 增加 / 明确：`defaultOwner: 'LightSB'`、`defaultRepo: 'stardew-mods-cloud'`、`defaultBranch: 'main'`、`defaultBasePath: 'mods/'`（后两项现有，补齐前两项）。
- `workspaceReducer.ts` 的 `defaultGitHubSettings()` 改为引用这些默认值填充 `owner` / `repo` / `branch` / `basePath`；`GitHubSetupGuide` / 配置面板相应字段**预填**，用户打开只需输入 token 并"测试连接"即可同步。
- **token 由用户后续在应用内自行配置**：不写入任何源码 / 配置默认值，不进日志、不进 Toast 详情、不进 IndexedDB（沿用 v4 铁律，仅 localStorage）。
- PRD 记为**交付要求 + 配置变更**：架构师只需改默认值来源，无需新建应用内功能；同步机制本身不变。

---

## 4. 关键流程（Mermaid）

### 4.1 流程①：启动 → 自动校验已存 Key（R65）

```mermaid
flowchart TD
    A[打开工具 AppStoreProvider 挂载] --> B{localStorage 有非空 API Key?}
    B -- 否 --> Z[跳过, keyStatus 保持 unset]
    B -- 是 --> C{keyStatus === unset 且 autoValidatedOnce 未跑?}
    C -- 否 --> Z
    C -- 是 --> D[标记 autoValidatedOnce=true, 静默调用 validate]
    D --> E{validate.json 结果}
    E -- valid --> F[keyStatus=valid, 显示 有效/用户名, 无需重输]
    E -- invalid/401/网络 --> G[静默设 invalid/error + formatError 文案, 不弹 请先填写, 不阻断]
    F & G --> H[用户直接使用下载/工作区, 组件防抖不重复请求]
```

### 4.2 流程②：上传 zip → 全局找 manifest → 拆多模组 → 展开浏览（R70 / R67）

```mermaid
flowchart TD
    A[上传 folder-zip] --> B[JSZip 解压, 过滤系统项]
    B --> C[全局递归搜索所有 manifest.json 大小写不敏感]
    C --> D{找到 manifest 数量}
    D -- 1 个 --> E[该文件夹整棵子树 = 1 个 LocalMod, single-zip 兼容]
    D -- 多个 --> F[每个 manifest 所在文件夹 = 1 个 LocalMod]
    F --> F1[fileTree = 该文件夹整个子树, 父子重叠时子模组优先]
    F1 --> F2[按 modId 去重, 记录父文件夹分组]
    E & F2 --> G[加入模组库, 至多一条汇总反馈 no 逐模组Toast]
    G --> H{同一父文件夹下多个子模组?}
    H -- 是 --> I[分组显示父文件夹, 提供展开/收起]
    H -- 否 --> J[普通卡片列表]
    I --> K[展开列出子模组卡片, 可浏览/勾选/检测/打包]
```

### 4.3 流程③：检测 → 版本对比 → 两态文案（R69）

```mermaid
flowchart TD
    A[点 更新检测] --> B[取 manifest.Version]
    B --> C[由 nexusModIds 调 files.json, pickLatestFile 取最新文件 version]
    C --> D{拿得到线上版本?}
    D -- 是 --> E[compareVersions 本地 vs 线上]
    E -- 本地<线上 --> F[有新版本 vX]
    E -- 本地>=线上 --> G[已是最新版]
    D -- 否 files空/失败/无modId --> H[温和降级: 已是最新版 未获取到线上版本, 无禁用词]
    F & G & H --> I[仅两态 chip, 不出现 无法检测/暂无可下载文件]
    I --> J[全程只读 files.json, 绝不调 download_link.json]
```

### 4.4 流程④：下载页识别模组 → 精确前置 + ID（R66）

```mermaid
flowchart TD
    A[拉取 meta + files, buildParsedMod] --> B[说明区保留 在线翻译/原文 两态, 去 iOS 翻译]
    A --> C[解析 description Requirements 段落]
    C --> D1[提取段落内明确 N网 modId]
    C --> D2[知识库 name/aliases 严格匹配, 仅取有ID条目]
    D1 & D2 --> E[按 modId 去重保序 = 精确前置]
    E --> F{有精确前置?}
    F -- 是 --> G[渲染 名称 · ID 条目, 可点开 N网页面]
    F -- 否 --> H[显示 该模组未标注明确前置]
    G & H --> I[不再显示 Requirements/Notes 区块与来源 chip]
```

### 4.5 流程⑤：翻译名称 → 术语校正贴合 Wiki（R71）

```mermaid
flowchart TD
    A[LocalModCard/ModCard 触发在线翻译] --> B[translationService 分段翻译文本]
    B --> C[应用星露谷术语校正: 专名保护/占位 + 误译后处理]
    C --> D{命中 sdvGlossary 条目?}
    D -- 是 --> E[替换为 Wiki 通用译名, 如 祝尼魔/洒水器/鱼塘]
    D -- 否 --> F[保留通用机翻译法, 不编造译名]
    E & F --> G[展示校正后译文, 可切回原文]
    G --> H[术语表为独立可维护数据文件, 校正为纯函数可单测]
```

---

## 5. 数据结构预期（字段契约，非 TS 代码）

> 以下为架构师实现时的字段契约建议；命名可按项目风格微调，但语义与关系需保持一致。

### 5.1 精确前置条目（`PrecisePrerequisite`，R66）

| 字段 | 说明 |
| --- | --- |
| `modId` | N 网模组 ID（必须是可信数字 ID；无 ID 的名称型条目不作为精确前置） |
| `name` | 展示名称：优先取知识库中该 ID 的 `name`，未命中显示"模组 {id}" |
| `url` | N 网模组页 `apiPath.modPage(modId)`，供点击 |
| `note` | 可选：知识库备注（简短，避免噪声） |
| `source` | 语义标注：`knowledge` / `requirement-id`（仅内部 / 调试，不渲染来源 chip） |

- `extractPrecisePrerequisites(description, db): PrecisePrerequisite[]` 为纯函数，输入 BBCode 描述 + 知识库，输出去重保序清单；无精确前置返回 `[]`。
- 复用现有 `src/data/prerequisites.ts` 的 `PREREQUISITE_DB`（ID 可信），不再无条件注入 `isBaseline` 条目。

### 5.2 manifest 全局定位结果（`ManifestLocation` / `ModParseOutcome` 扩展，R70）

| 结构 | 字段 | 说明 |
| --- | --- | --- |
| `ManifestLocation` | `manifestPath` | zip 内该 `manifest.json` 的完整路径（大小写原样） |
| | `folderPath` | 该 manifest 所在文件夹的相对路径（模组根） |
| | `rootFolder` | 末级文件夹名（用于 `LocalMod.rootFolder` 与打包 / 云端目录名） |
| | `manifest` | 解析后的 `Manifest`（Name/Author/Version/UpdateKeys/UniqueID…） |
- `ModParseOutcome` 新增（供多子模组展开）：
  - `groups`: 数组，每项 `{ parentPath, childModIds: string[] }`——父文件夹路径与其下识别出的子模组 id 列表；`childModIds` 长度 > 1 时 UI 提供展开。
  - 现有 `mods` / `skipped` / `duplicateNames` / `recognizedFolders` 保留；`recognizedFolders` 语义可调整为"识别到的模组根文件夹列表"。
- 每个由 manifest 定位生成的 `LocalMod`：`fileTree` = 该文件夹整棵子树；`manifestFoundPath` / `manifestDepth` 沿用现有字段；父子重叠时子模组先认领，父模组剔除子树。

### 5.3 星露谷术语表（`sdvGlossary.ts`，R71）

| 字段 | 说明 |
| --- | --- |
| `en` | 英文原词（专有名词，大小写按 Wiki 常见写法） |
| `zh` | 中文 Wiki 通用译名（只收录有把握者） |
| `note` | 可选：语境 / 备注（如"按 Wiki 保留英文"的处理说明） |

- 导出 `SDV_GLOSSARY: SdvGlossaryEntry[]`（可维护数据文件）。
- 校正函数 `applySdvGlossary(text: string): string` 为纯函数；推荐配合"翻译前占位保护 + 翻译后误译替换"两步；校正前后的分段拼接逻辑不变。

### 5.4 检测两态结果（`UpdateDetectionResultV2`，R69）

| 字段 | 说明 |
| --- | --- |
| `state` | 仅 `'latest' \| 'outdated'` 两值（删除 `unknown`） |
| `version` | 线上最新文件版本（`outdated` 时用于"有新版本 vX"；`latest` 可空） |
| `label` | UI 文案：`'已是最新版'` / `'有新版本 vX'` |
| `note` | 可选轻量降级注记：如"未获取到线上版本"、"暂未获取到线上版本，稍后可重新检测"——**不得含禁用词** |
| `degraded` | 可选布尔：标记本次是否走了降级（files 空 / 失败 / 无 modId），便于 UI 决定是否显示 `note` |
| `lastCheckedAt` | 检测时间 ISO（写入 `LocalMod.lastCheckedAt` 与缓存） |

- `UPDATE_MESSAGES.noFiles` / `noManifest` 删除或改造成上述 `note` 的温和文案；`LocalMod.updateStatus` 类型收敛为 `'latest' | 'outdated'`（见 Q9：是否保留类型别名兼容其他引用，以 `tsc` 通过为准）。

### 5.5 云端仓库配置字段（R72）

| 字段 | 来源 | 说明 |
| --- | --- | --- |
| `defaultOwner` | `APP_CONFIG.github` | `'LightSB'`，预填到面板 `owner` |
| `defaultRepo` | `APP_CONFIG.github` | `'stardew-mods-cloud'`，预填到面板 `repo` |
| `defaultBranch` | `APP_CONFIG.github` | `'main'`（现有） |
| `defaultBasePath` | `APP_CONFIG.github` | `'mods/'`（现有） |
- `defaultGitHubSettings()` 用以上默认值初始化 `GitHubSettings.owner/repo/branch/basePath`；`token` 不含默认值、仅在运行时读取 localStorage；`status` 初始 `'unconfigured'`，用户填 token 并测试连接后置 `'connected'`。

---

## 6. 隐私、性能与平台约束

### 6.1 隐私（强约束，延续铁律）
- **API Key / GitHub token 不外传、不进日志 / Toast 详情 / 元数据 / 埋点**：启动自动校验只把 Key 发往 Nexus 官方 `validate.json`（响应头 `apikey`）；token 仅随 GitHub 请求发往 GitHub，且由用户自配、只存 localStorage。
- **翻译只外发文本**：R71 术语校正为**本地纯函数**，不增加任何外发数据；仍只把名称 / 说明文本发往已配置的可审计端点。
- **模组文件不外传**：R70 全局识别、R69 检测、打包全部在浏览器本地；同步仍仅在用户主动点时发往其私有仓库。
- **非 Premium 铁律**：R69 检测只读 `files.json`，**绝不调用 `download_link.json`**；下载降级策略不变。

### 6.2 性能与约束
- **全局 manifest 搜索开销**：R70 对 zip 全量条目扫描并逐个读取 manifest，需限制：跳过系统项、manifest 读取失败快速跳过（失败隔离）；大 zip（数百模组）注意内存，沿用上传大小阈值提示与进度反馈。
- **父子模组去重**：R70 父子 manifest 重叠时避免文件重复计入，防止 `fileCount` / `totalSize` 虚高与打包重复。
- **启动校验时机**：R65 一次性 effect，避免与组件防抖重复请求造成 429；用 ref 保证幂等。
- **术语校正性能**：R71 校正为 O(术语数) 的本地替换，注意大小写与词边界、避免误替换子串（如 Seasonal 与 Season）；术语表规模可控。
- **回归底线**：下载 Tab / 工作区主流程零回归；`buildDownloadPlan` / `runPlanAndRecord` 语义不变；v5 已删历史 Tab 不复活。

### 6.3 平台约束
- iOS Safari 上传到主屏幕 PWA 形态不变；触控区 ≥44px、安全区保留（R68 布局重排需复核）。
- 实机测试（R69）基于真实结构 mock；Nexus API v1 CORS 开放（主理人已实测）。
- `tsc` / `build` 必须通过（R69 Delete unknown、R66 删 Notes 消费、R70 数据结构变更均需清零幽灵引用）。

---

## 7. 增强功能推荐（用户多次邀请，P1/P2 建议，不进本次 P0）

| # | 增强建议 | 价值 |
| --- | --- | --- |
| A1 | **精确前置一键下载** | R66 解析出的带 ID 前置提供"一键下载前置"入口，复用下载流程，真正"一次装齐"，呼应 v1 G2 智能决策。 |
| A2 | **多子模组分组的批量操作** | R70 父文件夹展开后支持"全选该组子模组打包"，父下多模组场景一次勾选，减少逐卡操作。 |
| A3 | **检测降级的可重试提示** | R69 降级态（`degraded`）提供轻量"重新检测"按钮与上次检测时间，用户可手动刷新而不误判为已核对。 |
| A4 | **术语表可视化管理 / 导入** | R71 术语表从硬编码数据文件升级为可导入（如 JSON），资深玩家可贡献 Wiki 译名，扩大覆盖又不必发版。 |
| A5 | **翻译内存缓存复用（含术语校正后文本）** | 同一名称 / 说明只在首次翻译 + 校正，切卡返回秒显，省配额、体验更顺（仅内存、不持久化）。 |

---

## 8. 验收清单（本次新增）

**启动自动校验（R65）**
- [ ] 本机已存非空 Key 时，打开工具自动校验一次并置 `keyStatus='valid'`，无需重新输入。
- [ ] 空 Key 不请求、不弹"请先填写"；失败 / 401 / 429 / 网络错误静默降级为 invalid/error 且有文案，不阻断使用。
- [ ] 一次性 effect 不因 `validate` 依赖变化重复触发；与 `ApiKeyPanel` 防抖不重复请求同一 Key。

**精确前置（R66）**
- [ ] 说明区无 iOS 翻译按钮，仅"在线翻译 / 原文"两态；在线翻译叠加术语校正。
- [ ] Requirements / Notes 区块不再展示；无来源 chip、无冗长文本。
- [ ] 只显示精确前置（知识库 ID 命中或 Requirements 中明确 N 网 ID），每条"名称 · ID"可点开 N 网。
- [ ] 普通说明文字 / `modId: null` 名称型条目 / 无条件 SMAPI 基线均不出现；无前置显示"该模组未标注明确前置"。
- [ ] 解析为纯函数、有单测覆盖。

**上传简化（R67）**
- [ ] 上传区只有一句简要说明，无大小阈值 / manifest 明细 / 未找到数量长文案。
- [ ] 不再逐模组弹"已识别 manifest"Toast；至多一条汇总反馈（或不弹）；进度条与错误 Toast 保留。

**LocalModCard 布局（R68）**
- [ ] 文件信息在卡片右侧空白区；翻译名称按钮在名称下方独立行。
- [ ] 模组名完整显示（可 2 行、不截断）；勾选 / 名称 / 信息 / 翻译 / 状态 / 操作分区清晰。
- [ ] 触控区 ≥44px、iOS 安全区未破坏。

**检测两态（R69）**
- [ ] 只输出"有新版本 vX / 已是最新版"两态；全局无"无法检测"、"N 网该模组暂无可下载文件"、"缺少 manifest 或更新键"字样。
- [ ] files 空 / 失败 / 无 modId 走温和降级文案，不误导、无禁用词。
- [ ] **实机测试通过**：真实结构 mock 下，版本低→有新版本、相等/更高→已是最新版、files 空/网络失败→合理降级。
- [ ] 检测全程未调用 `download_link.json`（非 Premium 铁律）。

**manifest 全局识别（R70，核心重构）**
- [ ] 全局递归找到 zip 内所有 `manifest.json`（大小写不敏感、跳过系统项）。
- [ ] 每个 manifest 所在文件夹 = 一个独立模组，`fileTree` 为该文件夹整棵子树，字段从该 manifest 解析。
- [ ] 一个 zip 多个 manifest → 多个 LocalMod 一起加入库；父文件夹分组可展开查看子模组。
- [ ] single-zip 仍识别为 1 个模组；父子 manifest 重叠不重复计入文件。
- [ ] 打包 / IndexedDB / 云端同步未回归。

**翻译术语（R71）**
- [ ] `src/data/sdvGlossary.ts` 存在且只含把握的 Wiki 译名；名称与说明翻译均经术语校正。
- [ ] 校正后专名呈 Wiki 通用译名；不确定词保留通用译法，无编造译名。
- [ ] 校正为纯函数、有单测覆盖；只外发文本、无额外数据外发。

**GitHub 预置（R72）**
- [ ] `APP_CONFIG.github` 含四个默认值；配置面板 owner/repo/branch/basePath 预填，用户仅需填 token。
- [ ] token 不进代码 / 日志 / 元数据；仓库 `LightSB/stardew-mods-cloud`（`main`、`mods/`）可用于同步。

**全局回归**
- [ ] `npm run build` / `tsc` 通过，无悬空引用；下载 / 工作区主流程零回归；历史 Tab 未复活；Premium 降级与隐私铁律延续。

---

## 9. 待确认问题（含推荐）

| # | 问题 | 我的推荐 |
| --- | --- | --- |
| **Q1** | 启动自动校验成功后是否弹成功 Toast？ | 推荐**不弹 Toast、只更新状态行**（启动期弹窗打扰）；失败也静默更新文案，仅在用户主动再次校验时按现有逻辑反馈。 |
| **Q2** | R66 去掉 iOS 翻译入口后，在线翻译失败的降级如何处理？ | 推荐**保留原文 + 一行轻量 Toast**（"在线翻译暂不可用，请稍后重试"），不再引导 iOS 翻译（入口已删）；如需备选可复用 v5 的复制能力但不在本次强求。 |
| **Q3** | `extractNotes` / `NotesItem` / `requirementsInfo.notes` 是否删除？ | 推荐**保留数据 / 函数但 UI 不再消费**（最小变更、避免连带下载历史导出等引用报错）；确认无引用后可收敛，以 `tsc` 通过为准。 |
| **Q4** | SMAPI 基线是否仍无条件显示在精确前置？ | 推荐**不无条件显示**（用户要"不要加其他东西"）；仅当 Requirements 明确提到 SMAPI / 含 ID 2400 时才作为精确前置出现。 |
| **Q5** | `modId: null` 的名称型知识库条目是否显示？ | 推荐**不显示**（无 ID 不满足"显示模组 ID"的要求）；若用户希望保留，可作为无链接的纯文本另设"可能相关"区，但那违背"精确"语义，故默认不显示。 |
| **Q6** | 上传区大小阈值提示是否完全删除？ | 推荐**从静态说明里删除**，但保留上传流程中真正的超大文件预警（阈值触发时才出现），兼顾简洁与安全。 |
| **Q7** | `pushManifestToasts` 是改成一条汇总还是直接不弹？ | 推荐**直接不弹 Toast**，识别结果以模组库列表为准；仅在"一个都没识别到"时给一条友好提示。 |
| **Q8** | R68 窄屏下文件信息如何排布？ | 推荐宽屏右对齐、窄屏折行到名称下方右对齐；可用 flex-wrap + `ml-auto` 达成，避免挤压模组名。 |
| **Q9** | `LocalMod.updateStatus` 是否从三值收敛为两值？ | 推荐**收敛为 `'latest' | 'outdated'`**（用户明确去第三态）；降级用 `note`/`degraded` 表达，不新增枚举值。若其他引用改动大，可临时保留类型别名兼容，以 `tsc` 通过为准。 |
| **Q10** | R70 `rootFolder` 用末级文件夹名还是相对 zip 根的完整路径？ | 推荐**末级文件夹名**（与现有 `resolveModFolderName` / 云端目录名规则一致）；若出现重名子文件夹，由现有 `-2` 后缀去重兜底。 |
| **Q11** | R70 父子都有 manifest 时如何归属？ | 推荐**子模组优先认领**，父模组 `fileTree` 剔除已被子模组认领的子树；父文件夹本身的散文件归入父模组（若无父 manifest 则忽略并计数提示）。 |
| **Q12** | R70 父文件夹展开 UI 用哪种交互？ | 推荐复用 `LocalModLibrary` 卡片列表：父文件夹作分组头 + 展开/收起按钮，展开后列出子模组卡片（沿用现有勾选 / 检测 / 打包能力），不引入新组件。 |
| **Q13** | Content Patcher 等含专名的译名如何取舍？ | 推荐**优先按中文 Wiki 通用译名**；若 Wiki 通行做法是保留英文（如部分模组名），则保留英文不硬译；拿不准一律不录，交 Q14 后续扩充。 |
| **Q14** | 术语表初始收录范围？ | 推荐只收录"高频且有把握"的十余条（祝尼魔 / 洒水器 / 鱼塘 / 季节等），宁缺毋滥；其余随后续版本按反馈扩充，绝不编造。 |

---

> 交付说明（给架构师）：本次以 **R65–R72** 为边界——**R65/R68/R69/R70 为修复（其中 R70 是核心重构，不是补丁）、R66/R67 为改造、R71 为新增、R72 为交付**。请重点把控四处跨模块改动：① `useAppState` 启动一次性自动校验（R65）；② `zipService` 以 manifest 为边界的全局重构 + 多子模组展开（R70）；③ `updateService` 两态重写与禁用词清零（R69）；④ 精确前置解析 + 术语校正数据文件（R66/R71）。全程严守隐私铁律（Key/token 不外传、翻译只发文本）、非 Premium 铁律（检测只读 `files.json`），并保证下载 / 工作区主流程零回归、`tsc` / `build` 通过。
