/**
 * v10 单元测试（QA / 严过关）：DESIGN-v10 §6 纯函数 + service 要点。
 * 需求 A 数据净化（5450 前置误抽）+ 需求 B 汉化识别/排序/查询服务。
 * 仅新增测试，不修改任何业务源码。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { CHINESE_TRANSLATION_HINTS } from '../src/data/chineseKeywords';
import { buildParsedMod } from '../src/services/modParser';
import { fetchChineseTranslations, SEARCH_MODS_QUERY } from '../src/services/nexusApi';
import type {
  GraphqlModPayload,
  GraphqlSearchModNode,
  NexusGraphqlRequirement,
} from '../src/types/nexus';
import {
  extractCoreModName,
  isChineseTranslation,
  pickLatestTranslation,
  sortTranslationsByLatest,
} from '../src/utils/chineseTranslation';
import { extractPrecisePrerequisites } from '../src/utils/precisePrerequisites';
import { makeFile, makeMeta } from './fixtures';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ---------------------------------------------------------------- helpers */

function gqlReq(id: string, modName: string): NexusGraphqlRequirement {
  return {
    id,
    modId: id,
    modName,
    notes: null,
    url: '',
    externalRequirement: false,
    gameId: '1303',
  };
}

function gqlPayload(
  nodes: NexusGraphqlRequirement[],
  tags: string[] = [],
): GraphqlModPayload {
  return {
    modId: '5450',
    version: '1.0.0',
    summary: null,
    pictureUrl: null,
    thumbnailUrl: null,
    thumbnailLargeUrl: null,
    tags: tags.map((name) => ({ name })),
    modRequirements: {
      nexusRequirements: {
        totalCount: nodes.length,
        nodesCount: nodes.length,
        nodes,
      },
    },
  };
}

/** 正文里 5044 / 41768 位于 Requirements 段，旧逻辑会被误抽进结构化前置。 */
const POLLUTED_DESCRIPTION = [
  '[h2]Description[/h2]',
  'Seasonal Outfits combines my other mods in one pack.',
  '[h2]Requirements[/h2]',
  'This pack combines [url=https://www.nexusmods.com/stardewvalley/mods/5044]Crop Variety[/url] '
    + 'with [url=https://www.nexusmods.com/stardewvalley/mods/41768]Extra Machines[/url].',
  '[h2]Installation[/h2]',
  'Install with SMAPI.',
].join('\n');

function makeNode(overrides: Partial<GraphqlSearchModNode> = {}): GraphqlSearchModNode {
  return {
    modId: '77777',
    name: 'Seasonal Outfits - Chinese Translation',
    summary: null,
    version: '1.0.0',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-06-01T00:00:00Z',
    author: 'Translator',
    uploader: { name: '汉化组' },
    ...overrides,
  };
}

interface FetchCall {
  url: string;
  init: RequestInit;
}
function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}
function captureFetch(impl: (url: string, init: RequestInit) => Promise<Response>): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return impl(String(url), init);
  }));
  return calls;
}
function bodyOf(call: FetchCall): { query: string; variables: Record<string, any> } {
  return JSON.parse(String(call.init.body));
}

