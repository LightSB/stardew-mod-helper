/**
 * 【v23】本地库四态排序：名称 → 状态 → 文件夹 → Nexus ID → 名称。
 * 纯函数，零副作用；所有标签与轮换顺序的唯一来源。
 */
import type { LocalMod, SortMode, VirtualNode } from '../types/workspace';
import { formatModFullPath } from './format';
import type { FolderTreeNode } from './folderTree';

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

/**
 * 【显示口径修正】虚拟视图节点排序比较器：文件树节点没有 updateStatus / nexusId 语义，
 * 所有模式统一按名称排序；文件夹排在文件前（Filza 惯例）。
 * 调用方用 [...nodes].sort 保持稳定，不改动源数组顺序。
 */
export function compareVirtualNodesBySort(
  a: VirtualNode,
  b: VirtualNode,
  mode: SortMode,
): number {
  // 保留 mode 形参，与 compareModsBySort / compareNodesBySort 的调用形态一致。
  void mode;
  const kindOrder = (node: VirtualNode): number => (node?.kind === 'dir' ? 0 : 1);
  return kindOrder(a) - kindOrder(b) || compareText(a?.name, b?.name);
}
