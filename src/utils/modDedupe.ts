/**
 * 【v34/R4】重复导入按最新版本去重的纯函数集合。
 * 零副作用、零 IO：只做 key 归并、版本比较与结果分析，调用方负责 IndexedDB 与 dispatch。
 * 与勾选 / 检测 / 打包命名空间完全隔离，不触碰任何 AppState。
 */
import type { DedupeKind, DedupeLogEntry, ModRef } from '../types/dedupeLog';
import type { LocalMod } from '../types/workspace';
import { isRealMod } from '../types/workspace';
import { makeNodeId } from './fsTree';

// 【v44】analyzeModDedupe 保留备用（不再被导入管线调用）；本文件新增只产日志的 classifyDedupe。

/** 去重分析的完整结果：合并后的库 + 被替换旧模组 + 实际变化清单。 */
export interface ModDedupeResult {
  /** 合并后可直接写入 state / IndexedDB 的模组数组 */
  mods: LocalMod[];
  /** 被新数据替换掉的旧模组（需由调用方 deleteMod） */
  replaced: LocalMod[];
  /** 实际进入库的新模组（新增或更新，需由调用方 saveMod） */
  changed: LocalMod[];
  /** changed 的长度，供 resultText 使用 */
  changedCount: number;
  /** 旧版本被严格更高版本替换的数量（用于「已更新」toast） */
  upgradedCount: number;
}

/**
 * 版本号比较：支持 "1.2.3"、"2.0"、"1.3-28434"、"1.19.0" 等。
 * 以 . - _ + 分段；纯数字段按数值比较（去前导零，避免超长数字溢出），
 * 数字段优先于非数字段（1.2 > 1.2b）；非数字段用不区分大小写的字典序；
 * 缺段按 "0" 处理；空版本视为最低。
 * 返回 -1 / 0 / 1。
 */
export function compareModVersions(left: string | undefined, right: string | undefined): number {
  const a = typeof left === 'string' ? left.trim() : '';
  const b = typeof right === 'string' ? right.trim() : '';
  if (a.length === 0 && b.length === 0) {
    return 0;
  }
  if (a.length === 0) {
    return -1;
  }
  if (b.length === 0) {
    return 1;
  }
  const leftParts = a.split(/[.\-_+]/).filter((part) => part.length > 0);
  const rightParts = b.split(/[.\-_+]/).filter((part) => part.length > 0);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const x = leftParts[index] ?? '0';
    const y = rightParts[index] ?? '0';
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) {
      const normalizedX = x.replace(/^0+/, '') || '0';
      const normalizedY = y.replace(/^0+/, '') || '0';
      if (normalizedX.length !== normalizedY.length) {
        return normalizedX.length > normalizedY.length ? 1 : -1;
      }
      if (normalizedX !== normalizedY) {
        return normalizedX > normalizedY ? 1 : -1;
      }
      continue;
    }
    if (xNumeric !== yNumeric) {
      return xNumeric ? 1 : -1;
    }
    const byText = x.localeCompare(y, 'en', { sensitivity: 'base' });
    if (byText !== 0) {
      return byText > 0 ? 1 : -1;
    }
  }
  return 0;
}

/**
 * 去重 key：uniqueId 非空优先（大小写/首尾空格归一）；
 * 否则用规范化的 rootFolder 末段（与 sanitizeFileName 同口径：去非法字符、压缩空白、忽略大小写）。
 * 两者都不可用时用本地 id 兜底，保证绝不把不同模组误合并。
 */
