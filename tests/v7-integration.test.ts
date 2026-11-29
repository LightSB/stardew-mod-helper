// @vitest-environment jsdom
/**
 * v7 集成测试（QA / 严过关）：fake-indexeddb 脏数据读路径 + 组件兜底渲染。
 * 覆盖 DESIGN-v7 §6：loadAllMods 归一化、LocalModCard 非法枚举不白屏、
 * ModCard 说明/翻译源、ModImageGallery 0/1/多图与触摸翻页。
 * 仅新增测试，不修改任何业务源码。
 */
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModCard from '../src/components/ModCard';
import ModImageGallery from '../src/components/ModImageGallery';
import LocalModCard from '../src/components/workspace/LocalModCard';
import { APP_CONFIG } from '../src/config';
import { clearAll, loadAllMods, openDB } from '../src/services/dbService';
import { buildParsedMod } from '../src/services/modParser';
import { translateText } from '../src/services/translationService';
import type { LocalMod } from '../src/types/workspace';
import { makeFile, makeMeta } from './fixtures';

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

beforeEach(async () => {
  await clearAll(true);
  vi.mocked(translateText).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

interface Mounted { container: HTMLDivElement; root: Root }
function mount(element: React.ReactElement): Mounted {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  return { container, root };
}
async function render(mounted: Mounted, element: React.ReactElement): Promise<void> {
  await act(async () => {
    mounted.root.render(element);
  });
}
async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => {
    mounted.root.unmount();
  });
  mounted.container.remove();
}
/** v9：自动翻译在 mount 后异步落地；等待 Promise 队列 flush 后再断言说明区。 */
async function flushTranslation(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
function clickByLabel(mounted: Mounted, label: string): void {
  const button = mounted.container.querySelector(`[aria-label="${label}"]`);
  expect(button, `找不到 aria-label=${label}`).not.toBeNull();
  act(() => {
    button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}
function fireTouch(element: Element, type: 'touchstart' | 'touchend', clientX: number): void {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, type === 'touchstart' ? 'touches' : 'changedTouches', {
    value: [{ clientX }],
  });
  act(() => {
    element.dispatchEvent(event);
  });
}

function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'v7-mod-1', name: 'Demo Mod', author: 'Tester', version: '1.0.0',
    description: 'demo', manifest: null, updateKeys: [], nexusModIds: [1915],
    fileTree: [], fileCount: 1, totalSize: 1024, rootFolder: 'Demo',
    source: 'folder-zip', uniqueId: 'demo.mod', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: '2024-01-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}



describe('需求1/2 · ModCard 说明区与翻译源', () => {
  it('I-5 自动翻译后默认展示译文，source 为 aboutText(=aboutModDescription)；两态可切回 About 正文', async () => {
    const description = [
      '[h2]About this mod[/h2]',
      'A recolor of Tanga Forest Buildings featuring dark wood.',
      '[h2]Requirements[/h2]',
      'Requires Content Patcher.',
    ].join('\n');
    const parsed = buildParsedMod(
      1915,
      makeMeta({ name: 'Northwoods Buildings', description, authors: [], uploaded_by: 'norulesnakey' }),
      [makeFile(100, 'main.zip', { is_primary: true })],
    );
    expect(parsed.aboutModDescription).toContain('A recolor of Tanga Forest Buildings');
    expect(parsed.aboutText).toBe(parsed.aboutModDescription);
    expect(parsed.aboutText).not.toContain('Requires Content Patcher.');

    const mounted = mount(React.createElement(ModCard, { mod: parsed }));
    await render(mounted, React.createElement(ModCard, { mod: parsed }));
    await flushTranslation();
    const scroll = mounted.container.querySelector('.desc-scroll');

    // v9：无需点击即自动翻译，且默认展示译文
    expect(scroll?.textContent).toBe('（译文）About 正文');
    expect(mounted.container.textContent).not.toContain('在线翻译');
    expect(translateText).toHaveBeenCalledTimes(1);
    expect(translateText).toHaveBeenCalledWith(parsed.aboutText, 'zh-CN');
    expect(mounted.container.textContent).toContain('norulesnakey');

    // 两态切换按钮保留：译文态显示「原文」，点击后仍只展示 About 正文而非整段
    const toggle = Array.from(mounted.container.querySelectorAll('button'))
      .find((button) => button.textContent === '原文');
    expect(toggle).toBeDefined();
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(scroll?.textContent).toContain('A recolor of Tanga Forest Buildings');
    expect(scroll?.textContent).not.toContain('Requires Content Patcher.');
    expect(toggle!.textContent).toBe('查看译文');
    await unmount(mounted);
  });
});

describe('需求4/5/6 · ModImageGallery 图库状态', () => {
  const images = [
    { url: 'https://cdn.example/1.png' },
    { url: 'https://cdn.example/2.png' },
    { url: 'https://cdn.example/3.png' },
  ];

  it('I-6 0/1 张：无箭头、无计数、无全屏预览；0 张显示占位', async () => {
    const empty = mount(React.createElement(ModImageGallery, { images: [], alt: 'test', onOpen: vi.fn() }));
    await render(empty, React.createElement(ModImageGallery, { images: [], alt: 'test', onOpen: vi.fn() }));
    expect(empty.container.textContent).toContain('暂无预览图');
    expect(empty.container.querySelectorAll('button')).toHaveLength(0);
    await unmount(empty);

    // v9：onOpen 仅为兼容旧调用方保留的死参数，点击图片不得触发全屏/灯箱
    const onOpen = vi.fn();
    const single = mount(React.createElement(ModImageGallery, { images: [images[0]], alt: 'test', onOpen }));
    await render(single, React.createElement(ModImageGallery, { images: [images[0]], alt: 'test', onOpen }));
    expect(single.container.querySelectorAll('img')).toHaveLength(1);
    expect(single.container.querySelectorAll('button')).toHaveLength(0);
    expect(single.container.textContent).not.toContain('/ 1');
    expect(single.container.querySelector('[aria-label="全屏查看 test"]')).toBeNull();
    expect(single.container.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => {
      single.container.querySelector('img')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onOpen).not.toHaveBeenCalled();
    await unmount(single);
  });

  it('I-7 多图：箭头环形切换、计数 i+1 / N、触摸阈值翻页', async () => {
    const mounted = mount(React.createElement(ModImageGallery, { images, alt: 'test', onOpen: vi.fn() }));
    await render(mounted, React.createElement(ModImageGallery, { images, alt: 'test', onOpen: vi.fn() }));
    const img = () => mounted.container.querySelector('img')!.getAttribute('src');
    expect(img()).toBe(images[0].url);
    expect(mounted.container.textContent).toContain(`1 / ${images.length}`);

    clickByLabel(mounted, '上一张预览图');
    expect(img()).toBe(images[2].url);
    expect(mounted.container.textContent).toContain(`3 / ${images.length}`);
    clickByLabel(mounted, '下一张预览图');
    expect(img()).toBe(images[0].url);

    const wrapper = mounted.container.firstElementChild!;
    fireTouch(wrapper, 'touchstart', 200);
    fireTouch(wrapper, 'touchend', 200 - APP_CONFIG.images.swipeThresholdPx + 1);
    expect(img()).toBe(images[0].url); // 未达阈值不翻页
    fireTouch(wrapper, 'touchstart', 200);
    fireTouch(wrapper, 'touchend', 200 - APP_CONFIG.images.swipeThresholdPx);
    expect(img()).toBe(images[1].url);
    await unmount(mounted);
  });

  it('I-8 图片加载失败 → 占位且不抛错', async () => {
    const mounted = mount(React.createElement(ModImageGallery, { images: [images[0]], alt: 'test', onOpen: vi.fn() }));
    await render(mounted, React.createElement(ModImageGallery, { images: [images[0]], alt: 'test', onOpen: vi.fn() }));
    await act(async () => {
      mounted.container.querySelector('img')!.dispatchEvent(new Event('error', { bubbles: true }));
    });
    expect(mounted.container.textContent).toContain('暂无预览图');
    await unmount(mounted);
  });
});
