# 星露谷模组下载助手 — 增量 PRD（v5.0）

> 文档版本：v5.0（增量文档）　|　产品经理：许清楚（Xu）　|　基线：v4.0 PRD（R46–R56 已交付）
> 阅读约定：本文**只描述本次变更**，不重复 v1–v4 全文。标注规则：
> **【改造】**= 在已有能力上换实现 / 换语义；**【修复】**= 修掉现有缺陷；**【删除】**= 本次明确移除；**【新增】**= 现有版本没有、本次从零做；**【交付】**= 工程交付动作，非应用内功能。编号沿用 `R57` 起。
>
> ⚠️ **给架构师的三个重点预警**（用户反复强调，务必逐条落实）：
> 1. **删除项零残留**：历史 Tab（R62）必须删干净，`tsc` / `build` 须通过，不留悬空引用与幽灵入口。
> 2. **翻译降级要优雅**：所有翻译入口（R59 / R64）在线服务失败时必须自动降级到"复制 + iOS 系统翻译"引导，绝不能白屏、报错即死或让用户无所适从。
> 3. **Requirements 基于真实 BBCode**：R58 必须解析 N 网模组页面 `description` 里的真实 Requirements / Notes 段落，**彻底停用内置知识库 + BBCode 关键词猜测**那套来源；解析函数须为纯函数、可被单测覆盖。

---

## 1. 变更概述

**一句话**：把 API Key 改为"粘贴即自动校验"，把前置说明改为"忠实呈现 N 网页面的 Requirements / Notes"，给模组说明与本地模组名称加上"在线翻译 + iOS 系统翻译"双通道并可上下浏览；同时修掉"多包一层目录识别不到 manifest"与"'N 网未找到可用文件'笼统报错"两个顽疾，删除历史页，并完成 GitHub 旧目录清理交付。

### 1.1 本次范围（用户一条长消息去重后 8 项，逐条全部覆盖）

| 变更 | 主题 | 类型 | 对应需求 | 用户原话要点 |
| --- | --- | --- | --- | --- |
| 改造 1 | 下载页 API Key 粘贴即自动识别校验，去掉手动"校验"按钮 | 【改造】 | R57 | "api key 那里做成自动识别。不要手动校验" |
| 改造 2 | 前置说明改为只显示 N 网页面的 Requirements + Notes（BBCode 解析） | 【改造】 | R58 | "需要前置的说明改为只显示 n 网模组页面的 Requirements，有 notes 的也要显示出来" |
| 改造 3 | 模组说明可上下滚动浏览 + 翻译按钮（在线默认 / iOS 系统翻译可切换） | 【改造】 | R59 | "模组说明那添加一个翻译按钮和上下滑动可以浏览，翻译可以调用 iOS 自带的翻译功能" |
| 修复 4 | 上传 zip 多包一层目录时识别不到文件夹内 `manifest.json` | 【修复】 | R60 | "识别不到文件夹内的 mainfest.json，点预览却能看到，检测逻辑是不是误" |
| 修复 5 | 点检测更新提示"N 网未找到可用文件" | 【修复】 | R61 | "点检测更新提示 N 网未找到可用文件又是怎么回事，参考 stardrop 的识别方式改一下" |
| 删除 6 | 历史页去掉，底部 Tab 由 3 变 2 | 【删除】 | R62 | "历史这一页面没有会员在工具里也下载不了，直接去掉吧" |
| 交付 7 | 删除 GitHub 上 `LightSB/sdv-tools` 仓库的 `stardew-mod-helper/` 子目录 | 【交付】 | R63 | "删除前面上传到 github 的项目" |
| 新增 8 | 一键翻译本地模组 `manifest.json` 的模组名称 | 【新增】 | R64 | "增加一个一键翻译模组 mainfest.json 文件的模组名称的功能" |

### 1.2 受影响的现有对象（供对照，不展开重写）

- **改造 / 重构**：`ApiKeyPanel.tsx`（去按钮 + 防抖自动校验，R57）；`PrerequisiteList.tsx` + `modParser.ts` + 新增 BBCode 解析 util（R58）；`ModCard.tsx`（说明区滚动 + 翻译三态，R59）；`zipService.ts` 的 `extractManifest` + `config`（递归深度，R60）；`updateService.ts` 的 `pickLatestFile` / `decideUpdateStatus` / `detectModUpdate`（回退 + 文案分级，R61）。
- **新增模块**：`translationService`（在线翻译 + 配额/网络分级降级，R59/R64 共用）；BBCode 段落解析纯函数（R58）；`ParsedMod.requirementsInfo` / `fullDescription`、`LocalMod.nameTranslated` 等字段（R58/R59/R64）。
- **删除对象**：`HistoryPanel.tsx`、`TabBar` 的历史 Tab、`App.tsx` 的历史分支、`TabKey` 的 `'history'`（R62）；数据层 history 相关保留与否见第 9 节 Q1（推荐保留数据层、仅删 UI）。
- **保持不动**：下载 / 工作区主流程，`buildDownloadPlan` / `runPlanAndRecord` 的 v1 语义，Premium 降级策略，API Key 与 GitHub token 隐私铁律，非 Premium 铁律，IndexedDB 持久化与 GitHub 同步（除 R63 交付动作外）。

---

## 2. 变更需求池（R57 起）

> P0 = Must have（用户明确要求 / 必修缺陷 / 必做交付）　P1 = Should have　P2 = Nice to have

