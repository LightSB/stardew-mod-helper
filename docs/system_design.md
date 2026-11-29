# 星露谷模组管理 PWA — 系统设计与任务分解（v20）

> 架构师：高见远（Gao）
> 依据：已确认 PRD（需求组 A 下载页批量打开 / B 更新检测联动 / C 咨询非开发项）
> 技术栈：React 18 + TypeScript + Tailwind CSS + Context/useReducer + Vite + Vitest（iPhone Safari 为目标设备）
> 性质：对既有代码库的增量改造，**无新增第三方依赖**

---

## 0. 代码核实结论（行号已复核，作为设计依据）

| # | 核实项 | 实际代码事实 | 对设计的影响 |
|---|---|---|---|
| 1 | `AppState.selectedPackIds` | `string[]`，`domain.ts:197`；存的是 `LocalMod.id`（UUID），不是 modId | 下载页数字 modId 不能直接混入，须编码为命名空间键 |
| 2 | 勾选态持久化 | `useAppState.tsx:661,751,789,807,828,1011` 共 6 处 `saveMeta('selectedPackIds', ...)`；`hydrateLibrary:1370-1374` 恢复 | PRD 要求"不持久化"，必须建立持久化白名单过滤 |
| 3 | `download` 校验 | `useAppState.tsx:564-568` fileId 校验位于 open/copy 共用路径上 | A1 需把 open/copy 提前分流 |
| 4 | 链接生成 | `buildDownloadPlan`（`modParser.ts:271-312`）产出 `apiPath.filePage`（带 `file_id`）；`apiPath.modPage` 已在 `config/index.ts:100-101` 存在 | open/copy 须绕过 buildDownloadPlan，直接用 `apiPath.modPage` |
| 5 | `openFilePage` | `utils/download.ts:54-62`，被拦截时 `window.location.href = url` | 批量打开**禁止复用**，否则跳走当前页打断浏览 |
| 6 | `checkUpdates` | `useAppState.tsx:831-886`；toast 在 873-878；回调用 `stateRef.current.localMods` 读最新值 | B2 联动必须读 `stateRef.current`，不能读闭包 `state` |
| 7 | `statusOrder` | `LocalModLibrary.tsx:20` + `:92`，`{outdated:0, latest:1}` | B1 保持不动 |
| 8 | `resolveMods` | `useAppState.tsx:442-493`，签名 `resolveMods(input?: string)`，内部 `parseModIds(input ?? state.idsInput)` | B4 必须**显式传参**，不能依赖刚 dispatch 的 `idsInput` |
| 9 | `LocalMod` 主 ID | `nexusModIds[0]`（`LocalModCard.tsx:32` 即 `primaryModId`） | B2/B3/B4 提取待更新 ID 统一取主 ID |
| 10 | `copyText` | `utils/download.ts:65-96`，Clipboard API + `execCommand` 兜底 | iOS 可直接使用，作为批量打开降级路径 |

---

## Part A 系统设计

### 1. 实现方案与框架选型

#### 1.1 框架选型：全部沿用，零新增

| 层 | 选型 | 决定 |
|---|---|---|
| UI | React 18.3 + TypeScript 5.6 | 沿用，不引入组件库（现有 Tailwind + 自定义 `primary-btn/secondary-btn/chip` 已够用） |
| 样式 | Tailwind CSS 3.4 | 沿用，新 UI 复用既有 class 与 `var(--app-*)` CSS 变量 |
| 状态 | Context + `useReducer`（`useAppState.tsx` + `workspaceReducer.ts`） | 沿用；新 action 走既有 reducer 联合类型，不引入 Zustand/Redux |
| 构建/测试 | Vite 5 + Vitest 2 + jsdom | 沿用，新纯函数与 action 均可单测 |
| 外部链接 | `apiPath.modPage` + 原生 `window.open` + `copyText` | 不引入第三方库 |

#### 1.2 三个关键抽象

**（A）统一勾选态：单一字段 + 命名空间隔离 + 持久化白名单**

