/**
 * 【v55/T01】底部批量删除的目标分类纯函数。
 * 数据源唯一：只接收第五套 fmSelectedNodeKeys 的原始 key（refToKey 编码），
 * 绝不读取搜索态第一套 selectedPackIds。
 * - nodeId === null 且 mod 真实存在 → 整包删除（wholeModIds）。
 * - nodeId !== null 且 fsTree.findNode 命中 → 节点删除（nodeRefs）。
 * - 合成归档目录 / 解析失败 / 源已不存在 → skipped（不删，由页面层提示只读）。
 * 纯函数：不改入参、不读 Blob 字节、不碰任何勾选状态。
 */
import type { LocalMod, NodeRef } from '../types/workspace';
import { isArchiveRef } from './archiveTree';
import { findNode } from './fsTree';
import { parseRefKey } from './virtualFS';

/** classifyDeleteTargets 的分类结果。 */
export interface DeleteClassification {
  /** 真实节点删除目标（nodeId !== null 且 findNode 命中）。 */
  nodeRefs: NodeRef[];
  /** 整包删除目标（nodeId === null 且 mod 存在），去重保序。 */
  wholeModIds: string[];
  /** 合成 / 解析失败 / 不存在的跳过数。 */
  skipped: number;
}

/**
 * 把第五套勾选 key 列表分类为「节点删除 / 整包删除 / 跳过」三类。
 * 用 parseRefKey 解码（禁止手写 modId::nodeId 拼接）；整包 id 去重保序。
 */
export function classifyDeleteTargets(keys: string[], mods: LocalMod[]): DeleteClassification {
  const nodeRefs: NodeRef[] = [];
  const wholeModIds: string[] = [];
  let skipped = 0;
  const safeMods = Array.isArray(mods) ? mods : [];
  const byId = new Map<string, LocalMod>();
  for (const mod of safeMods) {
    if (mod && typeof mod.id === 'string' && !byId.has(mod.id)) {
      byId.set(mod.id, mod);
    }
  }
  for (const key of Array.isArray(keys) ? keys : []) {
    const ref = parseRefKey(key);
    if (!ref || isArchiveRef(ref)) {
      skipped += 1;
      continue;
    }
    if (ref.nodeId === null) {
      if (byId.has(ref.modId)) {
        if (!wholeModIds.includes(ref.modId)) {
          wholeModIds.push(ref.modId);
        }
      } else {
        skipped += 1;
      }
      continue;
    }
    const mod = byId.get(ref.modId);
    if (mod && findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], ref.nodeId as string)) {
      nodeRefs.push(ref);
    } else {
      skipped += 1;
    }
  }
  return { nodeRefs, wholeModIds, skipped };
}
