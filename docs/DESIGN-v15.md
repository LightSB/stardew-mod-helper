# DESIGN v15 — 星露谷模组下载助手 PWA（增量架构设计 + 任务分解）

> 架构师：高见远（Gao） · 输入：`docs/PRD-v15.md`（已完整读取） · 语言：简体中文
> 性质：增量设计。仅覆盖 R1/R2/R3，**不改 v12/v13/v14 已验证逻辑**。

---

## 0. 开工前事实校准（已读源码，纠正主理人简报中的行号/符号偏差）

| 简报说法 | 源码实际 | 对设计的影响 |
| --- | --- | --- |
| `AppState` 在 `src/types/workspace.ts`（约 290–320 行） | `AppState` 定义在 **`src/types/domain.ts:181-213`**；`workspace.ts:306-321` 是 `WorkspaceState` | 滚动字段需**同时**加进两个接口（`createWorkspaceInitialState()` 返回 `WorkspaceState`，被 `createInitialState()` 在 `useAppState.tsx:215` 展开进 `AppState`） |
| `closeExplorer`（约 1078 行） | 实际是 **`closeFolder`**（`useAppState.tsx:1077-1079`），接口声明在 `:111`，调用点在 `FileTreeExplorer.tsx:128` | 恢复时机监听 `explorer.modId → null` 由 `closeFolder` 触发 |
| `openFolder` 在 1047 行 | 实际 `useAppState.tsx:1046-1048`；另 `Breadcrumb.tsx:38` 也调用它（浏览态内回模组根） | `openFolder` 需加"仅从列表进入才记录"的守卫，避免面包屑覆盖存档 |
| `buildPackFileName` 在 523 行 | `zipService.ts:523-525`；唯一调用点 `useAppState.tsx:962` | 签名可保留可选 `now` 参数并忽略，兼容旧测试调用 |
| group 聚合口径 `zipService.ts:363-378` | 已确认：`{parentPath, parentName, childIds}` 按 `groupPath` 聚合、空 `groupPath` 跳过 | 搜索页**复用口径思想**但按 Q1 新规则重写，不复用该函数（它服务于上传结果，非搜索） |

**Q2/Q3/Q4 决策**：直接采信 PRD 默认值 —— 打包名彻底固定 `Mods.zip` 无日期；实现 R1-d 搜索页滚动恢复（独立字段）；半选态用 `indeterminate`，端上不支持时降级为实心勾 + 文案「部分勾选」。
**Q1 决策**：覆盖 PRD 第三节第 2 条默认值，采用**通用容器段剥离规则**（见 §3.2），不再用"组内仅 1 个子模组"判断，不再抛给用户。

---

## 1. 实现方案总览

### 1.1 总体原则

| 原则 | 落地方式 |
| --- | --- |
| 沿用技术栈 | Vite + React 18 + TS + Tailwind，不引入任何 npm 依赖 |
| 零网络请求 | `searchLibrary` / `groupLibraryHits` 均为纯函数；改动不触碰 `nexusApi` / `githubService` / `downloadService` |
| 单一数据源 | 勾选仍只有 `selectedPackIds`；新增批量 action 只写这一份，不新增勾选态 |
| 不改已验证逻辑 | `writeManifest`、`Portal`、图片 MIME、勾选改名、`packTreeToZip` 目录组织、进度/toast、files.json 只读铁律全部不碰 |
| v12 决策保留 | 本地库 `LocalModLibrary` 仍是平铺卡片，**不重新加父分组头**；分组只发生在搜索页 |

### 1.2 R1 — 浏览位置记忆

