/** 【v4 R49/Q1】IndexedDB 薄封装：mods / meta 两个 store，原生 API，零新增依赖。 */
import { APP_CONFIG } from '../config';
import type { CompactOutcome } from '../types/cacheCleanup';
import type { LocalMod } from '../types/workspace';
import { normalizeLocalMod } from '../utils/normalizeLocalMod';

const STORE_MODS = 'mods';
const STORE_META = 'meta';
/** 首版 schema 版本；写入 meta。 */
export const SCHEMA_VERSION = 4;

let dbPromise: Promise<IDBDatabase> | null = null;

/** 打开（必要时建库）数据库；stores: mods(keyPath id) / meta(keyPath key)。 */
export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise;
  }
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'));
      return;
    }
    const request = indexedDB.open(APP_CONFIG.db.name, APP_CONFIG.db.version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_MODS)) {
        db.createObjectStore(STORE_MODS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('无法打开本地数据库'));
    request.onblocked = () => reject(new Error('本地数据库被其他页面占用'));
  }).catch((error: unknown) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let request: IDBRequest<T>;
        try {
          const transaction = db.transaction(storeName, mode);
          request = run(transaction.objectStore(storeName));
        } catch (error) {
          reject(error);
          return;
        }
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('本地数据库操作失败'));
      }),
  );
}

/** 保存单个模组（含 fileTree 的 Blob，原生结构化克隆，绝不 JSON.stringify）。 */
export function saveMod(mod: LocalMod): Promise<void> {
  return withStore<IDBValidKey>(STORE_MODS, 'readwrite', (store) => store.put(mod)).then(
    () => undefined,
  );
}

/**
 * 【v45】跨包移动/复制的单事务原子写：一个 readwrite 事务内 put 全部变更模组。
 * 任一 put 失败由 onabort/onerror 统一 reject，调用方据此零 dispatch（UI 保持旧态）。
 * 绝不循环 saveMod（多事务无法回滚）。
 */
export function saveMods(mods: LocalMod[]): Promise<void> {
  const safeMods = Array.isArray(mods) ? mods : [];
  if (safeMods.length === 0) {
    return Promise.resolve();
  }
  return openDB().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        try {
          const transaction = db.transaction(STORE_MODS, 'readwrite');
          const store = transaction.objectStore(STORE_MODS);
          for (const mod of safeMods) {
            store.put(mod);
          }
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error ?? new Error('本地数据库操作失败'));
          transaction.onabort = () => reject(transaction.error ?? new Error('本地数据库操作失败'));
        } catch (error) {
          reject(error);
        }
      }),
  );
}

/** 读取全部本地模组（顺序按 addedAt 由调用方排序）。 */
export async function loadAllMods(): Promise<LocalMod[]> {
  const mods = await withStore<unknown[]>(STORE_MODS, 'readonly', (store) => store.getAll());
  return (Array.isArray(mods) ? mods : []).map(normalizeLocalMod);
}

/** 删除单个模组。 */
export function deleteMod(id: string): Promise<void> {
  return withStore<undefined>(STORE_MODS, 'readwrite', (store) =>
    store.delete(id) as IDBRequest<undefined>,
  ).then(() => undefined);
}

/** 清空本地库：clear(mods)；meta 按参数决定是否清。 */
export async function clearAll(includeMeta = false): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    try {
      const names = includeMeta ? [STORE_MODS, STORE_META] : [STORE_MODS];
      const transaction = db.transaction(names, 'readwrite');
      for (const name of names) {
        transaction.objectStore(name).clear();
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('清空本地库失败'));
      transaction.onabort = () => reject(transaction.error ?? new Error('清空本地库失败'));
    } catch (error) {
      reject(error);
    }
  });
}

/** 保存 meta：selectedPackIds / schemaVersion。 */
export function saveMeta(key: string, value: unknown): Promise<void> {
  return withStore<IDBValidKey>(STORE_META, 'readwrite', (store) => store.put({ key, value })).then(
    () => undefined,
  );
}

