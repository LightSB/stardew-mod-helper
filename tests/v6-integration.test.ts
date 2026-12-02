// @vitest-environment jsdom
/**
 * v6 集成测试（QA / 严过关）—— 真实结构 / 真实 JSZip / mock fetch / 组件渲染
 * 对应 PRD-v6 §8「实机测试」要求：用真实 files.json / manifest.json 结构验证
 * R69 两态检测、R70 多子模组拆分，并断言非 Premium 铁律与隐私铁律。
 * 仅新增测试，不改任何业务源码。
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PrerequisiteList from '../src/components/PrerequisiteList';
import { apiPath, APP_CONFIG } from '../src/config';
import {
  clearTranslationCache,
  translateText,
} from '../src/services/translationService';
import {
  detectAllUpdates,
  detectModUpdate,
  UPDATE_MESSAGES,
} from '../src/services/updateService';
import { parseModsZip } from '../src/services/zipService';
import type { ModFile } from '../src/types/nexus';
import type { LocalMod, UpdateInfo } from '../src/types/workspace';
import { makeFile } from './fixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* ------------------------------------------------------------------ 公共夹具 */
interface FetchCall { url: string; init?: RequestInit }
interface FetchOutcome { status: number; body: unknown; throwJson?: boolean }

function stubFetchFull(
  handler: (call: FetchCall, index: number) => FetchOutcome | Promise<FetchOutcome>,
): { calls: FetchCall[]; fn: ReturnType<typeof vi.fn> } {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init };
    calls.push(call);
    // await 以支持 async handler（并发计数测试依赖 handler 内部的 await）
    const outcome = await handler(call, calls.length - 1);
    return {
      ok: outcome.status >= 200 && outcome.status < 300,
      status: outcome.status,
      json: async () => {
        if (outcome.throwJson) throw new Error('invalid json');
        return outcome.body;
      },
    } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}
function jsonResponse(data: unknown, status = 200): FetchOutcome {
  return { status, body: data };
}
function okBody(text: string): unknown {
  return { responseData: { translatedText: text }, responseStatus: 200, responseDetails: 'OK' };
}

/** 【v34/R2】使用真实 File：JSZip.loadAsync(file) 直接接收 Blob，不再走 arrayBuffer 副本兜底。 */
function makeZipFile(name: string, bytes: Uint8Array): File {
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}
async function zipBytes(zip: JSZip): Promise<Uint8Array> {
  return zip.generateAsync({ type: 'uint8array' });
}
function manifestJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    Name: 'Demo Mod',
    Author: 'Tester',
    Version: '1.0.0',
    Description: 'demo description',
    UpdateKeys: ['Nexus:1915'],
    UniqueID: 'demo.mod',
    ...overrides,
  });
}
function collectPaths(tree: { name: string; kind: string; children: unknown[] }[], prefix = ''): string[] {
  const out: string[] = [];
  for (const node of tree) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    if (node.kind === 'file') out.push(path);
    else out.push(...collectPaths(node.children as typeof tree, path));
  }
  return out;
}

function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-1',
    name: 'Demo Mod',
    author: 'Tester',
    version: '1.0.0',
    description: 'demo',
    manifest: {
      Name: 'Demo Mod', Author: 'Tester', Version: '1.0.0', Description: 'demo',
      UpdateKeys: ['Nexus:1915'], UniqueID: 'demo.mod',
    },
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
    note: '',
    degraded: false,
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}
function makeUpdateInfo(overrides: Partial<UpdateInfo> = {}): UpdateInfo {
  return { modId: 1915, version: '1.0.0', uploadedAt: '2024-01-01T00:00:00Z', fileId: 1, ...overrides };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearTranslationCache();
});

