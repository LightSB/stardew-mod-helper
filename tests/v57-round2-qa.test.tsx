// @vitest-environment jsdom
/**
 * 【v57/BugFix 第2轮 · 最终回归 QA 补充】ROUTE: QA
 *
 * 本文件只加测试、不改源码，为工程师第2轮修复提供独立运行时实证：
 *  - compat（无 sourcePath）视图下钻 / 新建 / 面包屑跳转分支逐字不变；
 *  - 遗留点1：混合 path 下 navigateUp 反复右滑不会空列表、不误写老 mod；
 *  - 缺陷2补强：归档根残留真实 ref 时 fmPaste 也绝不写进老 mod 真实目录。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async () => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined),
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

import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}

let captured: Captured = { actions: null, state: null };
let root: Root | null = null;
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
    root!.render(React.createElement(
      AppStoreProvider,
      null,
      React.createElement(Probe),
      React.createElement(FileManagerPage, { onGoPack: vi.fn() }),
    ));
  });
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function present(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function absent(label: string): void {
  expect(document.querySelector(`[aria-label="${label}"]`), `不应出现 ${label}`).toBeNull();
}

function file(nodeId: string, name: string, text = name): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob([text]), size: text.length, mime: 'text/plain' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name: id, author: 'Tester', version: '1.0.0', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 10,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}
function legacyMod(): LocalMod {
  return makeMod('legacy', {
    rootFolder: 'Legacy',
    fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
  });
}
async function zipFile(entries: Record<string, string>, name = 'incoming.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}
async function importZip(file: File): Promise<void> {
  await act(async () => { await captured.actions!.uploadFolderZip(file); });
  await act(async () => { await Promise.resolve(); });
}
function legacyOldFolder(): FSTreeNode | undefined {
  return captured.state!.localMods.find((mod) => mod.id === 'legacy')
    ?.fileTree.find((node) => node.nodeId === 'd-legacy-sub');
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

describe('v57 第2轮 QA · compat（无 sourcePath）视图分支零改', () => {
  it('[QA-compat-1] 下钻到真实目录后新建文件夹，写入真实 mod 当前目录（currentTargetRef compat 分支）', async () => {
    await mount([legacyMod()]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    present('文件行 old.txt');

    const originalPrompt = window.prompt;
    window.prompt = vi.fn(() => 'CompatNewFolder') as typeof window.prompt;
    try {
      await click(present('更多操作'));
      await click(present('新建文件夹'));
    } finally {
      window.prompt = originalPrompt;
    }

    // 兼容视图写入目标 = { currentModId, parentId }，必须落进 OldFolder，而非哨兵 / 库根。
    expect(legacyOldFolder()?.children?.some((node) => node.name === 'CompatNewFolder')).toBe(true);
    present('文件夹行 CompatNewFolder');
  });

  it('[QA-compat-2] 下钻两点后点面包屑「返回到 Legacy」按原始 path 切片回到挂载点层（handleJump compat 分支）', async () => {
    await mount([legacyMod()]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    await click(present('返回到 Legacy'));
    // 回到挂载点层：应再次看到 OldFolder，且 path 收缩为 1 段。
    present('文件夹行 OldFolder');
    expect(captured.state!.fmNav.path).toHaveLength(1);
    expect(captured.state!.fmNav.path[0].nodeId).toBeNull();
  });
});

describe('v57 第2轮 QA · 遗留点1（navigateUp 混合 path）安全性', () => {
  it('[QA-遗留点1] 混合 path 下反复右滑返回不空列表、不误写老 mod 真实目录', async () => {
    await mount([legacyMod()]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    // 归档下钻到 Mods/MyMod，构造 [真实 ref ×2, 归档段 ×2] 混合 path。
    await click(present('进入文件夹 Mods'));
    await click(present('进入文件夹 MyMod'));
    present('文件夹行 content');
    expect(captured.state!.fmNav.path.length).toBe(4);

    // navigateUp 的实现等价：fmNavigate(path.slice(0, -1))。反复触发直到回根。
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        const current = captured.state!.fmNav.path;
        captured.actions!.fmNavigate(current.slice(0, -1));
      });
      // 归档视图下 archiveSegments 持续过滤，任何一级都不应出现「此文件夹为空」。
      absent('此文件夹为空');
    }
    // 回到归档根后仍能看到归档顶层，老 mod 真实目录未被写入。
    present('文件夹行 Mods');
    expect(legacyOldFolder()?.children?.some((node) => node.name === 'old.txt')).toBe(true);
    expect(legacyOldFolder()?.children?.length).toBe(1);
  });
});

describe('v57 第2轮 QA · 缺陷2补强（三个写入点全覆盖）', () => {
  it('[QA-缺陷2-paste] 归档根残留真实 ref 时 fmPaste 拒绝写入 __archive__ 哨兵，绝不落老 mod 目录', async () => {
    await mount([legacyMod()]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    // 先把真实节点放进剪贴板，制造一个确实想粘贴的场景。
    await act(async () => {
      captured.actions!.fmCopy([{ modId: 'legacy', nodeId: 'f-old' }]);
    });
    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    expect(captured.state!.fmNav.view).toBe('archive');

    // 归档根 currentTargetRef = archiveRef('') = __archive__ 哨兵；数据层应拒绝。
    let result: { ok: boolean; reason?: string } | undefined;
    await act(async () => {
      result = await captured.actions!.fmPaste({ modId: '__archive__', nodeId: '' });
    });
    expect(result?.ok).toBe(false);
    expect(result?.reason).toBe('NOT_FOUND');
    // 老 mod 真实目录内容原样，无粘贴进来的副本。
    expect(legacyOldFolder()?.children?.filter((node) => node.name === 'old.txt')).toHaveLength(1);
    absent('文件夹行 old.txt');
  });
});
