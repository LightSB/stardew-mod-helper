/**
 * 【v10 需求B / v11 需求A】中文汉化候选识别与排序的领域纯函数。
 * 零网络、零副作用、不改入参；所有入参均做 Array.isArray / typeof 守卫。
 */
import { CHINESE_TRANSLATION_HINTS, TRANSLATION_NOISE_HINTS } from '../data/chineseKeywords';
import type { GraphqlSearchModNode } from '../types/nexus';

/** 取核心名时按这些分隔符切开，只保留第一段（按出现位置最早者优先）。 */
const CORE_NAME_SEPARATORS: readonly string[] = [' - ', ' – ', '—', ':', '（', '('];

/** 独立版本号 token：v1.2.3 / 1.6 / 1.6 Compatible 等。 */
const VERSION_TOKEN_PATTERN = /\bv?\d+(?:\.\d+)+(?:\s+[a-z]+)?\b/gi;

/**
 * 从模组全名提取搜索用核心名。
 * 规则：trim → 按分隔符取第一段 → 去独立版本号 token → 压缩空白；
 * 结果为空或长度 < 2 时回退原名的 trim 值。
 */
export function extractCoreModName(name: string): string {
  if (typeof name !== 'string') {
    return '';
  }
  const original = name.trim();
  if (original.length === 0) {
    return '';
  }

  let firstIndex = original.length;
  for (const separator of CORE_NAME_SEPARATORS) {
    const index = original.indexOf(separator);
    if (index >= 0 && index < firstIndex) {
      firstIndex = index;
    }
  }
  const firstSegment = firstIndex < original.length ? original.slice(0, firstIndex) : original;
  const cleaned = firstSegment
    .replace(VERSION_TOKEN_PATTERN, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned.length >= 2 ? cleaned : original;
}

/** 安全整数正整数 ID 守卫：GraphQL ID 标量为 string，统一 Number 后校验。 */
function isValidModId(value: unknown): boolean {
  const id = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isSafeInteger(id) && id > 0;
}

/** 只读字符串字段，非法值回退空串，避免拼接时产生 "undefined" 字样。 */
function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 判断 mods 搜索节点是否为「原模组之外的中文汉化模组」。
 * 排除原 modId；拼接 name / author / uploader.name（兼容旧 tagline/username）/ summary 后按精确词表大小写不敏感匹配。
 */
export function isChineseTranslation(mod: GraphqlSearchModNode, originalModId: number): boolean {
  if (mod === null || typeof mod !== 'object' || Array.isArray(mod)) {
    return false;
  }
  if (!isValidModId(mod.modId)) {
    return false;
  }
  if (Number(mod.modId) === originalModId) {
    return false;
  }

  const candidate = mod as Partial<GraphqlSearchModNode>;
  const uploader = candidate.uploader;
  const uploaderObject =
    uploader !== null && typeof uploader === 'object' && !Array.isArray(uploader)
      ? (uploader as { name?: unknown; tagline?: unknown; username?: unknown })
      : {};
  const text = [
    asText(candidate.name),
    asText(candidate.author),
    asText(uploaderObject.name),
    asText(uploaderObject.tagline),
    asText(uploaderObject.username),
    asText(candidate.summary),
  ]
    .join(' ')
    .toLowerCase();

  return CHINESE_TRANSLATION_HINTS.some((hint) => {
    const needle = typeof hint === 'string' ? hint.toLowerCase() : '';
    return needle.length > 0 && text.includes(needle);
  });
}

/** 取更新时间戳：updatedAt 优先，回退 createdAt；解析失败记 0。 */
function timestampOf(mod: GraphqlSearchModNode): number {
  const raw = asText(mod?.updatedAt) || asText(mod?.createdAt);
  return raw.length > 0 ? Date.parse(raw) || 0 : 0;
}

/** 按 updatedAt || createdAt 时间戳降序返回新数组；相等时保持原序，不改入参。 */
export function sortTranslationsByLatest(
  list: readonly GraphqlSearchModNode[],
): GraphqlSearchModNode[] {
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const delta = timestampOf(right.item) - timestampOf(left.item);
      return delta !== 0 ? delta : left.index - right.index;
    })
    .map((entry) => entry.item);
}

/** 返回最新的一条汉化候选；空列表 / 非法入参返回 null。 */
export function pickLatestTranslation(
  list: readonly GraphqlSearchModNode[],
): GraphqlSearchModNode | null {
  return sortTranslationsByLatest(list)[0] ?? null;
}

/* ================================================ v11 需求A：本体汉化优先打分 */

/** 强中文词命中：本体汉化最直接的标识。 */
const SCORE_STRONG_CHINESE = 40;
/** 核心名开头：本体汉化的强结构信号。 */
const SCORE_CORE_PREFIX = 30;
/** 核心名包含（与开头互斥）：附属包常见形态。 */
const SCORE_CORE_CONTAINS = 20;
/** 本体汉化结构：核心名 + 分隔符 + 中文词，且无其他修饰。 */
const SCORE_BODY_STRUCTURE = 25;
/** 补充/附属包噪声词，平坦扣一次（不按命中数叠加）。 */
const SCORE_NOISE_PENALTY = -50;
/** 守卫失败哨兵：非法节点或原模组自身，排序时沉底。 */
const SCORE_INVALID = -1000;

