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

describe('v57/BugFix · 端到端：导入后文件列表可见', () => {
  it('空库导入带 sourcePath 的 zip：提示完成且归档根出现导入的父目录', async () => {
    await mount([]);
    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    expect(captured.state!.localMods).toHaveLength(1);
    expect(captured.state!.uploadProgress?.phase).toBe('done');
    present('文件夹行 Mods');
  });

  it('老库（无 sourcePath）根层下导入：翻转到归档视图后新包可见', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    expect(captured.state!.localMods).toHaveLength(2);
    present('文件夹行 Mods');
  });

  it('【复现】老库下钻到真实文件夹内部后导入：view 翻转，旧 path 被当成归档段 → 列表空', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    // 兼容视图下下钻两层到真实文件夹内部：path=[挂载点, 真实 dir]
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    expect(present('文件行 old.txt')).toBeTruthy();
    expect(captured.state!.fmNav.path.length).toBe(2);

    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    expect(captured.state!.localMods).toHaveLength(2);
    expect(captured.state!.uploadProgress?.phase).toBe('done');
    // view 已从兼容翻转为归档
    expect(captured.state!.fmNav.view).toBe('archive');
    // 断言：导入的内容应可见（无论是回到根、还是下钻到新目录）
    present('文件夹行 Mods');
    absent('此文件夹为空');

    // 残留的兼容视图 ref 不破坏归档下钻：逐级进入仍按归档段解析。
    await click(present('进入文件夹 Mods'));
    present('文件夹行 MyMod');
    await click(present('进入文件夹 MyMod'));
    present('文件夹行 content');
    await click(present('进入文件夹 content'));
    present('文件行 a.txt');
  });

  // ===== QA 补充边界用例（ROUTE: QA 标注；非工程师自检用例）=====
  // 覆盖「归档段与真实 ref 混合 path」：过滤后必须只按合法归档段解析，
  // 既不误伤合法归档下钻，也不让残留真实 mod ref 影响面包屑 / 列表。
  it('【QA 边界】混合 path（真实 ref + 归档段）过滤后只按归档段下钻，合法归档导航不被误伤', async () => {
    const mod = makeMod('with-source', {
      name: 'MyMod',
      rootFolder: 'MyMod',
      sourcePath: 'Mods/MyMod/',
      fileTree: [
        file('f-manifest', 'manifest.json'),
        dir('d-real', 'RealFolder', [file('f-real', 'real.txt')]),
      ],
    });
    await mount([mod]);
    // 构造混合 path：残留的真实 mod ref（compat 下钻） + 合法归档段 ref（哨兵 __archive__）
    await act(async () => {
      captured.actions!.fmNavigate([
        { modId: mod.id, nodeId: null },
        { modId: '__archive__', nodeId: 'Mods' },
      ]);
    });
    // 过滤后只剩归档段 'Mods' → 显示 MyMod，而非真实 ref 指向的内容
    present('文件夹行 MyMod');
    // 合法归档下钻继续可用：Mods → MyMod → content 层级正常解析到真实文件
    await click(present('进入文件夹 MyMod'));
    present('文件夹行 RealFolder');
    present('文件行 manifest.json');
    await click(present('进入文件夹 RealFolder'));
    present('文件行 real.txt');
  });

  // ===== v57/BugFix 第2轮：混合 path 下 breadcrumb 的 index 与规范化 path 同源 =====
  // 原 it.fails 哨兵已转正：handleJump 改用 effectivePath（仅归档段）后按归档层级精确跳转。
  it('【缺陷1回归】老库下钻后导入再下钻，点面包屑「返回到 Mods」应回到 Mods 层', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    await click(present('进入文件夹 Mods'));
    await click(present('进入文件夹 MyMod'));
    // 此刻 path = [Legacy真实ref, OldFolder真实ref, 归档Mods, 归档Mods/MyMod]
    // 面包屑只渲染过滤后的 ['Mods','MyMod']，但 handleJump 用 path.slice(0, index+1)
    present('文件夹行 content');
    // 点「返回到 Mods」期望回到 Mods 层（看到 MyMod 文件夹）
    await click(present('返回到 Mods'));
    present('文件夹行 MyMod');
  });

  // ===== QA 缺陷2实证：归档根残留真实 mod ref → currentTargetRef 误指向老 mod 真实目录 =====
  // 修复后归档根 / 合成层回退到归档哨兵 __archive__，新建文件夹绝不写进老 mod 真实目录。
  it('【缺陷2回归】归档根残留真实 ref 时，新建文件夹不写进老 mod 的真实目录', async () => {
    const legacy = makeMod('legacy', {
      rootFolder: 'Legacy',
      fileTree: [dir('d-legacy-sub', 'OldFolder', [file('f-old', 'old.txt')])],
    });
    await mount([legacy]);
    // compat 视图下下钻进真实文件夹，再导入新包使 view 翻转为归档；path 残留 [Legacy真实, OldFolder真实]
    await click(present('进入文件夹 Legacy'));
    await click(present('进入文件夹 OldFolder'));
    await importZip(await zipFile({
      'Mods/MyMod/manifest.json': '{"Name":"MyMod","UniqueID":"my.mod","UpdateKeys":["Nexus:1"]}',
      'Mods/MyMod/content/a.txt': 'A',
    }));
    expect(captured.state!.fmNav.view).toBe('archive');
    // 归档根显示归档顶层，而非老 mod 真实子目录
    present('文件夹行 Mods');

    // 触发「新建文件夹」（归档根 canAddIntoNode=true），捕获目标 ref。
    const originalPrompt = window.prompt;
    const promptSpy = vi.fn(() => 'ShouldNotLandHere');
    window.prompt = promptSpy as typeof window.prompt;
    try {
      await click(present('更多操作'));
      await click(present('新建文件夹'));
    } finally {
      window.prompt = originalPrompt;
    }
    expect(promptSpy).toHaveBeenCalled();

    // 老 mod 真实目录不得被写入；归档视图也不应出现该误写文件夹。
    const legacyAfter = captured.state!.localMods.find((mod) => mod.id === 'legacy');
    const oldFolder = legacyAfter?.fileTree.find((node) => node.nodeId === 'd-legacy-sub');
    expect(oldFolder?.children?.some((node) => node.name === 'ShouldNotLandHere')).not.toBe(true);
    absent('文件夹行 ShouldNotLandHere');
  });
});
