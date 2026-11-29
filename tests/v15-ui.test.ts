// @vitest-environment jsdom
/** v15 UI/编排回归：文件夹单元交互、批量勾选写入、滚动记忆与恢复、面包屑守卫（真实 hook）。 */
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

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1',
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
  Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, writable: true, configurable: true });
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    value: 1000,
    configurable: true,
  });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('v15 · 搜索页文件夹单元交互', () => {
  it('【v26/B 更新】默认折叠，展开显示文件夹名/作者/统计；整体勾选、半选、单勾、点击模组浏览齐全', async () => {
    const a = makeMod({
      id: 'a', name: 'A Mod', author: 'Cyan', groupPath: 'Mods/合集', rootFolder: 'A',
      fileCount: 10, totalSize: 100 * 1024,
    });
    const b = makeMod({
      id: 'b', name: 'B Mod', author: 'Chase', groupPath: 'Mods/合集', rootFolder: 'B',
      fileCount: 20, totalSize: 200 * 1024,
    });
    seededMods = [a, b];
    const mounted = await mount(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));

    expect(byLabel('展开 合集')).toBeTruthy();
    expect(document.body.textContent).not.toContain('B Mod');
    expect(document.body.textContent).toContain('2 个子模组');
    expect(document.body.textContent).toContain('30 个文件');
    expect(document.body.textContent).toContain('300 KB');
    expect(document.body.textContent).not.toContain('目录 Mods/合集');

    await click(byLabel('展开 合集'));
    expect(document.body.textContent).toContain('A');
    expect(document.body.textContent).toContain('B');
    expect(document.body.textContent).toContain('Cyan');

    await click(byLabel('勾选 A'));
    expect(current().state.selectedPackIds).toEqual(['a']);
    const unitBox = byLabel('整体勾选 合集') as HTMLInputElement;
    expect(unitBox.indeterminate).toBe(true);
    expect(document.body.textContent).toContain('部分子文件夹已勾选');

    mocks.saveMeta.mockClear();
    await click(unitBox);
    expect(current().state.selectedPackIds).toEqual(['a', 'b']);
    expect(mocks.saveMeta).toHaveBeenCalledTimes(1);
    expect(mocks.saveMeta).toHaveBeenCalledWith('selectedPackIds', ['a', 'b']);

    await click(byLabel('整体勾选 合集'));
    expect(current().state.selectedPackIds).toEqual([]);
    expect(mocks.saveMeta).toHaveBeenCalledTimes(2);

    await click(byLabel('浏览 A'));
    expect(current().state.explorer.modId).toBe('a');
    await unmount(mounted);
  });

});

describe('v15 · 滚动记忆、恢复与面包屑守卫', () => {
  it('本地库：进入列表记录 scrollY；面包屑/浏览内导航不覆盖；关闭恢复并清零', async () => {
    seededMods = [makeMod({ id: 'a', name: 'A Mod', rootFolder: 'A', groupPath: 'Mods' })];
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 2000,
      configurable: true,
    });
    const mounted = await mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));

    Object.defineProperty(window, 'scrollY', { value: 320, writable: true, configurable: true });
    await act(async () => {
      current().actions.openFolder('a');
    });
    expect(current().state.libraryScrollY).toBe(320);
    expect(current().state.explorer.modId).toBe('a');

    Object.defineProperty(window, 'scrollY', { value: 999, writable: true, configurable: true });
    await act(async () => {
      current().actions.openFolder('a');
    });
    await act(async () => {
      current().actions.navigateInto('dir-assets');
    });
    await act(async () => {
      current().actions.navigateUp();
    });
    expect(current().state.libraryScrollY).toBe(320);

    (window.scrollTo as unknown as ReturnType<typeof vi.fn>).mockClear();
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(window.scrollTo).toHaveBeenCalledWith(0, 320);
    expect(current().state.libraryScrollY).toBe(0);
    await unmount(mounted);
  });

  it('越界取 min：列表变短后恢复到 maxScroll，不出现空白', async () => {
    seededMods = [makeMod({ id: 'a' })];
    const mounted = await mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    Object.defineProperty(window, 'scrollY', { value: 900, writable: true, configurable: true });
    await act(async () => {
      current().actions.openFolder('a');
    });
    (window.scrollTo as unknown as ReturnType<typeof vi.fn>).mockClear();
    await act(async () => {
      current().actions.closeFolder();
    });
    // maxScroll = min(1000 - 800, 900) = 200
    expect(window.scrollTo).toHaveBeenCalledWith(0, 200);
    await unmount(mounted);
  });

  it('搜索页 R1-d：位置独立存档，浏览关闭后回原位且不影响 libraryScrollY', async () => {
    seededMods = [makeMod({ id: 'a', name: 'A Mod' })];
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 2000,
      configurable: true,
    });
    const mounted = await mount(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    Object.defineProperty(window, 'scrollY', { value: 222, writable: true, configurable: true });
    await act(async () => {
      current().actions.openFolder('a', 'search');
    });
    expect(current().state.librarySearchScrollY).toBe(222);
    expect(current().state.libraryScrollY).toBe(0);
    expect(byLabel('浏览模组 A Mod')).toBeTruthy();

    (window.scrollTo as unknown as ReturnType<typeof vi.fn>).mockClear();
    await act(async () => {
      current().actions.closeFolder();
    });
    expect(window.scrollTo).toHaveBeenCalledWith(0, 222);
    expect(current().state.librarySearchScrollY).toBe(0);
    expect(current().state.libraryScrollY).toBe(0);
    await unmount(mounted);
  });
});

