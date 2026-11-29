# 星露谷模组下载助手 — 增量架构设计与任务分解（v6）

> 文档版本：v6.0（增量文档）　|　架构师：高见远（Gao）　|　需求来源：`docs/PRD-v6.md`（许清楚 v6.0，**唯一需求来源**，R65–R72）
> 基线：`DESIGN.md`（v1）＋`DESIGN-v2.md`＋`DESIGN-v3.md`＋`DESIGN-v4.md`＋`DESIGN-v5.md`（R57–R64 已交付）　|　形态：纯静态 PWA，无后端
> 阅读约定：本文**只描述本次增量**，不重复 v1–v5 全文。**【修改】**＝在已有文件上改造；**【新增】**＝新文件；**【不变】**＝本次不碰、回归时只确认未受影响；**【清理】**＝删除悬空引用以过 `tsc`。
> 任务编号用 `Y1…Y5`（与 v1 `T01…T05`、v2 `E1…E5`、v3 `W1…W5`、v4 `V1…V5`、v5 `U1…U5` 区分）。
> **本次主旋律**：`4 修复（含 1 核心重构）+ 2 改造 + 1 新增 + 1 交付`——核心是 **manifest 全局重构（R70）**、**检测两态重写（R69）**、**启动自动校验（R65）**、**精确前置与术语校正（R66/R71）**。

---

## 0. 设计输入与主理人拍板决策（Q1–Q14，严格遵守，不再讨论）

| # | 拍板决策 | 本设计落地位置 | 对工程师的硬约束 |
| --- | --- | --- | --- |
| Q1 | 启动自动校验成功**不弹 Toast**，只更新状态行；失败静默降级文案 | §3.5 `validateSilent`、§5.1 ApiKeyPanel | 自动校验路径**禁止**任何 `pushToast`；文案只写 `SET_KEY_STATUS.message` |
| Q2 | 去 iOS 翻译入口；在线失败保留原文 + 轻量 Toast，不引导 iOS | §3.4 `applySdvGlossary`、§5.2/§5.4、`translationErrorMessage` | 全代码库不得再出现 iOS 翻译引导文案；`TranslationMode` 收敛 `'online'\|'original'` |
| Q3 | 保留 `extractNotes`/`NotesItem`/`requirementsInfo.notes` 数据与函数，UI 不再消费 | §1.2【不变】、§6.3 清理清单、`utils/requirements.ts` 一字不动 | **禁止**删 `RequirementsInfo.notes`、`extractNotes`、`parseRequirementsInfo`；只删 UI 消费点 |
| Q4 | SMAPI **不无条件注入**，仅 Requirements 明确提到 SMAPI / 含 ID 2400 才作为精确前置 | §3.1 命中规则、`data/prerequisites.ts` | 精确前置函数内**不得**有 `isBaseline` 无条件 add 分支 |
| Q5 | `modId:null` 名称型条目不显示为精确前置 | §3.1 命中规则 | 命中 `KnownMod.modId === null` 一律跳过 |
| Q6 | 上传区静态说明删大小阈值文案，保留上传流程真超大文件预警 | §5.5 UploadZone、`useAppState.uploadFolderZip` | 删静态 `{softMb}MB/{hardMb}MB` 段落；`window.confirm`/超限 Toast 保留 |
| Q7 | `pushManifestToasts` 不逐模组弹；仅"一个都没识别到"给一条友好提示 | §3.5 `pushManifestToasts`、§5.5 | 删逐模组与"已识别 N 个文件夹"Toast；错误/损坏 Toast 保留 |
| Q8 | 文件信息宽屏右对齐、窄屏折行；模组名可 2 行不截断 | §5.4 LocalModCard | `flex-wrap` + `ml-auto text-right` + `line-clamp-2`，禁 `truncate` 名称 |
| Q9 | `UpdateStatus` 收敛 `'latest'\|'outdated'`；降级用 `note`/`degraded`，不新增第三态枚举 | §2.4、§3.3、§6.1 | 类型删除 `'unknown'`；以 `tsc` 通过为准，保留 `checkError` 兼容字段 |
| Q10 | `rootFolder` 用末级文件夹名；重名由现有 `-2` 后缀去重 | §3.2 `buildModFromLocation` | 与 `resolveModFolderName` 一致；不改 `packTreeToZip` 去重逻辑 |
| Q11 | 父子都有 manifest 时**子模组优先认领**，父模组 `fileTree` 剔除被认领子树，父文件夹散文件归父模组 | §3.2 `splitTreeByManifests` | 子 manifest 文件夹路径为严格后代者，从父模组剔除 |
| Q12 | 父文件夹多子模组展开复用 `LocalModLibrary` 卡片列表（分组头 + 展开/收起） | §2.5 `LocalMod.groupPath`、§5.6 | 不引入新组件体系；展开态用组件局部 state，不写回模组 |
| Q13/Q14 | 术语表只收录十余条高频有把握 Wiki 译名，宁缺毋滥、禁编造；模组名拿不准保留英文 | §3.4 `sdvGlossary.ts` | 只收游戏世界通名；**不硬译** Content Patcher 等模组名 |

---

# Part A：系统设计

## 1. 增量概述

### 1.1 四处跨模块改动的边界与回归风险

本次是**四处互相牵动的跨模块改动 + 一处核心重构**，边界与隔离手段如下：

| # | 跨模块改动 | 改动边界（旧 → 新） | 主要回归风险 | 隔离手段 |
| --- | --- | --- | --- | --- |
| **C1** | 启动一次性自动校验（R65） | `AppStoreProvider` 挂载只 `hydrateLibrary()` → 追加一次性静默 `validateSilent()` | ① 与 `ApiKeyPanel` 防抖重复请求导致 429；② `validate` 进依赖数组造成 effect 循环；③ 启动弹窗打扰 | `autoValidatedOnceRef` 幂等 + 空依赖 effect + provider 级 `validatedKeyRef` 去重 + 静默路径零 Toast |
| **C2** | manifest 全局重构 + 多子模组展开（R70，核心） | `parseModsZip` 按顶层文件夹拆 `specs`、限深找第一个 manifest → 全局递归找所有 manifest、按 manifest 文件夹切子树、父子去重、产出 `groups` | ① 云端拉取路径依赖 `extractManifest`/`buildTreeFromEntries`；② 旧测试直接调 `findManifestPath`；③ 打包 `packTreeToZip` 重复计入；④ 单 zip 兼容破坏 | **保留** `findManifestPath`/`extractManifest`/`buildTreeFromEntries` 签名与行为不变，仅**新增** `findAllManifestLocations`/`splitTreeByManifests`/`buildModFromLocation` 并重写 `parseModsZip` 内部；`LocalMod.groupPath` 随结构化克隆自动持久化，不改 `dbService` |
| **C3** | 检测两态重写与禁用词清零（R69） | `UpdateStatus` 三态 → 两态；`unknown`/第三态文案 → `note`+`degraded` 温和降级 | ① `RESET_UPDATE_RESULT` / 缓存判定 / 汇总 Toast 仍引用 `unknown`；② 旧测试断言第三态；③ 误用 `download_link.json` | 类型收敛 + `checkError` 兼容字段保留 + 生产者/消费者同步改；`detectModUpdate` 仍只调 `fetchFiles`（`files.json`），`nexusApi.downloadLink` 零调用 |
| **C4** | 精确前置 + 术语校正（R66/R71） | `PrerequisiteList` 消费 `RequirementsInfo`/Notes → 消费 `PrecisePrerequisite[]`；机翻直出 → 占位保护 + 校正 | ① 误删 `extractNotes` 导致测试/导出报错；② `mod.meta.description` 与 `fullDescription` 混用导致 ID 丢失；③ 术语表编造译名 | `utils/requirements.ts` 一字不动（Q3）；精确前置读**原始 BBCode** `mod.meta.description`；术语表只收通名、校正为本地纯函数 |

> **关键结论**：C1/C4 全部落在展示层与新增纯函数层；C2 只重写 `parseModsZip` 内部并新增函数，云端拉取/打包/持久化依赖的函数签名不动；C3 收敛类型但保留兼容字段。四处均**不触碰** `buildDownloadPlan`/`runPlanAndRecord`/`executeDownloadPlan`/`nexusApi`/`downloadService`/`githubService`/`dbService`/`exportService` 的任何语义。只要 §1.3「不变清单」被遵守，下载 Tab 与工作区主流程即零回归。

### 1.2 受影响文件总览

**【修改】**

