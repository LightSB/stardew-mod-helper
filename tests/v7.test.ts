// @vitest-environment jsdom
/**
 * v7 纯函数单测（QA / 严过关）
 * 覆盖 DESIGN-v7 §6：需求0 归一化 / 需求1 About 抽取 / 需求2 作者兜底 /
 * 需求3 表格前置 / 需求1&6 buildParsedMod / 需求6 fetchModImages / 需求5 图片下载。
 * 仅新增测试，不修改任何业务源码。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG, apiPath } from '../src/config';
import { PREREQUISITE_DB } from '../src/data/prerequisites';
import { buildParsedMod } from '../src/services/modParser';
import { fetchModImages } from '../src/services/nexusApi';
import type { ModImage } from '../src/types/nexus';
import { extractAboutModDescription } from '../src/utils/aboutMod';
import { buildImageFilename, downloadImageByUrl } from '../src/utils/download';
import { formatAuthors, formatModAuthor } from '../src/utils/format';
import {
  normalizeLocalMod,
  normalizeUpdateStatus,
} from '../src/utils/normalizeLocalMod';
import { extractPrecisePrerequisites } from '../src/utils/precisePrerequisites';
import { parseRequirementsTable } from '../src/utils/requirementsTable';
import type { LocalMod } from '../src/types/workspace';
import { makeFile, makeMeta } from './fixtures';

const imagesConfig = APP_CONFIG.images as {
  enabled: boolean;
  maxImages: number;
  swipeThresholdPx: number;
  v2BaseUrl: string;
};
const originalImagesConfig = { ...imagesConfig };

interface FetchCall { url: string; init?: RequestInit }
function stubFetch(handler: (call: FetchCall) => unknown): {
  calls: FetchCall[];
  fn: ReturnType<typeof vi.fn>;
} {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init };
    calls.push(call);
    return await handler(call);
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}
function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 404): unknown {
  return { ok, status, json: async () => body };
}

/** jsdom 不实现 URL.createObjectURL：每条测试前安装可 spy 的桩，测试后还原原描述符。 */
const createObjectURL = vi.fn(() => 'blob:qa-image');
const revokeObjectURL = vi.fn(() => undefined);
function installObjectUrlStubs(): void {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
}
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
installObjectUrlStubs();