- 在 `AppState` / `WorkspaceState` 各加两个**会话内存**字段：`libraryScrollY`、`librarySearchScrollY`（R1-d）。初值 0，不写 localStorage/IndexedDB，刷新归零。
- **记录**：`openFolder(modId, origin?)` 在进入浏览前，若当前 `explorer.modId === null`（即从列表进入，排除面包屑回根），取 `window.scrollY` 写入对应字段。
- **恢复**：新增共享 hook `useRestoreScroll`，在 `LocalModLibrary`（本地库）与 `LibrarySearch`（搜索页，R1-d）中调用。因浏览态下这两个组件会被 `FileTreeExplorer` 替换而卸载，关闭后重新挂载时 `useLayoutEffect` 在首帧前 `window.scrollTo(0, min(S, maxScroll))`；一次性消费（消费后清零），避免切 Tab 回来看见陈旧位置。
- **边界**：`navigateInto` / `navigateUp` / 面包屑 `openFolder(sameId)` 因 `explorer.modId !== null` 均不改写存档。

### 1.3 R2 — 搜索结果按文件夹单元分组（核心）

- **匹配扩围**：`searchLibrary()` 保留扁平 `LibraryHit[]` 契约（旧测试兼容），仅把匹配范围从元数据扩展到 `fileTree` 节点名/路径（大小写不敏感子串）。
- **新增纯函数层**：`unitKeyOf()` / `stripGenericContainers()`（Q1 规则）+ `groupLibraryHits()`：把扁平命中 + 全量 `localMods` 聚合为 `LibraryFolderHit[]`，**未命中的同组兄弟也纳入单元**。
- **UI 重构**：`LibrarySearch.tsx` 渲染可展开单元：整体勾选（半选态）、展开、单勾、浏览、云端拉取；目录路径走 `formatModFullPath`，统计求和。
- **批量勾选**：新增 `SET_PACK_SELECT` action + `setPackSelect(ids, selected)` 编排，一次 dispatch、一次 `saveMeta`，Set 去重、跳过不可勾选项。

### 1.4 R3 — 打包名固定 `Mods.zip`

- `config/index.ts` 的 `pack.fileNamePrefix` 由 `'stardew-mods-pack'` 改为 `'Mods'`（仍作文件名唯一配置源）。
- `buildPackFileName()` 返回 `${APP_CONFIG.pack.fileNamePrefix}.zip` = `Mods.zip`；保留可选 `now` 参数并忽略（兼容旧调用/测试签名）；唯一调用点 `useAppState.tsx:962` 无需改。
- 重名交浏览器自动加 `(1)`；不写去重逻辑；`packTreeToZip` 完全不动。

---

## 2. 文件清单

### 2.1 改动/新增一览（共 13 个文件，均不含 `src/` 之外的实现代码）