| 文件 | 变更摘要 | 对应需求 |
| --- | --- | --- |
| `src/config/index.ts` | `APP_CONFIG.github` 增 `defaultOwner`/`defaultRepo` | R72 |
| `src/types/domain.ts` | 新增 `PrecisePrerequisite`；`TranslationMode` 收敛 `'online'\|'original'` | R66/Q2 |
| `src/types/workspace.ts` | `UpdateStatus` 两态；`LocalMod` 加 `groupPath?`/`note?`/`degraded?`；`UpdateDetectionResult` 加 `note?`/`degraded?`；`ModParseOutcome.groups` | R69/R70/Q9 |
| `src/data/prerequisites.ts` | 仅注释更新：`isBaseline` 不再用于无条件注入（字段保留兼容） | R66/Q4 |
| `src/services/zipService.ts` | **重写 `parseModsZip` 内部**；新增 `findAllManifestLocations`/`splitTreeByManifests`/`buildModFromLocation`；保留 `findManifestPath`/`extractManifest`/`buildTreeFromEntries` | R70/Q10/Q11 |
| `src/services/updateService.ts` | 两态 `decideUpdateStatus`/`detectModUpdate`/`detectAllUpdates`；`UPDATE_MESSAGES` 改温和文案；删除 `unknown` 分支 | R69/Q9 |
| `src/services/translationService.ts` | 新增 `protectSdvTerms`/`applySdvGlossary`，接入 `translateText`；`translationErrorMessage` 去 iOS 文案 | R71/Q2 |
| `src/hooks/useAppState.tsx` | 启动 `validateSilent` effect；`validatedKeyRef` 去重；`pushManifestToasts` 简化；两态汇总 Toast；删识别明细 Toast | R65/R67/R69/Q1/Q7 |
| `src/hooks/workspaceReducer.ts` | `defaultGitHubSettings()` 预填；`RESET_UPDATE_RESULT` 去 `unknown`；`HYDRATE_LIBRARY` 回填默认 owner/repo | R69/R72 |
| `src/components/ApiKeyPanel.tsx` | 删除本地 `validatedKeyRef`，去重职责交 provider；状态行沿用 Q1 | R65/Q1 |
| `src/components/ModCard.tsx` | 去 iOS 翻译按钮/handler/hint；前置计数改精确前置；`PrerequisiteList` 换 props | R66/Q2 |
| `src/components/PrerequisiteList.tsx` | 重写为精确前置清单（名称 · ID，可点 N 网，缺省提示） | R66 |
| `src/components/workspace/LocalModCard.tsx` | 布局重排（信息右移/翻译下移/名称 2 行）；两态 chip；去 iOS 块与第三态说明行 | R68/R69/Q2 |
| `src/components/workspace/UploadZone.tsx` | 删大小阈值静态段 + manifest 明细 + 未找到数量；删 `APP_CONFIG` import | R67/Q6 |
| `src/components/workspace/LocalModLibrary.tsx` | 按 `groupPath` 分组 + 分组头展开/收起；`statusOrder` 去 `unknown` | R70/Q12 |
| `src/components/workspace/GitHubSetupGuide.tsx` | 文案/placeholder 指向预置仓库；初始值来自 `state.github` | R72 |

**【新增】**

| 文件 | 职责 | 对应需求 |
| --- | --- | --- |
| `src/data/sdvGlossary.ts` | 星露谷 Wiki 术语对照表 `{en,zh,note?}`，仅高频有把握通名 | R71/Q13/Q14 |
| `src/utils/precisePrerequisites.ts` | `extractPrecisePrerequisites` 纯函数（Requirements 段落 ID + 知识库严格匹配） | R66/Q4/Q5 |
| `tests/v6.test.ts` | 精确前置、多 manifest 拆分、两态检测（真实结构 mock）、术语校正、GitHub 默认值 | R66/R69/R70/R71/R72 |
| `docs/DESIGN-v6.md` / `docs/class-diagram-v6.mermaid` / `docs/sequence-diagram-v6.mermaid` | 本设计文档与图 | 交付 |

**【不变】（回归时只确认未受影响，禁止改动）**

| 文件 | 原因 |
| --- | --- |
| `src/utils/requirements.ts` | `extractRequirements`/`extractNotes`/`parseRequirementsInfo` 全保留（Q3） |
| `src/services/modParser.ts` | `detectPrerequisites` 保留但不用于展示；`buildDownloadPlan` 语义不变 |
| `src/services/nexusApi.ts`、`downloadService.ts`、`githubService.ts`、`dbService.ts`、`exportService.ts` | 下载/同步/持久化/导出零回归底线 |
| `src/utils/bbcode.ts`、`fsTree.ts`、`version.ts`、`format.ts`、`errors.ts`、`download.ts`、`history.ts`、`idSelect.ts`、`librarySearch.ts` | 纯函数层无需求变更 |
| 其余组件：`WorkspacePanel.tsx`、`GitHubPanel.tsx`、`FileTreeExplorer.tsx`、`Breadcrumb.tsx`、`IdAutoSelect.tsx`、`PackPanel.tsx`、`ProgressBar.tsx`、`LibrarySearch.tsx`、`DownloadActions.tsx`、`FileList.tsx`、`ModIdInput.tsx`、`StatusBar.tsx`、`TabBar.tsx`、`App.tsx`、`main.tsx` | 无需求变更 |
| `package.json`、`tsconfig*.json`、`vite.config.ts`、`vitest.config.ts`、`tailwind.config.js`、`index.html`、`src/index.css` | **零新增运行时依赖**；Tailwind 3.4 内置 `line-clamp-2`，无需改 CSS |

> 说明：`src/index.css` 里的 `.chip--ios` 保留不删（无害），避免跨版本测试快照抖动；Q2 只要求"入口与引导文案"移除。

### 1.3 零回归保证（下载 / 工作区主流程）

1. **下载 Tab**：`ModCard` 只删 iOS 翻译与替换前置清单组件；`FileList`/`DownloadActions`/`buildDownloadPlan`/`runPlanAndRecord`/`executeDownloadPlan` 一字不动。
2. **非 Premium 铁律**：`detectModUpdate` 仍只调 `fetchFiles(modId, apiKey)` → `files.json`；`nexusApi.downloadLink` 不在任何检测路径出现；测试用真实结构 mock 断言 `download_link.json` 调用次数为 0。
3. **隐私铁律**：启动校验只把 Key 发往 `validate.json`；token 仅 localStorage；翻译只外发（占位保护后的）文本；术语校正纯本地。
4. **持久化**：`LocalMod` 新字段 `groupPath`/`note`/`degraded` 由 `dbService.saveMod` 的 `store.put` 结构化克隆自动持久化，**无需** schema 升版（v4 schema 保持）。
5. **云端拉取**：`materializePull` 依赖的 `buildTreeFromEntries`/`extractManifest` 保持签名与行为；全局拆分只作用于上传入口。
6. **构建门槛**：`tsc -b && vite build` 与 `npm test` 必须通过；`noUnusedLocals`/`noUnusedParameters` 见 §6.3 清理清单。

---

## 2. 数据结构与类型

### 2.1 精确前置条目（`PrecisePrerequisite`，R66）

```ts
// src/types/domain.ts
export interface PrecisePrerequisite {
  /** 可信 N 网数字 ID（modId:null 条目不生成此结构） */
  modId: number;
  /** 展示名：知识库按 modId 命中取 name，否则 `模组 ${id}` */
  name: string;
  /** apiPath.modPage(modId) */
  url: string;
  /** 可选：知识库备注（简短） */
  note?: string;
  /** 仅内部语义标注，不渲染来源 chip */
  source: 'knowledge' | 'requirement-id';
}
```

### 2.2 manifest 全局定位结果（R70）

```ts
// src/types/workspace.ts
/** 单个 manifest.json 的全局定位结果（zip 内完整路径） */
export interface ManifestLocation {
  /** zip 内完整路径，大小写原样，如 'Mods/CP/manifest.json' */
  manifestPath: string;
  /** 所在文件夹相对 zip 根路径，如 'Mods/CP'；根层为 '' */
  folderPath: string;
  /** 末级文件夹名（Q10），如 'CP'；用于 LocalMod.rootFolder 与打包目录名 */
  rootFolder: string;
  /** 该 manifest 所在文件夹的完整 zip 相对路径（供分组） */
  groupPath: string;
  /** 解析后的 manifest */
  manifest: Manifest;
}

/** 父文件夹 → 子模组 id 列表（Q12 分组展开） */
export interface ManifestGroup {
  /** 父文件夹相对路径；'' 表示 zip 根 */
  parentPath: string;
  parentName: string;
  childIds: string[];
}
```

`ModParseOutcome` 扩展：