| 编号 | 需求 | 类型 | 优先级 | 验收要点 |
| --- | --- | --- | --- | --- |
| **R57** | API Key 粘贴即自动识别校验 | 【改造】 | **P0** | 删除"校验"按钮；输入/粘贴后 600–800ms 防抖自动 `validate`；相同 key 不重复请求；保留显示/隐藏、一键清除、状态文案；失焦校验可与防抖合并避免重复。 |
| **R58** | 前置说明改为真实 Requirements + Notes | 【改造】 | **P0** | 仅显示 N 网 `description` BBCode 中 Requirements 标题下条目（含 N 网链接），并解析 Notes / 注意段落；**不再使用知识库/关键词猜测**；无 Requirements 段落时按第 3.2 节建议显示；解析为纯函数可被单测覆盖。 |
| **R59** | 模组说明可滚动 + 翻译按钮 | 【改造】 | **P0** | 说明区去掉 `line-clamp-2`，固定最大高度可上下滚动；保留完整描述供翻译；"在线翻译 / 原文 / iOS 翻译"三态清晰切换；在线默认，失败优雅降级到复制 + iOS 引导。 |
| **R60** | manifest.json 根优先 + 有限深度递归查找 | 【修复】 | **P0** | `extractManifest` 由"仅根层"改为根优先、≤ 约定深度递归；返回找到路径与深度；跳过 `__MACOSX` 等系统目录；`ModName/ModName/manifest.json` 能识别；识别到/未识别到 UI 提示明确。 |
| **R61** | 更新检测"未找到可用文件"分级修复 | 【修复】 | **P0** | `pickLatestFile` 增强回退（primary → category+时间 → 数组首项）；错误文案分级（files 空 / 网络限流 / 无法检测）；不再笼统"N 网未找到可用文件"；latest/outdated 极简文案保持 R52 不变。 |
| **R62** | 删除历史页，Tab 3 → 2 | 【删除】 | **P0** | 底部仅"下载 / 工作区"；`HistoryPanel.tsx` 删除、`App.tsx` 分支删除、`TabKey` 去 `'history'`；**零残留，`tsc` 与 `build` 通过**；下载 Tab / 工作区零回归。 |
| **R63** | 删除 GitHub 旧项目子目录 | 【交付】 | **P0** | 仅删 `LightSB/sdv-tools` 仓库下 `stardew-mod-helper/` 子目录，保留仓库与其余文件；用既有 token 经 GitHub API 执行；记为交付动作，非应用内功能。 |
| **R64** | 一键翻译本地模组名称 | 【新增】 | **P0** | `LocalModCard` 模组名旁加"翻译名称"按钮，在线翻译 `mod.name` 为中文显示、可切回原文；与 R59 共用翻译服务；**默认不写回 manifest，仅本会话展示**；可附复制走 iOS 系统翻译。 |

> 说明：本次 8 项均为用户"全部明确要求"，故主体需求全为 P0。第 7 节的增强推荐为 P1/P2 建议，不进本次 P0。

---

## 3. 各变更详细说明与交互/视觉预期

### 3.1 R57【改造】API Key 粘贴即自动识别校验

**现状**：`ApiKeyPanel.tsx` 有"校验"按钮（`handleValidate`）+ 失焦校验（`handleBlur`）+ `validatedKeyRef` 去重。
**根因 / 动机**：用户希望"粘贴即识别"，手动按钮是多余步骤；每次按键都请求又会造成限流，需防抖。

**改造方案**：
- **删除**：`data-validate="true"` 的"校验"按钮及其 `handleValidate`；`handleBlur` 中转向按钮的判断随之失效，一并清理。
- **新增防抖自动校验**：
  - `onChange` 更新 key 后启动一个 **600–800ms**（推荐 700ms，集中到 `config`）的防抖计时器；计时到点且 key 非空时调用 `actions.validate()`。
  - 每次输入先 `clearTimeout` 上一个计时器；组件卸载时清理，避免泄漏。
  - **相同 key 不重复请求**：继续用 `validatedKeyRef`（或等价的"上次已校验 key"缓存）记录已校验值；防抖触发时若 `trimmed === validatedKeyRef.current` 则跳过。校验发起前写入 ref，防止并重复。
  - 一键清除时清空 ref 与计时器，避免清除后残留请求。
- **保留**：显示/隐藏切换、一键"清除密钥"、状态文案（`keyMessage` / `role="status"`）、"仅存本机"徽标、`checking` 态禁用与"校验中"文案（文案可改为"识别中"以贴合自动语义，见 Q2）。
- **视觉预期**：输入框下方状态行在防抖等待期可显示轻量"正在识别…"提示（可选，`checking` 态已能覆盖）；整行更简洁，不再有主按钮占据横向空间。

**边界**：Key 无效 / 401 / 429 / 网络错误沿用 `formatError` 归一化文案，不因改为自动而丢失错误提示；空 key 不触发请求。

### 3.2 R58【改造】前置说明改为真实 Requirements + Notes（BBCode 解析）

**现状**：`PrerequisiteList` 消费 `mod.prerequisites`，由 `detectPrerequisites()` 生成，来源是"内置知识库命中 + 描述关键词 + SMAPI 基线 + 全文链接扫描"（`source: knowledge | description`）。这不是 N 网页面的真实 Requirements，用户明确不要。

**铁律（必须遵守）**：**停用 `detectPrerequisites` 作为前置展示来源**。新列表只来自 N 网 `Mod.description`（BBCode）中的 Requirements 标题段落与 Notes 段落。内置知识库可保留在代码里供其他用途（如汉化识别），但**不得再作为"前置说明"渲染**。

