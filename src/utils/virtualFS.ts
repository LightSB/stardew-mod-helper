/**
 * 【v45】Filza 式文件管理器的纯视图模型层：虚拟根聚合 / ref 编解码 / 子树判定 / 同名规整。
 * 全部为无副作用纯函数；modId 不写入 FSTreeNode，由「它在哪个 mod 的 fileTree 里」隐含。
 */
import type {
  FMPath,
  FSTreeNode,
  LocalMod,
  NodeRef,
  VirtualNode,
} from '../types/workspace';
import { findNode } from './fsTree';
import { ARCHIVE_MOD_ID } from './archiveTree';

export type { DeepNodeHit } from '../types/workspace';
/** 深度命中与 librarySearch 共用同一实现，杜绝重复逻辑。 */
export { findDeepNodeHits } from './librarySearch';

/** 挂载点 nodeId 的编码哨兵，UUID 不含该字面量。 */
const ROOT_TOKEN = '@root';
/** 虚拟根展示名；仅用于面包屑最左级，不是任何真实节点。 */
export const VIRTUAL_ROOT_NAME = '全部文件';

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
  // 【v58/问题11】'@root' 只代表真实挂载点；合成归档目录的 nodeId 是 archivePath 字符串，
  // 极端情况下路径恰为 '@root' 时不得被误解析为挂载点（否则合成 ref 丢路径、删移错目录）。
  if (modId === ARCHIVE_MOD_ID) {
    return { modId, nodeId: rawNodeId };
  }
  return { modId, nodeId: rawNodeId === ROOT_TOKEN ? null : rawNodeId };
}

/**
 * 挂载点显示名：按文件树层级显示真实文件夹名（rootFolder），不再显示 manifest 模组名。
 * 真实模组取 zip 内末级文件夹名；普通文件夹 / 散文件虚拟文件夹的 rootFolder 即文件夹名。
 * 老数据 rootFolder 可能为空串，逐级回退 name / displayName，绝不显示空白。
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

/** FSTreeNode → VirtualNode（非挂载点）。 */
function toVirtualNode(mod: LocalMod, node: FSTreeNode): VirtualNode {
  return {
    ref: { modId: mod.id, nodeId: node.nodeId },
    name: node.name,
    kind: node.kind,
    isMountPoint: false,
    size: node.kind === 'file' && typeof node.size === 'number' ? node.size : 0,
    mime: node.mime,
    source: node,
  };
}

/** LocalMod → 挂载点 VirtualNode。 */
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
 * path=[] 返回全部挂载点；path=[mountRef, ...dirs] 逐级下钻，任一 modId 不一致即返回空。
 */
export function listVirtualChildren(path: FMPath, mods: LocalMod[]): VirtualNode[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  const segments = Array.isArray(path) ? path : [];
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
    // 首段挂载点即 mod 根，不消耗层级。
    if (index === 0 && segment.nodeId === null) {
      continue;
    }
    const node = findNode(level, segment.nodeId ?? '');
    if (!node || node.kind !== 'dir') {
      return [];
    }
    level = Array.isArray(node.children) ? node.children : [];
  }
  return level.map((node) => toVirtualNode(mod, node));
}

/** 按 ref 取真实 FSTreeNode；挂载点（nodeId=null）无 FSTreeNode，返回 null。 */
export function resolveRef(ref: NodeRef, mods: LocalMod[]): FSTreeNode | null {
  if (!ref || typeof ref.modId !== 'string' || ref.nodeId === null) {
    return null;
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

/** target 是否位于 source 子树内（含 source 自身）；跨 mod 恒 false。 */
export function isInSubtree(source: NodeRef, target: NodeRef, mods: LocalMod[]): boolean {
  if (!source || !target) {
    return false;
  }
  // 【v58/问题1】合成 ref 走 archivePath 前缀判定：合成目录是"路径前缀下的真实节点集合"，
  // 不能靠 resolveRef（__archive__ 无对应 mod）判定，否则可把合成目录移进自身子树造成投影自环。
  if (source.modId === ARCHIVE_MOD_ID && target.modId === ARCHIVE_MOD_ID) {
    // '@root' 是 refToKey 对空 nodeId 的 key 串，等价归档根。
    const normalize = (value: string | null): string =>
      value === null || value === '@root' ? '' : value.replace(/^\/+|\/+$/g, '');
    const sourcePath = normalize(source.nodeId);
    const targetPath = normalize(target.nodeId);
    if (sourcePath.length === 0) {
      // 归档根吸收全部后代（与 suppressAncestorPaths 的空串口径一致）。
      return true;
    }
    return targetPath === sourcePath || targetPath.startsWith(`${sourcePath}/`);
  }
  if (source.modId !== target.modId) {
    return false;
  }
  if (source.nodeId === null) {
    // 挂载点覆盖整包：同包内任何目标都在其子树内。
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
 * 'a.json' → 'a-2.json'；'dir' → 'dir-2'；'.gitignore' 视作无扩展名。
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

/** 面包屑展示名：每一级取节点名，挂载点取 mountPointName，找不到即停止。 */
export function pathDisplayNames(path: FMPath, mods: LocalMod[]): string[] {
  const segments = Array.isArray(path) ? path : [];
  const safeMods = Array.isArray(mods) ? mods : [];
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
