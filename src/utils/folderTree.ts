/**
 * 【v23】本地库层级文件夹树纯函数：按归一路径逐段建树，不拉平深层目录。
 * 与三套既有勾选完全隔离；本模块只产出结构与查询函数，不触碰任何 state。
 */
import type { LocalMod } from '../types/workspace';
import { isPlainFolderEntry } from '../types/workspace';
import { modPathSegments } from './format';

/** 【v23】路径归一唯一来源从此模块再导出，供树与调用方共用。 */
export { modPathSegments };

/** 未分组模组固定 key。 */
export const UNGROUPED_FOLDER_KEY = 'folder:@ungrouped';

/** 文件夹节点。 */
export interface FolderTreeNode {
  /** 'folder:<normalized-path>'；未分组为固定 UNGROUPED_FOLDER_KEY */
  key: string;
  /** 当前层级显示名；未分组为「未分组模组」 */
  name: string;
  /** 归一后的完整路径；未分组为空串 */
  path: string;
  /** 顶层 = 0 */
  depth: number;
  children: FolderTreeNode[];
  /** 本节点直属模组；可与非空 children 共存 */
  mods: LocalMod[];
  /** 含全部后代的去重模组 id */
  subtreeModIds: string[];
  /** 含全部后代的模组对象，供按当前排序键选代表；不持久化 */
  subtreeMods: LocalMod[];
  /** 子树首个模组；兼容只关心“有代表”的调用点 */
  representativeMod: LocalMod | null;
}

/** 文件夹树索引。 */
export interface FolderTreeIndex {
  roots: FolderTreeNode[];
  ungrouped: FolderTreeNode;
  byKey: Map<string, FolderTreeNode>;
  allNodes: FolderTreeNode[];
}

/** 三态勾选结果。 */
export type FolderCheckState = 'checked' | 'indeterminate' | 'unchecked';

function createNode(key: string, name: string, path: string, depth: number): FolderTreeNode {
  return {
    key,
    name,
    path,
    depth,
    children: [],
    mods: [],
    subtreeModIds: [],
    subtreeMods: [],
    representativeMod: null,
  };
}

function collectSubtreeMods(node: FolderTreeNode): LocalMod[] {
  const mods: LocalMod[] = [...node.mods];
  for (const child of node.children) {
    mods.push(...collectSubtreeMods(child));
  }
  return mods;
}

/** 自底向上聚合子树 id 与排序代表；空子树保持空数组 / null。 */
function finalizeNode(node: FolderTreeNode): void {
  const mods = collectSubtreeMods(node);
  const seen = new Set<string>();
  const ids: string[] = [];
  const uniqueMods: LocalMod[] = [];
  for (const mod of mods) {
    if (!mod || typeof mod.id !== 'string' || mod.id.length === 0 || seen.has(mod.id)) {
      continue;
    }
    seen.add(mod.id);
    ids.push(mod.id);
    uniqueMods.push(mod);
  }
  node.subtreeModIds = ids;
  node.subtreeMods = uniqueMods;
  node.representativeMod = uniqueMods[0] ?? null;
  for (const child of node.children) {
    finalizeNode(child);
  }
}

function pushAllNodes(node: FolderTreeNode, sink: FolderTreeNode[]): void {
  sink.push(node);
  for (const child of node.children) {
    pushAllNodes(child, sink);
  }
}

/**
 * 构建真实多层级树。groupPath 与 rootFolder 的重叠去重复用 format.ts 的统一口径；
 * 通用前导容器段（如 Mods）只按配置剥离一次，不修改中间目录。
 */
export function buildFolderTree(mods: LocalMod[]): FolderTreeIndex {
  const roots: FolderTreeNode[] = [];
  const byKey = new Map<string, FolderTreeNode>();
  const ungrouped = createNode(UNGROUPED_FOLDER_KEY, '未分组模组', '', 0);
  byKey.set(ungrouped.key, ungrouped);

  const safeMods = Array.isArray(mods) ? mods.filter((mod) => Boolean(mod)) : [];
  for (const mod of safeMods) {
    const parts = modPathSegments(mod, { stripGeneric: true });
    if (parts.length === 0) {
      ungrouped.mods.push(mod);
      continue;
    }
    let siblings = roots;
    for (let index = 0; index < parts.length; index += 1) {
      const path = parts.slice(0, index + 1).join('/');
      const key = `folder:${path}`;
      let node = byKey.get(key);
      if (!node) {
        node = createNode(key, parts[index], path, index);
        byKey.set(key, node);
        siblings.push(node);
      }
      siblings = node.children;
    }
    const target = byKey.get(`folder:${parts.join('/')}`);
    if (target) {
      target.mods.push(mod);
    }
  }

  for (const root of roots) {
    finalizeNode(root);
  }
  finalizeNode(ungrouped);

  const allNodes: FolderTreeNode[] = [];
  for (const root of roots) {
    pushAllNodes(root, allNodes);
  }
  allNodes.push(ungrouped);

  return { roots, ungrouped, byKey, allNodes };
}

/** 收集自身及全部后代 key；父勾选时一次性下发整棵子树。 */
export function collectDescendantKeys(node: FolderTreeNode): string[] {
  const keys: string[] = [];
  const walk = (current: FolderTreeNode): void => {
    keys.push(current.key);
    for (const child of current.children) {
      walk(child);
    }
  };
  if (node) {
    walk(node);
  }
  return keys;
}

