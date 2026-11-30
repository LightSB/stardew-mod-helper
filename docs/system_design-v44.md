# v44 系统设计：全量解压 + 文件夹搜索 + 取消去重 + 重复日志

> 架构师：高见远（Gao）｜基线：v43 `1e3cea5`｜目标：iOS 15.4+ Safari PWA
> 本文仅做设计，未改代码、未提交 git。图另存 `class-diagram-v44.mermaid` / `sequence-diagram-v44.mermaid`。

## Part A 系统设计

### 1. 实现方案与选型理由

**难点**：① 全量解压不得复现 v37 前的 OOM；② 无 manifest 的孤儿条目数量不可控；③ 取消去重后仍要"报告"重复但不改库；④ 四套勾选隔离 / 双滚动位置 / 多 ID 自动勾选是用户习惯红线。

**选型**：
- 运行时继续 `@zip.js/zip.js@~2.25.1` 的 `withZipReader` 流式遍历 + 逐条 `getData`；**禁止整包 `arrayBuffer()`/`Blob` 常驻**；JSZip 仅作测试 oracle。
- **两阶段解压 + 双预算**：阶段一按原逻辑认领 manifest 组（模组优先落库并释放 Blob）；阶段二用剩余预算处理孤儿条目。共享总账 8GiB / 20 万条，孤儿另设二级上限 2GiB / 5 万条。
- 重复日志为**会话态**（AppState），不写 IndexedDB：与导入批次强相关，跨会话无意义且省 IO。
- 零新增依赖，避免 iOS 15.4 新 polyfill 与 PWA 预缓存策略变动。

**数据模型决策（推荐方案 a：扩展 LocalMod）**：新增 `isPlainFolder?` / `displayName` / `sourcePath`，与模组共用 `fileTree`。

| 维度 | (a) 扩展 LocalMod ✅ | (b) 新增 FolderEntry |
|---|---|---|
| 勾选 / 四套隔离 | 零改动，树自然纳入 | 新节点类型 + 四套状态全改 |
| 打包 | 复用 `packTreeToZip` | 需包装转换 |
| 搜索 | 两套 search 自动覆盖 | 双路径合并 |
| 检测 / 去重 | 守卫显式跳过 | 天然隔离 |
| 内存 / 持久化 | 零新增实体 | 双实体同步成本 |

结论选 (a)：`isPlainFolder` 为**可选字段（缺省 false）**，兼容存量 IndexedDB 记录、无需迁移；用 `isRealMod()` 单一守卫收口所有"模组语义"分支（检测、去重、ID 自动勾选、统计文案）。散文件聚合为一个虚拟普通文件夹（`sourcePath='__root__/'`，`displayName=zip 文件名`）。

**普通文件夹能力边界**：可见 / 可手动勾选 / 可打包（保留路径前缀）；**不可**参与版本检测、不参与 ID 自动勾选、无 uniqueId、不计入去重统计。

### 2. 文件列表（相对 `stardew-mod-helper/`）

