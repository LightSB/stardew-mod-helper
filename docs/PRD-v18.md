# PRD v18 — 星露谷模组下载助手 PWA（增量需求）

## 〇、项目信息

| 项 | 内容 |
| --- | --- |
| Language | 简体中文 |
| Project Name | `stardew_mod_helper` |
| 技术栈 | 沿用现有 Vite + React + TypeScript + Tailwind CSS；本次不引入新依赖、不改持久化结构 |
| 文档性质 | **增量 PRD**：仅描述 v18 本次变更（R1、R2）；v12–v17 已验证功能不在范围内 |
| 主要场景 | iOS Safari 手机端（WebKit / `JSON.parse` 原生错误文案）；zip 上传后本地模组解析 |
| 原始需求复述 | 用户上传的 manifest 自检正常却报「4 个文件无法解析」，失败原因是 `JSON Parse error: Unrecognized token '/'`、`Unexpected comma at the end of array expression` 等英文原生错误。要求：①排查并修复解析失败；②以后解析失败要**详细说明 manifest.json 哪里有问题**。 |

**已复现根因（直接采信，不再论证）**：这些文案是 iOS Safari / WebKit 原生 `JSON.parse` 错误。游戏本体 SMAPI 用 Newtonsoft.Json 解析 manifest，容忍 `//` 行注释、`/* */` 块注释、数组/对象尾逗号，故用户"检查正常"是对的；我们代码 `zipService.ts:229` 用裸 `JSON.parse` 无 try/catch，错误被原样塞进 `skipped.reason` 直接展示。实测带注释的 manifest → "Expected property name...position 4"，带尾逗号的 → "Unexpected token ']'"，均被误判为坏模组。

---

## 一、变更概览

本次交付 2 项 P0 需求，均基于本地文本解析、零新增网络请求：

| 编号 | 需求 | 优先级 | 一句话 |
| --- | --- | --- | --- |
| R1 | manifest 容错解析 | P0（核心，治本） | 兼容游戏合法的注释与尾逗号写法，使合法 manifest 不再被误判进 skipped |
| R2 | 详细错误定位 | P0（治标） | 对容错后仍非法的 manifest，给出中文的「行:列 + 出错片段 + 问题类型提示」 |

两者关系：R1 让截图里那两个 manifest 不再失败；R2 保证未来**真正非法**的 manifest 失败时，面板能告诉用户"manifest.json 哪里有问题"，不再暴露英文原生错误。

伴随约束（不新增编号，见第三节第 8 条）：失败隔离、0 成功提示、进度条、零网络、v12–v17 已验证逻辑全部保留。

---

## 二、需求池

### R1 — manifest 容错解析（P0，核心，治本）

**R1-a｜容错范围限定（P0）**

- Given 一个 manifest.json 含游戏合法、严格 JSON 不允许的扩展写法
- When 解析该 manifest
- Then 必须兼容以下三种且仅以下三种：`//` 行注释、`/* */` 块注释、数组/对象尾逗号（trailing comma，如 `["Nexus:520",]`、`{"Name":"x",}`）
- 单引号键/单引号字符串、非引号键（裸键）**不在本次范围**，保持严格（理由见第三节第 1 条）

**R1-b｜唯一纯函数与复用（P0）**

- Given 各处均需判定 manifest 文本是否合法
- When 实现容错解析
- Then 容错逻辑收敛为**唯一纯函数**，签名口径 `parseJsoncManifest(text): { ok: true; manifest: Manifest } | { ok: false; error: { line, column, excerpt, hint } }`
- 以下所有判定点必须复用该函数，禁止任何一处另行调用裸 `JSON.parse` 或另写一套容错：
  - `zipService.parseManifestText`（现 77–88，合法性唯一判定源）
  - `zipService.buildModFromLocation`（现 229 裸 parse）
  - `zipService.parseModsZip` 预读填 `manifestCache` 处（现 315）
  - `useAppState.writeManifest` 的编辑保存校验（现 1228）
