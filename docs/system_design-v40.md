# v40 系统架构设计 · 支持 1GB+ 单个 zip 导入

> 架构师：高见远（Gao） · 基线：HEAD `b564fe7`（v39） · 仅设计，不改码、不提交 git
> 命名说明：沿用仓库 `DESIGN-vNN / system_design-vNN` 惯例，保留 v1 的 `system_design.md` 基线文件，本版输出为 `-v40`。

## 0. 目标与不可变约束

- 目标：消除 iOS Safari 堆上限导致的 1GB 单包崩溃；导出侧同步消除 OOM。
- 冻结接口：`parseModsZip(file, mode, onProgress)`、`packTreeToZip(mods, onProgress)`、`buildTreeFromEntries`、`findManifestPath`、`extractManifest`、`patchManifestName`、`buildModsZip` 等签名与行为不变；`useAppState` / 组件零改动或仅文案改动。
- 冻结口径：manifest 分组与父子归属、`WeakMap<Blob, Manifest>` 预读缓存、坏 manifest 失败隔离（中文 reason / issueDetail）、JSONC 容错、去重保留最高版、进度 phase 与文案、`N 个模组` 结果文案、四套勾选隔离键。

## Part A：系统设计

### 1. 实现方案

**根因**：`JSZip.loadAsync(file)` 内部把整包读入 JS 堆，解压产物也是 `Uint8Array`；iOS Safari 堆上限几百 MB，1GB 必崩。前两轮只削了「同时持有几份」，没改变「整包必须进堆」这一事实。

**选型**：`@zip.js/zip.js@~2.25.1`（BSD-3-Clause）**native 构建** `@zip.js/zip.js/index-native.js`。

- `new ZipReader(new BlobReader(file))`：`BlobReader` 用 `blob.stream()/slice()` 按需范围读，压缩数据留在浏览器 Blob 存储，不进 JS 堆；`getEntriesGenerator()` 惰性枚举中央目录。
- `entry.getData(new BlobWriter())`：2.25.1 的 `BlobWriter` 经 `TransformStream` → `new Response(readable).blob()` 直落原生 Blob；单条目完成前只有 256KB 分块在堆里。
- **为什么 native**：官方 `index-native.js` 显式 `wasmURI: null`，并注册纯 JS 的 `CompressionStreamFallback` / `DecompressionStreamFallback`（zlib-js），因此 iOS 15.4 无 WASM、无 `CompressionStream` 也能 inflate/deflate；不需要 `wasm-unsafe-eval`，满足 CSP 收紧场景。默认 WASM 构建则需 Safari 15.1+ 且引入 `.wasm` 产物，排除。
- **分层**：`zipService.ts` 退居「编排门面」，只保留分组/缓存/失败隔离/进度口径；新增 `zipBackend.ts` 作为唯一 zip.js 边界，对外暴露不透明 entry handle。上层与测试都不直接触碰 zip.js API。
- **导出**：`new ZipWriter(new BlobWriter('application/zip'), { level: 6 })` + `writer.add(path, new BlobReader(blob))`，删掉 `blobToBytes(node.data)` 的整文件 `Uint8Array` 拷贝。
- **预算**：枚举阶段按 Central Directory 元数据累加 `uncompressedSize`，零解压即可拦截解压炸弹。

### 2. 文件列表

| 文件 | 动作 | 说明 |
| --- | --- | --- |
| `package.json` / `package-lock.json` | 改 | 新增 `@zip.js/zip.js` 到 dependencies；`jszip` 移到 devDependencies（仅测试夹具/对照） |
| `src/config/index.ts` | 改 | 新增 `APP_CONFIG.zip` 三个预算 + `maxWorkers` |
| `src/services/zipBackend.ts` | 新 | native zip.js 适配层：`withZipReader` / `readBlob` / `writeZip` / `ZipBudgetError` |
| `src/services/zipService.ts` | 改 | `parseModsZip`、`packTreeToZip` 改调后端；其余导出函数**原样保留** |
| `src/hooks/useAppState.tsx` | 可选改 | 仅 >300MB 确认/toast 文案，逻辑与阈值不动 |
| `tests/v40-zip-native.test.ts` | 新 | native 导入路径、预算、进度口径、导出对照、无 runtime JSZip |
| `tests/v34-zip.test.ts` / `tests/v38-oom.test.ts` | 改 | 源码文本断言换成 zip.js 惯用法；观测点换 adapter spy |
| `tests/fixtures.ts` | 可选改 | 提取 zip.js 夹具 helper（JSZip 造字节仍保留） |
| `vite.config.ts` | 核对不改 | 静态 import → 产物落在 `assets/**/*.js`，现有 workbox `globPatterns` 已覆盖 |
| `docs/system_design-v40.md`、`docs/sequence-diagram-v40.mermaid`、`docs/class-diagram-v40.mermaid` | 新 | 本设计 |

