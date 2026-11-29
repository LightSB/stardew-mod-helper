// @vitest-environment jsdom
/**
 * v8 纯函数 / 服务单测（QA / 严过关）
 * 覆盖 DESIGN-v8 §6 需求 A / B / C / E：aboutText 三级优先、结构化前置合并、
 * GraphQL 合法 query 与单图兜底、N 网版本双源检测（2.9.0 → 2.9.1）。
 * 仅新增测试，不修改任何业务源码。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG, apiPath, resolveGameId } from '../src/config';
import { buildParsedMod } from '../src/services/modParser';
import { fetchGraphqlMod, fetchModImages, graphqlRequest } from '../src/services/nexusApi';
import {
  compareVersions,
  decideUpdateStatus,
  detectAllUpdates,
  detectModUpdate,
  fetchLatestVersionViaGraphql,
  findFileByVersion,
  pickLatestFile,
} from '../src/services/updateService';
import type { GraphqlModPayload, ModFile, NexusGraphqlRequirement } from '../src/types/nexus';
import type { LocalMod } from '../src/types/workspace';
import { extractAboutModDescription } from '../src/utils/aboutMod';
import { stripBBCode } from '../src/utils/bbcode';
import { mergePrerequisites } from '../src/utils/precisePrerequisites';
import { makeFile, makeMeta } from './fixtures';

/* ---------------------------------------------------------------- helpers */
interface FetchCall { url: string; init?: RequestInit }
interface FetchOutcome { ok: boolean; status: number; body: unknown }
const ok = (body: unknown): FetchOutcome => ({ ok: true, status: 200, body });
const bad = (status: number, body: unknown = {}): FetchOutcome => ({ ok: false, status, body });

function stubFetch(handler: (call: FetchCall) => FetchOutcome): { calls: FetchCall[]; fn: ReturnType<typeof vi.fn> } {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init };
    calls.push(call);
    const outcome = handler(call);
    return { ok: outcome.ok, status: outcome.status, json: async () => outcome.body } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

function bodyOf(call: FetchCall): { query: string; variables: Record<string, string> } {
  return JSON.parse(String(call.init?.body)) as { query: string; variables: Record<string, string> };
}

function gqlReq(
  modId: string,
  modName: string,
  notes: string | null = null,
  externalRequirement = false,
): NexusGraphqlRequirement {
  return {
    id: `req-${modId}`, modId, modName, notes,
    url: apiPath.modPage(Number(modId)), externalRequirement, gameId: '1303',
  };
}

function gqlPayload(overrides: Partial<GraphqlModPayload> = {}): GraphqlModPayload {
  return {
    modId: '1915', version: null, summary: null, pictureUrl: null,
    thumbnailUrl: null, thumbnailLargeUrl: null, tags: [], modRequirements: null,
    ...overrides,
  };
}

function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'v8-mod-1', name: 'Content Patcher', author: 'Tester', version: '2.9.0',
    description: 'demo',
    manifest: {
      Name: 'Content Patcher', Author: 'Tester', Version: '2.9.0', Description: 'demo',
      UpdateKeys: ['Nexus:1915'], UniqueID: 'ContentPatcher',
    },
    updateKeys: ['Nexus:1915'], nexusModIds: [1915], fileTree: [], fileCount: 1,
    totalSize: 1024, rootFolder: 'ContentPatcher', source: 'folder-zip', uniqueId: 'ContentPatcher',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2025-01-01T00:00:00Z', ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  (APP_CONFIG.images as { enabled: boolean }).enabled = true;
});