保留 PRD 决策"A2/A3/B2/B4 共用 `selectedPackIds`"，用键编码区分两类语义：

```
本地库打包项（既有）： UUID 原样，例如 "b3f2c1d4-..."
下载页模组项（新增）： `mod:${modId}`，例如 "mod:12345"
```

- 新增纯函数模块 `selectionKeys.ts`：`modKey / isModKey / modIdFromKey / splitSelection`，是所有读写该字段的唯一入口。
- 新增 3 个 reducer action：`TOGGLE_MOD_SELECT`、`SET_MOD_SELECT`、`CLEAR_MOD_SELECT`，**只操作 `mod:` 项，绝不触碰 UUID 项** → 打包功能零回归。
- 新增持久化 helper `persistSelectedPackIds(ids)`：`ids.filter(id => !isModKey(id))` 后再 `saveMeta`，替换现有 6 处调用点；`hydrateLibrary` 恢复时同样过滤（兼容旧数据）。
- 结果：下载页勾选态纯会话内存在、刷新即丢失（满足"不持久化"），且与本地库打包勾选互不干扰。

**（B）modPage 链接单一生成点**

一律 `apiPath.modPage(modId)`（`config/index.ts:100`），禁止在组件/工具里拼接字符串。顺带把 `modParser.ts:40-42` 的私有 `modPageUrl` 收敛到 `apiPath.modPage`（P2 收尾任务）。

**（C）批量打开的 iOS 务实策略**

iOS Safari 的现实：只有**用户手势同步调用栈内**的首个 `window.open` 可靠，后续（尤其异步）大多被拦截。设计不承诺 100% 打开，而是"首开 + 错峰 + 透明反馈 + 可靠降级"四件套：

1. 同步首开：click handler 中在任何 `await` 之前直接打开第 1 个。
2. 错峰其余：`setTimeout` 阶梯递增（默认 350ms）逐个尝试，桌面端可多开，iOS 上接受被拦截。
3. 不跳当前页：**不使用** `openFilePage` 的 `location.href` 降级。
4. 双反馈：toast 说明"已发起 N 个 + 可能被拦截 + 请允许弹窗"，同时常驻"复制全部模组链接（换行分隔）"按钮。
5. 硬上限 10（配置化），超出截断并提示。

#### 1.3 架构模式

单向数据流不变：`组件 → actions(useAppState) → reducer(AppState) → 组件`。纯逻辑（键编解码、待更新 ID 提取、批量打开计划）下沉到 `src/utils/*` 便于单测；副作用（toast、window.open、copyText、dispatch）留在 action 层。

---

### 2. 文件列表及相对路径

