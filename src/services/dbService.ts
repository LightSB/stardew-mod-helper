/** 【v4 R49 / v62根治】IndexedDB 薄封装：mods / meta 两个 store，原生 API，零新增依赖。 */
import { APP_CONFIG } from '../config';
import type {
  LocalMod,
  TreeConvergenceMeta,
  TreeConvergenceSnapshot,
} from '../types/workspace';
import { normalizeLocalMod } from '../utils/normalizeLocalMod';
import { convergeSourcePath } from '../utils/sourcePathMaterialize';

const STORE_MODS = 'mods';
const STORE_META = 'meta';
/** 【v62根治/T01】逻辑 schema 6：读取期零迁移 + 一次性收敛（写前快照、可回退）。唯一来源在 config。 */
export const SCHEMA_VERSION = APP_CONFIG.db.schemaVersion;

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

/** 极端脏数据：以完整骨架为底，原样保留身份与 fileTree 引用（Blob 引用不丢），标记 degraded。 */
function fallbackNormalizedForRead(raw: unknown): LocalMod {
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

/** 读取全部原始记录（不经 normalize / 不收敛）；仅收敛迁移内部使用，结构化克隆保留 Blob。 */
function rawGetAllMods(): Promise<LocalMod[]> {
  return withStore<LocalMod[]>(STORE_MODS, 'readonly', (store) => store.getAll());
}

/**
 * 【v62根治/T01】一次性收敛迁移入口。
 *
 * 顺序（数据安全不可调换）：
 * 1) 读 meta 状态；schemaVersion === 当前值且 status==='done' → 直接跳过（幂等）。
 * 2) 读全部原始记录（未 normalize / 未收敛）。
 * 3) **先把原始记录整体写入 meta 快照**（结构化克隆，Blob 不 JSON 化）；写快照失败即中止，零写入。
 * 4) 逐条 normalize → convergeSourcePath；单条失败保留原记录（不写回、不丢条目、可重试）。
 * 5) 只把「结构真正发生变化」的记录单事务 put 回 mods；未变/失败记录绝不 overwrite。
 * 6) 最后写 meta 状态（含 failedIds）；status='failed' 时下次启动仅重试、不覆盖成功结果。
 *
 * 全程不 clear / 不 delete；回滚用 rollbackTreeConvergence() 从快照原样 put 回。
 */
export async function ensureTreeConvergence(): Promise<TreeConvergenceMeta | null> {
  const startedAt = new Date().toISOString();
  const existing = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
  if (existing?.status === 'done' && existing.schemaVersion === SCHEMA_VERSION) {
    return existing;
  }

  const raws = await rawGetAllMods();
  // 写前快照：任何后续写库动作之前完成；失败直接抛出，调用方吞掉并照常读原始库。
  // 已存在同 schema 快照时**绝不覆盖**：写库中途失败后重试，仍以最初快照为唯一回退依据。
  const priorSnapshot = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
  if (!priorSnapshot || priorSnapshot.schemaVersion !== SCHEMA_VERSION || !Array.isArray(priorSnapshot.mods)) {
    const snapshot: TreeConvergenceSnapshot = {
      takenAt: startedAt,
      schemaVersion: SCHEMA_VERSION,
      mods: raws,
    };
    await saveMeta(APP_CONFIG.db.convergenceSnapshotMetaKey, snapshot);
  }

  const changed: LocalMod[] = [];
  const failedIds: string[] = [];
  let converged = 0;
  for (const raw of raws) {
    let normalized: LocalMod;
    try {
      normalized = normalizeLocalMod(raw);
    } catch {
      normalized = fallbackNormalizedForRead(raw);
    }
    let result: LocalMod;
    try {
      result = convergeSourcePath(normalized);
    } catch {
      // 单条失败：保留原记录，绝不写回、绝不丢条目，下次启动重试。
      failedIds.push(normalized.id);
      continue;
    }
    if (result.fileTree !== normalized.fileTree) {
      changed.push(result);
      converged += 1;
    }
  }

  // 只写结构真正变化的记录；未变与失败记录保持磁盘原样。
  await saveMods(changed);

  const meta: TreeConvergenceMeta = {
    schemaVersion: SCHEMA_VERSION,
    status: failedIds.length > 0 ? 'failed' : 'done',
    startedAt,
    finishedAt: new Date().toISOString(),
    scanned: raws.length,
    converged,
    failed: failedIds.length,
    failedIds,
  };
  await saveMeta(APP_CONFIG.db.convergenceMetaKey, meta);
  return meta;
}

/**
 * 【v62根治/T01】回退：把写前快照中的原始记录原样 put 回 mods，并移除收敛状态标记。
 * 只覆盖快照中出现的 id，不 clear、不删除快照之外的任何用户数据。
 */
export async function rollbackTreeConvergence(): Promise<number> {
  const snapshot = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
  if (!snapshot || !Array.isArray(snapshot.mods)) {
    return 0;
  }
  await saveMods(snapshot.mods);
  await saveMeta(APP_CONFIG.db.convergenceMetaKey, null);
  return snapshot.mods.length;
}

/**
 * 【v59/T04 / v62根治】读取全部本地模组：openCursor 逐条 normalize。
 *
 * 与 getAll() 完全等价：同一只读事务、同一主键升序遍历顺序、同一 normalizeLocalMod 结果；
 * 区别在于每条记录的 normalize 发生在独立 onsuccess tick，长任务被拆散，主线程不再长时间冻结。
 * 仍只返回一次完整数组，由 hydrateLibrary 单次 HYDRATE_LIBRARY dispatch，避免半库可见。
 *
 * 【v62根治 · 读取期零迁移】本函数不再调用任何 materialize / wrap：
 * - 启动时先经 ensureTreeConvergence() 做一次性收敛（幂等、写前快照、失败保留原记录）；
 * - 收敛失败（meta/快照/事务异常）只吞掉异常照常读原始库，绝不把失败误呈现成空库；
 * - 每条 normalize 仍有 try/catch 兜底，任何单条脏数据都不 abort 整库事务。
 */
export function loadAllMods(): Promise<LocalMod[]> {
  return ensureTreeConvergence()
    .catch(() => null)
    .then(() => openDB())
    .then(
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
              try {
                let normalized: LocalMod;
                try {
                  normalized = normalizeLocalMod(cursor.value);
                } catch {
                  normalized = fallbackNormalizedForRead(cursor.value);
                }
                mods.push(normalized);
              } catch {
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
      transaction.onerror = () => reject(new Error('清空本地库失败'));
      transaction.onabort = () => reject(new Error('清空本地库失败'));
    } catch (error) {
      reject(error);
    }
  });
}

/** 保存 meta：selectedPackIds / schemaVersion / convergence 状态与快照。 */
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
