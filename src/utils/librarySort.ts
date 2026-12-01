/**
 * 【v23 / v52】本地库四态排序：名称 → 状态 → 文件夹 → Nexus ID → 名称。
 * 纯函数，零副作用；所有标签与轮换顺序的唯一来源。
 * 【v52/T01】虚拟视图节点支持渲染派生排序键；旧夹具缺键一律回退名称排序。
 */
import type { LocalMod, SortMode, VirtualNode } from '../types/workspace';
import { formatModFullPath } from './format';
import type { FolderTreeNode } from './folderTree';
import { collectSubtreeModIds, type ArchiveIndex } from './archiveTree';

/** 轮换顺序唯一来源。 */
export const SORT_MODES: readonly SortMode[] = ['name', 'status', 'folder', 'modId'] as const;

/** 菜单显示名唯一来源。 */
export const SORT_LABELS: Record<SortMode, string> = {
  name: '名称 A–Z',
  status: '状态优先',
  folder: '文件夹',
  modId: 'Nexus ID',
} as const;

/** 同一按钮点击一次：按固定顺序进入下一态；非法值安全回退到名称。 */
export function nextSortMode(mode: SortMode): SortMode {
  const index = SORT_MODES.indexOf(mode);
  if (index < 0) {
    return 'name';
  }
  return SORT_MODES[(index + 1) % SORT_MODES.length];
}

/**
 * 稳定分区：把已选模组排到前面，剩余保持传入顺序（调用方已按排序键排好）。
 * 只改变展示顺序，不修改原数组、不改动勾选数据。
 */
export function sortSelectedModsFirst<T extends { id: string }>(
  mods: readonly T[],
  selectedIds: ReadonlySet<string>,
): T[] {
  const selected: T[] = [];
  const rest: T[] = [];
  for (const mod of mods) {
    if (selectedIds.has(mod.id)) {
      selected.push(mod);
    } else {
      rest.push(mod);
    }
  }
  return [...selected, ...rest];
}

/**
 * 【v34/R1】子文件夹节点的稳定置顶：子树含任一选中模组即排到前面。
 * 输入须已按当前排序键排好；组内相对顺序保持不变。
 * 只改展示顺序，不修改树、不触碰勾选/打包/检测数据；空选中集时原样复制。
 */
export function sortNodesWithSelectedFirst(
  nodes: readonly FolderTreeNode[],
  selectedModIds: ReadonlySet<string>,
): FolderTreeNode[] {
  const source = Array.isArray(nodes) ? nodes : [];
  if (!selectedModIds || selectedModIds.size === 0) {
    return [...source];
  }
  const pinned: FolderTreeNode[] = [];
  const rest: FolderTreeNode[] = [];
  for (const node of source) {
    const ids = node?.subtreeModIds ?? [];
    let hasSelected = false;
    for (const id of ids) {
      if (selectedModIds.has(id)) {
        hasSelected = true;
        break;
      }
    }
    if (hasSelected) {
      pinned.push(node);
    } else {
      rest.push(node);
    }
  }
  return [...pinned, ...rest];
}

/** 文本比较：空值统一排后，避免旧数据缺字段时 localeCompare 抛错。 */
function compareText(leftValue: string | undefined, rightValue: string | undefined): number {
  const left = typeof leftValue === 'string' ? leftValue.trim() : '';
  const right = typeof rightValue === 'string' ? rightValue.trim() : '';
  if (left.length === 0 && right.length > 0) {
    return 1;
  }
  if (right.length === 0 && left.length > 0) {
    return -1;
  }
  return left.localeCompare(right, 'zh-CN');
}

/** 取最小 Nexus ID；无合法 ID 时排最后。 */
function primaryModId(mod: LocalMod): number {
  const ids = Array.isArray(mod?.nexusModIds)
    ? mod.nexusModIds.filter((id) => Number.isSafeInteger(id) && id > 0)
    : [];
  return ids.length > 0 ? Math.min(...ids) : Number.MAX_SAFE_INTEGER;
}