```ts
export interface ModParseOutcome {
  mods: LocalMod[];
  skipped: Array<{ name: string; reason: string }>;
  duplicateNames: string[];
  /** 语义调整：识别到的模组根文件夹列表（末级名） */
  recognizedFolders: string[];
  /** 【新增 R70】分组信息，供展开 UI；childIds 为 LocalMod.id */
  groups: ManifestGroup[];
}
```

### 2.3 两态检测结果与降级处理（R69/Q9）

```ts
// src/types/workspace.ts
/** 【收敛 Q9】只有两态；"检测中"仍由 checkingIds 表达，不污染此联合类型 */
export type UpdateStatus = 'latest' | 'outdated';

/** 更新检测的单条结果 */
export interface UpdateDetectionResult {
  /** 仅 'latest' | 'outdated' */
  status: UpdateStatus;
  updateInfo: UpdateInfo | null;
  /**
   * 兼容字段（保留以过 tsc / reducer / 旧持久化），语义改为"温和降级注记"。
   * 正常检测为 ''；降级时为 §6.1 温和文案。服务层始终与 note 同步写入。
   */
  checkError: string;
  /** 【新增】语义字段：温和降级注记；UI 优先读 note ?? checkError */
  note?: string;
  /** 【新增】是否走了降级分支（files 空/失败/无 modId/版本不可比） */
  degraded?: boolean;
}
```

`LocalMod` 增量字段（其余字段一字不动）：

```ts
export interface LocalMod {
  // ...v1–v5 全部字段保留...
  updateStatus: UpdateStatus;              // 两态
  /** 兼容字段：语义=温和注记（原 checkError 保留） */
  checkError: string;
  /** 【新增】温和降级注记 */
  note?: string;
  /** 【新增】降级标记 */
  degraded?: boolean;
  /** 【新增 R70】zip 内父文件夹相对路径；空/未定义=无分组（Q12） */
  groupPath?: string;
}
```

**降级兼容策略（重点）**：
- **消费者**：`LocalModCard` 只在 `status === 'outdated' && updateInfo` 时显示橙色 chip + `vX`；`latest` 显示绿色 chip，若 `note` 非空则以浅色小字附一行注记；**首检前**（`lastCheckedAt === null`）不渲染状态 chip，仅渲染中性文本"尚未检测"——它不是第三态枚举，只是 `null` 时间的 UI 派生。
- **生产者**：`decideUpdateStatus`/`detectModUpdate` 在"无 modId / files 空 / 请求失败 / 版本不可比"时统一返回 `status:'latest'`、`updateInfo:null`、`degraded:true`、温和 `note`，**绝不返回第三态**。
- **缓存**：`detectAllUpdates` 的缓存判定由 `mod.updateStatus !== 'unknown'` 改为 `mod.degraded !== true`（降级结果不缓存，下次可重试）。
- **重置**：`RESET_UPDATE_RESULT` 改为 `updateStatus:'latest'`、`checkError:''`、`note:''`、`degraded:false`、`lastCheckedAt:null`。
- **`checkError` 保留理由**：reducer/useAppState/dbService/旧测试均引用；保留可把 tsc 与测试改动面压到最小，符合 Q9"以 tsc 通过为准"。

### 2.4 术语表条目与配置字段（R71/R72）

```ts
// src/data/sdvGlossary.ts
export interface SdvGlossaryEntry {
  /** 英文原词（Wiki 常见写法） */
  en: string;
  /** 中文 Wiki 通用译名（只收录有把握者） */
  zh: string;
  /** 可选：语境/备注 */
  note?: string;
}
export const SDV_GLOSSARY: SdvGlossaryEntry[];
```

```ts
// src/config/index.ts —— github 节点增量
github: {
  apiBase: 'https://api.github.com',
  apiVersion: '2022-11-28',
  defaultOwner: 'LightSB',            // 【新增 R72】
  defaultRepo: 'stardew-mods-cloud',  // 【新增 R72】
  defaultBranch: 'main',
  defaultBasePath: 'mods/',
  // ...其余不变
}
```

### 2.5 AppState / AppActions：零新增字段、零新增 action

- **启动校验**：不新增 state 字段；用 `autoValidatedOnceRef` + `validatedKeyRef`（provider 局部 ref）实现。
- **分组展开**：不新增全局字段；`groupPath` 挂在 `LocalMod` 上（随结构化克隆持久化），展开态用 `LocalModLibrary` 局部 `useState<Record<string, boolean>>`。
- **精确前置 / 术语校正**：均在组件内 `useMemo` 或服务层完成，不进全局 state。
- **结论**：`AppState` 与 `AppActions` 接口**无需任何改动**。

### 2.6 类图（Mermaid classDiagram）

```mermaid
classDiagram
    direction LR

    class LocalMod {
      +id: string
      +name: string
      +version: string
      +manifest: Manifest|null
      +nexusModIds: number[]
      +fileTree: FSTreeNode[]
      +rootFolder: string
      +updateStatus: UpdateStatus
      +checkError: string
      +note?: string
      +degraded?: boolean
      +groupPath?: string
      +lastCheckedAt: string|null
    }
    class Manifest {
      +Name: string
      +Version: string
      +UpdateKeys: string[]
      +UniqueID: string
    }
    class ModParseOutcome {
      +mods: LocalMod[]
      +skipped: SkipItem[]
      +duplicateNames: string[]
      +recognizedFolders: string[]
      +groups: ManifestGroup[]
    }
    class ManifestLocation {
      +manifestPath: string
      +folderPath: string
      +rootFolder: string
      +groupPath: string
      +manifest: Manifest
    }
    class ManifestGroup {
      +parentPath: string
      +parentName: string
      +childIds: string[]
    }
    class PrecisePrerequisite {
      +modId: number
      +name: string
      +url: string
      +note?: string
      +source: string
    }
    class KnownMod {
      +modId: number|null
      +name: string
      +aliases: string[]
      +note?: string
      +isBaseline?: boolean
    }
    class UpdateDetectionResult {
      +status: UpdateStatus
      +updateInfo: UpdateInfo|null
      +checkError: string
      +note?: string
      +degraded?: boolean
    }
    class SdvGlossaryEntry {
      +en: string
      +zh: string
      +note?: string
    }
    class GitHubSettings {
      +owner: string
      +repo: string
      +branch: string
      +basePath: string
      +status: string
    }

    class zipService {
      <<module>>
      +parseModsZip(file, mode, onProgress) ModParseOutcome
      +findAllManifestLocations(entries) ManifestLocation[]
      +splitTreeByManifests(items, locations) TreeSlice[]
      +buildModFromLocation(loc, items, source) LocalMod
      +findManifestPath(tree, maxDepth) ManifestLookup
      +extractManifest(tree) ManifestParseResult
      +buildTreeFromEntries(items, onProgress) FSTreeNode[]
      +packTreeToZip(mods, onProgress) Blob
    }
    class updateService {
      <<module>>
      +extractNexusModIds(keys) number[]
      +compareVersions(a, b) number
      +pickLatestFile(files) ModFile
      +decideUpdateStatus(local, latest, failedIds) UpdateDetectionResult
      +detectModUpdate(local, apiKey) UpdateDetectionResult
      +detectAllUpdates(mods, apiKey, onResult, force) Results
    }
    class precisePrerequisites {
      <<module>>
      +extractPrecisePrerequisites(desc, db) PrecisePrerequisite[]
    }
    class translationService {
      <<module>>
      +protectSdvTerms(text) ProtectedText
      +applySdvGlossary(text, tokens?) string
      +translateText(text, lang) TranslationResult
      +translationErrorMessage(err) string
    }
    class useAppState {
      <<react provider>>
      +validate() Promise
      -validateSilent(key) Promise
      -validatedKeyRef: Ref~string~
      -autoValidatedOnceRef: Ref~boolean~
      -pushManifestToasts(mods, toast) void
      +checkUpdates(force) Promise
      +uploadFolderZip(file) Promise
    }
    class workspaceReducer {
      <<module>>
      +defaultGitHubSettings() GitHubSettings
      +workspaceReducer(state, action) AppState
    }

    LocalMod "1" --> "0..1" Manifest : manifest
    LocalMod "1" --> "*" PrecisePrerequisite : (下载页派生)
    ModParseOutcome "1" --> "*" LocalMod : mods
    ModParseOutcome "1" --> "*" ManifestGroup : groups
    ManifestGroup "1" --> "*" LocalMod : childIds
    ManifestLocation "1" --> "1" Manifest : manifest
    zipService ..> ModParseOutcome : produces
    zipService ..> ManifestLocation : finds
    zipService ..> LocalMod : builds
    updateService ..> UpdateDetectionResult : produces
    updateService ..> LocalMod : reads
    precisePrerequisites ..> PrecisePrerequisite : produces
    precisePrerequisites ..> KnownMod : matches
    translationService ..> SdvGlossaryEntry : uses
    useAppState ..> updateService : calls
    useAppState ..> zipService : calls
    useAppState ..> workspaceReducer : dispatches
    workspaceReducer ..> GitHubSettings : defaults
```