其余 74 个测试文件零改动。

### 3. 数据结构与接口

```ts
// src/services/zipBackend.ts —— 唯一允许 import zip.js 的文件
import { BlobReader, BlobWriter, ZipReader, ZipWriter, configure } from '@zip.js/zip.js/index-native.js';

export interface ZipEntryHandle {          // 不透明句柄，zipService 只当 token 传递
  readonly name: string;                   // 原始条目名（未归一化）
  readonly directory: boolean;
  readonly uncompressedSize: number;       // 来自中央目录，用于预算
  readonly raw: unknown;                   // zip.js Entry，仅本文件解引用
}
export interface ZipHandle {
  listEntries(): AsyncGenerator<ZipEntryHandle>;
  readBlob(handle: ZipEntryHandle): Promise<Blob>;
}
export interface ZipWriteItem { path: string; data: Blob; }
export class ZipBudgetError extends Error {}  // message 为中文，禁止原生 message 外泄

export function withZipReader<T>(file: Blob, fn: (h: ZipHandle) => Promise<T>): Promise<T>;
export function writeZip(items: Iterable<ZipWriteItem>, onEntry?: (path: string) => void): Promise<Blob>;
```

门面签名（**全部冻结**）：

```ts
parseModsZip(file: File, mode: ZipMode, onProgress?: ProgressCallback): Promise<ModParseOutcome>
packTreeToZip(mods: LocalMod[], onProgress?: ProgressCallback): Promise<Blob>
buildTreeFromEntries(items: FlatFileItem[], onProgress?: ProgressCallback): Promise<FSTreeNode[]>
findManifestPath(fileTree: FSTreeNode[], maxDepth?: number): ManifestLookup
extractManifest(fileTree: FSTreeNode[]): Promise<ManifestParseResult>
patchManifestName(text: string, name: string): string
buildModsZip(mods: LocalMod[], onProgress?: ProgressCallback): Promise<Blob>  // 别名
```

完整类图见 `docs/class-diagram-v40.mermaid`；缩略：

```mermaid
classDiagram
  class ZipService {
    +parseModsZip(file, mode, onProgress) Promise~ModParseOutcome~
    +packTreeToZip(mods, onProgress) Promise~Blob~
    +findAllManifestLocations(items) ManifestLocation[]
    +splitTreeByManifests(items, locations) Slice[]
    +buildModFromLocation(location, items, source) Promise~LocalMod~
  }
  class ZipBackend {
    +withZipReader(file, fn) Promise~T~
    +writeZip(items, onEntry) Promise~Blob~
  }
  class ZipHandle {
    +listEntries() AsyncGenerator
    +readBlob(handle) Promise~Blob~
  }
  class ZipEntryHandle { +name +directory +uncompressedSize +raw }
  class ZipBudgetError
  class ManifestCache { <<WeakMap~Blob,Manifest~>> }
  class APP_CONFIG { +zip: ZipBudgets }
  ZipService --> ZipBackend : 唯一 I/O 出口
  ZipBackend --> ZipHandle : withZipReader 回调内有效
  ZipHandle ..> ZipEntryHandle : yields
  ZipBackend ..> ZipBudgetError : throws
  ZipService --> ManifestCache : 预读命中
  ZipService --> APP_CONFIG : 预算口径
```

### 4. 程序调用流程

导入（完整版见 `docs/sequence-diagram-v40.mermaid`）：

```mermaid
sequenceDiagram
  actor U as 用户
  participant S as useAppState
  participant P as zipService
  participant B as zipBackend
  participant Z as zip.js native
  participant D as IndexedDB
  U->>S: uploadFolderZip(1GB File)
  S->>P: parseModsZip(file, mode, onProgress)
  P->>B: withZipReader(file, cb)
  B->>Z: new ZipReader(new BlobReader(file))
  B->>Z: getEntriesGenerator() 惰性枚举
  Z-->>B: 元数据（name/size/dir）
  B->>B: 条目数 + 解压总量预算校验
  B-->>P: entryByName + 不透明 handles
  P->>P: findAllManifestLocations(skeleton 占位 Blob)
  loop 每个 manifest
    P->>B: readBlob(handle)
    B->>Z: getData(new BlobWriter())
    P->>P: parseJsoncManifest → manifestCache.set(blob, m)
  end
  loop 每组 slice
    loop 组内条目
      P->>B: readBlob(handle)
      B->>Z: getData(new BlobWriter())
    end
    P->>P: buildModFromLocation（缓存命中，零二次解压）
    P-->>S: onProgress({phase:'manifest'})
  end
  B->>Z: reader.close() (finally)
  P-->>S: ModParseOutcome
  S->>D: analyzeModDedupe + saveMod（逐包落库不变）
  S-->>U: "N 个模组"
```

