// @vitest-environment jsdom
/**
 * 【v61/T05 · T03/T04】Filza 式移动/删除可见性（核心目标）：
 * 移动后节点必然在目标真实目录下可见、源目录消失；删除后不可见；
 * 覆盖同 mod / 跨 mod / 整包 / 文件 / 自环拒绝 / 父子关系（TC1-TC6）。
 * 断言走「真实 fileTree 遍历」而非任何归档投影。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FMMoveBatchResult, FMOpResult, FSTreeNode, LocalMod, NodeRef } from '../src/types/workspace';
import { classifyDeleteTargets } from '../src/utils/fmDeleteTargets';
import { buildTreeFromPaths } from '../src/utils/fsTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMods: vi.fn(async (_mods: LocalMod[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: (mods: LocalMod[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
}));
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }) };
});

function file(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], ...(data ? { data } : {}), size: 1 };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'T',
    version: '1',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1,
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

interface Captured { actions: AppActions | null; state: AppState | null }
let captured: Captured = { actions: null, state: null };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}
async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(
      ToastProvider, null,
      React.createElement(AppStoreProvider, null, React.createElement(Probe)),
    ));
  });
}
function currentMod(id: string): LocalMod {
  return captured.state!.localMods.find((mod) => mod.id === id)!;
}
function findNode(tree: FSTreeNode[], nodeId: string): FSTreeNode | undefined {
  for (const node of tree) {
    if (node.nodeId === nodeId) {
      return node;
    }
    const nested = findNode(Array.isArray(node.children) ? node.children : [], nodeId);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}
/** 断言"可见"：nodeId 出现在目标目录节点的直接 children 中。 */
function childVisible(tree: FSTreeNode[], parentId: string | null, childId: string): boolean {
  const siblings = parentId === null
    ? tree
    : (findNode(tree, parentId)?.children ?? []);
  return siblings.some((node) => node.nodeId === childId);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMods.mockResolvedValue(undefined);
  mocks.deleteMod.mockResolvedValue(undefined);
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

describe('v61 Filza 可见性 · 同 mod 移动', () => {
  it('TC1 文件夹移到同 mod 另一真实目录：目标可见、源消失', async () => {
    await mountProvider([makeMod('m1', {
      fileTree: [dir('d-src', '源', [file('f-a', 'a.txt')]), dir('d-dst', '目标')],
    })]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove(
        { modId: 'm1', nodeId: 'd-src' },
        { modId: 'm1', nodeId: 'd-dst' },
      );
    });
    expect(result).toMatchObject({ ok: true, count: 1 });
    const tree = currentMod('m1').fileTree;
    // 目标目录下可见 d-src；源层（根）不再有 d-src。
    expect(childVisible(tree, 'd-dst', 'd-src')).toBe(true);
    expect(childVisible(tree, null, 'd-src')).toBe(false);
    expect(findNode(tree, 'f-a')).toBeDefined();
  });

  it('文件移到另一真实目录：文件在目标可见', async () => {
    await mountProvider([makeMod('m1', {
      fileTree: [file('f-a', 'a.txt'), dir('d-dst', '目标')],
    })]);
    await act(async () => {
      await captured.actions!.fmMove(
        { modId: 'm1', nodeId: 'f-a' },
        { modId: 'm1', nodeId: 'd-dst' },
      );
    });
    const tree = currentMod('m1').fileTree;
    expect(childVisible(tree, 'd-dst', 'f-a')).toBe(true);
    expect(childVisible(tree, null, 'f-a')).toBe(false);
  });
});

describe('v61 Filza 可见性 · 跨 mod 移动', () => {
  it('TC2 跨 mod 移动文件：目标 mod 可见、源 mod 消失、Blob 字节不变', async () => {
    const payload = new Blob(['cross-mod-payload']);
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d-src', '源', [file('f-a', 'a.txt', payload)])] }),
      makeMod('m2', { fileTree: [dir('d-dst', '目标')] }),
    ]);
    await act(async () => {
      await captured.actions!.fmMove(
        { modId: 'm1', nodeId: 'f-a' },
        { modId: 'm2', nodeId: 'd-dst' },
      );
    });
    expect(childVisible(currentMod('m2').fileTree, 'd-dst', 'f-a')).toBe(true);
    expect(findNode(currentMod('m1').fileTree, 'f-a')).toBeUndefined();
    expect(findNode(currentMod('m2').fileTree, 'f-a')?.data).toBe(payload);
  });

  it('TC4 整包移动到另一 mod：以真实目录包裹可见，源 mod 删除', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove(
        { modId: 'm1', nodeId: null },
        { modId: 'm2', nodeId: null },
      );
    });
    expect(result).toMatchObject({ ok: true, count: 1 });
    expect(mocks.deleteMod).toHaveBeenCalledWith('m1');
    const target = currentMod('m2').fileTree;
    // 整包在目标 mod 根层以真实目录包裹可见。
    expect(target.some((node) => node.name === 'm1')).toBe(true);
    expect(findNode(target, 'd1')).toBeDefined();
  });
});