/** 读取 meta；不存在返回 undefined。 */
export async function loadMeta<T>(key: string): Promise<T | undefined> {
  const record = await withStore<{ key: string; value: T } | undefined>(STORE_META, 'readonly', (store) =>
    store.get(key),
  );
  return record?.value;
}

/**
 * 【v53/T01】只取 mods 的全部主键，不读 Blob，不经过 normalizeLocalMod。
 * 扫描阶段用极低开销判断孤儿 / 缺记录。
 */
export async function getAllModKeys(): Promise<string[]> {
  const keys = await withStore<IDBValidKey[]>(STORE_MODS, 'readonly', (store) => store.getAllKeys());
  return keys.filter((key): key is string => typeof key === 'string');
}

/**
 * 【v53/T01】原子重建式压缩：读出全部原始记录 → 同一 readwrite 事务内 clear → 原样写回白名单。
 *
 * 最高纪律（docs/system_design-v53.md §1.2 / §8-2）：
 *  - `getAll()` 的 onsuccess 中 clear() 与全部 put() **同步连续入队**，中间绝不 await / then / 微任务；
 *    IDB 事务在回调返回且无挂起请求时会自动提交，一旦插入 await 就会出现「清空了但没写回」。
 *  - 记录绝不经过 normalizeLocalMod，结构化克隆原样写回，Blob 字节与持久化格式零改。
 *  - 只开 mods 一个 store，meta 根本不打开；SCHEMA_VERSION 保持 4。
 *  - keepIds 含 DB 中不存在的 id → mismatch，零写请求，返回 ok:false。
 *  - 任一 request 失败 / 同步抛错 → onabort / abort() → IDB 全事务回滚，调用方零 dispatch。
 */
export function compactMods(keepIds: string[]): Promise<CompactOutcome> {
  const safeKeepIds: string[] = Array.isArray(keepIds)
    ? keepIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  const keepSet = new Set<string>(safeKeepIds);

  return openDB().then(
    (db) =>
      new Promise<CompactOutcome>((resolve, reject) => {
        let settled = false;
        let kept = 0;
        let dropped = 0;
        try {
          const transaction = db.transaction(STORE_MODS, 'readwrite');
          const store = transaction.objectStore(STORE_MODS);
          const request = store.getAll();

          request.onsuccess = () => {
            try {
              const records: LocalMod[] = Array.isArray(request.result)
                ? (request.result as LocalMod[])
                : [];
              // 原样记录：只按 id 过滤，绝不 normalize / 改写 / 深拷贝字段。
              const retained = records.filter((mod) => mod !== null && mod !== undefined && keepSet.has(mod.id));
              if (retained.length !== safeKeepIds.length) {
                // 白名单与 DB 不一致：不发任何写请求，事务自然提交（零写）。
                settled = true;
                resolve({ ok: false, kept: 0, dropped: 0 });
                return;
              }
              kept = retained.length;
              dropped = records.length - kept;
              // ===== 同步连续写：以下 3 行之间禁止任何 await / Promise.then / 微任务 =====
              store.clear();
              for (const mod of retained) {
                store.put(mod);
              }
              // ===== 同步写结束 =====
            } catch (error) {
              // 同步抛错（如注入的 put 失败）：显式 abort 保证 clear 也一并回滚。
              settled = true;
              try {
                transaction.abort();
              } catch {
                // 事务可能已由 IDB 自行 abort；重复 abort 可忽略。
              }
              reject(error instanceof Error ? error : new Error('重建本地模组库失败'));
            }
          };

          request.onerror = () => {
            settled = true;
            reject(request.error ?? new Error('读取本地模组库失败'));
          };
          transaction.oncomplete = () => {
            if (!settled) {
              settled = true;
              resolve({ ok: true, kept, dropped });
            }
          };
          transaction.onerror = () => {
            settled = true;
            reject(transaction.error ?? new Error('重建本地模组库失败'));
          };
          transaction.onabort = () => {
            settled = true;
            reject(transaction.error ?? new Error('重建本地模组库已回滚'));
          };
        } catch (error) {
          settled = true;
          reject(error instanceof Error ? error : new Error('打开本地模组库事务失败'));
        }
      }),
  );
}