| # | 相对路径 | 性质 | 需求 | 关键函数 / 字段签名 |
| --- | --- | --- | --- | --- |
| 1 | `src/types/domain.ts` | 改 | R1 | `AppState` 增 `libraryScrollY: number`、`librarySearchScrollY: number`（约 `:211` 后） |
| 2 | `src/types/workspace.ts` | 改 | R1 | `WorkspaceState` 增同名字段（`:306-321`）；类型 `LibraryFolderHit`、`LibraryFolderKind` 建议定义在 `utils/librarySearch.ts` 并从此 re-export（避免类型分散） |
| 3 | `src/hooks/workspaceReducer.ts` | 改 | R1/R2 | `createWorkspaceInitialState()`（`:57`）补两字段初值 0；新增 action `SET_LIBRARY_SCROLL_Y` / `SET_SEARCH_SCROLL_Y` / `SET_PACK_SELECT`；`HYDRATE_LIBRARY`（`:192`）重置两字段为 0 |
| 4 | `src/config/index.ts` | 改 | R1/R3/Q1 | `pack.fileNamePrefix: 'Mods'`（`:31`）；新增 `libraryGrouping: { genericContainerSegments: ['Mods'] }`（大小写不敏感比较） |
| 5 | `src/utils/librarySearch.ts` | 改 | R2/Q1 | `LibraryHit` 增 `groupPath`、`rootFolder`；`searchLibrary()` 签名不变、匹配扩围；新增 `unitKeyOf(mod)`、`stripGenericContainers(path)`、`groupLibraryHits(hits, mods)`、`localModToHit(mod)`、`collectFileTreeStrings(nodes)` |
| 6 | `src/services/zipService.ts` | 改 | R3 | `buildPackFileName(_now?: Date = new Date()): string` → `'Mods.zip'`（`:523`）；其余不动 |
| 7 | `src/hooks/useAppState.tsx` | 改 | R1/R2/R3 | `AppActions` 增 `setPackSelect(ids: string[], selected: boolean): void`、`setLibraryScrollY(y: number): void`、`setSearchScrollY(y: number): void`；`openFolder` 改 `openFolder(modId: string, origin?: 'library' \| 'search')`；`togglePackSelect`（`:800`）旁新增 `setPackSelect` 编排；`packSelected`（`:940`）保持调用 `buildPackFileName()` |
| 8 | `src/hooks/useRestoreScroll.ts` | **新增** | R1/R1-d | `useRestoreScroll(y: number, enabled: boolean, onConsumed: () => void): void` —— 内部 `useLayoutEffect` + `useRef` 一次性守卫 |
| 9 | `src/components/workspace/LocalModLibrary.tsx` | 改 | R1 | `:26` 组件内调用 `useRestoreScroll(state.libraryScrollY, ...)`；**仅此一处改动，不新增分组头** |
| 10 | `src/components/workspace/LibrarySearch.tsx` | 改 | R2/R1-d | 重写 `:12` 组件：单元列表 + 展开态 + 半选 + 浏览（`<FileTreeExplorer/>`）+ 拉取；调用 `useRestoreScroll(state.librarySearchScrollY, ...)` |
| 11 | `tests/v15-pure.test.ts` | **新增** | R2/Q1/R3 | Q1 剥离规则形态矩阵、`groupLibraryHits` 聚合/退化/求和、fileTree 命中、`buildPackFileName()` |
| 12 | `tests/v15-ui.test.ts` | **新增** | R1/R2 | 整体勾选/半选/浏览/拉取、到 `selectedPackIds` 的写入、滚动记录与恢复（jsdom + 可控 scrollTo） |
| 13 | `tests/v3.test.ts` | 改 | R3 | `:669-674` D4 断言由 `stardew-mods-pack-2026-06-01.zip` 改为 `Mods.zip`（**唯一有意破坏的旧契约**） |

> 说明：`tests/v4.test.ts`、`tests/v4-extra.test.ts` **不改**——决策是保留 `searchLibrary()` 扁平返回契约，见 §3.3。

### 2.2 关键类型签名（供工程师直接落地）

```ts
// src/utils/librarySearch.ts（新增类型，单一定义处）
export type LibraryFolderKind = 'folder' | 'self' | 'cloud';

export interface LibraryFolderHit {
  key: string;            // 'folder:'+unitKey | 'self:'+id | 'cloud:'+folderName（React key / 去重键）
  unitKey: string;        // Q1 剥离后的分组键；'' 表示自身即单元（self/cloud）
  kind: LibraryFolderKind;
  title: string;          // folder=unitKey 末段；self=rootFolder||name；cloud=folderName
  directoryPath: string;  // formatModFullPath(代表模组) 口径，与本地库卡片一致
  children: LibraryHit[]; // 单元内全部子项（含未命中的同组兄弟）
  childCount: number;     // children.length（PRD：子模组数 = 组内数量）
  fileCount: number;      // Σ children.fileCount
  totalSize: number;      // Σ children.totalSize
  selectable: boolean;    // children.some(c => c.selectable)
}

export function stripGenericContainers(groupPath: string): string;
export function unitKeyOf(mod: Pick<LocalMod, 'groupPath'>): string;
export function groupLibraryHits(hits: LibraryHit[], mods: LocalMod[]): LibraryFolderHit[];

// src/hooks/workspaceReducer.ts（新增 action）
| { type: 'SET_PACK_SELECT'; ids: string[]; selected: boolean }
| { type: 'SET_LIBRARY_SCROLL_Y'; y: number }
| { type: 'SET_SEARCH_SCROLL_Y'; y: number }

// src/hooks/useAppState.tsx（新增/改编排）
setPackSelect(ids: string[], selected: boolean): void;      // 一次 dispatch + 一次 saveMeta
openFolder(modId: string, origin?: 'library' | 'search'): void;
setLibraryScrollY(y: number): void;
setSearchScrollY(y: number): void;

// src/hooks/useRestoreScroll.ts（新增 hook）
export function useRestoreScroll(
  y: number,
  enabled: boolean,
  onConsumed: () => void,
): void;
```

