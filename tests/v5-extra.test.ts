// @vitest-environment jsdom
/**
 * v5 补充测试（QA / 严过关）
 * 与 tests/v5.test.ts 的 16 例互补，覆盖 v5.test.ts 未断言到的分支：
 *  A2 requirements 标题变体 / [list] 拆条 / Notes 标题 / 纯函数零 fetch
 *  B2 翻译成功路径 / 段级缓存 / 请求构造隐私 / 分段串行 / 5xx+AbortError+脏JSON 分级
 *  C2 findManifestPath 子目录深层 / 大小写 / 非法JSON回填 / 只读 / extractManifest
 *  D2 decideUpdateStatus emptyMessage / detectModUpdate 零 download_link + fetch 次数
 *  E  buildParsedMod 换源（BBCode 真实解析 / 投影 / fullDescription 全文 / 不调 detectPrerequisites）
 *  F  useDebouncedCallback 防抖（最后一次参数 / 到点执行 / cancel / 卸载清理）
 *  G/H 历史零残留 + 数据层完好 + 全局安全静态回归
 * 仅新增测试，不修改任何业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG, apiPath } from '../src/config';
import { useDebouncedCallback, type DebouncedCallback } from '../src/hooks/useDebouncedCallback';
import { buildParsedMod } from '../src/services/modParser';
import {
  clearTranslationCache,
  splitSegments,
  translateText,
  translationErrorMessage,
} from '../src/services/translationService';
import {
  decideUpdateStatus,
  detectModUpdate,
  UPDATE_MESSAGES,
} from '../src/services/updateService';
import { extractManifest, findManifestPath } from '../src/services/zipService';
import { TranslationError, type ParsedMod } from '../src/types/domain';
import type { ModFile } from '../src/types/nexus';
import type { FSTreeNode, LocalMod, Manifest, UpdateInfo } from '../src/types/workspace';
import { stripBBCode } from '../src/utils/bbcode';
import { extractNotes, extractRequirements, parseRequirementsInfo } from '../src/utils/requirements';
import { makeFile, makeMeta } from './fixtures';

// React 18 要求显式声明测试环境，否则 act(...) 仅告警而不真正 flush（卸载清理会假阳性）。
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = process.cwd();
function readSrc(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf-8');
}
function collectSrcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSrcFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearTranslationCache();
});

/* ------------------------------------------------------------------ 公共夹具 */

interface FetchCall {
  url: string;
  init?: RequestInit;
}
interface FetchOutcome {
  status: number;
  body: unknown;
  throwJson?: boolean;
}
function stubFetchFull(
  handler: (call: FetchCall, index: number) => FetchOutcome,
): { calls: FetchCall[]; mock: ReturnType<typeof vi.fn> } {
  const calls: FetchCall[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init };
    calls.push(call);
    const outcome = handler(call, calls.length - 1);
    return {
      ok: outcome.status >= 200 && outcome.status < 300,
      status: outcome.status,
      json: async () => {
        if (outcome.throwJson) {
          throw new Error('invalid json');
        }
        return outcome.body;
      },
    } as Response;
  });
  vi.stubGlobal('fetch', mock);
  return { calls, mock };
}
function okBody(text: string): unknown {
  return { responseData: { translatedText: text }, responseStatus: 200, responseDetails: 'OK' };
}
function fileNode(name: string, text = '{}'): FSTreeNode {
  const blob = new Blob([text], { type: 'application/json' });
  return { nodeId: `n-${name}`, name, kind: 'file', children: [], data: blob, size: blob.size };
}
function dirNode(name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId: `d-${name}`, name, kind: 'dir', children, size: 0 };
}
function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-1',
    name: 'Demo Mod',
    author: 'Tester',
    version: '1.0.0',
    description: 'demo',
    manifest: null,
    updateKeys: ['Nexus:1915'],
    nexusModIds: [1915],
    fileTree: [],
    fileCount: 1,
    totalSize: 100,
    rootFolder: 'DemoFolder',
    source: 'folder-zip',
    uniqueId: 'demo.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}
function makeUpdateInfo(overrides: Partial<UpdateInfo> = {}): UpdateInfo {
  return {
    modId: 1915,
    version: '1.0.0',
    uploadedAt: '2024-01-01T00:00:00Z',
    fileId: 1,
    ...overrides,
  };
}

