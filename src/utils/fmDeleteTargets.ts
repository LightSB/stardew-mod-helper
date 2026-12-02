/**
 * 【v55/T01 · v58/T02 · v60/BugFix】底部批量删除的目标分类纯函数。
 * 数据源唯一：只接收第五套 fmSelectedNodeKeys 的原始 key（refToKey 编码），
 * 绝不读取搜索态第一套 selectedPackIds。
 * - nodeId === null 且 mod 真实存在 → 整包删除（wholeModIds）。
 * - nodeId !== null 且 fsTree.findNode 命中 → 节点删除（nodeRefs）。
 * - 合成归档目录 → 【v58】经 resolveArchiveNodeRefs 展开为其 archivePath 前缀下、
 *   横跨所有 mod 的真实 FSTreeNode ref（祖先抑制 + 去重）；展开为空才 skipped。
 * - 解析失败 / 源已不存在 → skipped。
 * 【v58/Q7】clearedKeys 记录本次真正可删的原始勾选 key；删除成功后只清这些，
 * skipped 项保留（修复"连跳过未删的一起清掉"问题）。
 * 【v60/BugFix 第2轮/P0-2】第 4 参数 allowedKeys 传入"当前可见层"白名单后，
 * 不在白名单的残留勾选一律 skipped，绝不作为有效删除目标（防止误删当前不可见内容）；
 * 不传时保持旧签名口径零变化，兼容既有纯函数单测。
 * 纯函数：不改入参、不读 Blob 字节、不碰任何勾选状态。
 */
import type { LocalMod, NodeRef } from '../types/workspace';
import type { ArchiveIndex } from './archiveTree';
import { isArchiveRef } from './archiveTree';
import { resolveArchiveOpRefs } from './archiveOpScope';
import { findNode } from './fsTree';
import { parseRefKey } from './virtualFS';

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
  archiveIndex?: ArchiveIndex | null,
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
    const mod = byId.get(ref.modId);
    if (!mod || !findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], ref.nodeId)) {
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
    if (isArchiveRef(ref)) {
      // 【v58/T02】合成目录展开为跨 mod 的真实 ref；【v60】展开后先按当前 fileTree 校验，
      // 全失效时给出可读原因，不再只靠统一 skipped 计数糊弄用户。
      const resolved = resolveArchiveOpRefs(archiveIndex, safeMods, ref);
      if (resolved.invalid) {
        skipped += 1;
        skippedDetails.push(resolved.reason);
        continue;
      }
      let anyValid = false;
      for (const realRef of resolved.refs) {
        if (pushNodeRef(realRef)) {
          anyValid = true;
        }
      }
      if (anyValid) {
        pushClearedKey(key);
      } else {
        skipped += 1;
        skippedDetails.push('该目录内容已失效（可能已被移动或删除）');
      }
      continue;
    }
    if (ref.nodeId === null) {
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
      skippedDetails.push(resolveArchiveOpRefs(archiveIndex, safeMods, ref).reason);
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
