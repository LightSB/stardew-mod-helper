/** 【v7 需求0】IndexedDB 读路径的防御性归一化：把任意旧记录收敛为合法 LocalMod。 */
import type {
  FSTreeNode,
  LocalMod,
  Manifest,
  ModSource,
  UpdateInfo,
  UpdateStatus,
} from '../types/workspace';

export const VALID_UPDATE_STATUSES: readonly ['latest', 'outdated'] = ['latest', 'outdated'] as const;

const VALID_SOURCES: readonly ModSource[] = ['folder-zip', 'single-zip'] as const;

/** 普通对象判定；数组与 null 均非记录。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asTimestamp(value: unknown): string {
  return asNullableString(value) ?? new Date().toISOString();
}

/** 非法/旧值一律兜底为 'latest'；仅 'outdated' 原样保留。 */
export function normalizeUpdateStatus(value: unknown): UpdateStatus {
  return value === 'outdated' ? 'outdated' : 'latest';
}

/**
 * 递归归一化文件树：只保留最小结构；data 引用原样保留，绝不读取 Blob 内容；
 * seen 仅用于切断异常循环引用，正常共享节点不会被误删。
 */
function normalizeTreeNodes(value: unknown, seen: WeakSet<object>): FSTreeNode[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const nodes: FSTreeNode[] = [];
  for (const raw of value) {
    const record = asRecord(raw);
    if (record === null || seen.has(record)) {
      continue;
    }
    const kind = record.kind;
    if (kind !== 'dir' && kind !== 'file') {
      continue;
    }
    const nodeId = asString(record.nodeId);
    const name = asString(record.name);
    if (nodeId.length === 0 && name.length === 0) {
      continue;
    }
    seen.add(record);
    const node: FSTreeNode = {
      nodeId,
      name,
      kind,
      children: normalizeTreeNodes(record.children, seen),
      size: asFiniteNumber(record.size, 0),
    };
    if (typeof record.mime === 'string') {
      node.mime = record.mime;
    }
    if (typeof record.data === 'object' && record.data !== null) {
      node.data = record.data as Blob;
    }
    seen.delete(record);
    nodes.push(node);
  }
  return nodes;
}

/**
 * 把一条来自 IndexedDB 的未知记录归一化为合法 LocalMod；不改入参、不发请求、不读 Blob。
 */
export function normalizeLocalMod(raw: unknown): LocalMod {
  const record = asRecord(raw);
  const now = new Date().toISOString();
  if (record === null) {
    return {
      id: '',
      name: '',
      author: '',
      version: '',
      description: '',
      manifest: null,
      updateKeys: [],
      nexusModIds: [],
      fileTree: [],
      fileCount: 0,
      totalSize: 0,
      rootFolder: '',
      source: 'folder-zip',
      uniqueId: '',
      updateStatus: 'latest',
      updateInfo: null,
      checkError: '',
      lastCheckedAt: null,
      addedAt: now,
      manifestFoundPath: '',
      manifestDepth: -1,
      degraded: false,
    };
  }

  const updateKeys = Array.isArray(record.updateKeys)
    ? record.updateKeys.filter((key): key is string => typeof key === 'string')
    : [];
  const nexusModIds = Array.isArray(record.nexusModIds)
    ? record.nexusModIds.filter(
        (id): id is number => typeof id === 'number' && Number.isFinite(id),
      )
    : [];
  const rawSource = record.source as ModSource;
  const safeSource: ModSource = VALID_SOURCES.includes(rawSource) ? rawSource : 'folder-zip';

  const normalized: LocalMod = {
    id: asString(record.id),
    name: asString(record.name),
    author: asString(record.author),
    version: asString(record.version),
    description: asString(record.description),
    manifest: asRecord(record.manifest) as Manifest | null,
    updateKeys,
    nexusModIds,
    fileTree: normalizeTreeNodes(record.fileTree, new WeakSet<object>()),
    fileCount: asFiniteNumber(record.fileCount, 0),
    totalSize: asFiniteNumber(record.totalSize, 0),
    rootFolder: asString(record.rootFolder),
    source: safeSource,
    uniqueId: asString(record.uniqueId),
    updateStatus: normalizeUpdateStatus(record.updateStatus),
    updateInfo: asRecord(record.updateInfo) as UpdateInfo | null,
    checkError: asString(record.checkError),
    lastCheckedAt: asNullableString(record.lastCheckedAt),
    addedAt: asTimestamp(record.addedAt),
    manifestFoundPath: asString(record.manifestFoundPath),
    manifestDepth: asFiniteNumber(record.manifestDepth, -1),
    degraded: record.degraded === true,
  };

  // 可选字段仅在原值合法时透传，保证合法记录的用户文案零损失。
  if (typeof record.note === 'string') {
    normalized.note = record.note;
  }
  if (typeof record.nameTranslated === 'string') {
    normalized.nameTranslated = record.nameTranslated;
  }
  if (typeof record.groupPath === 'string') {
    normalized.groupPath = record.groupPath;
  }
  // 【v12/R4a】原名仅本地展示用，旧记录缺字段时保持 undefined。
  if (typeof record.originalName === 'string') {
    normalized.originalName = record.originalName;
  }
  // 【v44】全量解压增量字段：仅合法值透传，缺省保持 undefined（真实模组语义不变）。
  if (record.isPlainFolder === true) {
    normalized.isPlainFolder = true;
  }
  if (typeof record.displayName === 'string') {
    normalized.displayName = record.displayName;
  }
  if (typeof record.sourcePath === 'string') {
    // 【v61/T01】防御性校验：脏字符串（控制符 / 超长）不进入迁移层，原字段仍保留供旧口径读取。
    const sourcePath = record.sourcePath;
    if (sourcePath.length <= 4096 && !sourcePath.includes('\0') && !sourcePath.includes('\r')) {
      normalized.sourcePath = sourcePath;
    }
  }
  // 【v62根治/T01】树形态标记只在显式 true 时透传；缺字段/非法值保持 undefined。
  // 读取期零迁移：缺失不再触发 materialize，仅由一次性收敛迁移按签名判定处理。
  if (record.sourcePathMaterialized === true) {
    normalized.sourcePathMaterialized = true;
  }
  // 【v64/T01】单一真实树新增字段：只透传合法值，缺字段/非法值保持 undefined（老记录零迁移可读）。
  if (record.role === 'fs-root' || record.role === 'mod') {
    normalized.role = record.role;
  }
  if (typeof record.treeRootId === 'string') {
    normalized.treeRootId = record.treeRootId;
  } else if (record.treeRootId === null) {
    normalized.treeRootId = null;
  }
  if (typeof record.manifestNodeId === 'string') {
    normalized.manifestNodeId = record.manifestNodeId;
  } else if (record.manifestNodeId === null) {
    normalized.manifestNodeId = null;
  }
  if (typeof record.importKey === 'string') {
    normalized.importKey = record.importKey;
  }
  // 【v8 需求E】gameId 仅合法正整数透传；非法/缺失不写（走 APP_CONFIG.gameId 兜底）。
  if (
    typeof record.gameId === 'number' &&
    Number.isSafeInteger(record.gameId) &&
    record.gameId > 0
  ) {
    normalized.gameId = record.gameId;
  }
  return normalized;
}
