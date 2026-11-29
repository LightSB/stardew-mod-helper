# DESIGN v18 — 星露谷模组下载助手 PWA（增量系统设计 + 任务分解）

| 项 | 内容 |
| --- | --- |
| 文档性质 | 增量设计，仅覆盖 PRD-v18 的 R1 / R2；v12–v17 已验证逻辑全部保留 |
| 上游 | `docs/PRD-v18.md`（已完整读取） |
| 技术栈 | Vite + React 18 + TypeScript + Tailwind CSS（沿用） |
| 目标环境 | iOS Safari / WebKit 手机端为主要复现场景 |
| 约束 | 零新增 npm 依赖、零网络请求、不改持久化结构、不写 src（本文仅设计） |
| 配套图 | `docs/sequence-diagram-v18.mermaid`、`docs/class-diagram-v18.mermaid` |

---

## 一、实现方案总览

### 1.1 核心难点

| 难点 | 说明 | 对策 |
| --- | --- | --- |
| D1 判定口径分裂 | 现状有 4+ 处裸 `JSON.parse`（77/229/315/1228，另有 476），同一 manifest 可能"导入能过、保存不过" | 收敛为**唯一纯函数** `parseJsoncManifest`，其余点全部委托 |
| D2 字符串内符号误删 | `"url": "https://x"` 的 `//`、`"a\"//b"` 的转义引号、`"/*...*/"` 必须原样保留 | 词法状态机（inString / escaped），**禁止全文正则替换** |
| D3 行列号跨平台 | WebKit 文案 `JSON Parse error: Unrecognized token '/'` **不含行列号**；V8 才有 `position N (line X column Y)` | 行列号**只由扫描器逐字符维护的 index/line/column 计算**，绝不解析 `String(error)` |
| D4 错误无损透传 | `buildModFromLocation` 抛原生 Error → `parseModsZip` catch 用 `error.message` 覆盖 → 面板显示英文 | 自定义错误对象携带结构化 `issueDetail`，catch 用 `instanceof` 取出，不读原生 message |
| D5 Q4 能导入却改不了名 | `patchManifestName` 裸 `JSON.parse`，带注释 manifest 改名抛错 | patch 复用同一容错解析，输出净化后的严格 JSON |

### 1.2 R1 / R2 落地方式

- **R1（治本）**：新增 `src/utils/manifestJsonc.ts`，实现轻量自研 JSONC 容错。严格 `JSON.parse` 优先；仅在失败后启用词法扫描，且**只剥离三种扩展**：`//` 行注释、`/* */` 块注释、数组/对象尾逗号。单引号键、裸键不在范围内，明确判为非法并给出"请改双引号"的中文提示。
- **R2（治标）**：扫描器在做容错剥离时天然逐字符遍历，维护原文下标 `index`、行首表 `lineStarts` 与首个可疑点 `firstIssue`。当严格解析失败且容错后仍失败时，由扫描器坐标体系计算 1-based `line` / `column` 与 `excerpt`，生成中文 `hint`，经自定义错误对象无损送达面板分行展示。
- **零依赖 / 零网络**：全部为本地纯文本处理，不引入任何 JSONC 库，不触碰下载主流程、`files.json` 只读铁律、API Key / token 隐私。

### 1.3 架构模式

分层保持现状：`utils`（纯函数底座）→ `services`（业务编排）→ `hooks`（状态与持久化）→ `components`（展示）。新增底座放在 `utils` 层，避免 service 与 hook 反向依赖；`types/workspace.ts` 承载跨层契约。

### 1.4 PRD 五个待确认项的采信

| # | 决策（直接采信，不阻塞） | 本文落实位置 |
| --- | --- | --- |
| Q1 | `writeTextFile` 保持严格，不套容错 | 第八节约定 7；T4 回归 |
| Q2 | `excerpt` = 出错行整行；超长则围绕出错列 ±120 字符截断 | 第三节 3.4 |
| Q3 | `hint` 按 R2-b 最小集，统一中文、以 "manifest.json " 开头 | 第三节 3.6 |
| **Q4** | **`patchManifestName` 复用容错解析后再改写，保证输出严格合法 JSON** | **第三节 3.7（技术要点 2）** |
| Q5 | 自研轻量纯函数，不引入第三方库 | 第六节 |

---

## 二、文件清单

### 2.1 改动总览（共 8 个文件：新增 4、修改 4）

