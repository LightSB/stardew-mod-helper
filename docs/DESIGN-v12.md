# 星露谷模组下载助手 · v12 增量系统设计与任务分解

> 作者：高见远（Gao，Architect）
> 基线：`docs/PRD-v12.md`（v11 实现基线）；采信 PRD 决策 1–5，不推翻。
> 性质：**增量设计，只写设计不写实现代码**；不改 `src/` 下任何文件。
> 技术栈不变：Vite + React 18 + TS + Tailwind + vite-plugin-pwa；Vitest + jsdom；**零新增 npm 依赖**。
> 硬约束：不碰下载主流程 / `files.json` 只读铁律 / API Key / token 隐私；`writeManifest` 是唯一写 manifest 的 state 入口（R2a/R4a/R4b 共用）。

---

## 1. 实现方案总览

### 1.1 四个需求的落地方式

| 需求 | 落地方式 | 核心改动点 |
| --- | --- | --- |
| **R1** 平铺 + 完整路径 | 删视图层聚合，保留排序；新增纯路径拼接函数统一兜底 | `LocalModLibrary` 删 `ModGroup`/`groups-flat`/`expandedGroups` → `sorted.map`；`LocalModCard` 改读 `formatModFullPath(mod)` |
| **R2a** manifest 可编辑落库 | 新弹窗载入全文 → 统一入口校验/写 Blob/同步字段/标脏/落库；校验失败就地报错 | `FileTreeExplorer` 分流 + `ManifestEditDialog`；`writeManifest` 复用 `editTree` 标脏口径 |
| **R2b** 图片预览 | 扩展名 + mime 双判 → objectURL `<img>`；布局图片在上、操作在下；关闭释放 URL | `fsTree.isImageFile` + `ImagePreviewDialog` |
| **R3** 菜单不缩放 + 竖排 | 菜单改 fixed 锚定按钮 rect、视口夹紧；格式区 `flex-col`；新增批量后缀菜单行 | `LibraryActionsMenu` 定位加固 + 竖排 + 可选回调 props |
| **R4a** 译文写入本地 | 卡片新增「写入本地 / 还原原名」；改 Name 后走统一入口；原文存 `originalName`（不写 manifest） | `LocalModCard` 两个 handler + `zipService.patchManifestName` |
| **R4b** 批量追加后缀 | 菜单入口 → 弹窗（N/M 预览、空值校验、二次确认）→ state 层逐模组调统一入口，失败隔离、汇总反馈 | `BatchSuffixDialog` + `appendNameSuffixToAll` |

### 1.2 架构模式与选型

| 层 | 选型（沿用） | 本版用法 |
| --- | --- | --- |
| 视图 | React 18 函数组件 + 局部 `useState` | 三个新弹窗均有独立局部态；编辑态不入全局 state |
| 状态 | `useReducer` + Context（`useAppState`） | **不新增 action**；复用 `REPLACE_LOCAL_MOD` |
| 纯函数 | `src/utils/*` | `fsTree` / `format` 新增纯函数，不改入参、可单测 |
| 领域解析 | `src/services/zipService.ts` | manifest 校验与 Name 改写的**唯一来源** |
| 持久化 | `src/services/dbService.ts` | 复用 `saveMod`，不新增 store、不改 schemaVersion |
| 样式 | Tailwind + 现有 `.tap-target` / `.app-card` / `.modal-mask` | 触控区 ≥44px；不用 `100vw` 参与关键宽度 |

### 1.3 关键不变量

1. **单一写入口**：只有 `writeManifest` 会改写 manifest 文本并同步 LocalMod 字段；`appendNameSuffixToAll` 内部逐个调用它，不得另写 dispatch/save 路径。
2. **单一校验源**：manifest 合法性只在 `zipService.parseManifestText` 判定。
3. **单一路径拼接**：完整路径只在 `formatModFullPath` 生成。
4. **原文不落地到文件**：`originalName` 只是 LocalMod 可选字段；manifest 文件内容只含 Name 的改写结果。
5. **失败即不落库**：校验或保存失败的模组，内存态与文件树均不变（R4a 可回滚重试）。

---

## 2. 文件清单

### 2.1 改动 / 新增文件总表

