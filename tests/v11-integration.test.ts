// @vitest-environment jsdom
/**
 * v11 集成测试（QA / 严过关）：DESIGN-v11 §6.2 组件 / DOM 要点。
 * 需求 A：ModCard 打分排序接入（单结果 / 多结果 / 原模组排除）。
 * 需求 B：LibraryActionsMenu iOS 菜单 DOM 结构、状态回显、6 回调、外部点击/Esc 关闭。
 * 只新增测试，不修改任何业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModCard from '../src/components/ModCard';
import LibraryActionsMenu from '../src/components/workspace/LibraryActionsMenu';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import { apiPath } from '../src/config';
import type { ParsedMod } from '../src/types/domain';
import type { GraphqlSearchModNode } from '../src/types/nexus';
import type { LocalMod } from '../src/types/workspace';
import type { ExportFormat } from '../src/services/exportService';
import { makeMeta, makeParsedMod } from './fixtures';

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
function makeNode(overrides: Partial<GraphqlSearchModNode> = {}): GraphqlSearchModNode {
  return {
    modId: 70001,
    name: 'Seasonal Outfits - Chinese Translation',
    summary: null, version: '1.0.0',
    createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-06-01T00:00:00Z',
    author: 'Translator', uploader: { name: '汉化组' },
    ...overrides,
  };
}
function sveNodes(): GraphqlSearchModNode[] {
  return [
    makeNode({
      modId: 38508, name: "ZH's Fancy Grub - Chinese translation Supplement",
      updatedAt: '2025-05-20T00:00:00Z',
    }),
    makeNode({
      modId: 12477, name: 'SVE NPC Adventures - Chinese',
      updatedAt: '2025-04-01T00:00:00Z',
    }),
    makeNode({
      modId: 10342, name: 'Stardew Valley Expanded - Chinese',
      updatedAt: '2025-07-05T00:00:00Z',
    }),
    makeNode({
      modId: 28329, name: 'image translation-Chinese fix',
      updatedAt: '2025-05-10T00:00:00Z',
    }),
    makeNode({
      modId: 38642, name: 'Stardew Valley Expanded Forage Crops and Bushes Chinese',
      updatedAt: '2025-06-01T00:00:00Z',
    }),
  ];
}
function makeMod(): ParsedMod {
  return makeParsedMod({
    modId: 3753,
    meta: makeMeta({ mod_id: 3753, name: 'Stardew Valley Expanded' }),
    chineseFiles: [],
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
  mocks.state.selectedPackIds = [];
  mocks.state.localMods = [];
  vi.spyOn(window, 'open').mockImplementation(() => null);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/* ===================================== 6.2 · ModCard 打分排序接入（需求 A） */

describe('需求 A · ModCard 使用相关性打分排序', () => {
  it('M-1 单结果：非中文节点被过滤，唯一汉化（数字 modId）直达 N 网，无弹窗', async () => {
    mocks.fetchChineseTranslations.mockResolvedValue([
      makeNode({
        modId: 38642,
        name: 'Stardew Valley Expanded Forage Crops and Bushes Chinese',
        updatedAt: '2025-06-01T00:00:00Z',
      }),
      makeNode({
        modId: 99999, name: 'Plain English Mod',
        summary: null, author: null, uploader: null,
      }),
    ]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));

    await clickByLabel(mounted, '查找该模组的中文汉化');

    expect(mocks.fetchChineseTranslations).toHaveBeenCalledWith(
      'Stardew Valley Expanded', 'test-key', 1303,
    );
    expect(window.open).toHaveBeenCalledWith(apiPath.modPage(38642), '_blank', 'noopener');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.pushToast).not.toHaveBeenCalled();
    await unmount(mounted);
  });

  it('M-2 多结果：弹窗按打分排序，10342 第一、38642 第二，原模组被剔除，点击首项跳转', async () => {
    mocks.fetchChineseTranslations.mockResolvedValue([
      ...sveNodes(),
      makeNode({ modId: 3753, name: 'Stardew Valley Expanded Chinese Original' }),
    ]);
    const mounted = mount(React.createElement(ModCard, { mod: makeMod() }));
    await render(mounted, React.createElement(ModCard, { mod: makeMod() }));

    await clickByLabel(mounted, '查找该模组的中文汉化');

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('5 个结果');
    const ids = Array.from(dialog!.querySelectorAll('li'))
      .map((li) => (li.textContent ?? '').match(/ID (\d+)/)?.[1]);
    expect(ids).toEqual(['10342', '38642', '38508', '28329', '12477']);
    expect(dialog!.textContent).not.toContain('ID 3753');

    await clickElement(mounted, dialog!.querySelector('li button')!);
    expect(window.open).toHaveBeenCalledWith(apiPath.modPage(10342), '_blank', 'noopener');
    await unmount(mounted);
  });
});

/* ============================== 6.2 · iOS 菜单 DOM / 交互（需求 B） */