---

## 3. 服务层 / 工具层设计

### 3.1 `utils/precisePrerequisites.ts`（R66/Q4/Q5）

> 独立新文件而非并入 `requirements.ts`：`requirements.ts` 是通用 BBCode 解析（Q3 要求一字不动），精确前置是**下载页专用语义**，独立文件便于单测且避免污染通用解析器。

```ts
import { apiPath } from '../config';
import { PREREQUISITE_DB, type KnownMod } from '../data/prerequisites';
import type { PrecisePrerequisite } from '../types/domain';
import { extractRequirements } from './requirements';

/** ASCII 短别名（<=4）加词边界，中文/长别名用 includes，避免 "cp" 误命中 */
function strictAliasHit(text: string, aliases: string[]): boolean;

/**
 * 纯函数：从 Mod 原始 BBCode 描述解析精确前置，按 modId 去重保序。
 * 数据源只用 Requirements 段落（复用 extractRequirements，条目已带 modIds 与纯文本 text）。
 * - Requirements 内的 N 网 ID → 精确前置（名称优先取知识库，否则 `模组 ${id}`）
 * - Requirements 纯文本严格命中知识库 name/aliases 且 modId 非空 → 补为精确前置
 * - 不无条件注入 SMAPI（Q4）；modId:null 条目跳过（Q5）
 * - 无精确前置返回 []
 */
export function extractPrecisePrerequisites(
  description: string,
  db: readonly KnownMod[] = PREREQUISITE_DB,
): PrecisePrerequisite[];
```

**实现要点（给工程师的伪代码）**：

```ts
export function extractPrecisePrerequisites(description, db = PREREQUISITE_DB) {
  const items = extractRequirements(description);      // 只取 Requirements 段落
  const out: PrecisePrerequisite[] = [];
  const seen = new Set<number>();
  const byId = new Map(db.filter(k => k.modId !== null).map(k => [k.modId!, k]));
  const push = (id: number, source: 'knowledge' | 'requirement-id') => {
    if (id <= 0 || seen.has(id)) return;                // modId 去重保序
    seen.add(id);
    const k = byId.get(id);
    out.push({
      modId: id,
      name: k?.name ?? `模组 ${id}`,
      url: apiPath.modPage(id),
      ...(k?.note ? { note: k.note } : {}),
      source,
    });
  };
  for (const item of items) {
    for (const id of item.modIds) push(id, 'requirement-id');   // ① 段落内明确 N 网 ID
    for (const k of db) {
      if (k.modId === null) continue;                            // ⑤ 名称型跳过
      const aliases = [k.name, ...k.aliases];
      if (strictAliasHit(item.text, aliases)) push(k.modId!, 'knowledge'); // ② 严格名称/别名
    }
  }
  // ③ SMAPI 无特殊分支：只有文本命中 "smapi" 或 modIds 含 2400 才自然入列
  // ④ 段落外正文从未进入 items → 不当前置
  return out;
}
```

> `strictAliasHit` 规则：对每个 alias，若是纯 ASCII 且长度 ≤4，用 `(^|[^a-z0-9])${escaped}([^a-z0-9]|$)` 词边界匹配；否则用 `includes(lower)`。全体转小写比较。这样 "cp" 不会命中 "cpplates"，"SMAPI" 只在明确出现时命中。

### 3.2 `services/zipService.ts` 核心重构（R70/Q10/Q11）

**保留不动**（云端拉取 + 旧测试依赖）：`findManifestPath`、`extractManifest`、`buildTreeFromEntries`、`packTreeToZip`、`resolveModFolderName`、`resolvePackFolderName`、`sanitizeFileName`、`buildPackFileName`。

**新增三个函数 + 重写 `parseModsZip` 内部**：

```ts
/**
 * 全局递归定位：对 zip 内所有非系统条目，找 basename 匹配 /^manifest\.json$/i 的文件。
 * 大小写不敏感；跳过 __MACOSX/.DS_Store/Thumbs.db/._*。
 * 输入用扁平 items（含完整 zip 相对路径），不读 Blob 内容。
 */
export function findAllManifestLocations(items: FlatFileItem[]): ManifestLocation[];

/**
 * 父子归属：按 folderPath 深度升序处理。
 * 对模组 F，认领 folderPath === F 或严格位于 F 下、且不属于任何"更深 manifest 文件夹"的条目；
 * 若 G.folderPath 以 F.folderPath + '/' 开头且 G !== F（子模组），则 G 整棵子树从 F 剔除（Q11）。
 * 直接位于 F 的散文件（不属于任何子 manifest 文件夹）保留给 F。
 * 返回每个 location 对应的扁平条目切片（路径已 strip 到模组根）。
 */
export function splitTreeByManifests(
  items: FlatFileItem[],
  locations: ManifestLocation[],
): Array<{ location: ManifestLocation; items: FlatFileItem[] }>;

/** 从单个 manifest 定位 + 条目切片组装 LocalMod；字段全部来自该 manifest。 */
export async function buildModFromLocation(
  location: ManifestLocation,
  items: FlatFileItem[],
  source: ModSource,
): Promise<LocalMod>;
```

**`parseModsZip` 重写要点**：

1. `file.arrayBuffer()` → `JSZip.loadAsync` → 过滤非系统、非目录条目 → 一次性读出 `FlatFileItem[]`（`path` = 归一化完整 zip 相对路径，`blob` = `entry.async('blob')`，`mime` = `guessMime`）。**系统项过滤沿用现有 `isSystemEntry`**。
2. `const locations = findAllManifestLocations(items)`。
3. 若 `locations.length === 0`：返回 `skipped.push({name:file.name, reason:'压缩包内没有可识别的 manifest.json'})`；`groups: []`。
4. `const slices = splitTreeByManifests(items, locations)`；对每个 slice 调 `buildModFromLocation`。坏 manifest JSON 单独 try/catch → 进 `skipped`，失败隔离。
5. `buildModFromLocation` 内部：
   - `fileTree = buildTreeFromPaths(slice.items)`（直接调 `fsTree.buildTreeFromPaths`，不重复读 Blob）；
   - `stats = computeStats(fileTree)`；
   - `manifestFoundPath = location.manifestPath` 的最后一段（通常 `'manifest.json'`），`manifestDepth = 0`（相对模组根）；
   - `rootFolder = location.rootFolder`（末级名，Q10）；
   - `groupPath = location.groupPath`；
   - `nexusModIds = extractNexusModIds(manifest.UpdateKeys)`；
   - 其余字段沿用旧 `assembleLocalMod`（`updateStatus:'latest'`、`checkError:''`、`source` 传入、`cloudFolderName` 用 `sanitizeFileName` 等）。
   - **single-zip 兼容**：只有一个 manifest 时天然产出 1 个 LocalMod；`source` 用入参 mode，保留同名外层目录剥离效果（因其 manifest 在 `Name/manifest.json`，folderPath=`Name`，rootFolder=`Name`）。
6. `groups` 计算：对所有 `mod.groupPath` 非空者按 `groupPath` 聚合 `childIds`；`parentPath = groupPath`，`parentName = 末级名`；`childIds.length > 1` 才值得展开（UI 自行判断，函数仍返回全量）。
7. 去重：`uniqueId`/`name` 复用现有逻辑填 `duplicateNames`；失败隔离沿用现有 `skipped`。
8. **不读/写用户原文件**；`packTreeToZip` 的 `-2` 重名后缀去重不变。

### 3.3 `services/updateService.ts` 两态重写（R69/Q9）

```ts
/** 温和降级文案（唯一映射点，组件禁止自行拼写禁用词） */
export const UPDATE_MESSAGES = {
  /** files.json 空 / 失败 / 无 modId 时的温和注记 */
  noFiles: '暂未获取到线上版本，稍后可重新检测',
  noManifest: '未获取到线上版本，稍后可重新检测',
} as const;

/** 纯函数：两态判定；无有效 latest 时返回 latest + degraded，无第三态 */
export function decideUpdateStatus(
  local: Pick<LocalMod, 'version' | 'lastCheckedAt' | 'addedAt'>,
  latest: UpdateInfo[],
  failedIds: number[] = [],
): UpdateDetectionResult;

/** 检测单个模组：manifest=null 或 nexusModIds 为空 → 不发请求，直接温和降级 */
export async function detectModUpdate(
  localMod: LocalMod,
  apiKey: string,
): Promise<UpdateDetectionResult>;

/** 批量：缓存命中条件改为 lastCheckedAt 未过期 且 !degraded */
export async function detectAllUpdates(
  mods: LocalMod[],
  apiKey: string,
  onResult: (id: string, result: UpdateDetectionResult) => void,
  force = false,
): Promise<Record<string, UpdateDetectionResult>>;
```