beforeEach(() => {
  installObjectUrlStubs();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.assign(imagesConfig, originalImagesConfig);
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

/* ==================================================== 需求0：防御性归一化 */
describe('需求0 · normalizeUpdateStatus', () => {
  it('0-1 更新状态：仅 outdated 原样保留，其余（含脏值）一律 latest', () => {
    expect(normalizeUpdateStatus('outdated')).toBe('outdated');
    for (const dirty of ['latest', 'unknown', null, undefined, 123, {}, 'OUTDATED']) {
      expect(normalizeUpdateStatus(dirty)).toBe('latest');
    }
  });

});

describe('需求0 · normalizeLocalMod', () => {



  it('0-6 fileTree 递归过滤非法节点且不读 Blob；非法可选字段不生成', () => {
    const blob = new Blob(['bytes']);
    const raw = {
      fileTree: [
        { nodeId: 'd1', name: 'dir', kind: 'dir', size: 99, children: [
          { nodeId: 'f1', name: 'a.txt', kind: 'file', size: 4, data: blob, mime: 'text/plain' },
          { nodeId: '', name: '', kind: 'file', size: 1 },
          { nodeId: 'bad', name: 'bad', kind: 'unknown', size: 1 },
          null, 'junk',
        ] },
        { nodeId: 'x', name: 'x', kind: 'dir' },
      ],
      note: 5, nameTranslated: null, groupPath: {},
    };
    const mod = normalizeLocalMod(raw);
    expect(mod.fileTree).toHaveLength(2);
    expect(mod.fileTree[0].children).toHaveLength(1);
    expect(mod.fileTree[0].children[0].data).toBe(blob);
    expect(mod.fileTree[0].children[0].mime).toBe('text/plain');
    expect(mod.fileTree[1].children).toEqual([]);
    expect(mod.note).toBeUndefined();
    expect(mod.nameTranslated).toBeUndefined();
    expect(mod.groupPath).toBeUndefined();
  });
});

/* ==================================================== 需求1：About 抽取 */
describe('需求1 · extractAboutModDescription', () => {
  it('1-1 显式 [h2]About this mod[/h2] + Requirements 断章 → 只返回 About 正文', () => {
    const desc = [
      '[h2]About this mod[/h2]',
      'A recolor of Tanga Forest Buildings featuring dark wood & stone.',
      '[h2]Requirements[/h2]',
      '[url=https://www.nexusmods.com/stardewvalley/mods/1915]Content Patcher[/url]',
    ].join('\n');
    const result = extractAboutModDescription(desc);
    expect(result).toContain('A recolor of Tanga Forest Buildings');
    expect(result).not.toContain('Requirements');
    expect(result).not.toContain('Content Patcher');
    expect(result).not.toContain('[h2]');
  });

  it('1-2 中文 [b]关于模组[/b] 标题与冒号形式命中', () => {
    const desc = '[b]关于本模组：[/b]\n这是中文说明。\n[h2]安装[/h2]\n解压即可。';
    expect(extractAboutModDescription(desc)).toBe('这是中文说明。');
    expect(extractAboutModDescription('About the mod: Nice mod\nCredits: Someone')).toBe('Nice mod');
  });

  it('1-3 无标题：取开头至第一个章节边界', () => {
    const desc = 'Intro paragraph for the mod.\n[h2]Requirements[/h2]\nSMAPI required.';
    expect(extractAboutModDescription(desc)).toBe('Intro paragraph for the mod.');
  });

  it('1-4 边界词表全覆盖（大小写不敏感）', () => {
    const boundaries = [
      'Requirements', 'Notes', 'Permissions and credits', 'Credits',
      'Installation', 'Changelog', 'Compatibility', 'Known issues', 'License',
    ];
    for (const boundary of boundaries) {
      const desc = `About text for ${boundary.toLowerCase()} case.\n[h2]${boundary.toLowerCase()}[/h2]\nTail content.`;
      const result = extractAboutModDescription(desc);
      expect(result, `边界词 ${boundary} 应截断`).not.toContain('Tail content');
      expect(result).toContain('About text');
    }
  });

  it('1-5 BBCode [url]/[img]/[*] 与 HTML 实体被正确 strip', () => {
    const desc = '[b]About this mod[/b]\n[url=https://x.example]Link text[/url] [img]https://x/a.png[/img] &nbsp;Tom &amp; Jerry [*] item';
    const result = extractAboutModDescription(desc);
    expect(result).toContain('Link text');
    expect(result).toContain('Tom & Jerry');
    expect(result).toContain('•');
    expect(result).not.toContain('[');
    expect(result).not.toContain('&nbsp;');
    // stripBBCode 的既有契约是剥离标签、保留标签内文本（图片 URL 作为文本保留）。
    expect(result).not.toContain('[img]');
    expect(result).not.toContain('[/img]');
  });

  it('1-6 全是章节标题无正文 → 回退整段 stripBBCode；非字符串/空 → 空串', () => {
    const desc = '[h2]About this mod[/h2]\n[h2]Requirements[/h2]';
    expect(extractAboutModDescription(desc)).toContain('About this mod');
    expect(extractAboutModDescription(desc)).toContain('Requirements');
    expect(extractAboutModDescription('')).toBe('');
    expect(extractAboutModDescription(null as unknown as string)).toBe('');
    expect(extractAboutModDescription(undefined as unknown as string)).toBe('');
    expect(extractAboutModDescription(123 as unknown as string)).toBe('');
  });

  it('1-7 纯函数：不改入参、零 fetch', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const desc = '[h2]About this mod[/h2]\nBody text.\n[h2]Notes[/h2]\nNote.';
    const snapshot = desc.slice();
    extractAboutModDescription(desc);
    expect(desc).toBe(snapshot);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/* ==================================================== 需求2：作者兜底 */
describe('需求2 · formatModAuthor', () => {
  const author = (name: string, user_id = 1) => ({ user_id, name });

  it('2-1 authors[].name 优先：1/2/3 位按 formatAuthors 规则', () => {
    expect(formatModAuthor([author('A')])).toBe('A');
    expect(formatModAuthor([author('A'), author('B', 2)])).toBe('A · B');
    expect(formatModAuthor([author('A'), author('B', 2), author('C', 3)])).toBe('A · B 等 3 人');
  });

  it('2-2 authors 空/全空名 → uploaded_by 兜底并 trim', () => {
    expect(formatModAuthor([], 'norulesnakey')).toBe('norulesnakey');
    expect(formatModAuthor([author('')], '  X  ')).toBe('X');
    expect(formatModAuthor(null, ' Uploader ')).toBe('Uploader');
    expect(formatModAuthor(undefined, 'Uploader')).toBe('Uploader');
  });

  it('2-3 两者都空/非法类型 → 未知作者；uploaded_by 非字符串不参与', () => {
    expect(formatModAuthor([], null)).toBe('未知作者');
    expect(formatModAuthor(undefined)).toBe('未知作者');
    expect(formatModAuthor(null, '   ')).toBe('未知作者');
    expect(formatModAuthor([], 123 as unknown as string)).toBe('未知作者');
    expect(formatModAuthor([], {} as unknown as string)).toBe('未知作者');
  });

  it('2-4 formatAuthors 旧行为零回归', () => {
    expect(formatAuthors([])).toBe('未知作者');
    expect(formatAuthors([author(' A '), author('B', 2)])).toBe('A · B');
    expect(formatAuthors([author('A'), author('B', 2), author('C', 3)])).toBe('A · B 等 3 人');
  });
});

/* ==================================================== 需求3：表格前置 */
const TABLE_DESC = [
  '[h2]Requirements[/h2]',
  '[table]',
  '[tr][th]Mod requirements[/th][th]Notes[/th][/tr]',
  '[tr][td][url=https://www.nexusmods.com/stardewvalley/mods/1915]Content Patcher[/url][/td][td]Only for CP[/td][/tr]',
  '[tr][td]SMAPI - Stardew Modding API[/td][td]Must install first[/td][/tr]',
  '[tr][td]Alternative Textures[/td][td]Optional[/td][/tr]',
  '[/table]',
].join('\n');

describe('需求3 · parseRequirementsTable', () => {
  it('3-1 跳过表头，解析名称 / note / 行内 modId', () => {
    const rows = parseRequirementsTable(TABLE_DESC);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ name: 'Content Patcher', note: 'Only for CP', modIds: [1915] });
    expect(rows[1]).toMatchObject({ name: 'SMAPI - Stardew Modding API', note: 'Must install first', modIds: [] });
    expect(rows[2]).toMatchObject({ name: 'Alternative Textures', note: 'Optional' });
  });

  it('3-2 [th] 表头、大小写标签、CRLF、多表格块、重复行去重', () => {
    const desc = [
      '[TABLE][TR][TD]REQUIREMENTS[/TD][TD]NOTES[/TD][/TR]',
      '[TR][TD][url=https://www.nexusmods.com/stardewvalley/mods/2400]SMAPI[/url][/TD][TD]base[/TD][/TR][/TABLE]',
      '[table][tr][td]Content Patcher[/td][td]CP[/td][/tr][/table]',
      '[table][tr][td][url=https://www.nexusmods.com/stardewvalley/mods/2400]SMAPI[/url][/td][td]base[/td][/tr][/table]',
    ].join('\r\n');
    const rows = parseRequirementsTable(desc);
    expect(rows.map((row) => row.name)).toEqual(['SMAPI', 'Content Patcher']);
    expect(rows[0].modIds).toEqual([2400]);
  });

  it('3-3 无表格 / 非字符串 / 空串 → []；不改入参、零 fetch', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const snapshot = TABLE_DESC.slice();
    expect(parseRequirementsTable('[h2]Requirements[/h2]\nRequires SMAPI.')).toEqual([]);
    expect(parseRequirementsTable('')).toEqual([]);
    expect(parseRequirementsTable(null as unknown as string)).toEqual([]);
    expect(TABLE_DESC).toBe(snapshot);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('需求3 · extractPrecisePrerequisites 合并表格', () => {
  it('3-4 表格 ID 行 modId 1915、名称取表格原文、note 取表格 Notes', () => {
    const result = extractPrecisePrerequisites(TABLE_DESC, PREREQUISITE_DB);
    const cp = result.find((item) => item.modId === 1915);
    expect(cp).toMatchObject({
      modId: 1915, name: 'Content Patcher', note: 'Only for CP',
      url: apiPath.modPage(1915), source: 'requirement-id',
    });
  });

  it('3-5 无 ID 行按 DB 严格别名命中：SMAPI 2400，note 表格优先', () => {
    const result = extractPrecisePrerequisites(TABLE_DESC, PREREQUISITE_DB);
    const smapi = result.find((item) => item.modId === 2400);
    expect(smapi).toMatchObject({
      modId: 2400, name: 'SMAPI - Stardew Modding API',
      note: 'Must install first', source: 'knowledge',
    });
  });

  it('3-6 无 ID 且不在 DB 的 Alternative Textures 不生成条目', () => {
    const result = extractPrecisePrerequisites(TABLE_DESC, PREREQUISITE_DB);
    expect(result.some((item) => item.name.includes('Alternative Textures'))).toBe(false);
    expect(result.map((item) => item.modId)).toEqual([1915, 2400]);
  });

  it('3-7 无表格 → 与 v6 行为完全一致；表格与文本重复按 modId 去重', () => {
    const v6Desc = '[h2]Requirements[/h2]\nRequires Content Patcher.';
    expect(extractPrecisePrerequisites(v6Desc, PREREQUISITE_DB)).toEqual([
      { modId: 1915, name: 'Content Patcher', url: apiPath.modPage(1915), source: 'knowledge' },
    ]);
    const withTable = `${TABLE_DESC}\n[h2]Notes[/h2]\n[url=https://www.nexusmods.com/stardewvalley/mods/1915]CP again[/url]`;
    const result = extractPrecisePrerequisites(withTable, PREREQUISITE_DB);
    expect(result.filter((item) => item.modId === 1915)).toHaveLength(1);
  });

  it('3-8 纯函数：零 fetch、不改 DB', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const snapshot = JSON.stringify(PREREQUISITE_DB);
    extractPrecisePrerequisites(TABLE_DESC, PREREQUISITE_DB);
    expect(JSON.stringify(PREREQUISITE_DB)).toBe(snapshot);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/* ==================================================== 需求1/6：buildParsedMod */
describe('需求1/6 · buildParsedMod', () => {
  const multiSectionDesc = [
    '[h2]About this mod[/h2]',
    'A recolor of Tanga Forest Buildings featuring dark wood.',
    '[h2]Requirements[/h2]',
    'Requires Content Patcher.',
  ].join('\n');

  it('1-8 aboutModDescription 计算且 fullDescription 保留整段', () => {
    const parsed = buildParsedMod(1915, makeMeta({ description: multiSectionDesc }), []);
    expect(parsed.aboutModDescription).toBe('A recolor of Tanga Forest Buildings featuring dark wood.');
    expect(parsed.fullDescription).not.toBe(parsed.aboutModDescription);
    expect(parsed.fullDescription).toContain('Requirements');
  });

  it('6-1 images=[] + picture_url 有值 → 兜底单图；picture_url=null → []', () => {
    const withPic = buildParsedMod(1915, makeMeta({ picture_url: 'https://cdn.example/a.png' }), [], []);
    expect(withPic.images).toEqual([{ url: 'https://cdn.example/a.png' }]);
    const noPic = buildParsedMod(1915, makeMeta({ picture_url: null }), [], []);
    expect(noPic.images).toEqual([]);
  });

  it('6-2 传入多图原样保留，过滤无 url 的脏元素', () => {
    const images: ModImage[] = [
      { url: 'https://cdn.example/1.png', description: 'one' },
      { url: 'https://cdn.example/2.png' },
    ];
    const dirty = [images[0], { description: 'no url' }, null, images[1]] as unknown as ModImage[];
    const parsed = buildParsedMod(1915, makeMeta({ picture_url: 'https://cdn.example/fallback.png' }), [makeFile(1, 'main.zip')], dirty);
    expect(parsed.images).toEqual(images);
  });

  it('6-3 第 4 参向后兼容：旧 3 参调用仍可用', () => {
    const parsed = buildParsedMod(1915, makeMeta(), [makeFile(1, 'main.zip', { is_primary: true })]);
    expect(parsed.images).toEqual([]);
    expect(parsed.mainFile?.file_id).toBe(1);
  });
});

/* ==================================================== 需求6：fetchModImages */
describe('需求6 · fetchModImages（v2 GraphQL 独立 fetch）', () => {
  it('6-4 enabled=false → [] 且零 fetch', async () => {
    imagesConfig.enabled = false;
    const { fn, calls } = stubFetch(() => jsonResponse({ data: { mod: { modImages: [] } } }));
    expect(await fetchModImages(1915, 'secret-key')).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(fn).not.toHaveBeenCalled();
  });

  it('6-5 v8 成功路径：POST v2BaseUrl、apikey 仅走 header、ID 标量 query 变量正确', async () => {
    const { calls } = stubFetch(() => jsonResponse({
      data: { mod: { pictureUrl: 'https://cdn.example/1.png' } },
    }));
    const result = await fetchModImages(1915, 'secret-key');
    expect(result).toEqual([{ url: 'https://cdn.example/1.png' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(APP_CONFIG.images.v2BaseUrl);
    expect(calls[0].url).not.toContain('secret-key');
    expect(calls[0].init?.method).toBe('POST');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.apikey).toBe('secret-key');
    expect(headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(String(calls[0].init?.body)) as {
      query: string;
      variables: { modId: string; gameId: string };
    };
    expect(body.query).toContain('ModImages');
    expect(body.query).toContain('mod(modId: $modId, gameId: $gameId)');
    expect(body.query).not.toContain('gameDomain');
    expect(body.query).not.toContain('modImages');
    expect(body.variables).toEqual({ modId: '1915', gameId: '1303' });
    expect(JSON.stringify(body)).not.toContain('secret-key');
  });

  it('6-6 失败全部回退 []：HTTP 401/404、GraphQL errors、json 异常、网络异常', async () => {
    stubFetch(() => jsonResponse({}, false, 401));
    expect(await fetchModImages(1915, 'k')).toEqual([]);
    vi.unstubAllGlobals();

    stubFetch(() => jsonResponse({ errors: [{ message: 'no access' }] }));
    expect(await fetchModImages(1915, 'k')).toEqual([]);
    vi.unstubAllGlobals();

    stubFetch(() => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }));
    expect(await fetchModImages(1915, 'k')).toEqual([]);
    vi.unstubAllGlobals();

    stubFetch(() => { throw new Error('network down'); });
    expect(await fetchModImages(1915, 'k')).toEqual([]);
  });

  it('6-7 v8 单图契约：pictureUrl 优先 / thumbnailLargeUrl→thumbnailUrl 兜底 / 非 http 过滤 / 恒 1 张', async () => {
    stubFetch(() => jsonResponse({ data: { mod: { modImages: 'not-an-array' } } }));
    expect(await fetchModImages(1915, 'k')).toEqual([]);
    vi.unstubAllGlobals();

    // 非 http(s) 的 pictureUrl 丢弃 → thumbnailLargeUrl 兜底（N 网无 mod 级图片数组）。
    stubFetch(() => jsonResponse({ data: { mod: {
      pictureUrl: '/relative.png',
      thumbnailLargeUrl: 'https://cdn.example/large.png',
      thumbnailUrl: 'https://cdn.example/small.png',
    } } }));
    expect(await fetchModImages(1915, 'k')).toEqual([{ url: 'https://cdn.example/large.png' }]);
    vi.unstubAllGlobals();

    // 仅 thumbnailUrl 合法 → 兜底命中；即便 maxImages=2 也恒为 1 张。
    stubFetch(() => jsonResponse({ data: { mod: {
      pictureUrl: 'ftp://cdn.example/a.png',
      thumbnailUrl: 'https://cdn.example/small.png',
    } } }));
    imagesConfig.maxImages = 2;
    expect(await fetchModImages(1915, 'k')).toEqual([{ url: 'https://cdn.example/small.png' }]);
    vi.unstubAllGlobals();

    // 全部非法 URL → []。
    stubFetch(() => jsonResponse({ data: { mod: {
      pictureUrl: 'ftp://cdn.example/a.png',
      thumbnailLargeUrl: 'javascript:alert(1)',
      thumbnailUrl: '//cdn.example/x.png',
    } } }));
    expect(await fetchModImages(1915, 'k')).toEqual([]);
  });

  it('6-8 非法 modId / 空 key 不发请求', async () => {
    const { calls } = stubFetch(() => jsonResponse({ data: { mod: { modImages: [] } } }));
    expect(await fetchModImages(0, 'k')).toEqual([]);
    expect(await fetchModImages(1.5, 'k')).toEqual([]);
    expect(await fetchModImages(1915, '')).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('需求6 · resolveMods 并发取图链路（静态契约，hook 级 mock 省略）', () => {
  it('6-9 v8：resolveMods 与重解析均三路并发（files/images/GraphQL）并把第 5 参 graphql 传入 buildParsedMod', () => {
    const source = readFileSync(join(process.cwd(), 'src/hooks/useAppState.tsx'), 'utf-8');
    const concurrentCalls = source.match(/Promise\.all\(\[\s*fetchFiles[\s\S]*?fetchModImages[\s\S]*?fetchGraphqlMod[\s\S]*?\]\)/g);
    expect(concurrentCalls?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source).toContain('buildParsedMod(id, meta, files, images, graphql)');
    expect(source).toContain('buildParsedMod(entry.modId, meta, files, images, graphql)');
  });
});

/* ==================================================== 需求5：图片下载 */
describe('需求5 · downloadImageByUrl / buildImageFilename', () => {
  function anchorClicks(): { clicked: Array<{ href: string; download: string }>; restore: () => void } {
    const clicked: Array<{ href: string; download: string }> = [];
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement): void {
      clicked.push({ href: this.href, download: this.download });
    };
    return { clicked, restore: () => { HTMLAnchorElement.prototype.click = original; } };
  }

  it('5-1 成功：fetch → blob → objectURL → <a download> click → revoke', async () => {
    const hooks = anchorClicks();
    try {
      const blob = new Blob(['image']);
      const fetchMock = vi.fn(async () => ({ blob: async () => blob })) as unknown as ReturnType<typeof vi.fn>;
      vi.stubGlobal('fetch', fetchMock);
      await downloadImageByUrl('https://cdn.example/a.png', 'Mod-1.jpg');
      expect(fetchMock).toHaveBeenCalledWith('https://cdn.example/a.png', { mode: 'cors' });
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      expect(hooks.clicked).toEqual([{ href: 'blob:qa-image', download: 'Mod-1.jpg' }]);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:qa-image');
    } finally {
      hooks.restore();
    }
  });

  it('5-2 fetch 失败 → 回退原 URL 下载，不创建 objectURL；fetch 不带 apikey', async () => {
    const hooks = anchorClicks();
    try {
      const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => { throw new Error('CORS blocked'); });
      vi.stubGlobal('fetch', fetchMock);
      await downloadImageByUrl('https://cdn.example/a.png', 'Mod-2.jpg');
      expect(hooks.clicked).toEqual([{ href: 'https://cdn.example/a.png', download: 'Mod-2.jpg' }]);
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(revokeObjectURL).not.toHaveBeenCalled();
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect(init).toEqual({ mode: 'cors' });
      expect(JSON.stringify(init)).not.toContain('apikey');
    } finally {
      hooks.restore();
    }
  });

  it('5-3 无效 url → 无 fetch / 无 DOM 副作用', async () => {
    const hooks = anchorClicks();
    try {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      await downloadImageByUrl('', 'Mod.jpg');
      await downloadImageByUrl(null as unknown as string, 'Mod.jpg');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(hooks.clicked).toEqual([]);
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(revokeObjectURL).not.toHaveBeenCalled();
    } finally {
      hooks.restore();
    }
  });

  it('5-4 buildImageFilename：清洗非法字符、空格折叠、页码兜底', () => {
    expect(buildImageFilename('Northwoods: Buildings / Set', 1)).toBe('Northwoods-Buildings-Set-1.jpg');
    expect(buildImageFilename('  A  B  ', 0)).toBe('A-B-1.jpg');
    expect(buildImageFilename('///', 3)).toBe('mod-3.jpg');
  });
});

/* 环境清理：把 URL 桩还原，避免污染同 worker 内其他测试文件。 */
afterEach(() => {
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'createObjectURL');
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});