---

## 3. 数据结构与接口

### 3.1 `LibraryHit`（保留，仅做加法）

```ts
export interface LibraryHit {
  key: string;              // 本地=mod.id；云端=`cloud:${folderName}`
  kind: 'local' | 'cloud';
  id: string;
  name: string;
  author: string;
  folderName: string;
  updateStatus: string;
  fileCount: number;
  totalSize: number;
  selectable: boolean;
  groupPath: string;        // 【新增】mod.groupPath ?? ''；云端固定 ''
  rootFolder: string;       // 【新增】self 单元标题兜底；云端固定 ''
}
```
> 新增字段是**纯增量**，旧测试只读原字段，不受影响；`localModToHit()` 是本地 → Hit 的唯一转换口，`searchLibrary()` 与 `groupLibraryHits()` 都复用它，保证"命中字段唯一来源"。

### 3.2 Q1 — 通用容器段剥离规则（唯一分组口径）

**单一来源**：常量在 `src/config/index.ts` → `APP_CONFIG.libraryGrouping.genericContainerSegments = ['Mods']`；纯函数在 `src/utils/librarySearch.ts` → `stripGenericContainers()`。

```
stripGenericContainers(path):
  segs = String(path ?? '').split('/').map(trim).filter(nonEmpty)
  while segs.length > 0 && GENERIC.has(segs[0].toLowerCase()): segs.shift()   // 支持多级容器、大小写不敏感
  return segs.join('/')

unitKeyOf(mod) = stripGenericContainers(mod.groupPath ?? '')

分组：
  unitKey === ''  → 自身即单元（self）：children = [该 mod 自身]，title = rootFolder || name
  unitKey !== ''  → 文件夹单元（folder）：children = 所有 unitKeyOf(m) === unitKey 的 LocalMod
                    title = unitKey 末段
  云端命中        → 独立 cloud 单元：selectable=false，显示「拉取」
```

| 输入 `groupPath` | 剥离后 `unitKey` | 单元形态 | 标题 | 说明 |
| --- | --- | --- | --- | --- |
| `Mods` | `''` | self | `rootFolder`/`name` | 10 个单包各自成单元，**不再聚成大杂烩**（修复 PRD 漏洞） |
| `mods` | `''` | self | 同上 | 大小写不敏感 |
| `MODS/mods/合集` | `合集` | folder | `合集` | 多级容器全部剥离 |
| `Mods/25144` | `25144` | folder | `25144` | 含组内全部子模组（含未命中） |
| `Mods/合集` | `合集` | folder | `合集` | 两个子模组合并为一个单元 |
| `合集/模组A` | `合集/模组A` | folder | `模组A` | 非容器前缀原样保留 |
| `''` / `undefined` / `///` | `''` | self | `rootFolder`/`name` | 空 groupPath 退化 |

> **与 zipService 的关系**：`zipService.ts:363-378` 的聚合逻辑服务于上传结果展示，**保持不动**；搜索页用本规则重写，避免相互耦合。

### 3.3 `searchLibrary()` 返回契约与兼容决策