/* ============================================================ B. parseModsZip 真实 JSZip（R70 核心重构） */
describe('B. parseModsZip —— 真实 JSZip 多子模组拆分（全程无 fetch）', () => {
  let networkSpy: ReturnType<typeof vi.fn>;
  function ensureNoNetwork(): void {
    const { fn } = stubFetchFull(() => { throw new Error('zipService 不应发起网络请求'); });
    networkSpy = fn;
  }

  it('B-4 folder-zip：父文件夹下多个子模组各带 manifest → 多个 LocalMod，字段各来自自身 manifest，groups 正确', async () => {
    ensureNoNetwork();
    const zip = new JSZip();
    zip.file('Pack/Alpha/manifest.json', manifestJson({
      Name: 'Alpha Mod', Version: '1.0.0', UpdateKeys: ['Nexus:1915'], UniqueID: 'alpha.mod',
    }));
    zip.file('Pack/Alpha/content/a.txt', 'content A');
    zip.file('Pack/Beta/MANIFEST.JSON', manifestJson({
      Name: 'Beta Mod', Version: '2.0.0',
      UpdateKeys: ['Nexus:2400@SubKey', 'Nexus:2616', 'GitHub:x/y'], UniqueID: 'beta.mod',
    }));
    zip.file('Pack/Beta/patch.json', '{}');
    zip.file('Pack/loose.txt', 'orphan file'); // 父层无 manifest → 该散文件应被忽略
    zip.file('__MACOSX/._Alpha', 'junk');
    zip.file('.DS_Store', 'junk');

    const outcome = await parseModsZip(
      makeZipFile('mods.zip', await zipBytes(zip)), 'folder-zip',
    );
    expect(outcome.skipped).toEqual([]);
    // 【v44 更新】Pack/loose.txt 作为普通文件夹原样可见，不再被忽略。
    expect(outcome.mods).toHaveLength(3);
    expect(outcome.mods.filter((mod) => mod.isPlainFolder === true).map((mod) => mod.name)).toEqual(['Pack']);
    expect(outcome.recognizedFolders.sort()).toEqual(['Alpha', 'Beta']);

    const alpha = outcome.mods.find((m) => m.name === 'Alpha Mod');
    const beta = outcome.mods.find((m) => m.name === 'Beta Mod');
    expect(alpha).toMatchObject({
      version: '1.0.0', rootFolder: 'Alpha', source: 'folder-zip',
      nexusModIds: [1915], uniqueId: 'alpha.mod', updateStatus: 'latest',
      degraded: false, groupPath: 'Pack',
    });
    expect(beta).toMatchObject({
      version: '2.0.0', rootFolder: 'Beta', nexusModIds: [2400, 2616],
      uniqueId: 'beta.mod', groupPath: 'Pack',
    });
    // 每个模组 fileTree 仅含自身子树，且路径已 strip 到模组根（文件名保留 zip 内原始大小写）
    expect(collectPaths(alpha!.fileTree).sort()).toEqual(['Pack/Alpha/content/a.txt', 'Pack/Alpha/manifest.json']);
    expect(collectPaths(beta!.fileTree).sort()).toEqual(['Pack/Beta/MANIFEST.JSON', 'Pack/Beta/patch.json']);
    expect(collectPaths(beta!.fileTree).some((p) => p.includes('loose.txt'))).toBe(false);
    // groups：同父 Pack 聚合两个子模组 id
    expect(outcome.groups).toHaveLength(1);
    expect(outcome.groups[0]).toMatchObject({ parentPath: 'Pack', parentName: 'Pack' });
    expect(outcome.groups[0].childIds.sort()).toEqual([alpha!.id, beta!.id].sort());
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });

  it('B-5 父子都有 manifest：子模组优先认领，父 fileTree 剔除子树但保留父散文件', async () => {
    ensureNoNetwork();
    const zip = new JSZip();
    zip.file('Parent/manifest.json', manifestJson({ Name: 'Parent Mod', UpdateKeys: ['Nexus:100'] }));
    zip.file('Parent/loose.txt', 'parent loose');
    zip.file('Parent/Child/manifest.json', manifestJson({ Name: 'Child Mod', UpdateKeys: ['Nexus:200'] }));
    zip.file('Parent/Child/child_data.txt', 'child data');

    const outcome = await parseModsZip(
      makeZipFile('parent.zip', await zipBytes(zip)), 'folder-zip',
    );
    expect(outcome.mods).toHaveLength(2);
    const parent = outcome.mods.find((m) => m.name === 'Parent Mod');
    const child = outcome.mods.find((m) => m.name === 'Child Mod');
    expect(collectPaths(parent!.fileTree).sort()).toEqual(['Parent/loose.txt', 'Parent/manifest.json']);
    expect(collectPaths(child!.fileTree).sort()).toEqual(['Parent/Child/child_data.txt', 'Parent/Child/manifest.json']);
    // 父不重复计入子文件
    expect(collectPaths(parent!.fileTree).some((p) => p.includes('child_data'))).toBe(false);
    expect(parent!.rootFolder).toBe('Parent');
    expect(child!.rootFolder).toBe('Child');
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });

  it('B-6 single-zip：1 个 manifest → 1 个 LocalMod，兼容旧行为', async () => {
    ensureNoNetwork();
    const zip = new JSZip();
    zip.file('SoloMod/manifest.json', manifestJson({ Name: 'Single Mod', Version: '3.0.0' }));
    zip.file('SoloMod/patch.json', '{}');

    const outcome = await parseModsZip(
      makeZipFile('solo.zip', await zipBytes(zip)), 'single-zip',
    );
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0]).toMatchObject({
      name: 'Single Mod', version: '3.0.0', rootFolder: 'SoloMod', source: 'single-zip',
    });
    expect(outcome.groups).toEqual([]);
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });

  it('B-7 无 manifest / 坏 manifest：进 skipped，失败隔离，不抛异常', async () => {
    ensureNoNetwork();
    const noManifest = new JSZip();
    noManifest.file('Pack/readme.txt', 'hello');
    const outcome1 = await parseModsZip(
      makeZipFile('none.zip', await zipBytes(noManifest)), 'folder-zip',
    );
    // 【v44 更新】无 manifest 不再进 skipped：文件夹内全部文件原样作为普通文件夹显示。
    expect(outcome1.mods).toHaveLength(1);
    expect(outcome1.mods[0]).toMatchObject({ isPlainFolder: true, name: 'Pack', displayName: 'Pack' });
    expect(outcome1.skipped).toEqual([]);

    const badManifest = new JSZip();
    badManifest.file('Bad/manifest.json', '{ not json');
    badManifest.file('Good/manifest.json', manifestJson({ Name: 'Good Mod' }));
    const outcome2 = await parseModsZip(
      makeZipFile('mixed.zip', await zipBytes(badManifest)), 'folder-zip',
    );
    expect(outcome2.mods).toHaveLength(1);
    expect(outcome2.mods[0].name).toBe('Good Mod');
    expect(outcome2.skipped.length).toBeGreaterThanOrEqual(1);
    expect(networkSpy).toHaveBeenCalledTimes(0);
  });
});