导出：

```mermaid
sequenceDiagram
  participant S as useAppState
  participant P as zipService
  participant B as zipBackend
  participant Z as zip.js native
  participant U as downloadBlobFile
  S->>P: packTreeToZip(mods, onProgress)
  P->>P: 计算 totalFiles + 重名 -2 后缀（不变）
  P->>B: writeZip(items, onEntry)
  B->>Z: new ZipWriter(new BlobWriter('application/zip'), {level:6})
  loop 每个文件节点
    P-->>S: onProgress({phase:'packing', message:'正在打包 X'})
    B->>Z: add(path, new BlobReader(blob))  // 无 Uint8Array 拷贝
  end
  B->>Z: writer.close()
  Z-->>B: Blob（Response.blob 流式落盘）
  B-->>P: Blob
  P-->>S: onProgress({phase:'packing', current:100, total:100, message:'正在生成 zip'})
  S->>U: downloadBlobFile(blob, 'Mods.zip')
```

### 5. 待明确事项（架构假设，需拍板）

见文末第 9 节。

## Part B：任务分解

### 6. 依赖包列表

```
dependencies:
  @zip.js/zip.js ~2.25.1   # native 构建；BSD-3；types 走 index.d.ts；lockfile 精确锁 2.25.1
devDependencies:
  jszip ^3.10.1            # 保留但仅测试夹具/产物对照，运行时零引用（打包后不进 bundle）
```

不新增其它依赖；`configure({ maxWorkers: 2 })` 限制 iOS worker 内存，`useCompressionStream` 保持默认（有则用原生、无则用 zlib-js 回退）。

### 7. 任务列表（按依赖顺序）

| ID | 任务 | 改动文件 | 依赖 | 优先级 |
| --- | --- | --- | --- | --- |
| T01 | 项目基础设施：加依赖、预算配置、后端骨架 | `package.json`、`package-lock.json`、`src/config/index.ts`、`src/services/zipBackend.ts`（类型 + native import + configure + 骨架）、`tests/v40-zip-native.test.ts`（骨架） | — | P0 |
| T02 | 原生后端完整实现：读路径（惰性枚举、预算、readBlob、finally close）+ 写路径（BlobWriter/BlobReader） | `src/services/zipBackend.ts`、`tests/v40-zip-native.test.ts`、`tests/fixtures.ts`（夹具 helper） | T01 | P0 |
| T03 | 导入链路接入：`parseModsZip` 改用 `withZipReader`，保留 skeleton 分组 / manifest 预读缓存 / 失败隔离 / 进度口径；补预算错误中文分支 | `src/services/zipService.ts`、`tests/v38-oom.test.ts`（观测点改 adapter spy、源码断言改 zip.js 惯用法）、`tests/v40-zip-native.test.ts` | T01,T02 | P0 |
| T04 | 导出链路接入 + 测试迁移：`packTreeToZip` 改 `writeZip`；`tests/v34-zip.test.ts` 源码断言改写；JSZip 产物对照验证 | `src/services/zipService.ts`、`tests/v34-zip.test.ts`、`tests/v4-extra.test.ts`（仅核对）、`tests/v40-zip-native.test.ts` | T01,T02 | P1 |
| T05 | PWA 与验收：产物核对（无 .wasm / 预缓存含新 chunk）、文案微调、867+ 全量回归与真机清单 | `vite.config.ts`（核对）、`src/hooks/useAppState.tsx`（仅文案）、`tests/v36-deploy.test.ts`、`docs/system_design-v40.md` | T03,T04 | P1 |

依赖图：

```mermaid
graph LR
  T01 --> T02
  T02 --> T03
  T02 --> T04
  T03 --> T05
  T04 --> T05
```

### 8. 共享知识（跨文件约定）