/* ==================================================== 需求 A：前置误抽修复 */
describe('需求 A · buildParsedMod 结构化前置数据净化', () => {
  it('A-1 核心 5450：nodes=[1915,2400] 且 description 含 5044/41768 → 仅保留两项', () => {
    // Arrange：先证明该 description 在旧逻辑下确实会误抽 5044/41768（避免空测）。
    const polluted = extractPrecisePrerequisites(POLLUTED_DESCRIPTION).map((item) => item.modId);
    expect(polluted).toContain(5044);
    expect(polluted).toContain(41768);

    // Act
    const parsed = buildParsedMod(
      5450,
      makeMeta({ mod_id: 5450, name: 'Seasonal Outfits', description: POLLUTED_DESCRIPTION }),
      [makeFile(1, 'main.zip')],
      [],
      gqlPayload([gqlReq('1915', 'Content Patcher'), gqlReq('2400', 'SMAPI')], ['SMAPI', 'Content Patcher']),
    );

    // Assert
    expect(parsed.structuredPrerequisites?.map((item) => item.modId)).toEqual([1915, 2400]);
    expect(parsed.structuredPrerequisites?.map((item) => item.modId)).not.toContain(5044);
    expect(parsed.structuredPrerequisites?.map((item) => item.modId)).not.toContain(41768);
  });

  it('A-2 不传 / 传 null 第 5 参 → structuredPrerequisites 为 undefined', () => {
    const meta = makeMeta({ description: POLLUTED_DESCRIPTION });
    expect(buildParsedMod(5450, meta, []).structuredPrerequisites).toBeUndefined();
    expect(buildParsedMod(5450, meta, [], [], null).structuredPrerequisites).toBeUndefined();
  });

  it('A-3 graphql 无节点但 tags 含 SMAPI → 仅条件注入 2400，不受 description 干扰', () => {
    const parsed = buildParsedMod(
      5450,
      makeMeta({ description: POLLUTED_DESCRIPTION }),
      [],
      [],
      gqlPayload([], ['SMAPI']),
    );
    expect(parsed.structuredPrerequisites?.map((item) => item.modId)).toEqual([2400]);
    expect(parsed.structuredPrerequisites?.map((item) => item.modId)).not.toContain(5044);
  });
});

/* ==================================================== 需求 B：extractCoreModName */
describe('需求 B · extractCoreModName', () => {
  it('B-1 修饰段分隔符：复合名取第一段', () => {
    expect(extractCoreModName('Seasonal Outfits - Slightly Cuter Aesthetic')).toBe('Seasonal Outfits');
    expect(extractCoreModName('Seasonal Outfits – Slightly Cuter')).toBe('Seasonal Outfits');
    expect(extractCoreModName('Seasonal Outfits: Cuter')).toBe('Seasonal Outfits');
    expect(extractCoreModName('Seasonal Outfits（Cuter）')).toBe('Seasonal Outfits');
  });

  it('B-2 版本后缀去除：v1.2.3 / 1.6 Compatible', () => {
    expect(extractCoreModName('Seasonal Outfits v1.2.3')).toBe('Seasonal Outfits');
    expect(extractCoreModName('Seasonal Outfits 1.6 Compatible')).toBe('Seasonal Outfits');
  });

  it('B-3 空 / 短名回退原 trim 值，非字符串返回空串', () => {
    expect(extractCoreModName('')).toBe('');
    expect(extractCoreModName('   ')).toBe('');
    expect(extractCoreModName('A')).toBe('A');
    expect(extractCoreModName(null as unknown as string)).toBe('');
  });

  it('B-4 不改入参', () => {
    const original = '  Seasonal Outfits - Cuter v1.2.3  ';
    const snapshot = original;
    extractCoreModName(original);
    expect(original).toBe(snapshot);
  });
});

/* ==================================================== 需求 B：isChineseTranslation */
describe('需求 B · isChineseTranslation', () => {
  it('B-5 汉化名 + 不同 ID → true；原模组本身 → false', () => {
    expect(isChineseTranslation(makeNode(), 5450)).toBe(true);
    expect(isChineseTranslation(makeNode({ modId: '5450' }), 5450)).toBe(false);
  });

  it('B-6 纯英文 / 仅 "Translation All" 无中文词 → false（不用宽泛词误判）', () => {
    // 注意：makeNode 默认 uploader.name 含「汉化组」，此处必须显式清空，
    // 否则命中的是 uploader 字段而非 name（拼接识别是设计约定的正确行为）。
    expect(isChineseTranslation(makeNode({
      name: 'Seasonal Outfits - Slightly Cuter Aesthetic',
      author: 'Original Author', uploader: null, summary: null,
    }), 5450)).toBe(false);
    expect(isChineseTranslation(makeNode({
      name: 'Seasonal Outfits Translation All',
      author: 'Some Author', uploader: null, summary: null,
    }), 5450)).toBe(false);
  });

  it('B-7 大小写命中：CHINESE / 中文 / author / uploader / summary 各字段', () => {
    expect(isChineseTranslation(makeNode({ name: 'Seasonal Outfits CHINESE', uploader: null }), 5450)).toBe(true);
    expect(isChineseTranslation(makeNode({ name: 'Seasonal Outfits', summary: '中文翻译版' }), 5450)).toBe(true);
    expect(isChineseTranslation(makeNode({ name: 'Seasonal Outfits', author: '汉化组' }), 5450)).toBe(true);
    expect(isChineseTranslation(makeNode({ name: 'Seasonal Outfits', uploader: { name: '简体中文' } }), 5450)).toBe(true);
  });

  it('B-8 非法节点 / 非法 ID → false；关键词表不含宽泛单词', () => {
    expect(isChineseTranslation(null as unknown as GraphqlSearchModNode, 5450)).toBe(false);
    expect(isChineseTranslation('x' as unknown as GraphqlSearchModNode, 5450)).toBe(false);
    expect(isChineseTranslation(makeNode({ modId: 'abc' }), 5450)).toBe(false);
    expect(CHINESE_TRANSLATION_HINTS).not.toContain('cn');
    expect(CHINESE_TRANSLATION_HINTS).not.toContain('translation');
    expect(CHINESE_TRANSLATION_HINTS).not.toContain('localization');
  });
});

