/**
 * 【v59/T01】移动目标层级树的纯函数层。
 *
 * 核心纪律：只枚举「当前层」，绝不递归全库拍平（v58 collectMoveTargets 的根因）。
 * 挂载点层走 virtualFS.listVirtualChildren；归档层走 archiveTree.listArchiveChildren。
 * 归档索引由调用方惰性提供，挂载点浏览路径全程不构建索引。
 */
import type { FMPath, LocalMod, NodeRef, SortMode, VirtualNode } from '../types/workspace';
import {
  ARCHIVE_MOD_ID,
  archivePathDisplayNames,
  archiveRef,
  isArchiveRef,
  listArchiveChildren,
  type ArchiveIndex,
  type ArchiveNode,
} from './archiveTree';
import { compareVirtualNodesBySort, decorateVirtualNodesForSort } from './librarySort';
import { isSystemEntry } from './systemEntry';
import { isInSubtree, listVirtualChildren, pathDisplayNames } from './virtualFS';

/**
 * 浏览游标（判别联合）：
 * - root：根层，归档根与各 mod 挂载点并列（Q1），不可直接确认；
 * - mount：挂载点视图，path[0] 必为 nodeId=null 的挂载点；
 * - archive：归档投影，path 为从归档根起的完整路径（'' = 归档根），
 *   targetRef 记住「最后进入项的真实写入 ref」（真实目录=真实 ref，合成目录=archiveRef）。
 */
export type MoveCursor =
  | { kind: 'root' }
  | { kind: 'mount'; path: FMPath }
  | { kind: 'archive'; path: string; targetRef: NodeRef };

/** 当前层的一行：ref=写入目标，navRef=下钻目标，blocked=自环命中。 */
export interface MoveTargetEntry {
  ref: NodeRef;
  navRef: NodeRef;
  name: string;
  /** 直接子项数，展示「N 项」；不递归统计。 */
  count: number;
  isSynthetic: boolean;
  blocked: boolean;
}

/** 归档根入口展示名（唯一合成入口；作为目标时 UI 加二次确认，Q3）。 */
export const MOVE_ARCHIVE_ROOT_NAME = '归档根（合并视图）';