| 文件 | 性质 | 职责 / 改动要点 | 需求 |
|---|---|---|---|
| `src/config/index.ts` | 修改 | `APP_CONFIG` 增 `batchOpen: { maxItems: 10, staggerMs: 350 }`，作为批量上限与错峰间隔唯一来源 | A3 |
| `src/utils/selectionKeys.ts` | **新增** | `modKey / isModKey / modIdFromKey / splitSelection`，`selectedPackIds` 命名空间编解码唯一入口 | A2/A3/B2 |
| `src/utils/outdatedMods.ts` | **新增** | `collectOutdatedModIds(localMods): number[]`，提取 outdated 主 `nexusModId`、去重过滤；B2/B3/B4 共用 | B2/B3/B4 |
| `src/utils/batchOpen.ts` | **新增** | `buildBatchOpenPlan`（纯函数：上限截断 + 生成 links）、`runBatchOpen`（副作用：同步首开 + 错峰其余）、`BatchOpenResult` 类型 | A3 |
| `src/hooks/workspaceReducer.ts` | 修改 | 新增 3 个 action 与 reducer 分支（只动 `mod:` 项）；新增 `persistableSelection` 过滤；`HYDRATE_LIBRARY` 过滤 `mod:` 项 | A2/A4/B2 |
| `src/hooks/useAppState.tsx` | 修改 | ① 6 处 saveMeta 改走过滤 helper；② `download` open/copy 提前分流；③ `checkUpdates` 末尾联动自动勾选；④ 新增 5 个 action；⑤ provider 导出 | A1/A3/B2/B3/B4 |
| `src/components/ModCard.tsx` | 修改 | 卡片顶部加勾选控件（checkbox，`checked = selectedPackIds.includes(modKey(mod.modId))`），调 `toggleModSelect` | A2 |
| `src/components/BatchActionBar.tsx` | **新增** | 下载页操作条：已选 N 个 / 全选 / 取消全选 / 批量打开 N 网（已选 N 个）/ 复制全部模组链接；放在 ModIdInput 之后、ModCard 列表之前 | A3/A4 |
| `src/App.tsx` | 修改 | 在 `ModIdInput` 之后插入 `<BatchActionBar />` | A2/A3 |
| `src/components/DownloadActions.tsx` | 修改(P1) | 文案由"打开 N 网下载/复制链接"改为"打开 N 网主页/复制主页链接"；行为由 A1 的 action 保证 | A1 |
| `src/components/workspace/OutdatedActions.tsx` | **新增** | 本地库按钮组："复制待更新 ID"、"去下载页"；含 B5 toast 反馈 | B3/B4/B5 |
| `src/components/workspace/LocalModLibrary.tsx` | 修改 | 在操作区插入 `<OutdatedActions />`；`statusOrder` 保持不变（B1） | B2/B3/B4 |
| `src/services/modParser.ts` | 修改(P2) | 私有 `modPageUrl` 改为调用 `apiPath.modPage`，统一链接生成 | 共享知识 |
| `tests/v20-selection.test.ts` | **新增** | selectionKeys / outdatedMods / batchOpen 纯函数 + reducer 新分支单测 | 全部 |
| `tests/v20-actions.test.tsx` | **新增** | `download` open/copy 分流、`checkUpdates` 联动、`goOutdatedToDownload` 的 action 层测试 | A1/B2/B4 |
| `tests/v20-flow.test.tsx` | **新增** | 两条主链路的组件/集成测试（批量打开、更新→下载页） | A/B 全链路 |

> 说明：`src/types/domain.ts` **无需改动**——不新增 state 字段（复用 `selectedPackIds`），新类型随工具模块导出。

---

### 3. 数据结构与接口

#### 3.1 状态字段（无新增字段，编码规范新增）

```ts
// AppState 既有字段，语义扩展
selectedPackIds: string[];
//   UUID                 → 本地库打包勾选（既有，持久化）
//   `mod:${number}`      → 下载页模组勾选（新增，纯内存不持久化）

// 键编解码契约（src/utils/selectionKeys.ts）
const MOD_KEY_PREFIX = 'mod:';
modKey(modId: number): string;              // 'mod:12345'
isModKey(key: string): boolean;
modIdFromKey(key: string): number | null;   // 非法/越界 → null
splitSelection(ids: string[]): { localIds: string[]; modIds: number[] };
```

#### 3.2 新增 reducer actions（`workspaceReducer.ts`）

```ts
| { type: 'TOGGLE_MOD_SELECT'; modId: number }
| { type: 'SET_MOD_SELECT'; modIds: number[]; selected: boolean }
| { type: 'CLEAR_MOD_SELECT' }
```

语义约束：
- `TOGGLE_MOD_SELECT`：仅增删 `modKey(modId)`，保留全部 UUID 项。
- `SET_MOD_SELECT(selected=true)`：合并 `mod:` 项并 `Set` 去重；`false` 仅移除指定 `mod:` 项。
- `CLEAR_MOD_SELECT`：`filter(id => !isModKey(id))`，**只清下载页勾选，不动本地库打包勾选**（对 PRD B2"先清空 selectedPackIds"的安全解释）。

#### 3.3 新增 / 修改 AppActions（`useAppState.tsx`）