| # | 相对路径 | 性质 | 需求 | 关键函数签名 / 改动要点 |
| --- | --- | --- | --- | --- |
| 1 | `src/types/workspace.ts` | 改 | R4a/R4b | `LocalMod.originalName?: string`；新增 `WriteManifestReason` / `WriteManifestResult` / `BatchSuffixSummary` |
| 2 | `src/utils/format.ts` | 改 | R1 | `formatModFullPath(mod: Pick<LocalMod,'groupPath'\|'rootFolder'\|'cloudFolderName'>): string` |
| 3 | `src/utils/fsTree.ts` | 改 | R2a/R2b | `writeTextToNode(tree: FSTreeNode[], nodeId: string, blob: Blob): FSTreeNode[]`；`isImageFile(name: string, mime?: string): boolean` |
| 4 | `src/utils/normalizeLocalMod.ts` | 改 | R4a | 可选字段透传 `originalName`（与 `note`/`groupPath` 同模式） |
| 5 | `src/services/zipService.ts` | 改 | R2a/R4a | 新增导出 `parseManifestText(text: string): ManifestTextParse`；`patchManifestName(text: string, name: string): string` |
| 6 | `src/hooks/useAppState.tsx` | 改 | R2a/R4a/R4b | `AppActions` 新增 `writeManifest`、`appendNameSuffixToAll`；内部实现在 `editTree` 旁 |
| 7 | `src/components/workspace/LocalModLibrary.tsx` | 改 | R1/R4b | 删聚合与折叠；`sorted.map`；接 `onBatchAppendSuffix` 与批量弹窗挂载 |
| 8 | `src/components/workspace/LocalModCard.tsx` | 改 | R1/R4a | 完整路径；`handleWriteTranslation` / `handleRestoreOriginal`；二次确认与失败保留译文 |
| 9 | `src/components/workspace/FileTreeExplorer.tsx` | 改 | R2a/R2b | `openNode` 四路分流；接两个新弹窗 |
| 10 | `src/components/workspace/ManifestEditDialog.tsx` | **新增** | R2a | `ManifestEditDialogProps { title, nodeId, initialText, onCancel, onSave }` |
| 11 | `src/components/workspace/ImagePreviewDialog.tsx` | **新增** | R2b | `ImagePreviewDialogProps { title, node, onClose, onDownload, onDelete }` |
| 12 | `src/components/workspace/BatchSuffixDialog.tsx` | **新增** | R4b | `BatchSuffixDialogProps { mods, total, onCancel, onConfirm }` |
| 13 | `src/components/workspace/LibraryActionsMenu.tsx` | 改 | R3a/R3b/R4b | fixed 定位加固、格式竖排、`onBatchAppendSuffix?` / `batchSuffixDisabled?` |
| 14 | `tests/v12-feature.test.ts(x)` | **新增** | R1–R4 | 纯函数 / 统一入口 / 弹窗 / 菜单用例（见 §7） |
| 15 | `docs/DESIGN-v12.md` | **新增** | — | 本文档 |
| 16 | `docs/class-diagram-v12.mermaid` | **新增** | — | 类图（见 §3） |
| 17 | `docs/sequence-diagram-v12.mermaid` | **新增** | — | 时序图（见 §4） |

### 2.2 明确不改的文件（避免误改）

| 文件 | 原因 |
| --- | --- |
| `src/hooks/workspaceReducer.ts` | 复用 `REPLACE_LOCAL_MOD`，**不新增 action** |
| `src/services/dbService.ts` | 复用 `saveMod`，不改 schemaVersion / store |
| `src/services/updateService.ts` | 复用 `extractNexusModIds` |
| `src/services/downloadService.ts` / `nexusApi.ts` / `exportService.ts` | 下载主流程 / API Key / files.json 只读铁律 |
| `tests/v12-bugfix.test.ts` | 保留 V12-1~V12-9 全部断言（R3b 必须兼容其 DOM 契约，见 §6-8） |

### 2.3 统一入口精确契约（最高优先级）

```ts
// AppActions 新增（src/hooks/useAppState.tsx）
writeManifest(modId: string, nodeId: string, text: string): Promise<WriteManifestResult>;
appendNameSuffixToAll(suffix: string): Promise<BatchSuffixSummary>;

// 类型定义（src/types/workspace.ts）
type WriteManifestReason =
  | 'MOD_NOT_FOUND'
  | 'MANIFEST_NODE_NOT_FOUND'
  | 'INVALID_JSON'
  | 'NOT_JSON_OBJECT'
  | 'SAVE_FAILED';

type WriteManifestResult =
  | { ok: true; mod: LocalMod }
  | { ok: false; reason: WriteManifestReason; message: string };

interface BatchSuffixSummary {
  total: number;    // 作用范围内模组总数（全部本地模组）
  updated: number;  // 成功写入并落库
  skipped: number;  // 幂等跳过（已以该后缀结尾）
  failed: number;   // 缺 manifest / JSON 非法 / 保存失败
}
```

**`writeManifest` 执行契约（顺序固定）**

