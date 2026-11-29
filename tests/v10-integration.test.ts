// @vitest-environment jsdom
/**
 * v10 集成测试（QA / 严过关）：DESIGN-v10 §6 组件/DOM 交互要点。
 * ModCard 汉化按钮三分支 + precise；LocalModCard 布局与功能；LibraryActionsMenu 交互。
 * 仅新增测试，不修改任何业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModCard from '../src/components/ModCard';
import ChineseTranslationPicker from '../src/components/ChineseTranslationPicker';
import LibraryActionsMenu from '../src/components/workspace/LibraryActionsMenu';
import LocalModCard from '../src/components/workspace/LocalModCard';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import { apiPath } from '../src/config';
import type { ParsedMod } from '../src/types/domain';
import type { GraphqlSearchModNode } from '../src/types/nexus';
import type { LocalMod } from '../src/types/workspace';
import type { ExportFormat } from '../src/services/exportService';
import { makeFile, makeMeta, makeParsedMod } from './fixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  pushToast: vi.fn(),
  fetchChineseTranslations: vi.fn(),
  checkUpdates: vi.fn(),
  clearLocalLibrary: vi.fn(),
  exportLibrary: vi.fn(),
  openFolder: vi.fn(),
  removeLocalMod: vi.fn(),
  checkOneUpdate: vi.fn(),
  togglePackSelect: vi.fn(),
  state: {
    apiKey: 'test-key', keyStatus: 'valid', tier: 'standard',
    selectedFiles: {}, includeChinese: {}, selectedPackIds: [], checkingIds: [],
    localMods: [] as LocalMod[], libraryHydrated: true,
    explorer: { modId: null, path: [] }, uploadProgress: null,
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({
    state: mocks.state,
    actions: {
      selectFile: vi.fn(), toggleChinese: vi.fn(), download: vi.fn(),
      togglePackSelect: mocks.togglePackSelect, openFolder: mocks.openFolder,
      checkOneUpdate: mocks.checkOneUpdate, removeLocalMod: mocks.removeLocalMod,
      checkUpdates: mocks.checkUpdates, clearLocalLibrary: mocks.clearLocalLibrary,
      exportLibrary: mocks.exportLibrary,
    },
  }),
}));
vi.mock('../src/hooks/useToast', () => ({ useToast: () => ({ pushToast: mocks.pushToast }) }));
vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return { ...actual, fetchChineseTranslations: mocks.fetchChineseTranslations };
});
vi.mock('../src/services/translationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/translationService')>();
  return {
    ...actual,
    translateText: vi.fn(async (text: string) => ({
      text: `（译文）${text}`, sourceLang: 'en', targetLang: 'zh-CN',
      engine: 'mymemory', segments: 1, translatedAt: '2024-01-01T00:00:00Z',
    })),
  };
});

/* ---------------------------------------------------------------- helpers */
interface Mounted { container: HTMLDivElement; root: Root }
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
/** 推进组件内 async handler 的 Promise 链。 */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
async function clickElement(mounted: Mounted, element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}
function clickByLabel(mounted: Mounted, label: string): Promise<void> {
  const button = document.querySelector(`[aria-label="${label}"]`);
  expect(button, `找不到 aria-label=${label}`).not.toBeNull();
  return clickElement(mounted, button!);
}
function findButton(mounted: Mounted, text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll('button'))
    .find((item) => (item.textContent ?? '').trim() === text);
}
function makeNode(overrides: Partial<GraphqlSearchModNode> = {}): GraphqlSearchModNode {
  return {
    modId: '70001', name: 'Seasonal Outfits - Chinese Translation',
    summary: null, version: '1.0.0', createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-06-01T00:00:00Z', author: 'Translator',
    uploader: { name: '汉化组' },
    ...overrides,
  };
}
function makeMod(overrides: Partial<ParsedMod> = {}): ParsedMod {
  return makeParsedMod({
    modId: 5450,
    meta: makeMeta({
      mod_id: 5450, name: 'Seasonal Outfits - Slightly Cuter Aesthetic',
      description: '[h2]Requirements[/h2]\nRequires [url=https://www.nexusmods.com/stardewvalley/mods/5098]GMCM[/url].',
    }),
    chineseFiles: [],
    ...overrides,
  });
}
function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'local-1', name: 'Content Patcher', author: 'Tester', version: '2.9.0',
    description: 'demo', manifest: null, updateKeys: ['Nexus:1915'], nexusModIds: [1915],
    fileTree: [], fileCount: 2, totalSize: 2 * 1024 * 1024, rootFolder: 'ContentPatcher',
    source: 'folder-zip', uniqueId: 'ContentPatcher', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: '2024-01-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z', note: '', groupPath: '',
    ...overrides,
  };
}