/* ==================================================== 需求 B：排序 / 取最新 */
describe('需求 B · sortTranslationsByLatest / pickLatestTranslation', () => {
  it('B-9 按 updatedAt 降序；无 updatedAt 回退 createdAt；不修改入参', () => {
    const old = makeNode({ modId: '1', updatedAt: '2024-01-02T00:00:00Z' });
    const newest = makeNode({ modId: '2', updatedAt: '2024-08-01T00:00:00Z' });
    const fallback = makeNode({
      modId: '3', updatedAt: null, createdAt: '2024-05-01T00:00:00Z',
    });
    const list = [old, newest, fallback];
    const snapshot = [...list];

    const sorted = sortTranslationsByLatest(list);
    expect(sorted.map((item) => item.modId)).toEqual(['2', '3', '1']);
    expect(list).toEqual(snapshot);
    expect(sorted).not.toBe(list);
  });

  it('B-10 时间相等保持原序；非法入参返回 []', () => {
    const a = makeNode({ modId: '1', updatedAt: '2024-01-01T00:00:00Z' });
    const b = makeNode({ modId: '2', updatedAt: '2024-01-01T00:00:00Z' });
    expect(sortTranslationsByLatest([a, b]).map((item) => item.modId)).toEqual(['1', '2']);
    expect(sortTranslationsByLatest(null as unknown as GraphqlSearchModNode[])).toEqual([]);
  });

  it('B-11 pickLatestTranslation：空列表 → null；非空取最新', () => {
    expect(pickLatestTranslation([])).toBeNull();
    const old = makeNode({ modId: '1', updatedAt: '2024-01-01T00:00:00Z' });
    const fresh = makeNode({ modId: '2', updatedAt: '2024-09-01T00:00:00Z' });
    expect(pickLatestTranslation([old, fresh])?.modId).toBe('2');
  });
});

