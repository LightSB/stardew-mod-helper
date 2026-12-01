// @vitest-environment jsdom
/**
 * 【v51/T04】所见即所得压缩：
 * 合成目录（含「前置」嵌套）→ zip 顶层=所选目录、内部层级原样；
 * 真实节点 / 混合勾选仍单次下载；packSelected 仍 Mods.zip 且套 rootFolder。
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
  pushToast: vi.fn(),
  downloadBlobFile: vi.fn(async () => undefined),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));
vi.mock('../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/download')>();
  return { ...actual, downloadBlobFile: (...args: unknown[]) => mocks.downloadBlobFile(...args as [Blob, string, string]) };
});
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});

function blob(text: string): Blob {
  return new Blob([text], { type: 'text/plain' });
}

function file(nodeId: string, name: string, text = name): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: blob(text), size: text.length, mime: 'text/plain' };
}

function dir(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 10,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function nestedMods(): LocalMod[] {
  return [
    makeMod('m-manifest', {
      name: 'SomeMod', rootFolder: 'SomeMod', groupPath: '前置', sourcePath: '前置/SomeMod/',
      fileTree: [file('f-manifest', 'manifest.json', '{}'), dir('d-content', 'content', [
        file('f-patch', 'patch.json', '{}'), dir('d-deep', 'deep', [file('f-a', 'a.txt', 'A')]),
      ])],
    }),
    makeMod('m-plain', {
      name: '前置', rootFolder: '前置', sourcePath: '前置/', isPlainFolder: true,
      fileTree: [dir('d-sub', '子目录', [file('f-r2', 'readme.txt', 'R')]), file('f-r1', 'readme.txt', 'TOP')],
    }),
    makeMod('m-loose', {
      name: 'archive', rootFolder: 'archive', sourcePath: '__root__/', isPlainFolder: true,
      fileTree: [file('f-loose', 'loose.txt', 'L')],
    }),
  ];
}

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}

let captured: Captured = { actions: null, state: null };
let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

async function mount(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(ToastProviderStub, null, React.createElement(AppStoreProvider, null, React.createElement(Probe))),
    );
  });
}

/** 不需要真实 Toast UI，useToast 已 mock；用最简 provider 占位。 */
function ToastProviderStub({ children }: { children?: React.ReactNode }): React.ReactElement {
  return React.createElement(React.Fragment, null, children);
}

async function downloadedNames(): Promise<string[]> {
  const call = mocks.downloadBlobFile.mock.calls[0];
  expect(call, '未发生下载').toBeDefined();
  const zip = await JSZip.loadAsync(await (call![0] as Blob).arrayBuffer());
  return Object.keys(zip.files).filter((name) => !zip.files[name]?.dir).sort();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
});

afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

describe('v51/T04 · 合成目录压缩所见即所得', () => {
  it('勾选「前置」：顶层=前置，两类 mod 的完整层级逐字写入，不含散文件', async () => {
    await mount(nestedMods());
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: '__archive__', nodeId: '前置' }]);
    });
    expect(mocks.downloadBlobFile).toHaveBeenCalledTimes(1);
    expect(mocks.downloadBlobFile.mock.calls[0][1]).toBe('前置.zip');
    expect(await downloadedNames()).toEqual([
      '前置/SomeMod/content/deep/a.txt',
      '前置/SomeMod/content/patch.json',
      '前置/SomeMod/manifest.json',
      '前置/readme.txt',
      '前置/子目录/readme.txt',
    ]);
  });

  it('勾选「前置/SomeMod」：顶层=SomeMod，内部仍为 content/...', async () => {
    await mount(nestedMods());
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: '__archive__', nodeId: '前置/SomeMod' }]);
    });
    expect(await downloadedNames()).toEqual([
      'SomeMod/content/deep/a.txt',
      'SomeMod/content/patch.json',
      'SomeMod/manifest.json',
    ]);
  });

  it('【G2】同时勾选祖先与后代：单次下载且产物与仅选祖先一致', async () => {
    await mount(nestedMods());
    await act(async () => {
      await captured.actions!.fmCompress([
        { modId: '__archive__', nodeId: '前置' },
        { modId: '__archive__', nodeId: '前置/SomeMod' },
      ]);
    });
    expect(mocks.downloadBlobFile).toHaveBeenCalledTimes(1);
    expect(await downloadedNames()).toEqual([
      '前置/SomeMod/content/deep/a.txt',
      '前置/SomeMod/content/patch.json',
      '前置/SomeMod/manifest.json',
      '前置/readme.txt',
      '前置/子目录/readme.txt',
    ]);
  });

  it('真实节点与合成目录混合：仍单次 zip、单次下载，两条旧产物口径不变', async () => {
    await mount(nestedMods());
    await act(async () => {
      await captured.actions!.fmCompress([
        { modId: '__archive__', nodeId: '前置/SomeMod' },
        { modId: 'm-loose', nodeId: 'f-loose' },
      ]);
    });
    expect(mocks.downloadBlobFile).toHaveBeenCalledTimes(1);
    expect(await downloadedNames()).toEqual([
      'SomeMod/content/deep/a.txt',
      'SomeMod/content/patch.json',
      'SomeMod/manifest.json',
      'loose.txt',
    ]);
  });

  it('真实子目录压缩仍为 Docs/a.txt 形态（v45 口径零改）', async () => {
    await mount([makeMod('m1', {
      rootFolder: 'Docs',
      fileTree: [dir('d-docs', 'Docs', [file('f-a', 'a.txt', 'A')])],
    })]);
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: 'm1', nodeId: 'd-docs' }]);
    });
    expect(await downloadedNames()).toEqual(['Docs/a.txt']);
  });
});

describe('v51/T04 · PackPanel 产物冻结', () => {
  it('packSelected 仍输出 Mods.zip 且套一层 rootFolder', async () => {
    await mount([makeMod('m1', {
      rootFolder: 'Docs',
      fileTree: [dir('d-docs', 'Docs', [file('f-a', 'a.txt', 'A')]), file('f-root', 'manifest.json', '{}')],
    })]);
    await act(async () => {
      captured.actions!.setPackSelect(['m1'], true);
    });
    await act(async () => {
      await captured.actions!.packSelected();
    });
    expect(mocks.downloadBlobFile).toHaveBeenCalledTimes(1);
    expect(mocks.downloadBlobFile.mock.calls[0][1]).toBe('Mods.zip');
    expect(await downloadedNames()).toEqual(['Docs/Docs/a.txt', 'Docs/manifest.json']);
  });
});
