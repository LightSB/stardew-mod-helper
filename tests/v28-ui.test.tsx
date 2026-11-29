// @vitest-environment jsdom
/**
 * v28 追加 UI 回归：
 *  R4 搜索页无结果空态不显示像素插画（其余调用点契约不变）；
 *  R5 密钥状态徽标从顶部状态栏移入 ApiKeyPanel 标题行右侧，状态口径单点维护。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ApiKeyPanel from '../src/components/ApiKeyPanel';
import StatusBar from '../src/components/StatusBar';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import type { AppState } from '../src/types/domain';
import type { KeyStatus, PremiumTier } from '../src/types/domain';
import { getKeyStatusBadge } from '../src/utils/keyStatusBadge';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    apiKey: '', keyStatus: 'unset' as KeyStatus, tier: 'standard' as PremiumTier,
    userName: null as string | null, keyMessage: '',
    theme: 'light' as 'light' | 'dark', fontMode: 'system' as 'system' | 'custom', tab: 'download',
    localMods: [] as import('../src/types/workspace').LocalMod[],
    selectedPackIds: [] as string[],
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    librarySearchScrollY: 0,
  },
  actions: {
    setKey: vi.fn(), clearKey: vi.fn(), validate: vi.fn(async () => undefined),
    setFontMode: vi.fn(), setTheme: vi.fn(), setTab: vi.fn(),
    setSearchScrollY: vi.fn(), setLibraryQuery: vi.fn(), selectByIds: vi.fn(),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), openFolder: vi.fn(),
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({ state: mocks.state as unknown as AppState, actions: mocks.actions }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(element: React.ReactElement): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(element); });
}

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 aria-label=${label}`).not.toBeNull();
  return element as HTMLElement;
}

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.apiKey = '';
  mocks.state.keyStatus = 'unset';
  mocks.state.tier = 'standard';
  mocks.state.keyMessage = '';
  mocks.state.theme = 'light';
  mocks.state.fontMode = 'system';
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => { await cleanup(); });

describe('v28/R4 · 搜索页空态不显示插画', () => {
  it('LibrarySearch 唯一 EmptyState 调用传 illustration={false}；浏览页也已关闭插画', () => {
    const searchBlocks = read('src/components/workspace/LibrarySearch.tsx')
      .match(/<EmptyState\b[\s\S]*?\/>/g) ?? [];
    expect(searchBlocks).toHaveLength(1);
    expect(searchBlocks[0]).toContain('没有匹配的模组，换个关键词试试');
    expect(searchBlocks[0]).toContain('illustration={false}');

    const explorerBlocks = read('src/components/workspace/FileTreeExplorer.tsx')
      .match(/<EmptyState\b[\s\S]*?\/>/g) ?? [];
    expect(explorerBlocks.length).toBeGreaterThan(0);
    for (const block of explorerBlocks) {
      expect(block).toContain('illustration={false}');
    }
    expect(read('src/App.tsx')).toContain('illustration={false}');
    expect(read('src/components/workspace/LocalModLibrary.tsx')).toContain('illustration={false}');
  });

  it('无命中时空态文案可见但没有 svg', async () => {
    mocks.state.librarySearch.query = 'no-match';
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    expect(document.body.textContent).toContain('没有匹配的模组，换个关键词试试');
    expect(document.querySelector('svg')).toBeNull();
  });
});

describe('v28/R5 · 密钥状态徽标移入 ApiKeyPanel', () => {
  it('StatusBar 删除密钥徽标与跳转逻辑，字体/主题按钮保持可用', async () => {
    const source = read('src/components/StatusBar.tsx');
    expect(source).not.toContain('openKeySettings');
    expect(source).not.toContain('密钥状态：');
    expect(source).not.toContain('api-key-panel');
    expect(source).not.toContain('scrollIntoView');
    expect(source).not.toContain('statusMeta');
    expect(source).not.toContain('Premium 已验证');

    mocks.state.keyStatus = 'valid';
    mocks.state.tier = 'premium';
    await render(React.createElement(StatusBar));
    expect(document.body.textContent).not.toContain('Premium 已验证');
    expect(document.body.textContent).not.toContain('密钥已验证');
    expect(document.querySelector('[aria-label^="密钥状态"]')).toBeNull();

    const fontButton = byLabel('切换到犬神志字体');
    const themeButton = byLabel('切换到深色主题');
    expect(fontButton).toBeTruthy();
    expect(themeButton).toBeTruthy();
    await click(fontButton);
    expect(mocks.actions.setFontMode).toHaveBeenCalledWith('custom');
    await click(themeButton);
    expect(mocks.actions.setTheme).toHaveBeenCalledWith('dark');
    expect(mocks.actions.setTab).not.toHaveBeenCalled();
  });

  it('卡片标题行右侧状态 chip 紧邻「仅存本机」；纯展示、不可点击跳转', async () => {
    mocks.state.keyStatus = 'valid';
    mocks.state.tier = 'standard';
    await render(React.createElement(ApiKeyPanel));

    const chip = byLabel('密钥状态：密钥已验证');
    expect(chip.tagName).toBe('SPAN');
    expect(chip.textContent).toContain('密钥已验证');
    expect(chip.className).toContain('border-brand-500/40 text-brand-500');
    expect(chip.querySelector('[aria-hidden="true"]')?.className).toContain('bg-brand-500');
    expect(chip.closest('button')).toBeNull();

    const chipRow = chip.parentElement as HTMLElement;
    expect(Array.from(chipRow.children).map((child) => (child.textContent ?? '').trim()))
      .toEqual(['密钥已验证', '仅存本机']);
    const header = chipRow.parentElement as HTMLElement;
    expect(header.className).toContain('flex-wrap');
    expect(header.querySelector('h2')?.textContent).toContain('N 网 API Key');
    expect(header.querySelector('h2')?.className).toContain('min-w-0');

    await click(chip);
    expect(mocks.actions.setTab).not.toHaveBeenCalled();
  });

  it('六种状态的文案/圆点/配色沿用同一口径（含 Premium 覆盖）', async () => {
    const cases: ReadonlyArray<readonly [KeyStatus, PremiumTier, string, string, string]> = [
      ['unset', 'standard', '未配置密钥', 'border-slate-500/30 text-[var(--app-muted)]', 'bg-slate-400'],
      ['checking', 'standard', '正在校验…', 'border-sky-400/40 text-sky-400', 'bg-sky-400 animate-pulse'],
      ['valid', 'standard', '密钥已验证', 'border-brand-500/40 text-brand-500', 'bg-brand-500'],
      ['valid', 'premium', 'Premium 已验证', 'border-accent-400/50 text-accent-400', 'bg-accent-400'],
      ['invalid', 'standard', '密钥无效', 'border-rose-500/40 text-rose-500', 'bg-rose-500'],
      ['error', 'standard', '校验失败', 'border-rose-500/40 text-rose-500', 'bg-rose-500'],
    ];
    for (const [status, tier, label, badge, dot] of cases) {
      await cleanup();
      mocks.state.keyStatus = status;
      mocks.state.tier = tier;
      await render(React.createElement(ApiKeyPanel));

      const chip = byLabel(`密钥状态：${label}`);
      expect(chip.textContent).toContain(label);
      expect(chip.className).toContain(badge);
      expect(chip.querySelector('[aria-hidden="true"]')?.className).toContain(dot);
      expect(getKeyStatusBadge(status, tier)).toEqual({ label, dot, badge });
    }
  });

  it('状态元数据单点维护：仅 utils/keyStatusBadge.ts 定义文案与配色', () => {
    const shared = read('src/utils/keyStatusBadge.ts');
    expect(shared).toContain("label: '密钥已验证'");
    expect(shared).toContain("label: 'Premium 已验证'");
    expect(read('src/components/ApiKeyPanel.tsx'))
      .toContain('getKeyStatusBadge(state.keyStatus, state.tier)');
    for (const path of [
      'src/components/StatusBar.tsx',
      'src/components/ApiKeyPanel.tsx',
    ]) {
      const source = read(path);
      expect(source, `${path} 不应重复定义状态文案`).not.toContain("label: '密钥已验证'");
      expect(source, `${path} 不应重复定义 Premium 文案`).not.toContain("label: 'Premium 已验证'");
    }
  });
});