/**
 * 卡片排序比较器：folder 模式以 rootFolder 为第一键，绝不读取 manifest.Name。
 */
export function compareModsBySort(a: LocalMod, b: LocalMod, mode: SortMode): number {
  const byName = compareText(a?.name, b?.name);
  switch (mode) {
    case 'status': {
      const order = { outdated: 0, latest: 1 } as const;
      const left = order[a?.updateStatus] ?? 1;
      const right = order[b?.updateStatus] ?? 1;
      return left - right || byName;
    }
    case 'folder': {
      const byRoot = compareText(a?.rootFolder, b?.rootFolder);
      if (byRoot !== 0) {
        return byRoot;
      }
      const byPath = compareText(formatModFullPath(a), formatModFullPath(b));
      return byPath || byName;
    }
    case 'modId': {
      const left = primaryModId(a);
      const right = primaryModId(b);
      return left - right || byName;
    }
    case 'name':
    default:
      return byName;
  }
}

/**
 * 树节点排序比较器：文件夹模式按节点名；其余模式用子树代表模组比较。
 */
export function compareNodesBySort(a: FolderTreeNode, b: FolderTreeNode, mode: SortMode): number {
  const byName = compareText(a?.name, b?.name);
  if (mode === 'folder') {
    return byName;
  }
  const minMod = (node: FolderTreeNode): LocalMod | null => {
    const pool = Array.isArray(node?.subtreeMods) && node.subtreeMods.length > 0
      ? node.subtreeMods
      : node?.mods ?? [];
    let best: LocalMod | null = null;
    for (const mod of pool) {
      if (best === null || compareModsBySort(mod, best, mode) < 0) {
        best = mod;
      }
    }
    return best;
  };
  const left = minMod(a);
  const right = minMod(b);
  if (left && right) {
    return compareModsBySort(left, right, mode) || byName;
  }
  if (left) {
    return -1;
  }
  if (right) {
    return 1;
  }
  return byName;
}

/** compat 视图：在 mod.fileTree 中定位 nodeId 的相对路径；找不到回退空串。 */
function findFSTreeNodePath(
  nodes: LocalMod['fileTree'],
  nodeId: string | null | undefined,
): string {
  if (typeof nodeId !== 'string' || nodeId.length === 0) {
    return '';
  }
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== 'object') {
      continue;
    }
    if (node.nodeId === nodeId) {
      return node.name;
    }
    if (node.kind === 'dir') {
      const rest = findFSTreeNodePath(node.children, nodeId);
      if (rest.length > 0) {
        return `${node.name}/${rest}`;
      }
    }
  }
  return '';
}

/** compat 视图的子树模组来源：挂载点取 node.mod，其余取 ref.modId。 */
function compatSubtreeModIds(node: VirtualNode, modById: Map<string, LocalMod>): string[] {
  if (node?.isMountPoint && node.mod) {
    return [node.mod.id];
  }
  const modId = node?.ref?.modId;
  if (typeof modId !== 'string' || modId.length === 0 || modId === '__archive__') {
    return [];
  }
  return modById.has(modId) ? [modId] : [];
}

/** compat 视图的排序路径键：挂载点=模组完整路径；其余=模组路径 + 相对路径。 */
function compatFolderPath(node: VirtualNode, modById: Map<string, LocalMod>): string {
  const mod = node?.mod ?? (typeof node?.ref?.modId === 'string' ? modById.get(node.ref.modId) : undefined);
  if (!mod) {
    return typeof node?.name === 'string' ? node.name : '';
  }
  const base = formatModFullPath(mod);
  if (node?.isMountPoint) {
    return base;
  }
  const relative = node?.source ? findFSTreeNodePath(mod.fileTree, node.source.nodeId) : '';
  const tail = relative.length > 0 ? relative : (typeof node?.name === 'string' ? node.name : '');
  return tail.length > 0 ? `${base}/${tail}` : base;
}

