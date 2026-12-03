// @vitest-environment jsdom
/**
 * v33 回归：
 *  1. 本地库打包选中与文件夹三态联动、文件夹内置顶，检测范围仍只认 checkedFolderKeys；
 *  2. iOS 输入字号 JS 兜底（inline 16px + focusin + 动态节点）；
 *  3. 搜索页标题去掉重复的 [N 个模组]，本地库计数保留。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { buildFolderTree, collectDescendantKeys } from '../src/utils/folderTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const noop = vi.fn(() => undefined);
  const state = {
    apiKey: '', keyStatus: 'valid', tier: 'standard', userName: null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {},
    history: [], theme: 'light', fontMode: 'system', tab: 'workspace',
    localMods: [] as LocalMod[],
    selectedPackIds: [] as string[],
    
    
    folderTreeUi: {
      checkedFolderKeys: [] as string[], expandMode: 'default' as const, expandedOverrides: {},
    },
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    
    uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
  };
  const actions = {
    setLibraryScrollY: noop, setSearchScrollY: noop, setLibraryQuery: noop,
    selectByIds: noop, openFolder: vi.fn(), setPackSelect: vi.fn(), togglePackSelect: vi.fn(),
    setFolderCheck: vi.fn(), clearFolderCheck: noop, toggleFolderExpand: noop,
    setFolderExpandMode: noop, 
    closeFolder: noop, navigateInto: noop, navigateUp: noop,
    exportLibrary: noop, clearLocalLibrary: noop, clearPackSelection: noop,
    
    
    
    
    removeLocalMod: noop, uploadFolderZip: vi.fn(async () => undefined),
    uploadSingleZips: vi.fn(async () => undefined), addFolderIntoNode: noop,
    renameNode: noop, deleteNode: noop, pickFilesIntoNode: vi.fn(async () => undefined),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    setKey: noop, clearKey: noop, validate: vi.fn(async () => undefined),
    setIdsInput: noop, resolveMods: vi.fn(async () => undefined),
    toggleChinese: noop, selectFile: noop, download: vi.fn(async () => undefined),
    redownload: vi.fn(async () => undefined), toggleModSelect: noop, setModSelect: noop,
    copySelectedModLinks: vi.fn(async () => undefined), 
    setTheme: noop, setFontMode: noop, setTab: noop, clearHistory: noop,
    packSelected: vi.fn(async () => undefined), setProgress: noop,
    hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: noop,
  };
  return {
    state, actions, bump,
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
vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }),
}));

let libraryRoot: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(id: string, name: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1024,
    rootFolder: name, groupPath: 'Mods/功能', source: 'folder-zip', uniqueId: '',
    
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

async function renderLibrary(): Promise<void> {
  if (!libraryRoot) {
    container = document.createElement('div');
    document.body.appendChild(container);
    libraryRoot = createRoot(container);
  }
  await act(async () => { libraryRoot!.render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() })); });
}

async function cleanup(): Promise<void> {
  if (libraryRoot) {
    await act(async () => { libraryRoot!.unmount(); });
    libraryRoot = null;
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
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.folderTreeUi = {
    checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
  };
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => { await cleanup(); });
describe('v33/R2 · iOS 字号方案改为「仅聚焦放大」', () => {
  it('永久 inline 16px 的 JS 兜底已彻底下线，入口不再调用/写 inline 字号', () => {
    const main = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf-8');
    expect(main).not.toContain('iosInputZoomGuard');
    expect(main).not.toContain('installIosInputZoomGuard');
    expect(main).not.toContain('style.fontSize');
    expect(() => readFileSync(
      join(process.cwd(), 'src/utils/iosInputZoomGuard.ts'), 'utf-8',
    )).toThrow();
  });

  it('保留 CSS :focus 与 viewport 兜底，平时不再全局强制 16px', () => {
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf-8');
    expect(css).toContain('textarea:focus');
    expect(css).toContain('select:focus');
    expect(css).not.toMatch(/^select\s*\{/m);
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf-8');
    expect(html).toContain('maximum-scale=1');
    expect(html).toContain('user-scalable=no');
  });
});

describe('v33/R3 · 搜索页模组数去重', () => {
  it('搜索页标题只留文件夹名，右侧统计保留；本地库计数不受影响', () => {
    const search = readFileSync(
      join(process.cwd(), 'src/components/workspace/LibrarySearch.tsx'), 'utf-8',
    );
    expect(search).not.toMatch(/data-testid="folder-title"[\s\S]{0,320}?个模组/);
    expect(search).toContain('个子模组 · {stats.fileCount} 个文件');
    const row = readFileSync(
      join(process.cwd(), 'src/components/workspace/FolderTreeNodeRow.tsx'), 'utf-8',
    );
    expect(row).toContain('[{node.subtreeModIds.length} 个模组]');
  });
});