- `patchManifestName`（现 94–107）若仍走 `JSON.parse`，须确认其对带注释 manifest 的行为（见第四节 Q4），不得出现"能导入但改不了名"

**R1-c｜字符串安全性（P0，验收硬要求）**

- Given manifest 的字符串值中含 `//`（如 `"UpdateKeys": ["https://..."]`）或含转义引号 `\"`
- When 剥离注释/尾逗号
- Then 字符串值内的 `//` **不得**被当作行注释删除；转义引号**不得**被误判为字符串结束；`/* */` 出现在字符串中同理
- 即：注释与尾逗号的识别必须基于字符串内/外的状态区分，不能对全文做正则替换

**R1-d｜向后兼容（P0）**

- Given 标准严格 JSON 的 manifest（无注释、无尾逗号）
- When 走新的容错解析
- Then 照常解析成功，字段解析结果与现状完全一致（`parseManifestObject` 的大小写不敏感归一化、UpdateKeys 单值/数组兼容均不变）；旧测试全部保持绿

**R1-e｜失败隔离回归（P0）**

- Given zip 中个别 manifest 容错后仍非法，其余正常
- When 上传解析
- Then 仍按现有逐 slice try/catch 隔离：坏的进 skipped、好的照常入库；`manifestCache` 的 WeakMap 机制、分组、重复检测、进度条 phases 均不变

---

### R2 — 真正非法 manifest 的详细错误定位（P0，治标）

**R2-a｜结构化错误详情字段（P0）**

- Given 某个 manifest 经 R1 容错后仍解析失败
- When `parseJsoncManifest` 返回失败、`buildModFromLocation` 抛出、`parseModsZip` 写入 `skipped`
- Then 该 skipped 项在现有 `{ name, reason, folderPath?, path? }` 之外新增**可选**字段 `issueDetail?: { line: number; column: number; excerpt: string; hint: string }`：
  - `line` / `column`：1-based 行列号（人类可读）
  - `excerpt`：出错处附近片段（如出错行文本或左右截断），保留原始字符供用户核对
  - `hint`：中文问题类型提示（见 R2-b）
- 错误详情须从解析点**无损传递**到 skipped 项，中途不得被 `String(error)` 或原生英文 message 覆盖
- 旧 `reason` 字段保留且向后兼容；其内容改为**中文概述**（如 `manifest.json 语法错误（第 3 行第 12 列）`），不再直接展示 WebKit 原生英文文案

**R2-b｜问题类型提示映射（P0）**

- Given 不同类型的语法错误
- When 生成 `hint`
- Then 给出人类可读的中文说明，至少覆盖：缺少引号（键或字符串值未用双引号）、括号/花括号不匹配、缺少或多余分隔符（逗号/冒号）、文件为空或非 JSON 对象、以及本次不支持的写法（单引号键、裸键→提示改为双引号标准 JSON）
- `hint` 统一以"manifest.json …"开头，指向具体文件，便于用户定位

**R2-c｜面板分行美化展示（P0）**

- Given skipped 项带 `issueDetail`
- When `ParseIssuesPanel` 渲染该项
- Then 在原「模组文件夹路径 / 文件路径 / 失败原因」之外，分行展示：`第 {line} 行 第 {column} 列`、`出错片段：{excerpt}`、`问题：{hint}`；`reason` 仍作为一行概述保留
- Given skipped 项**无** `issueDetail`（整包级失败、旧数据、无法定位）
- When 渲染
- Then 面板按现状只显示三行，不出现空白标签或 `undefined`
- 面板现有「默认展开 / 折叠仅收视觉不清数据 / 关闭清 lastParseIssues / 面板内滚动 max-h-56」行为全部不变

**R2-d｜兜底友好提示（P0）**

- Given 无法精确计算出行列号（如引擎错误文案不可解析）
- When 生成 skipped 详情
- Then 使用友好兜底：`JSON 语法错误，请检查 manifest.json 的括号 / 引号 / 逗号`，`line`/`column` 可省略；**绝不**把 `JSON.parse` 的英文原生 message 暴露给用户

**R2-e｜兼容与范围（P0）**