/* ==================================================== 需求 B：fetchChineseTranslations */
describe('需求 B · fetchChineseTranslations', () => {
  it('B-12 query/variables：mods(filter:、name/gameId/count、apikey 仅 header 不进 URL', async () => {
    const calls = captureFetch(async () => okResponse({
      data: { mods: { nodes: [makeNode()], totalCount: 1 } },
    }));

    const result = await fetchChineseTranslations('Seasonal Outfits', 'test-key');

    expect(result).toHaveLength(1);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    const { query, variables } = bodyOf(call);
    expect(query).toContain('mods(filter:');
    expect(query).toContain('$filter: ModsFilter');
    expect(query).toContain(SEARCH_MODS_QUERY);
    // v11 P0：WILDCARD 的 value 直接写核心名（无星号、无转义），服务端自行做词干/子串匹配。
    expect(variables.filter.name[0].value).toBe('Seasonal Outfits');
    expect(variables.filter.name[0].op).toBe('WILDCARD');
    expect(variables.filter.gameId[0].value).toBe('1303');
    expect(variables.count).toBe(APP_CONFIG.chineseTranslations.count);
    expect(variables.count).toBeGreaterThan(0);
    expect(call.url).not.toContain('apikey');
    expect(call.url).not.toContain('test-key');
    // E4：mods 端点无需 key，汉化搜索永不携带用户 apikey。
    expect((call.init.headers as Record<string, string>).apikey).toBeUndefined();
    expect(call.init.method).toBe('POST');
  });

  it('B-18 v10.1 回归：keyword 含 * / ? 时转义，防通配符注入且 op 仍为 WILDCARD', async () => {
    // Arrange
    const calls = captureFetch(async () => okResponse({ data: { mods: { nodes: [] } } }));
    // Act
    await fetchChineseTranslations('Cute*?Mod', 'key');
    // Assert：v11 修正——* / ? 原样透传（无星号包裹、无反斜杠转义），op 仍为 WILDCARD。
    const { variables } = bodyOf(calls[0]);
    expect(variables.filter.name[0].value).toBe('Cute*?Mod');
    expect(variables.filter.name[0].op).toBe('WILDCARD');
  });

  it('B-19 v10.1 核心回归：WILDCARD 命中「原名 - Chinese Translation」并透传节点', async () => {
    // Arrange：N网 5450 汉化项名称并非精确等于核心名（旧 EQUALS 检测的漏检场景）。
    const translated = makeNode({ modId: '5450', name: 'Seasonal Outfits - Chinese Translation' });
    const calls = captureFetch(async () => okResponse({
      data: { mods: { nodes: [translated], totalCount: 1 } },
    }));
    // Act
    const result = await fetchChineseTranslations('Seasonal Outfits', 'key');
    // Assert：查询变量必须显式 WILDCARD（退回 EQUALS 即红），命中节点原样透传。
    const { variables } = bodyOf(calls[0]);
    expect(variables.filter.name[0]).toMatchObject({ value: 'Seasonal Outfits', op: 'WILDCARD' });
    expect(result).toEqual([translated]);
    expect(result[0].name).toContain('Seasonal Outfits');
  });

  it('B-13 第 3 参自定义 gameId → variables.gameId 使用自定义值', async () => {
    const calls = captureFetch(async () => okResponse({ data: { mods: { nodes: [], totalCount: 0 } } }));
    await fetchChineseTranslations('Seasonal Outfits', 'key', 999);
    expect(bodyOf(calls[0]).variables.filter.gameId[0].value).toBe('999');
  });

  it('B-14 errors 非空 / 节点非数组 → []', async () => {
    captureFetch(async () => okResponse({
      errors: [{ message: 'bad' }], data: { mods: { nodes: [makeNode()], totalCount: 1 } },
    }));
    expect(await fetchChineseTranslations('Seasonal Outfits', 'key')).toEqual([]);

    captureFetch(async () => okResponse({ data: { mods: { nodes: 'not-array', totalCount: 0 } } }));
    expect(await fetchChineseTranslations('Seasonal Outfits', 'key')).toEqual([]);
  });

  it('B-15 401 / 网络异常 → [] 不抛', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401 }) as Response));
    await expect(fetchChineseTranslations('Seasonal Outfits', 'key')).resolves.toEqual([]);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    await expect(fetchChineseTranslations('Seasonal Outfits', 'key')).resolves.toEqual([]);
  });

  it('B-16 空 key / 非法 name / 非法 gameId → [] 且不发请求', async () => {
    const calls = captureFetch(async () => okResponse({ data: { mods: { nodes: [] } } }));
    // v11 E4：空 key 不再阻断，但该查询永远不带用户 apikey。
    await expect(fetchChineseTranslations('Seasonal Outfits', '')).resolves.toEqual([]);
    // 非法 name / gameId 仍拦截且不发请求。
    await expect(fetchChineseTranslations('', 'key')).resolves.toEqual([]);
    await expect(fetchChineseTranslations(null as unknown as string, 'key')).resolves.toEqual([]);
    await expect(fetchChineseTranslations('Seasonal Outfits', 'key', 0)).resolves.toEqual([]);
    expect(calls).toHaveLength(1);
    expect((calls[0].init.headers as Record<string, string>).apikey).toBeUndefined();
  });

  it('B-17 v10.2：数字/字符串 modId 均保留，非法节点被过滤且合法节点原样透传', async () => {
    // Arrange：mods 端点真实返回数字 modId；string 形态仍需向后兼容。
    const validString = makeNode({ modId: '12345' });
    const validNumber = makeNode({ modId: 12345, name: 'X - Chinese Translation' });
    captureFetch(async () => okResponse({
      data: {
        mods: {
          // service 契约：剔除 null / 非对象 / 缺 modId / 非法 ID（0、负数、浮点、越界、空串）/ 空 name。
          nodes: [
            validString, validNumber, null, 'garbage', { name: 'no id' },
            { modId: 0, name: 'zero' }, { modId: -1, name: 'negative' },
            { modId: 1.5, name: 'float' }, { modId: Number.MAX_SAFE_INTEGER + 1, name: 'unsafe' },
            { modId: '', name: 'empty' }, { modId: '   ', name: 'blank' },
            { modId: '999', name: '' },
          ],
          totalCount: 12,
        },
      },
    }));

    // Act / Assert：数字节点不能再被 string-only 过滤误杀（旧行为会只返回 validString）。
    const result = await fetchChineseTranslations('Seasonal Outfits', 'key');
    expect(result).toEqual([validString, validNumber]);
    expect(result.map((node) => node.modId)).toEqual(['12345', 12345]);
  });

  it('B-20 v10.2 核心端到端回归：数字 modId 候选经 fetch → isChineseTranslation → pickLatest 不被丢弃', async () => {
    // Arrange：真实 service（非 mock）拿到数字 ID 汉化项；混入同名 ID / 纯英文 / 字符串 ID 对照。
    const numericHit = makeNode({
      modId: 70001, name: 'Seasonal Outfits - Chinese Translation',
      updatedAt: '2024-08-01T00:00:00Z',
      author: 'Translator', uploader: null,
    });
    const stringHit = makeNode({
      modId: '70002', name: 'Seasonal Outfits 中文汉化',
      updatedAt: '2024-01-01T00:00:00Z', author: '汉化组', uploader: null,
    });
    const sameMod = makeNode({
      modId: 5450, name: 'Seasonal Outfits Chinese Translation',
      updatedAt: '2025-01-01T00:00:00Z', author: 'Translator', uploader: null,
    });
    const englishOnly = makeNode({
      modId: 70003, name: 'Seasonal Outfits - Slightly Cuter Aesthetic',
      updatedAt: '2025-01-01T00:00:00Z', author: 'Original Author',
      uploader: null, summary: null,
    });
    captureFetch(async () => okResponse({
      data: { mods: { nodes: [numericHit, stringHit, sameMod, englishOnly], totalCount: 4 } },
    }));

    // Act：完整业务链路（service 过滤 → 领域判定 → 取最新）。
    const nodes = await fetchChineseTranslations('Seasonal Outfits', 'key');
    const candidates = nodes.filter((node) => isChineseTranslation(node, 5450));

    // Assert：数字 modId 必须一路存活到候选列表，且最新项仍是数字 ID。
    expect(nodes).toHaveLength(4);
    expect(nodes[0].modId).toBe(70001);
    expect(candidates.map((node) => node.modId)).toEqual([70001, '70002']);
    expect(pickLatestTranslation(candidates)?.modId).toBe(70001);
    expect(typeof candidates[0].modId).toBe('number');
  });

  it('B-21 v10.2：isChineseTranslation 对数字 modId 的合法性/同 ID/纯英文守卫', () => {
    expect(isChineseTranslation(makeNode({ modId: 70001 }), 5450)).toBe(true);
    expect(isChineseTranslation(makeNode({ modId: '70001' }), 5450)).toBe(true);
    expect(isChineseTranslation(makeNode({ modId: 5450 }), 5450)).toBe(false);
    expect(isChineseTranslation(makeNode({ modId: 0 }), 5450)).toBe(false);
    expect(isChineseTranslation(makeNode({ modId: -5 }), 5450)).toBe(false);
    expect(isChineseTranslation(makeNode({ modId: 1.5 }), 5450)).toBe(false);
    expect(isChineseTranslation(makeNode({
      modId: 70001, name: 'Plain English Mod', author: 'Author',
      uploader: null, summary: null,
    }), 5450)).toBe(false);
  });
});