| 步 | 动作 | 失败出口 |
| --- | --- | --- |
| 1 | `stateRef.current.localMods` 按 `modId` 取模组 | `MOD_NOT_FOUND`「未找到该模组」 |
| 2 | `fsTree.findNode` 按 `nodeId` 取文件节点 | `MANIFEST_NODE_NOT_FOUND`「未找到 manifest.json 文件」 |
| 3 | `zipService.parseManifestText(text)` 校验 + 归一化 | `INVALID_JSON` / `NOT_JSON_OBJECT` |
| 4 | `fsTree.writeTextToNode` 生成新树（新 Blob、保留 mime、重算 size） | — |
| 5 | 同步字段 + 清检测缓存 + 标脏（规则见 §3.2） + `originalName` 规则 O1–O3 | — |
| 6 | **`await dbService.saveMod(nextMod)` 成功后再 `dispatch REPLACE_LOCAL_MOD`** | `SAVE_FAILED`「本地保存失败，刷新后可能丢失」 |

> 错误处理约定：**校验/保存失败时既不 dispatch 也不落库**，内存态不变；`message` 为可直接展示的中文文案；`writeManifest` 内部**不 pushToast**，由调用方决定展示位置（R2a 就地报错、R4a/R4b Toast），避免重复提示。

**`appendNameSuffixToAll` 执行契约**

| 步 | 动作 |
| --- | --- |
| 1 | `trimmed = suffix.trim()`；空则不执行任何写入，返回 `{total:N, updated:0, skipped:0, failed:0}` 并由 UI 提示「请输入后缀文本」 |
| 2 | 对 `stateRef.current.localMods` 快照**逐模组 try/catch**（每个模组至多调用一次 `writeManifest`） |
| 3 | 定位 manifest 节点（`zipService.findManifestPath`）→ 读 Blob 全文 → `zipService.patchManifestName` 改写 |
| 4 | 幂等判定 `mod.name.trim().endsWith(trimmed)` → 命中则 `skipped++`，不调用写入 |
| 5 | `await actions.writeManifest(...)`：`ok` → `updated++`；失败 → `failed++`，继续下一个 |
| 6 | 返回汇总；调用方 Toast「已更新 X 个，跳过 Y 个（其中失败 Z 个）」，其中 `Y = skipped + failed` |

---

## 3. 数据结构与接口

### 3.1 LocalMod 新增字段

```ts
interface LocalMod {
  // ...现有字段全部不变
  /** 【v12/Q2】改写名称前的最初名字；仅本地展示「原名」/「还原原名」，永不写入 manifest */
  originalName?: string;
}
```

`normalizeLocalMod`：加 `if (typeof record.originalName === 'string') normalized.originalName = record.originalName;`（与 `nameTranslated` 透传同构；旧记录缺字段时保持 undefined）。

**类型归属**：`WriteManifestReason` / `WriteManifestResult` / `BatchSuffixSummary` / `ManifestTextParse` 四个类型统一放 `src/types/workspace.ts` 导出；`zipService.ts` 从该文件 `import type` 后只导出函数，避免调用方反向依赖 service 内部类型。

### 3.2 writeManifest 字段同步规则（唯一实现）

| 组 | 字段 | 口径 |
| --- | --- | --- |
| 文件树 | `fileTree` / `fileCount` / `totalSize` | `writeTextToNode` 新树 + `computeStats` 重算 |
| 清单解析 | `manifest` / `name` / `author` / `version` / `description` / `updateKeys` / `uniqueId` | 来自 `parseManifestText`；`name` 用 `manifest.Name \|\| mod.name` 兜底空名 |
| 派生 | `nexusModIds` | `extractNexusModIds(newManifest.UpdateKeys)` |
| 标脏 | `dirty=true` / `modifiedAt=now` / `syncStatus` | `synced → local-ahead`，其余原样（与 `editTree` 完全一致） |
| 清缓存 | `lastCheckedAt=null` / `updateStatus='latest'` / `updateInfo=null` | 另将 `checkError=''`、`note=''`、`degraded=false` 同步复位（与 `RESET_UPDATE_RESULT` 同口径），避免旧降级注记残留 |
| 不动 | `id` / `groupPath` / `rootFolder` / `cloudFolderName` / `fileShaMap` / 勾选态 | PRD 决策 2 明确 |
| 原文 | `originalName` | 规则 O1–O3（见 §6-3） |

### 3.3 新增纯函数签名

```ts
// src/utils/fsTree.ts —— 只改目标节点，返回新树；未命中返回原树引用
writeTextToNode(tree: FSTreeNode[], nodeId: string, blob: Blob): FSTreeNode[];
// src/utils/fsTree.ts —— 扩展名 + mime 双判：png/jpg/jpeg/gif/webp
isImageFile(name: string, mime?: string): boolean;

// src/utils/format.ts —— 归一化 + 去重拼接 + 三级兜底
formatModFullPath(mod: Pick<LocalMod, 'groupPath' | 'rootFolder' | 'cloudFolderName'>): string;

// src/services/zipService.ts —— 唯一校验 / 改写来源
type ManifestTextParse =
  | { ok: true; manifest: Manifest }
  | { ok: false; reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT' };
parseManifestText(text: string): ManifestTextParse;
// 保留未知字段：只改大小写不敏感的 name 键（无则补 Name）；非法文本抛错由调用方捕获
patchManifestName(text: string, name: string): string;
```