**解析规则（新增纯函数，放 `utils/bbcode.ts` 或新建 `utils/requirements.ts`）**：
- `extractRequirements(description: string): RequirementItem[]`
  1. **识别标题**：大小写不敏感，兼容 `[h2]Requirements[/h2]`、`[b]Requirements[/b]`、`[u]Requirements[/u]`、`Requirements:`、`Requirements：`、`要求`、`前置`、`前置模组`、`需要的模组`、`Notes` 之外的"需求"类中文标题；标题可带 BBCode 包裹与尾部冒号。
  2. **截取范围**：从标题结束到**下一个同级或更高级标题**为止（如遇到下一个 `[h2]…[/h2]` / `[b]…[/b]:` 即停止）；避免把后文 Installation / Credits 段落吞进来。
  3. **条目化**：按行 / `[*]` / `[list]` 列表项 / 换行 拆分；每条保留纯文本（`stripBBCode` 语义，但不丢链接）。
  4. **链接提取**：对每条原文用现有 `extractModIdsFromText` 提取 N 网 modId（兼容 `[url=https://www.nexusmods.com/stardewvalley/mods/1915]Content Patcher[/url]` 与裸 URL）；写入条目的 `modIds`，供 UI 生成可点击 N 网链接。
  5. **去重保序**：按 "文本 + modId" 去重，保持出现顺序。
- `extractNotes(description: string): string[]`
  - 标题识别：`[h2]Notes[/h2]` / `[b]Notes[/b]` / `Notes:` / `注意` / `备注` / `说明` / `已知问题` 等；截取到下一个同级标题；条目化同上，保留纯文本（含其中的 N 网链接文本，链接 ID 亦可用 `extractModIdsFromText` 提取做可点击化，见 Q4）。
- 两函数均为**无副作用纯函数**，输入为原始 BBCode 字符串；对空串 / 非字符串返回空数组。

**数据来源与字段**：`buildParsedMod` 中用 `meta.description`（必要时叠加 `files.json` 文件对象的 `description` 作为 Notes 补充，见 Q5）解析，产出 `ParsedMod.requirementsInfo`（见第 5 节），UI 从该字段渲染。

**无 Requirements 段落时的处理（用户准许二选一，主理人推荐）**：
- **推荐方案**：显示一行轻量灰底提示"该模组页面未标注 Requirements"，Notes 同理缺省不显示该子区块；这样用户能明确区分"页面没写"与"工具没识别到"。
- 备选：整个区块不渲染（更简洁但用户无从判断）。本次按推荐方案执行。

**UI / 视觉预期**：`PrerequisiteList`（或改名 `RequirementsPanel`）改为展示两块——
- 顶部"Requirements · N 项"（草绿 chip 标题），条目逐条列出，含 modId 的渲染为可点击 N 网链接（↗），纯文本条目按原文展示；
- 其下"Notes"（麦芽色标题），每条一行小字；无 Notes 则不显示该块。
- **不再有"知识库 / 描述"来源 chip**（来源语义已取消）；`Prerequisite.source` 类型可保留不用或收敛（见第 5 节 Q3）。
- 沿用浅色田园风卡片、展开/收起交互与 44px 触控区。

### 3.3 R59【改造】模组说明可上下滚动 + 翻译按钮

**现状**：`ModCard.tsx` 中 `plainSummary` 用 `line-clamp-2` 截断，`buildParsedMod` 里 `plainSummary = summary || description.slice(0, 240)` —— 只有短文本，不足以翻译。

**改造方案**：
1. **完整文本 + 可滚动**：
   - `ParsedMod` 新增 `fullDescription`（完整纯文本：`stripBBCode(meta.description)` 全文；`summary` 为空时用它，不再 `slice(0,240)`）；`plainSummary` 保留短摘要以兼容既有引用（见第 5 节 Q6）。
   - 说明区去掉 `line-clamp-2`，改为固定最大高度（推荐 `max-h-40` ≈ 10rem）+ `overflow-y-auto`，保留浅底圆角样式；长文本可上下滚动浏览。
2. **翻译按钮三态切换**（说明区块内一组小按钮 / 分段控件，推荐三个 chip 按钮）：
   - **"在线翻译"（默认入口）**：调 `translationService.translateText(fullDescription, 'zh-CN')`，成功后把译文替换显示于说明区；再点"原文"切回。翻译中显示轻量 loading，失败按降级策略处理（见下）。
   - **"原文"**：显示 `fullDescription` 原始文本，任何时候可切回。
   - **"iOS 翻译"**：不调在线服务，而是提供"复制说明"按钮 + 提示文案——"在 iPhone 上长按选中下方文字 → 翻译（iOS 系统翻译）"；点击后把 `fullDescription` 写入剪贴板（也便于粘贴到备忘录/翻译 App）。
3. **iOS 系统翻译的技术边界（主理人已调研，写入约束）**：
   - iOS 18+ 的 Translation 是 SwiftUI 原生框架（`.translationPresentation`），**网页 JS 无法主动调用**；Chrome 的 Web Translation API（Translator）在 iOS Safari 不支持。
   - 因此 iOS Safari 上系统翻译的**唯一路径是用户手动长按选中文字 → 翻译**。工具的职责是：提供完整、可选中的文本 + 复制按钮 + 明确引导文案，而非伪称能一键唤起系统翻译。
