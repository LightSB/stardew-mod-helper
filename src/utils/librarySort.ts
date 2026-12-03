/**
 * 本地库统一排序工具：所有模组 / 文件列表固定按名称 A–Z。
 * 纯函数、零副作用；唯一口径为 compareText(localeCompare 'zh-CN')。
 *
 * 历史版本曾提供 name/status/folder/modId 四态轮换、选中置顶与检测状态分支，
 * 本版本已整体下线：不再有排序模式、轮换入口或任何非名称排序键。
 */
import type { LocalMod } from '../types/workspace';
import type { FolderTreeNode } from './folderTree';

/**
 * 文本比较：空值统一排后，避免旧数据缺字段时 localeCompare 抛错。
 * 这是全应用名称排序的唯一口径。
 */
export function compareText(leftValue: string | undefined, rightValue: string | undefined): number {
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

/** 模组卡片比较器：固定按名称 A–Z。 */
export function compareModsBySort(a: LocalMod, b: LocalMod): number {
  return compareText(a?.name, b?.name);
}

/** 树节点比较器：固定按节点名称 A–Z。 */
export function compareNodesBySort(a: FolderTreeNode, b: FolderTreeNode): number {
  return compareText(a?.name, b?.name);
}

/** 虚拟视图节点比较器：目录恒先，其次名称 A–Z。 */
export function compareVirtualNodesBySort(
  a: { kind?: string; name?: string },
  b: { kind?: string; name?: string },
): number {
  const kindOrder = (node: { kind?: string }): number => (node?.kind === 'dir' ? 0 : 1);
  const byKind = kindOrder(a) - kindOrder(b);
  if (byKind !== 0) {
    return byKind;
  }
  return compareText(a?.name, b?.name);
}
