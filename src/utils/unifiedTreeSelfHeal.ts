/**
 * 【v67 / T01+T02】空库悖论根治：健康契约 + 自愈重建 + 独立回退。
 *
 * 坏库形态：1 个 fileTree=[] 的 FsRoot + N 条 fileTree=[] 的索引记录，
 * 且 unifiedTree meta 已 done(schema7)。原迁移首行早退 + 空树索引 continue +
 * 空⊆空守恒通过，形成自我确认闭环。本模块不修改 done 语义，而是：
 * 1) inspectLibrary() 纯函数给出唯一健康判定；
 * 2) 命中 needsHeal 时突破 done 幂等，按 P1/P2/P3/P4 取种子重建；
 * 3) 写前独立安全快照 → 归并 → Blob 守恒 → 单事务 put → 最后写独立 heal meta；
 * 4) 全程零 clear / 零 delete / 零用户字段改写，可从快照原样回退。
 *
 * 纪律：本模块不直接依赖 dbService；DB 能力通过 SelfHealDb 端口注入，
 * 因此可在无 IndexedDB 的 node 环境完整测试。
 */
import { APP_CONFIG, FS_ROOT_ID } from '../config';
import type {
  FSTreeNode,
  LibraryHealthReport,
  LocalMod,
  TreeSourceKind,
  UnifiedTreeHealMeta,
  UnifiedTreeHealSnapshot,
  UnifiedTreeMeta,
  UnifiedTreeSnapshot,
} from '../types/workspace';
import { computeStats, findNode, makeNodeId } from './fsTree';
import { deriveMaterializePath, splitSourceSegments } from './sourcePathMaterialize';
import {
  buildFsRoot,
  buildIndexRecord,
  collectBlobRefs,
  mergeByPath,
  normalizeLegacyTree,
} from './unifiedTreeMigration';

/** DB 端口：dbService 提供原生结构化克隆实现；测试可用内存实现注入。 */
export interface SelfHealDb {
  rawGetAllMods(): Promise<LocalMod[]>;
  readMeta<T>(key: string): Promise<T | undefined>;
  writeMeta(key: string, value: unknown): Promise<void>;
  writeMods(mods: LocalMod[]): Promise<void>;
}

/** inspectLibrary 可选的 meta 输入（只读，不触碰 DB）。 */
export interface LibraryHealthMetaInput {
  unifiedTreeSnapshot?: unknown;
  treeConvergenceSnapshot?: unknown;
  healMeta?: unknown;
  healSnapshot?: unknown;
}

/** P4 骨架的持久化标记；文案与 UI 横幅共用，禁止静默声称「恢复成功」。 */
export const NEEDS_REIMPORT_NOTE = '文件内容需重新上传原 zip（索引元数据与目录层级已保留）';

const HEAL_SCHEMA_VERSION = APP_CONFIG.db.schemaVersion;
const HEAL_META_KEY = APP_CONFIG.db.unifiedTreeHealMetaKey;
const HEAL_SNAPSHOT_KEY = APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey;

function isDataRecord(mod: LocalMod | null | undefined): boolean {
  return !!mod && typeof mod === 'object' && mod.role !== 'fs-root' && mod.id !== FS_ROOT_ID;
}

/** 真实数据判定：展示兜底与自愈判定的唯一口径。 */
export function hasRealLibraryData(mods: LocalMod[]): boolean {
  const list = Array.isArray(mods) ? mods : [];
  return list.some((mod) => {
    if (!isDataRecord(mod)) {
      return false;
    }
    const record = mod as LocalMod;
    return (
      (Array.isArray(record.fileTree) && record.fileTree.length > 0)
      || (typeof record.fileCount === 'number' && record.fileCount > 0)
      || (typeof record.totalSize === 'number' && record.totalSize > 0)
      || !!record.manifest
      || (typeof record.sourcePath === 'string' && record.sourcePath.length > 0)
    );
  });
}