| 相对路径 | 性质 | 需求编号 | 关键函数 / 符号 |
| --- | --- | --- | --- |
| `src/utils/manifestJsonc.ts` | **新增**（容错底座，唯一判定源） | R1-a/b/c/d、R2-a/b/d、Q4 | `parseJsoncManifest(text): JsoncParseResult`；`scanJsonc(text): JsoncScanResult`；`diagnoseStructure(...): RawIssue \| null`；`locateIssue(text, index, category): ManifestIssueDetail`；`parseManifestObject(raw): Manifest`（迁入）；`ManifestParseIssueError`；`IssueCategory` |
| `src/types/workspace.ts` | 修改（类型扩展） | R2-a/e | `ManifestIssueDetail`（新增）；`SkippedItem.issueDetail?`（224–233）；`ManifestTextParse` 注释更新（契约不变） |
| `src/services/zipService.ts` | 修改（复用改造，行号以现状为准） | R1-b/e、R2-a/d、Q4 | `parseManifestText`（77–88）委托底座；`patchManifestName`（94–107）容错改写；`buildModFromLocation`（209–272，229 裸 parse）改抛带 detail 错误；`parseModsZip` 预读（315）与逐 slice catch（349–357）；`parseManifestObject` 由底座迁移后 re-export 保持兼容；`extractManifest`（469–498，476）顺带统一（见第五节 A1） |
| `src/components/workspace/ParseIssuesPanel.tsx` | 修改（分行展示） | R2-c/e | 保持 `open` 状态、`max-h-56`、折叠 / 关闭行为不变；条件新增三行渲染 |
| `tests/v18-jsonc.test.ts` | 新增（纯函数底座单测） | R1-a~d、R2-a/b/d | 词法安全性、三种容错、定位、兜底、严格回归、patch 契约 |
| `tests/v18-zip.test.ts` | 新增（服务层集成单测） | R1-b/e、R2-a/d、Q4 | 上传成功/隔离、`issueDetail` 无损透传、预读口径、批量改名带注释 |
| `tests/v18-parse-ui.test.ts` | 新增（面板 UI 单测） | R2-c/e | 有 / 无 `issueDetail` 的渲染分支，折叠 / 关闭 / 滚动不改 |
| `tests/v18-e2e.test.ts` | 新增（端到端 QA） | R1、R2、Q4 | 两个真实截图场景、严格 JSON 全绿、writeTextFile 严格回归 |

> `src/hooks/useAppState.tsx` **无需逻辑改动**：`writeManifest`（1218–1288）继续调用 `parseManifestText`，由后者委托底座实现统一；上传编排（712–715、802–805）把 `skipped` 原样写入 `lastParseIssues`，额外字段自动透传。仅建议在注释中补一行"口径来自 parseJsoncManifest"（可选，低风险）。

### 2.2 精确复用点改造表

| 现状位置 | 现状行为 | 改为 |
| --- | --- | --- |
| `zipService.ts:77–88` `parseManifestText` | 裸 `JSON.parse` + 对象判定 | 委托 `parseJsoncManifest`，映射为原 `ManifestTextParse` 二态契约（`reason` 不变），旧调用方零改动 |
| `zipService.ts:94–107` `patchManifestName` | 裸 `JSON.parse` + 改 name | 先 `parseJsoncManifest` → 用 `normalizedText` 改写 → `JSON.stringify` 输出严格 JSON |
| `zipService.ts:229` `buildModFromLocation` | 裸 `JSON.parse`，原生错误外泄 | 调底座；失败抛 `ManifestParseIssueError(detail, reason)`，中文 message |
| `zipService.ts:315` 预读填缓存 | 裸 `JSON.parse`，catch 静默 | 调底座；成功才 `manifestCache.set`；失败仍静默（不改失败隔离） |
| `zipService.ts:349–357` 逐 slice catch | `reason = error.message`（原生英文） | `instanceof ManifestParseIssueError` 取 `detail` + 中文 `reason`；无 detail 时不写该键 |
| `zipService.ts:476` `extractManifest` | 裸 `JSON.parse` | 委托 `parseManifestText`；`ManifestParseResult` 契约与 reason 文案不变（架构补充，见第五节 A1） |
| `useAppState.tsx:1228` `writeManifest` | 调 `parseManifestText` | **不改**：间接复用同一判定源 |
| `ParseIssuesPanel.tsx:54–70` | 固定三行 | 三行后按 `issueDetail` 条件追加三行 |

---

## 三、数据结构与接口

### 3.1 类图

见 `docs/class-diagram-v18.mermaid`（同内容内嵌于下节契约说明）。

### 3.2 容错底座精确签名（核心契约）

```ts
// 成功：额外携带 normalizedText，供 patchManifestName 复用
type JsoncParseOk = {
  ok: true;
  manifest: Manifest;
  /** 保证为严格合法 JSON 的文本：严格输入=原文；容错输入=剥离后文本 */
  normalizedText: string;
};

// 失败：error 即 SkippedItem.issueDetail 的载体
type JsoncParseFail = {
  ok: false;
  reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT';
  error: ManifestIssueDetail;
};

function parseJsoncManifest(text: string): JsoncParseOk | JsoncParseFail;

function scanJsonc(text: string): JsoncScanResult;
function diagnoseStructure(text: string, lineStarts: number[]): RawIssue | null;
function locateIssue(text: string, index: number, category: IssueCategory): ManifestIssueDetail;
function parseManifestObject(raw: unknown): Manifest; // 从 zipService 迁入，口径不变
```