4. **在线翻译服务与降级（优雅，核心）**：
   - **主端点**：MyMemory `https://api.mymemory.translated.net/get?q=<文本>&langpair=en|zh-CN`，CORS `*` 已实测、免费无 key；有每日配额，配额按用户设备 IP 独立（沙箱共享 IP 曾耗尽，不影响真实用户）。
   - **预留扩展**：端点做成可配置列表（`config` 中 `translation.endpoints`），便于后续增补，不硬编码在组件里。
   - **失败分级与降级动作**（必须实现，不得静默失败）：
     - 配额耗尽 / 429 / 响应非预期 → Toast 文案"在线翻译暂不可用（配额或网络），可点『iOS 翻译』复制后用系统翻译"；
     - 网络失败 / 超时 → Toast"翻译服务连接失败，可稍后重试或改用 iOS 翻译"；
     - 任何失败后**自动保留原文显示**、不清空说明区、不阻塞后续操作，并把"iOS 翻译"入口高亮提示。
   - **文本长度**：MyMemory 对单次文本长度有限制（约 500 字节量级），需在 `translationService` 做**分段翻译 + 拼接**（按句 / 段落切块，串行或受限并发），并设总量上限与超时；超限文本引导改用 iOS 翻译。

**视觉预期**：说明区按钮组紧凑排在区块标题行右侧（如"在线翻译 · 原文 · iOS 翻译"），当前态高亮；滚动区保持浅底圆角、足够行高便于长按选中。

### 3.4 R60【修复】manifest.json 根优先 + 有限深度递归查找

**现状**：`zipService.ts` 的 `extractManifest()` 只在文件树**根层** `fileTree.find(node => MANIFEST_NAME.test(node.name))`，不递归。用户 zip 多套一层目录（`ModName/ModName/manifest.json`，macOS 压缩常见）时 manifest 落在子目录 → 识别不到，但文件树里确实有（点进文件夹能看到）。

**根因**：识别逻辑与"文件夹预览"用的是同一棵树，但识别只查根层，出现"看得见却认不出"的不一致。

**改造方案**（参考 Stardrop / SMAPI 识别方式）：
- `extractManifest` 改为**根优先 + 有限深度递归**：
  1. 先在根层找 `manifest.json`（大小写不敏感）；
  2. 根层没有则在**约定最大深度内**逐层递归查找（推荐 `maxDepth = 3`，写入 `config.update`/新 `config.manifest` 节点，见 Q7）；
  3. 找到即用它，返回**找到的路径 / 深度**；有多个候选时取**深度最浅、路径最短**者（避免误读子模组 manifest）；
  4. **跳过系统目录**：`__MACOSX`、`.DS_Store`、`._*` 等（复用现有 `isSystemEntry` 语义）不参与递归。
- **返回结构**：扩展 `ManifestParseResult`，增加 `foundPath?: string`、`depth?: number`；未找到仍 `manifest: null` + `reason`。
- `assembleLocalMod` 用解析结果填 `Name / Author / Version / UpdateKeys / UniqueID`（现有逻辑不变）；`rootFolder` 兜底顺序保持 `manifest.Name || rootFolder || baseName`。
- **UI 提示明确化**：
  - **识别到**：解析摘要 / Toast 中显示"已识别 manifest：{Name} v{Version}"（若在子目录找到，可附"于 {foundPath} 找到"，便于用户确认）；
  - **未识别到**：卡片与解析反馈明确显示"未找到有效的 manifest.json（已查找根目录及子目录），名称以文件夹名代替，无法自动检测更新"，不静默。
- **边界**：只读不改文件；最大深度与跳过目录集中配置；对超大文件树递归有访问上限（深度已限，节点数天然可控）。

### 3.5 R61【修复】点检测更新提示"N 网未找到可用文件"

**现状**：`updateService.ts` 定义 `NO_FILES_MESSAGE = 'N 网未找到可用文件'`，在 `pickLatestFile()` 返回 null（files.json 空数组或无匹配）时产生，经 `decideUpdateStatus` / `detectModUpdate` 冒泡到 UI，用户看到笼统且费解的报错。

**根因方向**：`files.json` 返回空数组、文件分类异常、API 限流 / 返回空、版本字段缺失等被统一压成一句话；且 `pickLatestFile` 的回退不够稳健（现已 primary → 全量取最新，还需 category 维度）。

**改造方案**：
1. **`pickLatestFile` 增强回退**（参考 Stardrop / SMAPI 取最新主文件）：
   - 优先 `is_primary === true`；
   - 无主文件时按分类 `category_name === 'Main' / 'MAIN' / 'Update' / 'UPDATE'`（大小写不敏感）筛选，再按 `uploaded_at` 取最新；
   - 仍无匹配则取数组首项（前提数组非空）；
   - 空数组才返回 `null`。
2. **错误文案分级**（不再笼统一句）：
   - `files.json` 返回空数组 / 确实无文件 → **"N 网该模组暂无可下载文件"**；
   - 网络错误 / 401 / 429 → 走 `formatError` 的中文文案（如"API Key 无效""请求过于频繁，请稍后再试""网络连接失败"），并让 429 可重试；
   - 无法检测（无 manifest / 无 Nexus UpdateKeys）→ 简短原因"缺少 manifest 或更新键，无法检测"（沿用 R52 极简风格）；
   - 由 `decideUpdateStatus` / `detectModUpdate` 明确区分三种来源，删除笼统 `NO_FILES_MESSAGE` 的使用。
3. **极简状态文案保持（R52 不变）**：`latest` → "已是最新版"；`outdated` → "有新版本 vX"。本次只改 `unknown` 的 `checkError` 文案，不碰成功态两态文案。
4. **取 ID 与版本比较延续既有正确逻辑**：`UpdateKeys` 的 `Nexus:<id>` 去 `@子键`、语义化版本比较（`compareVersions`）、多键取最新，保持不变。

### 3.6 R62【删除】历史页去掉，底部 Tab 3 → 2