```ts
// A1 修改：open/copy 不再校验 fileId、不走 buildDownloadPlan，且跳过 key 校验（纯本地操作）
download(modId: number, manualAction?: 'open' | 'copy'): Promise<void>;

// A2/A4 新增：下载页勾选（只动 mod: 项，不持久化）
toggleModSelect(modId: number): void;
setModSelect(modIds: number[], selected: boolean): void;   // 全选/取消全选

// A3 新增
batchOpenSelected(): void;
copySelectedModLinks(): Promise<void>;

// B2 内部使用（不对外暴露亦可，导出便于测试）
//   dispatch CLEAR_MOD_SELECT → dispatch SET_MOD_SELECT(outdatedIds, true)

// B3/B4 新增
copyOutdatedIds(): Promise<void>;
goOutdatedToDownload(): Promise<void>;
```

#### 3.4 关键新类型（`src/utils/batchOpen.ts`）

```ts
interface BatchOpenResult {
  total: number;         // 勾选总数
  attempted: number;     // 实际尝试数（<= maxItems）
  truncated: boolean;    // 是否因上限被截断
  links: string[];       // 全部 apiPath.modPage 链接（供复制降级）
  firstOpened: boolean;  // 同步首个是否返回非 null
  blockedGuess: number;  // 返回 null 的窗口数（估计被拦截）
}

buildBatchOpenPlan(modIds: number[], maxItems: number): BatchOpenResult;  // 纯函数
runBatchOpen(links: string[], staggerMs: number): { firstOpened: boolean; blocked: number }; // 副作用
```

#### 3.5 类图

```mermaid
classDiagram
    direction LR

    class AppState {
        +string idsInput
        +ParsedMod[] mods
        +string tab
        +string[] selectedPackIds
        +LocalMod[] localMods
        +UpdateStatus[] checkingIds
    }
    class ParsedMod {
        +number modId
        +Mod meta
        +ModFile[] files
        +ModFile mainFile
    }
    class LocalMod {
        +string id
        +number[] nexusModIds
        +UpdateStatus updateStatus
        +UpdateInfo updateInfo
    }
    class UpdateInfo {
        +number modId
        +string version
        +number fileId
    }
    class BatchOpenResult {
        +number total
        +number attempted
        +boolean truncated
        +string[] links
        +boolean firstOpened
        +number blockedGuess
    }
    class AppActions {
        +download(modId, manualAction) Promise
        +toggleModSelect(modId) void
        +setModSelect(modIds, selected) void
        +batchOpenSelected() void
        +copySelectedModLinks() Promise
        +copyOutdatedIds() Promise
        +goOutdatedToDownload() Promise
        +checkUpdates(force) Promise
        +resolveMods(input) Promise
        +setIdsInput(value) void
        +setTab(tab) void
    }
    class WorkspaceReducer {
        +TOGGLE_MOD_SELECT(action) AppState
        +SET_MOD_SELECT(action) AppState
        +CLEAR_MOD_SELECT(action) AppState
        +persistableSelection(ids) string[]
    }
    class SelectionKeys {
        +modKey(modId) string
        +isModKey(key) boolean
        +modIdFromKey(key) number
        +splitSelection(ids) SelectionSplit
    }
    class OutdatedMods {
        +collectOutdatedModIds(localMods) number[]
    }
    class BatchOpen {
        +buildBatchOpenPlan(modIds, maxItems) BatchOpenResult
        +runBatchOpen(links, staggerMs) OpenOutcome
    }
    class ApiPath {
        +modPage(modId) string
        +filePage(modId, fileId) string
    }
    class DownloadUtils {
        +openFilePage(url) void
        +copyText(text) Promise
    }
    class BatchActionBar {
        +onToggle(modId) void
        +onSelectAll() void
        +onBatchOpen() void
        +onCopyAll() void
    }
    class ModCard {
        +number modId
        +onToggleSelect(modId) void
    }
    class OutdatedActions {
        +onCopyIds() void
        +onGoDownload() void
    }
    class LocalModLibrary {
        +renderOutdatedActions() void
    }

    AppState "1" *-- "0..*" ParsedMod : mods
    AppState "1" *-- "0..*" LocalMod : localMods
    LocalMod "0..1" --> "0..1" UpdateInfo : updateInfo
    AppState "1" --> "1" AppActions : driven by
    AppActions ..> WorkspaceReducer : dispatch
    AppActions ..> SelectionKeys : uses
    AppActions ..> OutdatedMods : uses
    AppActions ..> BatchOpen : uses
    AppActions ..> ApiPath : modPage
    AppActions ..> DownloadUtils : copyText
    BatchOpen ..> ApiPath : builds links
    BatchOpen ..> BatchOpenResult : produces
    BatchActionBar ..> AppActions : calls
    ModCard ..> AppActions : calls
    OutdatedActions ..> AppActions : calls
    LocalModLibrary "1" *-- "1" OutdatedActions : contains
```