/* ============================================================ A2. requirements 补充 */

describe('A2. requirements —— v5.test.ts 未覆盖的标题变体与纯函数性', () => {
  it('A2-1 六种标题形式（h2/b/冒号/中文要求/前置/Dependencies）均提取 GMCM modId 5098', () => {
    const headings = [
      '[h2]Requirements[/h2]',
      '[b]Requirements[/b]',
      'Requirements:',
      '要求:',
      '前置',
      'Dependencies:',
    ];
    for (const heading of headings) {
      const desc = `${heading}\n[url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]`;
      const items = extractRequirements(desc);
      expect(items.length, `标题=${heading}`).toBeGreaterThan(0);
      expect(items[0].text).toContain('GMCM');
      expect(items[0].modIds).toContain(5098);
      expect(items[0].urls).toContain(apiPath.modPage(5098));
    }
  });

  it('A2-2 [list][*] 拆条、去重保序，且截取止于 Notes 标题', () => {
    const desc = [
      '[h2]Requirements[/h2]',
      '[list]',
      '[*][url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]',
      '[*]Content Patcher',
      '[*]Content Patcher',
      '[/list]',
      '[h2]Notes[/h2]',
      '这一行是说明不应混入前置',
    ].join('\n');
    const items = extractRequirements(desc);
    expect(items.map((item) => item.text)).toEqual(['GMCM', 'Content Patcher']);
    expect(items.every((item) => !item.text.includes('不应混入'))).toBe(true);
  });

  it('A2-3 extractNotes 识别 h2/注意/已知问题/Known Issues，纯文本条目保留', () => {
    const headings = ['[h2]Notes[/h2]', '注意:', '已知问题', 'Known Issues'];
    for (const heading of headings) {
      const notes = extractNotes(
        `${heading}\nSee [url=https://www.nexusmods.com/stardewvalley/mods/2400]SMAPI[/url]`,
      );
      expect(notes.length, `标题=${heading}`).toBeGreaterThan(0);
      expect(notes[0].modIds).toContain(2400);
      expect(notes[0].text).toContain('SMAPI');
    }
    const plain = extractNotes('[h2]Notes[/h2]\nJust a plain text note');
    expect(plain).toEqual([{ text: 'Just a plain text note', modIds: [] }]);
  });

  it('A2-4 非字符串输入与无标题均返回空，parseRequirementsInfo 不发任何 fetch', () => {
    expect(extractRequirements(undefined as never)).toEqual([]);
    expect(extractRequirements(null as never)).toEqual([]);
    expect(extractRequirements(123 as never)).toEqual([]);
    expect(extractNotes(null as never)).toEqual([]);
    expect(parseRequirementsInfo(undefined as never)).toEqual({
      requirements: [],
      notes: [],
      source: 'nexus-description',
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const info = parseRequirementsInfo(
      '[h2]Requirements[/h2]\n[url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]',
    );
    expect(info.requirements[0].modIds).toEqual([5098]);
    expect(info.source).toBe('nexus-description');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/* ============================================================ B2. translationService 补充 */

describe('B2. translationService —— 成功路径 / 缓存 / 隐私 / 分段串行 / 错误分级', () => {
  it('B2-1 成功响应 → text/engine/sourceLang/targetLang/segments/translatedAt 齐全', async () => {
    const { calls } = stubFetchFull(() => ({ status: 200, body: okBody('你好') }));
    const result = await translateText('hello world');
    expect(result.text).toBe('你好');
    expect(result.engine).toBe('mymemory');
    expect(result.sourceLang).toBe('en');
    expect(result.targetLang).toBe('zh-CN');
    expect(result.segments).toBeGreaterThanOrEqual(1);
    expect(result.translatedAt).toMatch(/Z$/);
    expect(calls.length).toBe(result.segments);
  });

  it('B2-2 段级缓存：相同文本二次调用 fetch 次数不增加；clearTranslationCache 后重新请求', async () => {
    const { calls } = stubFetchFull(() => ({ status: 200, body: okBody('译文') }));
    await translateText('cache me once');
    const firstCount = calls.length;
    expect(firstCount).toBeGreaterThanOrEqual(1);
    await translateText('cache me once');
    expect(calls.length).toBe(firstCount);
    clearTranslationCache();
    await translateText('cache me once');
    expect(calls.length).toBeGreaterThan(firstCount);
  });

  it('B2-3 请求构造隐私铁律：GET query only，无 headers/body，无 Key/token，console 不打印文本', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const secret = 'PRIVATE_DESCRIPTION_SECRET_TOKEN';
    const { calls } = stubFetchFull(() => ({ status: 200, body: okBody('译文') }));

    await translateText(secret);

    expect(calls.length).toBeGreaterThanOrEqual(1);
    const first = calls[0];
    expect(first.url).toContain('api.mymemory.translated.net');
    expect(first.url).toContain('langpair=en%7Czh-CN');
    expect(first.url).toContain(encodeURIComponent(secret));
    expect(first.init?.method).toBeUndefined(); // GET 默认，无显式 method
    expect(first.init?.headers).toBeUndefined();
    expect(first.init?.body).toBeUndefined();
    expect(JSON.stringify(first.init ?? {})).not.toMatch(/apikey|authorization|token/i);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('B2-4 分段串行：fetch 次数 = 段数，译文按 joinSeparator 顺序拼接', async () => {
    let index = 0;
    const { calls } = stubFetchFull(() => ({ status: 200, body: okBody(`T${++index}`) }));
    const longText = Array.from(
      { length: 40 },
      (_, i) => `Sentence number ${i} carries enough bytes to force splitting. `,
    ).join('\n\n');
    const segs = splitSegments(longText);
    expect(segs.length).toBeGreaterThan(1);

    const result = await translateText(longText);
    expect(calls.length).toBe(segs.length);
    expect(result.segments).toBe(segs.length);
    expect(result.text).toBe(
      Array.from({ length: segs.length }, (_, i) => `T${i + 1}`).join(APP_CONFIG.translation.joinSeparator),
    );
  });

  it('B2-5 错误分级补全：5xx/AbortError→network，脏JSON/字段缺失→parse，quotaFinished→quota，RATE→rate-limited', async () => {
    stubFetchFull(() => ({ status: 503, body: {} }));
    await expect(translateText('server-error')).rejects.toMatchObject({ code: 'network' });
    clearTranslationCache();

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))),
    );
    await expect(translateText('abort-error')).rejects.toMatchObject({ code: 'network' });
    clearTranslationCache();

    stubFetchFull(() => ({ status: 200, body: {}, throwJson: true }));
    await expect(translateText('dirty-json')).rejects.toMatchObject({ code: 'parse' });
    clearTranslationCache();

    stubFetchFull(() => ({ status: 200, body: { responseStatus: 200 } }));
    await expect(translateText('missing-field')).rejects.toMatchObject({ code: 'parse' });
    clearTranslationCache();

    stubFetchFull(() => ({ status: 200, body: { responseStatus: 200, quotaFinished: true } }));
    await expect(translateText('quota-finished')).rejects.toMatchObject({ code: 'quota' });
    clearTranslationCache();

    stubFetchFull(() => ({
      status: 429,
      body: { responseStatus: 429, responseDetails: 'RATE LIMIT EXCEEDED' },
    }));
    await expect(translateText('rate')).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('B2-6 splitSegments 默认 450 字节上限 / 按段落句子切 / 不切断代理对 / 中文多字节度量', () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const ascii = splitSegments('a'.repeat(1000));
    expect(ascii.length).toBeGreaterThan(1);
    expect(ascii.every((s) => encoder.encode(s).length <= APP_CONFIG.translation.maxSegmentBytes)).toBe(true);

    // 按句子断句后用 \n 重新连接（'. ' → '.\n'）
    expect(splitSegments('A. B. C. D.')).toEqual(['A.\nB.\nC.\nD.']);

    // 代理对（emoji 4 字节）按码点硬切，不产生孤立代理
    const emoji = '😀'.repeat(100);
    const emojiSegs = splitSegments(emoji, 10);
    expect(emojiSegs.length).toBeGreaterThan(1);
    for (const seg of emojiSegs) {
      const bytes = encoder.encode(seg);
      expect(bytes.length).toBeLessThanOrEqual(10);
      expect(() => decoder.decode(bytes)).not.toThrow();
    }
    expect(emojiSegs.join('')).toBe(emoji);

    // 中文 UTF-8 三字节：按字节而非字符度量
    const chinese = splitSegments('中'.repeat(50), 20);
    expect(chinese.every((s) => encoder.encode(s).length <= 20)).toBe(true);
  });

  it('B2-7 五类文案不含原文片段、不含任何 key/token 字样', () => {
    const codes = ['too-long', 'quota', 'network', 'parse', 'rate-limited'] as const;
    for (const code of codes) {
      const msg = translationErrorMessage(
        new TranslationError(code, 'SECRET_APIKEY_TOKEN_原文片段'),
      );
      expect(msg).not.toContain('SECRET');
      expect(msg).not.toContain('原文片段');
      expect(msg.toLowerCase()).not.toMatch(/apikey|token|authorization/);
    }
  });
});

/* ============================================================ C2. findManifestPath / extractManifest 补充 */

describe('C2. findManifestPath —— 用户报的 bug 场景与 extractManifest 回填', () => {
  const manifest = JSON.stringify({ Name: 'Nested Mod', Version: '2.0.0', UniqueID: 'nested.mod' });

  it('C2-1 Mod/Mod/manifest.json（顶层文件夹已剥离）→ depth=1、foundPath 正确、Name 解析正确', async () => {
    // 真实场景：parseModsZip 剥离顶层文件夹后，manifest 位于内层 Mod/ 子目录
    const tree = [dirNode('Mod', [fileNode('manifest.json', manifest)])];
    const lookup = findManifestPath(tree);
    expect(lookup).toMatchObject({ foundPath: 'Mod/manifest.json', depth: 1 });
    expect(lookup.node?.name).toBe('manifest.json');

    const parsed = await extractManifest(tree);
    expect(parsed).toMatchObject({ foundPath: 'Mod/manifest.json', depth: 1 });
    expect(parsed.manifest).toMatchObject({
      Name: 'Nested Mod',
      Version: '2.0.0',
      UniqueID: 'nested.mod',
    });
  });

  it('C2-2 多层嵌套 ≤maxDepth(3) 能找到，depth 精确；超过则未找到', () => {
    const atMax = [
      dirNode('a', [dirNode('b', [dirNode('c', [fileNode('manifest.json', manifest)])])]),
    ];
    expect(findManifestPath(atMax)).toMatchObject({
      foundPath: 'a/b/c/manifest.json',
      depth: APP_CONFIG.manifest.maxDepth,
    });
    const tooDeep = [
      dirNode('a', [
        dirNode('b', [dirNode('c', [dirNode('d', [fileNode('manifest.json', manifest)])])]),
      ]),
    ];
    expect(findManifestPath(tooDeep)).toEqual({ node: null, foundPath: '', depth: -1 });
  });

  it('C2-3 大小写不敏感 MANIFEST.JSON，非法 JSON 仍回填 foundPath/depth 且 manifest=null', async () => {
    const upper = [fileNode('MANIFEST.JSON', manifest)];
    expect(findManifestPath(upper)).toMatchObject({ foundPath: 'MANIFEST.JSON', depth: 0 });
    expect((await extractManifest(upper)).manifest?.Name).toBe('Nested Mod');

    const invalid = [dirNode('Mod', [fileNode('manifest.json', '{ not json')])];
    const parsed = await extractManifest(invalid);
    expect(parsed.manifest).toBeNull();
    expect(parsed).toMatchObject({ foundPath: 'Mod/manifest.json', depth: 1 });
    expect(parsed.reason).toBeTruthy();
  });

  it('C2-4 跳过 __MACOSX / .DS_Store / ._manifest.json，且 findManifestPath 只读不改入参树', () => {
    const systemOnly = [
      fileNode('.DS_Store'),
      fileNode('._manifest.json', manifest),
      dirNode('__MACOSX', [fileNode('manifest.json', manifest)]),
    ];
    expect(findManifestPath(systemOnly)).toEqual({ node: null, foundPath: '', depth: -1 });

    const tree = [
      dirNode('zzz', [fileNode('manifest.json', manifest)]),
      fileNode('manifest.json', manifest),
    ];
    const snapshot = JSON.stringify(tree, (key, value) => (key === 'data' ? '[blob]' : value));
    findManifestPath(tree);
    expect(JSON.stringify(tree, (key, value) => (key === 'data' ? '[blob]' : value))).toBe(snapshot);
  });
});

/* ============================================================ D2. updateService 补充 */

describe('D2. updateService —— emptyMessage 注入与 detectModUpdate 零 download_link', () => {
  const local = { version: '1.0.0', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z' };

  it('D2-1 decideUpdateStatus：空 latest → latest + degraded 温和文案；本地版本高→latest', () => {
    const empty = decideUpdateStatus(local, []);
    expect(empty.status).toBe('latest');
    expect(empty.degraded).toBe(true);
    // 【v37/A3】全部失败明确「检测未完成」，不再温和谎报「暂未获取」。
    expect(empty.checkError).toBe(UPDATE_MESSAGES.incomplete);

    const localNewer = decideUpdateStatus({ ...local, version: '2.0.0' }, [makeUpdateInfo({ version: '1.0.0' })]);
    expect(localNewer.status).toBe('latest');
    expect(localNewer).not.toMatchObject({ status: 'outdated' });
  });

  it('D2-2 无 manifest / 无 Nexus 键 → latest + degraded + noManifest，且 fetch 次数 0', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const r1 = await detectModUpdate(makeLocalMod({ manifest: null }), 'key');
    const r2 = await detectModUpdate(makeLocalMod({ nexusModIds: [] }), 'key');
    expect(r1).toMatchObject({ status: 'latest', checkError: UPDATE_MESSAGES.noManifest, degraded: true });
    expect(r2).toMatchObject({ status: 'latest', checkError: UPDATE_MESSAGES.noManifest, degraded: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('D2-3 全程只请求 files.json，绝不触达 download_link.json（spy URL）', async () => {
    const files: ModFile[] = [
      makeFile(10, 'main.zip', { is_primary: true, version: '1.1.0', uploaded_at: '2024-06-01T00:00:00Z' }),
    ];
    const { calls } = stubFetchFull(() => ({ status: 200, body: files }));
    const mod = makeLocalMod({ manifest: {} as Manifest, nexusModIds: [1915, 2400] });
    const result = await detectModUpdate(mod, 'key');
    expect(result.status).toBe('outdated');
    // v8：2 个 modId × 双源 = 4 次请求（files.json + v2 GraphQL），无 download_link。
    expect(calls.length).toBe(4);
    for (const call of calls) {
      expect(call.url === APP_CONFIG.images.v2BaseUrl || call.url.includes('/files.json')).toBe(true);
      expect(call.url).not.toContain('download_link');
    }
  });

  it('D2-4 files.json 空数组 / 网络错误 → latest + degraded 温和文案；UPDATE_MESSAGES 无禁用词', async () => {
    stubFetchFull(() => ({ status: 200, body: [] }));
    const empty = await detectModUpdate(makeLocalMod({ manifest: {} as Manifest }), 'key');
    expect(empty.status).toBe('latest');
    expect(empty.degraded).toBe(true);
    expect(empty.checkError).toBe(UPDATE_MESSAGES.incomplete);

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    const failed = await detectModUpdate(makeLocalMod({ manifest: {} as Manifest }), 'key');
    expect(failed.status).toBe('latest');
    expect(failed.degraded).toBe(true);
    expect(failed.checkError).toBe(UPDATE_MESSAGES.incomplete);

    expect(UPDATE_MESSAGES.noFiles).not.toContain('未找到可用文件');
    expect(Object.values(UPDATE_MESSAGES).join('|')).not.toContain('N 网该模组暂无可下载文件');
  });
});

/* ============================================================ E. modParser.buildParsedMod 换源 */

describe('E. buildParsedMod —— 真实 BBCode 换源与兼容投影', () => {
  it('E-1 真实 BBCode description → requirementsInfo 条目与 modId 正确，prerequisites 投影不含知识库命中', () => {
    const description = [
      '[h2]Requirements[/h2]',
      '[url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]',
      '[h2]Notes[/h2]',
      'Works with SMAPI 4.x',
    ].join('\n');
    const parsed: ParsedMod = buildParsedMod(
      1915,
      makeMeta({ description, summary: '简短摘要' }),
      [],
    );

    expect(parsed.requirementsInfo.source).toBe('nexus-description');
    expect(parsed.requirementsInfo.requirements.length).toBeGreaterThan(0);
    expect(parsed.requirementsInfo.requirements[0].modIds).toContain(5098);
    expect(parsed.requirementsInfo.notes.length).toBeGreaterThan(0);

    expect(parsed.prerequisites).toEqual(
      parsed.requirementsInfo.requirements.map((item) => ({
        modId: item.modIds[0] ?? 0,
        name: item.text,
        url: item.modIds.length > 0 ? apiPath.modPage(item.modIds[0]) : '',
        source: 'description',
      })),
    );
    // 知识库基线（SMAPI=2400）不应作为无关前置被投影进来
    expect(parsed.prerequisites.some((p) => p.modId === 2400)).toBe(false);
    expect(parsed.prerequisites.every((p) => p.source === 'description')).toBe(true);
  });

  it('E-2 fullDescription = stripBBCode 全文（非 240 字截断），plainSummary 字段仍存在', () => {
    const longDescription = '这是一段很长的模组说明文字。'.repeat(20); // > 240 字符
    const parsed = buildParsedMod(1915, makeMeta({ description: longDescription, summary: '' }), []);
    expect(parsed.fullDescription).toBe(stripBBCode(longDescription));
    expect(parsed.fullDescription.length).toBeGreaterThan(240);
    expect(typeof parsed.plainSummary).toBe('string');
    expect(parsed.plainSummary.length).toBeLessThanOrEqual(240);
  });

  it('E-3 静态确认 buildParsedMod 函数体不再调用 detectPrerequisites', () => {
    const src = readSrc('src/services/modParser.ts');
    const start = src.indexOf('export function buildParsedMod');
    const end = src.indexOf('export function buildDownloadPlan', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);
    expect(body).not.toContain('detectPrerequisites(');
    expect(body).toContain('parseRequirementsInfo(');
  });
});

/* ============================================================ F. useDebouncedCallback 防抖 */

describe('F. useDebouncedCallback —— 防抖 / cancel / 卸载清理', () => {
  function mountHook(cb: (value: string) => void) {
    let ref: DebouncedCallback<[string]> | null = null;
    const Harness = () => {
      ref = useDebouncedCallback<[string]>(cb, APP_CONFIG.keyValidate.debounceMs);
      return null;
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    const render = async (): Promise<void> => {
      await act(async () => {
        root.render(React.createElement(Harness));
      });
    };
    return { get: (): DebouncedCallback<[string]> => ref as DebouncedCallback<[string]>, root, render };
  }

  it('F-1 连续多次 invoke 只执行一次且取最后参数，延时未到不执行', async () => {
    vi.useFakeTimers();
    const spy = vi.fn<(value: string) => void>();
    const { get, render } = mountHook(spy);
    await render();

    await act(async () => {
      get().invoke('a');
      get().invoke('b');
      get().invoke('last');
      vi.advanceTimersByTime(APP_CONFIG.keyValidate.debounceMs - 1);
    });
    expect(spy).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('last');
  });

  it('F-2 cancel() 后到点不执行', async () => {
    vi.useFakeTimers();
    const spy = vi.fn<(value: string) => void>();
    const { get, render } = mountHook(spy);
    await render();

    await act(async () => {
      get().invoke('x');
      get().cancel();
      vi.advanceTimersByTime(APP_CONFIG.keyValidate.debounceMs + 1000);
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('F-3 卸载时 cleanup 取消未到点的计时', async () => {
    vi.useFakeTimers();
    const spy = vi.fn<(value: string) => void>();
    const { get, render, root } = mountHook(spy);
    await render();

    await act(async () => {
      get().invoke('pending');
    });
    await act(async () => {
      root.unmount();
    });
    vi.advanceTimersByTime(APP_CONFIG.keyValidate.debounceMs + 1000);
    expect(spy).not.toHaveBeenCalled();
  });
});

/* ============================================================ G/H. 零残留与全局安全静态回归 */

describe('G/H. 历史 Tab 零残留 + 数据层完好 + 全局安全', () => {
  const allSrc = collectSrcFiles(join(ROOT, 'src'))
    .map((file) => readFileSync(file, 'utf-8'))
    .join('\n');

  it('G-1 历史 UI 零残留：HistoryPanel / key history / setTab history / NO_FILES_MESSAGE 均为 0', () => {
    expect(existsSync(join(ROOT, 'src/components/HistoryPanel.tsx'))).toBe(false);
    expect(allSrc).not.toMatch(/HistoryPanel/);
    expect(allSrc).not.toMatch(/key:\s*['"]history['"]/);
    expect(allSrc).not.toMatch(/setTab\(\s*['"]history['"]/);
    expect(allSrc).not.toMatch(/NO_FILES_MESSAGE/);
  });

  it('G-2 TabKey 收敛为下载/工作区/设置三项（无 history 成员）', () => {
    const domain = readSrc('src/types/domain.ts');
    expect(domain).toMatch(/export type TabKey = 'download' \| 'workspace' \| 'settings';/);
    expect(domain).not.toMatch(/TabKey[^;\n]*\|\s*'history'/);
  });

  it('G-3 数据层完好：AppState.history / ADD_HISTORY / history.ts / storageKeys.history / exportService 历史导出', () => {
    const domain = readSrc('src/types/domain.ts');
    expect(domain).toMatch(/history:\s*HistoryEntry\[\]/);
    const appState = readSrc('src/hooks/useAppState.tsx');
    expect(appState).toMatch(/ADD_HISTORY/);
    expect(existsSync(join(ROOT, 'src/utils/history.ts'))).toBe(true);
    const config = readSrc('src/config/index.ts');
    expect(config).toMatch(/history:\s*'sdmh\.history'/);
    const exportSrc = readSrc('src/services/exportService.ts');
    // 【v37/B1】历史导出已确认为死代码并清理，仅保留 exportLibrary 系列。
    expect(exportSrc).toContain('export function exportLibrary');
    for (const fn of ['buildExportData', 'renderMarkdown', 'renderCsv', 'renderJson', 'exportMods']) {
      expect(exportSrc, `死代码 ${fn} 应已删除`).not.toContain(`function ${fn}`);
    }
  });

  it('G-4 更新检测零 download_link.json（静态）且 UI 文案 latest/outdated 不变', () => {
    const update = readSrc('src/services/updateService.ts');
    expect(update).not.toMatch(/download_link|getDownloadLink/);
    const localCard = readSrc('src/components/workspace/LocalModCard.tsx');
    expect(localCard).toContain("label: '已是最新版'");
    expect(localCard).toContain("label: '有新版本'");
    expect(localCard).toContain('v${mod.updateInfo.version}');
  });

  it('H-1 翻译请求不带 Key/token：fetch(url, {signal}) 唯一形态，useAppState 无翻译态', () => {
    const translation = readSrc('src/services/translationService.ts');
    expect(translation).toMatch(/fetch\(url,\s*\{\s*signal:\s*controller\.signal\s*\}\)/);
    expect(translation).not.toMatch(/fetch\([^)]*headers/);
    expect(translation).not.toMatch(/Authorization/i);
    const appState = readSrc('src/hooks/useAppState.tsx');
    expect(appState).not.toMatch(/translateText|TranslationError|translationService/);
  });

  it('H-2 全仓无 TODO/FIXME，package.json 零新增依赖', () => {
    expect(allSrc).not.toMatch(/\bTODO\b|\bFIXME\b/);
    const pkg = JSON.parse(readSrc('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    const allowed = new Set([
      '@zip.js/zip.js', 'jszip', 'react', 'react-dom', '@types/react', '@types/react-dom', '@vitejs/plugin-react',
      'autoprefixer', 'fake-indexeddb', 'jsdom', 'postcss', 'tailwindcss', 'typescript', 'vite',
      'vite-plugin-pwa', 'vitest',
    ]);
    for (const name of [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)]) {
      expect(allowed.has(name), `出现非白名单依赖 ${name}`).toBe(true);
    }
  });
});