/** 快照可用性：schema 严格匹配、mods 为数组、且至少一棵树非空。 */
function usableSnapshot(value: unknown, schemaVersion: number): LocalMod[] | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const snapshot = value as { schemaVersion?: unknown; mods?: unknown };
  if (snapshot.schemaVersion !== schemaVersion || !Array.isArray(snapshot.mods)) {
    return null;
  }
  const mods = snapshot.mods.filter(
    (mod): mod is LocalMod => !!mod && typeof mod === 'object' && typeof mod.id === 'string',
  );
  return mods.some((mod) => Array.isArray(mod.fileTree) && mod.fileTree.length > 0) ? mods : null;
}

function asHealMeta(value: unknown): UnifiedTreeHealMeta | null {
  return value && typeof value === 'object' ? (value as UnifiedTreeHealMeta) : null;
}

/**
 * 【v67/T01】健康判定纯函数：零 IO、零写入、可无 IDB 测试。
 *
 * needsHeal = hasRealData && !treeOk && legacyTrees.length === 0
 * 健康库（treeOk=true，含 done 迁移后的正常库）恒为 false，绝不误伤、绝不写入。
 */
export function inspectLibrary(db: SelfHealDb): Promise<LibraryHealthReport>;
export function inspectLibrary(
  mods: LocalMod[],
  meta?: LibraryHealthMetaInput,
): LibraryHealthReport;
export function inspectLibrary(
  input: LocalMod[] | SelfHealDb,
  meta: LibraryHealthMetaInput = {},
): LibraryHealthReport | Promise<LibraryHealthReport> {
  // 设计文档也允许传 DB 端口：此时等价于 inspectLibraryFromDb（异步只读诊断）。
  if (!Array.isArray(input) && !!input && typeof (input as SelfHealDb).rawGetAllMods === 'function') {
    return inspectLibraryFromDb(input as SelfHealDb);
  }
  const mods = Array.isArray(input) ? input : [];
  const list = mods;
  const dataRecords = list.filter((mod) => isDataRecord(mod)) as LocalMod[];
  const fsRoot = list.find(
    (mod) => !!mod && (mod.role === 'fs-root' || mod.id === FS_ROOT_ID),
  ) ?? null;
  const hasRealData = hasRealLibraryData(list);
  const treeOk = !!fsRoot && Array.isArray(fsRoot.fileTree) && fsRoot.fileTree.length > 0;
  const legacyTrees = dataRecords.filter(
    (mod) => Array.isArray(mod.fileTree) && mod.fileTree.length > 0,
  );
  const needsHeal = hasRealData && !treeOk && legacyTrees.length === 0;
  const needsRelink = hasRealData
    && treeOk
    && !!fsRoot
    && dataRecords.some((mod) => (
      typeof mod.treeRootId === 'string'
      && mod.treeRootId.length > 0
      && !findNode(fsRoot.fileTree, mod.treeRootId)
    ));

  const availableSources: TreeSourceKind[] = [];
  if (usableSnapshot(meta.unifiedTreeSnapshot, HEAL_SCHEMA_VERSION)) {
    availableSources.push('UNIFIED_SNAPSHOT');
  }
  if (usableSnapshot(meta.treeConvergenceSnapshot, APP_CONFIG.db.convergenceSchemaVersion)) {
    availableSources.push('CONVERGENCE_SNAPSHOT');
  }
  if (legacyTrees.length > 0) {
    availableSources.push('CURRENT_RECORDS');
  }
  if (availableSources.length === 0) {
    availableSources.push('METADATA_ONLY');
  }

  const healMeta = asHealMeta(meta.healMeta);
  const healSnapshot = meta.healSnapshot;
  const marker = typeof fsRoot?.note === 'string' && fsRoot.note.startsWith(NEEDS_REIMPORT_NOTE);
  return {
    hasRealData,
    treeOk,
    legacyTrees,
    needsHeal,
    needsRelink,
    availableSources,
    dataRecordCount: dataRecords.length,
    fsRootExists: !!fsRoot,
    fsRootTreeSize: fsRoot && Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree.length : 0,
    needsReimport: healMeta?.needsReimport === true || marker,
    canRollback: !!healSnapshot
      && typeof healSnapshot === 'object'
      && Array.isArray((healSnapshot as UnifiedTreeHealSnapshot).mods),
  };
}