describe('v15 · setPackSelect 编排契约', () => {
  it('一次 dispatch + 一次 saveMeta：Set 去重、跳过不可勾项；取消不误删', async () => {
    seededMods = [
      makeMod({ id: 'a' }),
      makeMod({ id: 'b', name: 'B Mod', rootFolder: 'B', groupPath: 'Mods' }),
      makeMod({ id: 'empty', fileCount: 0, name: 'Empty', rootFolder: 'E', groupPath: 'Mods' }),
    ];
    const mounted = await mount(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    mocks.saveMeta.mockClear();

    await act(async () => {
      current().actions.setPackSelect(['a', 'b', 'empty', 'a'], true);
    });
    expect(current().state.selectedPackIds).toEqual(['a', 'b']);
    expect(mocks.saveMeta).toHaveBeenCalledTimes(1);
    expect(mocks.saveMeta).toHaveBeenCalledWith('selectedPackIds', ['a', 'b']);

    mocks.saveMeta.mockClear();
    await act(async () => {
      current().actions.setPackSelect(['a', 'ghost'], false);
    });
    expect(current().state.selectedPackIds).toEqual(['b']);
    expect(mocks.saveMeta).toHaveBeenCalledTimes(1);
    expect(mocks.saveMeta).toHaveBeenCalledWith('selectedPackIds', ['b']);
    await unmount(mounted);
  });

  it('openFolder 不写 localStorage：滚动位置仅存内存', async () => {
    seededMods = [makeMod({ id: 'a' })];
    const mounted = await mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const before = Object.keys(localStorage);
    Object.defineProperty(window, 'scrollY', { value: 456, writable: true, configurable: true });
    await act(async () => {
      current().actions.openFolder('a');
    });
    expect(Object.keys(localStorage)).toEqual(before);
    expect(current().state.libraryScrollY).toBe(456);
    await unmount(mounted);
  });

  it('【v26/B 更新】QA-P1：展开后点击每个模组节点本身进入浏览，走 search origin', async () => {
    seededMods = [
      makeMod({ id: 'a', name: 'A Mod', groupPath: 'Mods/合集', rootFolder: 'A' }),
      makeMod({ id: 'b', name: 'B Mod', groupPath: 'Mods/合集', rootFolder: 'B' }),
    ];
    const mounted = await mount(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));

    await click(byLabel('展开 合集'));
    expect(byLabel('浏览 A')).toBeTruthy();
    expect(byLabel('浏览 B')).toBeTruthy();

    Object.defineProperty(window, 'scrollY', { value: 777, writable: true, configurable: true });
    await click(byLabel('浏览 B'));
    expect(current().state.explorer.modId).toBe('b');
    // 只有 origin='search' 才会写 librarySearchScrollY，据此证明子模组浏览走 search origin。
    expect(current().state.librarySearchScrollY).toBe(777);
    expect(current().state.libraryScrollY).toBe(0);
    await unmount(mounted);
  });
});