/* ==================================================== 需求 A：aboutText */
describe('需求 A · aboutText 三级优先与旧字段保留', () => {
  const SUMMARY = 'A recolor of Tanga Forest Buildings featuring dark wood, deep sage green accents, and seasonal decor. Affects most buildings. Comes in either CP or AT version.';
  const DESC = [
    '[h2]About this mod[/h2]',
    'A recolor of Tanga Forest Buildings featuring dark wood.',
    '[h2]Requirements[/h2]',
    '[url=https://www.nexusmods.com/stardewvalley/mods/1915]Content Patcher[/url]',
  ].join('\n');

  it('A-1 25144 场景：meta.summary 优先，stripBBCode 后作为 aboutText', () => {
    const parsed = buildParsedMod(1915, makeMeta({ summary: SUMMARY, description: DESC }), []);
    expect(parsed.aboutText).toBe(SUMMARY);
    expect(parsed.aboutText).not.toContain('Requirements');
    expect(parsed.aboutText).not.toBe(parsed.aboutModDescription);
  });

  it('A-2 summary 为空 → 回退 extractAboutModDescription', () => {
    const parsed = buildParsedMod(1915, makeMeta({ summary: '', description: DESC }), []);
    expect(parsed.aboutText).toBe(extractAboutModDescription(DESC));
    expect(parsed.aboutText).toContain('A recolor of Tanga Forest Buildings');
  });

  it('A-3 summary 与 About 章节均缺失 → 回退 fullDescription', () => {
    const desc = '[b]Plain intro[/b] with [url=https://x.example]a link[/url]';
    const parsed = buildParsedMod(1915, makeMeta({ summary: '', description: desc }), []);
    expect(parsed.aboutText).toBe(parsed.fullDescription);
    expect(parsed.aboutText).toContain('Plain intro');
  });

  it('A-4 旧字段 aboutModDescription / fullDescription 仍存在且值不变', () => {
    const parsed = buildParsedMod(1915, makeMeta({ summary: SUMMARY, description: DESC }), []);
    expect(parsed.aboutModDescription).toBe(extractAboutModDescription(DESC));
    expect(parsed.fullDescription).toBe(stripBBCode(DESC));
    expect(parsed.fullDescription).not.toBe(parsed.aboutModDescription);
  });
});