/** 从 DB 读取四类 meta 后调用 inspectLibrary；预读 mods 可复用，避免重复扫库。 */
export async function inspectLibraryFromDb(
  db: SelfHealDb,
  preloadedMods?: LocalMod[],
): Promise<LibraryHealthReport> {
  const mods = preloadedMods ?? await db.rawGetAllMods();
  const [unifiedTreeSnapshot, treeConvergenceSnapshot, healMeta, healSnapshot] = await Promise.all([
    db.readMeta<UnifiedTreeSnapshot>(APP_CONFIG.db.unifiedTreeSnapshotMetaKey),
    db.readMeta<UnifiedTreeSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey),
    db.readMeta<UnifiedTreeHealMeta>(HEAL_META_KEY),
    db.readMeta<UnifiedTreeHealSnapshot>(HEAL_SNAPSHOT_KEY),
  ]);
  return inspectLibrary(mods, {
    unifiedTreeSnapshot,
    treeConvergenceSnapshot,
    healMeta,
    healSnapshot,
  });
}

/**
 * 写前安全快照：结构化克隆原样保存当前 mods；同键已存在绝不覆盖。
 * 这是回退的唯一依据，任何自愈写入之前必须先完成。
 */
async function takeSafetySnapshot(db: SelfHealDb, mods: LocalMod[]): Promise<void> {
  const existing = await db.readMeta<UnifiedTreeHealSnapshot>(HEAL_SNAPSHOT_KEY);
  if (existing && Array.isArray(existing.mods)) {
    return;
  }
  const snapshot: UnifiedTreeHealSnapshot = {
    takenAt: new Date().toISOString(),
    schemaVersion: HEAL_SCHEMA_VERSION,
    mods,
  };
  await db.writeMeta(HEAL_SNAPSHOT_KEY, snapshot);
}

/** 快照记录 → 可归并树；fs-root 的树已是权威形态按引用直用，其余走 legacy 归一化。 */
function snapshotTrees(mods: LocalMod[]): FSTreeNode[][] {
  const trees: FSTreeNode[][] = [];
  for (const mod of mods) {
    if (!Array.isArray(mod.fileTree) || mod.fileTree.length === 0) {
      continue;
    }
    if (mod.role === 'fs-root' || mod.id === FS_ROOT_ID) {
      trees.push(mod.fileTree);
    } else {
      trees.push(normalizeLegacyTree(mod));
    }
  }
  return trees;
}

interface SeedCollection {
  trees: FSTreeNode[][];
  source: TreeSourceKind;
}

/**
 * 快照优先级：P1 schema7 → P2 schema6 → P3 当前残留 → P4 无种子。
 * 无论选中哪一级，都会再并入当前 FsRoot / 当前残留非空树（merge 而非 replace），
 * 保证快照之后的新导入不会被丢弃。
 */
async function collectSeeds(db: SelfHealDb, raws: LocalMod[]): Promise<SeedCollection> {
  const p1 = usableSnapshot(
    await db.readMeta<UnifiedTreeSnapshot>(APP_CONFIG.db.unifiedTreeSnapshotMetaKey),
    HEAL_SCHEMA_VERSION,
  );
  if (p1) {
    return { trees: snapshotTrees(p1), source: 'UNIFIED_SNAPSHOT' };
  }
  const p2 = usableSnapshot(
    await db.readMeta<UnifiedTreeSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey),
    APP_CONFIG.db.convergenceSchemaVersion,
  );
  if (p2) {
    return { trees: snapshotTrees(p2), source: 'CONVERGENCE_SNAPSHOT' };
  }
  const currentTrees: FSTreeNode[][] = [];
  for (const mod of raws) {
    if (isDataRecord(mod) && Array.isArray(mod.fileTree) && mod.fileTree.length > 0) {
      currentTrees.push(normalizeLegacyTree(mod));
    }
  }
  if (currentTrees.length > 0) {
    return { trees: currentTrees, source: 'CURRENT_RECORDS' };
  }
  return { trees: [], source: 'METADATA_ONLY' };
}