| 决策项 | 结论 | 理由 |
| --- | --- | --- |
| `searchLibrary()` 返回类型 | **保持 `LibraryHit[]`**（不改签名、不改返回结构） | `tests/v4.test.ts:206-229`、`v4-extra.test.ts:366-407` 直接断言扁平数组的 `.id/.key/.kind/.selectable` 与长度；改动会大面积破测 |
| 匹配范围 | 元数据字段 ∪ `fileTree` 节点名/路径（递归 `collectFileTreeStrings`）；云端无 fileTree 仍只匹配元数据；空 query 返回全部 | 满足 R2-a；纯增量，旧 fixture（fileTree 多为空）结果不变 |
| 文件夹单元从哪来 | 新增 `groupLibraryHits(hits, mods)`，UI 层组合调用 | 分组逻辑独立纯函数，Q1 规则可单测；不污染旧契约 |
| `LibraryHit` 新增字段 | `groupPath`、`rootFolder` 为可选兼容式加法（必填但测试构造体在 `makeLocalMod` 中已具备来源） | 避免改动旧调用点 |
| `buildPackFileName()` | **有意破坏**：固定 `Mods.zip`，必须更新 `tests/v3.test.ts:669` | R3 明确要求；保留可选 `now` 参数忽略以兼容签名 |

### 3.4 整体勾选 action 契约

```
action: { type: 'SET_PACK_SELECT'; ids: string[]; selected: boolean }

reducer:
  validIds = ids.filter(id => localMods.some(m => m.id === id && m.fileCount > 0))
  selected === true  → selectedPackIds = Array.from(new Set([...old, ...validIds]))  // 去重、跳过云端/空文件
  selected === false → selectedPackIds = old.filter(id => !ids.includes(id))        // 取消不做 valid 过滤
  其余 state 原样透传

编排 setPackSelect(ids, selected):
  dispatch 一次；按上述同一口径算 next；saveMeta('selectedPackIds', next) 一次（不逐 id 持久化）

单元 UI 态：
  checked      = validChildren.length > 0 && validChildren.every(c => selectedSet.has(c.id))
  indeterminate= !checked && validChildren.some(c => selectedSet.has(c.id))
  Q4 降级：不支持 indeterminate 时用实心勾 + 文案「部分勾选」
```
> 单勾仍走 `actions.togglePackSelect(id)`（`:800`）；两者写同一 `selectedPackIds`，天然不冲突。

### 3.5 `libraryScrollY` 生命周期

| 阶段 | 动作 | 落点 |
| --- | --- | --- |
| 初始化 | `= 0`（`createWorkspaceInitialState()`，`workspaceReducer.ts:57`） | 内存 |
| 记录 | `openFolder(modId, origin)` 且 `stateRef.current.explorer.modId === null` → `set{Origin}ScrollY(Math.max(window.scrollY,0))` | `useAppState.tsx:1046` |
| 浏览内导航 | `navigateInto` / `navigateUp` / 面包屑 `openFolder(sameId)` → 守卫不写 | `:1051/:1069`、`Breadcrumb.tsx:38` |
| 恢复 | 列表挂载且 `explorer.modId === null` 且 `y > 0` → `useLayoutEffect` 内 `window.scrollTo(0, Math.min(y, maxScroll))`，`maxScroll = max(document.documentElement.scrollHeight - window.innerHeight, 0)` | `useRestoreScroll.ts` |
| 消费 | 恢复后 `onConsumed()` 清零（ref 守卫一次性），避免切 Tab 后陈旧跳位 | hook 调用方 |
| 重置 | `HYDRATE_LIBRARY` → 0；刷新后由初始态归零 | `workspaceReducer.ts:192` |
| 持久化 | **绝不写入** localStorage / IndexedDB | 全局约定 |

---

## 4. 程序调用流程（Mermaid）

### 4.1 ① 搜索命中 → 文件夹单元 → 整体勾选 → 去打包