> 与 PRD 签名口径的关系：PRD 写 `{ ok: true; manifest } | { ok: false; error: { line, column, excerpt, hint } }`。本设计是其**超集**：核心字段完全一致，仅新增 `normalizedText`（Q4 必需）与 `reason`（对接 `ManifestTextParse` 既有枚举），不破坏契约。

### 3.3 定位信息载体（技术要点 1 的落点）

```ts
interface JsoncScanResult {
  /** 等长空格占位后的文本，与原文逐字符对齐、换行保留 */
  sanitized: string;
  /** sanitized[i] ↔ 原文下标的映射；等长策略下为恒等映射，保留字段以备后续非等长策略 */
  positions: number[];
  /** 原文每行首字符的 0-based 下标，供二分计算行列 */
  lineStarts: number[];
  /** 扫描期首个可疑点（原文下标 + 类别） */
  firstIssue: RawIssue | null;
}

interface RawIssue {
  /** 原文 0-based 下标，唯一坐标基准 */
  index: number;
  category: IssueCategory;
}
```

**扫描器的关键实现约束（工程师必须遵守）：**

1. **等长占位**：删除 `//` / `/* */` / 尾逗号时，把被删字符替换为**等长空格**；块注释内部的 `\n` **必须保留为 `\n`**（否则行号整体前移，直接导致定位错误）。因此 `sanitized` 与原文同行同列，`positions` 恒等，行列可直接由原文 `index` 求出。
2. **字符串状态机**：`inString` + `escaped`（正确处理 `\"` 与 `\\`）。字符串内所有字符原样保留，`//`、`/* */` 不识别；只有字符串外的 `//` / `/*` 才进入剥离逻辑。
3. **尾逗号识别**：字符串外维护"最近有效字符"，遇到 `}` 或 `]` 且其前最近有效字符为 `,` 时，把该逗号替换为空格。覆盖 `{"Name":"x",}` 与 `["Nexus:520",]`，也覆盖逗号后有空白的情形。
4. **未闭合检测**：块注释到 EOF 未遇 `*/` → `firstIssue`（`unterminated-block-comment`，位置取 `/*` 起点）；字符串到 EOF 未闭合 → `firstIssue`（`unterminated-string`，位置取开引号起点）；字符串外的单引号 `'` → `firstIssue`（`single-quote-not-supported`）。
5. **结构诊断 pass**：在 `sanitized` 上用轻量栈 + 期望 token 状态机找**第一个**结构错误：顶层非 `{` / 空文件、括号不匹配、缺冒号或逗号、多余逗号、裸键 / 单引号键。坐标仍使用原文 `index`（等长映射）。该 pass 同时提供 R2-b 所需的 `hint` 类别。
6. **行列唯一算法**：在 `lineStarts` 上二分找到 `index` 所属行 `r`，则 `line = r + 1`、`column = index - lineStarts[r] + 1`（均 1-based）。`excerpt` 取原文该行整行（去末尾 `\r`）；长度 > 240 时以出错列为中心取 ±120 字符并在首尾加 `…`。

> **铁律：全链路不得读取 `String(error)` / `error.message` 做任何正则或 `position` 提取。** WebKit 无行列信息，二次 `JSON.parse` 的异常对象只被当作"失败信号"，不进定位逻辑。这是本设计最重要的一条。

### 3.4 `parseJsoncManifest` 内部流程（步骤描述，非代码实现）

1. 先执行严格 `JSON.parse(text)`：
   - 成功且为**非 null、非数组对象** → 返回 `{ ok: true, manifest: parseManifestObject(parsed), normalizedText: text }`；
   - 成功但非对象 / 数组 → 返回 `{ ok: false, reason: 'NOT_JSON_OBJECT', error: locateIssue(首 token, 'not-object'/'empty') }`。
2. 严格解析抛错 → `scanJsonc(text)`，得到 `sanitized` / `lineStarts` / `firstIssue`。
3. 先跑 `diagnoseStructure`：若返回 `RawIssue`，直接用 `locateIssue` 生成失败结果（不必再 parse）。
4. 否则再 `JSON.parse(sanitized)`（**只判成败，忽略异常内容**）：
   - 成功 → 返回 `{ ok: true, manifest: parseManifestObject(parsed), normalizedText: sanitized }`；
   - 失败 → 用 `firstIssue`（若有）定位；无 `firstIssue` 时用兜底类别 `syntax-error` 且**省略** `line` / `column` / `excerpt`，只给固定中文 `hint`（R2-d）。

