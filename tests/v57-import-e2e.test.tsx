// @vitest-environment jsdom
/**
 * 【v57/BugFix】端到端复现：导入 zip 后提示完成，但文件列表看不到新内容。
 *
 * 关键场景：库里原本是「无 sourcePath 的老数据」（归档视图自动回退为挂载点兼容视图），
 * 用户已在该视图下钻到某个真实文件夹内部；此时导入一个带 sourcePath 的新包，
 * archiveView 由 false 翻转为 true，旧 path 的 nodeId 被当作归档路径段 → 查无此节点 → 空列表。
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
import { buildTreeFromPaths } from '../src/utils/fsTree';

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

async function zipFile(entries: Record<string, string>, name = 'incoming.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

async function importZip(file: File): Promise<void> {
  await act(async () => {
    await captured.actions!.uploadFolderZip(file);
  });
  await act(async () => { await Promise.resolve(); });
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

describe('v61/BugFix · 端到端：导入后文件列表可见（单一真实树）', () => {
  const MYMOD_ZIP = {
    'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
    'Mods/MyMod/content/a.txt': 'A',
  };

  it('空库导入带分类目录的 zip：1 FsRoot + 1 索引，FM 根层直接是 zip 真实顶层', async () => {
    await mount([]);
    await importZip(await zipFile(MYMOD_ZIP));
    expect(captured.state!.localMods).toHaveLength(2);
    expect(captured.state!.uploadProgress?.phase).toBe('done');
    const root = captured.state!.localMods.find((mod) => mod.role === 'fs-root')!;
    const index = captured.state!.localMods.find((mod) => mod.role === 'mod')!;
    expect(root.fileTree[0].name).toBe('Mods');
    expect(root.fileTree[0].children[0].name).toBe('MyMod');
    expect(root.fileTree[0].children[0].children.some((node) => node.name === 'content')).toBe(true);
    expect(JSON.stringify(root.fileTree)).not.toContain('::mat::');
    expect(index.fileTree).toEqual([]);
    expect(index.treeRootId).toBeTruthy();
    // 【v64/T04】无包名挂载层：根层逐字为真实分类节点。
    present('文件夹行 Mods');
    await click(present('进入文件夹 Mods'));
    present('文件夹行 MyMod');
  });

  it('老库根层下导入：FsRoot 真实顶层与原挂载点并列，无 view 翻转', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    await importZip(await zipFile(MYMOD_ZIP));
    expect(captured.state!.localMods).toHaveLength(3);
    present('文件夹行 Legacy');
    present('文件夹行 Mods');
  });

  it('老库下钻到真实文件夹内部后导入：path 仍是真实 ref，回到挂载点层新包可见', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    expect(present('文件行 old.txt')).toBeTruthy();
    expect(captured.state!.fmNav.path.length).toBe(2);

    await importZip(await zipFile(MYMOD_ZIP));
    expect(captured.state!.localMods).toHaveLength(3);
    expect(captured.state!.uploadProgress?.phase).toBe('done');
    // v64 单一真实树：path 原样保留，FsRoot 会话节点按 nodeId 定位，无 view 翻转。
    expect(captured.state!.fmNav.path[0]).toEqual({ modId: 'legacy', nodeId: null });

    // 回到根层，逐级下钻新包真实树：Mods → MyMod → content。
    const rootCrumb = Array.from(document.querySelectorAll('nav.breadcrumb button'))
      .find((button) => button.textContent === '全部文件');
    expect(rootCrumb, '找不到面包屑「全部文件」').toBeTruthy();
    await click(rootCrumb!);
    present('文件夹行 Mods');
    await click(present('进入文件夹 Mods'));
    present('文件夹行 MyMod');
    await click(present('进入文件夹 MyMod'));
    present('文件夹行 content');
    await click(present('进入文件夹 content'));
    present('文件行 a.txt');
  });

  it('真实路径导航：逐级下钻完整 zip 路径树正常解析到真实文件', async () => {
    // 【v62根治/T03】新导入不再 wrap：直接以 zip 完整相对路径建树。
    const mod = makeMod('with-source', {
      name: 'MyMod',
      rootFolder: 'MyMod',
      sourcePath: 'Mods/MyMod/',
      sourcePathMaterialized: true,
      fileTree: buildTreeFromPaths([
        { path: 'Mods/MyMod/manifest.json', blob: new Blob(['{}']) },
        { path: 'Mods/MyMod/RealFolder/real.txt', blob: new Blob(['real']) },
      ]),
    });
    await mount([mod]);
    await click(present('进入文件夹 MyMod'));
    present('文件夹行 Mods');
    await click(present('进入文件夹 Mods'));
    present('文件夹行 MyMod');
    await click(present('进入文件夹 MyMod'));
    present('文件行 manifest.json');
    present('文件夹行 RealFolder');
    await click(present('进入文件夹 RealFolder'));
    present('文件行 real.txt');
  });

  it('面包屑回退：深层下钻后点上级按真实 path 精确回退', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    expect(captured.state!.fmNav.path.length).toBe(2);
    await click(present('返回到 Legacy'));
    expect(captured.state!.fmNav.path).toHaveLength(1);
    expect(captured.state!.fmNav.path[0].nodeId).toBeNull();
    present('文件夹行 OldFolder');
  });

  it('导入后新建文件夹：写入当前真实目录，绝不落到别的 mod', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    await importZip(await zipFile(MYMOD_ZIP));
    // path 仍指向 legacy 的真实 OldFolder，新建应写进这里。
    const originalPrompt = window.prompt;
    const promptSpy = vi.fn(() => 'NewFolderReal');
    window.prompt = promptSpy as typeof window.prompt;
    try {
      await click(present('更多操作'));
      await click(present('新建文件夹'));
    } finally {
      window.prompt = originalPrompt;
    }
    expect(promptSpy).toHaveBeenCalled();
    const legacyAfter = captured.state!.localMods.find((mod) => mod.id === 'legacy');
    const oldFolder = legacyAfter?.fileTree.find((node) => node.nodeId === 'd-legacy-sub');
    expect(oldFolder?.children?.some((node) => node.name === 'NewFolderReal')).toBe(true);
  });
});