**实现要点**：

- `compareVersions`/`pickLatestFile`/`extractNexusModIds` **完全保留**（回退链 primary → Main/Update + 时间 → 首项）。
- `decideUpdateStatus`：`infos.length === 0` → `{status:'latest', updateInfo:null, checkError:NO, note:NO, degraded:true}`，其中 `NO = failedIds.length>0 ? UPDATE_MESSAGES.noFiles : UPDATE_MESSAGES.noFiles`（同一温和文案）。有 outdated 取最大版本；否则 `latest` + `updateInfo:infos[0]`（本地较新也不再写"本地版本较新"文案，避免噪声）。
- `detectModUpdate`：
  - 无 manifest / 无 modId → 返回 `latest` + `degraded:true` + 温和 note（**不发请求**）；
  - 对每个 modId 串行 `fetchFiles`（`files.json`）；`pickLatestFile` 为空记失败；
  - `successes.length === 0` → `latest` + `degraded:true` + 温和 note（**不含原始 error 文案**，隐私）；
  - 否则 `decideUpdateStatus(localMod, successes, failedIds)`。
  - **全程不调用 `download_link.json`**。
- `detectAllUpdates`：`const cached = mod.lastCheckedAt !== null && now - t < ttl && mod.degraded !== true;`；缓存结果还原为 `{status: mod.updateStatus, updateInfo: mod.updateInfo, checkError: mod.checkError, note: mod.note, degraded: mod.degraded}`；catch 结果改为 `latest` + degraded 温和文案。
- `label` 文案（`outdated` 的 `有新版本 vX`）由 UI 用 `updateInfo.version` 拼装，服务层不返回 `label` 字段（沿用现有契约，避免多余字段）。

### 3.4 `data/sdvGlossary.ts` + `translationService.applySdvGlossary`（R71/Q13/Q14）

**术语表（宁缺毋滥，只收游戏世界通名，模组名不硬译）**：

```ts
export const SDV_GLOSSARY: SdvGlossaryEntry[] = [
  { en: 'Junimo',          zh: '祝尼魔' },
  { en: 'Sprinkler',       zh: '洒水器' },
  { en: 'Fish Pond',       zh: '鱼塘' },
  { en: 'Greenhouse',      zh: '温室' },
  { en: 'Community Center',zh: '社区中心' },
  { en: 'Scarecrow',       zh: '稻草人' },
  { en: 'Bee House',       zh: '蜂房' },
  { en: 'Keg',             zh: '酒桶' },
  { en: 'Crab Pot',        zh: '蟹笼' },
  { en: 'Farm',            zh: '农场' },
  { en: 'Cave',            zh: '洞穴' },
  { en: 'Trash Can',       zh: '垃圾桶' },
  { en: 'Fishing Rod',     zh: '钓鱼竿' },
  { en: 'Stardrop',        zh: '星之果实' },
  // 模组名（Content Patcher / SMAPI / Stardew Valley Expanded）按 Q13 保留英文，不录入
];
```

**校正纯函数**：

```ts
interface GlossaryToken { token: string; zh: string }

/** 纯函数：翻译前把命中的英文专名替换为稳定占位符（仍是纯文本，可外发） */
export function protectSdvTerms(text: string): { protected: string; tokens: GlossaryToken[] };

/**
 * 纯函数：翻译后校正——还原占位符为 Wiki 译名 + 常见误译后处理替换。
 * tokens 省略时只做误译替换（便于单测 applySdvGlossary('朱尼摩…') === '祝尼魔…'）。
 */
export function applySdvGlossary(
  text: string,
  tokens?: readonly GlossaryToken[],
): string;
```

**要点**：
- `protectSdvTerms`：按 en 长度降序、`\b` 词边界、大小写不敏感扫描；命中替换为 `\u0000GLOSS{n}\u0000` 之类稳定 token，记录 `{token, zh}`。避免 Seasonal 与 Season 的子串误替换（长词优先 + 边界）。
- `applySdvGlossary`：① 若给 tokens，逐一把 token 替换回 `zh`；② 误译后处理表（如 `朱尼摩|朱尼莫 → 祝尼魔`），只做**已知**误译，不猜测。
- 集成进 `translateText`：`const { protected, tokens } = protectSdvTerms(source)` → 对 `protected` 分段/翻译/缓存 → `pieces.join(sep)` → `applySdvGlossary(joined, tokens)` 写入 `result.text`。`translateBatch` 自动受益。
- **翻译只外发（占位保护后的）文本**，不携带术语表/Key/token；校正完全本地。
- `translationErrorMessage`（Q2）：5 类文案全部去掉"iOS 翻译"引导，改为"在线翻译暂不可用，请稍后重试（已保留原文）"等轻量提示。

### 3.5 `useAppState.tsx`：启动自动校验（R65/Q1/Q7）

**新增两个 provider 局部 ref**：

```ts
const validatedKeyRef = useRef('');        // 去重：记录"已校验过的 key"（setKey/clearKey 时清空）
const autoValidatedOnceRef = useRef(false); // 幂等：保证启动只跑一次
```

**静默校验（零 Toast，Q1）**：

```ts
/** 稳定依赖：只用模块函数 + dispatch，不读 state.apiKey（从参数传入） */
const validateSilent = useCallback(async (key: string): Promise<void> => {
  if (stateRef.current.keyStatus !== 'unset') return;   // 防重复
  if (validatedKeyRef.current === key) return;          // 与防抖去重
  validatedKeyRef.current = key;
  dispatch({ type:'SET_KEY_STATUS', status:'checking', tier:'standard', userName:null, message:'正在识别…' });
  try {
    const result = await validateKey(key);              // 仅 validate.json
    dispatch({ type:'SET_KEY_STATUS',
      status: result.valid ? 'valid' : 'invalid',
      tier: result.valid ? result.tier : 'standard',
      userName: result.valid ? result.userName : null,
      message: result.message });                       // 只更新状态行，不 pushToast
  } catch (error) {
    dispatch({ type:'SET_KEY_STATUS', status:'error', tier:'standard',
      userName:null, message: formatError(error) });    // 静默降级文案
  }
}, []);
```

**一次性启动 effect（空依赖，不把 `validate`/`validateSilent` 放进依赖数组）**：

```ts
useEffect(() => {
  if (autoValidatedOnceRef.current) return;
  autoValidatedOnceRef.current = true;
  const key = stateRef.current.apiKey.trim();
  if (!key || stateRef.current.keyStatus !== 'unset') return;  // 空 Key 跳过
  void validateSilent(key);
  // eslint-disable-next-line react-hooks/exhaustive-deps —— 刻意空依赖
}, []);
```

**用户主动 `validate()`**：保持现有行为（空 Key 弹"请先填写"、成功/失败 Toast），但在开头写 `validatedKeyRef.current = key`；`setKey`/`clearKey` 里重置 `validatedKeyRef.current = ''`，确保用户改 Key 后能重新校验。

**`pushManifestToasts` 简化（Q7）**：

```ts
function pushManifestToasts(modCount: number, pushToast: ToastFn): void {
  if (modCount === 0) {
    pushToast('未在压缩包中识别到模组，请确认 zip 内含 manifest.json', 'info');
  }
  // 有识别结果：不弹 Toast，以模组库列表为准
}
```

同时删除 `uploadFolderZip`/`uploadSingleZips` 中的"已导入 N 个模组""已识别 N 个模组文件夹"Toast；保留 `skipped`/`duplicateNames`/超大文件预警/损坏包错误 Toast。

**两态汇总 Toast（R69）**：`checkUpdates` 删除 `unknownCount`，改 `degradedCount`；文案 `检测完成：${outdatedCount} 个有新版本${outdatedCount===0 && degradedCount>0 ? '（部分未获取到线上版本）' : ''}`，绝不出现"无法检测"。`checkOneUpdate` 删除 unknown 分支，catch 返回 `latest`+degraded，Toast 用温和文案。

---

## 4. 程序调用流程（Mermaid 时序图）

### 4.1 ① 启动 → 自动校验已存 Key（R65/Q1）

