/**
 * 【v64 / T01+T03】单一真实树（FsRoot）+ 逐模组索引的纯逻辑层与迁移编排端口。
 *
 * 设计来源：docs/system_design.md §3–§5。
 * 纪律：
 * 1) 本模块**不直接依赖 dbService**——DB 能力通过 MigrationDb 端口注入，避免循环依赖，
 *    也让归并/守恒/回退可在无 IndexedDB 环境下纯函数测试；
 * 2) 归并只按路径，不识别同包：nodeId 与 Blob 一律按引用保留，绝不读取字节；
 * 3) 同路径文件冲突走 uniqueName(-2/-3)，绝不静默覆盖；
 * 4) 任何守恒校验失败都抛错，由编排层保持失败记录原样、整批不写、下次重试。
 */
import { APP_CONFIG, FS_ROOT_ID } from '../config';
import type {
  FSTreeNode,
  LocalMod,
  UnifiedTreeMeta,
  UnifiedTreeSnapshot,
} from '../types/workspace';
import { computeStats, findNode, makeNodeId, uniqueName } from './fsTree';
import { normalizeLocalMod } from './normalizeLocalMod';
import {
  convergeSourcePath,
  deriveMaterializePath,
  hasRedundantMatChain,
  splitSourceSegments,
} from './sourcePathMaterialize';

/** DB 端口：由 dbService 提供具体实现，本模块只依赖这四个能力。 */
export interface MigrationDb {
  rawGetAllMods(): Promise<LocalMod[]>;
  readMeta<T>(key: string): Promise<T | undefined>;
  writeMeta(key: string, value: unknown): Promise<void>;
  writeMods(mods: LocalMod[]): Promise<void>;
  deleteMods(ids: string[]): Promise<void>;
}

export interface MergeReport {
  addedDirs: number;
  addedFiles: number;
  mergedDirs: number;
  renamedFiles: Array<{ from: string; to: string; nodeId: string }>;
}

/** 生成一次导入/迁移的批次键。 */
export function makeImportKey(): string {
  return makeNodeId();
}

/** 唯一真实树实体骨架；已有 FsRoot 可经 base 透传用户字段（addedAt 等）。 */
export function buildFsRoot(
  fileTree: FSTreeNode[] = [],
  importKey = '',
  base: LocalMod | null = null,
): LocalMod {
  const stats = computeStats(fileTree);
  const now = new Date().toISOString();
  return {
    id: FS_ROOT_ID,
    role: 'fs-root',
    name: '全部文件',
    author: '',
    version: '',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree,
    fileCount: stats.fileCount,
    totalSize: stats.totalSize,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    note: '',
    degraded: false,
    lastCheckedAt: null,
    addedAt: base?.addedAt ?? now,
    manifestFoundPath: '',
    manifestDepth: -1,
    isPlainFolder: false,
    displayName: '全部文件',
    sourcePathMaterialized: true,
    importKey: importKey || base?.importKey || makeImportKey(),
    ...(base?.originalName !== undefined ? { originalName: base.originalName } : {}),
  };
}

/**
 * 按路径归并：目录按名字合并（保留先到者的 nodeId），同路径文件 uniqueName 加 -2/-3。
 * nodeId 与 data Blob 按引用原样保留；返回新树与报告，绝不修改入参节点对象。
 */
export function mergeByPath(
  root: FSTreeNode[],
  trees: FSTreeNode[][],
): { tree: FSTreeNode[]; report: MergeReport } {
  const report: MergeReport = { addedDirs: 0, addedFiles: 0, mergedDirs: 0, renamedFiles: [] };

  const mergeLevel = (target: FSTreeNode[], incoming: FSTreeNode[]): FSTreeNode[] => {
    const next: FSTreeNode[] = Array.isArray(target) ? [...target] : [];
    const index = new Map<string, number>();
    for (let indexAt = 0; indexAt < next.length; indexAt += 1) {
      const node = next[indexAt];
      if (node && typeof node.name === 'string') {
        index.set(node.name, indexAt);
      }
    }
    for (const node of Array.isArray(incoming) ? incoming : []) {
      if (!node || typeof node !== 'object' || typeof node.name !== 'string') {
        continue;
      }
      const at = index.get(node.name);
      const existing = at === undefined ? undefined : next[at];
      if (node.kind === 'dir' && existing && existing.kind === 'dir') {
        const children = mergeLevel(Array.isArray(existing.children) ? existing.children : [], node.children);
        next[at!] = { ...existing, children };
        report.mergedDirs += 1;
        continue;
      }
      // 目录/文件同名或文件/文件同名：一律不覆盖，改名后并列。
      const finalName = uniqueName(next, node.name);
      const added: FSTreeNode = finalName === node.name ? node : { ...node, name: finalName };
      if (finalName !== node.name && node.kind === 'file') {
        report.renamedFiles.push({ from: node.name, to: finalName, nodeId: node.nodeId });
      }
      if (node.kind === 'dir') {
        report.addedDirs += 1;
      } else {
        report.addedFiles += 1;
      }
      index.set(finalName, next.length);
      next.push(added);
    }
    return next;
  };

  let tree: FSTreeNode[] = Array.isArray(root) ? [...root] : [];
  for (const incoming of Array.isArray(trees) ? trees : []) {
    tree = mergeLevel(tree, Array.isArray(incoming) ? incoming : []);
  }
  return { tree, report };
}