**现状**：`TabKey = 'download' | 'workspace' | 'history'`；`TabBar` 三项；`App.tsx` 末分支渲染 `HistoryPanel`；history 状态见 `AppState.history`、`useAppState`、`utils/history.ts`、`exportService.ts`（v2 R24 导出历史用）、`config.storageKeys.history`。

**删除方案（零残留，构建通过为硬指标）**：
- **UI 删除（必删）**：
  - `TabBar.tsx`：`tabs` 数组删除 `{ key: 'history', label: '历史' }`；`TabIcon` 中 history 图标分支删除；两项时布局 `flex-1` 仍均分，即"下载 / 工作区"。
  - `App.tsx`：删除 `HistoryPanel` 的 import 与 `<HistoryPanel />` 分支；三元链收敛为 `tab === 'download' ? … : <WorkspacePanel />`。
  - 删除文件 `src/components/HistoryPanel.tsx`。
  - `types/domain.ts`：`TabKey` 收敛为 `'download' | 'workspace'`。
- **数据层处理（推荐保留，最小变更；见 Q1）**：
  - 保留 `AppState.history`、`ADD_HISTORY` reducer、`utils/history.ts`、`storageKeys.history`、`exportService` 中历史导出函数——下载仍写历史，只是不再有 UI 入口。这样避免大改引入回归。
  - **若保留导致 `tsc` 报错或有幽灵引用**（如任何 `setTab('history')`、历史导出按钮残留），一并清理到构建通过。
- **零残留验收（必须逐项检查）**：
  - 全局搜索 `history` / `HistoryPanel` / `'history'`，确认无 UI 入口、无不可达分支、无悬空 import；
  - `npm run build`（含 `tsc`）通过；
  - 首屏底部仅两 Tab、点击切换正常；下载 / 工作区全流程回归通过。

**视觉预期**：底部导航由三等分变两等分，图标与文案沿用田园线性风格；`env(safe-area-inset-bottom)` 安全区保留。

### 3.7 R63【交付】删除 GitHub 上之前上传的项目

- **范围（已与用户确认）**：**只删 `LightSB/sdv-tools` 仓库下的 `stardew-mod-helper/` 子目录**，保留仓库本身与其余所有文件。
- **执行方式**：主理人用既有 token 经 GitHub API（Contents / Git tree）执行删除子目录（逐文件 DELETE 或一次 commit 提交删除），执行前确认路径、执行后核验子目录已不存在且其余文件完好。
- **性质**：**工程交付动作，非应用内功能**；PRD 记为交付要求，架构师无需为其在应用内设计任何代码。
- **隐私延续**：token 不外传、不进日志；操作仅作用于该仓库该子目录。

### 3.8 R64【新增】一键翻译本地模组名称

**现状**：`LocalModCard.tsx` 模组名 `mod.name` 来自 `manifest.Name`（通常英文），无翻译入口。

**改造方案**：
- 在模组名旁新增"翻译名称"小按钮（与名称同一行，紧凑 chip 按钮）。
- 点击后调 `translationService.translateText(mod.name, 'zh-CN')`，成功后在本卡片显示中文名（如 `📁 {nameTranslated}` 或"原名（中文）"），再点按钮切回原文（"原文 / 译文"切换，语义同 R59 的"在线翻译 / 原文"）。
- **与 R59 共用同一翻译服务**（同一端点配置、同一分段与降级逻辑），不重复造轮子。
- **持久化决策（主理人倾向，见 Q8）**：**翻译结果只在本会话展示，不写回 manifest / 不写回 `LocalMod.name`**，避免污染用户原始文件与 IndexedDB 中的原始元数据。字段用 `LocalMod.nameTranslated?: string`（会话态，不持久化；若架构师选择持久化需考虑刷新后失效与还原策略）。
- **iOS 系统翻译附入口**：翻译失败降级时，提供"复制名称"按钮 + 提示"可长按选中后用 iOS 系统翻译"，与 R59 降级一致。
- **边界**：只翻译名称文本（非模组文件字节），符合隐私铁律；空名称 / 纯中文名可跳过请求（检测是否含中文，避免无效调用）。

---

## 4. 关键流程（Mermaid）

### 4.1 流程①：粘贴 API Key → 防抖自动校验（R57）

```mermaid
flowchart TD
    A[用户粘贴/输入 Key] --> B[更新 state.apiKey]
    B --> C[清除上一个防抖计时器]
    C --> D[启动 700ms 防抖计时]
    D --> E{计时到点 key 非空?}
    E -- 否 --> D
    E -- 是 --> F{trimmed == 已校验 key?}
    F -- 是 --> G[跳过, 不重复请求]
    F -- 否 --> H[记录已校验 key, 调用 validate]
    H --> I{校验结果}
    I -- valid --> J[显示 有效/Premium + 用户名]
    I -- invalid/401 --> K[显示 Key 无效文案]
    I -- 429/网络 --> L[formatError 中文提示, 可重试]
```

### 4.2 流程②：加载模组 → 解析 Requirements/Notes → 翻译说明（R58 / R59）

```mermaid
flowchart TD
    A[拉取 meta + files] --> B[buildParsedMod]
    B --> C[fullDescription = stripBBCode 全文]
    C --> D[extractRequirements description BBCode]
    D --> E[extractNotes description BBCode]
    E --> F[条目内 extractModIdsFromText 生成 N 网链接]
    F --> G[渲染 Requirements / Notes 区块]
    G --> H{无 Requirements 段落?}
    H -- 是 --> H1[显示 该模组页面未标注 Requirements]
    C --> I[说明区可滚动展示 原文]
    I --> J{用户点 在线翻译?}
    J -- 是 --> K[translationService 分段翻译]
    K --> L{成功?}
    L -- 是 --> M[显示译文, 可切回原文]
    L -- 否 --> N[Toast 降级提示 + 高亮 iOS 翻译]
    J -- iOS 翻译 --> O[复制说明 + 长按选中系统翻译引导]
```