### 3.5 结构化错误详情与无损传递

```ts
interface ManifestIssueDetail {
  line?: number;      // 1-based；无法定位时省略（R2-d）
  column?: number;    // 1-based；无法定位时省略
  excerpt?: string;   // 出错行片段；无法定位时省略
  hint: string;       // 必填，中文，以 "manifest.json " 开头
}

class ManifestParseIssueError extends Error {
  readonly detail: ManifestIssueDetail;
  readonly reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT';
  // message = 中文概述，可定位时形如：manifest.json 语法错误（第 3 行第 12 列）
  //           不可定位时：manifest.json 语法错误，请检查括号 / 引号 / 逗号
}

interface SkippedItem {
  name: string;
  reason: string;                       // 保留，改为中文概述
  folderPath?: string;                  // 不变
  path?: string;                        // 不变
  issueDetail?: ManifestIssueDetail;    // 新增可选；无 detail 时不写该键
}
```

**传递链路（不得被覆盖）：**

| 环节 | 动作 |
| --- | --- |
| `parseJsoncManifest` 失败 | 产出 `error: ManifestIssueDetail` |
| `buildModFromLocation:229` | `throw new ManifestParseIssueError(detail, reason)`；`message` 已是中文，**绝不拼接原生 error** |
| `parseModsZip:349–357` catch | 用 `instanceof ManifestParseIssueError` 判：命中 → `reason = error.message`、`issueDetail = error.detail`；未命中 → 仅放行**已知中文常量白名单**（如"未找到 manifest.json"），否则兜底 `manifest.json 解析失败，请检查文件内容`。**禁止 `error instanceof Error ? error.message : ...` 直取** |
| `SkippedItem` 组装 | 条件展开：仅在有 detail 时写入 `issueDetail`，避免 `undefined` 空键 |
| `useAppState` 上传编排 | `skipped` 原样 `SET_LAST_PARSE_ISSUES` / `lastParseIssues`，零持久化（保持 v16） |
| `ParseIssuesPanel` | 条件渲染详情三行 |

### 3.6 `IssueCategory → hint` 映射（R2-b / Q3）

| 类别 | 中文 hint（统一以 "manifest.json " 开头） |
| --- | --- |
| `empty` | manifest.json 文件为空，请确认已写入 JSON 内容 |
| `not-object` | manifest.json 顶层必须是 JSON 对象（请用 `{ }` 包裹） |
| `unterminated-string` | manifest.json 字符串缺少结束双引号，请检查引号是否成对 |
| `unterminated-block-comment` | manifest.json 的块注释 `/*` 没有结束符 `*/` |
| `single-quote-not-supported` | manifest.json 使用了单引号；请改为标准 JSON 的双引号 |
| `invalid-key` | manifest.json 的键名必须使用双引号，裸键或单引号键不受支持 |
| `bracket-mismatch` | manifest.json 的括号 / 花括号不匹配，请检查配对 |
| `missing-separator` | manifest.json 缺少逗号或冒号等分隔符 |
| `extra-comma` | manifest.json 出现了多余的分隔符（逗号 / 冒号） |
| `syntax-error`（兜底） | manifest.json 语法错误，请检查括号 / 引号 / 逗号 |

### 3.7 Q4：`patchManifestName` 容错契约（技术要点 2）

```ts
function patchManifestName(text: string, name: string): string; // 对外签名不变
```

步骤：

1. `const r = parseJsoncManifest(text)`（**同一判定源**，不另写一套）。
2. 失败 → `throw new ManifestParseIssueError(r.error, r.reason)`（中文 message），由 `LocalModCard:112–114` 既有 catch 与批量后缀 catch 就地提示；**修复了"能导入却改不了名"**。
3. 成功 → 用 `r.normalizedText`（必为严格合法 JSON）解析并大小写不敏感改写 `name` 键（无则补 `Name`，口径与 100–105 行完全一致）。
4. `JSON.stringify(next, null, 2)` 返回 —— **输出必为严格合法 JSON**，注释与尾逗号在改写过程中被净化。

**与 `writeManifest` 的口径一致性（不能两层打架）：**

- patch 产出的是严格 JSON → `writeManifest:1228` → `parseManifestText` → `parseJsoncManifest` 走**严格成功分支**，必然通过；
- 用户手动在 `JsonEditDialog` 编辑带注释 manifest 并保存 → `parseManifestText` 走**容错成功分支**，同样通过；
- 两条路径共用 `parseJsoncManifest`，不存在"补丁能过、校验不过"的分裂。
- **预期行为需告知 QA**：改名路径会把带注释 manifest 净化为标准 JSON（注释丢失），这是 PRD Q4 明示可接受的副作用，不是 bug。`writeManifest` 本身仍写回用户传入的 `text` 原文，不改 v12"原样写回"语义。