export function getModDedupeKey(mod: LocalMod): string {
  const uniqueId = typeof mod?.uniqueId === 'string' ? mod.uniqueId.trim() : '';
  if (uniqueId.length > 0) {
    return `uid:${uniqueId.toLowerCase()}`;
  }
  const raw = typeof mod?.rootFolder === 'string' && mod.rootFolder.trim().length > 0
    ? mod.rootFolder
    : (typeof mod?.name === 'string' ? mod.name : '');
  const segments = raw.split('/').map((part) => part.trim()).filter((part) => part.length > 0);
  const leaf = segments[segments.length - 1] ?? '';
  const cleaned = leaf
    .replace(/[<>:"/\\|?*\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
    .trim()
    .toLowerCase();
  return `folder:${cleaned.length > 0 ? cleaned : `id:${mod?.id ?? ''}`}`;
}

/**
 * 合并分析：以 existing 为基底就地替换；incoming 内部同 key 先取版本最大的 winner；
 * 版本相同保留后导入的（新数据）。未命中 existing 的 winner 追加到末尾。
 * 只处理与 incoming 相关的 key，不主动清理 existing 内部既有的历史重复。
 */
export function analyzeModDedupe(
  existing: readonly LocalMod[],
  incoming: readonly LocalMod[],
): ModDedupeResult {
  const existingList = Array.isArray(existing) ? existing : [];
  const incomingList = Array.isArray(incoming) ? incoming : [];

  // incoming 内同 key 先收敛为一个 winner；>= 表示版本相同时保留后导入者。
  const winnerByKey = new Map<string, LocalMod>();
  for (const mod of incomingList) {
    const key = getModDedupeKey(mod);
    const previous = winnerByKey.get(key);
    if (previous === undefined || compareModVersions(mod.version, previous.version) >= 0) {
      winnerByKey.set(key, mod);
    }
  }

  const mods: LocalMod[] = [];
  const replaced: LocalMod[] = [];
  const changed: LocalMod[] = [];
  let upgradedCount = 0;
  const handledKeys = new Set<string>();

  for (const old of existingList) {
    const key = getModDedupeKey(old);
    const winner = winnerByKey.get(key);
    if (winner === undefined) {
      // 与本次导入无关的历史数据一律原样保留（含其内部重复）。
      mods.push(old);
      continue;
    }
    // 同 key 的旧模组全部下架，只留一个 winner；放在原位置以稳定库顺序。
    if (!handledKeys.has(key)) {
      mods.push(winner);
      changed.push(winner);
      handledKeys.add(key);
      if (compareModVersions(winner.version, old.version) > 0) {
        upgradedCount += 1;
      }
    }
    replaced.push(old);
  }

  for (const [key, winner] of winnerByKey) {
    if (handledKeys.has(key)) {
      continue;
    }
    mods.push(winner);
    changed.push(winner);
    handledKeys.add(key);
  }

  return {
    mods,
    replaced,
    changed,
    changedCount: changed.length,
    upgradedCount,
  };
}

/** 便捷 API：只要合并后的库数组（签名保持纯函数、易测）。 */
export function dedupeModsByNewestVersion(
  existing: readonly LocalMod[],
  incoming: readonly LocalMod[],
): LocalMod[] {
  return analyzeModDedupe(existing, incoming).mods;
}

/* ==================== 【v44】重复日志（只产出，不改库） ==================== */

/** 重复日志路径口径：`${zipName}!${groupPath}${rootFolder}/${relativePath}`。 */
export function modLogPath(mod: LocalMod, zipName: string): string {
  const root = [typeof mod.groupPath === 'string' ? mod.groupPath : '', mod.rootFolder]
    .filter((segment) => segment.length > 0)
    .join('/');
  const relative = typeof mod.manifestFoundPath === 'string' && mod.manifestFoundPath.length > 0
    ? mod.manifestFoundPath
    : 'manifest.json';
  return `${zipName}!${root}${root.length > 0 ? '/' : ''}${relative}`;
}

function toModRef(mod: LocalMod, zipName: string): ModRef {
  const ref: ModRef = {
    name: String(mod.displayName ?? mod.name ?? ''),
    version: String(mod.version ?? ''),
    path: modLogPath(mod, zipName),
  };
  if (typeof mod.uniqueId === 'string' && mod.uniqueId.length > 0) {
    ref.uniqueId = mod.uniqueId;
  }
  return ref;
}

/**
 * 【v44】重复分类：只产出日志，绝不改库、不删除任何条目。
 * 普通文件夹（isPlainFolder=true）无 uniqueId、不计入去重统计，全部排除。
 */
export function classifyDedupe(
  existing: readonly LocalMod[],
  incoming: readonly LocalMod[],
  zipName: string,
): DedupeLogEntry[] {
  const existingReal = (Array.isArray(existing) ? existing : []).filter(isRealMod);
  const incomingReal = (Array.isArray(incoming) ? incoming : []).filter(isRealMod);
  const entries: DedupeLogEntry[] = [];
  const batchId = makeNodeId();
  const timestamp = new Date().toISOString();
  const seenPairs = new Set<string>();

  const push = (
    kind: DedupeKind,
    incomingMod: LocalMod,
    existingMod: LocalMod,
    hint: string,
    existingZipName = '本地库',
  ): void => {
    const pairKey = `${kind}:${incomingMod.id}:${existingMod.id}`;
    if (seenPairs.has(pairKey)) {
      return;
    }
    seenPairs.add(pairKey);
    entries.push({
      kind,
      batchId,
      timestamp,
      incoming: toModRef(incomingMod, zipName),
      existing: toModRef(existingMod, existingZipName),
      hint,
    });
  };

  // ① 本批次 × 库内已有：uniqueId 优先，退化到文件夹 key；版本更高时归类为 newerVersion。
  for (const incomingMod of incomingReal) {
    const uid = typeof incomingMod.uniqueId === 'string' ? incomingMod.uniqueId.trim().toLowerCase() : '';
    const sameUid = uid.length > 0
      ? existingReal.filter((mod) =>
          typeof mod.uniqueId === 'string' && mod.uniqueId.trim().toLowerCase() === uid)
      : [];
    const key = getModDedupeKey(incomingMod);
    const sameFolder = existingReal.filter((mod) => getModDedupeKey(mod) === key);
    const matched = sameUid.length > 0 ? sameUid : sameFolder;
    for (const existingMod of matched) {
      const kind: DedupeKind = compareModVersions(incomingMod.version, existingMod.version) > 0
        ? 'newerVersion'
        : (sameUid.length > 0 ? 'uid' : 'folderKey');
      const hint = kind === 'newerVersion'
        ? `同一模组存在不同版本：库内 v${existingMod.version || '—'}，新导入 v${incomingMod.version || '—'}；两份均已保留。`
        : (sameUid.length > 0
          ? '库内已有相同 UniqueID 的模组；两份均已保留。'
          : '库内已有相同文件夹的模组；两份均已保留。');
      push(kind, incomingMod, existingMod, hint);
    }
  }

  // ② 本批次内部同 key：同文件夹多版本并存，逐处记录。
  const seenIncoming = new Map<string, LocalMod>();
  for (const incomingMod of incomingReal) {
    const key = getModDedupeKey(incomingMod);
    const previous = seenIncoming.get(key);
    if (previous) {
      push('sameName', incomingMod, previous,
        `本批次内存在同名 / 同文件夹条目：先导入 v${previous.version || '—'}，后导入 v${incomingMod.version || '—'}；两份均已保留。`,
        zipName);
    } else {
      seenIncoming.set(key, incomingMod);
    }
  }

  return entries;
}
