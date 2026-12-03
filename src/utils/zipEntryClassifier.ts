/**
 * 【v44】孤儿条目归集 / 散文件聚合 / 双预算闸门 / 重复分类的纯逻辑层。
 *
 * 只消费 zipService 提供的不透明 entry handle 与 Blob，不触碰 zip.js API；
 * 所有内存峰值约束（禁止整包 arrayBuffer / Blob 常驻）由调用方与 zipBackend 共同保证。
 */
import { ZipBudgetError, type ZipEntryHandle } from '../services/zipBackend';
import type { FlatFileItem, LocalMod, ModSource } from '../types/workspace';
import { buildTreeFromPaths, computeStats, guessMime, makeNodeId } from './fsTree';

// 重复分类实现在 modDedupe（复用其 key / 版本比较的唯一来源）；此处保留设计文档约定的出口。
export { classifyDedupe, modLogPath } from './modDedupe';

/** 散文件虚拟文件夹固定根路径。 */
export const ROOT_FOLDER_KEY = '__root__/';

/** 孤儿二级预算：2GiB / 5 万条 / 单文件 200MB。 */
export const ORPHAN_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const ORPHAN_MAX_ENTRIES = 50000;
export const ORPHAN_MAX_SINGLE_FILE = 200 * 1024 * 1024;

/** 总账与 v41 / zipBackend 保持一致：8GiB / 20 万条。 */
export const TOTAL_MAX_BYTES = 8 * 1024 * 1024 * 1024;
export const TOTAL_MAX_ENTRIES = 200000;

/** 预算超限固定中文原因（与既有 ZipBudgetError 文案逐字一致）。 */
export const BUDGET_SKIP_REASON = '压缩包超出限制：条目数或解压后总量过大';
/** 单文件闸门固定中文原因。 */
export const ENTRY_SKIP_REASON = '条目超过 200MB，已跳过';

/**
 * 【v44】双预算账本：总账 8GiB / 20 万条，孤儿二级上限 2GiB / 5 万条。
 * 采用「先判定再入账」的原子语义：任一级超限即整条不放行，调用方负责记日志并释放 Blob。
 */
export class ZipEntryBudget {
  totalBytes = 0;
  totalEntries = 0;
  orphanBytes = 0;
  orphanEntries = 0;

  canConsume(bytes: number, isOrphan: boolean, entries = 1): boolean {
    const size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    const count = Number.isFinite(entries) && entries > 0 ? Math.floor(entries) : 0;
    if (this.totalBytes + size > TOTAL_MAX_BYTES) {
      return false;
    }
    if (this.totalEntries + count > TOTAL_MAX_ENTRIES) {
      return false;
    }
    if (!isOrphan) {
      return true;
    }
    if (this.orphanBytes + size > ORPHAN_MAX_BYTES) {
      return false;
    }
    if (this.orphanEntries + count > ORPHAN_MAX_ENTRIES) {
      return false;
    }
    return true;
  }

  consume(bytes: number, isOrphan: boolean, entries = 1): boolean {
    if (!this.canConsume(bytes, isOrphan, entries)) {
      return false;
    }
    const size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    const count = Number.isFinite(entries) && entries > 0 ? Math.floor(entries) : 0;
    this.totalBytes += size;
    this.totalEntries += count;
    if (isOrphan) {
      this.orphanBytes += size;
      this.orphanEntries += count;
    }
    return true;
  }
}