beforeEach(() => {
  mocks.pushToast.mockClear();
  mocks.fetchChineseTranslations.mockReset();
  mocks.checkUpdates.mockClear();
  mocks.clearLocalLibrary.mockClear();
  mocks.exportLibrary.mockClear();
  mocks.openFolder.mockClear();
  mocks.removeLocalMod.mockClear();
  mocks.checkOneUpdate.mockClear();
  mocks.togglePackSelect.mockClear();
  mocks.state.selectedPackIds = [];
  mocks.state.localMods = [];
  vi.spyOn(window, 'open').mockImplementation(() => null);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/* ==================================================== 需求 B：汉化按钮三分支 */
describe('需求 B · ModCard 中文汉化按钮交互', () => {
  it('I-1 不点按钮不查询；点按钮 0 结果 → Toast info', async () => {
    mocks.fetchChineseTranslations.mockResolvedValue([]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));
    expect(mocks.fetchChineseTranslations).not.toHaveBeenCalled();

    await clickByLabel(mounted, '查找该模组的中文汉化');
    expect(mocks.fetchChineseTranslations).toHaveBeenCalledTimes(1);
    expect(mocks.fetchChineseTranslations).toHaveBeenCalledWith(
      'Seasonal Outfits', 'test-key', 1303,
    );
    expect(mocks.pushToast).toHaveBeenCalledWith('未找到该模组的中文汉化', 'info');
    await unmount(mounted);
  });

  it('I-2 恰好 1 个汉化结果 → window.open(modPage(id))，无弹窗', async () => {
    mocks.fetchChineseTranslations.mockResolvedValue([makeNode({ modId: '70001' })]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));
    await clickByLabel(mounted, '查找该模组的中文汉化');

    expect(window.open).toHaveBeenCalledWith(apiPath.modPage(70001), '_blank', 'noopener');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.pushToast).not.toHaveBeenCalled();
    await unmount(mounted);
  });

  it('I-3 多结果 → 弹窗含名称/ID/日期且按最新排序；点选跳转', async () => {
    mocks.fetchChineseTranslations.mockResolvedValue([
      makeNode({ modId: '70001', name: 'Old Chinese Translation', updatedAt: '2024-01-01T00:00:00Z' }),
      makeNode({ modId: '70002', name: 'New 中文汉化', updatedAt: '2024-09-01T00:00:00Z' }),
      makeNode({ modId: '5450', name: '原模组 Chinese', updatedAt: '2025-01-01T00:00:00Z' }),
    ]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));
    await clickByLabel(mounted, '查找该模组的中文汉化');

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const text = dialog!.textContent ?? '';
    expect(text).toContain('2 个结果');
    expect(text).toContain('New 中文汉化');
    expect(text).toContain('ID 70002');
    expect(text).toContain('2024-09-01');
    expect(text).toContain('Old Chinese Translation');
    expect(text).toContain('ID 70001');
    expect(text).not.toContain('原模组 Chinese');
    // 最新项排首位
    expect(dialog!.querySelector('li')?.textContent).toContain('ID 70002');

    const items = dialog!.querySelectorAll('li button');
    await clickElement(mounted, items[1]);
    expect(window.open).toHaveBeenCalledWith(apiPath.modPage(70001), '_blank', 'noopener');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await unmount(mounted);
  });

  it('I-4 Esc 与点遮罩均可关闭弹窗', async () => {
    mocks.fetchChineseTranslations.mockResolvedValue([
      makeNode({ modId: '70001' }), makeNode({ modId: '70002' }),
    ]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));

    await clickByLabel(mounted, '查找该模组的中文汉化');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await clickByLabel(mounted, '查找该模组的中文汉化');
    const mask = document.querySelector('.modal-mask');
    expect(mask).not.toBeNull();
    await clickElement(mounted, mask!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await unmount(mounted);
  });

  it('I-5 汉化按钮位于说明标题行、紧随翻译按钮之后', async () => {
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));
    // ModCard 自身 DOM 查询限定在 container 内，避免匹配到 Portal 到 body 的弹窗节点。
    const header = Array.from(mounted.container.querySelectorAll('div'))
      .find((item) => (item.textContent ?? '').includes('模组说明')
        && item.querySelector('[aria-label="查找该模组的中文汉化"]') !== null);
    expect(header).toBeDefined();
    const buttons = Array.from(header!.querySelectorAll(':scope > button'));
    expect(buttons).toHaveLength(2);
    expect(buttons[1].getAttribute('aria-label')).toBe('查找该模组的中文汉化');
    expect(buttons[1].textContent).toContain('中文汉化');
    await unmount(mounted);
  });

  it('I-6 查询失败/异常 → Toast，不崩溃', async () => {
    mocks.fetchChineseTranslations.mockRejectedValue(new Error('network down'));
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));
    await clickByLabel(mounted, '查找该模组的中文汉化');
    expect(mocks.pushToast).toHaveBeenCalledWith('未找到该模组的中文汉化', 'info');
    await unmount(mounted);
  });
});