```mermaid
sequenceDiagram
  participant U as 用户
  participant LS as LibrarySearch.tsx
  participant SA as useAppState actions
  participant R as workspaceReducer
  participant DB as dbService
  participant PK as PackPanel/packSelected

  U->>LS: 输入关键词(query)
  LS->>SA: setLibraryQuery(q)
  SA->>R: SET_LIBRARY_QUERY
  LS->>LS: searchLibrary(mods, clouds, state) [扩围 fileTree]
  LS->>LS: groupLibraryHits(hits, localMods) [Q1 剥离/聚合/求和]
  LS-->>U: 渲染可展开文件夹单元(标题/副信息/半选框)
  U->>LS: 点击单元整体勾选
  LS->>SA: setPackSelect(validChildIds, true)
  SA->>R: SET_PACK_SELECT(去重/跳过不可勾)
  SA->>DB: saveMeta('selectedPackIds', next) 一次
  R-->>LS: selectedPackIds 更新
  LS-->>U: 单元全选 / 「去打包（已选 N）」+N
  U->>LS: 点击「去打包（已选 N）」
  LS->>PK: onGoPack() → 切到 pack 分段
  U->>PK: 触发 packSelected()
  PK->>PK: packTreeToZip(mods) → buildPackFileName() → Mods.zip
```

### 4.2 ② 进浏览记位置 → 关闭恢复位置（R1 / R1-d）

```mermaid
sequenceDiagram
  participant U as 用户
  participant C as LocalModLibrary / LibrarySearch
  participant A as useAppState.openFolder
  participant R as workspaceReducer
  participant E as FileTreeExplorer
  participant H as useRestoreScroll

  U->>C: 在列表滚动到 S (window.scrollY)
  U->>C: 点击「浏览」(search 页传 origin='search')
  C->>A: openFolder(modId, origin)
  A->>A: 守卫 explorer.modId===null ? 记 y=scrollY : 跳过
  A->>R: SET_LIBRARY_SCROLL_Y(y) / SET_SEARCH_SCROLL_Y(y) + SET_EXPLORER(modId)
  C->>E: 列表卸载，挂载 FileTreeExplorer
  U->>E: navigateInto / navigateUp / 面包屑(均不改写 y)
  U->>E: 点击「关闭浏览」→ actions.closeFolder()
  E->>R: SET_EXPLORER({modId:null, path:[]})
  C->>C: 列表重新挂载
  C->>H: useRestoreScroll(savedY, enabled)
  H->>H: useLayoutEffect(首帧前) scrollTo(0, min(y, maxScroll))
  H->>R: onConsumed() → 字段清零(一次性)
  C-->>U: 视口回到进入浏览前的 S (±2px)
```

### 4.3 ③ 打包下载 `Mods.zip`（R3）

```mermaid
sequenceDiagram
  participant U as 用户
  participant A as useAppState.packSelected
  participant Z as zipService
  participant C as APP_CONFIG
  participant B as 浏览器

  U->>A: 点击打包下载
  A->>A: 过滤 selectedPackIds ∩ fileTree 含文件的 mods
  A->>Z: packTreeToZip(mods, onProgress) [目录组织不变]
  Z-->>A: Blob
  A->>C: 读取 pack.fileNamePrefix ('Mods')
  A->>Z: buildPackFileName() → 'Mods.zip'
  A->>B: triggerBrowserDownload(objectUrl, 'Mods.zip')
  A->>A: SET_PACK_PROGRESS(done) + toast（与现状一致）
  Note over B: 同名已存在 → 浏览器自动命名 Mods (1).zip，应用不去重
```

---

## 5. 任务列表（按依赖排序，共 5 个任务）

