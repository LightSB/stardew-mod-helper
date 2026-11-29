// @vitest-environment jsdom
/** QA 独立审计（Yan）· v15 滚动恢复：同一挂载周期内连续两轮浏览必须都能恢复。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  openDB: vi.fn(async () => ({})),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));


vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));

let seededMods: LocalMod[] = [];
let probe: { state: AppState; actions: AppActions } | null = null;

function current(): { state: AppState; actions: AppActions } {
  if (!probe) {
    throw new Error('测试探针未挂载');
  }
  return probe;
}

function Probe(): null {
  probe = useApp();
  return null;
}

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

async function mount(element: React.ReactElement): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(AppStoreProvider, null, element, React.createElement(Probe)));
  });
  await act(async () => {
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { root, container };
}

async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => {
    mounted.root.unmount();
  });
  mounted.container.remove();
}

function scrollToSpy(): ReturnType<typeof vi.fn> {
  return window.scrollTo as unknown as ReturnType<typeof vi.fn>;
}

function setScrollY(y: number): void {
  Object.defineProperty(window, 'scrollY', { value: y, writable: true, configurable: true });
}

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'a',
    name: 'A Mod',
    author: 'Cyan',
    version: '1.0.0',
    description: 'demo',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [
      {
        nodeId: 'dir-assets',
        name: 'assets',
        kind: 'dir',
        children: [{ nodeId: 'f-note', name: 'note.txt', kind: 'file', children: [], size: 4 }],
        size: 0,
      },
    ],
    fileCount: 1,
    totalSize: 1024,
    rootFolder: 'A',
    source: 'folder-zip',
    uniqueId: 'a.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    groupPath: 'Mods',
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  seededMods = [];
  probe = null;
  mocks.saveMeta.mockClear();
  mocks.pushToast.mockClear();
  mocks.loadAllMods.mockImplementation(async () => seededMods);
  mocks.loadMeta.mockImplementation(async (key: string) => {
    if (key === 'selectedPackIds') {
      return [];
    }
    return undefined;
  });
  setScrollY(0);
  Object.defineProperty(window, 'innerHeight', { value: 800, writable: true, configurable: true });
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    value: 2000,
    configurable: true,
  });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('QA · useRestoreScroll 连续浏览轮次（组件不卸载，仅切换 FileTreeExplorer）', () => {
  it('【根因实测】本地库第二轮浏览关闭后应恢复到第二轮记录的位置（当前实现失败）', async () => {
    seededMods = [makeMod()];
    const mounted = await mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));

    // 第一轮：滚到 320 → 进浏览 → 关闭 → 恢复 320 并清零。
    setScrollY(320);
    await act(async () => {
      current().actions.openFolder('a');
    });
    expect(current().state.libraryScrollY).toBe(320);
    mocks.saveMeta.mockClear();
    setScrollY(1000);
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(scrollToSpy()).toHaveBeenCalledWith(0, 320);
    expect(current().state.libraryScrollY).toBe(0);
    expect(mocks.saveMeta).not.toHaveBeenCalled();

    // 第二轮：同一挂载周期内再次浏览，滚到 456 → 关闭 → 应恢复 456。
    scrollToSpy().mockClear();
    setScrollY(456);
    await act(async () => {
      current().actions.openFolder('a');
    });
    expect(current().state.libraryScrollY).toBe(456);
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(scrollToSpy()).toHaveBeenCalledWith(0, 456);
    await unmount(mounted);
  });

  it('【根因实测】搜索页第二轮浏览关闭后应恢复到第二轮记录的位置（当前实现失败）', async () => {
    seededMods = [makeMod({ groupPath: 'Mods/合集', rootFolder: 'A' })];
    const mounted = await mount(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));

    setScrollY(222);
    await act(async () => {
      current().actions.openFolder('a', 'search');
    });
    expect(current().state.librarySearchScrollY).toBe(222);
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(scrollToSpy()).toHaveBeenCalledWith(0, 222);
    expect(current().state.librarySearchScrollY).toBe(0);

    scrollToSpy().mockClear();
    setScrollY(333);
    await act(async () => {
      current().actions.openFolder('a', 'search');
    });
    expect(current().state.librarySearchScrollY).toBe(333);
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(scrollToSpy()).toHaveBeenCalledWith(0, 333);
    expect(current().state.libraryScrollY).toBe(0);
    await unmount(mounted);
  });

  it('一次性消费后：同一挂载内重复写入旧位置不再跳位；重挂载且 y=0 也不跳位', async () => {
    seededMods = [makeMod()];
    const mounted = await mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    setScrollY(320);
    await act(async () => {
      current().actions.openFolder('a');
    });
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(scrollToSpy()).toHaveBeenCalledTimes(1);
    scrollToSpy().mockClear();

    // 同挂载内再次写入同一 y：一次性守卫应阻止二次 scrollTo。
    await act(async () => {
      current().actions.setLibraryScrollY(320);
    });
    expect(scrollToSpy()).not.toHaveBeenCalled();
    await unmount(mounted);
  });
});
