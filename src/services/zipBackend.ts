/**
 * v40 · zip.js native 唯一边界。
 *
 * 所有 zip.js API 只允许在本文件出现：上层只看到不透明 entry handle 与 Blob。
 * native 构建使用纯 JS 回退（无 WASM、无 eval），压缩数据留在 Blob 存储中按需读取；
 * 中央目录只保留条目数极端保护，真正的解压预算在 Blob 落地后按真实字节判定，
 * 避免把不可信的声明值（ZIP64 哨兵 / 流式写入的 0）当成解压炸弹误杀合法包。
 */
import {
  BlobReader,
  BlobWriter,
  ZipReader,
  ZipWriter,
  configure,
  type Entry,
  type FileEntry,
  type WritableWriter,
} from '@zip.js/zip.js/index-native.js';
import { APP_CONFIG } from '../config';

/** zip.js 全局并发上限：iOS 上限制 worker 数量，避免解压时内存与线程同时膨胀。 */
configure({ maxWorkers: APP_CONFIG.zip.maxWorkers });

/** 不透明条目句柄：zipService 只传 token，不触碰 zip.js 内部对象。 */
export interface ZipEntryHandle {
  /** 原始条目名（未归一化）。 */
  readonly name: string;
  /** 中央目录标记的目录项。 */
  readonly directory: boolean;
  /** 归一化后的声明字节数（哨兵/未知记 0，仅供参考，不参与预算判定）。 */
  readonly uncompressedSize: number;
  /** zip.js Entry；仅本文件解引用。 */
  readonly raw: unknown;
}

/** 回调期内有效的 zip 读取句柄。 */
export interface ZipHandle {
  listEntries(): AsyncGenerator<ZipEntryHandle>;
  readBlob(handle: ZipEntryHandle): Promise<Blob>;
}

/** 待写入的一项：路径 + 原始 Blob，不生成整文件 Uint8Array 副本。 */
export interface ZipWriteItem {
  path: string;
  data: Blob;
}

/**
 * 环境能力探测：iOS Safari 15.4 的 Blob.stream() + Response.blob() 为首选流式路径。
 * jsdom 等缺少 Blob.stream() 的环境退回分块数组，避免 Response 把 ReadableStream 字符串化。
 */
const NATIVE_BLOB_STREAM = typeof Blob !== 'undefined' && typeof Blob.prototype.stream === 'function';

/** 仅用于无 Blob.stream() 的兼容环境；生产 iOS 走原生 BlobWriter 流式路径。 */
class ChunkedBlobWriter implements WritableWriter {
  readonly writable: WritableStream<Uint8Array>;
  size = 0;
  private readonly chunks: Uint8Array[] = [];
  private readonly blobPromise: Promise<Blob>;

  constructor(private readonly mimeString?: string) {
    let resolveBlob: (blob: Blob) => void = () => undefined;
    let rejectBlob: (error: unknown) => void = () => undefined;
    this.blobPromise = new Promise<Blob>((resolve, reject) => {
      resolveBlob = resolve;
      rejectBlob = reject;
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.size += chunk.byteLength;
        this.chunks.push(new Uint8Array(chunk));
      },
      close: () => {
        const parts = this.chunks.map((chunk) => chunk as unknown as BlobPart);
        this.chunks.length = 0;
        resolveBlob(new Blob(parts, { type: this.mimeString ?? '' }));
      },
      abort: (reason) => {
        this.chunks.length = 0;
        rejectBlob(reason);
      },
    });
  }

  async init(): Promise<void> {
    // GenericWriter 会调用可选 init；分块 writer 无需预分配。
  }

  getData(): Promise<Blob> {
    return this.blobPromise;
  }
}

/** native 优先；仅能力缺失时走分块兼容路径（不引入 WASM / eval）。 */
function createBlobWriter(mimeString?: string): WritableWriter & { getData(): Promise<Blob> } {
  if (!NATIVE_BLOB_STREAM) {
    return new ChunkedBlobWriter(mimeString);
  }
  return typeof mimeString === 'string' ? new BlobWriter(mimeString) : new BlobWriter();
}

/** 预算超限：message 固定中文，禁止原生错误外泄。 */
export class ZipBudgetError extends Error {
  constructor() {
    super('压缩包超出限制：条目数或解压后总量过大');
    this.name = 'ZipBudgetError';
    Object.setPrototypeOf(this, ZipBudgetError.prototype);
  }
}

/**
 * 声明值可信度归一化：非有限数、≤0、ZIP64 哨兵（0xFFFFFFFF / 0xFFFFFFFFFFFFFFFF）
 * 一律视为「未知」并计 0。某些 zip 写入器（含 macOS / 老工具 / 流式写入）会把中央目录的
 * uncompressedSize 填成哨兵或 0，zip.js native 读出的 Number 会虚高到约 4GiB；
 * 因此声明值只作为参考信息透出，绝不用于预算硬拒绝。
 */
