// @vitest-environment jsdom
/**
 * v8 集成测试（QA / 严过关）：A/B/C 数据链路 + D 工作区卡片排版。
 * 覆盖 DESIGN-v8 §6 全部集成要点；沿用 v7-integration 的 jsdom mount 方式。
 * 仅新增测试，不修改任何业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ModCard from '../src/components/ModCard';
import ModImageGallery from '../src/components/ModImageGallery';
import LocalModCard from '../src/components/workspace/LocalModCard';
import { APP_CONFIG, apiPath, resolveGameId } from '../src/config';
import { buildParsedMod } from '../src/services/modParser';
import { fetchFiles, fetchGraphqlMod, fetchModImages } from '../src/services/nexusApi';
import { translateText } from '../src/services/translationService';
import type { GraphqlModPayload, NexusGraphqlRequirement } from '../src/types/nexus';
import type { LocalMod } from '../src/types/workspace';
import { extractPrecisePrerequisites } from '../src/utils/precisePrerequisites';
import { makeFile, makeMeta, makeParsedMod } from './fixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* 组件依赖的 Context 用轻量 mock 隔离；只提供组件实际读取的字段。 */
vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({
    state: {
      selectedPackIds: [], checkingIds: [], selectedFiles: {}, includeChinese: {},
      keyStatus: 'valid', tier: 'standard',
    },
    actions: {
      togglePackSelect: vi.fn(), openFolder: vi.fn(), checkOneUpdate: vi.fn(),
      removeLocalMod: vi.fn(), selectFile: vi.fn(), toggleChinese: vi.fn(), download: vi.fn(),
    },
  }),
}));
vi.mock('../src/hooks/useToast', () => ({ useToast: () => ({ pushToast: vi.fn() }) }));
vi.mock('../src/services/translationService', () => ({
  translateText: vi.fn(async () => ({
    text: '（译文）About 正文', sourceLang: 'en', targetLang: 'zh-CN',
    engine: 'mymemory', segments: 1, translatedAt: '2024-01-01T00:00:00Z',
  })),
  translationErrorMessage: (error: unknown) => String(error),
}));

/* ---------------------------------------------------------------- helpers */
interface Mounted { container: HTMLDivElement; root: Root }
interface FetchCall { url: string; init?: RequestInit }
const ok = (body: unknown) => ({ ok: true, status: 200, body });

function mount(element: React.ReactElement): Mounted {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}
async function render(mounted: Mounted, element: React.ReactElement): Promise<void> {
  await act(async () => { mounted.root.render(element); });
}
async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => { mounted.root.unmount(); });
  mounted.container.remove();
}
/** v9：mount 后自动翻译异步落地；等待 Promise 队列 flush 后再断言说明区。 */
async function flushTranslation(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
function clickByLabel(mounted: Mounted, label: string): void {
  const button = mounted.container.querySelector(`[aria-label="${label}"]`);
  expect(button, `找不到 aria-label=${label}`).not.toBeNull();
  act(() => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
function bodyOf(call: FetchCall): { query: string; variables: Record<string, string> } {
  return JSON.parse(String(call.init?.body)) as { query: string; variables: Record<string, string> };
}
function stubFetch(handler: (call: FetchCall) => { ok: boolean; status: number; body: unknown }) {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init };
    calls.push(call);
    const r = handler(call);
    return { ok: r.ok, status: r.status, json: async () => r.body } as Response;
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}
function gqlReq(modId: string, modName: string, notes: string | null): NexusGraphqlRequirement {
  return {
    id: `req-${modId}`, modId, modName, notes, url: apiPath.modPage(Number(modId)),
    externalRequirement: false, gameId: '1303',
  };
}
function gqlPayload(overrides: Partial<GraphqlModPayload> = {}): GraphqlModPayload {
  return {
    modId: '1915', version: '2.9.1', summary: null, pictureUrl: null,
    thumbnailUrl: null, thumbnailLargeUrl: null, tags: [], modRequirements: null,
    ...overrides,
  };
}

const SUMMARY = 'A recolor of Tanga Forest Buildings featuring dark wood, deep sage green accents, and seasonal decor.';
const TABLE_DESC = [
  '[h2]About this mod[/h2]',
  'Old extracted about paragraph.',
  '[h2]Requirements[/h2]',
  '[table][tr][td]Mod[/td][td]Notes[/td][/tr]',
  '[tr][td][url=https://www.nexusmods.com/stardewvalley/mods/1915]Content Patcher[/url][/td][td]Only for CP[/td][/tr][/table]',
].join('\n');

function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'v8-local-1', name: 'Content Patcher', author: 'Tester', version: '2.9.0',
    description: 'demo',
    manifest: {
      Name: 'Content Patcher', Author: 'Tester', Version: '2.9.0', Description: 'demo',
      UpdateKeys: ['Nexus:1915'], UniqueID: 'ContentPatcher',
    },
    updateKeys: ['Nexus:1915'], nexusModIds: [1915], fileTree: [], fileCount: 2,
    totalSize: 2 * 1024 * 1024, rootFolder: 'ContentPatcher', source: 'folder-zip',
    uniqueId: 'ContentPatcher', updateStatus: 'latest', updateInfo: null,
    checkError: '', lastCheckedAt: '2024-01-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  vi.mocked(translateText).mockClear();
});