/** 归一化 zip 条目路径：去 './' 与前导 '/'（与 zipService.normalizeEntryName 同口径）。 */
function normalizeEntryPath(name: string): string {
  return typeof name === 'string' ? name.replace(/^\.\//, '').replace(/^\/+/, '') : '';
}

/** 取路径末级文件夹名；根键返回空串。 */
function folderLeaf(folderPath: string): string {
  if (folderPath === ROOT_FOLDER_KEY) {
    return '';
  }
  return folderPath.split('/').filter((segment) => segment.length > 0).pop() ?? '';
}

/** 取父文件夹路径；'Mods/Foo' → 'Mods'；'Foo' → ''；根键 → ''。 */
function parentPath(folderPath: string): string {
  if (folderPath === ROOT_FOLDER_KEY) {
    return '';
  }
  const parts = folderPath.split('/').filter((segment) => segment.length > 0);
  return parts.slice(0, -1).join('/');
}

/**
 * 阶段二入口：把未被 manifest 组认领的条目按「所在文件夹」归桶；
 * 根层散文件统一归入 `__root__/` 桶，稍后聚合为以 zip 文件名命名的虚拟文件夹。
 * 系统项（调用方已过滤）与已认领路径一律不进桶。
 */
export function collectOrphanEntries(
  entryByName: Map<string, ZipEntryHandle>,
  claimed: ReadonlySet<string>,
): Map<string, ZipEntryHandle[]> {
  // 每个孤儿文件沿父目录上溯到「最外层非 claimed 目录」作为桶根：
  // 这样 'Pack/Plain/readme.txt' 与 'Pack/Plain/data/x.json' 归同一个 'Pack' 桶，
  // 桶内仍保留完整相对层级，才符合「像文件管理器一样显示」。
  const candidates: Array<{ entry: ZipEntryHandle; dirs: string[] }> = [];
  const dirSet = new Set<string>();
  for (const [path, entry] of entryByName) {
    if (claimed.has(path)) {
      continue;
    }
    const segments = path.split('/').filter((segment) => segment.length > 0);
    const dirs: string[] = [];
    for (let index = 1; index < segments.length; index += 1) {
      const dir = segments.slice(0, index).join('/');
      dirs.push(dir);
      dirSet.add(dir);
    }
    candidates.push({ entry, dirs });
  }

  const rootOf = (dir: string): string => {
    let current = dir;
    for (;;) {
      const parts = current.split('/');
      const parent = parts.slice(0, -1).join('/');
      if (parent.length === 0 || !dirSet.has(parent)) {
        return current;
      }
      current = parent;
    }
  };

  const buckets = new Map<string, ZipEntryHandle[]>();
  for (const candidate of candidates) {
    const deepest = candidate.dirs[candidate.dirs.length - 1] ?? '';
    const folderPath = deepest.length === 0 ? ROOT_FOLDER_KEY : rootOf(deepest);
    const bucket = buckets.get(folderPath) ?? [];
    bucket.push(candidate.entry);
    buckets.set(folderPath, bucket);
  }
  return buckets;
}

/** 单文件闸门：声明值可信时用声明值拦截；哨兵归零时读后按真实 blob.size 再判一次。 */
export function shouldSkipOrphanEntry(entry: ZipEntryHandle, blobSize = 0): boolean {
  const declared = Number(entry?.uncompressedSize);
  if (Number.isFinite(declared) && declared > ORPHAN_MAX_SINGLE_FILE) {
    return true;
  }
  return Number.isFinite(blobSize) && blobSize > ORPHAN_MAX_SINGLE_FILE;
}

/** 条目读取失败固定中文原因（坏条目隔离，不整包失败）。 */
export const CORRUPT_SKIP_REASON = '无法解压：文件可能已加密或损坏';

export interface BuildPlainFolderOptions {
  /** 单文件 / 预算超限回调；由调用方写入 outcome.skipped。 */
  onSkip?: (entry: ZipEntryHandle, reason: string) => void;
  /** 来源，默认 folder-zip，与 parseModsZip 的 mode 保持一致。 */
  source?: ModSource;
  /** 逐条惰性读取；不提供时按空 Blob 处理（纯函数测试用）。 */
  read?: (entry: ZipEntryHandle) => Promise<Blob>;
  /**
   * 【P1】真实字节预算耗尽（read 抛 ZipBudgetError）时触发：调用方据此停掉后续桶的无效解压。
   * 仅预算类异常触发；坏条目异常仍按 CORRUPT_SKIP_REASON 逐条隔离并 continue。
   */
  onBudgetExhausted?: () => void;
}

/**
 * 由同桶孤儿条目构建普通文件夹 LocalMod（无 manifest、无 uniqueId）。
 *
 * 返回 null 表示该桶在预算 / 单文件闸门下没有任何可保留条目；
 * 预算判定先于 Blob 持有：超限条目立即释放引用，绝不进入 fileTree。
 */
export async function buildPlainFolderMod(
  folderPath: string,
  entries: ZipEntryHandle[],
  budget: ZipEntryBudget,
  zipName: string,
  options: BuildPlainFolderOptions = {},
): Promise<LocalMod | null> {
  const leaf = folderLeaf(folderPath);
  const displayName = folderPath === ROOT_FOLDER_KEY ? zipName : (leaf || zipName);
  const items: FlatFileItem[] = [];

  for (const entry of Array.isArray(entries) ? entries : []) {
    if (shouldSkipOrphanEntry(entry)) {
      options.onSkip?.(entry, ENTRY_SKIP_REASON);
      continue;
    }
    // 【v62根治/T03】与 manifest 模组同口径：保留 zip 完整相对路径建树，不再 strip 桶前缀。
    // __root__/ 桶本身没有父链，条目路径即原始相对路径，天然不包父链。
    const relative = normalizeEntryPath(entry?.name);

    let blob: Blob;
    try {
      // 惰性逐条解压：同一时刻只持有一条孤儿 Blob，解压后即交给 fileTree。
      blob = options.read ? await options.read(entry) : new Blob([]);
    } catch (error) {
      // 【P1】zip.readBlob 的真实字节预算超限抛 ZipBudgetError，必须与坏条目区分：
      // 旧实现无差别吞成「加密或损坏」，且 continue 让后续每个孤儿条目重复
      // 「完整解压→抛错→记日志」，产生 N 条误导日志与无谓开销。
      // 预算类异常单独归类，终止本桶并通知调用方停掉后续桶。
      if (error instanceof ZipBudgetError) {
        options.onSkip?.(entry, BUDGET_SKIP_REASON);
        options.onBudgetExhausted?.();
        return null;
      }
      options.onSkip?.(entry, CORRUPT_SKIP_REASON);
      continue;
    }
    if (shouldSkipOrphanEntry(entry, blob.size)) {
      options.onSkip?.(entry, ENTRY_SKIP_REASON);
      continue;
    }
    if (!budget.consume(blob.size, true, 1)) {
      options.onSkip?.(entry, BUDGET_SKIP_REASON);
      continue;
    }
    items.push({ path: relative, blob, mime: guessMime(relative) });
  }

  if (items.length === 0) {
    return null;
  }

  const fileTree = buildTreeFromPaths(items);
  const stats = computeStats(fileTree);
  return {
    id: makeNodeId(),
    name: displayName,
    author: '',
    version: '',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree,
    fileCount: stats.fileCount,
    totalSize: stats.totalSize,
    rootFolder: displayName,
    source: options.source ?? 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    note: '',
    degraded: false,
    lastCheckedAt: null,
    addedAt: new Date().toISOString(),
    manifestFoundPath: '',
    manifestDepth: -1,
    groupPath: parentPath(folderPath),
    isPlainFolder: true,
    displayName,
    sourcePath: folderPath === ROOT_FOLDER_KEY ? ROOT_FOLDER_KEY : `${folderPath}/`,
    // 【v62根治/T03】fileTree 已按 zip 完整相对路径建树，读取/收敛期零迁移。
    sourcePathMaterialized: true,
  };
}

// 重复分类实现见 modDedupe.ts（本文件顶部再导出），避免两个 utils 形成循环依赖。