/** 当前库里仍非空的树（含空壳 FsRoot 之外的残留），用于与快照归并。 */
function currentNonEmptyTrees(raws: LocalMod[]): FSTreeNode[][] {
  const trees: FSTreeNode[][] = [];
  for (const mod of Array.isArray(raws) ? raws : []) {
    if (!mod || !Array.isArray(mod.fileTree) || mod.fileTree.length === 0) {
      continue;
    }
    trees.push(
      mod.role === 'fs-root' || mod.id === FS_ROOT_ID ? mod.fileTree : normalizeLegacyTree(mod),
    );
  }
  return trees;
}

/**
 * 按 nodeId 去重：同一节点在多份快照中重复出现时只保留第一份。
 * 目录节点保留原名以维持 mergeByPath 的路径归并；重复文件不重复添加，避免 -2 伪重复。
 */
function dedupeSeedsByIdentity(trees: FSTreeNode[][]): FSTreeNode[][] {
  const seen = new Set<string>();
  const clean = (nodes: FSTreeNode[]): FSTreeNode[] => {
    const out: FSTreeNode[] = [];
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node !== 'object' || typeof node.name !== 'string') {
        continue;
      }
      const id = typeof node.nodeId === 'string' ? node.nodeId : '';
      if (node.kind === 'file') {
        if (id.length > 0 && seen.has(id)) {
          continue;
        }
        if (id.length > 0) {
          seen.add(id);
        }
        out.push(node);
        continue;
      }
      const children = clean(Array.isArray(node.children) ? node.children : []);
      // 同 nodeId 的目录可能携带「快照之后新增」的子节点：子文件已按 nodeId 去重，
      // 这里必须保留全部子节点让 mergeByPath 按路径合并，绝不丢新增内容。
      if (id.length > 0) {
        seen.add(id);
      }
      out.push({ ...node, children });
    }
    return out;
  };
  return trees.map((tree) => clean(tree));
}

/** Blob 守恒：输入侧每个 Blob 引用必须原样出现在输出树；任一丢失整批不写。 */
function assertConservation(inputs: FSTreeNode[][], output: FSTreeNode[]): void {
  const inputBlobs = collectBlobRefs(inputs);
  const outputBlobs = collectBlobRefs([output]);
  const lost = Array.from(inputBlobs).some((blob) => !outputBlobs.has(blob));
  if (lost) {
    throw new Error('自愈守恒校验失败：Blob 引用丢失，整批未写入');
  }
}

function countFiles(tree: FSTreeNode[]): number {
  return computeStats(tree).fileCount;
}

/**
 * P4 诚实兜底：用索引元数据构造「目录层级可见、文件为空」的骨架树。
 * 占位文件没有 data、size=0，并在 FsRoot.note 明确标注需重传，绝不静默声称恢复成功。
 */
function buildMetadataSkeleton(raws: LocalMod[]): FSTreeNode[] {
  const root: FSTreeNode[] = [];
  for (const mod of raws) {
    if (!isDataRecord(mod)) {
      continue;
    }
    const segments = splitSourceSegments(deriveMaterializePath(mod));
    let level = root;
    for (const segment of segments) {
      let dir = level.find((node) => node.kind === 'dir' && node.name === segment);
      if (!dir) {
        dir = { nodeId: makeNodeId(), name: segment, kind: 'dir', children: [], size: 0 };
        level.push(dir);
      }
      level = dir.children;
    }
    const leafName = segments[segments.length - 1] || mod.name || mod.id;
    level.push({
      nodeId: makeNodeId(),
      name: `${leafName}（需重新上传原 zip）`,
      kind: 'file',
      children: [],
      size: 0,
    });
  }
  if (root.length === 0) {
    root.push({
      nodeId: makeNodeId(),
      name: '本地模组（需重新上传原 zip）',
      kind: 'dir',
      children: [],
      size: 0,
    });
  }
  return root;
}

interface RelinkResult {
  records: LocalMod[];
  relinked: number;
  unresolvedIds: string[];
}