### 3.4 组件 props 变更

```ts
// LibraryActionsMenu.tsx —— 新增均为可选，保证 tests/v12-bugfix.test.ts 的 menuProps() 不破坏
interface LibraryActionsMenuProps {
  // ...现有 9 项全部不变
  /** 提供时才渲染「批量追加名称后缀」菜单行；空库时父组件可只传 disabled */
  onBatchAppendSuffix?: () => void;
  batchSuffixDisabled?: boolean;
}

// ManifestEditDialogProps
{ title: string; nodeId: string; initialText: string;
  onCancel: () => void;
  onSave: (nodeId: string, text: string) => Promise<WriteManifestResult>; }

// ImagePreviewDialogProps
{ title: string; node: FSTreeNode;
  onClose: () => void; onDownload: (node: FSTreeNode) => void; onDelete: (node: FSTreeNode) => void; }

// BatchSuffixDialogProps
{ mods: LocalMod[]; total: number;
  onCancel: () => void; onConfirm: (suffix: string) => Promise<BatchSuffixSummary>; }
```

### 3.5 类图

见 `docs/class-diagram-v12.mermaid`（同内容摘录）：

```mermaid
classDiagram
    class LocalMod {
        +string id
        +string name
        +string originalName?
        +Manifest manifest
        +FSTreeNode[] fileTree
        +string groupPath?
    }
    class Manifest {
        +string Name
        +string Author
        +string Version
        +string Description
        +string[] UpdateKeys
        +string UniqueID
    }
    class FSTreeNode {
        +string nodeId
        +string name
        +Blob data?
        +number size
    }
    class AppActions {
        +writeManifest(modId, nodeId, text) Promise~WriteManifestResult~
        +appendNameSuffixToAll(suffix) Promise~BatchSuffixSummary~
    }
    class WriteManifestResult {
        <<union>>
        +boolean ok
        +LocalMod mod
        +WriteManifestReason reason
        +string message
    }
    class BatchSuffixSummary {
        +number total
        +number updated
        +number skipped
        +number failed
    }
    class fsTree {
        <<utils>>
        +writeTextToNode(tree, nodeId, blob) FSTreeNode[]
        +isImageFile(name, mime) boolean
    }
    class format {
        <<utils>>
        +formatModFullPath(mod) string
    }
    class zipService {
        <<service>>
        +parseManifestText(text) ManifestTextParse
        +patchManifestName(text, name) string
        +findManifestPath(fileTree, maxDepth) ManifestLookup
    }
    class dbService {
        <<service>>
        +saveMod(mod) Promise~void~
    }
    class editTree {
        <<internal>>
        +mutate(tree) FSTreeNode[]
    }
    class LocalModCard {
        <<component>>
        -nameTranslated: string
        +handleWriteTranslation() void
        +handleRestoreOriginal() void
    }
    class LocalModLibrary {
        <<component>>
        -sort: SortMode
    }
    class FileTreeExplorer {
        <<component>>
        -preview
        +openNode(node) Promise~void~
    }
    class ManifestEditDialog {
        <<component>>
        -text: string
        -error: string
    }
    class ImagePreviewDialog {
        <<component>>
        -objectUrl: string
    }
    class BatchSuffixDialog {
        <<component>>
        -suffix: string
    }
    class LibraryActionsMenu {
        <<component>>
        -open: boolean
        +onBatchAppendSuffix?() void
    }
    LocalMod "1" *-- "0..1" Manifest
    LocalMod "1" *-- "1" FSTreeNode
    LocalModCard ..> AppActions : writeManifest
    LocalModCard ..> format : formatModFullPath
    LocalModCard ..> zipService : patchManifestName
    LocalModLibrary --> LocalModCard : flat list
    LocalModLibrary --> LibraryActionsMenu : props
    FileTreeExplorer --> ManifestEditDialog
    FileTreeExplorer --> ImagePreviewDialog
    FileTreeExplorer ..> fsTree : isImageFile
    ManifestEditDialog ..> AppActions : onSave
    BatchSuffixDialog ..> AppActions : onConfirm
    AppActions ..> WriteManifestResult : returns
    AppActions ..> BatchSuffixSummary : returns
    AppActions ..> zipService : parseManifestText
    AppActions ..> fsTree : writeTextToNode
    AppActions ..> dbService : saveMod
    AppActions ..> editTree : stampDirty contract
```

