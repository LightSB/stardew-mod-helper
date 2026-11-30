// @vitest-environment jsdom
/**
 * v48 · P2-2 回归：FMNodeRow 四个回调稳定化后 memo 浅比较真正生效。
 * 计数替身用 memo 包裹，忠实复现浅比较：props 未变则不重渲染；
 * 同时验证勾选 / 打开的分派语义逐字不变。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rowSpy = vi.hoisted(() => ({ render: vi.fn() }));

vi.mock('../src/components/workspace/FMNodeRow', async () => {
  const ReactModule = await import('react');
  interface RowProps {
    node: { ref: { modId: string; nodeId: string | null }; name: string; kind: 'dir' | 'file' };
    selected: boolean;
    multiSelectMode: boolean;
    onToggleSelect: (selected: boolean) => void;
    onOpen: () => void;
    onLongPress: () => void;
    onInfo: () => void;
  }
  const Row = (props: RowProps): React.ReactElement => {
    rowSpy.render(props.node.ref.nodeId ?? props.node.ref.modId);
    const key = `${props.node.ref.modId}:${props.node.ref.nodeId ?? '@root'}`;
    return ReactModule.createElement(
      'li',
      { 'data-fm-key': key },
      props.multiSelectMode
        ? ReactModule.createElement('input', {
            type: 'checkbox',
            'aria-label': `勾选 ${props.node.name}`,
            checked: props.selected,
            onChange: (event: { target: { checked: boolean } }) => props.onToggleSelect(event.target.checked),
          })
        : null,
      ReactModule.createElement('button', {
        type: 'button',
        'aria-label': `${props.node.kind === 'dir' ? '进入文件夹' : '查看文件'} ${props.node.name}`,
        onClick: props.onOpen,
      }, props.node.name),
      ReactModule.createElement('button', {
        type: 'button',
        'aria-label': `信息 ${props.node.name}`,
        onClick: props.onInfo,
      }),
    );
  };
  return { default: ReactModule.memo(Row) };
});

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => { version += 1; listeners.forEach((listener) => listener()); };
  const state = {
    apiKey: '', keyStatus: 'valid' as const, tier: 'standard' as const,
    userName: null as string | null, keyMessage: '', idsInput: '', mods: [],
    loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {}, history: [],
    theme: 'light' as const, fontMode: 'system' as const, tab: 'workspace' as const,
    localMods: [] as LocalMod[], selectedPackIds: [] as string[], selectedUpdateIds: [] as string[],
    librarySort: 'name' as const,
    folderTreeUi: { checkedFolderKeys: [] as string[], expandMode: 'default' as const, expandedOverrides: {} },
    librarySearch: { query: '' }, explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[], uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [], dedupeLog: [],
    fmNav: { path: [] as Array<{ modId: string; nodeId: string | null }>, returnPath: null as unknown, scrollY: 0 },
    fmSelectedNodeKeys: [] as string[], fmClipboard: null as unknown,
  };
  const actions = {
    setTab: vi.fn(), setFontMode: vi.fn(), setTheme: vi.fn(), setKey: vi.fn(), clearKey: vi.fn(),
    validate: vi.fn(async () => undefined), clearHistory: vi.fn(), clearLocalLibrary: vi.fn(),
    setIdsInput: vi.fn(), resolveMods: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn(), selectByIds: vi.fn(), fmNavigate: vi.fn(), setLibraryScrollY: vi.fn(),
    setSearchScrollY: vi.fn(), openFolder: vi.fn(), closeFolder: vi.fn(), navigateInto: vi.fn(),
    navigateUp: vi.fn(), uploadFolderZip: vi.fn(async () => undefined),
    uploadSingleZips: vi.fn(async () => undefined), togglePackSelect: vi.fn(), setPackSelect: vi.fn(),
    clearPackSelection: vi.fn(), removeLocalMod: vi.fn(), checkUpdates: vi.fn(async () => undefined),
    checkOneUpdate: vi.fn(async () => undefined), packSelected: vi.fn(async () => undefined),
    setProgress: vi.fn(), toggleModSelect: vi.fn(), setModSelect: vi.fn(),
    copySelectedModLinks: vi.fn(async () => undefined), copyOutdatedIds: vi.fn(async () => undefined),
    goOutdatedToDownload: vi.fn(async () => undefined), toggleUpdateSelect: vi.fn(), setUpdateSelect: vi.fn(),
    setLibrarySort: vi.fn(), setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true })), writeTextFile: vi.fn(async () => ({ ok: true })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), hydrateLibrary: vi.fn(async () => undefined), clearParseIssues: vi.fn(),
    clearDedupeLog: vi.fn(),
    fmToggleSelect: vi.fn((key: string, selected: boolean) => {
      const next = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, key]))
        : state.fmSelectedNodeKeys.filter((item) => item !== key);
      state.fmSelectedNodeKeys = next;
      bump();
    }),
    setFMSelection: vi.fn((keys: string[], selected: boolean) => {
      const next = selected
        ? Array.from(new Set([...state.fmSelectedNodeKeys, ...keys]))
        : state.fmSelectedNodeKeys.filter((item) => !keys.includes(item));
      state.fmSelectedNodeKeys = next;
      bump();
    }),
    clearFMSelection: vi.fn(() => { state.fmSelectedNodeKeys = []; bump(); }),
    fmCopy: vi.fn(), fmCut: vi.fn(), fmClearClipboard: vi.fn(),
    fmPaste: vi.fn(async () => ({ ok: true, count: 0 })),
    fmMove: vi.fn(async () => ({ ok: true, count: 0 })),
    fmCompress: vi.fn(async () => undefined),
  };
  return {
    state, actions, bump,
    subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getVersion: (): number => version,
  };
});

vi.mock('../src/hooks/useAppState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useAppState')>();
  const ReactModule = await import('react');
  return {
    ...actual,
    useApp: () => {
      ReactModule.useSyncExternalStore(mocks.subscribe, mocks.getVersion, mocks.getVersion);
      return { state: mocks.state as unknown as AppState, actions: mocks.actions };
    },
  };
});

vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }) };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const onGoPack = vi.fn();

async function renderPage(): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(React.createElement(FileManagerPage, { onGoPack })); });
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
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function makeMod(): LocalMod {
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915],
    fileTree: [{ nodeId: 'd1', name: 'Docs', kind: 'dir', children: [], size: 1 }],
    fileCount: 1, totalSize: 1024, rootFolder: 'AlphaMod', groupPath: 'Mods', source: 'folder-zip',
    uniqueId: 'alpha', updateStatus: 'latest', updateInfo: null, checkError: '', note: '',
    degraded: false, lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.state.localMods = [makeMod()];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
  mocks.state.librarySearch = { query: '' };
  mocks.state.fmNav = { path: [{ modId: 'm1', nodeId: null }], returnPath: [], scrollY: 0 };
  mocks.state.fmSelectedNodeKeys = [];
  mocks.state.fmClipboard = null;
  mocks.state.lastParseIssues = [];
  mocks.state.dedupeLog = [];
});

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
});

describe('v48/P2-2 · memo(FMNodeRow) 真正生效', () => {
  it('props 未变时父组件反复重渲染，memo 行不重复渲染', async () => {
    await renderPage();
    expect(rowSpy.render).toHaveBeenCalledTimes(1);

    await act(async () => { mocks.bump(); });
    await act(async () => { mocks.bump(); });
    expect(rowSpy.render).toHaveBeenCalledTimes(1);
  });

  it('props 真变化（进入多选态）仍重渲染一次，随后无关变化不再重渲染', async () => {
    await renderPage();
    expect(rowSpy.render).toHaveBeenCalledTimes(1);

    await click(byLabel('选择'));
    expect(rowSpy.render).toHaveBeenCalledTimes(2);

    await act(async () => { mocks.bump(); });
    await act(async () => { mocks.bump(); });
    expect(rowSpy.render).toHaveBeenCalledTimes(2);
  });

  it('勾选语义不变：只写第五套勾选，绝不触碰其余四套', async () => {
    await renderPage();
    await click(byLabel('选择'));

    const checkbox = byLabel('勾选 Docs') as HTMLInputElement;
    await act(async () => { (checkbox as unknown as { click: () => void }).click(); });

    expect(mocks.actions.fmToggleSelect).toHaveBeenCalledTimes(1);
    const [key, on] = mocks.actions.fmToggleSelect.mock.calls[0] as [string, boolean];
    expect(key).toContain('d1');
    expect(on).toBe(true);
    expect(mocks.state.selectedPackIds).toEqual([]);
    expect(mocks.state.selectedUpdateIds).toEqual([]);
    expect(mocks.state.folderTreeUi.checkedFolderKeys).toEqual([]);
  });

  it('打开语义不变：点文件夹行仍按当前 path 调用 fmNavigate', async () => {
    await renderPage();
    await click(byLabel('进入文件夹 Docs'));

    expect(mocks.actions.fmNavigate).toHaveBeenCalledWith([
      { modId: 'm1', nodeId: null },
      { modId: 'm1', nodeId: 'd1' },
    ]);
  });
});