/* ============================================================ C. detectModUpdate 真实结构 mock fetch（R69 实机测试） */
describe('C. detectModUpdate —— 真实 files.json 结构两态检测（PRD §8 实机测试）', () => {
  const BANNED = ['无法检测', '暂无可下载文件', '未找到可用文件', '缺少 manifest', '检测失败', '本地版本较新'];

  it('C-5 真实 files.json（is_primary/category_name/uploaded_at/version）→ 取最新版本，本地低 → outdated', async () => {
    const files: ModFile[] = [
      makeFile(101, 'AlphaMod_1.4.0.zip', {
        is_primary: false, version: '1.4.0', category_name: 'Main Files',
        uploaded_at: '2024-01-01T00:00:00Z',
      }),
      makeFile(102, 'AlphaMod_1.5.0.zip', {
        is_primary: true, version: '1.5.0', category_name: 'Main Files',
        uploaded_at: '2024-06-01T00:00:00Z',
      }),
      makeFile(103, 'AlphaMod_1.6.0_beta.zip', {
        is_primary: false, version: '1.6.0', category_name: 'Beta',
        uploaded_at: '2025-01-01T00:00:00Z',
      }),
    ];
    const { calls } = stubFetchFull(() => jsonResponse(files));
    const result = await detectModUpdate(makeLocalMod({ version: '1.4.0' }), 'test-key');
    expect(result.status).toBe('outdated');
    expect(result.updateInfo).toMatchObject({ version: '1.5.0', fileId: 102, modId: 1915 });
    expect(result.note).toBe('');
    // v8：双源并发——1 次 files.json + 1 次 v2 GraphQL，无 download_link.json。
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain('/games/stardewvalley/mods/1915/files.json');
    expect(calls[1].url).toBe(APP_CONFIG.images.v2BaseUrl);
    expect(calls.every((call) => !call.url.includes('download_link'))).toBe(true);
  });

  it('C-6 版本相等 / 本地更高 → latest + 空 note（两态）', async () => {
    const files: ModFile[] = [makeFile(1, 'm.zip', { is_primary: true, version: '1.0.0' })];
    stubFetchFull(() => jsonResponse(files));
    const equal = await detectModUpdate(makeLocalMod({ version: '1.0.0' }), 'k');
    expect(equal.status).toBe('latest');
    expect(equal.note).toBe('');
    expect(equal.updateInfo?.version).toBe('1.0.0');

    clearTranslationCache();
    stubFetchFull(() => jsonResponse(files));
    const higher = await detectModUpdate(makeLocalMod({ version: '2.0.0' }), 'k');
    expect(higher.status).toBe('latest');
    expect(higher.note).toBe('');
  });

  it('C-7 汉化补丁类结构（[AT]/[CP] 系列，UpdateKeys 带子键）→ 合理两态，不崩', async () => {
    // 真实场景：UpdateKeys 用 @子键 标注汉化补丁；files.json 文件名带 [AT]/[CP] 前缀
    const files: ModFile[] = [
      makeFile(201, '[AT] Some Mod CHS 1.6.9.zip', {
        is_primary: false, version: '1.6.9', category_name: 'Optional Files',
        uploaded_at: '2024-03-01T00:00:00Z', content_localized: ['Chinese'],
      }),
      makeFile(202, '[CP] Some Mod Main 1.5.0.zip', {
        is_primary: false, version: '1.5.0', category_name: 'Main Files',
        uploaded_at: '2024-02-01T00:00:00Z',
      }),
    ];
    const { calls } = stubFetchFull(() => jsonResponse(files));
    const mod = makeLocalMod({
      version: '1.6.9',
      updateKeys: ['Nexus:1915@Chinese', 'Nexus:1915@CP'],
      nexusModIds: [1915],
    });
    const result = await detectModUpdate(mod, 'k');
    expect(['latest', 'outdated']).toContain(result.status);
    // pickLatestFile 回退到 Main/Update 分类 → version 1.5.0 < 本地 1.6.9 → latest
    expect(result.status).toBe('latest');
    expect(result.note).toBe('');
    expect(calls.every((c) => !c.url.includes('download_link'))).toBe(true);
  });

  it.each([
    ['空数组', () => jsonResponse([])],
    ['401', () => jsonResponse({}, 401)],
    ['429', () => jsonResponse({}, 429)],
  ])('C-8 files.json %s → latest + degraded + 温和 note（无禁用词、无原始 error）', async (_label, outcome) => {
    const { calls } = stubFetchFull(() => outcome());
    const result = await detectModUpdate(makeLocalMod(), 'SECRET_KEY_1234');
    expect(result.status).toBe('latest');
    expect(result.degraded).toBe(true);
    // 【v37/A3】全部失败/429 明确标「检测未完成」，不含原始错误。
    expect(result.note).toBe(UPDATE_MESSAGES.incomplete);
    expect(result.checkError).toBe(result.note);
    for (const word of BANNED) expect(result.note).not.toContain(word);
    expect(result.note).not.toMatch(/SECRET|401|429|HTTP|key|token/i);
    expect(calls.every((c) => !c.url.includes('download_link'))).toBe(true);
  });

  it('C-9 网络错误 → latest + degraded 温和 note，不含原始 error 文案', async () => {
    stubFetchFull(() => { throw new TypeError('Failed to fetch'); });
    const result = await detectModUpdate(makeLocalMod(), 'k');
    expect(result.status).toBe('latest');
    expect(result.degraded).toBe(true);
    expect(result.note).toBe(UPDATE_MESSAGES.incomplete);
    expect(result.note).not.toMatch(/Failed to fetch|fetch/i);
    for (const word of BANNED) expect(result.note).not.toContain(word);
  });

  it('C-10 无 manifest / 无 Nexus 键 → latest + degraded note，fetch 调用次数为 0', async () => {
    const { fn } = stubFetchFull(() => jsonResponse([]));
    const noManifest = await detectModUpdate(makeLocalMod({ manifest: null }), 'k');
    const noKeys = await detectModUpdate(
      makeLocalMod({ nexusModIds: [], updateKeys: ['GitHub:x/y'] }), 'k',
    );
    for (const result of [noManifest, noKeys]) {
      expect(result.status).toBe('latest');
      expect(result.degraded).toBe(true);
      expect(result.note).toBe(UPDATE_MESSAGES.noManifest);
      for (const word of BANNED) expect(result.note).not.toContain(word);
    }
    expect(fn).toHaveBeenCalledTimes(0);
  });
});