### 4.3 流程③：上传 zip → 递归找 manifest → 检测更新（R60 / R61）

```mermaid
flowchart TD
    A[上传 folder-zip] --> B[顶层文件夹拆模组 + 建层级树]
    B --> C[extractManifest 根优先]
    C --> D{根层找到?}
    D -- 否 --> E[限深递归 <=3 层, 跳过系统目录]
    E --> F{找到?}
    D -- 是 --> F
    F -- 是 --> G[返回 foundPath/depth, 解析 Name/Version/UpdateKeys]
    G --> G1[提示 已识别 manifest Name vVersion]
    F -- 否 --> G2[提示 未找到 manifest, 用文件夹名兜底]
    G --> H[用户点 更新检测]
    H --> I[UpdateKeys 取 Nexus id -> files.json]
    I --> J[pickLatestFile primary -> 分类+时间 -> 首项]
    J --> K{files 为空?}
    K -- 是 --> L1[unknown: 该模组暂无可下载文件]
    K -- 网络/限流 --> L2[unknown: formatError 中文 + 可重试]
    J -- 有文件 --> M[版本比较 -> latest 已是最新版 / outdated 有新版本 vX]
```

### 4.4 流程④：翻译本地模组名称（R64）

```mermaid
flowchart TD
    A[LocalModCard 点 翻译名称] --> B{名称含中文或为空?}
    B -- 是 --> C[跳过请求, 保持原文]
    B -- 否 --> D[translationService.translateText name]
    D --> E{成功?}
    E -- 是 --> F[会话态显示 nameTranslated, 可切回原文]
    E -- 否 --> G[Toast 降级 + 复制名称 + iOS 翻译引导]
    F --> H[不写回 manifest / 不持久化]
```

### 4.5 流程⑤：删除历史 Tab（R62，零残留）

```mermaid
flowchart TD
    A[删除 TabBar 历史项与图标分支] --> B[删除 App.tsx HistoryPanel 分支]
    B --> C[删除 HistoryPanel.tsx 文件]
    C --> D[TabKey 收敛为 download/workspace]
    D --> E{数据层 history 保留?}
    E -- 推荐保留 --> F[state.history/reducer 保留但无 UI 入口]
    E -- 全清理 --> G[一并删 history state/action/utils/export 分支]
    F --> H[全局搜索 history 无 UI 残留]
    G --> H
    H --> I[npm run build / tsc 通过]
    I --> J[底部仅 下载/工作区, 两 Tab 回归通过]
```

---

## 5. 数据结构预期（字段契约，非 TS 代码）

> 以下为架构师实现时的字段契约建议；命名可按项目风格微调，但语义与状态关系需保持一致。

### 5.1 `TranslationResult`（翻译结果，R59 / R64 共用）

| 字段 | 说明 |
| --- | --- |
| `text` | 译文文本（分段拼接后的完整结果） |
| `sourceLang` | 源语言（如 `en`，可为 `auto`） |
| `targetLang` | 目标语言，固定 `zh-CN` |
| `engine` | 引擎标识：`mymemory`（预留 `extensible:*`） |
| `segments` | 可选：分段数量，便于调试与配额统计 |
| `translatedAt` | 翻译完成时间 ISO |

> 失败不产出 `TranslationResult`，而是产出分级错误（`TranslationError`：`quota` / `rate-limited` / `network` / `too-long` / `parse`），由 UI 映射到降级文案。

### 5.2 `TranslationMode`（说明区三态，R59）

| 取值 | 含义 | UI |
| --- | --- | --- |
| `online` | 在线翻译态：显示译文（或翻译中 loading） | "在线翻译"按钮高亮 |
| `original` | 原文态：显示 `fullDescription` | "原文"按钮高亮 |
| `ios` | iOS 系统翻译引导态：显示"复制说明 + 长按选中→翻译"提示 | "iOS 翻译"按钮高亮 |

- 本地模组名称（R64）复用简化两态：`original` / `online`（失败时降级提示走 iOS 引导，不必单独 mode）。

### 5.3 `RequirementItem` / `NotesItem` / `RequirementsInfo`（R58）

| 结构 | 字段 | 说明 |
| --- | --- | --- |
| `RequirementItem` | `text` | Requirements 条目纯文本（去 BBCode，保留可读文字） |
| | `modIds` | 该条目中提取到的 N 网 modId 数组（去 `extractModIdsFromText`） |
| | `urls` | 可选：原始 N 网 URL 列表（供链接渲染） |
| `NotesItem` | `text` | Notes 条目纯文本 |
| | `modIds` | 可选：条目中 N 网 modId（用于可点击化，见 Q4） |
| `RequirementsInfo` | `requirements` | `RequirementItem[]`，无段落则空数组 |
| | `notes` | `NotesItem[]`，无段落则空数组 |
| | `source` | 固定 `nexus-description`（语义标注，区别于旧的知识库来源） |

> `Prerequisite`（旧）与 `Prerequisite.source`（`knowledge | description`）不再用于前置展示；可保留类型兼容其他用途或收敛为 `RequirementsInfo`（见 Q3）。

### 5.4 manifest 查找结果（R60）

- 扩展 `ManifestParseResult`：`manifest`、`reason`（保留），新增 `foundPath?: string`（找到的 manifest 相对路径）、`depth?: number`（相对模组根的深度，根层为 0）。
- 新增纯函数 `findManifestPath(fileTree, maxDepth)` 返回路径 / 深度 / null，`extractManifest` 调用它后再读取解析；`maxDepth` 来自 `config.manifest.maxDepth`（推荐 3）。