### 3.8 面板展示契约（R2-c）

渲染顺序保持不变的三行之后，按 `issueDetail` 条件追加：

| 条件 | 新增行 |
| --- | --- |
| `detail.line` 与 `detail.column` 均存在 | `第 {line} 行 第 {column} 列` |
| `detail.excerpt` 存在 | `出错片段：{excerpt}`（`break-all`，建议等宽样式） |
| `detail` 存在 | `问题：{hint}` |

无 `issueDetail`（整包级失败 / 旧数据 / 兜底无法定位）时，三行**完全不渲染**，不出现空标签或 `undefined`；`reason` 始终保留一行。折叠、关闭清 `lastParseIssues`、面板内滚动 `max-h-56` 全部不动。

---

## 四、程序调用流程

### 4.1 流程①：上传 → 容错解析 → 成功入库 / 带 `issueDetail` 进面板

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant UP as UploadZone / useAppState
  participant Z as zipService.parseModsZip
  participant J as manifestJsonc.parseJsoncManifest
  participant S as scanJsonc + diagnoseStructure
  participant B as buildModFromLocation
  participant ST as lastParseIssues
  participant P as ParseIssuesPanel

  U->>UP: 上传 Mods.zip / 多个 zip
  UP->>Z: parseModsZip(file, mode, onProgress)
  Z->>Z: JSZip.loadAsync → FlatFileItem[]（系统项过滤不变）
  Z->>J: 预读 manifest（315）：parseJsoncManifest(text)
  alt 严格 / 容错成功
    J-->>Z: ok:true, manifest, normalizedText
    Z->>Z: manifestCache.set(blob, manifest)
  else 失败
    Z->>Z: 静默跳过（现状行为不变，失败隔离）
  end
  Z->>B: 逐 slice buildModFromLocation（替换 229 裸 parse）
  B->>J: parseJsoncManifest(text)
  alt 合法（含注释 / 尾逗号）
    J->>S: 严格失败 → scanJsonc（等长空格占位、保留换行）
    S-->>J: sanitized + lineStarts
    J->>J: JSON.parse(sanitized) 成功（忽略异常内容）
    J-->>B: ok:true, manifest, normalizedText
    B-->>Z: LocalMod
    Z-->>UP: mods[] → ADD_LOCAL_MODS + saveMod
  else 容错后仍非法
    J->>S: firstIssue / diagnoseStructure → RawIssue(index, category)
    S-->>J: RawIssue
    J->>J: locateIssue → line/column/excerpt/hint
    Note over J: 全程不读 String(error)；WebKit 无行列也可定位
    J-->>B: ok:false, reason, error(issueDetail)
    B->>B: throw ManifestParseIssueError(detail, reason)
    Z->>Z: catch：instanceof → detail + 中文 reason
    Z-->>UP: skipped[]{..., issueDetail}
    UP->>ST: SET_LAST_PARSE_ISSUES(skipped)（会话态、零持久化）
    ST->>P: 渲染
    P->>U: 三行 + 行列 / 片段 / 问题（有 detail 时）
  end
```

### 4.2 流程②：编辑 / 批量改名 → patch 容错 → writeManifest 口径一致

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant MC as LocalModCard / 批量后缀
  participant Z as zipService.patchManifestName
  participant J as parseJsoncManifest
  participant W as useAppState.writeManifest
  participant PT as zipService.parseManifestText
  participant DB as dbService

  U->>MC: 写入中文译名 / 批量追加后缀
  MC->>Z: patchManifestName(originalText, name)
  Z->>J: parseJsoncManifest(originalText)
  alt 合法（严格或容错后）
    J-->>Z: ok:true + normalizedText（严格合法 JSON）
    Z->>Z: 大小写不敏感改 name → JSON.stringify
    Z-->>MC: patched（注释 / 尾逗号已净化）
  else 非法
    J-->>Z: ok:false + error
    Z-->>MC: throw ManifestParseIssueError（中文 message）
    MC->>U: toast 中文提示；不写文件
  end
  MC->>W: writeManifest(modId, nodeId, patched)
  W->>PT: parseManifestText(patched)
  PT->>J: parseJsoncManifest(patched)（同一判定源）
  J-->>PT: ok:true（严格成功分支）
  PT-->>W: ok:true, manifest
  W->>DB: saveMod(nextMod) → dispatch REPLACE_LOCAL_MOD
  W-->>MC: ok:true
  MC->>U: 已写入本地
  Note over W: writeTextFile（v17 普通 json）仍走严格 JSON.parse，不接 J
```

---

## 五、Anything UNCLEAR / 架构假设