| 状态 | 文件 | 用途 |
|---|---|---|
| 新增 | `src/types/dedupeLog.ts` | `DedupeLogEntry` / `DedupeKind` / `ModRef` |
| 新增 | `src/utils/zipEntryClassifier.ts` | 孤儿条目归集、散文件聚合、虚拟文件夹构建、预算闸门、重复分类 |
| 修改 | `src/types/workspace.ts` | `LocalMod` 增量字段 + `isRealMod()` 守卫 |
| 修改 | `src/services/zipService.ts` | `parseModsZip` 两阶段全量解压（签名不变） |
| 修改 | `src/utils/librarySearch.ts` | 关键词 / ID 搜索纳入 plain folder + 空 manifest 保护 |
| 修改 | `src/components/workspace/LibrarySearch.tsx` | 显示"文件夹"命中；`selectByIds` 仅勾选真实模组 |
| 修改 | `src/utils/idSelect.ts` | `selectByIds` 加 `isRealMod` 过滤 |
| 修改 | `src/utils/folderTree.ts` | 文件夹节点标识 / 勾选透传（结构不变） |
| 修改 | `src/utils/outdatedMods.ts` | 检测范围统一 `isRealMod` 过滤 |
| 修改 | `src/utils/modDedupe.ts` | 保留 `analyzeModDedupe`，新增 `classifyDedupe`（只产出日志） |
| 修改 | `src/hooks/useAppState.tsx` | `uploadFolderZip` / `uploadSingleZips` 改纯追加 + 写 `dedupeLog` + 两处文案 |
| 修改 | `src/components/workspace/StatusBar.tsx` | "N 处重复（查看）"日志入口 / 日志面板（位置待确认） |
| 修改 | `vite.config.ts` | 核对 PWA precache 覆盖新 chunk（大概率零改动） |
| 新增 | `tests/fixtures/v44PlainFolder.ts` | JSZip oracle 夹具 |
| 新增 | `tests/v44-full-extract.test.ts` | 两阶段解压 / 预算 / 散文件聚合 |
| 新增 | `tests/v44-dedupe-log.test.tsx` | 纯追加 / 日志结构 / 文案 |
| 新增 | `tests/v44-search.test.tsx` | plain folder 命中 / ID 不自动勾选 |
| 修改 | `tests/v34-dedupe.test.tsx`, `tests/v16-search.test.ts`, `tests/v23-folder-tree.test.ts` | 旧断言适配 |

### 3. 数据结构与接口

```ts
// src/types/workspace.ts（增量，全字段向后兼容）
export interface LocalMod {
  /* ...现有 id/name/author/version/fileTree/fileCount/totalSize/rootFolder/source/uniqueId 等全部保留 */
  manifest: ModManifest | null;
  isPlainFolder?: boolean;   // 缺省 false，兼容存量 IndexedDB
  displayName: string;       // mod=manifest.name；plain folder=文件夹名 / zip 名
  sourcePath: string;        // 包内根路径，如 'Mods/Foo/' | '__root__/'
}
export const isRealMod = (m: LocalMod): boolean =>
  m.manifest !== null && !m.isPlainFolder;

// src/types/dedupeLog.ts（新增）
export type DedupeKind = 'uid' | 'folderKey' | 'sameName' | 'newerVersion';
export interface ModRef { name: string; version: string; path: string; uniqueId?: string }
export interface DedupeLogEntry {
  kind: DedupeKind; batchId: string; timestamp: string;  // ISO 8601 UTC
  incoming: ModRef; existing: ModRef; hint: string;
}
// path 口径：`${zipName}!${rootFolder}${relativePath}`，新旧两侧都记录

// src/services/zipService.ts（签名不变）
export async function parseModsZip(file: Blob, onProgress?: ProgressFn): Promise<LocalMod[]>;

// src/utils/zipEntryClassifier.ts（新增）
collectOrphanEntries(entryByName: Map<string, ZipEntry>, claimed: Set<string>): Map<string, ZipEntry[]>;
buildPlainFolderMod(folderPath: string, entries: ZipEntry[], budget: Budget, zipName: string): Promise<LocalMod>;
classifyDedupe(existing: LocalMod[], incoming: LocalMod[], zipName: string): DedupeLogEntry[]; // 只产出日志，不改库
```

**类图要点**（详见 `class-diagram-v44.mermaid`）：`ZipService` → `Budget` 强制双预算 → `WorkspaceStore.put` 逐组落库；`ZipEntryClassifier` 产出 plain folder `LocalMod`；`DedupeLogger.classify` 生成 `DedupeLogEntry[]` 进 `AppState.dedupeLog`；`LibrarySearch` / `outdatedMods` 统一经 `isRealMod` 过滤。

### 4. 程序调用流程