/** 跨节点解析待检测模组 id：Set 去重，父子同时勾选只计一次。 */
export function resolveCheckModIds(
  index: FolderTreeIndex,
  checked: ReadonlySet<string>,
): string[] {
  const ids = new Set<string>();
  for (const key of checked) {
    const node = index?.byKey?.get(key);
    if (!node) {
      continue;
    }
    for (const id of node.subtreeModIds) {
      ids.add(id);
    }
  }
  return Array.from(ids);
}

/** 勾选三态：自身命中 = checked；仅后代命中 = indeterminate；否则 unchecked。 */
export function getFolderCheckState(
  node: FolderTreeNode,
  checked: ReadonlySet<string>,
): FolderCheckState {
  if (!node || !checked) {
    return 'unchecked';
  }
  if (checked.has(node.key)) {
    return 'checked';
  }
  const descendants = collectDescendantKeys(node);
  for (let index = 1; index < descendants.length; index += 1) {
    if (checked.has(descendants[index])) {
      return 'indeterminate';
    }
  }
  return 'unchecked';
}

/**
 * 【v26/A2】把文件夹 key 集合解析成可直接参与覆盖判定的模组 id 集合。
 * 与 resolveCheckModIds 同一口径，仅返回 Set 以便 O(1) has 查询。
 */
export function resolveCheckedModIdSet(
  index: FolderTreeIndex,
  checked: ReadonlySet<string>,
): Set<string> {
  return new Set(resolveCheckModIds(index, checked));
}

/**
 * 【v26/A2】三态的唯一实时口径：按子树**实际模组覆盖**判定。
 * 全部 subtreeModIds 被覆盖 → checked；部分覆盖 → indeterminate；零覆盖 → unchecked。
 * 不再依赖文件夹 key 是否入集合，因此「先勾子文件夹、再补齐其余子文件夹」会立即变全选。
 */
export function getFolderCheckStateByModIds(
  node: FolderTreeNode,
  checkedModIds: ReadonlySet<string>,
): FolderCheckState {
  const ids = node?.subtreeModIds ?? [];
  if (ids.length === 0 || !checkedModIds || checkedModIds.size === 0) {
    return 'unchecked';
  }
  let covered = 0;
  for (const id of ids) {
    if (checkedModIds.has(id)) {
      covered += 1;
    }
  }
  if (covered === 0) {
    return 'unchecked';
  }
  return covered === ids.length ? 'checked' : 'indeterminate';
}

/**
 * 【v26/B/C】模组展示用文件夹名：rootFolder 优先，缺失时用 groupPath 末段，
 * 两者都为空时退回模组展示名；永不返回 undefined。
 */
export function modFolderLabel(
  mod: Pick<LocalMod, 'name' | 'rootFolder' | 'groupPath' | 'isPlainFolder' | 'displayName'> | null | undefined,
): string {
  if (!mod) {
    return '';
  }
  // 【v44】普通文件夹的展示名以 displayName 为准（散文件虚拟文件夹用 zip 文件名）。
  if (mod.isPlainFolder === true && typeof mod.displayName === 'string' && mod.displayName.length > 0) {
    return mod.displayName;
  }
  const roots = typeof mod.rootFolder === 'string'
    ? mod.rootFolder.split('/').map((part) => part.trim()).filter((part) => part.length > 0)
    : [];
  if (roots.length > 0) {
    return roots[roots.length - 1];
  }
  const groups = typeof mod.groupPath === 'string'
    ? mod.groupPath.split('/').map((part) => part.trim()).filter((part) => part.length > 0)
    : [];
  if (groups.length > 0) {
    return groups[groups.length - 1];
  }
  return typeof mod.name === 'string' ? mod.name : '';
}

/** 节点当前是否展开：手动覆盖优先，默认仅顶层展开。 */
export function isFolderExpanded(
  node: FolderTreeNode,
  expandMode: 'default' | 'all' | 'none',
  expandedOverrides: Record<string, boolean>,
): boolean {
  const override = expandedOverrides?.[node?.key];
  if (typeof override === 'boolean') {
    return override;
  }
  if (expandMode === 'all') {
    return true;
  }
  if (expandMode === 'none') {
    return false;
  }
  return node?.depth === 0;
}

/** 供 UI 复用：按当前排序键排列子树节点，不修改原树。 */
export function sortedChildNodes(
  node: FolderTreeNode,
  compare: (a: FolderTreeNode, b: FolderTreeNode) => number,
): FolderTreeNode[] {
  return [...(node?.children ?? [])].sort(compare);
}

/** 供 UI 复用：按当前排序键排列直属卡片，不修改原树。 */
export function sortedNodeMods(
  node: FolderTreeNode,
  compare: (a: LocalMod, b: LocalMod) => number,
): LocalMod[] {
  return [...(node?.mods ?? [])].sort(compare);
}

/**
 * 【v44】子树内普通文件夹数量（含散文件虚拟文件夹）。
 * 仅用于 UI 标注与统计，不参与四套勾选、检测范围或打包语义。
 */
export function countPlainFolders(node: FolderTreeNode | null | undefined): number {
  if (!node) {
    return 0;
  }
  let count = 0;
  const walk = (current: FolderTreeNode): void => {
    for (const mod of current.mods) {
      if (isPlainFolderEntry(mod)) {
        count += 1;
      }
    }
    for (const child of current.children) {
      walk(child);
    }
  };
  walk(node);
  return count;
}