/** 顶层目录链是否自带完整 sourcePath 前缀（v63 完整路径树的签名）。 */
export function hasFullPathPrefix(mod: LocalMod, tree: FSTreeNode[] = mod?.fileTree ?? []): boolean {
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  if (segments.length === 0) {
    return false;
  }
  let level = Array.isArray(tree) ? tree : [];
  for (const segment of segments) {
    if (level.length !== 1 || level[0]?.kind !== 'dir' || level[0].name !== segment) {
      return false;
    }
    level = Array.isArray(level[0].children) ? level[0].children : [];
  }
  return true;
}

/**
 * v60 strip 树补回 sourcePath 前缀：只新建目录层，原树（nodeId + Blob 引用）按引用挂回。
 * 已是完整路径树时原样返回，重复运行零副作用。
 */
export function restorePrefixForStripped(mod: LocalMod, tree: FSTreeNode[] = mod?.fileTree ?? []): FSTreeNode[] {
  if (hasFullPathPrefix(mod, tree)) {
    return tree;
  }
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  let children = Array.isArray(tree) ? tree : [];
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    children = [{
      nodeId: makeNodeId(),
      name: segments[index],
      kind: 'dir',
      children,
      size: 0,
    }];
  }
  return children;
}

/** 按名称逐段定位真实节点；任一层缺失/非目录即返回 null。 */
export function locateBySegments(tree: FSTreeNode[], segments: string[]): FSTreeNode | null {
  let level = Array.isArray(tree) ? tree : [];
  let found: FSTreeNode | null = null;
  for (const segment of Array.isArray(segments) ? segments : []) {
    const node = level.find((item) => item && item.name === segment && item.kind === 'dir');
    if (!node) {
      return null;
    }
    found = node;
    level = Array.isArray(node.children) ? node.children : [];
  }
  return found;
}

/** 子树内按 basename 找 manifest.json（BFS 根优先、最浅优先；大小写不敏感）。 */
export function findManifestNode(subtree: FSTreeNode[]): FSTreeNode | null {
  let level = Array.isArray(subtree) ? [...subtree] : [];
  while (level.length > 0) {
    const manifest = level.find(
      (node) => node && node.kind === 'file' && /^manifest\.json$/i.test(node.name),
    );
    if (manifest) {
      return manifest;
    }
    const next: FSTreeNode[] = [];
    for (const node of level) {
      if (node.kind === 'dir' && Array.isArray(node.children)) {
        next.push(...node.children);
      }
    }
    level = next;
  }
  return null;
}

/** 收集全部 Blob 引用（按对象身份去重，不读字节）；WeakSet 防环。 */
export function collectBlobRefs(trees: FSTreeNode[][]): Set<object> {
  const blobs = new Set<object>();
  const visited = new WeakSet<object>();
  const stack: FSTreeNode[] = [];
  for (const tree of Array.isArray(trees) ? trees : []) {
    if (Array.isArray(tree)) {
      stack.push(...tree);
    }
  }
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || visited.has(node)) {
      continue;
    }
    visited.add(node);
    if (node.data !== undefined && node.data !== null && typeof node.data === 'object') {
      blobs.add(node.data as object);
    }
    if (node.kind === 'dir' && Array.isArray(node.children)) {
      stack.push(...node.children);
    }
  }
  return blobs;
}

/** 是否全部命中：input 的每个 Blob 引用都原样出现在 output。 */
export function blobsPreserved(input: Set<object>, output: Set<object>): boolean {
  return Array.from(input).every((blob) => output.has(blob));
}

/**
 * 由 FsRoot 树重算受影响索引记录的 fileCount/totalSize；与树写入同事务调用。
 * 只返回统计发生变化的记录，其他字段（含用户数据）原样沿用。
 */