- Given 既有调用方仅读取 `SkippedItem.reason`
- When 数据结构扩展
- Then 行为不破坏（可选字段）；云端拉取失败、0 失败不显示面板、刷新清空等 v16 边界保持不变

---

## 三、关键决策与边界

### 1. R1 容错范围：只做注释 + 尾逗号
明确支持 `//` 行注释、`/* */` 块注释、数组/对象尾逗号三种；**不做**单引号字符串/键、非引号裸键。理由：过度放宽会引入误判与安全边界（如把用户本就写错的单引号当成合法），且本次目标是修复已复现的两类误判。若游戏里确有单引号 manifest 导致的新误判，列为后续扩展，本次不纳入。

### 2. 唯一判定源：单一纯函数，禁止多处各写一套
`parseJsoncManifest` 是 manifest 合法性与字段解析的唯一来源；`parseManifestText` 退化为对其结果的对象判定封装；`buildModFromLocation` 与 `writeManifest` 校验都调用它。这样导入、编辑、预读三条路径口径一致，避免"导入能过、保存不过"的分裂。

### 3. 安全性：字符串内 `//` 与转义引号（验收硬要求）
容错必须基于词法状态（字符串内 / 字符串外）扫描，而非对全文正则替换。验收须覆盖：`"url": "https://..."` 不被截断、`"a\"//b"` 转义引号正确、字符串内的 `/*` 不被当块注释。

### 4. 向后兼容：严格 JSON 照常、旧测试全绿
容错只在原生 `JSON.parse` 失败后才启用（先严格、后容错），严格 JSON 走原路径，零行为变化；`parseManifestObject` 字段归一化口径不动，保证容错不改变合法 manifest 的字段结果。

### 5. R2 数据结构：结构化字段优先，旧 reason 保留
采用 `issueDetail?: {line, column, excerpt, hint}` 由面板分行美化（比塞进 reason 字符串更清晰、可局部缺省）；`reason` 字段保留为中文概述以兼容旧读取方。整包级失败不伪造 `issueDetail`。

### 6. 展示口径
面板沿用 v16 持久面板，仅增加三行详情；保留 `reason` 一行。折叠 / 关闭 / 滚动 / 跨分段会话态行为不改。

### 7. 兜底文案
无法定位时给固定中文兜底，不再暴露英文原生错误；所有用户可见文案统一简体中文、指向 manifest.json。

### 8. 边界与回归
`writeManifest` 编辑保存复用同一容错口径（用户手动编辑带注释的 manifest 可保存）；`writeTextFile`（v17 普通 json）本次保持严格、不套用容错（见第四节 Q1）。失败隔离、0 成功提示、进度条、零网络、v12–v17 所有已验证逻辑一律不动。

---

## 四、待确认问题

> 以下均已给默认值，**R1 / R2 均不阻塞开工**；如无异议按默认执行，无需逐项回复。

| # | 问题 | 默认值 | 阻塞程度 |
| --- | --- | --- | --- |
| Q1 | `writeTextFile`（v17 普通 json，游戏里同样走 Newtonsoft）是否也套用容错？ | **本次保持严格**，仅 manifest 容错；普通 json 理论上也应容错，但为控制范围留作后续 | 低（不阻塞，建议知会架构师） |
| Q2 | `excerpt` 片段截取长度与形式 | 出错行整行文本；超长则左右截断（建议 ±120 字符）并保留原始出错点附近内容 | 低 |
| Q3 | `hint` 中文文案的具体枚举与措辞 | 按 R2-b 最小集实现：缺引号 / 括号不匹配 / 分隔符多余或缺失 / 空或非对象 / 单引号与裸键改双引号；措辞由实现统一 | 低 |
| Q4 | `patchManifestName` 遇到带注释 manifest 时是否也需容错 | 需容错：复用同一纯函数后再改写，避免"能导入却改不了名"；若实现成本高可先保持现状并单独提示 | 低 |
| Q5 | 自带容错实现 vs 引入第三方 JSONC 库 | **自研轻量纯函数、不引入新依赖**，与项目既有约束一致 | 低 |