function normalizeDeclaredSize(value: unknown): number {
  const declared = Number(value);
  if (!Number.isFinite(declared) || declared <= 0) {
    return 0;
  }
  // 32 位 ZIP64 哨兵 0xFFFFFFFF；64 位哨兵 0xFFFFFFFFFFFFFFFF 在 Number 下舍入为 2^64。
  if (declared === 0xFFFFFFFF || declared >= 0xFFFFFFFFFFFFFFFE) {
    return 0;
  }
  return declared;
}

/** 条目数极端保护：流式解压下条目数不是内存主因，仅拦截解压炸弹级别的规模。 */
function assertBudget(entry: Entry, count: number): number {
  if (count > APP_CONFIG.zip.maxEntries) {
    throw new ZipBudgetError();
  }
  return normalizeDeclaredSize(entry.uncompressedSize);
}

/** 真实解压字节预算作用域：只随 withZipReader 回调存活，不进入公开接口。 */
interface BudgetScope {
  total: number;
}
const BUDGET_SCOPE: unique symbol = Symbol('zipBudgetScope');
type BudgetedHandle = ZipEntryHandle & { readonly [BUDGET_SCOPE]?: BudgetScope };

/**
 * 真实字节累计：只有 Blob 真正解压出来后才计入预算。
 * 单条超过 512MiB 的合法大贴图/音频仅提示不拒绝（真正硬门槛是全包总量 8GiB）；
 * 总量超限抛固定中文 ZipBudgetError，由 zipService 归入既有中文 reason。
 */
function accountDecompressedBytes(handle: ZipEntryHandle, blob: Blob): void {
  const scope = (handle as BudgetedHandle)[BUDGET_SCOPE];
  if (scope === undefined) {
    return;
  }
  if (blob.size > APP_CONFIG.zip.maxEntryUncompressed) {
    console.warn(
      `[zip] 条目 ${handle.name.slice(0, 120)} 解压后 ${blob.size} 字节，超过建议上限 ` +
        `${APP_CONFIG.zip.maxEntryUncompressed} 字节；已保留该条目。`,
    );
  }
  scope.total += blob.size;
  if (scope.total > APP_CONFIG.zip.maxTotalUncompressed) {
    throw new ZipBudgetError();
  }
}

/**
 * 在回调内打开 zip：只惰性枚举中央目录做条目数保护，再交出句柄。
 * reader.close() 放在 finally，保证异常路径也不残留资源。
 */
export async function withZipReader<T>(
  file: Blob,
  fn: (handle: ZipHandle) => Promise<T>,
): Promise<T> {
  const reader = new ZipReader(new BlobReader(file));
  const entries: ZipEntryHandle[] = [];
  const budget: BudgetScope = { total: 0 };
  let count = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      count += 1;
      const declaredSize = assertBudget(entry, count);
      entries.push({
        name: entry.filename,
        directory: entry.directory === true,
        uncompressedSize: declaredSize,
        raw: entry,
        [BUDGET_SCOPE]: budget,
      } as ZipEntryHandle);
    }

    const handle: ZipHandle = {
      async *listEntries(): AsyncGenerator<ZipEntryHandle> {
        for (const entry of entries) {
          yield entry;
        }
      },
      readBlob: (entry: ZipEntryHandle): Promise<Blob> => readBlob(entry),
    };
    return await fn(handle);
  } finally {
    // 条目句柄只在回调内有效；close 后 zip.js 内部状态不再可用。
    entries.length = 0;
    await reader.close();
  }
}

/** 单条目解压：BlobWriter 经流式 Response.blob() 落原生 Blob，不进 Uint8Array 堆。 */
export async function readBlob(handle: ZipEntryHandle): Promise<Blob> {
  const entry = handle.raw as FileEntry;
  if (handle.directory || typeof entry?.getData !== 'function') {
    throw new Error('无法解压：文件可能已加密或损坏');
  }
  const blob = await entry.getData(createBlobWriter());
  if (!(blob instanceof Blob)) {
    throw new Error('无法解压：文件可能已加密或损坏');
  }
  // 真实字节才是预算依据：声明哨兵不再误杀合法包，逐包落库流程零改动。
  accountDecompressedBytes(handle, blob);
  return blob;
}

/** 流式打包：BlobReader 直接喂给 zip.js，关闭后返回原生 Blob。 */
export async function writeZip(
  items: Iterable<ZipWriteItem>,
  onEntry?: (path: string) => void,
): Promise<Blob> {
  const writer = new ZipWriter(createBlobWriter('application/zip'), { level: 6 });
  for (const item of items) {
    await writer.add(item.path, new BlobReader(item.data));
    onEntry?.(item.path);
  }
  return (await writer.close()) as Blob;
}
