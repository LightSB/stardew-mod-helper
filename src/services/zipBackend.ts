/**
 * v40 · zip.js native 唯一边界。
 *
 * 所有 zip.js API 只允许在本文件出现：上层只看到不透明 entry handle 与 Blob。
 * native 构建使用纯 JS 回退（无 WASM、无 eval），压缩数据留在 Blob 存储中按需读取，
 * 避免把整包读进 JS 堆；中央目录枚举阶段即完成解压炸弹预算校验。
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
  /** 中央目录声明的解压后字节数；用于零解压预算校验。 */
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

/** 逐条目预算校验：条目数、单条目解压体积、全包解压总量。 */
function assertBudget(entry: Entry, count: number, total: number): number {
  if (count > APP_CONFIG.zip.maxEntries) {
    throw new ZipBudgetError();
  }
  const declared = Number(entry.uncompressedSize);
  const size = Number.isFinite(declared) && declared > 0 ? declared : 0;
  if (size > APP_CONFIG.zip.maxEntryUncompressed || total + size > APP_CONFIG.zip.maxTotalUncompressed) {
    throw new ZipBudgetError();
  }
  return size;
}

/**
 * 在回调内打开 zip：先惰性枚举中央目录并完成预算校验，再交出句柄。
 * reader.close() 放在 finally，保证异常路径也不残留资源。
 */
export async function withZipReader<T>(
  file: Blob,
  fn: (handle: ZipHandle) => Promise<T>,
): Promise<T> {
  const reader = new ZipReader(new BlobReader(file));
  const entries: ZipEntryHandle[] = [];
  let count = 0;
  let total = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      count += 1;
      total += assertBudget(entry, count, total);
      entries.push({
        name: entry.filename,
        directory: entry.directory === true,
        uncompressedSize: entry.uncompressedSize,
        raw: entry,
      });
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