---

## 4. 程序调用流程

### ① manifest 编辑保存链路（R2a）

```mermaid
sequenceDiagram
    participant U as 用户
    participant FE as FileTreeExplorer
    participant ED as ManifestEditDialog
    participant AA as useAppState.actions
    participant ZS as zipService
    participant FT as fsTree
    participant DB as dbService
    participant RD as workspaceReducer

    U->>FE: 点击 manifest.json
    FE->>FE: openNode 判定 basename=/^manifest\.json$/i
    FE->>FT: readBlobText(node.data)（全文，不截断）
    FE->>ED: 弹窗载入 initialText
    U->>ED: 编辑后点「保存」
    ED->>AA: writeManifest(modId, nodeId, text)
    AA->>AA: 取 mod / findNode 校验
    AA->>ZS: parseManifestText(text)
    alt JSON 非法 / 数组 / null
        ZS-->>AA: {ok:false, reason}
        AA-->>ED: {ok:false, message}
        ED->>U: 就地显示错误，原文保留、弹窗不关
    else 合法
        ZS-->>AA: {ok:true, manifest}
        AA->>FT: writeTextToNode(tree, nodeId, new Blob)
        AA->>AA: 同步字段 + 清缓存 + 标脏 + originalName 规则
        AA->>DB: await saveMod(nextMod)
        alt 保存失败
            DB-->>AA: reject
            AA-->>ED: {ok:false, reason:SAVE_FAILED}
            ED->>U: 就地提示，文本保留可重试
        else 保存成功
            DB-->>AA: resolved
            AA->>RD: dispatch REPLACE_LOCAL_MOD
            AA-->>ED: {ok:true, mod}
            ED->>FE: 关闭弹窗
            FE->>U: 卡片/打包源按新值刷新
        end
    end
```

### ② 译文写入 / 还原原名链路（R4a）

```mermaid
sequenceDiagram
    participant U as 用户
    participant MC as LocalModCard
    participant ZS as zipService
    participant FT as fsTree
    participant AA as useAppState.actions
    participant DB as dbService

    U->>MC: 点「翻译名称」→ 得到 nameTranslated（会话态）
    U->>MC: 点「写入本地」
    MC->>U: window.confirm 轻量二次确认
    U-->>MC: 确认
    MC->>ZS: findManifestPath(mod.fileTree) → nodeId
    MC->>FT: readBlobText(node.data) → 原文
    MC->>ZS: patchManifestName(原文, nameTranslated) → 新文本（保留未知键）
    MC->>AA: writeManifest(mod.id, nodeId, 新文本)
    AA->>AA: 校验 → 同步 → 让 writeManifest 自动存 originalName=旧 name
    AA->>DB: await saveMod → dispatch
    alt 成功
        AA-->>MC: {ok:true}
        MC->>MC: setNameTranslated('')；显示统一来自 mod.name
        MC->>U: Toast「已写入本地」；副行显示「原名：xxx」+「还原原名」
    else 失败
        AA-->>MC: {ok:false, message}
        MC->>U: Toast 原因；nameTranslated 保留可重试
    end
    Note over U,MC: 还原原名 = 同样流程，patchManifestName(原文, mod.originalName!)；writeManifest 按规则 O2 清空 originalName
```

### ③ 批量追加名称后缀链路（R4b）

```mermaid
sequenceDiagram
    participant U as 用户
    participant LM as LibraryActionsMenu
    participant LL as LocalModLibrary
    participant BD as BatchSuffixDialog
    participant AA as useAppState.actions
    participant ZS as zipService
    participant FT as fsTree

    U->>LM: 更多操作 →「批量追加名称后缀」
    LM->>LL: onBatchAppendSuffix()
    LL->>BD: 弹窗（mods / total=N）
    U->>BD: 输入后缀 → 实时展示「预计跳过 M 个」
    BD->>U: window.confirm 二次确认（N / M）
    U-->>BD: 确认
    BD->>AA: appendNameSuffixToAll(suffix)
    loop 每个 mod（try/catch 隔离）
        AA->>AA: trimmed 空 → 直接返回全 0
        AA->>AA: mod.name.trim().endsWith(trimmed) ?
        alt 幂等命中
            AA->>AA: skipped++
        else 需写入
            AA->>ZS: findManifestPath + patchManifestName(原文, `${name.trim()} ${trimmed}`)
            AA->>AA: writeManifest(mod.id, nodeId, text)
            alt ok
                AA->>AA: updated++
            else 失败
                AA->>AA: failed++（继续下一个）
            end
        end
    end
    AA-->>BD: {total, updated, skipped, failed}
    BD->>U: Toast「已更新 X 个，跳过 Y 个（其中失败 Z 个）」
```

### ④ 图片预览链路（R2b）

