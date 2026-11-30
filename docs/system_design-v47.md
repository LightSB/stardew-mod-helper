# 星露谷模组管理 PWA — PWA 强制更新 + 彻底 Filza 化 + 点不动修复 + 选中逻辑重写 · 系统设计（v47）

> 架构师：高见远（Gao） · 基线 `1e17fb5`（v46，953 测试全绿） · 纯前端 PWA / iOS Safari 15.4+ / IndexedDB
> 性质：**UI / 交互层 + PWA 配置层**；数据层（virtualFS / 8 个 FM action / dbService / packTreeToZip / OOM 防线）零改动、零新增依赖、零存储迁移。
> 产物：`docs/system_design-v47.md`、`docs/class-diagram-v47.mermaid`、`docs/sequence-diagram-v47.mermaid`。本文只设计，不写代码、不提交 git。
> 关键事实：v46 已发布（本地/线上均 `index-BBhFwbao.js`）。用户截图是**旧版缓存界面**——`autoUpdate` 已注入 `skipWaiting/clientsClaim`，但 iOS standalone 后台冻结不检查更新，`onNeedRefresh` 在 auto 模式**根本不触发**（`register.js` 仅 `activated→reload`），故新 SW 从未激活。这是"看不到改动 / 点不动 / 卡顿"的总根源，P0 先修。

---

## Part A · 系统设计

### 1. 实现方案 + 选型理由（四大任务核心决策）

**总原则**：先让新版真正到达设备（任务一），再清掉 v46 残留旧按钮并统一入口（任务二），再做交互健壮性（任务三），最后重写选中状态机（任务四）。所有按钮文案、点击分派、五套勾选口径逐字保留。

| 任务 | 核心决策 | 选型理由 / 红线 |
|---|---|---|
| **一 PWA 强更** | 组合拳：①保留 `autoUpdate`（skipWaiting/clientsClaim 已生效）+ ②`onRegisteredSW` 里 `registration.update()` + `visibilitychange` 再查一次 + ③构建戳 `version.json` 对比 + 一次性自动 reload + ④"检查更新"兜底入口 | **否决用户方案①单独使用**：源码证实 auto 模式不触发 `onNeedRefresh`。版本戳走静态资源 `fetch(cache:'no-store')`，排除 precache、带时间戳绕缓存；**不缓存 API 响应**；sessionStorage 防循环。覆盖 iOS 15.4：所用 API 均早于 15.4 支持。 |
| **二 彻底 Filza** | 删除 `FileManagerPage` L597-650 整段旧 secondary-btn；入口归位到长按菜单 + 任务栏 + FMMoreMenu；上传卡片收进「上传」/「更多」打开的 Portal 模态；**解析失败/重复报告面板上提到顶层常驻**；「按 ID 勾选」移入搜索展开面板 | 报告面板若随 UploadZone 进模态，关窗即消失，违反 v16/v44「报告须可见」——故抽到顶层独立渲染。保留 `UploadZone` 组件的 testid 与文案（v31/v6 直接测该组件）。v26/v30 测的是独立 `FileTreeExplorer`，不动。 |
| **三 点不动/卡顿** | 统一 z-index 规范 + 菜单遮罩只在 `menuNode≠null` 存在且可点击关闭；修 `useFMGesture` 长按与 ⓘ 冒泡双触发；勾选框 `stopPropagation`；`FMNodeRow` 加 `memo`；disabled 按钮改"可点 + 明确 toast" | 根因排序：旧缓存界面（任务一）> 残留按钮被 sticky 任务栏覆盖 > 菜单遮罩残留 > disabled 静默 > 手势吞点击。大列表不上虚拟列表（数据层红线 + 零依赖），用 memo + 稳定 key 折中。 |
| **四 选中重写** | 新增会话态 `FMSelectPhase` 状态机 + `useFMSelection` hook 作为**唯一写入口**；进入/退出/显隐/全选/反选/清空/批量全部收口；退出即清第五套，不碰其余四套 | `fmSelectedNodeKeys` 已被 reducer 用 `Object.defineProperty(enumerable:false)` 排除持久化（L124）——天然会话态。复用现有 `SET_FM_SELECTION`（支持批量 keys）与 `CLEAR_FM_SELECTION`，**不新增 action、不动 reducer**。 |