| # | 事项 | 决策 / 假设 |
| --- | --- | --- |
| A1 | `extractManifest:476` 也有一处裸 `JSON.parse`，但 PRD R1-b 强制清单未列 | **顺带统一**：它被 `materializePull:1554` 用于云端拉取后的本地加工，属 manifest 合法性判定；R1-b 结尾要求"禁止任何一处另行调用裸 JSON.parse"。改法：委托 `parseManifestText`，`ManifestParseResult` 契约与 `reason` 文案（`未找到有效的 manifest.json`）不变，严格 JSON 零行为变化。失败不进 skipped 面板，不影响 R2。若工程师评估风险过高，可降级为不改并在代码注释标注为已知遗留点——需回报主理人确认。 |
| A2 | 整包级 catch（`useAppState:784` 的 `formatError(error)`） | 保持现状：整包级失败不属于单模组 manifest 解析，不伪造 `issueDetail`；实际 `parseModsZip` 内部已吞异常，该分支极少触发。 |
| A3 | `hint` 具体措辞 | 按第三节 3.6 表统一；QA 可按语义匹配，不要求逐字一致。 |
| A4 | `excerpt` 截断长度 | 采用 Q2 建议：整行优先，> 240 字符时 ±120 截断并加 `…`。 |
| A5 | 严格 JSON 定义 | "严格成功"指原生 `JSON.parse` 直接成功；一旦启用容错，`normalizedText` 即为已验证合法 JSON，patch 才可安全改写。 |
| A6 | BOM / CRLF | 扫描器把 UTF-8 BOM 当普通字符（严格 parse 通常已容忍）；CRLF 下 `\r` 不计为换行，`excerpt` 去尾 `\r`。 |

---

## 六、Required Packages（第三方依赖）

**零新增依赖。** 复用现有：

| 包 | 用途 | 是否新增 |
| --- | --- | --- |
| 无（自研纯函数） | JSONC 容错扫描、定位、诊断 | 否（Q5） |
| `jszip` | 现有 zip 解压，行为不变 | 否 |
| `vitest` / `jsdom` | 现有测试栈，`vitest.config.ts` 仅纳入 `tests/**/*.test.ts` | 否 |

---

## 七、任务列表（按依赖排序，共 4 个任务）

### T1 — 类型契约与容错底座（基础设施层）

| 项 | 内容 |
| --- | --- |
| 任务 ID | T1 |
| 优先级 | P0 |
| 依赖 | 无 |
| 涉及文件 | `src/types/workspace.ts`、`src/utils/manifestJsonc.ts`（新增）、`tests/v18-jsonc.test.ts`（新增） |
| 需求编号 | R1-a/b/c/d、R2-a/b/d、Q5 |

**交付内容**：定义 `ManifestIssueDetail` / `IssueCategory` / `JsoncScanResult` / `JsoncParseResult` / `ManifestParseIssueError`；实现 `scanJsonc`（等长占位 + 字符串状态机 + 尾逗号）、`diagnoseStructure`、`locateIssue`、`parseJsoncManifest`、`parseManifestObject` 迁移；底座单测。

**验收点**：
- 严格 JSON 输入走严格分支，`manifest` 字段与现状逐字段一致（大小写归一化、UpdateKeys 单值/数组兼容不变）；
- `//`、`/* */`、对象/数组尾逗号三类分别通过；单引号键与裸键判非法并给"改双引号"提示；
- `"https://x"`、`"a\"//b"`、字符串内 `/*` 全部原样保留；块注释跨行后行号正确；
- 失败结果含 1-based `line`/`column`、`excerpt`、中文 `hint`；兜底场景省略行列且给固定中文文案；
- `parseJsoncManifest` 失败结果全程未读取 `error.message`。

### T2 — 服务层判定点统一与错误透传

| 项 | 内容 |
| --- | --- |
| 任务 ID | T2 |
| 优先级 | P0 |
| 依赖 | T1 |
| 涉及文件 | `src/services/zipService.ts`、`src/hooks/useAppState.tsx`（仅注释 / 透传确认，逻辑不变）、`tests/v18-zip.test.ts`（新增） |
| 需求编号 | R1-b/e、R2-a/d、Q4 |

**交付内容**：按 2.2 表改造 6 个判定点；新增 `ManifestParseIssueError` 透传与中文 `reason`；`patchManifestName` 容错改写；`parseManifestObject` re-export 兼容；`extractManifest` 统一（按 A1）。