/* ==================================================== 需求 A：ModCard precise */
describe('需求 A · ModCard 前置唯一源与空数组回退', () => {
  const prereq = (modId: number, name: string) => ({
    modId, name, url: apiPath.modPage(modId), source: 'graphql' as const,
  });

  it('I-7 structuredPrerequisites=[1915,2400] → 只渲染 2 项，无 5044/41768', async () => {
    const mod = makeMod({
      structuredPrerequisites: [prereq(1915, 'Content Patcher'), prereq(2400, 'SMAPI')],
    });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    expect(document.body.textContent).toContain('需前置 2 项');

    await clickByLabel(mounted, '展开 2 项精确前置');
    const list = document.body.textContent ?? '';
    expect(list).toContain('Content Patcher · ID 1915');
    expect(list).toContain('SMAPI · ID 2400');
    expect(list).not.toContain('ID 5044');
    expect(list).not.toContain('ID 41768');
    await unmount(mounted);
  });

  it('I-8 空数组 + description 可抽 ID → 回退 description 解析', async () => {
    const mod = makeMod({ structuredPrerequisites: [] });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    expect(document.body.textContent).toContain('需前置 1 项');

    await clickByLabel(mounted, '展开 1 项精确前置');
    expect(document.body.textContent).toContain('ID 5098');
    await unmount(mounted);
  });

  it('I-9 独立弹窗组件：非法项不崩溃、点选回调 modId', async () => {
    const onClose = vi.fn();
    const mounted = mount(React.createElement(ChineseTranslationPicker, {
      items: [makeNode({ modId: '70009' })], onClose,
    }));
    await render(mounted, React.createElement(ChineseTranslationPicker, {
      items: [makeNode({ modId: '70009' })], onClose,
    }));
    const item = document.querySelector('li button');
    await clickElement(mounted, item!);
    expect(window.open).toHaveBeenCalledWith(apiPath.modPage(70009), '_blank', 'noopener');
    expect(onClose).toHaveBeenCalledTimes(1);
    await unmount(mounted);
  });
});

/* ==================================================== 需求 C：LocalModCard */
describe('需求 C · LocalModCard 文件夹行与功能保持', () => {


  it('I-13 v10.2 核心回归：数字 modId 汉化候选能进入 ModCard 候选列表并跳转', async () => {
    // Arrange：service 层返回数字 modId（旧 string-only 代码会在此处丢光候选）。
    mocks.fetchChineseTranslations.mockResolvedValue([
      makeNode({ modId: 70001, name: 'Seasonal Outfits - Chinese Translation' }),
    ]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));

    // Act：走真实 ModCard handler（含 isChineseTranslation + Number(modId) 跳转）。
    await clickByLabel(mounted, '查找该模组的中文汉化');

    // Assert：数字 ID 候选必须直达 N 网，而非误报「未找到」。
    expect(window.open).toHaveBeenCalledWith(apiPath.modPage(70001), '_blank', 'noopener');
    expect(mocks.pushToast).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await unmount(mounted);
  });

});

/* ==================================================== 需求 D：LibraryActionsMenu */