/* ==================================================== 需求 B：mergePrerequisites */
describe('需求 B · mergePrerequisites 结构化前置', () => {
  it('B-1 1915 + tags 含 SMAPI → 含 1915(notes) 与 2400 全称', () => {
    const result = mergePrerequisites(
      [gqlReq('1915', 'Content Patcher', 'Only for CP 1.6')],
      [],
      ['SMAPI', 'Content Patcher', 'Version 1.6 Compatible'],
    );
    expect(result).toHaveLength(2);
    expect(result.find((item) => item.modId === 1915)).toEqual({
      modId: 1915, name: 'Content Patcher', note: 'Only for CP 1.6',
      url: apiPath.modPage(1915), source: 'graphql',
    });
    expect(result.find((item) => item.modId === 2400)).toEqual({
      modId: 2400, name: 'SMAPI - Stardew Modding API',
      url: apiPath.modPage(2400), source: 'graphql',
    });
  });

  it('B-2 同 id 去重：GraphQL 名称/备注优先，description 不覆盖', () => {
    const result = mergePrerequisites(
      [gqlReq('1915', 'GraphQL CP', 'gql note')],
      [{ modId: 1915, name: 'Desc CP', url: apiPath.modPage(1915), note: 'desc note', source: 'requirement-id' }],
      [],
    );
    const cp = result.filter((item) => item.modId === 1915);
    expect(cp).toHaveLength(1);
    expect(cp[0]).toMatchObject({ name: 'GraphQL CP', note: 'gql note', source: 'graphql' });
  });

  it('B-3 无任何 SMAPI 信号 → 绝不注入 2400（Q4）', () => {
    const result = mergePrerequisites([gqlReq('1915', 'Content Patcher')], [], []);
    expect(result).toHaveLength(1);
    expect(result.some((item) => item.modId === 2400)).toBe(false);
    expect(mergePrerequisites([], [], [])).toEqual([]);
  });

  it('B-4 tags=[smapi] 但无 requirements → 仍补 2400', () => {
    const result = mergePrerequisites([], [], ['smapi']);
    expect(result).toEqual([{
      modId: 2400, name: 'SMAPI - Stardew Modding API',
      url: apiPath.modPage(2400), source: 'graphql',
    }]);
  });

  it('B-5 externalRequirement=true 且无合法数字 modId → 跳过（Q5）', () => {
    const external = gqlReq('https://example.com/mod', 'External Mod', null, true);
    expect(mergePrerequisites([external], [], [])).toEqual([]);
  });

  it('B-6 纯函数：不改入参、零 fetch', () => {
    const gql = [gqlReq('1915', 'Content Patcher')];
    const desc = [{ modId: 2400, name: 'SMAPI', url: apiPath.modPage(2400), source: 'knowledge' as const }];
    const tags = ['smapi'];
    const before = JSON.stringify({ gql, desc, tags });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    mergePrerequisites(gql, desc, tags);
    expect(JSON.stringify({ gql, desc, tags })).toBe(before);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('B-7 GraphQL/description 已有 2400 → 名称规范为全称且不重复', () => {
    const byGql = mergePrerequisites([gqlReq('2400', 'smapi')], [], []);
    const byDesc = mergePrerequisites([], [
      { modId: 2400, name: 'SMAPI', url: apiPath.modPage(2400), source: 'knowledge' },
    ], ['smapi']);
    for (const list of [byGql, byDesc]) {
      expect(list.filter((item) => item.modId === 2400)).toHaveLength(1);
      expect(list[0].name).toBe('SMAPI - Stardew Modding API');
    }
  });
});

/* ==================================================== buildParsedMod 第 5 参 */
describe('需求 B · buildParsedMod 第 5 参向后兼容', () => {
  const payload = gqlPayload({
    version: '2.9.1',
    tags: [{ name: 'SMAPI' }, { name: 'Content Patcher' }],
    modRequirements: {
      nexusRequirements: {
        totalCount: 1, nodesCount: 1,
        nodes: [gqlReq('1915', 'Content Patcher', 'Only for CP 1.6')],
      },
    },
  });

  it('B-8 传第 5 参 → structuredPrerequisites 含 1915 + 2400', () => {
    const parsed = buildParsedMod(1915, makeMeta({ summary: 'About' }), [], [], payload);
    expect(parsed.structuredPrerequisites?.map((item) => item.modId)).toEqual([1915, 2400]);
    expect(parsed.structuredPrerequisites?.[0]).toMatchObject({ note: 'Only for CP 1.6', source: 'graphql' });
  });

  it('B-9 不传 / 传 null 第 5 参 → structuredPrerequisites 为 undefined', () => {
    expect(buildParsedMod(1915, makeMeta(), []).structuredPrerequisites).toBeUndefined();
    expect(buildParsedMod(1915, makeMeta(), [], [], null).structuredPrerequisites).toBeUndefined();
  });
});

/* ==================================================== 需求 C：GraphQL 与单图 */
describe('需求 C · graphqlRequest / fetchGraphqlMod / fetchModImages', () => {
  it('C-1 query 用 ID 标量、无 gameDomain/modImages；apikey 仅 header；变量字符串化', async () => {
    const { calls } = stubFetch(() => ok({ data: { mod: { pictureUrl: 'https://cdn.example/1.png' } } }));
    expect(await fetchModImages(1915, 'secret-key')).toEqual([{ url: 'https://cdn.example/1.png' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(APP_CONFIG.images.v2BaseUrl);
    expect(calls[0].url).not.toContain('secret-key');
    expect(calls[0].init?.method).toBe('POST');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.apikey).toBe('secret-key');
    const body = bodyOf(calls[0]);
    expect(body.query).toContain('ModImages');
    expect(body.query).toContain('mod(modId: $modId, gameId: $gameId)');
    expect(body.query).not.toMatch(/gameDomain|modImages/);
    expect(body.variables).toEqual({ modId: '1915', gameId: '1303' });
    expect(JSON.stringify(body)).not.toContain('secret-key');
  });

  it('C-2 pictureUrl → thumbnailLargeUrl → thumbnailUrl 三级兜底，恒最多 1 张', async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ pictureUrl: 'https://cdn.example/p.png', thumbnailLargeUrl: 'https://cdn.example/l.png' }, 'https://cdn.example/p.png'],
      [{ pictureUrl: '', thumbnailLargeUrl: 'https://cdn.example/l.png', thumbnailUrl: 'https://cdn.example/t.png' }, 'https://cdn.example/l.png'],
      [{ thumbnailUrl: 'https://cdn.example/t.png' }, 'https://cdn.example/t.png'],
    ];
    for (const [mod, expected] of cases) {
      stubFetch(() => ok({ data: { mod } }));
      expect(await fetchModImages(1915, 'k')).toEqual([{ url: expected }]);
      vi.unstubAllGlobals();
    }
  });

  it('C-3 enabled=false → [] 且零 fetch', async () => {
    (APP_CONFIG.images as { enabled: boolean }).enabled = false;
    const { fn } = stubFetch(() => ok({ data: { mod: { pictureUrl: 'https://cdn.example/p.png' } } }));
    expect(await fetchModImages(1915, 'k')).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    ['HTTP 401', () => bad(401)],
    ['GraphQL errors', () => ok({ errors: [{ message: 'no access' }] })],
    ['data.mod=null', () => ok({ data: { mod: null } })],
    ['非 http URL', () => ok({ data: { mod: { pictureUrl: 'ftp://cdn.example/a.png', thumbnailUrl: '//x.png' } } })],
    ['网络异常', () => { throw new TypeError('network down'); }],
  ])('C-4 %s → fetchModImages 返回 [] 且不抛', async (_label, handler) => {
    stubFetch(handler);
    expect(await fetchModImages(1915, 'k')).toEqual([]);
  });

  it('C-5 3 参 gameId=4567 / 2 参走 APP_CONFIG.gameId', async () => {
    const { calls } = stubFetch(() => ok({ data: { mod: { pictureUrl: 'https://cdn.example/p.png' } } }));
    await fetchModImages(1915, 'k', 4567);
    await fetchModImages(1915, 'k');
    expect(bodyOf(calls[0]).variables.gameId).toBe('4567');
    expect(bodyOf(calls[1]).variables.gameId).toBe(String(APP_CONFIG.gameId));
  });

  it('C-6 fetchGraphqlMod：errors / 401 / 非法参数 / 缺 mod → null，合法 → payload', async () => {
    const payload = gqlPayload({ version: '2.9.1', summary: 'About' });
    stubFetch(() => ok({ data: { mod: payload } }));
    expect(await fetchGraphqlMod(1915, 1303, 'k')).toEqual(payload);
    vi.unstubAllGlobals();

    stubFetch(() => ok({ errors: [{ message: 'bad' }] }));
    expect(await fetchGraphqlMod(1915, 1303, 'k')).toBeNull();
    vi.unstubAllGlobals();

    stubFetch(() => bad(401));
    expect(await fetchGraphqlMod(1915, 1303, 'k')).toBeNull();
    vi.unstubAllGlobals();

    const { fn } = stubFetch(() => ok({ data: { mod: payload } }));
    expect(await fetchGraphqlMod(0, 1303, 'k')).toBeNull();
    expect(await fetchGraphqlMod(1915, -1, 'k')).toBeNull();
    expect(await fetchGraphqlMod(1915, 1303, '')).toBeNull();
    expect(fn).not.toHaveBeenCalled();
  });

  it('C-7 graphqlRequest：非法 query/key → null；异常 → null', async () => {
    expect(await graphqlRequest('', {}, 'k')).toBeNull();
    expect(await graphqlRequest('query {}', {}, '')).toBeNull();
    stubFetch(() => { throw new Error('offline'); });
    expect(await graphqlRequest('query {}', {}, 'k')).toBeNull();
  });

  it('C-8 resolveGameId：合法透传，非法/缺失回退 1303', () => {
    expect(APP_CONFIG.gameId).toBe(1303);
    expect(resolveGameId(4567)).toBe(4567);
    for (const badValue of [0, -1, 1.5, '1303', null, undefined]) {
      expect(resolveGameId(badValue)).toBe(1303);
    }
  });
});

