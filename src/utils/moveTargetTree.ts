/**
 * 【v59/T01 · v61/T04】Filza 式移动目标层级树的纯函数层。
 *
 * 核心纪律：只枚举「当前层」的真实 FSTreeNode，绝不递归全库拍平；
 * v61 起归档投影、合成目录、__archive__ 哨兵全部下线——根层=全部挂载点，
 * 其后逐级为真实目录节点，navRef === ref（都是真实 modId::nodeId）。
 * 终点 nodeId 就是用户所选目录节点 id，因此移动后必然在该目录可见。
 */
import type { FMPath, LocalMod, NodeRef, SortMode, VirtualNode } from '../types/workspace';
import { compareVirtualNodesBySort, decorateVirtualNodesForSort } from './librarySort';
import { isSystemEntry } from './systemEntry';
import { isInSubtree, listVirtualChildren, pathDisplayNames } from './virtualFS';

/** 浏览游标（判别联合）：root=全部挂载点；mount=已进入某个 mod 的真实目录。 */
export type MoveCursor =
  | { kind: 'root' }
  | { kind: 'mount'; path: FMPath };

/** 当前层的一行：ref=写入目标，navRef=下钻目标（v61 起两者恒等且均为真实 ref）。 */
export interface MoveTargetEntry {
  ref: NodeRef;
  navRef: NodeRef;
  name: string;
  /** 直接子项数，展示「N 项」；不递归统计。 */
  count: number;
  blocked: boolean;
}

/** 挂载点层排序：与主列表同口径，避免「看起来不一样」。 */
function sortVirtualNodes(list: VirtualNode[], mods: LocalMod[], sort: SortMode): VirtualNode[] {
  const decorated = decorateVirtualNodesForSort(list, mods, null, false);
  return [...decorated].sort((left, right) => compareVirtualNodesBySort(left, right, sort));
}

/** 任一源是否命中该目标子树（多选时 any）；只做真实路径判定。 */
function isBlocked(ref: NodeRef, sources: NodeRef[], mods: LocalMod[]): boolean {
  return sources.some((source) => isInSubtree(source, ref, mods));
}

function entryFromVirtual(node: VirtualNode, sources: NodeRef[], mods: LocalMod[]): MoveTargetEntry {
  return {
    ref: node.ref,
    navRef: node.ref,
    name: node.name,
    count: Array.isArray(node.source?.children) ? node.source.children.length : 0,
    blocked: isBlocked(node.ref, sources, mods),
  };
}

/**
 * 根层：全部 mod 挂载点，仅当前层。
 * 第三参为旧签名兼容占位（归档根已下线），不参与计算。
 */
export function listMoveRootEntries(
  mods: LocalMod[],
  sources: NodeRef[] = [],
  sort: SortMode = 'name',
  _legacyIndex?: unknown,
): MoveTargetEntry[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  return sortVirtualNodes(
    listVirtualChildren([], safeMods).filter((node) => node.kind === 'dir' && !isSystemEntry(node.name)),
    safeMods,
    sort,
  ).map((node) => entryFromVirtual(node, sources, safeMods));
}

/** 列出 cursor 当前层的可移动真实目录；只走一层，绝不递归全库。 */
export function listMoveChildren(
  mods: LocalMod[],
  cursor: MoveCursor,
  _legacyIndex?: unknown,
  sources: NodeRef[] = [],
  sort: SortMode = 'name',
): MoveTargetEntry[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  if (cursor.kind === 'root') {
    return listMoveRootEntries(safeMods, sources, sort);
  }
  const list = listVirtualChildren(cursor.path, safeMods)
    .filter((node) => node.kind === 'dir' && !isSystemEntry(node.name));
  return sortVirtualNodes(list, safeMods, sort)
    .map((node) => entryFromVirtual(node, sources, safeMods));
}

/** 游标对应的「确认目标」；根层不可确认返回 null。 */
export function cursorTarget(cursor: MoveCursor): NodeRef | null {
  if (cursor.kind === 'root') {
    return null;
  }
  return cursor.path.length > 0 ? cursor.path[cursor.path.length - 1] : null;
}

/** 面包屑展示名：逐级真实节点名。 */
export function cursorNames(cursor: MoveCursor, mods: LocalMod[]): string[] {
  if (cursor.kind === 'root') {
    return [];
  }
  return pathDisplayNames(cursor.path, Array.isArray(mods) ? mods : []);
}

/** 点行进入子层：真实目录 ref 原样入栈。 */
export function pushMoveCursor(cursor: MoveCursor, entry: MoveTargetEntry): MoveCursor {
  if (cursor.kind === 'root') {
    return { kind: 'mount', path: [entry.navRef] };
  }
  return { kind: 'mount', path: [...cursor.path, entry.navRef] };
}

/** 面包屑回退：index=-1 回根层；否则切到第 index 级目录。 */
export function jumpMoveCursor(cursor: MoveCursor, index: number): MoveCursor {
  if (index < 0) {
    return { kind: 'root' };
  }
  if (cursor.kind === 'mount') {
    return { kind: 'mount', path: cursor.path.slice(0, index + 1) };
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