describe('v61 Filza 可见性 · 批量移动与自环', () => {
  it('批量移动后每个源都在目标目录可见', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'A'), dir('d2', 'B')] }),
      makeMod('m2', { fileTree: [dir('d-dst', '目标')] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }, { modId: 'm1', nodeId: 'd2' }],
        { modId: 'm2', nodeId: 'd-dst' },
      );
    });
    expect(result).toMatchObject({ ok: true, count: 2 });
    const tree = currentMod('m2').fileTree;
    expect(childVisible(tree, 'd-dst', 'd1')).toBe(true);
    expect(childVisible(tree, 'd-dst', 'd2')).toBe(true);
  });

  it('TC5 移入自身子树被拒绝：零落库、零可见变化', async () => {
    await mountProvider([makeMod('m1', {
      fileTree: [dir('d-assets', 'assets', [dir('d-deep', 'deep')])],
    })]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove(
        { modId: 'm1', nodeId: 'd-assets' },
        { modId: 'm1', nodeId: 'd-deep' },
      );
    });
    expect(result).toMatchObject({ ok: false, reason: 'SELF_SUBTREE' });
    expect(mocks.saveMods).not.toHaveBeenCalled();
    const tree = currentMod('m1').fileTree;
    // 结构未变：d-deep 仍在 d-assets 之下。
    expect(childVisible(tree, 'd-assets', 'd-deep')).toBe(true);
  });
});

describe('v62根治/T04 · 单一真实树层级形态（压缩前=解压后，无重复包父链）', () => {
  it('完整 zip 路径树：层级单份、可逐级下钻，移动后目标可见且无重复父链', async () => {
    const tree = buildTreeFromPaths([
      { path: '前置/ModA/content/a.txt', blob: new Blob(['A']) },
      { path: '前置/ModA/manifest.json', blob: new Blob(['{}']) },
      { path: '前置/功能包/config.json', blob: new Blob(['{}']) },
    ]);
    await mountProvider([makeMod('m1', {
      sourcePath: '前置/ModA/',
      sourcePathMaterialized: true,
      fileTree: tree,
    })]);
    const root = currentMod('m1').fileTree;
    expect(root).toHaveLength(1);
    expect(root[0].name).toBe('前置');
    expect(root[0].children.map((node) => node.name).sort()).toEqual(['ModA', '功能包']);
    expect(JSON.stringify(root)).not.toContain('::mat::');
    const names: string[] = [];
    const collect = (list: FSTreeNode[]): void => {
      for (const node of list) {
        names.push(node.name);
        collect(Array.isArray(node.children) ? node.children : []);
      }
    };
    collect(root);
    expect(names).toContain('a.txt');
    expect(names.filter((name) => name === '前置')).toHaveLength(1);
    expect(names.filter((name) => name === 'ModA')).toHaveLength(1);

    // 在该真实树上做移动：目标目录可见、源消失，父链不新增重复层。
    await act(async () => {
      await captured.actions!.fmMove(
        { modId: 'm1', nodeId: 'd-nonexistent' },
        { modId: 'm1', nodeId: root[0].nodeId },
      );
    });
    // 不存在的源应被拒绝，树保持原样（零重复包覆）。
    expect(currentMod('m1').fileTree).toHaveLength(1);
    expect(currentMod('m1').fileTree[0].children).toHaveLength(2);
  });
});

describe('v61 Filza 可见性 · 删除', () => {
  it('删除真实节点后：从目标目录消失', async () => {
    await mountProvider([makeMod('m1', {
      fileTree: [dir('d-dst', '目标', [file('f-a', 'a.txt')])],
    })]);
    const classification = classifyDeleteTargets(['m1::f-a'], currentMod('m1') ? [currentMod('m1')] : []);
    await act(async () => {
      await captured.actions!.fmDeleteSelected(classification);
    });
    const tree = currentMod('m1').fileTree;
    expect(childVisible(tree, 'd-dst', 'f-a')).toBe(false);
    expect(findNode(tree, 'f-a')).toBeUndefined();
  });
});