/* ============================================================ C2. detectAllUpdates（R69 批量） */
describe('C2. detectAllUpdates —— 降级不缓存 / 缓存命中 / 并发 / 失败隔离', () => {
  const recent = () => new Date(Date.now() - 60_000).toISOString();
  const filesOutdated = (): ModFile[] => [
    makeFile(1, 'main.zip', { is_primary: true, version: '2.0.0', uploaded_at: '2024-06-01T00:00:00Z' }),
  ];

  it('C-11 降级结果不缓存：degraded=true 时 force=false 也重新请求', async () => {
    const { fn } = stubFetchFull(() => jsonResponse([]));
    const mods = [makeLocalMod({
      id: 'deg', lastCheckedAt: recent(), degraded: true, updateStatus: 'latest',
    })];
    const results = await detectAllUpdates(mods, 'k', vi.fn(), false);
    // v8：1 个降级模组双源重试 => 2 次 fetch。
    expect(fn).toHaveBeenCalledTimes(2);
    expect(results['deg'].degraded).toBe(true);
  });

  it('C-12 正常结果缓存命中（10min 内且非 force）→ 跳过请求并回传缓存结果', async () => {
    const { fn } = stubFetchFull(() => jsonResponse(filesOutdated()));
    const cachedInfo = makeUpdateInfo({ version: '1.1.0' });
    const mods = [makeLocalMod({
      id: 'cached', lastCheckedAt: recent(), degraded: false,
      updateStatus: 'outdated', updateInfo: cachedInfo, checkError: '', note: '',
    })];
    const results = await detectAllUpdates(mods, 'k', vi.fn(), false);
    expect(fn).toHaveBeenCalledTimes(0);
    // 缓存命中时原样回传缓存结果（status 来自缓存的 mod.updateStatus）
    expect(results['cached']).toMatchObject({ status: 'outdated', updateInfo: cachedInfo });
  });

  it('C-13 并发上限 ≤ config.concurrency；onResult 逐条回调；单条失败不中断', async () => {
    let active = 0;
    let maxActive = 0;
    const { fn } = stubFetchFull(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return jsonResponse(filesOutdated());
    });
    const mods = Array.from({ length: 6 }, (_, i) => makeLocalMod({
      id: `m${i}`, nexusModIds: [3000 + i], lastCheckedAt: null,
    }));
    const onResult = vi.fn();
    const results = await detectAllUpdates(mods, 'k', onResult, true);
    // v8：6 个模组 × 双源 = 12 次 fetch；并发上限约束模组 worker，每模组并行 2 请求。
    expect(fn).toHaveBeenCalledTimes(12);
    expect(maxActive).toBeLessThanOrEqual(APP_CONFIG.update.concurrency * 2);
    expect(maxActive).toBeGreaterThanOrEqual(2);
    expect(onResult).toHaveBeenCalledTimes(6);
    expect(Object.keys(results)).toHaveLength(6);
    for (const key of Object.keys(results)) expect(results[key].status).toBe('outdated');
  });

  it('C-14 detectAllUpdates 全程只请求 files.json，绝不触达 download_link.json', async () => {
    const { calls } = stubFetchFull(() => jsonResponse(filesOutdated()));
    const mods = [
      makeLocalMod({ id: 'a', nexusModIds: [1915], lastCheckedAt: null }),
      makeLocalMod({ id: 'b', nexusModIds: [2400], lastCheckedAt: null }),
    ];
    await detectAllUpdates(mods, 'k', vi.fn(), true);
    // v8：2 个模组 × 双源 = 4 次请求（files.json + v2 GraphQL），零 download_link。
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.url === APP_CONFIG.images.v2BaseUrl || call.url.includes('/files.json')).toBe(true);
      expect(call.url).not.toMatch(/download_link|getDownloadLink/i);
    }
  });
});