### 5.5 `ParsedMod` 新增字段（R58 / R59）

| 字段 | 说明 |
| --- | --- |
| `requirementsInfo` | `RequirementsInfo`，来自 `meta.description` 解析；无段落时两数组为空 |
| `fullDescription` | 完整纯文本描述（`stripBBCode(meta.description)` 全文），供滚动浏览与翻译 |
| `plainSummary` | 保留短摘要以兼容既有引用（见 Q6） |

### 5.6 `LocalMod` 新增字段（R64）

| 字段 | 说明 |
| --- | --- |
| `nameTranslated` | 可选 `string`，本会话内的中文名展示；**不写回 manifest / 不持久化**（会话态，见 Q8） |

> 说明：`AppState` 无需为翻译新增全局字段——各组件用局部 state 管理当前 `TranslationMode` 与结果即可；若需跨卡片复用译文，可加轻量内存缓存（见第 7 节推荐 A1），同样不持久化。

---

## 6. 隐私、性能与平台约束

### 6.1 隐私（强约束，延续铁律）

- **翻译只外发文本**：仅把"模组名称 / 说明文本（BBCode 去标签后的纯文本）"发往翻译服务，**绝不发送模组文件字节**；N 网 API Key、GitHub token 不外传、不进日志、不进 Toast 详情、不写入元数据或埋点。
- **翻译端点固定可审计**：端点集中配置在 `config.translation.endpoints`，不做任意用户自定义 URL（避免把文本发往不可信地址）；MyMemory 为主，扩展端点须经评审。
- **无第三方埋点 / 分析 SDK**；本次新增依赖以纯前端库为主（翻译走 `fetch`，无需新增运行时依赖）。

### 6.2 性能与配额

- **翻译配额与分段**：MyMemory 免费有每日配额（按用户设备 IP 独立，沙箱共享 IP 曾耗尽不代表用户侧）；单次文本有长度上限，需分段（按句/段）+ 总量上限 + 超时控制，超限时降级到 iOS 翻译。
- **防抖与去重**：API Key 校验 600–800ms 防抖 + 相同 key 不重复请求（R57）；更新检测沿用缓存有效期与并发上限（R61 不改 v3/v4 节流）。
- **递归有界**：manifest 递归深度封顶（推荐 3）+ 跳过系统目录（R60），避免深层遍历开销。
- **失败隔离**：翻译失败、manifest 未找到、更新检测失败均局部降级，不影响其他卡片 / 其他操作。

### 6.3 平台约束

- **iOS 系统翻译限制**：iOS Safari 无法用 JS 主动唤起系统翻译；只能提供"完整可选中文本 + 复制按钮 + 长按选中→翻译"引导（R59/R64）。在线翻译为默认，系统翻译为手动备选，两者可切换（用户已拍板）。
- **删除零残留**：R62 以 `tsc` / `build` 通过为硬指标，禁止留幽灵 Tab / 悬空引用。
- **回归底线**：下载 Tab / 工作区主流程零回归；`buildDownloadPlan` / `runPlanAndRecord` 语义不变；Premium 降级、非 Premium 铁律、版本提醒只读 `files.json` 不调 `download_link.json` 全部延续。

---

## 7. 增强功能推荐（用户多次邀请，P1/P2 建议，不进本次 P0）

| # | 增强建议 | 价值 |
| --- | --- | --- |
| A1 | **翻译结果内存缓存** | 同一文本 / 名称只翻译一次（key = 文本哈希 + 目标语言），切卡返回免重复请求、省配额；仅内存、不持久化。 |
| A2 | **Requirements 前置一键下载** | R58 解析出的 N 网前置 ID 提供"一键下载前置"入口，复用下载流程，真正"一次装齐"，呼应 v1 G2 智能决策。 |
| A3 | **manifest 名称批量翻译** | 工作区提供"翻译全部名称"按钮，对本地模组库名称批量在线翻译（受限并发 + 结果会话态展示），省逐卡点击。 |
| A4 | **更新检测跳过无效 modId** | 对 `Nexus:<id>` 明显无效（非数字 / 已知失效）的键在检测前跳过并汇总提示，减少无效 `files.json` 请求与限流风险。 |
| A5 | **说明区 BBCode 轻量富文本预览** | 在可滚动说明区对标题 / 链接 / 列表做安全渲染（白名单，杜绝 XSS），提升可读性；v1 R22 曾列 P2，本次滚动能力为其打底。 |

---

## 8. 验收清单（本次新增）

**API Key 自动识别（R57）**
- [ ] 无"校验"按钮；输入/粘贴后约 700ms 自动发起校验。
- [ ] 连续输入只触发一次请求（防抖生效）；相同 key 不重复请求。
- [ ] 显示/隐藏、一键清除、状态文案均保留；清除后不再有残留请求。
- [ ] 401 / 429 / 网络错误文案正常；空 key 不请求。

**Requirements / Notes（R58）**
- [ ] 前置列表只显示 N 网 `description` 的真实 Requirements / Notes，无知识库 / 关键词猜测来源。
- [ ] `[h2]` / `[b]` / `Requirements:` / 中文"前置"等标题均能识别，截取止于下一同级标题。
- [ ] 条目内 N 网链接可点击（modId 提取正确）；Notes 段落正确显示。
- [ ] 无 Requirements 段落时显示"该模组页面未标注 Requirements"；解析函数为纯函数且有单测覆盖。