```mermaid
sequenceDiagram
    participant App as AppStoreProvider
    participant Ref as autoValidatedOnceRef
    participant VS as validateSilent
    participant NX as nexusApi.validateKey
    participant RD as workspaceReducer
    UI->>App: 挂载
    App->>App: hydrateLibrary()
    App->>Ref: 检查 once
    alt 未跑过 & storedKey非空 & keyStatus==='unset'
        Ref-->>App: 通过
        App->>VS: validateSilent(key)
        VS->>VS: validatedKeyRef 去重
        VS->>RD: SET_KEY_STATUS(checking)
        VS->>NX: validate(key) → validate.json
        alt valid
            NX-->>VS: {valid,tier,userName}
            VS->>RD: SET_KEY_STATUS(valid) 状态行更新
        else invalid/401/429/网络
            NX-->>VS: throw / invalid
            VS->>RD: SET_KEY_STATUS(invalid|error, formatError)
        end
        Note over VS,RD: 全程零 pushToast（Q1）
    else 已跑过 / 空 Key / 非 unset
        Ref-->>App: 跳过
    end
```

### 4.2 ② 上传 → 全局找 manifest → 拆多模组 → 展开（R70/R67）

```mermaid
sequenceDiagram
    participant U as UploadZone
    participant H as useAppState
    participant Z as zipService
    participant FS as fsTree
    participant DB as dbService
    participant L as LocalModLibrary
    U->>H: uploadFolderZip(file)
    H->>Z: parseModsZip(file,'folder-zip',onProgress)
    Z->>Z: JSZip 解压 → FlatFileItem[]（过滤系统项）
    Z->>Z: findAllManifestLocations(items) 全局递归
    Z->>Z: splitTreeByManifests：子模组优先认领，父剔除子树
    loop 每个 manifest location
        Z->>FS: buildTreeFromPaths(slice.items)
        Z->>Z: buildModFromLocation → LocalMod(rootFolder=末级名, groupPath)
    end
    Z->>Z: 计算 groups（parentPath → childIds）
    Z-->>H: ModParseOutcome{mods, groups, skipped}
    H->>H: pushManifestToasts(mods.length)（仅 0 个时一条提示）
    H->>DB: saveMod(each) + saveMeta(schemaVersion=4)
    H->>L: ADD_LOCAL_MODS → state.localMods
    L->>L: 按 groupPath 分组，childIds>1 显示分组头 + 展开/收起
```

### 4.3 ③ 检测 → 版本对比 → 两态（R69/Q9）

```mermaid
sequenceDiagram
    participant C as LocalModCard
    participant H as useAppState
    participant US as updateService
    participant NX as nexusApi
    participant DB as dbService
    C->>H: checkOneUpdate(id)
    H->>US: detectModUpdate(mod, apiKey)
    alt manifest=null 或 nexusModIds=[]
        US-->>H: {status:'latest', degraded:true, note:温和}
        Note over US: 不发请求
    else 有 modId
        loop 每个 modId
            US->>NX: fetchFiles(modId) → files.json
            NX-->>US: ModFile[]
        end
        US->>US: pickLatestFile → version → compareVersions
        alt 本地 < 线上
            US-->>H: {status:'outdated', updateInfo}
        else 相等/更高/不可比/失败
            US-->>H: {status:'latest', note?, degraded?}
        end
    end
    Note over US,NX: 全程不调用 download_link.json（非 Premium 铁律）
    H->>DB: saveMod(两态结果)
    H->>C: APPLY_UPDATE_RESULT → 两态 chip + 可选注记
```

### 4.4 ④ 下载页识别 → 精确前置 + ID（R66）

```mermaid
sequenceDiagram
    participant M as ModCard
    participant PP as precisePrerequisites
    participant RQ as requirements.ts
    participant DB as PREREQUISITE_DB
    participant PL as PrerequisiteList
    M->>M: 说明区两态（在线/原文），无 iOS 按钮
    M->>PP: extractPrecisePrerequisites(mod.meta.description, DB)
    PP->>RQ: extractRequirements(原始 BBCode)
    RQ-->>PP: items[{text, modIds}]
    loop 每个 item
        PP->>DB: modIds → name/id；text 严格匹配 name/aliases(modId非空)
        PP->>PP: 按 modId 去重保序（SMAPI 无特殊分支，null 跳过）
    end
    PP-->>M: PrecisePrerequisite[]
    M->>M: 标签行 chip = 精确前置数
    M->>PL: items={precise}
    alt 有前置
        PL->>PL: 每行 "名称 · ID n" → apiPath.modPage(n) 可点
    else 无前置
        PL->>PL: "该模组未标注明确前置"
    end
    Note over M,PL: 不渲染 Requirements/Notes 区块与来源 chip（Q3 数据保留）
```

### 4.5 ⑤ 翻译 → 术语校正（R71/Q13）

```mermaid
sequenceDiagram
    participant C as ModCard/LocalModCard
    participant T as translationService
    participant G as sdvGlossary
    participant EP as MyMemory 端点
    C->>T: translateText(text)
    T->>G: protectSdvTerms(text) 命中 en → 占位符
    G-->>T: {protected, tokens}
    T->>T: splitSegments(protected) + 缓存查
    T->>EP: GET ?q=protectedText（只外发文本）
    EP-->>T: translatedText
    T->>T: applySdvGlossary(joined, tokens) 还原译名 + 误译替换
    T-->>C: TranslationResult.text（Wiki 通名）
    Note over T,G: 模组名拿不准保留英文，不硬译；校正纯本地
```

---

## 5. UI 组件改造契约

> 统一约定：读 `state` / 调 `actions` 走 `useApp()`；服务直调只用于翻译/解析纯函数；所有按钮沿用 `tap-target`（≥44px）与 `.chip--*`/`.app-card`，浅色田园风 CSS 变量不变。

### 5.1 `ApiKeyPanel.tsx`（状态行，Q1）

| 项 | 契约 |
| --- | --- |
| 读 state | `apiKey`、`keyStatus`、`keyMessage`、`userName` |
| 调 actions | `setKey`、`clearKey`、`validate` |
| 局部 state | `showKey`（显示/隐藏） |
| 改动 | **删除** `validatedKeyRef` 与其 import（`useRef`）；防抖回调直接 `actions.validate()`（去重由 provider 的 `validatedKeyRef` 统一承担，避免双重真相） |
| 状态行 | `role="status"` 沿用；文案来自 `state.keyMessage`（启动静默校验后自动变"有效 · 用户名"）；Q1 下 provider 不弹 Toast |

### 5.2 `ModCard.tsx`（去 iOS / 去 Requirements / 精确计数）

| 项 | 契约 |
| --- | --- |
| 读 state | `selectedFiles`、`includeChinese` |
| 调 actions | `selectFile`、`toggleChinese` |
| 服务 | `translateText`（在线翻译，自动含术语校正）、`translationErrorMessage` |
| 局部 state | `showFiles`、`imageFailed`、`mode:'online'\|'original'`、`translatedText`、`loading` |
| 删除 | `handleIosTranslate`、`iosHint`、`TranslationMode='ios'` 分支、iOS 按钮与说明段、`copyText` import（若不再使用） |
| 计算 | `const precise = useMemo(()=>extractPrecisePrerequisites(mod.meta.description ?? '', PREREQUISITE_DB), [mod.meta.description])` |
| 渲染 | 标签行 chip `需前置 {precise.length} 项`；`<PrerequisiteList items={precise} />`；说明区沿用 `desc-scroll` 可滚动 |

### 5.3 `PrerequisiteList.tsx`（精确前置清单）

| 项 | 契约 |
| --- | --- |
| props | `{ items: PrecisePrerequisite[] }`（替换原 `{ info: RequirementsInfo }`） |
| 局部 state | `expanded`（展开/收起）、`useId` |
| 标题 | `所需前置 · {items.length} 项`（chip `chip--prereq`） |
| 每条 | 一行 `<a href={item.url} target="_blank">`：文字 `名称 · ID {modId}`；`item.note` 可选浅色小字 |
| 缺省 | `该模组未标注明确前置` |
| 删除 | Requirements/Notes 区块、来源 chip、`RequirementsInfo` import（Q3 数据层保留，仅 UI 不消费） |

### 5.4 `LocalModCard.tsx`（布局 + 两态 chip，R68/R69/Q8）

