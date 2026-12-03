/** 【v4 R49 / v62根治】IndexedDB 薄封装：mods / meta 两个 store，原生 API，零新增依赖。 */
import { APP_CONFIG, FS_ROOT_ID } from '../config';
import type {
  LibraryHealthReport,
  LocalMod,
  TreeConvergenceMeta,
  TreeConvergenceSnapshot,
  UnifiedTreeHealMeta,
  UnifiedTreeMeta,
} from '../types/workspace';
import { normalizeLocalMod } from '../utils/normalizeLocalMod';
import { convergeSourcePath } from '../utils/sourcePathMaterialize';
import {
  runUnifiedTreeMigration,
  runUnifiedTreeRollback,
  type MigrationDb,
} from '../utils/unifiedTreeMigration';
import {
  inspectLibraryFromDb,
  rollbackUnifiedTreeHeal as rollbackHealCore,
  runUnifiedTreeSelfHeal,
  type SelfHealDb,
} from '../utils/unifiedTreeSelfHeal';

const STORE_MODS = 'mods';
const STORE_META = 'meta';
/** 【v62根治/T01】schema6 收敛的专用版本，固定 6；schema7 之后不再重跑/覆盖其快照。 */
export const SCHEMA_VERSION = APP_CONFIG.db.convergenceSchemaVersion;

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
 * 【v64/T03】单事务原子删：同一事务内删除多个模组；用于删除子树时级联删索引记录。
 */
export function deleteMods(ids: string[]): Promise<void> {
  const safeIds = Array.isArray(ids)
    ? Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)))
    : [];
  if (safeIds.length === 0) {
    return Promise.resolve();
  }
  return openDB().then(
    (db) => new Promise<void>((resolve, reject) => {
      try {
        const transaction = db.transaction(STORE_MODS, 'readwrite');
        const store = transaction.objectStore(STORE_MODS);
        for (const id of safeIds) {
          store.delete(id);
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
 * 【v64/T03】单事务「写变更 + 删索引」：树写入与级联索引删除必须同生共死。
 */
export function saveModsAndDelete(mods: LocalMod[], ids: string[]): Promise<void> {
  const safeMods = Array.isArray(mods) ? mods : [];
  const safeIds = Array.isArray(ids)
    ? Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)))
    : [];
  if (safeMods.length === 0 && safeIds.length === 0) {
    return Promise.resolve();
  }
  return openDB().then(
    (db) => new Promise<void>((resolve, reject) => {
      try {
        const transaction = db.transaction(STORE_MODS, 'readwrite');
        const store = transaction.objectStore(STORE_MODS);
        for (const mod of safeMods) {
          store.put(mod);
        }
        for (const id of safeIds) {
          store.delete(id);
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

/** 读取全部原始记录（不经 normalize / 不收敛）；仅迁移内部使用，结构化克隆保留 Blob。 */
export function rawGetAllMods(): Promise<LocalMod[]> {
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
 * 【v64/T03】统一树迁移的 DB 端口：全部是 dbService 已有的原生能力，Blob 结构化克隆不 JSON 化。
 */
function migrationDb(): MigrationDb {
  return {
    rawGetAllMods,
    readMeta: <T>(key: string) => loadMeta<T>(key),
    writeMeta: (key: string, value: unknown) => saveMeta(key, value),
    writeMods: (mods: LocalMod[]) => saveMods(mods),
    deleteMods: (ids: string[]) => deleteMods(ids),
  };
}

/** 【v67/T01】自愈端口：与迁移端口同源的原生能力，Blob 结构化克隆不 JSON 化。 */
function selfHealDb(): SelfHealDb {
  return {
    rawGetAllMods,
    readMeta: <T>(key: string) => loadMeta<T>(key),
    writeMeta: (key: string, value: unknown) => saveMeta(key, value),
    writeMods: (mods: LocalMod[]) => saveMods(mods),
  };
}

/**
 * 【v67/T03】从 DB 现读唯一 FsRoot（不经 state、不经 normalize），
 * 供导入合并使用，消除 state 未水合时用固定 id 覆写老 FsRoot 的风险。
 */
export async function getFsRootMod(): Promise<LocalMod | null> {
  const mods = await rawGetAllMods();
  return mods.find(
    (mod) => mod && (mod.role === 'fs-root' || mod.id === FS_ROOT_ID),
  ) ?? null;
}

/** 【v67/T01】独立读取自愈 meta（坏态横幅/回退可用性判定用）。 */
export function loadUnifiedTreeHealMeta(): Promise<UnifiedTreeHealMeta | undefined> {
  return loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
}

/**
 * 【v67/T02】启动健康守卫：必须先于 ensureUnifiedTree()。
 * 健康库只读诊断、零写入，仍走原 done 早退；仅 needsHeal 命中时突破幂等执行自愈。
 */
export async function ensureUnifiedTreeHealth(): Promise<LibraryHealthReport | null> {
  const db = selfHealDb();
  const report = await inspectLibraryFromDb(db);
  if (!report.needsHeal) {
    return report;
  }
  await runUnifiedTreeSelfHeal(db, report);
  return inspectLibraryFromDb(db);
}

/** 【v67/T02】独立回退：只 put healSnapshot 中的 id，清 heal meta，原 done 标记不动。 */
export function rollbackUnifiedTreeHeal(): Promise<number> {
  return rollbackHealCore(selfHealDb());
}

/** 【v64/T03】schema7 一次性统一树迁移入口；幂等、写前快照、失败保留、可回退。 */
export function ensureUnifiedTree(): Promise<UnifiedTreeMeta | null> {
  return runUnifiedTreeMigration(migrationDb());
}

/**
 * 【v64/T03】回退：从快照原样 put 回快照中的 id，不 clear、不删快照外数据。
 * includeConvergence=true 时按需继续回退 schema6（先 schema7 后 schema6）。
 */
export async function rollbackUnifiedTree(includeConvergence = false): Promise<number> {
  const restored = await runUnifiedTreeRollback(migrationDb());
  if (includeConvergence) {
    await rollbackTreeConvergence();
  }
  return restored;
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
export function loadAllMods(options: { unified?: boolean } = {}): Promise<LocalMod[]> {
  return ensureTreeConvergence()
    .catch(() => null)
    // 【v64/T03】应用启动水合显式请求统一树；裸 dbService 读取保持原契约（旧数据/测试零迁移）。
    // 【v67/T02】健康守卫先于迁移幂等：空壳 FsRoot + 空树索引的库在此被自愈，
    // 健康库只做只读诊断、零写入，随后仍走 ensureUnifiedTree 的 done 早退。
    .then(() => (options.unified === true ? ensureUnifiedTreeHealth() : null))
    .catch(() => null)
    .then(() => (options.unified === true ? ensureUnifiedTree() : null))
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