---

### 4. 程序调用流程

#### 4.1 链路 A：下载页批量打开

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户(iPhone Safari)
    participant MC as ModCard
    participant BA as BatchActionBar
    participant ST as AppStore(actions)
    participant RD as workspaceReducer
    participant BO as batchOpen 工具
    participant BR as 浏览器 window

    rect rgb(235, 245, 255)
    Note over U,BR: 链路 A —— 下载页批量打开
    U->>MC: 勾选模组卡片
    MC->>ST: toggleModSelect(modId)
    ST->>RD: dispatch TOGGLE_MOD_SELECT {modId}
    RD->>RD: 增删 modKey(modId)，保留 UUID 项
    RD-->>MC: state.selectedPackIds 更新
    MC-->>U: checkbox 显示已选；顶部"已选 N 个"

    U->>BA: 点击"批量打开 N 网（已选 N 个）"
    BA->>ST: batchOpenSelected()
    ST->>ST: splitSelection → modIds
    ST->>BO: buildBatchOpenPlan(modIds, maxItems=10)
    BO->>BO: 截断(最多10) + apiPath.modPage 生成 links
    BO-->>ST: BatchOpenResult
    ST->>BO: runBatchOpen(links, staggerMs=350)
    BO->>BR: 同步 window.open(links[0]) 【手势栈内】
    BR-->>BO: firstOpened (true/false)
    loop links[1..attempted-1] 错峰
        BO->>BR: setTimeout → window.open(link)
        BR-->>BO: null 则 blockedGuess++
    end
    BO-->>ST: {firstOpened, blocked}
    ST-->>BA: pushToast("已发起 N 个；若未打开请允许弹窗")
    BA-->>U: 提示 + 常驻"复制全部模组链接"降级按钮

    opt 用户选择降级
        U->>BA: 点击"复制全部模组链接"
        BA->>ST: copySelectedModLinks()
        ST->>ST: join('\n') → copyText()
        ST-->>U: toast"已复制 N 条主页链接"
    end
    end
