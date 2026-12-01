/**
 * 【v53/T04】行内移除 eligibility 纯函数：只有真实文件夹行可移除所在模组。
 * 合成目录（sourcePath 投影）可能横跨多个 LocalMod，没有唯一 modId，一律只读；
 * 归档根哨兵 __archive__ 同样禁止，文件行不响应（既有菜单删除入口负责）。
 */
import { ARCHIVE_MOD_ID } from './archiveTree';
import type { VirtualNode } from '../types/workspace';

export function canRemoveModByRow(node: VirtualNode): boolean {
  if (node === null || node === undefined || node.kind !== 'dir') {
    return false;
  }
  if (node.isSynthetic === true) {
    return false;
  }
  const modId = node.ref?.modId;
  return typeof modId === 'string' && modId.length > 0 && modId !== ARCHIVE_MOD_ID;
}