/* ============================================================ D. translateText 集成链路（R71） */
describe('D. translateText —— 专名保护 → 翻译 → Wiki 译名还原（只外发文本）', () => {
  it('D-8 集成链路：输入英文专名 → 外发占位文本 → 还原为 Wiki 译名', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // mock：把外发的 q 原样回译（占位符保留），验证还原链路
    const { calls } = stubFetchFull((call) => {
      const url = new URL(call.url);
      const q = url.searchParams.get('q') ?? '';
      return jsonResponse(okBody(`译文：${q}`));
    });
    const result = await translateText('A Junimo uses the Sprinkler near the Fish Pond.');
    expect(result.text).toContain('祝尼魔');
    expect(result.text).toContain('洒水器');
    expect(result.text).toContain('鱼塘');
    expect(result.text).not.toMatch(/GLOSS|Junimo|Sprinkler|Fish Pond/);

    // 只外发文本：外发 q 不含英文专名原文，含占位符；无 Key/token/headers/body
    expect(calls.length).toBeGreaterThanOrEqual(1);
    const sentQ = new URL(calls[0].url).searchParams.get('q') ?? '';
    expect(sentQ).not.toMatch(/Junimo|Sprinkler|Fish Pond/);
    expect(sentQ).toContain('GLOSS');
    for (const call of calls) {
      expect(call.url).toContain('api.mymemory.translated.net');
      expect(call.url).not.toMatch(/apikey|token|authorization/i);
      expect(call.init?.headers).toBeUndefined();
      expect(call.init?.body).toBeUndefined();
    }
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('D-9 误译后处理经 translateText 生效：机翻「朱尼摩」→ 还原为「祝尼魔」', async () => {
    stubFetchFull(() => jsonResponse(okBody('朱尼摩在农场里')));
    const result = await translateText('Junimo on the farm');
    expect(result.text).toContain('祝尼魔');
    expect(result.text).not.toContain('朱尼摩');
  });
});

/* ============================================================ E. 组件契约 —— PrerequisiteList 渲染 */
describe('E. PrerequisiteList —— 精确前置清单渲染（jsdom createRoot + act）', () => {
  function mount(items: Array<{ modId: number; name: string; url: string; source: 'knowledge' | 'requirement-id' }>) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    return { container, root, items };
  }
  async function renderAndExpand(mounted: ReturnType<typeof mount>): Promise<void> {
    await act(async () => {
      mounted.root.render(React.createElement(PrerequisiteList, { items: mounted.items }));
    });
    const button = mounted.container.querySelector('button');
    expect(button).not.toBeNull();
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }

  it('E-1 渲染 items：每条「名称 · ID n」可点 N 网链接', async () => {
    const mounted = mount([
      { modId: 1915, name: 'Content Patcher', url: apiPath.modPage(1915), source: 'knowledge' },
      { modId: 5098, name: 'Generic Mod Config Menu', url: apiPath.modPage(5098), source: 'requirement-id' },
    ]);
    await renderAndExpand(mounted);
    expect(mounted.container.textContent).toContain('所需前置 · 2 项');
    expect(mounted.container.textContent).toContain('Content Patcher · ID 1915');
    expect(mounted.container.textContent).toContain('Generic Mod Config Menu · ID 5098');
    const links = Array.from(mounted.container.querySelectorAll('a'));
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute('href')).toBe(apiPath.modPage(1915));
    expect(links[0].getAttribute('target')).toBe('_blank');
    await act(async () => mounted.root.unmount());
    mounted.container.remove();
  });

  it('E-2 无前置 → 缺省提示「该模组未标注明确前置」', async () => {
    const mounted = mount([]);
    await renderAndExpand(mounted);
    expect(mounted.container.textContent).toContain('所需前置 · 0 项');
    expect(mounted.container.textContent).toContain('该模组未标注明确前置');
    expect(mounted.container.querySelectorAll('a')).toHaveLength(0);
    await act(async () => mounted.root.unmount());
    mounted.container.remove();
  });
});