```

> 关键约束：同步 `window.open(links[0])` 必须发生在 `batchOpenSelected` 的同步调用栈内，`buildBatchOpenPlan` 为纯函数不引入 await；`runBatchOpen` 内部首个 open 也不得先 `await`。

#### 4.2 链路 B：检测更新 → 带到下载页自动识别

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant LL as LocalModLibrary
    participant OA as OutdatedActions
    participant ST as AppStore(actions)
    participant US as updateService
    participant RD as workspaceReducer
    participant OM as outdatedMods 工具
    participant AP as App 下载页

    rect rgb(240, 255, 240)
    Note over U,AP: 链路 B —— 检测更新 → 带到下载页自动识别
    U->>LL: 点击"检测全部"
    LL->>ST: checkUpdates(false)
    ST->>US: detectAllUpdates(...) 逐项回调
    loop 每个本地模组
        US-->>ST: UpdateDetectionResult
        ST->>RD: dispatch APPLY_UPDATE_RESULT
        ST->>ST: 使用 stateRef.current.localMods 读最新
    end
    ST->>OM: collectOutdatedModIds(stateRef.current.localMods)
    OM-->>ST: outdatedIds (主 nexusModId，去重)
    ST->>RD: dispatch CLEAR_MOD_SELECT
    ST->>RD: dispatch SET_MOD_SELECT {modIds: outdatedIds, selected: true}
    ST-->>U: toast"检测完成：N 个有新版本，已自动勾选"

    U->>OA: 点击"复制待更新 ID"
    OA->>ST: copyOutdatedIds()
    ST->>OM: collectOutdatedModIds(stateRef.current.localMods)
    ST->>ST: ids.join('\n') → copyText()
    ST-->>U: toast"已复制 N 个待更新 ID"

    U->>OA: 点击"去下载页"
    OA->>ST: goOutdatedToDownload()
    ST->>OM: collectOutdatedModIds(stateRef.current.localMods)
    alt 无待更新模组
        ST-->>U: toast"没有待更新的模组"并停留
    else 有待更新
        ST->>ST: setIdsInput(ids.join('\n'))
        ST->>ST: setTab('download')
        ST->>ST: resolveMods(ids.join('\n')) 【显式传参】
        ST->>ST: START_RESOLVE → Promise.allSettled → FINISH_RESOLVE
        Note over ST,RD: 部分失败不阻塞；全部失败时 mods=[] 停留下载页并提示
        ST-->>AP: 切到下载页，ModCard 列表渲染
        AP->>AP: checkbox = selectedPackIds.includes(modKey(modId))
        Note over AP: B2 已勾选的 mod: 项保留 → 可直接批量打开
    end
    end
```

---

### 5. 待明确事项（设计取舍，均已给出决定，不阻塞）

| # | 事项 | 决定 | 理由 |
|---|---|---|---|
| D1 | PRD 说"复用 `selectedPackIds`"，但该字段存 UUID 且被持久化，与下载页数字 modId 及"不持久化"冲突 | **复用同一字段 + `mod:` 命名空间隔离 + 持久化白名单过滤**；新增 3 个只动 `mod:` 项的 reducer action | 严格遵守 PRD 字面决策，同时实现 ID 空间隔离、零回归打包、满足不持久化 |
| D2 | B2"先清空 `selectedPackIds`"会误清本地库打包勾选 | **只清 `mod:` 项**（`CLEAR_MOD_SELECT`），不动 UUID 项 | 符合 PRD 意图（清空下载页勾选态），避免破坏既有打包功能 |
| D3 | iOS 无法保证多个 `window.open` 全部成功 | **不承诺 100%**；同步首开 + 错峰其余 + 透明 toast + 常驻复制降级 | 务实；复制降级在 iOS 上 100% 可用 |
| D4 | 批量打开是否复用 `openFilePage` 的拦截降级 | **不复用**，批量执行器只 `window.open`，失败仅计数 | 其 `location.href` 降级会跳走当前页，打断用户浏览 |
| D5 | open/copy 是否校验 API Key | **不校验**，提前分流到 key 校验之前 | 打开公开网页/复制链接是纯本地操作；UI 层 `disabled` 已挡住无 key 场景 |
| D6 | "待更新 ID"取 `nexusModIds` 中的哪一个 | **取 `nexusModIds[0]`**（主 ID），与 `LocalModCard` 的 `primaryModId` 一致 | 与 UI 展示和现有"查看新版本"行为一致 |
| D7 | B4 全部失败时的处理 | **停留下载页**，由 `resolveMods` 既有 toast 提示"已加载 0 个模组，N 个失败" | 无需新增逻辑，既有行为已满足 |
| D8 | B2 与既有"检测完成"toast 重复 | **合并为一条**：`检测完成：N 个有新版本，已自动勾选`（N>0）；N=0 保持原文案 | 避免 toast 刷屏（Toast 仅保留最近 3 条） |
| D9 | A4 全选范围 | **当前已加载的 `state.mods`**（不含失败项） | 失败项没有可打开的 modPage，PRD 亦限定"当前已加载模组" |
| D10 | 文档与图文件命名 | 主文档 `docs/system_design.md`；图按项目版本化惯例存 `*-v20.mermaid`，并在主文档内嵌完整 Mermaid | 既有 `class-diagram.mermaid`/`sequence-diagram.mermaid` 为 v1 历史文件，项目惯例是版本化新增，不覆盖 |

