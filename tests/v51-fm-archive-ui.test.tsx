// @vitest-environment jsdom
/**
 * 【v51/T03】归档视图 UI：默认根层显示 zip 原始父层、逐级下钻、面包屑、
 * 【v57/BugFix】长按/右键菜单已移除，合成目录压缩改由底层 action 断言 __archive__ ref；无 sourcePath 的老库走兼容视图。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';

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

import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { materializeSourcePath } from '../src/utils/sourcePathMaterialize';

function findByName(tree: FSTreeNode[], name: string): FSTreeNode | undefined {
  for (const node of tree) {
    if (node.name === name) {
      return node;
    }
    const nested = findByName(Array.isArray(node.children) ? node.children : [], name);
    if (nested) {
      return nested;
    }
  }
  return undefined;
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

function nestedMods(): LocalMod[] {
  return [
    makeMod('m1', {
      name: 'SomeMod', rootFolder: 'SomeMod', groupPath: '前置', sourcePath: '前置/SomeMod/',
      fileTree: [file('f-manifest', 'manifest.json', '{}'), dir('d-content', 'content', [
        file('f-patch', 'patch.json', '{}'), dir('d-deep', 'deep', [file('f-a', 'a.txt', 'A')]),
      ])],
    }),
    makeMod('m2', {
      name: '前置', rootFolder: '前置', sourcePath: '前置/', isPlainFolder: true,
      fileTree: [dir('d-sub', '子目录', [file('f-r2', 'readme.txt', 'R')]), file('f-r1', 'readme.txt', 'TOP')],
    }),
    makeMod('m3', {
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

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function absent(label: string): void {
  expect(document.querySelector(`[aria-label="${label}"]`), `不应出现 ${label}`).toBeNull();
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

describe('v61/T03 · 单一真实树与逐级下钻', () => {
  it('根层显示真实挂载点（SomeMod/前置/archive），实体化父链真实可点，下钻与面包屑逐层一致', async () => {
    const mods = nestedMods().map((mod) => materializeSourcePath(mod));
    await mount(mods);
    // 挂载点层按 mountPointName（rootFolder）显示，不再有跨模组聚合的「前置」合成目录。
    expect(byLabel('文件夹行 SomeMod')).toBeTruthy();
    expect(byLabel('文件夹行 前置')).toBeTruthy();
    expect(byLabel('文件夹行 archive')).toBeTruthy();

    // 进入 SomeMod 挂载点后看到实体化的真实父链「前置」→ SomeMod → content。
    await click(byLabel('进入文件夹 SomeMod'));
    expect(byLabel('文件夹行 前置')).toBeTruthy();
    expect(captured.state!.fmNav.path[0]).toEqual({ modId: 'm1', nodeId: null });

    await click(byLabel('进入文件夹 前置'));
    await click(byLabel('进入文件夹 SomeMod'));
    await click(byLabel('进入文件夹 content'));
    await click(byLabel('进入文件夹 deep'));
    expect(byLabel('文件行 a.txt')).toBeTruthy();
    expect(document.querySelector('[aria-label="文件浏览路径"]')?.textContent).toContain('前置');
    expect(document.querySelector('[aria-label="文件浏览路径"]')?.textContent).toContain('content');
  });

  it('真实目录右键/长按不弹菜单：无选择/压缩/复制/剪切/移动/改名/删除/下载入口', async () => {
    await mount(nestedMods());
    // 根层是挂载点；下钻 m1 后 content 真实目录才可见（未实体化夹具下 fileTree 顶层即 content）。
    await click(byLabel('进入文件夹 SomeMod'));
    const row = document.querySelector('[data-fm-key="m1::d-content"]') as HTMLElement;
    expect(row, '找不到 d-content 行').toBeTruthy();
    await act(async () => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    for (const label of ['选择', '压缩', '复制', '剪切', '移动', '改名', '删除', '下载']) {
      absent(`${label} content`);
    }
  });

  it('真实目录压缩：产物顶层=所选目录（底层 action 直调，菜单已移除）', async () => {
    const mods = nestedMods().map((mod) => materializeSourcePath(mod));
    await mount(mods);
    const someMod = findByName(mods[0].fileTree, 'SomeMod')!;
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: 'm1', nodeId: someMod.nodeId }]);
    });
    await act(async () => {
      await vi.waitFor(() => expect(mocks.downloadBlobFile).toHaveBeenCalledTimes(1));
    });
    expect(mocks.downloadBlobFile.mock.calls[0][1]).toBe('SomeMod.zip');
    const zip = await JSZip.loadAsync(await (mocks.downloadBlobFile.mock.calls[0][0] as Blob).arrayBuffer());
    expect(Object.keys(zip.files).filter((name) => !zip.files[name]?.dir).sort()).toEqual([
      'SomeMod/content/deep/a.txt',
      'SomeMod/content/patch.json',
      'SomeMod/manifest.json',
    ]);
  });
});

describe('v61/T03 · 老数据显示为单一真实树', () => {
  it('整库无 sourcePath 的老数据仍显示挂载点视图', async () => {
    await mount([makeMod('legacy', {
      rootFolder: 'Desert',
      fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])],
    })]);
    // 【v61/T04】单一真实树：挂载点 Desert 直接可见（无归档投影）。
    expect(byLabel('文件夹行 Desert')).toBeTruthy();
    await click(byLabel('进入文件夹 Desert'));
    expect(byLabel('文件夹行 Docs')).toBeTruthy();
  });
});

/**
 * 【v61/T04】删后导航自愈：删除当前所在的真实目录后，
 * handleDeleteSelected 用 findNodeByPath 逐级回退到最近仍存在的祖先，杜绝"卡在空白目录"。
 */
describe('v61/T04 · 删除后真实路径自愈', () => {
  it('删除当前所在的真实子目录 content 后回退到最近存在的祖先', async () => {
    const mods = [makeMod('m1', {
      rootFolder: 'SomeMod',
      fileTree: [dir('d-content', 'content', [dir('d-deep', 'deep', [file('f-a', 'a.txt')])])],
    })];
    await mount(mods);
    await click(byLabel('进入文件夹 SomeMod'));
    await click(byLabel('进入文件夹 content'));
    expect(captured.state!.fmNav.path).toEqual([
      { modId: 'm1', nodeId: null },
      { modId: 'm1', nodeId: 'd-content' },
    ]);

    // 进入多选态后勾选当前 content 真实目录节点。
    await click(byLabel('选择'));
    await act(async () => {
      captured.actions!.setFMSelection(['m1::d-content'], true);
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      await click(byLabel('删除'));
      await act(async () => {
        await vi.waitFor(() => {
          // content 被删后回退到挂载点层。
          expect(captured.state!.fmNav.path).toEqual([
            { modId: 'm1', nodeId: null },
          ]);
        });
      });
    } finally {
      confirm.mockRestore();
    }
  });
});
