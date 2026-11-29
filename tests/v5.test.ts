// @vitest-environment jsdom
/**
 * v5 增量单测：Requirements BBCode 解析、翻译分段/错误分级/缓存、
 * manifest 递归查找、pickLatestFile 三级回退。仅新增测试，不改业务源码。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { clearTranslationCache, splitSegments, translateBatch, translateText, translationErrorMessage } from '../src/services/translationService';
import { pickLatestFile } from '../src/services/updateService';
import { findManifestPath } from '../src/services/zipService';
import { TranslationError } from '../src/types/domain';
import type { FSTreeNode } from '../src/types/workspace';
import { extractNotes, extractRequirements, parseRequirementsInfo } from '../src/utils/requirements';
import { makeFile } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearTranslationCache();
});

/* ---------------------------------------------------------------- fixtures */

function stubFetch(
  handler: (url: string) => { status: number; body: unknown },
): { calls: string[]; mock: ReturnType<typeof vi.fn> } {
  const calls: string[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const { status, body } = handler(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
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

/* ============================================================= A. requirements 纯函数 */

describe('A. requirements —— N 网 BBCode Requirements/Notes 解析', () => {
  it('A1 [h2] + [*] + [url] 提取 modId 与主页链接', () => {
    const items = extractRequirements(
      '[h2]Requirements[/h2][*][url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url]',
    );
    expect(items).toHaveLength(1);
    expect(items[0].text).toContain('GMCM');
    expect(items[0].modIds).toEqual([5098]);
    expect(items[0].urls).toEqual(['https://www.nexusmods.com/stardewvalley/mods/5098']);
  });

  it('A2 [b] 中文标题、Requirement 单行冒号残余内容均识别', () => {
    const chinese = extractRequirements(
      '[b]前置[/b]\n[url=https://www.nexusmods.com/stardewvalley/mods/1915]Content Patcher[/url]',
    );
    expect(chinese[0].modIds).toEqual([1915]);
    const inline = extractRequirements('Requirements: Need SpaceCore');
    expect(inline).toEqual([
      { text: 'Need SpaceCore', modIds: [], urls: [] },
    ]);
  });

  it('A3 截取止于下一标题，不吞 Installation / Credits', () => {
    const desc = [
      '[h2]Requirements[/h2]',
      'GMCM',
      '[h2]Installation[/h2]',
      'Unzip into Mods folder',
      '[b]Credits[/b]',
      'Someone',
    ].join('\n');
    const items = extractRequirements(desc);
    expect(items.map((item) => item.text)).toEqual(['GMCM']);
    expect(items.some((item) => item.text.includes('Unzip'))).toBe(false);
    expect(items.some((item) => item.text.includes('Someone'))).toBe(false);
  });

  it('A4 Notes 提取 modId（Q4 可点击），止于 Credits', () => {
    const desc = [
      '[h2]Notes[/h2]',
      'See [url=https://www.nexusmods.com/stardewvalley/mods/2400]SMAPI[/url]',
      '[h2]Credits[/h2]',
      'Me',
    ].join('\n');
    const notes = extractNotes(desc);
    expect(notes).toHaveLength(1);
    expect(notes[0].modIds).toEqual([2400]);
    expect(notes[0].text).toContain('SMAPI');
    expect(notes[0].text).not.toContain('Me');
  });

  it('A5 去重保序，空串/非字符串/无标题返回空', () => {
    const repeated = extractRequirements('Requirements:\nCP\nCP\n- CP');
    expect(repeated).toHaveLength(1);
    expect(repeated[0].text).toBe('CP');
    expect(extractRequirements('')).toEqual([]);
    expect(extractNotes('just a plain description')).toEqual([]);
    expect(parseRequirementsInfo('')).toEqual({
      requirements: [],
      notes: [],
      source: 'nexus-description',
    });
  });
});

/* ============================================================= B. translationService */

describe('B. translationService —— 分段 / 错误分级 / 去重缓存', () => {
  it('B1 splitSegments 每段 UTF-8 字节不超上限（英文与中文）', () => {
    const encoder = new TextEncoder();
    const ascii = splitSegments('a'.repeat(1000), 50);
    expect(ascii.length).toBeGreaterThan(1);
    expect(ascii.every((segment) => encoder.encode(segment).length <= 50)).toBe(true);
    const chinese = splitSegments('中'.repeat(100), 20);
    expect(chinese.length).toBeGreaterThan(1);
    expect(chinese.every((segment) => encoder.encode(segment).length <= 20)).toBe(true);
    expect(splitSegments('', 50)).toEqual([]);
  });

  it('B2 五类错误 code → 文案映射齐全且不含原文片段', () => {
    const expected: Record<string, string> = {
      'too-long': '说明文本过长',
      quota: '在线翻译暂不可用',
      network: '翻译服务连接失败',
      'rate-limited': '请求过于频繁',
      parse: '翻译结果暂不可用',
    };
    for (const [code, fragment] of Object.entries(expected)) {
      const error = new TranslationError(code as never, 'SECRET_DESCRIPTION_MUST_NOT_LEAK');
      const message = translationErrorMessage(error);
      expect(message).toContain(fragment);
      expect(message).not.toContain('SECRET');
    }
    expect(translationErrorMessage(new Error('SECRET'))).toBe(
      '翻译结果暂不可用，请稍后重试（已保留原文）',
    );
  });

  it('B3 translateBatch 按文本去重、等长同序，空串不请求', async () => {
    const { calls } = stubFetch(() => ({ status: 200, body: okBody('译文') }));
    const list = await translateBatch(['hello', '', 'hello']);
    expect(list).toHaveLength(3);
    expect(list[0].text).toBe('译文');
    expect(list[1].text).toBe('');
    expect(list[1].segments).toBe(0);
    expect(list[2].text).toBe('译文');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(APP_CONFIG.translation.endpoints[0].url);
    expect(calls[0]).toContain('langpair=en%7Czh-CN');
  });

  it('B4 总量超限直接 too-long，不发请求', async () => {
    const { calls } = stubFetch(() => ({ status: 200, body: okBody('x') }));
    await expect(
      translateText('a'.repeat(APP_CONFIG.translation.maxTotalBytes + 1)),
    ).rejects.toMatchObject({ code: 'too-long' });
    expect(calls).toHaveLength(0);
  });

  it('B5 429/quota、rate、parse、network 分级正确', async () => {
    stubFetch(() => ({
      status: 429,
      body: { responseStatus: 429, responseDetails: 'QUOTA FINISHED' },
    }));
    await expect(translateText('quota')).rejects.toMatchObject({ code: 'quota' });
    clearTranslationCache();

    stubFetch(() => ({
      status: 429,
      body: { responseStatus: 429, responseDetails: 'TOO MANY REQUESTS' },
    }));
    await expect(translateText('rate')).rejects.toMatchObject({ code: 'rate-limited' });
    clearTranslationCache();

    stubFetch(() => ({ status: 200, body: { responseStatus: 200 } }));
    await expect(translateText('parse')).rejects.toMatchObject({ code: 'parse' });
    clearTranslationCache();

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(translateText('network')).rejects.toMatchObject({ code: 'network' });
  });
});

/* ============================================================= C. findManifestPath */

describe('C. findManifestPath —— 根优先 / 限深 / 跳系统目录', () => {
  const manifest = JSON.stringify({ Name: 'Case Test', Version: '1.0.0' });

  it('C1 根优先：根层与子层同时存在时取根层', () => {
    const tree = [
      dirNode('Mod', [fileNode('manifest.json', manifest)]),
      fileNode('manifest.json', manifest),
    ];
    expect(findManifestPath(tree)).toMatchObject({ foundPath: 'manifest.json', depth: 0 });
  });

  it('C2 多候选取最浅、同层取路径最短', () => {
    const tree = [
      dirNode('a', [
        fileNode('manifest.json', manifest),
        dirNode('sub', [fileNode('manifest.json', manifest)]),
      ]),
      dirNode('bb', [fileNode('manifest.json', manifest)]),
    ];
    expect(findManifestPath(tree)).toMatchObject({ foundPath: 'a/manifest.json', depth: 1 });
  });

  it('C3 跳过 __MACOSX / ._ 前缀，且超过 maxDepth 返回未找到', () => {
    const systemOnly = [dirNode('__MACOSX', [fileNode('manifest.json', manifest)]), fileNode('._x')];
    expect(findManifestPath(systemOnly)).toEqual({ node: null, foundPath: '', depth: -1 });

    const tooDeep = [
      dirNode('a', [dirNode('b', [dirNode('c', [dirNode('d', [fileNode('manifest.json', manifest)])])])]),
    ];
    expect(findManifestPath(tooDeep)).toEqual({ node: null, foundPath: '', depth: -1 });
    expect(APP_CONFIG.manifest.maxDepth).toBe(3);
  });
});

/* ============================================================= D. pickLatestFile */

describe('D. pickLatestFile —— 三级回退', () => {
  it('D1 is_primary 优先，多个主文件取 uploaded_at 最新', () => {
    const files = [
      makeFile(1, 'new.zip', { uploaded_at: '2024-07-01T00:00:00Z' }),
      makeFile(2, 'primary.zip', { is_primary: true, uploaded_at: '2024-01-01T00:00:00Z' }),
      makeFile(3, 'other-primary.zip', { is_primary: true, uploaded_at: '2024-06-01T00:00:00Z' }),
    ];
    expect(pickLatestFile(files)?.file_id).toBe(3);
  });

  it('D2 无 primary 时 category=Main/Update 按时间取最新，忽略 Optional', () => {
    const files = [
      makeFile(1, 'main.zip', { category_name: 'Main', uploaded_at: '2024-06-01T00:00:00Z' }),
      makeFile(2, 'update.zip', { category_name: 'UPDATE', uploaded_at: '2024-08-01T00:00:00Z' }),
      makeFile(3, 'optional.zip', { category_name: 'Optional', uploaded_at: '2025-01-01T00:00:00Z' }),
    ];
    expect(pickLatestFile(files)?.file_id).toBe(2);
  });

  it('D3 无匹配回退首项；空数组 / 全假值返回 null', () => {
    const files = [
      makeFile(1, 'first.zip', { category_name: 'Optional' }),
      makeFile(2, 'second.zip', { category_name: 'Optional' }),
    ];
    expect(pickLatestFile(files)?.file_id).toBe(1);
    expect(pickLatestFile([])).toBeNull();
    expect(pickLatestFile([null as never, undefined as never])).toBeNull();
  });
});