---

## Part B 任务分解

### 6. 依赖包

**确认：无新增第三方依赖。**

```
- react ^18.3.1 / react-dom ^18.3.1 : 已安装，沿用
- typescript ^5.6.3 / vite ^5.4.10  : 已安装，沿用
- tailwindcss ^3.4.14               : 已安装，沿用
- vitest ^2.1.9 / jsdom ^29.1.1     : 已安装，用于新增单测
- 批量打开 / 复制链接 / 键编解码     : 全部使用浏览器原生 API + 现有 utils，无需新包
```

---

### 7. 任务列表（按依赖顺序）

> 本任务为**既有项目改造**，无"新建脚手架"需求。T01 承担等价的"基础设施"职责：配置 + 状态契约 + 纯函数工具层，是后续所有任务的依赖根。

#### T01 — 基础设施：配置、勾选键契约、待更新提取、批量计划、reducer 分支

- **优先级**：P0
- **依赖**：无
- **源文件**：
  - `src/config/index.ts`（改：新增 `batchOpen` 配置）
  - `src/utils/selectionKeys.ts`（新增）
  - `src/utils/outdatedMods.ts`（新增）
  - `src/utils/batchOpen.ts`（新增）
  - `src/hooks/workspaceReducer.ts`（改：3 个 action + reducer 分支 + `persistableSelection` + hydrate 过滤）
- **验收**：`splitSelection` 能正确分离 UUID 与 `mod:` 项；`buildBatchOpenPlan` 上限截断与链接生成可单测；新增 reducer 分支不改动 UUID 项。

#### T02 — 状态层：`download` 修复、持久化隔离、批量动作、更新联动

- **优先级**：P0
- **依赖**：T01
- **源文件**：
  - `src/hooks/useAppState.tsx`（改：6 处 saveMeta 过滤、`download` 分流、`checkUpdates` 联动、新增 5 个 action、provider 导出）
  - `tests/v20-selection.test.ts`（新增：纯函数 + reducer 分支）
  - `tests/v20-actions.test.tsx`（新增：open/copy 分流、checkUpdates 联动、goOutdatedToDownload）
- **验收**：open/copy 在无 fileId、无 key 时仍直接打开/复制 `modPage`；下载分支仍校验 fileId；`checkUpdates` 后 `mod:` 项被清空并自动勾选 outdated；`goOutdatedToDownload` 显式传参与部分失败不阻塞。

#### T03 — 下载页 UI：勾选控件与批量操作条

- **优先级**：P0
- **依赖**：T01、T02
- **源文件**：
  - `src/components/ModCard.tsx`（改：顶部勾选控件）
  - `src/components/BatchActionBar.tsx`（新增）
  - `src/App.tsx`（改：插入操作条）
  - `src/components/DownloadActions.tsx`（改 P1：文案）
- **验收**：勾选后顶部计数正确；全选/取消只影响已加载模组；批量打开上限 10 且复制降级按钮常驻；iPhone Safari 手势内首开生效。

#### T04 — 本地库联动 UI：待更新 ID 与跳转

- **优先级**：P0
- **依赖**：T01、T02
- **源文件**：
  - `src/components/workspace/OutdatedActions.tsx`（新增）
  - `src/components/workspace/LocalModLibrary.tsx`（改：插入按钮组，`statusOrder` 不动）
  - `tests/v20-flow.test.tsx`（新增：更新→下载页链路集成测试）
- **验收**：复制待更新 ID 为纯数字每行一个；无待更新时"去下载页"禁用/提示；跳转后下载页自动识别且勾选态保留；打包勾选不受影响。

#### T05 — 收尾：链接生成统一与全量回归

- **优先级**：P1
- **依赖**：T03、T04
- **源文件**：
  - `src/services/modParser.ts`（改 P2：`modPageUrl` → `apiPath.modPage`）
  - `tests/v20-flow.test.tsx`（补充端到端两条链路用例）
  - `docs/system_design.md`（本设计文档，已产出）