1. **接口冻结**：`zipService.ts` 对外导出名与签名一个不改；`FlatFileItem` / `LocalMod` / `ModParseOutcome` / `SkippedItem` 结构不变。
2. **Blob 引用纪律**：任何位置禁止 `await file.arrayBuffer()` 或 `blobToBytes(node.data)` 处理整包/整文件；只读 `BlobReader`，只写 `BlobWriter`。中间数组用完 `.length = 0`；`manifestCache` 仍以 Blob 身份为 key，manifest 只解压一次（预读 Blob 组装时复用）。
3. **进度口径**：phase 仅 `reading|manifest|unzip|packing|done`；文案逐字保留（`正在读取 zip 文件`/`读取完成`/`正在解析 manifest`/`正在解压`/`解压完成`/`正在打包 X`/`正在生成 zip`/`N 个模组`）。`reading.current` 从 0 到 `file.size` 于元数据枚举完成时置满；`unzip.total` 仍是条目数、每 20 条报一次。
4. **压缩与 worker**：`level: 6` 对齐 JSZip；不显式写目录条目（测试只数文件）；`maxWorkers: 2`；native 构建不得出现 `wasmURI`、`wasm-unsafe-eval`、`eval`。
5. **错误分类**：`ZipBudgetError` → 新中文 reason `压缩包超出限制：条目数或解压后总量过大`；其他解压错误 → 既有 `无法解压：文件可能已加密或损坏`；manifest 错误仍走 `ManifestParseIssueError`；**禁止直出原生 `error.message`**。
6. **测试分工**：JSZip 仅 devDependency 夹具与产物 oracle；测试通过 `vi.mock('../src/services/zipBackend', importOriginal 包裹)` 注入 spy，观测 read 顺序；不再 spy JSZip。
7. **生命周期**：`ZipReader` 句柄仅在 `withZipReader` 回调内有效，回调返回后必须 `close()`；`Entry` 不可跨 close 使用。

### 9. 风险与降级

**(a) JSZip mock 测试策略（明确结论）**：现状不是 `vi.mock('jszip')`，而是 10 个文件真实 import JSZip 造夹具 + 校验打包产物，仅 `v34-zip`/`v38-oom` 有源码文本断言、`v38-oom` 有 `vi.spyOn(JSZip,'loadAsync')`。策略：**不做运行时双引擎降级**（保留 JSZip 运行时回退等于保留 OOM 根因且膨胀 bundle）；JSZip 降为 devDependency 继续造夹具，其余测试零改；只改 2 个文件的断言与 1 处 spy 锚点。**不采用**全量改写 867 个测试。

**(b) iOS 15.4 验证点**：`index-native.js` 子路径解析 + `index.d.ts` 类型通过 `tsc -b`；产物无 `.wasm`/`eval`；zlib-js 回退在无 `CompressionStream` 时生效；`new Response(readable).blob()` 与 `Blob.stream()` 在 15.4 可用（若不可用，`BlobWriter` 回退为 chunks 数组，单条目堆峰值上升——见 (c)）；Zip64 中央目录 >4GB 正确；内联 worker 的 blob URL 未被 CSP 拦截；PWA 预缓存清单含新 chunk。

**(c) 1GB 真机限制**：压缩数据走 Blob 存储，堆峰值≈「中央目录 + 单条目分块 + 当前组 Blob」；**单个解压后 >~300MB 的条目**仍可能因 chunks 回退产生堆峰值，需真机确认；IndexedDB 磁盘配额不足会触发既有 `本地保存失败` toast，不静默丢数据；处理耗时分钟级，必须保持前台（iOS 会冻结后台任务）。兜底顺序：预算拒绝 → 整包失败隔离 → 单模组坏 manifest 进 skipped → IDB 配额失败提示。

**(d) 不支持的压缩方法**：native 回退覆盖 store/deflate；BZIP2/LZMA 等条目仍按整包「无法解压」中文兜底，与旧版失败口径一致。

### 10. 待明确事项（需用户拍板）

1. **预算阈值**：建议 `MAX_ENTRIES=20000`、`MAX_TOTAL_UNCOMPRESSED=8GiB`、`MAX_ENTRY_UNCOMPRESSED=512MiB`。是否接受？过大失去防炸意义，过小误伤大型材质包。
2. **文案**：是否把 `>300MB` 确认框里的「拆成多个较小的压缩包分批导入更稳」改为「保持 App 在前台；导入时间较长」？阈值本身建议不动（100MB 提示 / 300MB 确认）。
3. **版本策略**：是否接受 `~2.25.1` 锁 minor + lockfile 精确锁 2.25.1（避免 native 子路径/回退行为在升级后漂移）。
4. **真机验收样本**：CI 只能做 100MB 合成包；1GB+ 与 Zip64 需用户提供真机样本与设备（iOS 15.4 最低版本机优先）。