/* ==================================================== 需求 A：ModCard 说明/翻译源 */
describe('需求 A · ModCard 说明区与在线翻译源', () => {
  it('A-1 默认展示自动译文，source 为 aboutText（summary）；两态按钮保留', async () => {
    const parsed = buildParsedMod(
      1915,
      makeMeta({ name: 'Northwoods', summary: SUMMARY, description: TABLE_DESC }),
      [makeFile(100, 'main.zip', { is_primary: true })],
    );
    const mounted = mount(React.createElement(ModCard, { mod: parsed }));
    await render(mounted, React.createElement(ModCard, { mod: parsed }));
    await flushTranslation();
    const scroll = mounted.container.querySelector('.desc-scroll');

    // v9：自动翻译默认态是译文；旧「在线翻译」按钮已移除
    expect(scroll?.textContent).toBe('（译文）About 正文');
    expect(mounted.container.textContent).not.toContain('在线翻译');
    expect(translateText).toHaveBeenCalledTimes(1);
    expect(translateText).toHaveBeenCalledWith(SUMMARY, 'zh-CN');

    const toggle = Array.from(mounted.container.querySelectorAll('button'))
      .find((item) => item.textContent === '原文');
    expect(toggle).toBeDefined();
    await act(async () => { toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(scroll?.textContent).toContain(SUMMARY);
    expect(scroll?.textContent).not.toContain('Old extracted about paragraph.');
    expect(toggle!.textContent).toBe('查看译文');
    await unmount(mounted);
  });

  it('A-2 旧数据无 aboutText → 三级回退 aboutModDescription → fullDescription → 兜底文案（切原文校验）', async () => {
    const cases: Array<[Partial<ReturnType<typeof makeParsedMod>>, string]> = [
      [{ aboutText: undefined, aboutModDescription: 'OLD_ABOUT', fullDescription: 'FULL' }, 'OLD_ABOUT'],
      [{ aboutText: undefined, aboutModDescription: undefined, fullDescription: 'FULL' }, 'FULL'],
      [{ aboutText: undefined, aboutModDescription: undefined, fullDescription: '' }, '该模组暂无简介。'],
    ];
    for (const [overrides, expected] of cases) {
      const mod = makeParsedMod(overrides);
      const mounted = mount(React.createElement(ModCard, { mod }));
      await render(mounted, React.createElement(ModCard, { mod }));
      await flushTranslation();
      const scroll = mounted.container.querySelector('.desc-scroll');
      const source = expected === '该模组暂无简介。' ? '' : expected;

      if (source.length > 0) {
        // 自动翻译以回退后的原文为 source，成功后默认展示译文
        expect(translateText).toHaveBeenCalledWith(source, 'zh-CN');
        expect(scroll?.textContent).toBe('（译文）About 正文');
        const toggle = Array.from(mounted.container.querySelectorAll('button'))
          .find((item) => item.textContent === '原文');
        expect(toggle).toBeDefined();
        await act(async () => { toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      } else {
        // 无说明文本则不发请求，保持兜底文案
        expect(translateText).not.toHaveBeenCalledWith('', 'zh-CN');
      }
      expect(scroll?.textContent).toBe(expected);
      await unmount(mounted);
    }
  });
});

/* ==================================================== 需求 B：结构化前置渲染 */
describe('需求 B · ModCard 结构化前置与零回归', () => {
  it('B-1 PrerequisiteList 渲染 1915（名称/备注/链接）与 2400', async () => {
    const payload = gqlPayload({
      summary: SUMMARY,
      tags: [{ name: 'SMAPI' }, { name: 'Content Patcher' }],
      modRequirements: {
        nexusRequirements: {
          totalCount: 1, nodesCount: 1,
          nodes: [gqlReq('1915', 'Content Patcher', 'Only for CP 1.6')],
        },
      },
    });
    const mod = buildParsedMod(1915, makeMeta({ summary: SUMMARY, description: TABLE_DESC }), [], [], payload);
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    expect(mounted.container.textContent).toContain('需前置 2 项');

    clickByLabel(mounted, '展开 2 项精确前置');
    expect(mounted.container.textContent).toContain('Content Patcher · ID 1915');
    expect(mounted.container.textContent).toContain('Only for CP 1.6');
    expect(mounted.container.textContent).toContain('SMAPI - Stardew Modding API · ID 2400');
    const link = mounted.container.querySelector('a[aria-label="在 N 网查看前置模组 Content Patcher"]');
    expect(link?.getAttribute('href')).toBe(apiPath.modPage(1915));
    await unmount(mounted);
  });

  it('B-2 无第 5 参 → structuredPrerequisites 缺省，ModCard 走 description 解析（零回归）', async () => {
    const mod = buildParsedMod(1915, makeMeta({ description: TABLE_DESC }), []);
    expect(mod.structuredPrerequisites).toBeUndefined();
    const expectedCount = extractPrecisePrerequisites(TABLE_DESC).length;
    expect(expectedCount).toBeGreaterThan(0);
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    expect(mounted.container.textContent).toContain(`需前置 ${expectedCount} 项`);
    await unmount(mounted);
  });
});

/* ==================================================== 需求 A/B/C：完整数据链路 */
describe('需求 A/B/C · 三源并发 → buildParsedMod → ModCard 渲染', () => {
  it('ABC-1 files + GraphQL 详情 + 单图并发后喂入卡片，单图无箭头/无 N 网图片页入口', async () => {
    const meta = makeMeta({ name: 'Northwoods', summary: SUMMARY, description: TABLE_DESC, game_id: 1303 });
    const payload = gqlPayload({
      summary: SUMMARY,
      tags: [{ name: 'SMAPI' }, { name: 'Content Patcher' }],
      modRequirements: {
        nexusRequirements: {
          totalCount: 1, nodesCount: 1,
          nodes: [gqlReq('1915', 'Content Patcher', 'Only for CP 1.6')],
        },
      },
    });
    const { calls } = stubFetch((call) => {
      if (call.url.endsWith('/files.json')) {
        return ok([makeFile(100, 'main.zip', { is_primary: true, version: '2.9.0' })]);
      }
      const query = bodyOf(call).query;
      if (query.includes('ModImages')) {
        return ok({ data: { mod: { pictureUrl: 'https://cdn.example/p.png' } } });
      }
      expect(query).toContain('ModDetails');
      return ok({ data: { mod: payload } });
    });

    const gameId = resolveGameId(meta.game_id);
    const [files, images, graphql] = await Promise.all([
      fetchFiles(1915, 'k'),
      fetchModImages(1915, 'k', gameId),
      fetchGraphqlMod(1915, gameId, 'k'),
    ]);
    expect(images).toEqual([{ url: 'https://cdn.example/p.png' }]);
    expect(calls).toHaveLength(3);
    const variables = calls.filter((call) => call.url === APP_CONFIG.images.v2BaseUrl).map((call) => bodyOf(call).variables);
    expect(variables).toEqual([
      { modId: '1915', gameId: '1303' },
      { modId: '1915', gameId: '1303' },
    ]);

    const mod = buildParsedMod(1915, meta, files, images, graphql);
    expect(mod.aboutText).toBe(SUMMARY);
    expect(mod.structuredPrerequisites?.map((item) => item.modId)).toEqual([1915, 2400]);

    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    expect(mounted.container.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/p.png');
    expect(mounted.container.querySelector('[aria-label="上一张预览图"]')).toBeNull();
    expect(mounted.container.querySelector('[aria-label="下一张预览图"]')).toBeNull();
    expect(mounted.container.textContent).not.toMatch(/\d \/ \d/);
    // v9：图库减法已落地，不再有「去 N 网看全部图片」入口
    expect(mounted.container.querySelector('[aria-label="在 N 网查看全部图片"]')).toBeNull();
    expect(mounted.container.querySelector(`a[href="${apiPath.modImagesPage(1915)}"]`)).toBeNull();
    expect(mounted.container.textContent).not.toContain('看全部图片');
    await flushTranslation();
    expect(mounted.container.querySelector('.desc-scroll')?.textContent).toBe('（译文）About 正文');
    expect(translateText).toHaveBeenCalledWith(SUMMARY, 'zh-CN');
    await unmount(mounted);
  });

  it('ABC-2 多图能力未删：3 张仍可翻页与计数（组件回归）', async () => {
    const images = [
      { url: 'https://cdn.example/1.png' },
      { url: 'https://cdn.example/2.png' },
      { url: 'https://cdn.example/3.png' },
    ];
    const mounted = mount(React.createElement(ModImageGallery, { images, alt: 'test', onOpen: vi.fn() }));
    await render(mounted, React.createElement(ModImageGallery, { images, alt: 'test', onOpen: vi.fn() }));
    expect(mounted.container.textContent).toContain('1 / 3');
    clickByLabel(mounted, '下一张预览图');
    expect(mounted.container.querySelector('img')?.getAttribute('src')).toBe(images[1].url);
    expect(mounted.container.textContent).toContain('2 / 3');
    await unmount(mounted);
  });
});

/* ==================================================== 需求 D：LocalModCard 排版 */
describe('需求 D · 工作区卡片 DOM 顺序与 ID 跳转', () => {

  it('D-2 ID 1915 可点击打开 N 网；nexusModIds=[] 显示 ID — 且无跳转', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const withId = makeLocalMod({ nexusModIds: [1915] });
    const mounted = mount(React.createElement(LocalModCard, { mod: withId }));
    await render(mounted, React.createElement(LocalModCard, { mod: withId }));
    clickByLabel(mounted, '在 N 网查看模组 1915');
    expect(openSpy).toHaveBeenCalledWith(apiPath.modPage(1915), '_blank', 'noopener');
    await unmount(mounted);

    const noId = makeLocalMod({ nexusModIds: [] });
    const empty = mount(React.createElement(LocalModCard, { mod: noId }));
    await render(empty, React.createElement(LocalModCard, { mod: noId }));
    expect(empty.container.textContent).toContain('ID —');
    expect(empty.container.querySelector('[aria-label="在 N 网查看模组 1915"]')).toBeNull();
    expect(empty.container.textContent).not.toContain('打开 N 网');
    await unmount(empty);
  });

});