**① 导入（全量解压 + 重复日志）**
```mermaid
sequenceDiagram
  participant U as 用户
  participant A as useAppState
  participant Z as parseModsZip
  participant B as Budget
  participant C as ZipEntryClassifier
  participant D as dbService
  participant L as DedupeLogger
  U->>A: 上传 zip / 文件夹
  A->>Z: parseModsZip(blob)
  Z->>Z: withZipReader 遍历中央目录 → entryByName
  Z->>Z: splitTreeByManifests → 阶段一组
  loop 每组 manifest
    Z->>B: consume(真实字节, 条目数)
    Z->>D: put(buildModFromLocation(...))
    Z->>Z: 释放该组 Blob
  end
  Z->>C: collectOrphanEntries(entryByName, claimed)
  loop 每个孤儿桶（剩余预算内）
    C->>B: consume(孤儿字节/条目, 二级上限)
    C->>C: buildPlainFolderMod（散文件归入 __root__）
    C->>D: put(plain folder LocalMod)
    C->>C: 释放 Blob
  end
  Z-->>A: LocalMod[]
  A->>L: classifyDedupe(库内已有, incoming, zipName)
  L-->>A: DedupeLogEntry[] → dedupeLog（会话态）
  A->>D: putAll(incoming) 纯追加（不归并、不替换）
  A-->>U: "N 个模组与文件夹 / 检测到 N 处重复（查看）"
```

**② 搜索与自动勾选**
```mermaid
sequenceDiagram
  participant U as 用户
  participant S as LibrarySearch
  participant Q as librarySearch / ByIds
  participant I as idSelect
  participant V as AppState(四套勾选)
  U->>S: 输入关键词 / ≥2 个 ID
  S->>Q: searchLibrary / searchLibraryByIds
  Q->>Q: 关键词: displayName 匹配（含父名退化, manifest 空值保护）
  Q->>Q: ID: uniqueId 命中 + plain folder 用 displayName/路径末段命中
  Q-->>S: LocalMod[]（含 plain folder, 仅显示）
  S->>V: 恢复 librarySearchScrollY
  opt 多 ID 模式
    S->>I: selectByIds(ids, hits)
    I->>I: filter(isRealMod) —— plain folder 不自动勾选
    I-->>V: 仅写 selectedPackIds（模组）
  end
  S-->>U: 命中列表（文件夹标注"文件夹"）
```

**③ 重复日志查看**
```mermaid
sequenceDiagram
  participant U as 用户
  participant SB as StatusBar
  participant AS as AppState.dedupeLog
  U->>SB: 点击"检测到 N 处重复（查看）"
  SB->>AS: 读取会话态日志（按 batchId 分组）
  AS-->>SB: DedupeLogEntry[]（kind / hint / 两侧 path）
  SB-->>U: 展示"在哪里重复：现有 path ↔ 新导入 path"
  U->>SB: 清空 / 关闭（不落库）
  SB->>AS: 清空 dedupeLog
```

### 5. 任务列表（按实现顺序，≤5）

| ID | 任务 | 改动文件 | 依赖 | 优先级 |
|---|---|---|---|---|
| T01 | 基础层：类型 / 守卫 / 分类器骨架 / 夹具 | `src/types/workspace.ts`, `src/types/dedupeLog.ts`, `src/utils/zipEntryClassifier.ts`, `tests/fixtures/v44PlainFolder.ts`, `tests/v44-full-extract.test.ts` | — | P0 |
| T02 | 导入管线：两阶段全量解压 + 双预算 | `src/services/zipService.ts`, `tests/v44-full-extract.test.ts`, `src/utils/zipEntryClassifier.ts` | T01 | P0 |
| T03 | 搜索与勾选：plain folder 命中 + ID 不自动勾选 | `src/utils/librarySearch.ts`, `src/components/workspace/LibrarySearch.tsx`, `src/utils/idSelect.ts`, `src/utils/folderTree.ts`, `tests/v44-search.test.tsx` | T01 | P0 |
| T04 | 取消去重 + 日志 + 文案 | `src/utils/modDedupe.ts`, `src/utils/outdatedMods.ts`, `src/hooks/useAppState.tsx`, `src/components/workspace/StatusBar.tsx`, `tests/v44-dedupe-log.test.tsx` | T01 | P0 |
| T05 | 集成回归：PWA preCache / iOS 验证 / 全量测试 | `vite.config.ts`, `tests/v34-dedupe.test.tsx`, `tests/v16-search.test.ts`, `tests/v23-folder-tree.test.ts`, `docs/sequence-diagram-v44.mermaid` | T02,T03,T04 | P1 |