**为什么这样切分**：任务一单独成 T01（P0，无依赖），因为它是用户"看不到改动"的前置——其余三项做得再好，旧缓存下用户也看不到。T02/T03/T04 均只依赖会话态与既有 action，彼此可并行收口于 T05。

---

### 2. 文件列表（相对路径）

**新增**
| 路径 | 职责 |
|---|---|
| `src/utils/appUpdate.ts` | 版本戳读取/对比、`registration.update()`、SKIP_WAITING、reload-once 防循环 |
| `src/hooks/useFMSelection.ts` | 多选状态机 + 第五套勾选唯一写入口 |
| `src/components/workspace/FMImportDialog.tsx` | Portal 上传模态，承载 `UploadZone`（不常驻） |
| `tests/v47-pwa-update.test.ts` | 版本戳对比 / 防循环 / update 触发（纯函数 + mock SW） |
| `tests/v47-selection.test.tsx` | 多选状态机进入/退出/全选/反选/清空/五套隔离 |
| `tests/v47-filza-tap.test.tsx` | 残留按钮清除、导入模态、报告常驻、遮罩关闭、disabled toast |

**修改**
| 路径 | 改动 |
|---|---|
| `vite.config.ts` | `define` 注入构建戳；Vite 插件 `generateBundle` 产出 `version.json`；`workbox.globIgnores` 排除 version.json（走网络） |
| `src/vite-env.d.ts` | 声明 `__APP_BUILD_STAMP__` 全局常量 |
| `src/main.tsx` | `registerSW` 接 `onRegisteredSW` → `registration.update()` + 启动版本戳检测 |
| `src/components/workspace/FileManagerPage.tsx` | 删 L597-650 旧按钮区；上传/ID 勾选入口改接线；报告面板顶层常驻；接入 `useFMSelection` |
| `src/components/workspace/FMTaskBar.tsx` | 多选态按钮组（全选/反选/复制/剪切/移动/压缩/清空/完成）；disabled → 可点 + toast |
| `src/components/workspace/FMNodeRow.tsx` | `memo`；勾选框 `stopPropagation`；`onTouchStart` 隔离 ⓘ |
| `src/hooks/useFMGesture.ts` | 长按与 ⓘ 双触发抑制；`enabled` 切换清理 suppressClick |
| `src/components/workspace/FMMoreMenu.tsx` | 加「检查更新 / 关闭浏览 / 添加文件 / 新建文件夹 / 清空勾选」条件项 |
| `src/components/workspace/FMNavBar.tsx` | 「选择」按钮接状态机 `enter/exit`；`onMore` 不变 |
| `src/components/workspace/UploadZone.tsx` | 报告面板（ParseIssues/Dedupe）改为可由父级 `showReports` 关闭，避免顶层常驻时双份渲染 |
| `src/index.css` | z-index 层级注释固化；`.fm-import-modal`；`.fm-tap-disabled` 提示态 |

**复用不改**：全部 `services/*`、`utils/virtualFS.ts`、`hooks/workspaceReducer.ts`、`types/workspace.ts`、`StatusBar.tsx`、`TabBar.tsx`、`App.tsx`、`FileTreeExplorer.tsx`。**删除文件：无**（仅删 JSX 片段）。

---

### 3. 数据结构与接口

