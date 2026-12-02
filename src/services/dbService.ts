/** 【v4 R49/Q1】IndexedDB 薄封装：mods / meta 两个 store，原生 API，零新增依赖。 */
import { APP_CONFIG } from '../config';
import type { LocalMod } from '../types/workspace';
import { normalizeLocalMod } from '../utils/normalizeLocalMod';
import { materializeSourcePath } from '../utils/sourcePathMaterialize';

const STORE_MODS = 'mods';
const STORE_META = 'meta';
/** 【v61/T01】schema 5：新增 sourcePathMaterialized 幂等标记；IDB 物理格式不变，可回退。 */
export const SCHEMA_VERSION = 5;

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

/**
 * 【v59/T04/P0】读取全部本地模组：openCursor 逐条 normalize。
 *
 * 与 getAll() 完全等价：同一只读事务、同一主键升序遍历顺序、同一 normalizeLocalMod 结果；
 * 区别在于每条记录的 normalize 发生在独立 onsuccess tick，长任务被拆散，主线程不再长时间冻结。
 * 仍只返回一次完整数组，由 hydrateLibrary 单次 HYDRATE_LIBRARY dispatch，避免半库可见。
 * 【v61/T01】逐条实体化迁移：单条失败保留原 normalize 结果（不丢数据、不坏 Blob），
 * 不写库、不阻断整库，下次启动自动重试；幂等标记由纯函数保证。
 * 不读 Blob 字节、不改持久化格式。
 *
 * 【v61 紧急修复 / P0 读取链路】
 * - normalizeLocalMod 曾在 onsuccess 回调里裸调用：单条历史脏数据抛错会冒泡出事件回调，
 *   导致整个只读事务 abort → loadAllMods reject → hydrateLibrary 把整库误判成空库。
 *   现在单条 normalize 也有 try/catch 兜底，任何异常都保留一条"最小可用"记录，
 *   绝不让某一条脏数据连累整库、也绝不丢条目（数据零丢失最高优先级）。
 * - 迁移失败保留 normalize 结果，不写库，下次启动自动重试。
 */
function fallbackNormalizedForRead(raw: unknown): LocalMod {
  // 极端脏数据：以完整骨架为底，原样保留身份与 fileTree 引用（Blob 引用不丢），
  // 标记 degraded= true 供上层识别；绝不因一条坏记录丢数据或 abort 事务。
  const fallback = normalizeLocalMod(null);
  if (raw !== null && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (typeof record.id === 'string') {
      fallback.id = record.id;
    }
    if (typeof record.name === 'string') {
      fallback.name = record.name;
    }
    if (Array.isArray(record.fileTree)) {
      fallback.fileTree = record.fileTree as LocalMod['fileTree'];
    }
  }
  fallback.degraded = true;
  return fallback;
}

export function loadAllMods(): Promise<LocalMod[]> {
  return openDB().then(
    (db) => new Promise<LocalMod[]>((resolve, reject) => {
      const mods: LocalMod[] = [];
      let settled = false;
      const finish = (action: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        action();
      };
      try {
        const transaction = db.transaction(STORE_MODS, 'readonly');
        const request = transaction.objectStore(STORE_MODS).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor) {
            // 每次 tick 只归一化一条；cursor.continue() 交给下一个事件循环。
            // 整段处理包在 try/catch 内：任何同步异常都不得冒泡出事件回调而 abort 事务。
            try {
              let normalized: LocalMod;
              try {
                normalized = normalizeLocalMod(cursor.value);
              } catch {
                // 单条脏数据归一化失败：保留最小可用记录，绝不 abort 整库事务。
                normalized = fallbackNormalizedForRead(cursor.value);
              }
              let migrated = normalized;
              try {
                migrated = materializeSourcePath(normalized);
              } catch {
                // 【v61/T01】单条迁移失败：保留原数据，本次不落库，下次启动重试。
                migrated = normalized;
              }
              mods.push(migrated);
            } catch {
              // 兜底中的兜底：即使迁移包装异常也必须保留这条数据，绝不丢条目。
              mods.push(fallbackNormalizedForRead(cursor.value));
            }
            cursor.continue();
            return;
          }
          finish(() => resolve(mods));
        };
        request.onerror = () => {
          finish(() => reject(request.error ?? new Error('本地数据库读取失败')));
        };
        transaction.onerror = () => {
          finish(() => reject(transaction.error ?? new Error('本地数据库读取失败')));
        };
        transaction.onabort = () => {
          finish(() => reject(transaction.error ?? new Error('本地数据库读取失败')));
        };
      } catch (error) {
        finish(() => reject(error));
      }
    }),
  );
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

// 【v58/T01】getAllModKeys / compactMods 随缓存清理功能整体下线；
// SCHEMA_VERSION / openDB / saveMod / saveMods / loadAllMods / deleteMod / clearAll /
// saveMeta / loadMeta 全部保留，IndexedDB 持久化格式零改。

