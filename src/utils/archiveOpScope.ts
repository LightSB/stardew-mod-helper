/**
 * 【v60/BugFix】归档视图「合成目录删除/移动」的操作作用域守卫。
 *
 * 背景：归档视图是 sourcePath + fileTree 的只读投影。多个模组的相同路径段会合并进同一个
 * 合成目录；v58 起合成目录可删可移，resolveArchiveNodeRefs 会把合成目录展开为跨模组的真实
 * 节点。若 UI 静默执行该展开，用户勾选一个合成目录就会卷入其它模组的真实内容。
 *
 * 本模块不改变 v58 的展开函数本身（resolveArchiveNodeRefs 仍保留跨 mod 展开能力），
 * 只在「真正执行删除/移动」前提供三件事：
 * 1) resolveArchiveOpRefs：展开 + 当前 fileTree 存在性校验 + 涉及模组枚举；
 * 2) describeArchiveOpScope：把「一个合成目录聚合多个模组」变成可读告警，供二次确认展示；
 * 3) pruneStaleSelectionKeys：找出已失效的第五套勾选 key，供调用方精准清除。
 *
 * 纯函数：不读 Blob、不改入参、不碰任何勾选 state。
 */
import type { LocalMod, NodeRef } from '../types/workspace';
import {
  isArchiveRef,
  resolveArchiveNodeRefs,
  type ArchiveIndex,
} from './archiveTree';
import { findNode } from './fsTree';
import { parseRefKey } from './virtualFS';

/** 单个勾选 ref 的操作解析结果。 */
export interface ArchiveOpResolution {
  /** 当前 fileTree 中真实存在、可安全操作的 ref；合成目录已展开为真实 ref。 */
  refs: NodeRef[];
  /** 涉及到的真实模组 id（非合成）去重保序；整包 ref 也记入。 */
  modIds: string[];
  /** 没有任何可操作目标。 */
  invalid: boolean;
  /** invalid 为 true 时的中文原因；可操作时为空串。 */
  reason: string;
}

const INVALID_PARSE = '无法识别的勾选项目';
const INVALID_ARCHIVE = '归档目录已不存在或为空';
const INVALID_ARCHIVE_STALE = '该目录内容已失效（可能已被移动或删除）';
const INVALID_MOD = '所属模组已不存在';
const INVALID_NODE = '文件或文件夹已失效（可能已被移动或删除）';

/**
 * 解析单个 ref 到「当前真实可操作节点」。
 * 非合成 ref 原样保留（整包 nodeId=null 也保留），但会做模组与节点存在性校验。
 */
export function resolveArchiveOpRefs(
  index: ArchiveIndex | null | undefined,
  mods: LocalMod[],
  ref: NodeRef | null | undefined,
): ArchiveOpResolution {
  const empty: ArchiveOpResolution = { refs: [], modIds: [], invalid: true, reason: INVALID_PARSE };
  if (!ref || typeof ref.modId !== 'string') {
    return empty;
  }
  const byId = new Map<string, LocalMod>();
  for (const mod of Array.isArray(mods) ? mods : []) {
    if (mod && typeof mod.id === 'string' && !byId.has(mod.id)) {
      byId.set(mod.id, mod);
    }
  }
  const exists = (item: NodeRef): boolean => {
    const mod = byId.get(item.modId);
    if (!mod) {
      return false;
    }
    if (item.nodeId === null) {
      return true;
    }
    return typeof item.nodeId === 'string'
      && findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], item.nodeId) !== null;
  };

  if (isArchiveRef(ref)) {
    const expanded = resolveArchiveNodeRefs(index, ref);
    if (expanded.length === 0) {
      return { refs: [], modIds: [], invalid: true, reason: INVALID_ARCHIVE };
    }
    const valid = expanded.filter(exists);
    if (valid.length === 0) {
      return { refs: [], modIds: [], invalid: true, reason: INVALID_ARCHIVE_STALE };
    }
    const modIds: string[] = [];
    for (const item of valid) {
      if (!modIds.includes(item.modId)) {
        modIds.push(item.modId);
      }
    }
    return { refs: valid, modIds, invalid: false, reason: '' };
  }

  if (!exists(ref)) {
    const mod = byId.get(ref.modId);
    const reason = !mod ? INVALID_MOD : INVALID_NODE;
    return { refs: [], modIds: [], invalid: true, reason };
  }
  return { refs: [ref], modIds: [ref.modId], invalid: false, reason: '' };
}

