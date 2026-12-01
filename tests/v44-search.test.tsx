// @vitest-environment jsdom
/**
 * v44/T03 · 普通文件夹进入搜索结果、ID 命中只显示不勾选、新增空态文案。
 * 既有「粘贴 ID 自动勾选模组」逐字不变：selectByIds 仍只写 selectedPackIds 且仅真实模组。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { matchModsByInputIds } from '../src/utils/idSelect';
import { searchLibrary, searchLibraryByIds } from '../src/utils/librarySearch';
import { makePlainFolder, makeV44Mod } from './fixtures/v44PlainFolder';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  loadAllMods: vi.fn(async () => [] as unknown[]),
  loadMeta: vi.fn(async (_key: string) => undefined),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
}));
vi.mock('../src/services/dbService', () => ({
  loadAllMods: () => mocks.loadAllMods(),
  loadMeta: (key: string) => mocks.loadMeta(key),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  saveMod: async () => undefined,
  deleteMod: async () => undefined,
  clearAll: async () => undefined,
  openDB: async () => ({}),
}));

describe('v44 · 搜索纯函数口径', () => {
  const real = makeV44Mod('real', { nexusModIds: [2400], rootFolder: 'RealMod' });
  const folder = makePlainFolder('folder', { displayName: '2400Bundle', sourcePath: 'Mods/2400Bundle/' });
  const other = makePlainFolder('other', { displayName: 'OtherAssets' });

  it('ID 搜索：模组照旧命中并勾选，文件夹按名称命中但 matchModsByInputIds 不返回', () => {
    const hits = searchLibraryByIds([real, folder, other], [2400, 8888]);
    expect(hits.map((hit) => hit.id)).toEqual(['real', 'folder']);
    expect(hits.find((hit) => hit.id === 'folder')?.isPlainFolder).toBe(true);
    expect(matchModsByInputIds([real, folder, other], [2400, 8888]).matchedIds).toEqual(['real']);
  });

  it('文本搜索：displayName 命中普通文件夹；无命中时零结果', () => {
    expect(searchLibrary([folder, other], { query: '2400BUNDLE' }).map((hit) => hit.id)).toEqual(['folder']);
    expect(searchLibrary([folder], { query: 'not-present' })).toEqual([]);
  });
});

/* ------------------- 真实 Provider + 搜索页 ------------------- */
interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}
let captured: Captured = { actions: null, state: null };
let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(
      React.createElement(
        ToastProvider, null,
        React.createElement(
          AppStoreProvider, null,
          React.createElement(Probe),
          React.createElement(LibrarySearch, { onGoPack: () => undefined }),
        ),
      ),
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => { mountedRoot!.unmount(); });
  }
  mountedRoot = null;
  mountedContainer?.remove();
  mountedContainer = null;
  document.body.innerHTML = '';
});

/** LibrarySearch 的 ID 自动勾选有 250ms 防抖。 */
async function settleAutoSelect(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 320));
  });
}

describe('v44 · 搜索页交互与自动勾选隔离（v52/A9：不再自动勾选）', () => {
  // 【v52/A9】ID 命中显示与「文件夹」标注零改；自动勾选断言改为空数组。
  it('多 ID：真实模组只命中显示不勾选，命中的文件夹只显示不勾选且标注「文件夹」', async () => {
    await mountProvider([
      makeV44Mod('real', { nexusModIds: [2400], rootFolder: 'RealMod' }),
      makePlainFolder('folder', { displayName: '2400Bundle', sourcePath: 'Mods/2400Bundle/' }),
    ]);
    await act(async () => {
      captured.actions!.setLibraryQuery('2400,8888');
    });
    await settleAutoSelect();

    expect(captured.state!.selectedPackIds).toEqual([]);
    expect(captured.state!.selectedPackIds).not.toContain('folder');
    expect(mountedContainer!.textContent).toContain('2400Bundle');
    expect(mountedContainer!.textContent).toContain('文件夹');
    expect(mountedContainer!.querySelector('[data-testid="entry-kind"]')?.textContent).toBe('文件夹');
  });

  it('只有文件夹命中时展示新增空态文案，且不写入任何勾选', async () => {
    await mountProvider([
      makePlainFolder('folder', { displayName: '8888Assets', sourcePath: 'Mods/8888Assets/' }),
    ]);
    await act(async () => {
      captured.actions!.setLibraryQuery('8888,9999');
    });
    await settleAutoSelect();

    expect(mountedContainer!.textContent).toContain('未找到匹配模组，找到 1 个文件夹');
    expect(captured.state!.selectedPackIds).toEqual([]);
  });
});