```mermaid
sequenceDiagram
    participant U as 用户
    participant FE as FileTreeExplorer
    participant FT as fsTree
    participant ID as ImagePreviewDialog

    U->>FE: 点击图片文件
    FE->>FT: isImageFile(name, mime)（扩展名 + mime 双判）
    FT-->>FE: true
    FE->>ID: 弹窗 {title, node}
    ID->>ID: URL.createObjectURL(node.data) → <img object-fit:contain>
    ID->>U: 图片在上；「下载 / 删除 / 关闭」在下方
    U->>ID: 关闭或卸载
    ID->>ID: useEffect cleanup → URL.revokeObjectURL
    Note over FE: 非图片二进制 → 保留原「二进制不提供在线编辑」分支
```

> 完整版见 `docs/sequence-diagram-v12.mermaid`。

---

## 5. 任务列表（按实现顺序）

| 任务 | 名称 | 涉及文件（≥3） | 需求 | 验收点 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| **T1** | 数据契约与纯函数基座 | `src/types/workspace.ts`（改）、`src/utils/format.ts`（改）、`src/utils/fsTree.ts`（改）、`src/utils/normalizeLocalMod.ts`（改）、`src/services/zipService.ts`（改） | R1/R2a/R2b/R4 | ① `originalName` 可不写、读回不丢；② `formatModFullPath` 覆盖 groupPath/rootFolder 全空、去重 `Mods/Mods`、无悬空 `/`；③ `writeTextToNode` 不改入参、size 重算、未命中返回原引用；④ `parseManifestText` 对数组/null/坏 JSON 返回 false，合法对象保留未知键；⑤ `patchManifestName` 兼容小写 `name` 键 | — |
| **T2** | 统一写入口 + 批量后缀 state 层 | `src/hooks/useAppState.tsx`（改）、`src/components/workspace/BatchSuffixDialog.tsx`（新增）、`tests/v12-feature.test.ts(x)`（新增，先覆盖纯函数/入口） | R2a/R4a/R4b | ① `writeManifest` 是唯一写库路径；② 五类 reason 均不 dispatch 不落库；③ 成功清缓存 + 标脏 + `originalName` O1–O3；④ 批量空输入不写入、幂等跳过、单模组失败隔离、汇总正确 | T1 |
| **T3** | manifest 编辑弹窗 + 图片预览 | `src/components/workspace/FileTreeExplorer.tsx`（改）、`src/components/workspace/ManifestEditDialog.tsx`（新增）、`src/components/workspace/ImagePreviewDialog.tsx`（新增） | R2a/R2b | ① 全文不截断；② 非法 JSON 就地报错且文本保留；③ 保存成功关闭、失败保留；④ 图片在上操作在下、关闭 revokeObjectURL；⑤ 非图片二进制走原分支 | T1, T2 |
| **T4** | 本地库平铺 + 完整路径 + 译文写入卡片 | `src/components/workspace/LocalModLibrary.tsx`（改，仅平铺渲染）、`src/components/workspace/LocalModCard.tsx`（改）、`tests/v12-feature.test.tsx`（补组件用例） | R1/R4a | ① 无折叠头/无 `expandedGroups` 死代码；② 排序统一作用于 `sorted`；③ 「所在文件夹」为完整路径；④ 写入本地/还原原名走统一入口，失败译文保留；⑤ 成功后会话译文清空 | T1, T2 |
| **T5** | 菜单加固 + 竖排 + R4b 入口接线 + 全量回归 | `src/components/workspace/LibraryActionsMenu.tsx`（改）、`src/components/workspace/LocalModLibrary.tsx`（改，仅菜单 props 与批量弹窗挂载）、`tests/v12-feature.test.ts(x)`（补 R3 用例并跑全量） | R3a/R3b/R4b | ① 320/375/430 实机不缩放不横溢；② 竖排每项含格式名+说明+✓、点击不导出；③ **V12-5~V12-9 旧断言全绿**；④ 空库时批量入口禁用，非空触发回调 | T2, T3, T4 |

**说明**：`LocalModLibrary.tsx` 在 T4/T5 分两阶段修改，互不重叠——T4 只动列表渲染，T5 只动菜单 props 与弹窗挂载。

### 5.1 任务依赖图

```mermaid
graph LR
    T1["T1 数据契约 + 纯函数基座"] --> T2["T2 统一入口 + 批量后缀"]
    T1 --> T3["T3 manifest 编辑 + 图片预览"]
    T1 --> T4["T4 平铺 + 完整路径 + 译文卡片"]
    T2 --> T3
    T2 --> T4
    T2 --> T5["T5 菜单加固 + 接线 + 回归"]
    T3 --> T5
    T4 --> T5
```

---