/* ==================================================== 需求 E：版本检测 */
describe('需求 E · N 网 GraphQL 版本双源检测', () => {
  const file290 = makeFile(111, 'CP_2.9.0.zip', {
    version: '2.9.0', is_primary: true, uploaded_at: '2026-01-01T00:00:00Z',
  });
  const file291 = makeFile(222, 'CP_2.9.1_update.zip', {
    version: '2.9.1', is_primary: false, uploaded_at: '2026-02-01T00:00:00Z',
  });

  it('E-1 compareVersions 边界：2.9.0 < 2.9.1、v 前缀、不可解析', () => {
    expect(compareVersions('2.9.0', '2.9.1')).toBe(-1);
    expect(compareVersions('v2.9.1', '2.9.0')).toBe(1);
    expect(compareVersions('2.9.0', '2.9.0')).toBe(0);
    expect(compareVersions('2.9', '2.9.0')).toBe(0);
    expect(compareVersions('abc', '2.9.1')).toBeNull();
  });

  it('E-2 findFileByVersion：去 v 前缀/trim 命中并返回 uploaded_at/file_id，未命中 null', () => {
    expect(findFileByVersion([file290, file291], 'v2.9.1')).toEqual(file291);
    expect(findFileByVersion([file290, file291], ' 2.9.1 ')).toEqual(file291);
    expect(findFileByVersion([file290], '2.9.1')).toBeNull();
    expect(findFileByVersion([file290], '')).toBeNull();
  });

  it('E-3 decideUpdateStatus 两态不变，空 infos → latest+degraded', () => {
    const local = { version: '2.9.0', lastCheckedAt: null, addedAt: '2025-01-01T00:00:00Z' };
    const newer = { modId: 1915, version: '2.9.1', uploadedAt: '', fileId: 0 };
    expect(decideUpdateStatus(local, [newer]).status).toBe('outdated');
    expect(decideUpdateStatus({ ...local, version: '2.9.1' }, [newer]).status).toBe('latest');
    expect(decideUpdateStatus(local, [])).toMatchObject({ status: 'latest', degraded: true });
  });

  it('E-4 fetchLatestVersionViaGraphql：命中 version，errors/401/异常 → null', async () => {
    stubFetch(() => ok({ data: { mod: gqlPayload({ version: ' 2.9.1 ' }) } }));
    expect(await fetchLatestVersionViaGraphql(1915, 1303, 'k')).toBe('2.9.1');
    vi.unstubAllGlobals();

    for (const handler of [
      () => ok({ errors: [{ message: 'no' }] }),
      () => bad(401),
      () => { throw new Error('network'); },
    ]) {
      stubFetch(handler);
      expect(await fetchLatestVersionViaGraphql(1915, 1303, 'k')).toBeNull();
      vi.unstubAllGlobals();
    }
  });

  it('E-5 核心：local=2.9.0 / files primary=2.9.0 / GraphQL=2.9.1 → outdated 且 updateInfo=2.9.1', async () => {
    const graphqlBodies: Array<{ query: string; variables: Record<string, string> }> = [];
    const { calls } = stubFetch((call) => {
      if (call.url === APP_CONFIG.images.v2BaseUrl) {
        graphqlBodies.push(bodyOf(call));
        return ok({ data: { mod: gqlPayload({ version: '2.9.1' }) } });
      }
      return ok([file290, file291]);
    });
    const result = await detectModUpdate(makeLocalMod({ version: '2.9.0' }), 'k');
    expect(result.status).toBe('outdated');
    expect(result.updateInfo).toEqual({
      modId: 1915, version: '2.9.1',
      uploadedAt: '2026-02-01T00:00:00Z', fileId: 222,
    });
    expect(result.note).toBe('');
    expect(calls).toHaveLength(2);
    expect(calls.some((call) => call.url.endsWith('/files.json'))).toBe(true);
    expect(graphqlBodies[0].query).toContain('ModDetails');
    expect(graphqlBodies[0].variables).toEqual({ modId: '1915', gameId: '1303' });
    expect(calls.every((call) => !call.url.includes('download_link'))).toBe(true);
  });

  it('E-6 files 无 2.9.1 → uploadedAt=\'\' / fileId=0 仍靠版本号判 outdated', async () => {
    stubFetch((call) =>
      call.url === APP_CONFIG.images.v2BaseUrl
        ? ok({ data: { mod: gqlPayload({ version: '2.9.1' }) } })
        : ok([file290]),
    );
    const result = await detectModUpdate(makeLocalMod({ version: '2.9.0' }), 'k');
    expect(result.status).toBe('outdated');
    expect(result.updateInfo).toEqual({ modId: 1915, version: '2.9.1', uploadedAt: '', fileId: 0 });
  });

  it('E-7 GraphQL 失败 → 回退 pickLatestFile（primary 2.9.0 → latest，已知边界）', async () => {
    stubFetch((call) =>
      call.url === APP_CONFIG.images.v2BaseUrl
        ? ok({ errors: [{ message: 'no access' }] })
        : ok([file290, file291]),
    );
    const result = await detectModUpdate(makeLocalMod({ version: '2.9.0' }), 'k');
    expect(pickLatestFile([file290, file291])).toEqual(file290);
    expect(result.status).toBe('latest');
    expect(result.updateInfo?.version).toBe('2.9.0');
  });

  it('E-8 gameId 透传：detectModUpdate 第 3 参与 localMod.gameId 均生效', async () => {
    const variables: Record<string, string>[] = [];
    stubFetch((call) => {
      if (call.url === APP_CONFIG.images.v2BaseUrl) {
        variables.push(bodyOf(call).variables);
        return ok({ data: { mod: gqlPayload({ version: '2.9.1' }) } });
      }
      return ok([file290, file291]);
    });
    await detectModUpdate(makeLocalMod(), 'k', 4567);
    await detectAllUpdates([makeLocalMod({ id: 'g', gameId: 4567, lastCheckedAt: null })], 'k', vi.fn(), true);
    expect(variables).toHaveLength(2);
    expect(variables.every((v) => v.gameId === '4567')).toBe(true);
  });

  it('E-9 GraphQL 401 / 网络异常时主流程不崩且温和降级', async () => {
    stubFetch((call) => {
      if (call.url === APP_CONFIG.images.v2BaseUrl) return bad(401);
      return ok([]);
    });
    const result = await detectModUpdate(makeLocalMod(), 'SECRET_KEY');
    expect(result.status).toBe('latest');
    expect(result.degraded).toBe(true);
    expect(result.checkError).not.toMatch(/SECRET|401|HTTP|key/i);
  });
});
