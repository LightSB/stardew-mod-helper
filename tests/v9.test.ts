// @vitest-environment jsdom
/**
 * v9 新增行为测试（QA / 严过关）：下载页自动翻译与竞态、图片减法、工作区卡片重排。
 * 仅新增测试，不修改任何业务源码。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModCard from '../src/components/ModCard';
import ModImageGallery from '../src/components/ModImageGallery';
import LocalModCard from '../src/components/workspace/LocalModCard';
import { apiPath } from '../src/config';
import {
  clearTranslationCache,
  translationErrorMessage,
  translateText,
} from '../src/services/translationService';
import { TranslationError } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { makeParsedMod } from './fixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { pushToast } = vi.hoisted(() => ({ pushToast: vi.fn() }));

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
vi.mock('../src/hooks/useToast', () => ({ useToast: () => ({ pushToast }) }));
// 保留真实 translationErrorMessage / clearTranslationCache，只把网络请求换成可控 mock
vi.mock('../src/services/translationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/translationService')>();
  return { ...actual, translateText: vi.fn() };
});

/* ---------------------------------------------------------------- helpers */
interface Mounted { container: HTMLDivElement; root: Root }
interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; reject: (reason?: unknown) => void }
type TranslationResult = Awaited<ReturnType<typeof translateText>>;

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
/** 推进 microtask 队列，让组件内 translateText().then/.finally 落地。 */
async function settle(action: () => void = () => {}): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
    await Promise.resolve();
  });
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function translation(text: string): TranslationResult {
  return {
    text, sourceLang: 'en', targetLang: 'zh-CN', engine: 'mymemory',
    segments: 1, translatedAt: '2024-01-01T00:00:00Z',
  };
}
function clickByLabel(mounted: Mounted, label: string): void {
  const button = mounted.container.querySelector(`[aria-label="${label}"]`);
  expect(button, `找不到 aria-label=${label}`).not.toBeNull();
  act(() => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
function findButton(mounted: Mounted, text: string): HTMLButtonElement | undefined {
  return Array.from(mounted.container.querySelectorAll('button'))
    .find((item) => item.textContent === text);
}
function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'v9-local-1', name: 'Dirty Mod', author: 'Tester', version: '2.9.1',
    description: 'demo', manifest: null, updateKeys: [], nexusModIds: [1915],
    fileTree: [], fileCount: 7, totalSize: 12 * 1024 * 1024, rootFolder: 'Demo',
    source: 'folder-zip', uniqueId: 'dirty.mod', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: '2024-01-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

beforeEach(() => {
  clearTranslationCache();
  vi.mocked(translateText).mockReset();
  pushToast.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  clearTranslationCache();
});

/* ==================================================== v9 需求1：自动翻译 */
describe('v9 · ModCard 自动翻译与两态切换', () => {
  it('N1 mount 后自动翻译：source 为 aboutText、成功后默认展示译文', async () => {
    const pending = deferred<TranslationResult>();
    vi.mocked(translateText).mockReturnValue(pending.promise);
    const mod = makeParsedMod({ aboutText: 'SOURCE_TEXT' });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    const scroll = mounted.container.querySelector('.desc-scroll');

    expect(translateText).toHaveBeenCalledTimes(1);
    expect(translateText).toHaveBeenCalledWith('SOURCE_TEXT', 'zh-CN');
    expect(scroll?.textContent).toBe('SOURCE_TEXT');
    expect(mounted.container.textContent).toContain('自动翻译中…');

    await settle(() => pending.resolve(translation('自动译文')));
    expect(scroll?.textContent).toBe('自动译文');
    expect(mounted.container.textContent).toContain('已自动翻译');
    expect(mounted.container.textContent).not.toContain('在线翻译');
    await unmount(mounted);
  });

  it('N2 两态按钮可原文/译文互切，文案与 aria-pressed 同步', async () => {
    vi.mocked(translateText).mockResolvedValue(translation('自动译文'));
    const mod = makeParsedMod({ aboutText: '原文内容' });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    await settle();
    const scroll = mounted.container.querySelector('.desc-scroll');

    const toOriginal = findButton(mounted, '原文');
    expect(toOriginal).toBeDefined();
    expect(toOriginal!.getAttribute('aria-pressed')).toBe('true');
    expect(scroll?.textContent).toBe('自动译文');

    await act(async () => { toOriginal!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(scroll?.textContent).toBe('原文内容');
    expect(findButton(mounted, '查看译文')!.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      findButton(mounted, '查看译文')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(scroll?.textContent).toBe('自动译文');
    expect(translateText).toHaveBeenCalledTimes(1); // 切换不重复翻译
    await unmount(mounted);
  });

  it('N3 竞态：aboutSource 变化时旧请求晚到不覆盖新状态、不弹错误 Toast', async () => {
    const first = deferred<TranslationResult>();
    const second = deferred<TranslationResult>();
    vi.mocked(translateText)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const modA = makeParsedMod({ aboutText: 'SOURCE_A' });
    const modB = makeParsedMod({ aboutText: 'SOURCE_B' });
    const mounted = mount(React.createElement(ModCard, { mod: modA }));
    await render(mounted, React.createElement(ModCard, { mod: modA }));
    await render(mounted, React.createElement(ModCard, { mod: modB }));
    const scroll = mounted.container.querySelector('.desc-scroll');

    expect(translateText).toHaveBeenNthCalledWith(1, 'SOURCE_A', 'zh-CN');
    expect(translateText).toHaveBeenNthCalledWith(2, 'SOURCE_B', 'zh-CN');

    await settle(() => first.resolve(translation('STALE_A')));
    expect(scroll?.textContent).toBe('SOURCE_B'); // 过期结果被忽略
    expect(pushToast).not.toHaveBeenCalled();

    await settle(() => second.resolve(translation('FRESH_B')));
    expect(scroll?.textContent).toBe('FRESH_B');
    await unmount(mounted);
  });

  it('N4 卸载后 Promise 落地（成功/失败）均不报错、不污染', async () => {
    const pending = deferred<TranslationResult>();
    vi.mocked(translateText).mockReturnValue(pending.promise);
    const mod = makeParsedMod({ aboutText: 'SOURCE_X' });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    await unmount(mounted);

    await expect(settle(() => pending.reject(new TranslationError('network', 'late')))).resolves.toBeUndefined();
    expect(pushToast).not.toHaveBeenCalled();
  });

  it('N5 翻译失败：回退原文 + 错误 Toast，两态按钮禁用', async () => {
    const error = new TranslationError('network', 'boom');
    vi.mocked(translateText).mockRejectedValue(error);
    const mod = makeParsedMod({ aboutText: 'FALLBACK_ORIGINAL' });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    await settle();

    const scroll = mounted.container.querySelector('.desc-scroll');
    expect(scroll?.textContent).toBe('FALLBACK_ORIGINAL');
    expect(pushToast).toHaveBeenCalledWith(translationErrorMessage(error), 'error');
    expect(pushToast).toHaveBeenCalledWith('翻译服务连接失败，请稍后重试（已保留原文）', 'error');
    expect(findButton(mounted, '翻译中…')?.disabled).toBe(true);
    await unmount(mounted);
  });

  it('N6 空说明不发请求，保留兜底文案且按钮禁用', async () => {
    const mod = makeParsedMod({
      aboutText: undefined, aboutModDescription: undefined, fullDescription: '',
    });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    await settle();
    expect(translateText).not.toHaveBeenCalled();
    expect(mounted.container.querySelector('.desc-scroll')?.textContent).toBe('该模组暂无简介。');
    expect(findButton(mounted, '翻译中…')?.disabled).toBe(true);
    await unmount(mounted);
  });
});

/* ==================================================== v9 需求2：图片减法 */
describe('v9 · 图片交互减法', () => {
  it('N7 点击图片不触发 onOpen / 灯箱，也无全屏按钮', async () => {
    const onOpen = vi.fn();
    const mounted = mount(React.createElement(ModImageGallery, {
      images: [{ url: 'https://cdn.example/only.png' }], alt: 'only', onOpen,
    }));
    await render(mounted, React.createElement(ModImageGallery, {
      images: [{ url: 'https://cdn.example/only.png' }], alt: 'only', onOpen,
    }));
    expect(mounted.container.querySelectorAll('img')).toHaveLength(1);
    expect(mounted.container.querySelectorAll('button')).toHaveLength(0);
    expect(mounted.container.querySelector('[aria-label="全屏查看 only"]')).toBeNull();
    await act(async () => {
      mounted.container.querySelector('img')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onOpen).not.toHaveBeenCalled();
    expect(mounted.container.querySelector('[role="dialog"]')).toBeNull();
    await unmount(mounted);
  });

  it('N8 多图仍可翻页，但 ModCard 无「去 N 网看全部图片」链接', async () => {
    vi.mocked(translateText).mockResolvedValue(translation('自动译文'));
    const mod = makeParsedMod({
      aboutText: 'ABOUT',
      images: [
        { url: 'https://cdn.example/1.png' },
        { url: 'https://cdn.example/2.png' },
        { url: 'https://cdn.example/3.png' },
      ],
    });
    const mounted = mount(React.createElement(ModCard, { mod }));
    await render(mounted, React.createElement(ModCard, { mod }));
    await settle();

    expect(mounted.container.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/1.png');
    clickByLabel(mounted, '下一张预览图');
    expect(mounted.container.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/2.png');
    expect(mounted.container.textContent).toContain('2 / 3');
    // 图片页入口已移除，但模组主页入口保留
    expect(mounted.container.querySelector(`a[href="${apiPath.modImagesPage(1915)}"]`)).toBeNull();
    expect(mounted.container.textContent).not.toContain('看全部图片');
    expect(mounted.container.querySelector(`a[href="${apiPath.modPage(1915)}"]`)).not.toBeNull();
    await unmount(mounted);
  });
});

/* ==================================================== v9 需求3：工作区卡片重排 */
describe('v9 · LocalModCard 重排与脏数据兜底', () => {

  it('N10 version 为空 + nexusModIds 非法时显示「当前版本 —」「ID —」且不崩溃', async () => {
    const mod = makeLocalMod({
      version: '', nexusModIds: null as unknown as number[],
    });
    const mounted = mount(React.createElement(LocalModCard, { mod }));
    await render(mounted, React.createElement(LocalModCard, { mod }));
    expect(mounted.container.textContent).toContain('当前版本 —');
    expect(mounted.container.textContent).toContain('ID —');
    expect(mounted.container.querySelector('[aria-label="在 N 网查看模组 1915"]')).toBeNull();
    expect(mounted.container.querySelector('article')).not.toBeNull();
    await unmount(mounted);
  });
});