**版本戳机制**（构建注入 + 静态资源，零新依赖）
```ts
// vite.config.ts：define.__APP_BUILD_STAMP__ = JSON.stringify(stamp)（git hash 或时间戳）
// generateBundle 写 publicPath/version.json = { "stamp": "<同一 stamp>" }，globIgnores 排除它
declare const __APP_BUILD_STAMP__: string;                     // vite-env.d.ts
export const APP_BUILD_STAMP: string = __APP_BUILD_STAMP__;    // appUpdate.ts
export const VERSION_URL: string = `${import.meta.env.BASE_URL}version.json`;
export async function fetchRemoteStamp(signal?: AbortSignal): Promise<string | null>; // no-store + ?t=Date.now()
export function stampMismatch(remote: string | null): boolean; // remote!==null && remote!==APP_BUILD_STAMP
export function markReloadAttempted(stamp: string): boolean;   // 该戳本会话首次尝试返回 true
export async function ensureLatest(reg?: ServiceWorkerRegistration): Promise<'updated'|'reload'|'none'>;
// ensureLatest: reg.update() → 若 reg.waiting 则 postMessage SKIP_WAITING → 依赖 autoUpdate 的 activated→reload
```
防循环：`markReloadAttempted(remote)` 写 `sessionStorage['sdmh.upd.<stamp>']`；已写过则**不再 reload**，降级为提示。

**多选状态机**（会话态，不进 WorkspaceState，不持久化）
```ts
export type FMSelectPhase = 'idle' | 'selecting';
export interface FMSelectionApi {
  phase: FMSelectPhase;
  isSelected(key: string): boolean;
  selectedCount: number;
  enter(): void; exit(): void;                       // exit 必调 clearFMSelection()
  toggle(key: string, on: boolean): void;            // → fmToggleSelect
  selectAll(keys: string[]): void;                   // → SET_FM_SELECTION(keys,true) 批量
  invert(keys: string[]): void;                      // 逐个 toggle
  clear(): void;                                     // → clearFMSelection()
}
```
状态转移：`idle --enter--> selecting --exit/clear--> idle`；`selecting` 内任意 toggle/全选/反选/批量操作不改变 phase。勾选框仅 `selecting` 显示。

**更新检测关键签名**（`ensureLatest` 流程见第 4 节时序图）。类图见 `docs/class-diagram-v47.mermaid`。

---

### 4. 程序调用流程（三张图，完整版见 `docs/sequence-diagram-v47.mermaid`）

**① PWA 更新检测**
```mermaid
sequenceDiagram
  autonumber
  participant App as main.tsx
  participant Reg as ServiceWorkerRegistration
  participant AU as appUpdate.ts
  participant SW as Service Worker
  participant U as 用户设备
  App->>Reg: registerSW(onRegisteredSW) → reg.update()
  App->>AU: fetchRemoteStamp() [no-store + ?t]
  AU-->>App: remote stamp
  alt stampMismatch(remote)
    App->>AU: markReloadAttempted(remote)
    alt 本会话首次
      AU->>Reg: reg.update(); 若 reg.waiting → SKIP_WAITING
      SW-->>App: activated(isUpdate) → location.reload()
      App->>U: 新 chunk（新戳）加载 → 对比相等，停止
    else 已尝试过
      App->>U: 不 reload，显示「检查更新」提示（防循环）
    end
  else 相等
    App->>U: 正常运行
  end
  Note over App: visibilitychange 回前台 → 重复 reg.update()
```

**② 多选批量操作（状态机）**
```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> selecting: 任务栏/导航栏/菜单 选择
  selecting --> idle: 完成/退出 → clearFMSelection()
  selecting --> selecting: 勾选/全选/反选 → 仅写 fmSelectedNodeKeys
  selecting --> selecting: 复制/剪切/移动/压缩/打包 → 只写第五套或只读 selectedPackIds
```

**③ 导入进菜单**
```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant T as FMTaskBar/FMMoreMenu
  participant D as FMImportDialog(Portal)
  participant Z as UploadZone
  participant P as FileManagerPage(顶层报告区)
  U->>T: 点「上传」/「导入模组压缩包」
  T->>D: 打开模态
  D->>Z: 承载上传卡片（保留 testid/文案）
  U->>Z: 选/拖 zip
  Z->>Z: uploadFolderZip / uploadSingleZips
  Z-->>P: lastParseIssues / dedupeLog 更新
  P->>P: 顶层常驻渲染 ParseIssuesPanel + DedupeReportPanel
  U->>D: 关闭模态
  P->>U: 报告面板仍可见
```

