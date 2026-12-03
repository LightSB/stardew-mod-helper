/**
 * 【v45 → v64/T04】Filza 式文件管理器的纯视图模型层：虚拟根聚合 / ref 编解码 / 子树判定 / 同名规整。
 * 全部为无副作用纯函数；modId 不写入 FSTreeNode，由「它在哪棵树里」隐含。
 *
 * 【v64 单一真实树】存在 role='fs-root' 记录时：
 * - 虚拟根直接列 FsRoot.fileTree 顶层（前置/功能/美化），**没有包名挂载层**；
 * - FMPath 每一段都是真实 nodeId（modId 恒为 FS_ROOT_ID），首段即真实分类节点；
 * - 历史 nodeId:null 会话路径按「FsRoot 根层」兜底，绝不产生合成目录或投影视图。
 * 无 fs-root 的旧库 / 旧测试夹具自动回退 v45 挂载点语义，零迁移可读。
 */
import { FS_ROOT_ID } from '../config';
import type {
  FMPath,
  FSTreeNode,
  LocalMod,
  NodeRef,
  VirtualNode,
} from '../types/workspace';
import { findNode } from './fsTree';

export type { DeepNodeHit } from '../types/workspace';
/** 深度命中与 librarySearch 共用同一实现，杜绝重复逻辑。 */
export { findDeepNodeHits } from './librarySearch';

/** 挂载点 nodeId 的编码哨兵，UUID 不含该字面量。 */
const ROOT_TOKEN = '@root';
/** 虚拟根展示名；仅用于面包屑最左级，不是任何真实节点。 */
export const VIRTUAL_ROOT_NAME = '全部文件';

/** 全库唯一真实树实体；缺省返回 null（旧库走挂载点兼容视图）。 */
export function getFsRoot(mods: LocalMod[]): LocalMod | null {
  const list = Array.isArray(mods) ? mods : [];
  return list.find((mod) => mod && (mod.role === 'fs-root' || mod.id === FS_ROOT_ID)) ?? null;
}

/**
 * 迁移失败单条保留的旧记录仍持有自己的 fileTree；这类"未归并老记录"在 FsRoot 模式下
 * 以兼容挂载点形式并列展示，保证任何情况下都不因迁移失败而看不见用户数据。
 * 全部成功迁移后索引记录 fileTree 恒空，根层仍然逐字只有真实分类节点。
 */
function legacyMounts(mods: LocalMod[]): LocalMod[] {
  return mods.filter(
    (mod) => mod && mod.role !== 'fs-root' && mod.id !== FS_ROOT_ID
      && Array.isArray(mod.fileTree) && mod.fileTree.length > 0,
  );
}

/**
 * 历史挂载点会话路径：首段 nodeId=null、不是 FsRoot 哨兵、且该 mod 仍存在。
 * 若 mod 已不存在（迁移后旧 id 失效），退化为 FsRoot 根层兜底，绝不显示空列表。
 */
function isLegacyMountPath(path: FMPath, mods: LocalMod[]): boolean {
  if (path.length === 0 || !path[0] || path[0].nodeId !== null || path[0].modId === FS_ROOT_ID) {
    return false;
  }
  return mods.some((mod) => mod?.id === path[0].modId);
}

/** `${modId}::${nodeId ?? '@root'}`；第五套勾选与剪贴板 key 的唯一来源。 */
export function refToKey(ref: NodeRef): string {
  const modId = typeof ref?.modId === 'string' ? ref.modId : '';
  const nodeId = typeof ref?.nodeId === 'string' && ref.nodeId.length > 0 ? ref.nodeId : null;
  return `${modId}::${nodeId ?? ROOT_TOKEN}`;
}

/** refToKey 的逆运算；非法 key 返回 null。 */
export function parseRefKey(key: string): NodeRef | null {
  if (typeof key !== 'string') {
    return null;
  }
  const splitAt = key.indexOf('::');
  if (splitAt <= 0) {
    return null;
  }
  const modId = key.slice(0, splitAt);
  const rawNodeId = key.slice(splitAt + 2);
  if (modId.length === 0 || rawNodeId.length === 0) {
    return null;
  }
  // 【v61/T03】'@root' 只代表真实挂载点；合成归档 ref 已随归档视图下线。
  return { modId, nodeId: rawNodeId === ROOT_TOKEN ? null : rawNodeId };
}

/**
 * 挂载点显示名：仅旧库兼容视图使用。真实模组取 zip 内末级文件夹名。
 */
export function mountPointName(mod: LocalMod): string {
  const rootFolder = typeof mod.rootFolder === 'string' ? mod.rootFolder.trim() : '';
  if (rootFolder.length > 0) {
    return mod.rootFolder;
  }
  const name = typeof mod.name === 'string' ? mod.name.trim() : '';
  if (name.length > 0) {
    return mod.name;
  }
  const displayName = mod.displayName;
  if (typeof displayName === 'string' && displayName.trim().length > 0) {
    return displayName;
  }
  return '未命名模组';
}

