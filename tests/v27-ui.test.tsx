// @vitest-environment jsdom
/**
 * v27 三处 UI 微调回归：
 *  1. 下载页初始空态不渲染像素插画，其他 EmptyState 调用点保持原样；
 *  2. 搜索页文件夹统计信息移到标题行右侧（箭头左边），标题可换行完整显示；
 *  3. 搜索页模组文件夹名不截断、整行可换行显示，勾选/浏览交互不变。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EmptyState from '../src/components/ui/EmptyState';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const state = {
    localMods: [] as LocalMod[],
    selectedPackIds: [] as string[],
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    librarySearchScrollY: 0,
  };
  const actions = {
    setSearchScrollY: vi.fn(),
    setLibraryQuery: vi.fn((query: string) => {
      state.librarySearch = { query };
      bump();
    }),
    selectByIds: vi.fn(),
    togglePackSelect: vi.fn(),
    setPackSelect: vi.fn(),
    openFolder: vi.fn(),
  };
  return {
    state,
    actions,
    bump,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getVersion: (): number => version,
  };
});

vi.mock('../src/hooks/useAppState', async () => {
  const ReactModule = await import('react');
  return {
    useApp: () => {
      ReactModule.useSyncExternalStore(mocks.subscribe, mocks.getVersion, mocks.getVersion);
      return { state: mocks.state as unknown as AppState, actions: mocks.actions };
    },
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1', name: 'Display Name', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1024,
    rootFolder: 'RootFolder', groupPath: 'Mods', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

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

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => { await cleanup(); });

describe('v27/R1 · 下载页空态不显示插画', () => {
  it('App 与浏览页 EmptyState 调用均传 illustration={false}', () => {
    const appBlocks = read('src/App.tsx').match(/<EmptyState\b[\s\S]*?\/>/g) ?? [];
    expect(appBlocks).toHaveLength(1);
    expect(appBlocks[0]).toContain('粘贴 ID，开始整理模组');
    expect(appBlocks[0]).toContain('illustration={false}');

    const explorerBlocks = read('src/components/workspace/FileTreeExplorer.tsx')
      .match(/<EmptyState\b[\s\S]*?\/>/g) ?? [];
    expect(explorerBlocks.length).toBeGreaterThan(0);
    for (const block of explorerBlocks) {
      expect(block, '浏览页空文件夹应关闭插画').toContain('illustration={false}');
    }
  });

  it('EmptyState 无论是否传 illustration 都不渲染 svg，文案与描述保留', async () => {
    await render(React.createElement(EmptyState, {
      title: '粘贴 ID，开始整理模组',
      description: '支持数字 ID 与 N 网链接混排。工具会带你一次看清文件、汉化与前置。',
      illustration: false,
    }));
    expect(document.body.textContent).toContain('粘贴 ID，开始整理模组');
    expect(document.querySelector('svg')).toBeNull();

    await cleanup();
    await render(React.createElement(EmptyState, { title: '其他空态', illustration: true }));
    expect(document.body.textContent).toContain('其他空态');
    expect(document.querySelector('svg')).toBeNull();
  });
});

describe('v27/R2 · 搜索页文件夹统计移到标题行右侧', () => {
  function makeGroupMods(): LocalMod[] {
    return [
      makeMod({
        id: 'a', groupPath: 'Mods/合集', rootFolder: 'A',
        fileCount: 10, totalSize: 100 * 1024,
      }),
      makeMod({
        id: 'b', groupPath: 'Mods/合集', rootFolder: 'B',
        fileCount: 20, totalSize: 200 * 1024,
      }),
    ];
  }

  it('统计在标题与箭头之间的右侧区域、小字灰色 shrink-0；不再有独立左对齐段落', async () => {
    mocks.state.localMods = makeGroupMods();
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));

    const button = byLabel('展开 合集');
    const children = Array.from(button.children);
    expect(children.map((child) => (
      child.getAttribute('data-testid') ?? (child.getAttribute('aria-hidden') === 'true' ? 'arrow' : '?')
    ))).toEqual(['folder-title', 'folder-stats', 'arrow']);

    const title = button.querySelector('[data-testid="folder-title"]') as HTMLElement;
    expect(title.textContent).toBe('合集');
    expect(title.textContent).not.toContain('个模组');
    expect(title.className).toContain('min-w-0');
    expect(title.className).toContain('flex-auto');
    expect(title.className).toContain('break-words');
    expect(title.className).toContain('leading-snug');
    expect(title.className).not.toContain('truncate');

    const stats = button.querySelector('[data-testid="folder-stats"]') as HTMLElement;
    expect(stats.textContent).toContain('2 个子模组 · 30 个文件 · 300 KB');
    expect(stats.className).toContain('text-[11px]');
    expect(stats.className).toContain('text-[var(--app-muted)]');
    expect(stats.className).toContain('shrink-0');
    expect(stats.className).toContain('text-right');
    expect(stats.className).toContain('ml-auto');

    const li = button.closest('li') as HTMLElement;
    expect(Array.from(li.querySelectorAll('p')).some(
      (p) => (p.textContent ?? '').includes('个子模组'),
    )).toBe(false);

    // 源码层面确保独立统计段落已移除。
    const source = read('src/components/workspace/LibrarySearch.tsx');
    expect(source).not.toMatch(/<p className="mt-1 text-\[11px\][\s\S]*?个子模组/);
  });

  it('展开、三态提示与整体勾选语义保持不变', async () => {
    mocks.state.localMods = makeGroupMods();
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));

    expect(byLabel('展开 合集').getAttribute('aria-expanded')).toBe('false');
    await click(byLabel('展开 合集'));
    expect(byLabel('收起 合集').getAttribute('aria-expanded')).toBe('true');
    expect(byLabel('勾选 A')).toBeTruthy();
    expect(byLabel('浏览 B')).toBeTruthy();

    await click(byLabel('勾选 A'));
    expect(mocks.actions.togglePackSelect).toHaveBeenCalledWith('a');

    mocks.state.selectedPackIds = ['a'];
    await act(async () => { mocks.bump(); });
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    const folderBox = byLabel('整体勾选 合集') as HTMLInputElement;
    expect(folderBox.dataset.checkState).toBe('indeterminate');
    expect(folderBox.indeterminate).toBe(true);
    expect(document.body.textContent).toContain('部分子文件夹已勾选');

    await click(folderBox);
    expect(mocks.actions.setPackSelect).toHaveBeenCalledWith(['a', 'b'], true);
  });
});

describe('v27/R3 · 模组文件夹名完整显示', () => {
  it('长名称不 truncate、可换行，作者/大小 shrink-0；勾选与浏览交互不变', async () => {
    const longName = "[CP] 6480's Giant Crops巨型作物-已汉化完整版-包含全部前置与补丁";
    mocks.state.localMods = [makeMod({
      id: 'long-mod', rootFolder: longName, groupPath: 'Mods/功能',
      author: '作者甲', fileCount: 5, totalSize: 20 * 1024,
    })];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    await click(byLabel('展开 功能'));

    const label = document.querySelector('[data-testid="mod-folder-label"]') as HTMLElement;
    expect(label).toBeTruthy();
    expect(label.textContent).toBe(longName);
    expect(label.className).toContain('min-w-0');
    expect(label.className).toContain('flex-auto');
    expect(label.className).toContain('break-words');
    expect(label.className).toContain('leading-snug');
    expect(label.className).not.toContain('truncate');

    const button = byLabel(`浏览 ${longName}`) as HTMLElement;
    expect(button.contains(label)).toBe(true);
    const meta = button.querySelector('[data-testid="mod-meta"]') as HTMLElement;
    expect(meta).toBeTruthy();
    expect(meta.textContent).toContain('作者甲');
    expect(meta.className).toContain('shrink-0');
    expect(button.className).toContain('flex-wrap');

    await click(button);
    expect(mocks.actions.openFolder).toHaveBeenCalledWith('long-mod', 'search');

    await click(byLabel(`勾选 ${longName}`));
    expect(mocks.actions.togglePackSelect).toHaveBeenCalledWith('long-mod');
  });

  it('源码中模组名 span 不含 truncate', () => {
    const source = read('src/components/workspace/LibrarySearch.tsx');
    expect(source).not.toMatch(/data-testid="mod-folder-label"[\s\S]{0,160}?truncate/);
    expect(source).toContain('break-words leading-snug');
  });
});