---

### 5. Anything UNCLEAR（待明确，主理人按安全默认拍板）

1. **版本戳 stamp 取值**：建议 `git rev-parse --short HEAD` + 构建时间戳拼接（保证每次 build 不同）；若 CI 无 git 则退化为时间戳。默认按此实现。
2. **多选态是否允许在虚拟根（模组列表）勾选**：建议允许（挂载点 key 为 `modId::@root`，`fmCompress`/复制口径沿用现有）。默认允许。
3. **「按 ID 勾选」在搜索面板内的展开条件**：建议跟随现有 `showIds` 开关（更多操作 toggle 保留），仅在搜索展开且 `showIds` 时显示。默认如此。

---

## Part B · 任务分解

### 6. 依赖包（零新增）

沿用 `react@18.3`、`vite@5.4`、`vite-plugin-pwa@0.20.5`、`vitest@2.1`、`tailwindcss@3.4`。版本戳用 Vite 内置 `define` + `generateBundle`；手势/图标原生；无需 `@use-gesture`/虚拟列表库。

### 7. 任务列表（5 个，按依赖顺序）

**T01 · PWA 强制更新基础设施**（P0，依赖：无）
文件：`vite.config.ts`、`src/vite-env.d.ts`、`src/main.tsx`、`src/utils/appUpdate.ts`(新)、`tests/v47-pwa-update.test.ts`(新)
交付：`version.json` 进包但排除 precache；启动 `registration.update()` + 回前台复查；戳对比 + 一次性 reload + sessionStorage 防循环；「检查更新」入口可用；版本戳纯函数单测。

**T02 · 选中逻辑重写与多选状态机**（P0，依赖：T01）
文件：`src/hooks/useFMSelection.ts`(新)、`FileManagerPage.tsx`、`FMTaskBar.tsx`、`FMNodeRow.tsx`、`FMNavBar.tsx`、`tests/v47-selection.test.tsx`(新)
交付：进入/退出/显隐/全选/反选/清空/批量收口；退出清第五套不碰其余四套；`fmSelectedNodeKeys` 唯一写；会话态不持久化；多选态任务栏 8 项可用。

**T03 · 彻底 Filza 化与导入进菜单**（P0，依赖：T02）
文件：`FileManagerPage.tsx`、`FMImportDialog.tsx`(新)、`FMMoreMenu.tsx`、`UploadZone.tsx`、`FMSearchBar.tsx`、`tests/v47-filza-tap.test.tsx`(新)
交付：删除 L597-650 旧按钮整段；上传/ID 勾选入口归位；解析失败/重复报告顶层常驻且无双份；v31/v6 的 UploadZone testid 与文案逐字保留；7 项菜单文案与结果文案不变。

**T04 · 点不动 / 卡顿修复**（P0，依赖：T02、T03）
文件：`useFMGesture.ts`、`FMNodeRow.tsx`、`FMTaskBar.tsx`、`src/index.css`、`tests/v47-filza-tap.test.tsx`(扩)
交付：遮罩仅按需存在且可关闭；长按/ⓘ 不双触发；勾选不冒泡开文件；disabled 改可点+toast；`memo` + 稳定 key；z-index 规范固化。

**T05 · 集成回归与真机手测**（P0，依赖：T01-T04）
文件：`FileManagerPage.tsx`(收口)、`tests/v46-filza-ui.test.tsx`(最小校验)、`tests/fmActions.test.tsx`、`tests/v40-workspace-settings.test.tsx`
交付：953+ 测试全绿；iOS 15.4 手测清单（主屏启动自动更新 / 双底栏不打架 / 长按 / 多选 / 导入报告可见）。