export function syncIndexStats(
  fsRoot: LocalMod,
  mods: LocalMod[],
): LocalMod[] {
  const rootTree = Array.isArray(fsRoot?.fileTree) ? fsRoot.fileTree : [];
  const changed: LocalMod[] = [];
  for (const mod of Array.isArray(mods) ? mods : []) {
    if (!mod || mod.role === 'fs-root' || mod.id === FS_ROOT_ID) {
      continue;
    }
    const treeRootId = typeof mod.treeRootId === 'string' ? mod.treeRootId : '';
    if (treeRootId.length === 0) {
      continue;
    }
    const subtree = findNode(rootTree, treeRootId);
    if (!subtree) {
      continue;
    }
    const stats = computeStats([subtree]);
    if (stats.fileCount !== mod.fileCount || stats.totalSize !== mod.totalSize) {
      changed.push({ ...mod, ...stats });
    }
  }
  return changed;
}

/** 老记录 → 索引记录；定位不到模组根时返回 null（由调用方记 failed 并保留原记录）。 */
export function buildIndexRecord(
  raw: LocalMod,
  fsTree: FSTreeNode[],
  importKey: string,
): LocalMod | null {
  const segments = splitSourceSegments(deriveMaterializePath(raw));
  const rootNode = segments.length > 0 ? locateBySegments(fsTree, segments) : null;
  if (segments.length > 0 && !rootNode) {
    return null;
  }
  const manifestNode = rootNode ? findManifestNode([rootNode]) : null;
  return {
    ...raw,
    role: 'mod',
    fileTree: [],
    treeRootId: rootNode?.nodeId ?? null,
    manifestNodeId: manifestNode?.nodeId ?? null,
    importKey,
    sourcePathMaterialized: true,
  };
}

/** 单条老记录 → 带完整相对路径的树（v63 直用 / v61 先收敛 / v60 补前缀）。 */
export function normalizeLegacyTree(raw: LocalMod): FSTreeNode[] {
  let normalized: LocalMod;
  try {
    normalized = normalizeLocalMod(raw);
  } catch {
    normalized = raw;
  }
  if (hasRedundantMatChain(normalized)) {
    try {
      normalized = convergeSourcePath(normalized);
    } catch {
      // 收敛失败保留原树，后续 hasFullPathPrefix / restorePrefixForStripped 仍可安全归并。
    }
  }
  return restorePrefixForStripped(normalized);
}

/**
 * 【v64/T03】一次性统一树迁移。
 * 顺序不可换：meta 幂等 → 快照 → 逐条归并 → 全局 Blob 守恒 → 单事务写 → 最后写 meta。
 * 任一单条失败只记 failedId、原记录保持磁盘原样；守恒失败整批不写。
 */