/** CJK 字符判定：CJK 提示词按连续子串匹配，ASCII 提示词按词边界匹配。 */
const CJK_PATTERN = /[\u4e00-\u9fa5]/;

/**
 * 提示词匹配（私有）：text / hint 一律先 toLowerCase。
 * CJK hint 用 includes（"音乐" 与相邻中文连续也能命中）；
 * ASCII hint 把 text 的非 [a-z0-9] 归一化为空格并前后补空格后按词边界匹配，
 * 避免 'ui' 误伤 'Build' / 'Suits' / 'Guide'，'fix' 误伤 'prefix'。
 */
function hasHint(text: string, hint: string): boolean {
  const source = typeof text === 'string' ? text.toLowerCase() : '';
  const needle = typeof hint === 'string' ? hint.toLowerCase() : '';
  if (needle.length === 0) {
    return false;
  }
  if (CJK_PATTERN.test(needle)) {
    return source.includes(needle);
  }
  const normalizedSource = ` ${source.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const normalizedNeedle = needle.replace(/[^a-z0-9]+/g, ' ').trim();
  return normalizedNeedle.length > 0 && normalizedSource.includes(` ${normalizedNeedle} `);
}

/**
 * 给单个汉化候选打分：强中文词 +40（匹配文本含 name 与 uploader.name，权重体系不变）；
 * 核心名开头 +30（否则包含 +20，互斥）；
 * 本体汉化结构 +25；噪声词命中 -50（平坦一次）。每项最多计一次，无时间戳参与。
 * 守卫失败（非法节点 / 非法 modId / 原模组自身）返回 -1000。
 */
export function scoreTranslationCandidate(
  mod: GraphqlSearchModNode,
  coreName: string,
  originalModId: number,
): number {
  if (
    mod === null ||
    typeof mod !== 'object' ||
    Array.isArray(mod) ||
    !isValidModId(mod.modId) ||
    Number(mod.modId) === originalModId
  ) {
    return SCORE_INVALID;
  }

  const candidate = mod as Partial<GraphqlSearchModNode>;
  const name = typeof candidate.name === 'string' ? candidate.name : '';
  const uploader = candidate.uploader;
  const uploaderObject =
    uploader !== null && typeof uploader === 'object' && !Array.isArray(uploader)
      ? (uploader as { name?: unknown; tagline?: unknown; username?: unknown })
      : {};
  const uploaderName = typeof uploaderObject.name === 'string' ? uploaderObject.name : '';
  const nameLower = name.toLowerCase();
  const core = typeof coreName === 'string' ? coreName.trim() : '';
  const coreLower = core.toLowerCase();

  let score = 0;
  // 仅扩展强中文词的匹配文本，打分权重与其余规则保持原样。
  if (CHINESE_TRANSLATION_HINTS.some((hint) => hasHint(`${name} ${uploaderName}`, hint))) {
    score += SCORE_STRONG_CHINESE;
  }

  const startsWithCore = core.length > 0 && nameLower.startsWith(coreLower);
  if (startsWithCore) {
    score += SCORE_CORE_PREFIX;
  } else if (core.length > 0 && nameLower.includes(coreLower)) {
    score += SCORE_CORE_CONTAINS;
  }

  if (core.length > 0) {
    const escapedCore = core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const structure = new RegExp(
      `^\\s*${escapedCore}\\s*(?:[-\\u2013\\u2014:]|\\s)\\s*(?:chinese|中文|汉化|漢化|简体|簡體)(?:\\s+translation)?\\s*$`,
      'i',
    );
    if (structure.test(name)) {
      score += SCORE_BODY_STRUCTURE;
    }
  }

  if (TRANSLATION_NOISE_HINTS.some((hint) => hasHint(name, hint))) {
    score += SCORE_NOISE_PENALTY;
  }
  return score;
}

/**
 * 按相关性降序返回新数组：① 打分降序 → ② updatedAt||createdAt 降序 → ③ 原 index 升序。
 * 非数组返回 []，不改入参；coreName 非字符串按 '' 处理。
 */
export function sortTranslationsByRelevance(
  list: readonly GraphqlSearchModNode[],
  coreName: string,
  originalModId: number,
): GraphqlSearchModNode[] {
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .map((item, index) => ({
      item,
      index,
      score: scoreTranslationCandidate(item, coreName, originalModId),
    }))
    .sort((left, right) => {
      if (left.score !== right.score) {
        return right.score - left.score;
      }
      const delta = timestampOf(right.item) - timestampOf(left.item);
      return delta !== 0 ? delta : left.index - right.index;
    })
    .map((entry) => entry.item);
}

/** 返回相关性最高的一条汉化候选；空列表 / 非法入参返回 null。 */
export function pickBestTranslation(
  list: readonly GraphqlSearchModNode[],
  coreName: string,
  originalModId: number,
): GraphqlSearchModNode | null {
  return sortTranslationsByRelevance(list, coreName, originalModId)[0] ?? null;
}