/**
 * 索引重链：treeRootId 仍有效则原样保留；否则按 sourcePath/groupPath/rootFolder
 * 在真实树中重新定位。除 treeRootId/manifestNodeId/importKey/sourcePathMaterialized
 * 与（有真实字节时的）fileCount/totalSize 外，manifest、note、检测状态、勾选 id、
 * originalName 等用户字段一律 spread 原样透传。
 */
function relinkIndexes(
  tree: FSTreeNode[],
  raws: LocalMod[],
  importKey: string,
  needsReimport: boolean,
): RelinkResult {
  const records: LocalMod[] = [];
  const unresolvedIds: string[] = [];
  let relinked = 0;
  for (const mod of Array.isArray(raws) ? raws : []) {
    if (!isDataRecord(mod)) {
      continue;
    }
    const record = mod as LocalMod;
    const existingRoot = typeof record.treeRootId === 'string' && record.treeRootId.length > 0
      ? findNode(tree, record.treeRootId)
      : null;
    if (existingRoot) {
      if (needsReimport) {
        records.push(record);
      } else {
        const stats = computeStats([existingRoot]);
        records.push({ ...record, fileCount: stats.fileCount, totalSize: stats.totalSize });
      }
      continue;
    }
    const rebuilt = buildIndexRecord(record, tree, importKey);
    if (rebuilt && typeof rebuilt.treeRootId === 'string' && rebuilt.treeRootId.length > 0) {
      records.push(rebuilt);
      relinked += 1;
    } else {
      // 定位不到：保留原记录，不删、不造树。
      records.push(record);
      unresolvedIds.push(record.id);
    }
  }
  return { records, relinked, unresolvedIds };
}

function failedMeta(reason: string, source: TreeSourceKind | null): UnifiedTreeHealMeta {
  return {
    schemaVersion: HEAL_SCHEMA_VERSION,
    status: 'failed',
    source,
    mergedFiles: 0,
    relinked: 0,
    unresolvedIds: [],
    finishedAt: new Date().toISOString(),
    reason,
  };
}

/**
 * 【v67/T02】自愈执行体。
 * 顺序不可换：只读预检 → 安全快照 → 取种子归并 → Blob 守恒 → buildFsRoot →
 * 重链索引 → 单事务 put → 最后写独立 heal meta → 写后复检。
 */