export async function runUnifiedTreeMigration(db: MigrationDb): Promise<UnifiedTreeMeta | null> {
  const schemaVersion = APP_CONFIG.db.schemaVersion;
  const startedAt = new Date().toISOString();
  const existing = await db.readMeta<UnifiedTreeMeta>(APP_CONFIG.db.unifiedTreeMetaKey);
  if (existing?.status === 'done' && existing.schemaVersion === schemaVersion) {
    return existing;
  }

  const raws = await db.rawGetAllMods();
  // 空库：零写入、不造空 FsRoot、不写快照/状态；下次启动仍可重新判定。
  if (raws.length === 0) {
    return {
      schemaVersion,
      status: 'done',
      startedAt,
      finishedAt: startedAt,
      scanned: 0,
      merged: 0,
      failed: 0,
      failedIds: [],
    };
  }
  const priorSnapshot = await db.readMeta<UnifiedTreeSnapshot>(APP_CONFIG.db.unifiedTreeSnapshotMetaKey);
  if (!priorSnapshot || priorSnapshot.schemaVersion !== schemaVersion || !Array.isArray(priorSnapshot.mods)) {
    await db.writeMeta(APP_CONFIG.db.unifiedTreeSnapshotMetaKey, {
      takenAt: startedAt,
      schemaVersion,
      mods: raws,
    } satisfies UnifiedTreeSnapshot);
  }

  const importKey = existing?.importKey ?? makeImportKey();
  const existingRoot = raws.find(
    (mod) => mod && (mod.role === 'fs-root' || mod.id === FS_ROOT_ID),
  ) ?? null;
  let tree: FSTreeNode[] = existingRoot
    ? [...(Array.isArray(existingRoot.fileTree) ? existingRoot.fileTree : [])]
    : [];

  const retryIds = new Set<string>(existing?.status === 'failed' ? existing.failedIds : []);
  const failedIds = new Set<string>(retryIds);
  const successful: LocalMod[] = [];
  let scanned = 0;
  let merged = 0;

  for (const raw of Array.isArray(raws) ? raws : []) {
    if (!raw || typeof raw.id !== 'string' || raw.id.length === 0) {
      continue;
    }
    if (raw.id === FS_ROOT_ID || raw.role === 'fs-root') {
      continue;
    }
    scanned += 1;
    // 已是索引记录（上次部分成功后落库）：跳过，不重复归并；失败重试时只处理 failedIds。
    if (raw.role === 'mod' && Array.isArray(raw.fileTree) && raw.fileTree.length === 0) {
      failedIds.delete(raw.id);
      continue;
    }
    if (retryIds.size > 0 && !retryIds.has(raw.id)) {
      continue;
    }
    try {
      const sourceTree = normalizeLegacyTree(raw);
      const beforeBlobs = collectBlobRefs([sourceTree]);
      const result = mergeByPath(tree, [sourceTree]);
      if (!blobsPreserved(beforeBlobs, collectBlobRefs([result.tree]))) {
        throw new Error('归并后 Blob 引用丢失');
      }
      tree = result.tree;
      const index = buildIndexRecord(raw, tree, importKey);
      if (!index) {
        throw new Error('无法定位模组根目录');
      }
      successful.push(index);
      failedIds.delete(raw.id);
      merged += 1;
    } catch {
      failedIds.add(raw.id);
    }
  }

  // 全局守恒：输入所有 Blob 引用必须在归并树中原样出现；任一不符整批不写。
  const inputBlobs = collectBlobRefs(raws.map((mod) => (Array.isArray(mod?.fileTree) ? mod.fileTree : [])));
  const outputBlobs = collectBlobRefs([tree]);
  if (!blobsPreserved(inputBlobs, outputBlobs)) {
    const meta: UnifiedTreeMeta = {
      schemaVersion,
      status: 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      scanned,
      merged: 0,
      failed: scanned,
      failedIds: raws
        .filter((mod) => mod && mod.id !== FS_ROOT_ID && mod.role !== 'fs-root')
        .map((mod) => mod.id),
      importKey,
    };
    await db.writeMeta(APP_CONFIG.db.unifiedTreeMetaKey, meta);
    return meta;
  }

  // 【v67/T02】终态断言（源头根治）：有真实数据却将要产出空树时，绝不写空 FsRoot，
  // 也绝不写 done —— 否则会再次制造「空壳 + 索引 + done」的永久卡死状态。
  const dataRecords = raws.filter(
    (mod) => mod && mod.id !== FS_ROOT_ID && mod.role !== 'fs-root',
  );
  const hasRealData = dataRecords.some((mod) => (
    (Array.isArray(mod.fileTree) && mod.fileTree.length > 0)
    || (typeof mod.fileCount === 'number' && mod.fileCount > 0)
    || (typeof mod.totalSize === 'number' && mod.totalSize > 0)
    || !!mod.manifest
    || (typeof mod.sourcePath === 'string' && mod.sourcePath.length > 0)
  ));
  if (hasRealData && tree.length === 0) {
    const meta: UnifiedTreeMeta = {
      schemaVersion,
      status: 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      scanned,
      merged: 0,
      failed: dataRecords.length,
      failedIds: dataRecords.map((mod) => mod.id),
      importKey,
      reason: 'EMPTY_TREE_WITH_DATA',
    };
    await db.writeMeta(APP_CONFIG.db.unifiedTreeMetaKey, meta);
    return meta;
  }

  const fsRoot = buildFsRoot(tree, importKey, existingRoot);
  const finalMeta: UnifiedTreeMeta = {
    schemaVersion,
    status: failedIds.size > 0 ? 'failed' : 'done',
    startedAt,
    finishedAt: new Date().toISOString(),
    scanned,
    merged,
    failed: failedIds.size,
    failedIds: Array.from(failedIds),
    importKey,
  };

  // 单事务：FsRoot + 成功索引；失败记录保持磁盘原样，零 overwrite / 零 delete。
  await db.writeMods([fsRoot, ...successful]);
  await db.writeMeta(APP_CONFIG.db.unifiedTreeMetaKey, finalMeta);
  return finalMeta;
}

/**
 * 从写前快照原样 put 回：只覆盖快照中出现的 id，不 clear、不删除快照外数据。
 * 快照本身保留，便于重复回退；状态标记清除后下次启动重新迁移。
 */
export async function runUnifiedTreeRollback(db: MigrationDb): Promise<number> {
  const snapshot = await db.readMeta<UnifiedTreeSnapshot>(APP_CONFIG.db.unifiedTreeSnapshotMetaKey);
  if (!snapshot || !Array.isArray(snapshot.mods)) {
    return 0;
  }
  await db.writeMods(snapshot.mods);
  await db.writeMeta(APP_CONFIG.db.unifiedTreeMetaKey, null);
  return snapshot.mods.length;
}