## 6. 共享知识 / 跨文件约定（工程师必读）

1. **路径拼接**：唯一函数 `formatModFullPath`（`utils/format.ts`）。归一化 = 去首尾 `/` + 过滤空段；`groupPath` 末段若与 `rootFolder` 相同则不重复拼（防 `Mods/Mods/…`）；全空回退 `cloudFolderName` → `模组根目录`。禁止在 `LocalModCard` 里另写拼接。仅展示 zip 内相对路径，不承诺绝对路径（Q1）。
2. **manifest 校验**：唯一来源 `zipService.parseManifestText`；`JSON.parse` + 非对象/数组/null 判定只此一处。R4a/R4b 改 Name 用 `patchManifestName`（保留未知键、`name` 大小写兼容），禁止 `JSON.stringify` 整份重建丢字段。
3. **`originalName` 规则 O1–O3**（全部在 `writeManifest` 内部执行）：
   - O1 首次改写：改写后 `name !== mod.name` 且 `mod.originalName` 未设置 → `originalName = mod.name`；
   - O2 还原：改写后 `name === mod.originalName` → 清空该字段；
   - O3 其他：原样保留。
   > 由此 R4a「写入本地」「还原原名」与 R4b「批量后缀」都无需额外参数，签名恒为三参。
4. **标脏与清缓存**：`synced → local-ahead` 规则从 `editTree` 复制，勿另写；每次成功写 manifest 必清 `lastCheckedAt` 并复位两态 + 注记字段，防止旧检测缓存掩盖新版本号。
5. **写库路径**：`writeManifest` 内部 `await dbService.saveMod` 成功后再 dispatch（顺序不可颠倒——这是 R4a「失败不改字段」的实现基础）；`appendNameSuffixToAll` 只能调用 `writeManifest`，不得直接 dispatch 或 `saveMod`。
6. **弹窗与 toast 分工**：`writeManifest` 只返回结构化结果、不 toast；R2a 就地展示 `message`，R4a/R4b 用 `useToast`。避免同一错误弹两次。
7. **objectURL 生命周期**：`ImagePreviewDialog` 用 `useEffect` 清理函数释放；下载按钮沿用 `triggerBrowserDownload` + `setTimeout(revoke, 1000)`，不混用。
8. **R3a 定位与旧测试兼容**：面板改 `fixed` 锚定按钮 rect，宽度 `min(16rem, calc(100dvw - 2rem))`，左右夹紧、下方不足向上翻，触发行 `min-w-0`；若菜单 portal 到 body，外部点击判定须同时检查 `containerRef` 与 `menuRef`。**`LibraryActionsMenuProps` 新增项必须可选**，未传 `onBatchAppendSuffix` 时不渲染新行——保证 `tests/v12-bugfix.test.ts` 的 `menuProps()` 与 V12-5~V12-9 DOM 契约（3 个 `button[role=menuitem][aria-label=导出格式 XXX][aria-pressed]`、含 `tap-target`、切格式不关菜单）零改动通过。
9. **幂等判定**：`mod.name.trim().endsWith(suffix.trim())`；后缀 `' 汉化版 '` 先 trim 为 `汉化版`；原名拼接用 `${mod.name.trim()} ${trimmed}`（单个半角空格）。
10. **失败隔离与汇总**：批量循环用逐项 try/catch，`Y = skipped + failed`；汇总 Toast 文案固定「已更新 X 个，跳过 Y 个（其中失败 Z 个）」；空库时菜单入口禁用。
11. **隐私与只读铁律**：以上改动全程不读 `files.json` 以外的线上源、不碰 token、不改下载主流程；manifest 文本只在本地 Blob 与 IndexedDB 间流转。

---

## 7. 测试要点（QA 清单）

### R1 平铺 + 完整路径
- [ ] 6 个同父模组 → 直接 6 张 `LocalModCard`，无折叠头 / 箭头 / 缩进。
- [ ] 切换名称/状态排序，全部卡片按同一规则排序（无「组内/组外」两段）。
- [ ] `groupPath='Mods'`、`rootFolder='[AT] Junimo…-144322'` → `Mods/[AT] Junimo…-144322`。
- [ ] `groupPath=''`/`rootFolder=''`/两者皆空 → `rootFolder` / `cloudFolderName` / `模组根目录` 兜底，无首尾 `/`、无连续 `/`、无 `Mods/Mods`。
- [ ] `expandedGroups` 与 `ModGroup` 死代码清理（静态检查）。