**验收点**：
- 带注释 / 尾逗号的 manifest 上传后入库，`skipped` 为空；坏 manifest 仍逐 slice 隔离，好模组照常入库，进度 phases 不变；
- `skipped[].issueDetail` 与 `buildModFromLocation` 抛出的 `detail` 深度相等；`reason` 全中文且指向 manifest.json，不出现 `JSON Parse error` / `Unexpected token` 等英文；
- 整包级失败无 `issueDetail` 键；`manifestCache` WeakMap、分组、重复检测行为不变；
- 带注释 manifest 调 `patchManifestName` 成功，返回文本可被原生 `JSON.parse` 直接解析；`writeManifest` 校验通过。

### T3 — 面板分行展示与中文文案

| 项 | 内容 |
| --- | --- |
| 任务 ID | T3 |
| 优先级 | P0 |
| 依赖 | T1（可与 T2 并行开发，集成前需 T2 完成） |
| 涉及文件 | `src/components/workspace/ParseIssuesPanel.tsx`、`src/components/workspace/LocalModCard.tsx`（catch 文案可指向 manifest.json，可选）、`tests/v18-parse-ui.test.ts`（新增） |
| 需求编号 | R2-c/e |

**交付内容**：按 3.8 条件渲染三行；无 `issueDetail` 时回退三行；保持 `open` / `max-h-56` / `onClose` 行为。

**验收点**：
- 有 detail → 显示 `第 X 行 第 Y 列` / `出错片段：…` / `问题：…`，`reason` 仍一行；
- 无 detail → 仅三行，无空标签、无 `undefined`；
- 折叠仅收视觉不清数据、关闭调 `onClose`、面板内滚动、0 失败不显示面板、刷新清空均不变。

### T4 — 端到端 QA 与旧测试回归

| 项 | 内容 |
| --- | --- |
| 任务 ID | T4 |
| 优先级 | P1 |
| 依赖 | T2、T3 |
| 涉及文件 | `tests/v18-e2e.test.ts`（新增）、`tests/v16-parse.test.ts`（回归，不改断言）、`tests/v17-json-edit.test.ts`（回归，不改断言） |
| 需求编号 | R1-d/e、R2-e、Q1/Q4 |

**交付内容**：按第九节清单做全量覆盖；确认 655 测试基线全绿。

**验收点**：八个 QA 场景全通过；`writeTextFile` 带注释普通 json 仍返回 `INVALID_JSON`（Q1）；v12–v17 既有测试零修改仍通过。

### 7.1 任务依赖图

```mermaid
graph LR
  T1[T1 类型契约 + 容错底座] --> T2[T2 服务层判定点统一 + 透传]
  T1 --> T3[T3 面板分行 + 中文文案]
  T2 --> T4[T4 端到端 QA + 回归]
  T3 --> T4
```

---

## 八、共享知识 / 跨文件约定

1. **容错判定唯一来源**：`parseJsoncManifest` 是 manifest 合法性与字段解析的唯一入口；任何文件不得再对 manifest 文本调用裸 `JSON.parse` 或另写容错（`writeTextFile` 是普通 json，例外见第 7 条）。
2. **先严格后容错**：严格 `JSON.parse` 成功即走原路径，零行为变化；容错只在失败后启用，且只做 `//`、`/* */`、尾逗号三种。
3. **字符串内不误判**：注释与尾逗号识别必须基于字符串内 / 外状态（`inString` + `escaped`）；字符串内 `//`、`/* */`、转义引号一律原样保留。**禁止全文正则替换**。
4. **等长占位 + 保留换行**：剥离时以等长空格替换，块注释内 `\n` 必须保留；`sanitized` 与原文同行同列。
5. **行列号唯一算法**：只由扫描器的 `index` 与 `lineStarts` 二分计算，1-based；`excerpt` 取整行或 ±120 截断。**全链路禁止 `String(error)` / `error.message` 正则提取行列或拼入用户文案**。
6. **错误无损透传**：`buildModFromLocation` 抛 `ManifestParseIssueError` → `parseModsZip` 用 `instanceof` 取 `detail` → `SkippedItem.issueDetail` → 面板；不得用 `error.message` 覆盖 `detail`。无 detail 时不写该键。
7. **writeTextFile 保持严格**：v17 普通 json 仍裸 `JSON.parse`，允许数组 / 标量，不套容错、不强制对象；Q1 明确本次不改。
8. **reason 全中文**：所有用户可见文案简体中文、指向 manifest.json；原生英文错误一律不进 `reason` / `hint` / toast。可定位 `reason` 形如 `manifest.json 语法错误（第 3 行第 12 列）`；兜底 `manifest.json 语法错误，请检查括号 / 引号 / 逗号`。
9. **patch 输出必合法**：`patchManifestName` 用 `normalizedText` 改写并 `stringify`，输出严格 JSON；改名会净化注释 / 尾逗号，属预期行为。
10. **旧测试兼容**：`ManifestTextParse`、`WriteManifestReason`、`ManifestParseResult`、`SkippedItem` 既有字段契约不变；新增字段全部可选；失败隔离、WeakMap 缓存、分组 / 重复检测、进度 phases、`lastParseIssues` 会话态零持久化全部不动。
11. **不碰的红线**：下载主流程、`files.json` 只读铁律、API Key / token 隐私、Portal / 图片 MIME、JSON 编辑 / 搜索分组 / 浏览位置 / Mods.zip 打包均不在本次范围。