| 任务 | 名称 | 对应需求 | 涉及文件（≥3） | 依赖 | 优先级 | 验收点 |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** | 状态与配置底座 | R1/R2/R3/Q1 | `src/types/domain.ts`、`src/types/workspace.ts`、`src/hooks/workspaceReducer.ts`、`src/config/index.ts` | — | P0 | 两个滚动字段在两接口均声明、初值 0、不持久化；3 个新 action 编译通过；`HYDRATE_LIBRARY` 重置滚动；`pack.fileNamePrefix='Mods'`；通用容器常量单一来源 |
| **T2** | 纯函数与打包服务 | R2/Q1/R3 | `src/utils/librarySearch.ts`、`src/services/zipService.ts`、`tests/v15-pure.test.ts` | T1 | P0 | `stripGenericContainers` 覆盖大小写/多级/空；`groupLibraryHits` 聚合含未命中兄弟、求和正确、self 退化；`searchLibrary` 旧测试全绿；`buildPackFileName()` 恒返回 `Mods.zip` |
| **T3** | 编排与滚动钩子 | R1/R1-d/R2 | `src/hooks/useAppState.tsx`、`src/hooks/useRestoreScroll.ts`(新)、`tests/v15-ui.test.ts`(部分) | T1、T2 | P0 | `openFolder` 守卫正确（面包屑不覆盖）；`setPackSelect` 一次 dispatch + 一次 saveMeta、Set 去重、跳过云端；列表内导航不改写存档 |
| **T4** | UI 集成与恢复挂载 | R1/R1-d/R2 | `src/components/workspace/LibrarySearch.tsx`、`src/components/workspace/LocalModLibrary.tsx`、`tests/v15-ui.test.ts` | T2、T3 | P0 | 单元默认折叠、展开单勾、半选态、整体勾选、浏览、拉取齐全；目录路径走 `formatModFullPath`；关闭浏览回原位置 ±2px、越界取 min；本地库仍平铺无分组头；零网络；空态/去打包按钮保留 |
| **T5** | 旧契约收口与全量回归 | R3 + 兼容 | `tests/v3.test.ts`、`tests/v4-extra.test.ts`(追加 fileTree 命中用例)、`tests/v15-regression.test.ts`(新) | T2、T4 | P1 | v3 D4 改断言 `Mods.zip`；v4/v4-extra 不改原断言仍绿；`npm test` 全通过；`npm run build` 类型检查通过 |

### 5.1 任务依赖图

```mermaid
graph LR
  T1[T1 状态与配置底座] --> T2[T2 纯函数与打包服务]
  T1 --> T3[T3 编排与滚动钩子]
  T2 --> T4[T4 UI集成与恢复挂载]
  T3 --> T4
  T2 --> T5[T5 旧契约收口与回归]
  T4 --> T5
```

---

## 6. 共享知识 / 跨文件约定（工程师必读）

| # | 约定 | 唯一来源 / 落点 |
| --- | --- | --- |
| 1 | 通用容器段剥离规则 | 常量 `APP_CONFIG.libraryGrouping.genericContainerSegments`（`config/index.ts`）；纯函数 `stripGenericContainers` / `unitKeyOf`（`utils/librarySearch.ts`）。**禁止在组件或其他文件硬编码 `'Mods'` 判断** |
| 2 | 搜索命中字段 | `LibraryHit` + `localModToHit()`（`utils/librarySearch.ts`）是唯一定义；`searchLibrary` 与 `groupLibraryHits` 共用，`LibrarySearch.tsx` 不得自行拼字段 |
| 3 | 统计口径 | 单元 `fileCount` / `totalSize` = `Σ children`；`childCount = children.length`；目录路径 = `formatModFullPath(代表模组)`（`utils/format.ts:42`），与本地库卡片一致 |
| 4 | 勾选唯一数据源 | `selectedPackIds`；`togglePackSelect` 与 `setPackSelect` 只写它；不新增第二份勾选态、不写云端 id |
| 5 | 防重复聚合 | 每个 LocalMod 只属于一个 `unitKey`；`groupLibraryHits` 用 `Map<unitKey, unit>` 保证每键仅一个单元；云端子项不并入本地文件夹单元；单元顺序按首次命中顺序稳定输出 |
| 6 | 滚动存档 | `libraryScrollY` / `librarySearchScrollY` 仅内存；只由 `openFolder` 写，只由 `useRestoreScroll` 读并清零；列表内导航禁写 |
| 7 | 零网络 / 只读铁律 | 本轮所有新逻辑纯本地；不改下载主流程、`files.json` 只读、API Key/token 隐私、`writeManifest`/`Portal`/图片 MIME/勾选改名 |
| 8 | 半选态 | `indeterminate` 优先，降级实心勾 + 「部分勾选」（Q4） |

---

## 7. 测试要点（QA 覆盖清单）

### 7.1 对应 PRD 验收标准