### R2a manifest 编辑
- [ ] 大小写不敏感命中 `MANIFEST.JSON` → 编辑弹窗；`config.json`/`notes.txt` 仍只读 2000 字预览。
- [ ] 全文 >2000 字符不截断；点击保存前完整展示。
- [ ] 非法 JSON / `[]` / `null` → 不写 Blob、不 dispatch、不落库，就地报错、文本保留。
- [ ] 合法保存 → Blob 更新（mime `application/json`、size 重算）、8 个字段同步、`nexusModIds` 由新 `UpdateKeys` 重算。
- [ ] `lastCheckedAt=null`、`updateStatus='latest'`、`updateInfo=null`；`dirty=true`、`modifiedAt=now`、`synced→local-ahead`。
- [ ] 未知自定义键在打包源 Blob 中保留。
- [ ] `saveMod` reject → `SAVE_FAILED`、内存与文件树不变、文案「本地保存失败，刷新后可能丢失」、弹窗不关。
- [ ] `id`/`groupPath`/`rootFolder`/`cloudFolderName`/`fileShaMap`/勾选态不变。

### R2b 图片预览
- [ ] png/jpg/jpeg/gif/webp（含大写扩展名 / image mime）→ `<img>` 弹窗；`bmp`/`svg` 仍走二进制分支。
- [ ] 图片在上、下载/删除在下；`object-fit: contain`；关闭/卸载 `revokeObjectURL` 被调用。
- [ ] xnb/dll/zip 点击 → 原「二进制不提供在线编辑」分支。

### R3 菜单
- [ ] 展开后页面不缩放；320/375/430 三档实机菜单完整在视口内、无横向溢出、可纵向滚动。
- [ ] 菜单行触控区 ≥44px；触发行仍显示「检测全部 / 打包所选 / 更多操作」。
- [ ] MD/JSON/CSV 每项独占一行（格式名 + 说明 + ✓），回写副标题；点选不触发导出。
- [ ] **回归**：`v12-bugfix.test.ts` V12-5~V12-9 全绿（无 select、aria 语义、点击不关菜单、外部点击仍关）。

### R4a 译文写入 / 还原
- [ ] 翻译后显示译文 + 「原名：xxx」，新增「写入本地」；点击有二次确认。
- [ ] 写入 → manifest `Name` 与 `mod.name` 同步、Blob 保存、卡片显示译名。
- [ ] 原文只在 `originalName`，manifest 中无 `Description` 污染。
- [ ] 「还原原名」→ Name 写回原名、`originalName` 清空。
- [ ] 写成功 → 会话 `nameTranslated` 清空，显示单一来源 `mod.name`。
- [ ] manifest 缺失 / JSON 非法 / IDB 失败 → 不改动字段、Toast 原因、译文预览保留可重试。

### R4b 批量后缀
- [ ] 入口位于「更多操作」；空库时禁用。
- [ ] 弹窗显示「全部 N 个」与输入时实时「预计跳过 M 个」；需二次确认。
- [ ] 空 / 纯空白输入 → 不写入，提示「请输入后缀文本」。
- [ ] `汉化版` → `<原名> 汉化版`（1 个半角空格；输入首尾空白 trim）。
- [ ] 已以该后缀结尾 → 跳过；重复点击不叠加。
- [ ] 单模组缺 manifest / JSON 非法 / 保存失败 → 仅跳过该模组，其余继续；汇总「已更新 X 个，跳过 Y 个（其中失败 Z 个）」。
- [ ] 作用范围为全部本地模组，与打包勾选无关。

### 全局回归
- [ ] 下载主流程、files.json 只读、API Key/token 隐私、两态更新检测、导入解压、打包、GitHub 同步全部无回归。
- [ ] `tsc --noEmit` + 全量 Vitest 绿（含既有 v2–v11、v12-bugfix）。

---

## 8. 待澄清与假设（Anything UNCLEAR）

PRD ④ 三问均已给默认值、无阻塞项，直接采信：

| # | 假设 |
| --- | --- |
| Q1 | 「完整路径」= zip 内相对路径；PWA 不提供安装目录绝对路径。 |
| Q2 | 原文不写 manifest，用本地 `originalName` + 「原名」行留存并提供还原。 |
| Q3 | R3a 以 iOS Safari 320/375/430 实机验证为硬条件；代码层已按决策 4 全量加固，仍复现再取录屏。 |

**补充设计假设（不改变 PRD 决策，仅明确实现口径）**：
- `writeManifest` 采用「先落库后 dispatch」顺序以满足 R4a 失败不改字段；R2a 的「不丢失用户编辑」由弹窗保留文本实现。
- `checkError` / `note` / `degraded` 随两态一并复位，避免旧注记残留（PRD 未禁止）。
- `LibraryActionsMenuProps` 新 props 设为可选，以兼容既有测试与调用点。

## 9. Required Packages

**无新增依赖**。仅使用现有 `react` / `react-dom` / `typescript` / `tailwindcss` / `vite` / `vitest` / `jsdom` / `jszip` 及项目内工具模块。