---

## 九、测试要点（QA 覆盖清单）

| # | 场景 | 输入要点 | 期望 | 需求 | 建议文件 |
| --- | --- | --- | --- | --- | --- |
| 1 | 截图场景 A：注释 manifest | 行注释 `//` + 块注释 `/* */`（含跨行） | 正常入库，`skipped=0`，字段与注释前一致 | R1-a/c | `v18-jsonc` / `v18-e2e` |
| 2 | 截图场景 B：尾逗号 | `["Nexus:520",]` 与 `{"Name":"x",}` | 正常入库，UpdateKeys 解析正确 | R1-a | `v18-jsonc` / `v18-e2e` |
| 3 | 字符串内 URL | `"UpdateKeys":["https://nexus.com/..."]` | `//` 不被删，URL 完整 | R1-c | `v18-jsonc` |
| 4 | 转义引号 | `"Description":"a\"//b"` | 字符串完整，不被误判结束 / 截断 | R1-c | `v18-jsonc` |
| 5 | 字符串内块注释符 | `"Description":"见 /* 说明 */"` | 原样保留 | R1-c | `v18-jsonc` |
| 6 | 块注释跨行定位 | 注释占 3 行，随后第 5 行语法错 | `line=5` 正确，行号未因剥离前移 | R2-a + 技术要点 1 | `v18-jsonc` |
| 7 | 严格 JSON 回归 | 标准 manifest、无注释尾逗号 | 走严格分支，字段零变化 | R1-d | `v18-jsonc` / 全量 |
| 8 | 真正非法定位 | 缺引号 / 括号不匹配 / 缺分隔 / 多逗号 / 空 / 非对象 / 单引号键 / 裸键 | 各类中文 `hint`，1-based 行列，含 `excerpt`，无英文 | R2-a/b | `v18-jsonc` |
| 9 | WebKit 文案场景 | 模拟"原生错误无行列"（直接构造无 `firstIssue` 的失败） | 走兜底中文文案，不暴露英文，不伪造行列 | R2-d + 技术要点 1 | `v18-jsonc` |
| 10 | 批量改名带注释 manifest（Q4） | 含注释 / 尾逗号 manifest 调 `patchManifestName` | 成功；返回文本可被原生 `JSON.parse` 解析；`writeManifest` 通过；输出净化为标准 JSON | Q4 | `v18-zip` / `v18-e2e` |
| 11 | 面板分行 | 带 / 不带 `issueDetail` 的 skipped 各一条 | 带 → 三行详情 + reason；不带 → 仅三行、无 `undefined` | R2-c/e | `v18-parse-ui` |
| 12 | 失败隔离 | 1 坏 + 1 好 manifest 同包 | 好模组入库，坏的进 skipped 且带 detail，进度 phases 不变 | R1-e | `v18-zip` |
| 13 | writeTextFile 严格（Q1） | 带注释普通 json 调 `writeTextFile` | 仍 `INVALID_JSON`，行为零变化 | Q1 | `v18-e2e` / `v17-json-edit` |
| 14 | 旧测试全绿 | 全量 655 用例 | 零失败；v12 / v14 / v16 / v17 断言零修改通过 | R1-d / R2-e | 全量 |

> `vitest.config.ts` 仅纳入 `tests/**/*.test.ts`，新增测试统一放 `tests/` 且以 `.test.ts` 结尾；UI 用例按现有惯例在文件首行加 `// @vitest-environment jsdom`。

---

## 十、风险与回滚

| 风险 | 缓解 |
| --- | --- |
| 扫描器状态机边界遗漏（如 `\\"` 连续转义、注释嵌套符号） | T1 用表驱动用例覆盖；严格 JSON 分支不受影响，最坏情况退回"容错后仍失败 + 中文定位"，不会误入库 |
| `extractManifest` 统一触碰云端拉取路径 | A1 给出降级选项；严格 JSON 行为完全一致，仅带注释 manifest 从"解析失败回退"变为"正确解析" |
| 改名净化注释被用户视为数据丢失 | PRD Q4 明示允许；在交付说明中告知 QA / 用户 |
| 面板新增行影响旧 UI 断言 | 条件渲染，旧数据无 detail 时 DOM 结构与 v16 完全一致 |

回滚策略：四个任务均为增量；若需回滚，保留 `types` 可选字段与面板条件分支（对旧数据无害），仅把各判定点恢复为原调用即可恢复 v17 行为。