```mermaid
graph LR
  T01[T01 PWA强更] --> T02[T02 选中状态机]
  T02 --> T03[T03 彻底Filza]
  T02 --> T04[T04 点不动修复]
  T03 --> T04
  T01 --> T05[T05 集成回归]
  T02 --> T05
  T03 --> T05
  T04 --> T05
```

### 8. 共享知识（跨文件约定）

1. **z-index 层级规范**（固化在 `index.css` 注释）：StatusBar `z-40 top-0(+safe)` < NavBar/TaskBar `z-30` < TabBar `z-40 fixed bottom-0` < Portal 菜单/模态 `z-50 fixed inset-0`。遮罩层仅在其宿主渲染时存在，点击空白必须关闭。
2. **版本戳口径**：唯一来源是 `define.__APP_BUILD_STAMP__` 与 `version.json` 的同一 stamp；`version.json` 必须排除 precache（`globIgnores`）并以 `cache:'no-store'` + 时间戳 fetch；**任何 API 响应不得进 SW 缓存**。
3. **reload 防循环**：同一 remote stamp 本会话只尝试 reload 一次（`sessionStorage['sdmh.upd.<stamp>']`）；失败降级为手动入口，绝不无限刷。
4. **多选态边界**：`phase` 仅在组件内 `useState`；唯一写入口 `useFMSelection`；退出/清空只调 `clearFMSelection()`；`fmSelectedNodeKeys` 不可被其他四套（selectedPackIds / `mod:${id}` / selectedUpdateIds / checkedFolderKeys）读写。
5. **文案逐字口径**：7 项操作（复制/剪切/移动/压缩/改名/下载/删除）与结果文案、`导入模组压缩包（可多选）`、`搜索模组库`、`打包所选`、`清空勾选`、`检测全部` 及其 `data-testid` / aria-label 全部保留。
6. **点击分派**：`handleOpen` 5 类（manifest→编辑 / json→编辑 / 图片→预览 / 文本→只读 / 二进制→下载）原样，仅换触发入口；唯一写入仍 `writeManifest`/`writeTextFile`。
7. **手势阈值**：边缘起手 `clientX≤30`、`ΔX≥60`、`|ΔY|<40`、`≤500ms`、单指、非多选/非搜索/菜单关闭才 `enabled`；长按 500ms + 位移 <10px + `suppressClick` 一次性抑制；ⓘ 按钮 touch 起手需 `stopPropagation` 防长按双触发。
8. **零迁移**：不改 `SCHEMA_VERSION`、不加 store/字段、不动 IndexedDB 存量数据。

### 9. 风险与降级

| 风险 | 缓解 / 降级 |
|---|---|
| iOS 更新仍失效（SW 缓存顽固） | 版本戳 no-store 兜底 + 「检查更新」手动入口 + toast 提示"完全关闭后重开"；绝不缓存 API；防循环保证最坏停留在旧版但可用。 |
| 点不动误伤正常点击（遮罩/suppressClick） | 遮罩仅按需渲染且点击空白关闭；`shouldSuppressClick` 一次性消费 + `resetSuppressClick` 在菜单关闭/操作后调用；保留返回栏按钮双通道兜底。 |
| 多选串套 | 唯一写入口 hook + 测试断言四套零变化；`enumerable:false` 保证不持久化。 |
| 测试迁移（v31/v6 直接测 UploadZone） | UploadZone 组件本体、testid、文案不动，仅父级显隐与报告面板开关改造；v26/v30 的 FileTreeExplorer 不动。v46 断言（8 入口 / 打包所选文案 / 导航栏 class）保留。 |
| 报告面板双份 | `UploadZone.showReports` 开关：顶层常驻时关闭内部渲染，模态内开启。 |
| 大列表卡顿 | 数据层不动、零新依赖；`memo(FMNodeRow)` + 稳定 key + 减少每次 render 重建派生（保留 useMemo）；若真机仍卡再评估窗口化（另立需求）。 |