/**
 * 【v52/T01】给虚拟视图节点附加三个排序键，返回浅拷贝新数组。
 * 纯函数：不修改入参数组 / 节点 / mods / index，不写 state、不进持久化。
 * 归档视图子树模组来自 collectSubtreeModIds；compat 视图来自 node.mod / ref.modId。
 * 旧夹具若直接把无键节点交给比较器，比较器自动回退名称排序。
 */
export function decorateVirtualNodesForSort(
  nodes: VirtualNode[],
  mods: LocalMod[],
  index: ArchiveIndex | null,
  archiveView: boolean,
): VirtualNode[] {
  const list = Array.isArray(nodes) ? nodes : [];
  const modList = Array.isArray(mods) ? mods : [];
  const modById = new Map<string, LocalMod>();
  for (const mod of modList) {
    if (mod && typeof mod.id === 'string') {
      modById.set(mod.id, mod);
    }
  }

  return list.map((node): VirtualNode => {
    let subtreeIds: string[];
    if (archiveView && index) {
      const archiveNode = typeof node?.archivePath === 'string'
        ? index.byPath.get(node.archivePath) ?? null
        : null;
      subtreeIds = archiveNode ? collectSubtreeModIds(index, archiveNode) : [];
      if (subtreeIds.length === 0 && typeof node?.ref?.modId === 'string' && node.ref.modId !== '__archive__') {
        subtreeIds = [node.ref.modId];
      }
    } else {
      subtreeIds = compatSubtreeModIds(node, modById);
    }

    const subtreeMods: LocalMod[] = [];
    for (const id of subtreeIds) {
      const mod = modById.get(id);
      if (mod) {
        subtreeMods.push(mod);
      }
    }
    const statusRank = subtreeMods.some((mod) => mod.updateStatus === 'outdated') ? 0 : 1;
    let minId = Number.MAX_SAFE_INTEGER;
    for (const mod of subtreeMods) {
      for (const id of Array.isArray(mod.nexusModIds) ? mod.nexusModIds : []) {
        if (Number.isSafeInteger(id) && id > 0 && id < minId) {
          minId = id;
        }
      }
    }
    const folderPath = archiveView
      ? (typeof node?.archivePath === 'string' ? node.archivePath : (node?.name ?? ''))
      : compatFolderPath(node, modById);

    return {
      ...node,
      sortStatusRank: statusRank,
      sortFolderPath: folderPath,
      sortModId: minId,
    };
  });
}

/**
 * 【v52/T03】虚拟视图节点比较器：kindOrder（dir 先）永远是第一关键字。
 * 三模式下分别消费派生键；任一缺键即回退名称排序，保证旧夹具零改动。
 * 调用方用 [...nodes].sort 保持稳定，不改动源数组。
 */
export function compareVirtualNodesBySort(
  a: VirtualNode,
  b: VirtualNode,
  mode: SortMode,
): number {
  const kindOrder = (node: VirtualNode): number => (node?.kind === 'dir' ? 0 : 1);
  const byKind = kindOrder(a) - kindOrder(b);
  if (byKind !== 0) {
    return byKind;
  }
  const byName = compareText(a?.name, b?.name);
  switch (mode) {
    case 'status': {
      const left = a?.sortStatusRank;
      const right = b?.sortStatusRank;
      if (typeof left !== 'number' || typeof right !== 'number') {
        return byName;
      }
      return left - right || byName;
    }
    case 'folder': {
      const left = a?.sortFolderPath;
      const right = b?.sortFolderPath;
      if (typeof left !== 'string' || typeof right !== 'string') {
        return byName;
      }
      return compareText(left, right) || byName;
    }
    case 'modId': {
      const left = a?.sortModId;
      const right = b?.sortModId;
      if (typeof left !== 'number' || typeof right !== 'number'
        || !Number.isFinite(left) || !Number.isFinite(right)) {
        return byName;
      }
      return left - right || byName;
    }
    case 'name':
    default:
      return byName;
  }
}