**说明滚动 + 翻译（R59）**
- [ ] 说明区去掉 `line-clamp-2`，固定最大高度可上下滚动；显示完整描述。
- [ ] "在线翻译 / 原文 / iOS 翻译"三态切换清晰，在线默认、可切回原文。
- [ ] 在线翻译成功显示译文；配额/限流/网络失败时优雅降级（Toast + 高亮 iOS 翻译 + 原文保留），不白屏不卡死。
- [ ] iOS 翻译入口提供复制说明 + 长按选中→翻译引导文案；长文本分段翻译不超限。

**manifest 递归（R60）**
- [ ] `ModName/ModName/manifest.json` 能识别；根优先、≤ 3 层递归、跳过 `__MACOSX`。
- [ ] 返回 foundPath / depth；`assembleLocalMod` 正确填 Name/Author/Version/UpdateKeys/UniqueID。
- [ ] 识别到 / 未识别到 UI 提示明确，未识别时用文件夹名兜底并说明无法检测更新。

**更新检测（R61）**
- [ ] `pickLatestFile` 回退链完整（primary → 分类+时间 → 首项）；空数组才 null。
- [ ] 文案分级：files 空 / 网络限流 / 无法检测各不相同；不再出现笼统"N 网未找到可用文件"。
- [ ] latest"已是最新版"、outdated"有新版本 vX"保持 R52 极简文案不变。

**删除历史页（R62）**
- [ ] 底部仅"下载 / 工作区"两 Tab，切换正常；`HistoryPanel.tsx` 已删除。
- [ ] `TabKey` 无 `'history'`；全局无 history UI 残留 / 悬空 import。
- [ ] `npm run build` / `tsc` 通过；下载 / 工作区零回归。

**翻译名称 + 交付（R64 / R63）**
- [ ] LocalModCard 名称旁"翻译名称"可用，译文会话态展示、可切回原文、不写回 manifest。
- [ ] 失败降级到复制 + iOS 引导，与 R59 一致；空名 / 中文名不请求。
- [ ] GitHub `LightSB/sdv-tools` 的 `stardew-mod-helper/` 子目录已删除，仓库与其余文件完好。

**全局隐私 / 回归**
- [ ] 翻译只外发文本，无模组文件外传；API Key / token 不进日志与元数据。
- [ ] v1–v4 既有 P0 流程（下载、Premium 降级、工作区、IndexedDB、GitHub 同步）零回归。

---

## 9. 待确认问题（含推荐）

| # | 问题 | 我的推荐 |
| --- | --- | --- |
| **Q1** | 历史数据层（state/reducer/utils/export）是否随 R62 一并删除？ | **推荐保留数据层、只删 UI**：下载仍写历史，只是无入口；改动最小、回归风险低。仅在 `tsc` 报错或有幽灵引用时按需清理（R62 已按此写）。 |
| **Q2** | API Key 自动校验的等待文案是否改"识别中"？ | 推荐把 `checking` 态按钮/状态文案由"校验中"改为"识别中"，贴合"自动识别"语义；影响小、体验一致。 |
| **Q3** | 旧 `Prerequisite` 类型与 `source`（knowledge/description）是否保留？ | 推荐**保留类型但不再用于前置展示**（可能有其他引用），展示统一走 `RequirementsInfo`；若确认无引用可收敛删除，以 `tsc` 通过为准。 |
| **Q4** | Notes 里的 N 网链接是否可点击化？ | 推荐**可点击**（与 Requirements 一致），用 `extractModIdsFromText` 提取；若 Notes 文本很长，仅对含链接的条目加 ↗。 |
| **Q5** | Notes 是否叠加 `files.json` 文件对象的 `description`？ | 推荐**仅先解析 `Mod.description` 的 Notes 段落**；文件 `description` 作可选补充（去重后追加），避免引入噪声，列为 P1。 |
| **Q6** | `plainSummary` 是否保留？ | 推荐保留短摘要字段以兼容潜在引用，但**说明区改用 `fullDescription`**；若确认无引用可让 `plainSummary = fullDescription` 收敛为单一字段。 |
| **Q7** | manifest 递归最大深度取值？ | 推荐 **3**（覆盖 `Mod/Mod/manifest.json` 等常见多套一层/两层场景），写入 `config.manifest.maxDepth`，便于调整。 |
| **Q8** | 翻译名称是否持久化到 manifest / IndexedDB？ | **推荐不写回、仅本会话展示**（主理人倾向）：避免污染用户原始文件；后果是刷新后需重新翻译，可接受。如需持久化须加还原入口。 |
| **Q9** | 在线翻译主端点失败是否自动切换备用端点？ | 推荐本次**先做"失败降级到 iOS 翻译"**（必做）；备用端点列表仅预留扩展位（A 增强），不在本次强求自动切换，避免引入未经实测的端点。 |
| **Q10** | 防抖时长具体值？ | 推荐 **700ms**（用户给的 600–800ms 区间中值），集中到 `config.translation` 或 `config.keyValidate.debounceMs`，便于调优。 |

---

> 交付说明（给架构师）：本次以 **R57–R64** 为边界——**R57/R58/R59 为改造、R60/R61 为修复、R62 为删除、R63 为交付、R64 为新增**。请重点把控三处跨模块改动：① 新增 `translationService` 与三态 UI（R59/R64 共用，含优雅降级）；② BBCode Requirements/Notes 纯函数解析替代知识库（R58）；③ manifest 递归查找（R60）+ 历史页零残留删除（R62，以构建通过为硬指标）。全程严守隐私铁律（翻译只发文本、Key/token 不外传）与非 Premium 铁律，并保证下载 / 工作区主流程零回归。