| 编号 | 用例 | 期望 |
| --- | --- | --- |
| R1-a | 列表滚到 S>0 → 浏览 → 关闭 | `window.scrollY ≈ S`（±2px），不回顶 |
| R1-b | 刷新 / 切 Tab 返回 | 允许回顶；内存字段未写 IndexedDB/localStorage |
| R1-b | 浏览内 navigateInto/Up/面包屑 | `libraryScrollY` 不变，退出仍回 S |
| R1-c | 列表变短后退出 | 恢复 `min(S, maxScroll)`，无越界空白 |
| R1-d | 搜索结果滚到 S → 浏览 → 关闭 | 搜索列表回 S，且不影响 `libraryScrollY` |
| R2-a | `25144` 仅在 fileTree 文件名/路径中 | 命中并显示所属文件夹单元；大小写不敏感、子串匹配；空 query 返回全部；云端无 fileTree 仍只匹配元数据；fetch 调用 0 次 |
| R2-b | 多个 LocalMod 同 `groupPath` | 合并为一个单元、含全部子模组（含未命中） |
| R2-c | 单元含 A(10/100KB)、B(20/200KB) | 副信息「2 个子模组 · 30 个文件 · 300 KB · 目录 …」；标题=父目录末段；子行用 `mod.name` |
| R2-d | 整体勾选 / 再点取消 | +3 / -3 到 `selectedPackIds`，无重复 id；云端跳过；单位内单勾后半选态 |
| R2-d | 浏览 / 拉取 | 浏览进 `FileTreeExplorer` 且 `explorer.modId=A.id`；云端不可勾、显示「拉取」、沿用 `pullFromCloud` |
| R2-e | 去打包 / 空态 / 零网络 | `packSelected()` 行为不变；无命中保留 `EmptyState`；实时过滤 0 请求 |
| R3 | 任意勾选集合打包下载 | 文件名 `Mods.zip`，无日期/无 `stardew-mods-pack`；重名交浏览器；进度/toast 不变 |

### 7.2 Q1 剥离规则形态矩阵（新增重点）

| groupPath | 期望单元 | 期望标题 |
| --- | --- | --- |
| `Mods`（10 个单包） | 10 个 self 单元 | 各自 `rootFolder`/`name` |
| `mods` / `MODS` | self | 同上 |
| `MODS/mods/合集` | 1 个 folder（键=`合集`） | `合集` |
| `Mods/25144` | 1 个 folder（含全部子模组） | `25144` |
| `Mods/合集`（A、B 两个） | 1 个 folder（2 子模组） | `合集` |
| `合集/模组A` | folder（键=`合集/模组A`） | `模组A` |
| `''` / `undefined` / `///` | self | `rootFolder`/`name` |

### 7.3 旧测试兼容

- `tests/v4.test.ts`、`tests/v4-extra.test.ts` 原断言**不改、全绿**（`searchLibrary` 扁平契约保留）。
- `tests/v3.test.ts:669-674` 唯一改写：`Mods.zip`。
- `buildPackFileName(new Date(...))` 传入日期仍可编译（参数被忽略）。
- 全量 `npm test` 与 `npm run build`（tsc）通过；未新增任何 npm 依赖（对照 `package.json`）。

---

## 8. Anything UNCLEAR（已拍板，无需再问用户）

| 项 | 架构决策 |
| --- | --- |
| Q1 容器名清单 | 先放 `['Mods']`（大小写不敏感、多级）。若后续出现 `Content`、`Mods(1)` 等容器，仅改 config 一处，不动纯函数 |
| R1-d 是否必做 | Q3 默认「是」，本设计纳入 T3/T4 |
| 半选态端上支持 | Q4 默认 indeterminate，降级实心勾 + 「部分勾选」 |
| 云端命中与本地同目录是否合并 | 不合并：云端未拉取项无本地 fileTree，保持独立 cloud 单元，沿用既有「拉取」流程，符合 R2-d |
| 已有 `Mods.zip` 重名 | 浏览器自动 `(1)`，应用不做自定义去重（R3） |