/** FSTreeNode → VirtualNode（非挂载点）。FsRoot 模式下 modId 恒为 FS_ROOT_ID。 */
function toVirtualNode(modId: string, node: FSTreeNode): VirtualNode {
  return {
    ref: { modId, nodeId: node.nodeId },
    name: node.name,
    kind: node.kind,
    isMountPoint: false,
    size: node.kind === 'file' && typeof node.size === 'number' ? node.size : 0,
    mime: node.mime,
    source: node,
  };
}

/** LocalMod → 挂载点 VirtualNode（仅旧库兼容视图）。 */
function toMountNode(mod: LocalMod): VirtualNode {
  return {
    ref: { modId: mod.id, nodeId: null },
    name: mountPointName(mod),
    kind: 'dir',
    isMountPoint: true,
    size: typeof mod.totalSize === 'number' ? mod.totalSize : 0,
    mod,
  };
}

/** 虚拟根：[] 路径的占位节点，不对应任何真实文件。 */
export function buildVirtualRoot(_mods: LocalMod[]): VirtualNode {
  return {
    ref: { modId: '', nodeId: null },
    name: VIRTUAL_ROOT_NAME,
    kind: 'dir',
    isMountPoint: false,
    size: 0,
  };
}

/**
 * 列出当前虚拟路径下的直接子节点。
 * FsRoot 模式：[] 直接列真实树顶层（无包名挂载层）；path 每段按真实 nodeId 下钻，
 * nodeId=null 的历史段视作根层（不消耗层级）。旧库模式仍列挂载点。
 */
export function listVirtualChildren(path: FMPath, mods: LocalMod[]): VirtualNode[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  const segments = Array.isArray(path) ? path : [];
  const fsRoot = getFsRoot(safeMods);
  if (fsRoot && !isLegacyMountPath(segments, safeMods)) {
    let level: FSTreeNode[] = Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [];
    for (const segment of segments) {
      if (!segment || segment.nodeId === null) {
        continue; // 历史挂载点段 ≡ FsRoot 根层
      }
      const node = findNode(level, segment.nodeId);
      if (!node || node.kind !== 'dir') {
        return [];
      }
      level = Array.isArray(node.children) ? node.children : [];
    }
    const unified = level.map((node) => toVirtualNode(FS_ROOT_ID, node));
    return segments.length === 0
      ? [...unified, ...legacyMounts(safeMods).map(toMountNode)]
      : unified;
  }

  if (segments.length === 0) {
    return safeMods.map(toMountNode);
  }
  const mod = safeMods.find((item) => item?.id === segments[0].modId);
  if (!mod) {
    return [];
  }
  let level: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment.modId !== mod.id) {
      return [];
    }
    if (index === 0 && segment.nodeId === null) {
      continue;
    }
    const node = findNode(level, segment.nodeId ?? '');
    if (!node || node.kind !== 'dir') {
      return [];
    }
    level = Array.isArray(node.children) ? node.children : [];
  }
  return level.map((node) => toVirtualNode(mod.id, node));
}

/** 按 ref 取真实 FSTreeNode；挂载点（nodeId=null）无 FSTreeNode，返回 null。 */
export function resolveRef(ref: NodeRef, mods: LocalMod[]): FSTreeNode | null {
  if (!ref || typeof ref.modId !== 'string' || ref.nodeId === null) {
    return null;
  }
  const fsRoot = getFsRoot(mods);
  if (fsRoot) {
    // 迁移保留 nodeId，历史 ref 的 modId 可能仍是旧索引 id —— 按 nodeId 在唯一树里定位。
    const inRoot = findNode(Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [], ref.nodeId);
    if (inRoot) {
      return inRoot;
    }
  }
  const mod = (Array.isArray(mods) ? mods : []).find((item) => item?.id === ref.modId);
  return mod ? findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], ref.nodeId) : null;
}

/** 按完整虚拟路径定位；[] 为虚拟根，挂载点为 VirtualNode，其余为 FSTreeNode。 */
export function findNodeByPath(
  path: FMPath,
  mods: LocalMod[],
): VirtualNode | FSTreeNode | null {
  const segments = Array.isArray(path) ? path : [];
  const safeMods = Array.isArray(mods) ? mods : [];
  if (segments.length === 0) {
    return buildVirtualRoot(safeMods);
  }
  const fsRoot = getFsRoot(safeMods);
  if (fsRoot && !isLegacyMountPath(segments, safeMods)) {
    let level: FSTreeNode[] = Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [];
    let found: FSTreeNode | null = null;
    let realSegments = 0;
    for (const segment of segments) {
      if (!segment || segment.nodeId === null) {
        continue;
      }
      found = findNode(level, segment.nodeId);
      if (!found) {
        return null;
      }
      realSegments += 1;
      level = found.kind === 'dir' ? (Array.isArray(found.children) ? found.children : []) : [];
    }
    return realSegments > 0 ? found : buildVirtualRoot(safeMods);
  }

  const mod = safeMods.find((item) => item?.id === segments[0].modId);
  if (!mod) {
    return null;
  }
  if (segments.length === 1 && segments[0].nodeId === null) {
    return toMountNode(mod);
  }
  let level: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  let found: FSTreeNode | null = null;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment.modId !== mod.id) {
      return null;
    }
    if (index === 0 && segment.nodeId === null) {
      continue;
    }
    found = findNode(level, segment.nodeId ?? '');
    if (!found) {
      return null;
    }
    level = found.kind === 'dir' ? (Array.isArray(found.children) ? found.children : []) : [];
  }
  return found;
}

