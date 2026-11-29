/**
 * v11 单元测试（QA / 严过关）：DESIGN-v11 §6.1 需求 A · 纯函数与 service 要点。
 * 覆盖 WILDCARD 无星号、E4 永不携 key、count=100、graphqlRequest 第 4 参、
 * 相关性打分/噪声词边界/时间兜底/入参守卫、service→打分端到端链路。
 * 只新增测试，不修改任何业务源码。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { TRANSLATION_NOISE_HINTS } from '../src/data/chineseKeywords';
import {
  fetchChineseTranslations,
  graphqlRequest,
  SEARCH_MODS_QUERY,
} from '../src/services/nexusApi';
import type { GraphqlSearchModNode } from '../src/types/nexus';
import {
  extractCoreModName,
  isChineseTranslation,
  pickBestTranslation,
  pickLatestTranslation,
  scoreTranslationCandidate,
  sortTranslationsByLatest,
  sortTranslationsByRelevance,
} from '../src/utils/chineseTranslation';

const CORE = 'Stardew Valley Expanded';
const ORIGINAL_ID = 3753;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* ---------------------------------------------------------------- helpers */

function makeNode(overrides: Partial<GraphqlSearchModNode> = {}): GraphqlSearchModNode {
  return {
    modId: '70001',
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

/** SVE 实测 5 节点，按乱序入参；-10 组用时间戳区分预期顺序。 */
function sveNodes(): GraphqlSearchModNode[] {
  return [
    makeNode({
      modId: 38508,
      name: "ZH's Fancy Grub - Chinese translation Supplement",
      updatedAt: '2025-05-20T00:00:00Z',
    }),
    makeNode({
      modId: 12477,
      name: 'SVE NPC Adventures - Chinese',
      updatedAt: '2025-04-01T00:00:00Z',
    }),
    makeNode({
      modId: 10342,
      name: 'Stardew Valley Expanded - Chinese',
      updatedAt: '2025-07-05T00:00:00Z',
    }),
    makeNode({
      modId: 28329,
      name: 'image translation-Chinese fix',
      updatedAt: '2025-05-10T00:00:00Z',
    }),
    makeNode({
      modId: 38642,
      name: 'Stardew Valley Expanded Forage Crops and Bushes Chinese',
      updatedAt: '2025-06-01T00:00:00Z',
    }),
  ];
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
function headersOf(call: FetchCall): Record<string, string> {
  return call.init.headers as Record<string, string>;
}

/* ================================================ 6.1 · WILDCARD 核心回归 */

describe('需求 A · WILDCARD 无星号（P0 核心回归防线）', () => {
  it('V-1 Stardew Valley Expanded → name[0] 严格等于 {value, op}，value 无星号/百分号', async () => {
    const calls = captureFetch(async () => okResponse({
      data: { mods: { nodes: sveNodes(), totalCount: 5 } },
    }));

    const result = await fetchChineseTranslations(CORE, '任意key');

    expect(calls).toHaveLength(1);
    const { variables } = bodyOf(calls[0]);
    expect(variables.filter.name[0]).toEqual({ value: CORE, op: 'WILDCARD' });
    expect(variables.filter.name[0].value).not.toContain('*');
    expect(variables.filter.name[0].value).not.toContain('%');
    expect(result).toHaveLength(5);
  });

  it('V-2 keyword 前后空格被 trim 后作为 value', async () => {
    const calls = captureFetch(async () => okResponse({ data: { mods: { nodes: [] } } }));

    await fetchChineseTranslations(`  ${CORE}\t\n`, 'key');

    expect(bodyOf(calls[0]).variables.filter.name[0]).toEqual({
      value: CORE,
      op: 'WILDCARD',
    });
  });

  it('V-3 B-18 迁移：Cute*?Mod 原样透传，不加星号包裹也不反斜杠转义', async () => {
    const calls = captureFetch(async () => okResponse({ data: { mods: { nodes: [] } } }));

    await fetchChineseTranslations('Cute*?Mod', 'key');

    expect(bodyOf(calls[0]).variables.filter.name[0]).toEqual({
      value: 'Cute*?Mod',
      op: 'WILDCARD',
    });
  });

  it('V-4 count=100 且 SEARCH_MODS_QUERY 变量名保持 $filter/$count', async () => {
    const calls = captureFetch(async () => okResponse({ data: { mods: { nodes: [] } } }));

    await fetchChineseTranslations(CORE, 'key');

    const { query, variables } = bodyOf(calls[0]);
    expect(variables.count).toBe(100);
    expect(variables.count).toBe(APP_CONFIG.chineseTranslations.count);
    expect(query).toBe(SEARCH_MODS_QUERY);
    expect(query).toContain('$filter: ModsFilter');
    expect(query).toContain('$count: Int');
    expect(query).toContain('mods(filter:');
    expect(variables.filter.gameId[0]).toEqual({ value: '1303' });
  });
});

/* ================================================== 6.1 · E4 永不携带 key */

describe('需求 A · E4 裁决：汉化搜索永不携带 apikey', () => {
  it('K-1 传入非空/空用户 key：均只发 1 次请求，headers 无 apikey 键，URL 无 key', async () => {
    for (const suppliedKey of ['用户key', '', 'INVALIDKEY123456']) {
      const calls = captureFetch(async () => okResponse({
        data: { mods: { nodes: [makeNode()], totalCount: 1 } },
      }));

      const result = await fetchChineseTranslations(CORE, suppliedKey);

      expect(calls, suppliedKey).toHaveLength(1);
      const call = calls[0];
      const headers = headersOf(call);
      expect(Object.keys(headers).some((name) => name.toLowerCase() === 'apikey'), suppliedKey)
        .toBe(false);
      expect(headers.apikey, suppliedKey).toBeUndefined();
      expect(call.url, suppliedKey).not.toContain(suppliedKey || 'apikey');
      expect(call.url, suppliedKey).not.toContain('apikey');
      expect(call.init.method, suppliedKey).toBe('POST');
      expect(result, suppliedKey).toHaveLength(1);
    }
  });
});

/* ============================================ 6.1 · graphqlRequest 第 4 参 */

describe('需求 A · graphqlRequest 第 4 参 requireKey', () => {
  it('G-1 三参空 key → null 且不发 fetch（v8 行为不变）', async () => {
    const fetchMock = vi.fn(async () => okResponse({ data: {} }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(graphqlRequest('query {}', {}, '')).resolves.toBeNull();
    await expect(graphqlRequest('query {}', {}, null as unknown as string)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('G-2 requireKey=false + 空 key → 发 fetch 且无 apikey header', async () => {
    const calls = captureFetch(async () => okResponse({ data: { ok: true } }));

    await expect(graphqlRequest('query {}', {}, '', false)).resolves.toEqual({ data: { ok: true } });

    expect(calls).toHaveLength(1);
    expect(headersOf(calls[0]).apikey).toBeUndefined();
    expect(bodyOf(calls[0]).query).toBe('query {}');
  });

  it('G-3 requireKey=false + 非空 key → 发 fetch 且 apikey 走 header', async () => {
    const calls = captureFetch(async () => okResponse({ data: { ok: 2 } }));

    await graphqlRequest('query {}', {}, 'k', false);

    expect(calls).toHaveLength(1);
    expect(headersOf(calls[0]).apikey).toBe('k');
    expect(calls[0].url).not.toContain('k');
  });

  it('G-4 非法 query / HTTP 非 2xx / 非法 JSON / fetch reject → null 且不抛', async () => {
    const fetchMock = vi.fn(async () => okResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    await expect(graphqlRequest('', {}, 'k')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401 }) as Response));
    await expect(graphqlRequest('query {}', {}, 'k')).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => { throw new Error('bad json'); },
    }) as unknown as Response));
    await expect(graphqlRequest('query {}', {}, 'k')).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    await expect(graphqlRequest('query {}', {}, 'k')).resolves.toBeNull();
  });

  it('G-5 10s 超时（AbortController）→ null 且不抛', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise<Response>(
        (_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        },
      )));
      const pending = graphqlRequest('query {}', {}, 'k');
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

/* ================================================ 6.1 · 相关性打分纯函数 */

describe('需求 A · 本体汉化优先打分', () => {
  it('S-1 SVE 5 节点乱序入参：10342 第一、38642 第二，-10 组按时间降序', () => {
    const list = sveNodes();

    const sorted = sortTranslationsByRelevance(list, CORE, ORIGINAL_ID);

    expect(sorted.map((item) => item.modId))
      .toEqual([10342, 38642, 38508, 28329, 12477]);
    expect(pickBestTranslation(list, CORE, ORIGINAL_ID)?.modId).toBe(10342);
  });

  it('S-2 精确分值：10342=95、38642=20、38508/28329/12477=-10', () => {
    const [supplement, npc, body, image, forage] = sveNodes();
    expect(scoreTranslationCandidate(body, CORE, ORIGINAL_ID)).toBe(95);
    expect(scoreTranslationCandidate(forage, CORE, ORIGINAL_ID)).toBe(20);
    expect(scoreTranslationCandidate(supplement, CORE, ORIGINAL_ID)).toBe(-10);
    expect(scoreTranslationCandidate(image, CORE, ORIGINAL_ID)).toBe(-10);
    expect(scoreTranslationCandidate(npc, CORE, ORIGINAL_ID)).toBe(-10);
  });

  it('S-3 噪声词按词边界：Build/Suits/prefix/Guide 不扣 50', () => {
    expect(TRANSLATION_NOISE_HINTS).toEqual(expect.arrayContaining([
      'supplement', 'forage', 'grub', 'image', 'npc adventures',
      'fix', 'patch', 'portrait', 'background', 'ui', '音乐',
    ]));
    const cleanNames = [
      'Stardew Valley Expanded Build Chinese',
      'Stardew Valley Expanded Suits Chinese',
      'Stardew Valley Expanded Prefix Chinese',
      'Stardew Valley Expanded Guide Chinese',
    ];
    for (const name of cleanNames) {
      // +40 强中文词 +30 核心名开头，噪声 0。
      expect(scoreTranslationCandidate(makeNode({ modId: 510, name }), CORE, ORIGINAL_ID), name)
        .toBe(70);
    }
  });

  it('S-4 独立 UI/fix、带空格短语 npc adventures、中文「音乐」连续串均扣 50（平坦一次）', () => {
    const noisyNames = [
      'Stardew Valley Expanded UI Chinese',
      'Stardew Valley Expanded Fix Chinese',
      'Stardew Valley Expanded NPC Adventures Chinese',
      'Stardew Valley Expanded 音乐 Chinese',
      'Stardew Valley Expanded Grub Supplement Fix Chinese',
    ];
    for (const name of noisyNames) {
      // +40 +30 -50；多个噪声词命中也只扣一次。
      expect(scoreTranslationCandidate(makeNode({ modId: 520, name }), CORE, ORIGINAL_ID), name)
        .toBe(20);
    }
  });

  it('S-5 同分按 updatedAt 降序，无 updatedAt 回退 createdAt，时间戳相同保持原序', () => {
    const oldByUpdate = makeNode({
      modId: 8001, name: 'Chinese Old Pack',
      createdAt: '2023-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z',
    });
    const newByUpdate = makeNode({
      modId: 8002, name: 'Chinese New Pack',
      createdAt: '2023-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z',
    });
    expect(sortTranslationsByRelevance([oldByUpdate, newByUpdate], CORE, ORIGINAL_ID)
      .map((item) => item.modId)).toEqual([8002, 8001]);

    const oldByCreate = makeNode({
      modId: 8003, name: 'Chinese Created Old',
      createdAt: '2024-01-01T00:00:00Z', updatedAt: null,
    });
    const newByCreate = makeNode({
      modId: 8004, name: 'Chinese Created New',
      createdAt: '2025-01-01T00:00:00Z', updatedAt: null,
    });
    expect(sortTranslationsByRelevance([oldByCreate, newByCreate], CORE, ORIGINAL_ID)
      .map((item) => item.modId)).toEqual([8004, 8003]);

    const a = makeNode({ modId: 8005, name: 'Chinese Equal A', updatedAt: '2024-01-01T00:00:00Z' });
    const b = makeNode({ modId: 8006, name: 'Chinese Equal B', updatedAt: '2024-01-01T00:00:00Z' });
    expect(sortTranslationsByRelevance([a, b], CORE, ORIGINAL_ID).map((item) => item.modId))
      .toEqual([8005, 8006]);
  });

  it('S-6 非法入参守卫：非数组 → []，空列表 → null，非法节点/原模组 → -1000 且沉底', () => {
    expect(sortTranslationsByRelevance(null as unknown as GraphqlSearchModNode[], CORE, ORIGINAL_ID))
      .toEqual([]);
    expect(pickBestTranslation([], CORE, ORIGINAL_ID)).toBeNull();

    const nullNode = null as unknown as GraphqlSearchModNode;
    const arrayNode = [] as unknown as GraphqlSearchModNode;
    const originalNode = makeNode({ modId: ORIGINAL_ID, name: 'Stardew Valley Expanded Chinese' });
    const zeroIdNode = makeNode({ modId: 0, name: 'Chinese' });
    const floatIdNode = makeNode({ modId: 1.5, name: 'Chinese' });
    for (const invalid of [nullNode, arrayNode, originalNode, zeroIdNode, floatIdNode]) {
      expect(scoreTranslationCandidate(invalid, CORE, ORIGINAL_ID)).toBe(-1000);
    }

    const candidates = [originalNode, makeNode({
      modId: 10342, name: 'Stardew Valley Expanded - Chinese',
      updatedAt: '2025-07-05T00:00:00Z',
    }), nullNode];
    const sorted = sortTranslationsByRelevance(candidates, CORE, ORIGINAL_ID);
    expect(sorted[0].modId).toBe(10342);
    expect(sorted.slice(1)).toContain(originalNode);
    expect(sorted.slice(1)).toContain(nullNode);
    expect(() => sortTranslationsByRelevance(candidates, null as unknown as string, ORIGINAL_ID))
      .not.toThrow();
  });

  it('S-7 不修改入参、返回新数组；coreName 非字符串按空串处理', () => {
    const list = sveNodes();
    const snapshot = JSON.parse(JSON.stringify(list)) as GraphqlSearchModNode[];
    const sorted = sortTranslationsByRelevance(list, CORE, ORIGINAL_ID);
    expect(list).toEqual(snapshot);
    expect(sorted).not.toBe(list);
    expect(sorted.map((item) => item.modId))
      .toEqual([10342, 38642, 38508, 28329, 12477]);
    expect(sortTranslationsByRelevance(list, undefined as unknown as string, ORIGINAL_ID))
      .toHaveLength(list.length);
  });

  it('S-8 原 4 导出保持旧行为（sortTranslationsByLatest/pickLatest/extractCore/isChinese）', () => {
    expect(extractCoreModName('Stardew Valley Expanded - Chinese')).toBe(CORE);
    const old = makeNode({ modId: '1', updatedAt: '2024-01-01T00:00:00Z' });
    const fresh = makeNode({ modId: '2', updatedAt: '2025-01-01T00:00:00Z' });
    const list = [old, fresh];
    expect(sortTranslationsByLatest(list).map((item) => item.modId)).toEqual(['2', '1']);
    expect(pickLatestTranslation(list)?.modId).toBe('2');
    expect(isChineseTranslation(fresh, ORIGINAL_ID)).toBe(true);
    expect(isChineseTranslation(makeNode({ modId: ORIGINAL_ID }), ORIGINAL_ID)).toBe(false);
  });
});

/* ============================================== 6.1 · service→打分端到端 */

describe('需求 A · 端到端链路与失败兜底', () => {
  it('E-1 数字 modId 10342 从 service → isChineseTranslation → pickBestTranslation 全程存活', async () => {
    const nodes = sveNodes();
    captureFetch(async () => okResponse({
      data: { mods: { nodes, totalCount: nodes.length } },
    }));

    const fetched = await fetchChineseTranslations(CORE, '用户key');
    const candidates = fetched.filter((node) => isChineseTranslation(node, ORIGINAL_ID));
    const picked = pickBestTranslation(candidates, CORE, ORIGINAL_ID);

    expect(candidates.map((node) => node.modId)).toContain(10342);
    expect(picked?.modId).toBe(10342);
    expect(typeof picked!.modId).toBe('number');
    expect(picked!.name).toBe('Stardew Valley Expanded - Chinese');
  });

  it('E-2 errors 非空 / 401 / 网络异常 → [] 不抛', async () => {
    captureFetch(async () => okResponse({
      errors: [{ message: 'Please provide a valid API Key' }],
      data: { mods: { nodes: sveNodes(), totalCount: 5 } },
    }));
    await expect(fetchChineseTranslations(CORE, 'key')).resolves.toEqual([]);

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401 }) as Response));
    await expect(fetchChineseTranslations(CORE, 'key')).resolves.toEqual([]);

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(fetchChineseTranslations(CORE, 'key')).resolves.toEqual([]);
  });
});