- **验收**：`npm run typecheck`、`npm test`、`npm run build` 全绿；无 `modPage` 字符串硬编码残留。

#### 任务合并建议

| 可合并 | 说明 |
|---|---|
| T01 + T02 | 同为状态层连续改动、文件不重叠，若由同一工程师一气呵成可省去 context 交接（合并后仍须保持两个任务的验收点） |
| T03 + T04 | 同为 UI 层，文件完全不重叠，可并行或合并交付 |
| T05 | 可拆散并入 T03/T04 的收尾检查，不建议单独占用一轮 |

---

### 8. 共享知识（跨文件约定，工程师必读）

1. **勾选态唯一入口**：任何读写 `selectedPackIds` 中下载页勾选的代码，必须通过 `selectionKeys.ts` 的 `modKey/isModKey/modIdFromKey`；禁止直接拼接 `'mod:' + id`。
2. **持久化白名单**：所有 `saveMeta('selectedPackIds', ...)` 一律改走 `persistableSelection(ids)`（过滤 `mod:` 项）；`hydrateLibrary` 恢复时同样过滤，防止旧数据把下载页勾选带回来。
3. **reducer 隔离**：`TOGGLE_MOD_SELECT / SET_MOD_SELECT / CLEAR_MOD_SELECT` 只操作 `mod:` 项，**绝不**增删 UUID 项——这是本地库打包功能零回归的底线。
4. **链接生成**：N 网模组主页一律 `apiPath.modPage(modId)`；`apiPath.filePage` 仅用于文件直链场景；禁止硬编码域名或字符串拼接。
5. **toast 文案规范**（保持与现有风格一致）：
   - 批量打开：`已发起 N 个；若页面未打开，请允许弹窗或使用复制全部链接`（N>10 时追加"最多 10 个，已取前 10 个"）
   - 复制主页链接：`已复制 N 条主页链接到剪贴板` / 失败 `复制失败，请重试`
   - 复制待更新 ID：`已复制 N 个待更新 ID`
   - 更新联动：`检测完成：N 个有新版本，已自动勾选`
   - 全部失败：`没有待更新的模组` / 停留下载页
6. **iOS 弹窗现实**：不承诺多个窗口全部打开；同步首开必须在用户手势调用栈内；批量执行器不得使用 `openFilePage`（会跳当前页）；复制降级必须常驻。
7. **action 闭包陷阱**：`checkUpdates` 联动读 `stateRef.current.localMods`；`goOutdatedToDownload` 必须 `resolveMods(text)` 显式传参，不能依赖刚 dispatch 的 `state.idsInput`。
8. **待更新 ID 口径统一**：B2/B3/B4 统一调用 `collectOutdatedModIds`，取 `nexusModIds[0]`、去重、过滤非法值；三处不得各写一套。
9. **B1 不动**：`LocalModLibrary.tsx` 的 `statusOrder = {outdated:0, latest:1}` 保持不变。
10. **测试**：新纯函数必须有单测（`tests/v20-*.test*`）；命名沿用项目 `v<N>-*.test.ts(x)` 惯例。

---

### 9. 任务依赖图

```mermaid
graph LR
    T01["T01 基础设施<br/>配置/键契约/工具/reducer"] --> T02["T02 状态层<br/>download修复/批量/联动"]
    T02 --> T03["T03 下载页 UI<br/>勾选/批量操作条"]
    T02 --> T04["T04 本地库联动<br/>待更新ID/跳转"]
    T03 --> T05["T05 收尾<br/>链接统一/全量回归"]
    T04 --> T05

    classDef p0 fill:#fee2e2,stroke:#ef4444,color:#7f1d1d;
    classDef p1 fill:#dbeafe,stroke:#3b82f6,color:#1e3a8a;
    class T01,T02,T03,T04 p0;
    class T05 p1;
```

> 并行提示：T03 与 T04 在 T02 完成后文件互不重叠，可并行实施；T01 与 T02 若同一人承接可合并（见第 7 节合并建议）。