/** 收集节点全部后代的 nodeId（不含自身）；用于禁止移入自身子树。 */
export function collectDescendantIds(node: FSTreeNode): Set<string> {
  const ids = new Set<string>();
  const walk = (list: FSTreeNode[]): void => {
    for (const child of list) {
      if (!child) {
        continue;
      }
      ids.add(child.nodeId);
      if (child.kind === 'dir' && Array.isArray(child.children)) {
        walk(child.children);
      }
    }
  };
  walk(Array.isArray(node?.children) ? node.children : []);
  return ids;
}

/** target 是否位于 source 子树内（含 source 自身）；FsRoot 模式下跨 modId 也按真实节点判定。 */
export function isInSubtree(source: NodeRef, target: NodeRef, mods: LocalMod[]): boolean {
  if (!source || !target) {
    return false;
  }
  const fsRoot = getFsRoot(mods);
  const legacyMountInvolved =
    (source.nodeId === null && source.modId !== FS_ROOT_ID)
    || (target.nodeId === null && target.modId !== FS_ROOT_ID);
  if (fsRoot && !legacyMountInvolved) {
    if (source.nodeId === null) {
      return true; // 整棵树 ref 覆盖全部真实节点
    }
    if (target.nodeId === null) {
      return false;
    }
    if (source.nodeId === target.nodeId) {
      return true;
    }
    const sourceNode = findNode(Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [], source.nodeId);
    return sourceNode ? collectDescendantIds(sourceNode).has(target.nodeId) : false;
  }
  if (source.modId !== target.modId) {
    return false;
  }
  if (source.nodeId === null) {
    return true;
  }
  if (target.nodeId === null) {
    return false;
  }
  const sourceNode = resolveRef(source, mods);
  if (!sourceNode) {
    return false;
  }
  return sourceNode.nodeId === target.nodeId || collectDescendantIds(sourceNode).has(target.nodeId);
}

/**
 * 同名规整：扩展名前加 -2/-3…，绝不静默覆盖。
 */
export function uniqueName(siblings: FSTreeNode[], desired: string): string {
  const taken = new Set(
    (Array.isArray(siblings) ? siblings : [])
      .filter((node) => typeof node?.name === 'string')
      .map((node) => node.name),
  );
  const name = typeof desired === 'string' ? desired : '未命名';
  if (!taken.has(name)) {
    return name;
  }
  const dotAt = name.lastIndexOf('.');
  const base = dotAt > 0 ? name.slice(0, dotAt) : name;
  const extension = dotAt > 0 ? name.slice(dotAt) : '';
  let index = 2;
  while (taken.has(`${base}-${index}${extension}`)) {
    index += 1;
  }
  return `${base}-${index}${extension}`;
}

/** 面包屑展示名：FsRoot 模式逐级真实节点名（最左「全部文件」由 UI 占位）；旧库含挂载点名。 */
export function pathDisplayNames(path: FMPath, mods: LocalMod[]): string[] {
  const segments = Array.isArray(path) ? path : [];
  const safeMods = Array.isArray(mods) ? mods : [];
  const fsRoot = getFsRoot(safeMods);
  if (fsRoot && !isLegacyMountPath(segments, safeMods)) {
    const names: string[] = [];
    let level: FSTreeNode[] = Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [];
    for (const segment of segments) {
      if (!segment || segment.nodeId === null) {
        continue;
      }
      const node = findNode(level, segment.nodeId);
      if (!node || node.kind !== 'dir') {
        break;
      }
      names.push(node.name);
      level = Array.isArray(node.children) ? node.children : [];
    }
    return names;
  }

  const names: string[] = [];
  let level: FSTreeNode[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (index === 0) {
      const mod = safeMods.find((item) => item?.id === segment.modId);
      if (!mod) {
        break;
      }
      names.push(mountPointName(mod));
      level = Array.isArray(mod.fileTree) ? mod.fileTree : [];
      if (segment.nodeId === null) {
        continue;
      }
    }
    const node = findNode(level, segment.nodeId ?? '');
    if (!node || node.kind !== 'dir') {
      break;
    }
    names.push(node.name);
    level = Array.isArray(node.children) ? node.children : [];
  }
  return names;
}