| 项 | 契约 |
| --- | --- |
| 读 state | `selectedPackIds`、`checkingIds` |
| 调 actions | `togglePackSelect`、`openFolder`、`checkOneUpdate`、`removeLocalMod` |
| 服务 | `translateText`、`translationErrorMessage` |
| 局部 state | `nameTranslated`、`translating`（**删除** `iosHint`） |
| 顶行 | `flex flex-wrap`：勾选框 ｜ 名称按钮（`line-clamp-2` 去 `truncate`，译文态"原名"不截断）｜ **右侧**文件信息 `ml-auto text-right`（窄屏 `flex-wrap` 折行，Q8） |
| 次行 | 名称下方独立行：翻译名称 / 原文切换（失败 Toast + 保留原文，**无 iOS 引导**，Q2） |
| 状态行 | 两态 chip：`latest`→`已是最新版`、`outdated`→`有新版本 v{version}`；`checking` 指示；`lastCheckedAt===null` 时显示中性文本"尚未检测"（非 chip） |
| 注记行 | `note`（降级温和文案）非空时浅色小字一行；**删除** `unknown` 的 `checkError` 行、"manifest 识别于…"、"未找到 manifest.json…"第三态说明 |
| 操作行 | 更新检测 / 打开 N 网（outdated 时"查看新版本"）/ 移除；`statusMeta` 删 `unknown`、`syncMeta` 不变 |
| 删除 | `statusMeta.unknown`、`iosHint` 块、`copyText` import（若不再使用） |

### 5.5 `UploadZone.tsx`（简化说明）

| 项 | 契约 |
| --- | --- |
| 读 state | `uploadProgress`（进度） |
| 调 actions | `uploadFolderZip`、`uploadSingleZips` |
| 改动 | 删 `softMb`/`hardMb` 计算与 `APP_CONFIG` import（Q6）；静态说明改一句："上传把 Mods 文件夹所有模组一起压缩的 zip，工具会自动识别每个模组。" |
| 删除 | "已识别 manifest：…"逐模组段落（L114–125）、"N 个模组未找到 manifest.json…"段落（L126–130）、`recognizedMods`/`missingCount` 变量 |
| 保留 | 双入口 + 拖放 + `<ProgressBar>`；真超大文件预警在 `useAppState` 流程内保留 |

### 5.6 `LocalModLibrary.tsx`（分组展开）

| 项 | 契约 |
| --- | --- |
| 读 state | `localMods`、`selectedPackIds`、`checkingIds`、`explorer`、`libraryHydrated` |
| 调 actions | `checkUpdates`、`exportLibrary`、`clearLocalLibrary`、`togglePackSelect` 等（经 `LocalModCard`） |
| 局部 state | `sort`、`showIds`、`showGitHub`、`exportFormat` + **新增** `expandedGroups: Record<string, boolean>`（Q12） |
| 分组 | `useMemo`：按 `mod.groupPath` 非空分组 → 每组一个分组头（父文件夹名 + "N 个子模组" + 展开/收起按钮）；`childIds>1` 才显示展开控件；展开后复用 `<LocalModCard>` 卡片列表；无 `groupPath` 的模组走原平铺列表 |
| 排序 | `statusOrder: Record<UpdateStatus, number> = { outdated:0, latest:1 }`（删 `unknown`） |

### 5.7 `GitHubSetupGuide.tsx`（预置预填，R72）

| 项 | 契约 |
| --- | --- |
| 读 state | `github.owner/repo/branch/basePath/status/error/connectedAt` |
| 调 actions | `configureGitHub`、`testGitHubConnection`、`clearGitHubConfig` |
| 局部 state | `token`（**唯一**不含默认值的字段）、`owner`/`repo`/`branch`/`basePath` 初始值来自 `state.github`（已由 `defaultGitHubSettings()` 预填） |
| 文案 | `STEPS` 第 4 步示例仓库改为 `LightSB/stardew-mods-cloud`；placeholder 指向默认值；强调 token 仅本机 localStorage |

---

## 6. 共享知识补充

### 6.1 两态降级文案约定（禁用词清单）

| 类别 | 内容 |
| --- | --- |
| **允许输出** | `outdated` → `有新版本 v{X}`（X 取 `updateInfo.version`）；`latest` → `已是最新版`；降级注记 → `暂未获取到线上版本，稍后可重新检测`（`UPDATE_MESSAGES.noFiles`/`noManifest` 同值） |
| **禁用词（全局零残留）** | `无法检测`、`N 网该模组暂无可下载文件`、`缺少 manifest 或更新键，无法检测`、`未找到可用文件`、`本地版本较新`、`检测失败` 原文、`unknown`（作为 status 值） |
| **规则** | 正常检测 `note=''`/`degraded=false`；降级 `status='latest'`+`degraded=true`+温和 note；降级结果不缓存；UI 不渲染第三态 chip/灰底说明行；原始 error 文案不进 UI（隐私），只经 `formatError` 写状态行（Key 校验路径） |

### 6.2 manifest 全局定位与父子归属约定

- 全局递归、**大小写不敏感**匹配 `manifest.json`；跳过 `__MACOSX`/`.DS_Store`/`Thumbs.db`/`._*`。
- 每个 manifest 所在文件夹 = 一个模组边界；`fileTree` = 该文件夹整棵子树；字段从该 manifest 解析。
- `rootFolder` = 末级文件夹名（Q10），与 `resolveModFolderName` 一致；重名由 `packTreeToZip` 的 `-2` 后缀处理。
- 父子归属（Q11）：`G.folderPath` 是 `F.folderPath` 严格后代 → G 优先认领，G 子树从 F 剔除；F 的直接散文件保留给 F；无父 manifest 时散文件忽略。
- `groups` 按 `groupPath` 聚合；UI 只在 `childIds.length>1` 时展示分组头 + 展开/收起（Q12）。
- single-zip：1 个 manifest = 1 模组；同名外层目录天然成为 `folderPath`/`rootFolder`。

### 6.3 精确前置命中规则（R66）

1. 数据源**只**是 `mod.meta.description`（原始 BBCode）的 Requirements 段落，经 `extractRequirements` 得到 `{text, modIds}`；段落外正文永不入列。
2. `modIds` → 精确前置（N 网 ID 明确）；名称优先取知识库，未命中显示 `模组 {id}`。
3. 段落纯文本严格匹配知识库 `name`/`aliases`（ASCII 短词词边界，中文 includes），且 `modId !== null` 才补入。
4. SMAPI **无** `isBaseline` 特殊分支；仅文本命中或 ID 2400 出现时才入列（Q4）。
5. `modId:null` 条目（Custom Music 等）跳过（Q5）。
6. 按 `modId` 去重保序；无前置返回 `[]`，UI 显示"该模组未标注明确前置"。

### 6.4 术语校正与占位保护约定（R71）

- 术语表只收游戏世界通名，`{en,zh,note?}`；模组名拿不准保留英文，**禁编造**（Q13/Q14）。
- `protectSdvTerms` 在**翻译前**把命中 en 替换为稳定占位符（长词优先 + 词边界，避免子串误替换）；仍是纯文本，可外发。
- `applySdvGlossary` 在**翻译后**还原占位符为 zh + 已知误译后处理（如 `朱尼摩→祝尼魔`），纯函数、可单测、零网络。
- 只外发文本；不携带 Key/token/术语表；`translationErrorMessage` 去 iOS 引导。

### 6.5 启动校验幂等约定（R65）

- `autoValidatedOnceRef` 保证 effect 只跑一次；effect **空依赖**，不把 `validate`/`validateSilent` 放依赖数组。
- `validateSilent` 只用模块函数 + `dispatch` + `stateRef.current`，依赖数组 `[]`。
- provider `validatedKeyRef` 去重；`setKey`/`clearKey` 时清空，保证改 Key 后可重校。
- 自动路径零 Toast（Q1）；用户主动 `validate()` 保留 Toast 反馈。

### 6.6 清理清单（去 iOS / 去 Notes 展示 / 两态收敛 / 拆分逻辑替换 / 悬空引用）

