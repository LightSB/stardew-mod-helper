/**
 * 【v55/T01 · v58/T02 · v60/BugFix】底部批量删除的目标分类纯函数。
 * 数据源唯一：只接收第五套 fmSelectedNodeKeys 的原始 key（refToKey 编码），
 * 绝不读取搜索态第一套 selectedPackIds。
 * - nodeId === null 且 mod 真实存在 → 整包删除（wholeModIds）。
 * - nodeId !== null 且 fsTree.findNode 命中 → 节点删除（nodeRefs）。
 * - 合成归档目录（历史会话残留）→ 【v61/T03】一律 skipped，不再跨模组展开；
 * - 解析失败 / 源已不存在 → skipped。
 * 【v58/Q7】clearedKeys 记录本次真正可删的原始勾选 key；删除成功后只清这些，
 * skipped 项保留（修复"连跳过未删的一起清掉"问题）。
 * 【v60/BugFix 第2轮/P0-2】第 4 参数 allowedKeys 传入"当前可见层"白名单后，
 * 不在白名单的残留勾选一律 skipped，绝不作为有效删除目标（防止误删当前不可见内容）；
 * 不传时保持旧签名口径零变化，兼容既有纯函数单测。
 * 纯函数：不改入参、不读 Blob 字节、不碰任何勾选状态。
 */
import { FS_ROOT_ID } from '../config';
import type { LocalMod, NodeRef } from '../types/workspace';
import { findNode } from './fsTree';
import { getFsRoot, parseRefKey } from './virtualFS';

/** 【v61/T03】历史归档哨兵仅用于识别失效勾选，不再参与任何展开/写入。 */
const LEGACY_ARCHIVE_MOD_ID = '__archive__';

/** classifyDeleteTargets 的分类结果。 */
export interface DeleteClassification {
  /** 真实节点删除目标（nodeId !== null 且 findNode 命中），全局去重保序。 */
  nodeRefs: NodeRef[];
  /** 整包删除目标（nodeId === null 且 mod 存在），去重保序。 */
  wholeModIds: string[];
  /** 合成展开为空 / 解析失败 / 不存在的跳过数。 */
  skipped: number;
  /** 【v58/Q7】成功分类（即可删）的原始勾选 key；供页面精确清勾选，skipped 保留。 */
  clearedKeys?: string[];
  /** 【v60/BugFix】每个 skipped 项的可读原因，与 skipped 计数同序；避免只弹统一提示。 */
  skippedDetails?: string[];
}

/**
 * 把第五套勾选 key 列表分类为「节点删除 / 整包删除 / 跳过」三类。
 * 用 parseRefKey 解码（禁止手写 modId::nodeId 拼接）；两类目标均去重保序。
 * 第三参数 archiveIndex 可选：不传时合成 ref 仍按旧口径 skipped（兼容旧单测签名）。
 */
export function classifyDeleteTargets(
  keys: string[],
  mods: LocalMod[],
  _archiveIndex?: unknown,
  allowedKeys?: ReadonlySet<string>,
): DeleteClassification {
  const nodeRefs: NodeRef[] = [];
  const nodeSeen = new Set<string>();
  const wholeModIds: string[] = [];
  const wholeSeen = new Set<string>();
  const clearedKeys: string[] = [];
  const clearedSeen = new Set<string>();
  const skippedDetails: string[] = [];
  let skipped = 0;

  const safeMods = Array.isArray(mods) ? mods : [];
  const byId = new Map<string, LocalMod>();
  for (const mod of safeMods) {
    if (mod && typeof mod.id === 'string' && !byId.has(mod.id)) {
      byId.set(mod.id, mod);
    }
  }
  // 【v64/T04】索引记录 fileTree 恒空：真实节点一律在唯一 FsRoot 树里按 nodeId 校验。
  const fsRoot = getFsRoot(safeMods);

  /** 记录成功删除的原始勾选 key（去重保序），供 Q7 精确清勾选。 */
  const pushClearedKey = (key: string): void => {
    if (clearedSeen.has(key)) {
      return;
    }
    clearedSeen.add(key);
    clearedKeys.push(key);
  };

  /** 真实节点 ref 的存在性与去重校验；命中则入列并返回 true。 */
  const pushNodeRef = (ref: NodeRef): boolean => {
    if (ref.nodeId === null || typeof ref.nodeId !== 'string') {
      return false;
    }
    const legacyTree = Array.isArray(byId.get(ref.modId)?.fileTree) ? byId.get(ref.modId)!.fileTree : [];
    const rootTree = fsRoot ? (Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : []) : [];
    if (!byId.has(ref.modId)) {
      return false;
    }
    if (!findNode(rootTree, ref.nodeId) && !findNode(legacyTree, ref.nodeId)) {
      return false;
    }
    const dedupeKey = `${ref.modId}::${ref.nodeId}`;
    if (nodeSeen.has(dedupeKey)) {
      return true;
    }
    nodeSeen.add(dedupeKey);
    nodeRefs.push(ref);
    return true;
  };

  for (const key of Array.isArray(keys) ? keys : []) {
    // 【v60/BugFix 第2轮/P0-2】作用域严格限定当前可见层：
    // 跨导航残留 / 其它层的 ref 即使"节点还存在"，也不得判为有效删除目标。
    if (allowedKeys && !allowedKeys.has(key)) {
      skipped += 1;
      skippedDetails.push('该勾选不在当前目录，未纳入本次删除');
      continue;
    }
    const ref = parseRefKey(key);
    if (!ref) {
      skipped += 1;
      skippedDetails.push('无法识别的勾选项目');
      continue;
    }
    if (ref.modId === LEGACY_ARCHIVE_MOD_ID) {
      // 【v61/T03】归档投影已下线：历史合成 ref 无法映射到真实节点，按失效项跳过。
      skipped += 1;
      skippedDetails.push('归档目录已失效（已下线），请重新打开目录勾选真实文件');
      continue;
    }
    if (ref.nodeId === null) {
      // 【v64/T04】FsRoot 是唯一真实树容器，绝不能作为"整包"被删掉。
      if (ref.modId === FS_ROOT_ID || byId.get(ref.modId)?.role === 'fs-root') {
        skipped += 1;
        skippedDetails.push('唯一文件树容器不可整体删除');
        continue;
      }
      if (byId.has(ref.modId)) {
        if (!wholeSeen.has(ref.modId)) {
          wholeSeen.add(ref.modId);
          wholeModIds.push(ref.modId);
        }
        pushClearedKey(key);
      } else {
        skipped += 1;
        skippedDetails.push('所属模组已不存在');
      }
      continue;
    }
    if (pushNodeRef(ref)) {
      pushClearedKey(key);
    } else {
      skipped += 1;
      skippedDetails.push('文件或文件夹已失效（可能已被移动或删除）');
    }
  }
  // 【v60】只有真的出现 skipped 时才带详情字段，保持旧调用方 toEqual 的形状零变化。
  return {
    nodeRefs,
    wholeModIds,
    skipped,
    clearedKeys,
    ...(skippedDetails.length > 0 ? { skippedDetails } : {}),
  };
}
