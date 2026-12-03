/**
 * 【v64/BugFix】打包勾选的单一口径：筛选 + 统计 + 打包树构造。
 * 弹窗（PackPanel.collectPackSelection）与执行体（useAppState.packSelected）共用本模块，
 * 杜绝"弹窗看得见、点确认却打不出"的两处过滤口径漂移，并还原用户所见的完整父链。
 */
import type { FSTreeNode, LocalMod } from '../types/workspace';
import { computeStats, findNodeIdPath, type TreeStats } from './fsTree';
import { getFsRoot } from './virtualFS';

/** 一条勾选记录：原模组 + 递归统计 + 可直接喂给 packTreeToZip 的树。 */
export interface PackPlanEntry extends TreeStats {
  mod: LocalMod;
  /**
   * FsRoot 模式：只含"从分类根到被勾选模组根"的祖先链 + 该模组完整子树；
   * 旧库模式：mod.fileTree 原样。wysiwyg 打包下 fileTree[0].name 即 zip 顶层目录名。
   */
  tree: FSTreeNode[];
}

/**
 * 从真实树中裁出通往 targetNodeId 的路径树。
 * 祖先目录只保留通往目标的单一分支，叶子节点保留完整子树（含其下全部文件）：
 * - 保住「前置/功能/美化」父链，wysiwyg 下 zip 路径逐字等于卡片显示路径；
 * - 同一分类下未被勾选的兄弟模组不在路径链上，绝不会被卷入打包。
 * 找不到 targetNodeId 或路径中出现非目录祖先时返回空树。
 */
export function buildAncestorTree(tree: FSTreeNode[], targetNodeId: string): FSTreeNode[] {
  const idPath = findNodeIdPath(tree, targetNodeId);
  if (idPath.length === 0) {
    return [];
  }

  const carve = (nodes: FSTreeNode[], path: string[]): FSTreeNode[] => {
    if (path.length === 0) {
      return [];
    }
    const head = path[0];
    const rest = path.slice(1);
    const node = nodes.find((candidate) => candidate?.nodeId === head);
    if (!node) {
      return [];
    }
    if (rest.length === 0) {
      // 叶子：目标模组根，保留其完整子树（所有后代文件）。
      return [node];
    }
    if (node.kind !== 'dir') {
      return [];
    }
    const children = carve(node.children, rest);
    if (children.length === 0) {
      return [];
    }
    // 祖先：浅拷贝并只保留通往目标的分支，不复制无关兄弟。
    return [{ ...node, children }];
  };

  return carve(tree, idPath);
}

/**
 * 统一筛选 + 统计 + 构造打包树；只返回 fileCount>0 的有效模组。
 * 旧库分支同样用 computeStats 递归判定，文件藏在下级目录也算可打包。
 *
 * @param localMods 全量本地模组（可能含唯一 FsRoot）
 * @param selectedIds 被勾选的模组 id 集合，勾选语义不变
 */
export function buildPackPlan(
  localMods: LocalMod[],
  selectedIds: Set<string>,
): PackPlanEntry[] {
  const fsRoot = getFsRoot(localMods);
  const rootTree = fsRoot && Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [];
  const entries: PackPlanEntry[] = [];

  for (const mod of Array.isArray(localMods) ? localMods : []) {
    if (!mod || !selectedIds.has(mod.id) || mod.role === 'fs-root') {
      continue;
    }
    let tree: FSTreeNode[] = [];
    if (fsRoot) {
      // 索引 fileTree 恒空：按 treeRootId 从唯一真实树裁出含父链的路径树。
      if (typeof mod.treeRootId === 'string') {
        tree = buildAncestorTree(rootTree, mod.treeRootId);
      }
    } else {
      // 无 FsRoot 的旧库：回退 mod.fileTree 原样。
      tree = Array.isArray(mod.fileTree) ? mod.fileTree : [];
    }
    const stats = computeStats(tree);
    if (stats.fileCount > 0) {
      entries.push({ mod, tree, ...stats });
    }
  }
  return entries;
}
