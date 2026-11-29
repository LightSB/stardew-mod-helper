/**
 * 【新增 R66/Q4/Q5】下载页专用「精确前置」解析纯函数。
 * 独立于 requirements.ts（Q3 要求通用解析器一字不动），数据源只用
 * Mod.meta.description（原始 BBCode）的 Requirements 段落。
 * 无副作用、不发请求、不改入参。
 */
import { apiPath } from '../config';
import { PREREQUISITE_DB, type KnownMod } from '../data/prerequisites';
import type { PrecisePrerequisite } from '../types/domain';
import type { NexusGraphqlRequirement } from '../types/nexus';
import { extractRequirements } from './requirements';
import { parseRequirementsTable } from './requirementsTable';

/** 正则元字符转义，供短别名词边界匹配使用。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 严格别名命中：ASCII 短别名（<=4）用词边界匹配，避免 "cp" 误命中 "cpplates"；
 * 中文 / 长别名用 includes。全体转小写比较。
 */
function strictAliasHit(text: string, aliases: string[]): boolean {
  if (typeof text !== 'string' || text.length === 0) {
    return false;
  }
  const lower = text.toLowerCase();
  for (const alias of Array.isArray(aliases) ? aliases : []) {
    if (typeof alias !== 'string' || alias.length === 0) {
      continue;
    }
    const lowered = alias.toLowerCase();
    if (/^[a-z0-9]+$/.test(lowered) && lowered.length <= 4) {
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(lowered)}([^a-z0-9]|$)`);
      if (pattern.test(lower)) {
        return true;
      }
    } else if (lower.includes(lowered)) {
      return true;
    }
  }
  return false;
}

/**
 * 纯函数：从 Mod 原始 BBCode 描述解析精确前置，按 modId 去重保序。
 * - Requirements 内的 N 网 ID → 精确前置（名称优先取知识库，否则 `模组 ${id}`）
 * - Requirements 纯文本严格命中知识库 name/aliases 且 modId 非空 → 补为精确前置
 * - 不无条件注入 SMAPI（Q4）；modId:null 条目跳过（Q5）
 * - 无精确前置返回 []
 */
export function extractPrecisePrerequisites(
  description: string,
  db: readonly KnownMod[] = PREREQUISITE_DB,
): PrecisePrerequisite[] {
  const items = extractRequirements(description);
  const out: PrecisePrerequisite[] = [];
  const seen = new Set<number>();
  const byId = new Map<number, KnownMod>();
  for (const known of db) {
    if (known.modId !== null && known.modId > 0) {
      byId.set(known.modId, known);
    }
  }

  const push = (
    id: number,
    source: PrecisePrerequisite['source'],
    preferredName?: string,
    note?: string,
  ): void => {
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) {
      return;
    }
    seen.add(id);
    const known = byId.get(id);
    const name = preferredName?.trim() ? preferredName.trim() : known?.name ?? `模组 ${id}`;
    const resolvedNote = note?.trim() ? note.trim() : known?.note;
    out.push({
      modId: id,
      name,
      url: apiPath.modPage(id),
      ...(resolvedNote ? { note: resolvedNote } : {}),
      source,
    });
  };

  // 表格行先入列：N 网原文的 Notes 优先于知识库备注；seen 保证后续文本解析不覆盖。
  for (const row of parseRequirementsTable(description)) {
    if (row.modIds.length > 0) {
      for (const id of row.modIds) {
        push(id, 'requirement-id', row.name, row.note);
      }
      continue;
    }
    for (const known of db) {
      if (known.modId === null) {
        continue;
      }
      if (strictAliasHit(row.name, [known.name, ...known.aliases])) {
        push(known.modId, 'knowledge', row.name, row.note);
        break;
      }
    }
  }

  for (const item of items) {
    // ① 段落内明确 N 网 ID
    for (const id of item.modIds) {
      push(id, 'requirement-id');
    }
    // ② 纯文本严格匹配知识库名 / 别名（仅 modId 非空条目）
    for (const known of db) {
      if (known.modId === null) {
        continue;
      }
      if (strictAliasHit(item.text, [known.name, ...known.aliases])) {
        push(known.modId, 'knowledge');
      }
    }
  }
  // ③ SMAPI 无特殊分支：仅文本命中 "smapi" 或 modIds 含 2400 才自然入列
  // ④ 段落外正文从未进入 items → 不当前置
  return out;
}

/** SMAPI 结构化条目的规范展示名（与 N 网名称一致，仅条件命中时使用）。 */
const SMAPI_FULL_NAME = 'SMAPI - Stardew Modding API';

/** GraphQL ID 标量归一化为合法正整数；非法/外链无 ID → null（Q5 不编造 ID）。 */
function normalizeGraphqlModId(value: unknown): number | null {
  const parsed = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * 【v8 需求B】GraphQL Requirements + 描述解析 + tags 合并为精确前置列表。
 * - GraphQL 条目优先入列（source:'graphql'），description 条目按 modId 去重补齐、不覆盖；
 * - 仅当 tags / GraphQL requirements / description 命中 SMAPI 信号时才确保 2400 存在（Q4）；
 * - 无合法数字 modId 的外链条目一律跳过（Q5）；
 * - 纯函数：零网络、零副作用、不改入参。
 */
export function mergePrerequisites(
  graphqlReqs: readonly NexusGraphqlRequirement[],
  descriptionReqs: readonly PrecisePrerequisite[],
  tags: readonly string[],
): PrecisePrerequisite[] {
  const gqlList: readonly NexusGraphqlRequirement[] = Array.isArray(graphqlReqs) ? graphqlReqs : [];
  const descList: readonly PrecisePrerequisite[] = Array.isArray(descriptionReqs) ? descriptionReqs : [];
  const tagList: readonly string[] = Array.isArray(tags) ? tags : [];

  const byId = new Map<number, KnownMod>();
  for (const known of PREREQUISITE_DB) {
    if (known.modId !== null && known.modId > 0) {
      byId.set(known.modId, known);
    }
  }

  const out: PrecisePrerequisite[] = [];
  const seen = new Set<number>();
  const push = (item: PrecisePrerequisite): void => {
    if (seen.has(item.modId)) {
      return;
    }
    seen.add(item.modId);
    out.push(item);
  };

  let smapiSignal = descList.some((item) => item && item.modId === 2400);

  // 1) GraphQL 条目优先：名称 modName 优先，备注 notes 优先，URL 统一用 apiPath.modPage。
  for (const raw of gqlList) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const id = normalizeGraphqlModId(raw.modId);
    if (id === null) {
      continue;
    }
    const modName = typeof raw.modName === 'string' ? raw.modName.trim() : '';
    if (id === 2400 || modName.toLowerCase().includes('smapi')) {
      smapiSignal = true;
    }
    const notes = typeof raw.notes === 'string' ? raw.notes.trim() : '';
    const known = byId.get(id);
    const name = modName || known?.name || `模组 ${id}`;
    const note = notes || known?.note;
    push({
      modId: id,
      name,
      url: apiPath.modPage(id),
      ...(note ? { note } : {}),
      source: 'graphql',
    });
  }

  // 2) 描述解析条目补齐：仅在未被 GraphQL 占用时入列，source 原样保留。
  for (const raw of descList) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const id = raw.modId;
    if (!Number.isSafeInteger(id) || id <= 0) {
      continue;
    }
    push({
      modId: id,
      name: raw.name,
      url: raw.url || apiPath.modPage(id),
      ...(raw.note ? { note: raw.note } : {}),
      source: raw.source,
    });
  }

  // 3) SMAPI 条件注入：无上述任一信号绝不注入（Q4）。
  for (const tag of tagList) {
    if (strictAliasHit(tag, ['smapi'])) {
      smapiSignal = true;
      break;
    }
  }
  if (smapiSignal) {
    const existing = out.find((item) => item.modId === 2400);
    if (existing) {
      existing.name = SMAPI_FULL_NAME;
    } else {
      push({
        modId: 2400,
        name: SMAPI_FULL_NAME,
        url: apiPath.modPage(2400),
        source: 'graphql',
      });
    }
  }

  return out;
}