/** 合成目录的二次确认告警。 */
export interface ArchiveOpScopeWarning {
  /** 触发告警的原始 ref。 */
  ref: NodeRef;
  /** 该合成目录涉及的全部真实模组 id。 */
  modIds: string[];
  /** 该合成目录展开后的真实可操作 ref。 */
  refs: NodeRef[];
  /** 可直接塞进 window.confirm 的中文说明。 */
  message: string;
}

/**
 * 枚举本次勾选里「一个合成目录聚合多个模组」的歧义项。
 * 只有 modIds.length > 1 才告警；唯一解析的合成目录静默按既有口径执行。
 */
export function describeArchiveOpScope(
  keys: string[],
  mods: LocalMod[],
  index: ArchiveIndex | null | undefined,
): ArchiveOpScopeWarning[] {
  const warnings: ArchiveOpScopeWarning[] = [];
  const byId = new Map<string, LocalMod>();
  for (const mod of Array.isArray(mods) ? mods : []) {
    if (mod && typeof mod.id === 'string' && !byId.has(mod.id)) {
      byId.set(mod.id, mod);
    }
  }
  for (const key of Array.isArray(keys) ? keys : []) {
    const ref = parseRefKey(key);
    if (!ref || !isArchiveRef(ref)) {
      continue;
    }
    const resolved = resolveArchiveOpRefs(index, mods, ref);
    if (resolved.invalid || resolved.modIds.length <= 1) {
      continue;
    }
    const names = resolved.modIds.map((id) => byId.get(id)?.name || id);
    // 【v60/BugFix 第2轮 / P1-2】逐项列明将被操作的真实内容（模组名 + 真实节点名），
    // 让用户明确知道"哪些自己没直接勾选的真实文件/文件夹会被卷入"，而不是只看到模组名。
    const realDetails = resolved.refs.map((item) => {
      const mod = byId.get(item.modId);
      const node = item.nodeId && mod
        ? findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], item.nodeId)
        : null;
      return `${mod?.name || item.modId}：${node?.name ?? '整个模组'}`;
    });
    const detailText = realDetails.length > 0 ? `具体为 ${realDetails.join('、')}。` : '';
    const segments = typeof ref.nodeId === 'string'
      ? ref.nodeId.split('/').filter((segment) => segment.length > 0)
      : [];
    const displayName = segments.length > 0 ? segments[segments.length - 1] : '归档目录';
    warnings.push({
      ref,
      modIds: resolved.modIds,
      refs: resolved.refs,
      message: `归档目录「${displayName}」聚合了 ${resolved.modIds.length} 个模组的内容（${names.join('、')}），共 ${resolved.refs.length} 项。${detailText}继续将同时操作这些真实内容；若只需处理其中一个，请取消后打开目录单独勾选。`,
    });
  }
  return warnings;
}

/**
 * 返回已经无法操作的第五套勾选 key（精准剔除用）。
 * 解析失败、模组消失、节点消失、归档路径消失全部视为 stale。
 */
export function pruneStaleSelectionKeys(
  keys: string[],
  mods: LocalMod[],
  index: ArchiveIndex | null | undefined,
): string[] {
  const stale: string[] = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    const ref = parseRefKey(key);
    if (!ref || resolveArchiveOpRefs(index, mods, ref).invalid) {
      stale.push(key);
    }
  }
  return stale;
}

/**
 * 【v60/BugFix 第2轮 / P1-1】列出"当前不可见层"的残留勾选 key。
 *
 * 与 pruneStaleSelectionKeys 的正交点：后者校验"节点是否还存在"（导航不改变 fileTree，
 * 因此识别不出跨导航残留）；本函数校验"勾选是否属于当前可见层"，与节点存在性无关。
 * 页面据此在确认框显式列出残留项并拒绝将其纳入操作，杜绝静默卷入。
 * 纯函数：不读 Blob、不改入参、不碰勾选 state。
 */
export function describeHiddenSelectionScope(
  allKeys: string[],
  visibleKeys: ReadonlySet<string>,
): string[] {
  const hidden: string[] = [];
  const seen = new Set<string>();
  for (const key of Array.isArray(allKeys) ? allKeys : []) {
    if (typeof key !== 'string' || key.length === 0 || seen.has(key) || visibleKeys.has(key)) {
      continue;
    }
    seen.add(key);
    hidden.push(key);
  }
  return hidden;
}