/** 归档路径 → 逐级累积段数组（供 archivePathDisplayNames 取末级名）。 */
export function archiveSegmentsOf(path: string): string[] {
  const parts = (typeof path === 'string' ? path : '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment.length > 0);
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

/** 归档根 ref 判定：'' / null / '@root' 均视为归档根（与 isInSubtree 归一口径一致）。 */
export function isArchiveRootRef(ref: NodeRef | null | undefined): boolean {
  if (!isArchiveRef(ref)) {
    return false;
  }
  const nodeId = ref?.nodeId;
  return nodeId === null || nodeId === '' || nodeId === '@root';
}

/** 挂载点层排序：与主列表同口径，避免「看起来不一样」。 */
function sortVirtualNodes(
  list: VirtualNode[],
  mods: LocalMod[],
  sort: SortMode,
  archiveIndex: ArchiveIndex | null,
): VirtualNode[] {
  const decorated = decorateVirtualNodesForSort(list, mods, archiveIndex, false);
  return [...decorated].sort((left, right) => compareVirtualNodesBySort(left, right, sort));
}

/**
 * 任一源是否命中该目标子树（多选时 any）。
 * 合成自环由 virtualFS.isInSubtree 的 archivePath 前缀判定统一收口。
 */
function isBlocked(ref: NodeRef, sources: NodeRef[], mods: LocalMod[]): boolean {
  return sources.some((source) => isInSubtree(source, ref, mods));
}

function entryFromVirtual(
  node: VirtualNode,
  sources: NodeRef[],
  mods: LocalMod[],
): MoveTargetEntry {
  return {
    ref: node.ref,
    navRef: node.navRef ?? node.ref,
    name: node.name,
    count: Array.isArray(node.source?.children) ? node.source.children.length : 0,
    isSynthetic: false,
    blocked: isBlocked(node.ref, sources, mods),
  };
}

function entryFromArchive(
  node: ArchiveNode,
  sources: NodeRef[],
  mods: LocalMod[],
): MoveTargetEntry {
  // 【Q2】真实目录用真实 ref 写入；合成目录用 archiveRef，下钻恒走归档段。
  const ref = node.isSynthetic ? archiveRef(node.archivePath) : node.ref;
  return {
    ref,
    navRef: archiveRef(node.archivePath),
    name: node.name,
    count: typeof node.childCount === 'number'
      ? node.childCount
      : (Array.isArray(node.children) ? node.children.length : 0),
    isSynthetic: node.isSynthetic,
    blocked: isBlocked(ref, sources, mods),
  };
}

/**
 * 根层：归档根（第一项）+ 全部挂载点，仅当前层。
 * sources 仅用于自环标记，默认空数组保持纯枚举语义。
 */
export function listMoveRootEntries(
  mods: LocalMod[],
  sources: NodeRef[] = [],
  sort: SortMode = 'name',
): MoveTargetEntry[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  const archiveRoot: MoveTargetEntry = {
    ref: archiveRef(''),
    navRef: archiveRef(''),
    name: MOVE_ARCHIVE_ROOT_NAME,
    // 不构建索引：用模组数作为「归档包含 N 个模组」的近似提示，绝不递归 fileTree。
    count: safeMods.length,
    isSynthetic: true,
    blocked: isBlocked(archiveRef(''), sources, safeMods),
  };
  const mounts = sortVirtualNodes(
    listVirtualChildren([], safeMods).filter((node) => node.kind === 'dir' && !isSystemEntry(node.name)),
    safeMods,
    sort,
    null,
  ).map((node) => entryFromVirtual(node, sources, safeMods));
  return [archiveRoot, ...mounts];
}

/**
 * 列出 cursor 当前层的可移动目录；只走一层，绝不递归全库。
 * archiveIndex 仅在 cursor.kind === 'archive' 时被读取；挂载点路径恒为 null。
 */
export function listMoveChildren(
  mods: LocalMod[],
  cursor: MoveCursor,
  archiveIndex?: ArchiveIndex | null,
  sources: NodeRef[] = [],
  sort: SortMode = 'name',
): MoveTargetEntry[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  if (cursor.kind === 'root') {
    return listMoveRootEntries(safeMods, sources, sort);
  }
  if (cursor.kind === 'mount') {
    const list = listVirtualChildren(cursor.path, safeMods)
      .filter((node) => node.kind === 'dir' && !isSystemEntry(node.name));
    return sortVirtualNodes(list, safeMods, sort, null)
      .map((node) => entryFromVirtual(node, sources, safeMods));
  }
  const segments = cursor.path.length > 0 ? [cursor.path] : [];
  return listArchiveChildren(archiveIndex ?? null, segments)
    .filter((node) => node.kind === 'dir' && !isSystemEntry(node.name))
    .map((node) => entryFromArchive(node, sources, safeMods));
}

/** 游标对应的「确认目标」；root 不可确认返回 null。 */
export function cursorTarget(cursor: MoveCursor): NodeRef | null {
  if (cursor.kind === 'root') {
    return null;
  }
  if (cursor.kind === 'mount') {
    return cursor.path.length > 0 ? cursor.path[cursor.path.length - 1] : null;
  }
  return cursor.targetRef;
}

/** 面包屑展示名；归档层首级为归档根，其后为逐级末段名。 */
export function cursorNames(cursor: MoveCursor, mods: LocalMod[]): string[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  if (cursor.kind === 'root') {
    return [];
  }
  if (cursor.kind === 'mount') {
    return pathDisplayNames(cursor.path, safeMods);
  }
  return [MOVE_ARCHIVE_ROOT_NAME, ...archivePathDisplayNames(archiveSegmentsOf(cursor.path), safeMods)];
}

/** 点行进入子层：归档层同时更新归档路径与真实写入 ref。 */
export function pushMoveCursor(cursor: MoveCursor, entry: MoveTargetEntry): MoveCursor {
  if (cursor.kind === 'root') {
    if (isArchiveRef(entry.navRef)) {
      return { kind: 'archive', path: '', targetRef: archiveRef('') };
    }
    return { kind: 'mount', path: [entry.navRef] };
  }
  if (cursor.kind === 'mount') {
    return { kind: 'mount', path: [...cursor.path, entry.navRef] };
  }
  const rawPath = typeof entry.navRef.nodeId === 'string' ? entry.navRef.nodeId : '';
  const path = rawPath.replace(/^\/+|\/+$/g, '');
  return { kind: 'archive', path, targetRef: entry.ref };
}

/** 面包屑回退：index=-1 回根层；归档层 index=0 回归档根，其余按累积段回退。 */
export function jumpMoveCursor(
  cursor: MoveCursor,
  index: number,
  archiveIndex?: ArchiveIndex | null,
): MoveCursor {
  if (index < 0) {
    return { kind: 'root' };
  }
  if (cursor.kind === 'mount') {
    return { kind: 'mount', path: cursor.path.slice(0, index + 1) };
  }
  if (cursor.kind === 'archive') {
    const segments = archiveSegmentsOf(cursor.path);
    if (index === 0 || segments.length === 0) {
      return { kind: 'archive', path: '', targetRef: archiveRef('') };
    }
    const path = segments[Math.min(index - 1, segments.length - 1)];
    const node = archiveIndex?.byPath.get(path);
    const targetRef = node && !node.isSynthetic ? node.ref : archiveRef(path);
    return { kind: 'archive', path, targetRef };
  }
  return cursor;
}

/** 当前层的确认按钮展示名；根层无目标时为空串。 */
export function cursorDisplayName(cursor: MoveCursor, mods: LocalMod[]): string {
  const names = cursorNames(cursor, mods);
  if (cursor.kind === 'root') {
    return '';
  }
  return names[names.length - 1] ?? '';
}

/** 哨兵导出：供组件判定归档根二次确认，避免重复字面量。 */
export { ARCHIVE_MOD_ID };