export async function runUnifiedTreeSelfHeal(
  db: SelfHealDb,
  report?: LibraryHealthReport,
): Promise<UnifiedTreeHealMeta> {
  const existingMeta = await db.readMeta<UnifiedTreeHealMeta>(HEAL_META_KEY);
  const raws = await db.rawGetAllMods();
  const currentReport = report ?? await inspectLibraryFromDb(db, raws);

  // 幂等：健康库（含正常 done 库）零写入；重复调用不重建、不换 nodeId。
  if (!currentReport.needsHeal) {
    if (existingMeta) {
      return existingMeta;
    }
    return {
      schemaVersion: HEAL_SCHEMA_VERSION,
      status: 'done',
      source: 'CURRENT_RECORDS',
      mergedFiles: 0,
      relinked: 0,
      unresolvedIds: [],
      finishedAt: new Date().toISOString(),
    };
  }

  try {
    await takeSafetySnapshot(db, raws);
  } catch {
    const meta = failedMeta('安全快照写入失败，用户记录未改动', null);
    await db.writeMeta(HEAL_META_KEY, meta).catch(() => undefined);
    return meta;
  }

  let source: TreeSourceKind = 'METADATA_ONLY';
  try {
    const seeds = await collectSeeds(db, raws);
    source = seeds.source;
    const allSeeds = [...seeds.trees, ...currentNonEmptyTrees(raws)];
    const needsReimport = source === 'METADATA_ONLY';

    let tree: FSTreeNode[];
    if (needsReimport) {
      tree = buildMetadataSkeleton(raws);
    } else {
      const deduped = dedupeSeedsByIdentity(allSeeds);
      tree = mergeByPath([], deduped).tree;
      if (tree.length === 0) {
        throw new Error('快照中无可恢复的目录层级');
      }
      // 守恒对「全部输入源」校验（而非去重后）：即使两份快照同 nodeId 却指向不同 Blob，
      // 也判为潜在丢失并整批不写，绝不赌内容一致。
      assertConservation(allSeeds, tree);
    }

    const existingRoot = raws.find(
      (mod) => !!mod && (mod.role === 'fs-root' || mod.id === FS_ROOT_ID),
    ) ?? null;
    const importKey = existingRoot?.importKey || makeNodeId();
    const fsRoot = buildFsRoot(tree, importKey, existingRoot);
    if (needsReimport) {
      fsRoot.note = NEEDS_REIMPORT_NOTE;
      fsRoot.degraded = true;
    }
    const { records, relinked, unresolvedIds } = relinkIndexes(
      fsRoot.fileTree,
      raws,
      importKey,
      needsReimport,
    );

    // 单事务：只 put FsRoot 与重链后的索引；零 delete / 零 clear。
    await db.writeMods([fsRoot, ...records]);

    const meta: UnifiedTreeHealMeta = {
      schemaVersion: HEAL_SCHEMA_VERSION,
      status: 'done',
      source,
      mergedFiles: needsReimport ? 0 : countFiles(fsRoot.fileTree),
      relinked,
      unresolvedIds,
      finishedAt: new Date().toISOString(),
      ...(needsReimport ? { needsReimport: true, reason: NEEDS_REIMPORT_NOTE } : {}),
    };
    await db.writeMeta(HEAL_META_KEY, meta);

    // 写后复检：仍坏则标记 failed 供 UI 展示，原记录已经全部保留。
    const after = await db.rawGetAllMods();
    if (inspectLibrary(after).needsHeal) {
      const failed: UnifiedTreeHealMeta = {
        ...meta,
        status: 'failed',
        reason: '写后复检仍未通过，请重新上传原 zip 或从安全快照回退',
      };
      await db.writeMeta(HEAL_META_KEY, failed);
      return failed;
    }
    return meta;
  } catch (error) {
    const reason = error instanceof Error ? error.message : '自愈过程异常';
    const meta = failedMeta(reason, source);
    await db.writeMeta(HEAL_META_KEY, meta).catch(() => undefined);
    return meta;
  }
}

/**
 * 【v67/T02】独立回退：只把安全快照中的 id 原样 put 回，清 heal meta；
 * 保留原 unifiedTree / 两套迁移快照与快照本身，可重复回退、零 delete。
 */
export async function rollbackUnifiedTreeHeal(db: SelfHealDb): Promise<number> {
  const snapshot = await db.readMeta<UnifiedTreeHealSnapshot>(HEAL_SNAPSHOT_KEY);
  if (!snapshot || !Array.isArray(snapshot.mods)) {
    await db.writeMeta(HEAL_META_KEY, null);
    return 0;
  }
  await db.writeMods(snapshot.mods);
  await db.writeMeta(HEAL_META_KEY, null);
  return snapshot.mods.length;
}

/** 供 UI/迁移做导入落库不变量检查：indexMods 非空 ⇒ FsRoot 存在且树非空。 */
export function isImportPersistable(
  fsRoot: LocalMod | null | undefined,
  indexMods: LocalMod[] | undefined,
): boolean {
  const indexCount = Array.isArray(indexMods) ? indexMods.length : 0;
  if (indexCount === 0) {
    return true;
  }
  return !!fsRoot
    && (fsRoot.role === 'fs-root' || fsRoot.id === FS_ROOT_ID)
    && Array.isArray(fsRoot.fileTree)
    && fsRoot.fileTree.length > 0;
}

/** 仅类型再导出，便于调用方从单一入口取契约。 */
export type {
  LibraryHealthReport,
  TreeSourceKind,
  UnifiedTreeHealMeta,
  UnifiedTreeHealSnapshot,
} from '../types/workspace';

/** 保持与迁移 meta 类型的显式引用，便于后续审计（无运行时副作用）。 */
export type HealMigrationMetaRef = UnifiedTreeMeta;