```mermaid
graph LR
  T01 --> T02; T01 --> T03; T01 --> T04; T02 --> T05; T03 --> T05; T04 --> T05
```

## Part B 交付约定

### 6. 依赖包

**无新增运行时依赖**。`@zip.js/zip.js@~2.25.1`（流式）、`jszip@^3.10.1`（仅测试 oracle）、`vite-plugin-pwa@^0.20.5`（需核对新 chunk 进 precache，`skipWaiting/clientsClaim` 生效）。iOS 15.4 无新 polyfill 需求。

### 7. 共享知识（跨文件强制约定）

- **标识**：`isPlainFolder` 缺省 false；一切"模组语义"分支必须经 `isRealMod()`；散文件根 `sourcePath='__root__/'`。
- **路径口径**：`zipName!rootFolder/relativePath`，重复日志两侧均记录完整路径。
- **预算**：总账 8GiB / 20 万条；孤儿二级上限 2GiB / 5 万条；单文件 >200MB 跳过并记日志；阶段一优先，预算耗尽不阻断已落库模组。
- **错误分类**：`BUDGET_EXCEEDED` / `ENTRY_SKIPPED` / `CORRUPT_ENTRY` / `DEDUPE_INFO`（日志面板按此分级）。
- **文案口径**：`N 个模组` → `N 个模组与文件夹`；`检测到 N 个重复` → `检测到 N 处重复（查看）`；`已更新 N 个` → `新增 N 个`（删除"已更新"语义）。
- **习惯契约**：四套勾选隔离、双滚动位置（librarySearchScrollY / libraryScrollY）不变；多 ID 自动勾选只写 `selectedPackIds` 且仅模组；关闭浏览回原位。

### 8. 风险与降级

| 风险 | 对策 | 验证点 |
|---|---|---|
| OOM 回归 | 两阶段 + 双预算 + 逐组释放；禁止 `arrayBuffer()`；code review 断言 | 90MB / 500MB / 多包连续导入真机测 |
| 无 manifest 条目海量 | 孤儿二级上限 + 单文件闸门；阶段一先落模组，孤儿超额只记日志 | JSZip oracle 造 6 万孤儿条目夹具 |
| 取消去重后库膨胀 | `analyzeModDedupe` 保留但不再调用；日志提供路径定位，手动清理（本次不做自动删） | 重复导入 3 次，库条数线性增长符合预期 |
| 搜索误勾选 | `selectByIds` 守卫 + 单测锁定 plain folder 不进 selectedPackIds | v44-search 测试 |
| iOS 15.4 | 不新增依赖；流式 `getData` 与 IndexedDB 事务容量真机验证；SW 更新后新 chunk 预缓存 | WebKit/真机冷启动 + 断网复访 |

### 9. 待明确事项（需用户拍板）

1. 散文件虚拟文件夹命名：用 **zip 文件名** 还是固定 `(根目录)`？本文暂定前者。
2. 普通文件夹**允许勾选打包**（本文推荐允许）——请确认。
3. 重复日志是否需要"一键跳到文件 / 删除重复"操作，还是**只展示路径**？本文暂定只展示。
4. 是否保留一个**去重开关**（未来可切回归并）？本文暂定不保留 UI 开关，仅保留函数。
5. 孤儿二级上限具体数值（本文建议 2GiB / 5 万条 / 单文件 200MB）是否可接受？
6. 检测模块 `src/utils/outdatedMods.ts` 的"检测范围口径"是否还包含 nexus 远程版本比对？本文默认仅本地模组参与。