| 位置 | 必须删除/收敛 | 原因 |
| --- | --- | --- |
| `ModCard.tsx` | `handleIosTranslate`、`iosHint`、`mode==='ios'` 分支、iOS 按钮、`copyText` import、`TranslationMode='ios'` | Q2 + `noUnusedLocals` |
| `LocalModCard.tsx` | `iosHint` 块、`copyText` import（若不再使用）、`statusMeta.unknown`、`unknown` 的 `checkError` 行、manifest 第三态说明行 | Q2/R69 + 清理 |
| `PrerequisiteList.tsx` | `RequirementsInfo` import、Notes 区块、来源 chip | R66；`requirements.ts` 数据保留 |
| `types/domain.ts` | `TranslationMode` 的 `'ios'` 成员（全库仅 ModCard 引用，已确认） | Q2 |
| `types/workspace.ts` | `UpdateStatus` 的 `'unknown'` 成员 | Q9 |
| `updateService.ts` | `status:'unknown'` 全部分支、`UPDATE_MESSAGES` 旧禁用词值 | R69 |
| `workspaceReducer.ts` | `RESET_UPDATE_RESULT` 的 `'unknown'` | Q9 |
| `useAppState.tsx` | `unknownCount`、`result.status==='unknown'` 分支、"已导入/已识别文件夹"Toast | R67/R69 |
| `zipService.parseModsZip` | 顶层文件夹 `folders`/`specs` 拆分逻辑、`findManifestPath` 限深调用（仅新路径不用；函数本身保留） | R70 |
| `UploadZone.tsx` | `APP_CONFIG` import、`softMb`/`hardMb`、`recognizedMods`/`missingCount` | R67/Q6 + `noUnusedLocals` |
| `ApiKeyPanel.tsx` | `useRef` import、`validatedKeyRef` | R65 去重职责上移 |

> 完成后以 `npm run build`（`tsc -b && vite build`）为零悬空引用的判据；任何 `noUnusedLocals`/`noUnusedParameters` 报错按本表逐项清除。

### 6.7 零回归底线清单（工程师自检）

- [ ] `buildDownloadPlan` / `runPlanAndRecord` / `executeDownloadPlan` / `nexusApi` / `downloadService` / `githubService` / `dbService` / `exportService` 一字未改。
- [ ] 检测路径只调 `files.json`，`download_link.json` 调用次数 = 0（测试断言）。
- [ ] `findManifestPath`/`extractManifest`/`buildTreeFromEntries` 签名未变，云端拉取与 v4/v5 测试通过。
- [ ] `extractNotes`/`NotesItem`/`requirementsInfo.notes` 数据与函数保留。
- [ ] token/Key 不进代码/日志/Toast 详情；翻译只外发文本。
- [ ] `npm run build` + `npm test` 全绿；历史 Tab 未复活；零新增运行时依赖。

---

## 7. 待明确事项（技术取舍 + 推荐）

| # | 取舍 | 推荐 |
| --- | --- | --- |
| A1 | `UpdateStatus` 收敛后，`checkError` 字段保留还是删除 | **保留**（兼容字段，语义=温和注记），以最小改动过 `tsc` 与旧测试（Q9 允许）；新增 `note`/`degraded` 为语义首选 |
| A2 | 首检前（无检测结果）状态如何显示 | `lastCheckedAt===null` 时渲染中性文本"尚未检测"，**不渲染第三态 chip**；`updateStatus` 仍两态，不引入枚举 |
| A3 | `groups` 是否持久化 | `groupPath` 挂 `LocalMod` 由结构化克隆自动持久化；展开态**不**持久化（组件局部 state），刷新后仍分组但收起 |
| A4 | 术语表初始收录范围 | 只收 14 条高频通名（§3.4），模组名一律保留英文；后续版本按反馈扩充，**绝不编造**（Q13/Q14） |
| A5 | 占位符机制是否会被 MyMemory 改写 | 用 `\u0000GLOSS{n}\u0000` 稳定 token；单测覆盖"占位保护→还原→误译替换"全链路；若实测端点改写 token，退回纯误译后处理（不影响其它功能） |
| A6 | `RESET_UPDATE_RESULT` 初值 | `latest` + 空 note + `degraded:false` + `lastCheckedAt:null`（配合 A2 的中性显示） |
| A7 | 老用户 IDB 中 `github.owner/repo` 为空 | `HYDRATE_LIBRARY` 用 `defaultGitHubSettings()` 对空值回填默认（R72），不覆盖用户已填值；token 仍不落默认值 |

---

# Part B：任务分解

## 8. 依赖包（零新增运行时依赖）

```
- 运行时：沿用 jszip@^3.10.1 / react@^18.3.1 / react-dom@^18.3.1（无新增）
- 开发/测试：沿用 vitest@^2.1.9 / jsdom@^29.1.1 / fake-indexeddb@^6.2.8（无新增）
- 说明：术语表为数据文件、校正为纯函数、精确前置为纯函数，均不需要新依赖；
  Tailwind 3.4 内置 line-clamp-2，无需新增插件。
```

## 9. 增量任务列表（Y1–Y5，有序、含依赖）

> 粒度顺序：类型/数据/工具函数 → 服务层 → 状态层 → 组件层 → 集成清理 + 测试适配 + 交付验证。共 5 个任务（符合 ≤5 硬上限，集成清理与测试适配合并为 Y5）。

| 编号 | 文件 | 类型 | 依赖 | 说明 |
| --- | --- | --- | --- | --- |
| **Y1** | `src/types/domain.ts`、`src/types/workspace.ts`、`src/config/index.ts`、`src/data/sdvGlossary.ts`、`src/utils/precisePrerequisites.ts`、`src/data/prerequisites.ts` | 改/新 | — | 落地全部类型与纯函数/数据：`PrecisePrerequisite`、`UpdateStatus` 两态、结果/LocalMod 增量字段、`ModParseOutcome.groups`、`APP_CONFIG.github` 默认值；新建术语表与 `extractPrecisePrerequisites`（含 `strictAliasHit`）。`prerequisites.ts` 仅注释更新 |
| **Y2** | `src/services/zipService.ts`、`src/services/updateService.ts`、`src/services/translationService.ts` | 改 | Y1 | 核心重构与两态重写：new `findAllManifestLocations`/`splitTreeByManifests`/`buildModFromLocation` + 重写 `parseModsZip`（保留旧函数）；两态 `decideUpdateStatus`/`detectModUpdate`/`detectAllUpdates` + 温和 `UPDATE_MESSAGES`；`protectSdvTerms`/`applySdvGlossary` 接入 `translateText`，`translationErrorMessage` 去 iOS |
| **Y3** | `src/hooks/useAppState.tsx`、`src/hooks/workspaceReducer.ts`、`tests/fixtures.ts` | 改 | Y1,Y2 | 状态层：`validateSilent` + 一次性 effect + `validatedKeyRef` 去重；`pushManifestToasts` 简化、两态汇总 Toast、删识别明细 Toast；`defaultGitHubSettings()` 预填、`RESET_UPDATE_RESULT`/`HYDRATE_LIBRARY` 两态与默认值；`fixtures.ts` 为 mock 补新字段默认值 |
| **Y4** | `src/components/ApiKeyPanel.tsx`、`src/components/ModCard.tsx`、`src/components/PrerequisiteList.tsx`、`src/components/workspace/LocalModCard.tsx`、`src/components/workspace/UploadZone.tsx`、`src/components/workspace/LocalModLibrary.tsx`、`src/components/workspace/GitHubSetupGuide.tsx` | 改 | Y1,Y3 | 组件层：按 §5 契约逐组件改造；去 iOS/去 Notes 展示/精确前置清单、布局重排与两态 chip、上传简化、分组展开、GitHub 预填 |
| **Y5** | `tests/v6.test.ts`（新）、`tests/v3.test.ts`、`tests/v5-extra.test.ts`、`src/index.css`（仅核对无需改） | 新/改/清理 | Y1–Y4 | 集成清理 + 测试适配 + 交付验证：按 §6.6 清零悬空引用；新增 v6 测试（精确前置、多 manifest 拆分、两态真实结构 mock、`download_link.json` 零调用、术语校正、GitHub 默认值）；改 v3/v5-extra 中 `unknown`/第三态断言；跑 `npm run build` + `npm test` 全绿 |

> 依赖说明：Y1 为纯类型/数据基础，独立可先行；Y2 依赖 Y1 类型；Y3 依赖 Y1 类型与 Y2 服务签名；Y4 依赖 Y3 的 state/action 契约；Y5 集成全部并验证。关键路径 `Y1 → Y2 → Y3 → Y4 → Y5`。

## 10. 任务依赖图（Mermaid）

```mermaid
graph LR
    Y1[Y1 类型/数据/工具函数] --> Y2[Y2 服务层：manifest重构+两态+术语]
    Y1 --> Y3[Y3 状态层：启动校验+reducer]
    Y2 --> Y3
    Y1 --> Y4[Y4 组件层：7 个组件契约]
    Y3 --> Y4
    Y1 --> Y5[Y5 集成清理+测试适配+交付验证]
    Y2 --> Y5
    Y3 --> Y5
    Y4 --> Y5
```

---

> **交付判据（给工程师）**：按 Y1→Y5 一次性落地；`npm run build` 与 `npm test` 全绿；实机 mock 验证检测两态与 manifest 多子模组拆分；下载 Tab / 工作区主流程零回归；隐私铁律、非 Premium 铁律、零新增依赖全部满足。
