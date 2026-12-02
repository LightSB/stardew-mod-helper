// @vitest-environment jsdom
/**
 * 【QA 独立验证 · v59】不复用工程师自检断言，专攻数据完整性盲区：
 * 归档合成链补建不改写 sourcePath / Blob 引用不丢；同名不覆盖；
 * 整包源与同 mod 子节点共存；合成自环；落库失败零落盘；输入不被原地改写。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FMMoveBatchResult, FSTreeNode, LocalMod, NodeRef } from '../src/types/workspace';
import { archiveRef, buildArchiveIndex } from '../src/utils/archiveTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMods: vi.fn(async (_mods: LocalMod[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
  pushToast: vi.fn(),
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
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});

function file(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    ...(data ? { data } : {}),
    size: 1,
    mime: 'text/plain',
  };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name: id, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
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
      ToastProvider,
      null,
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

describe('QA-v59 数据完整性 · 归档合成链写入', () => {
  it('批量移入合成目录：只补建目录链，sourcePath 不变、Blob 引用不复制、入参不被改写', async () => {
    const blob = new Blob(['QA-PAYLOAD-α']);
    const m1 = makeMod('m1', {
      sourcePath: 'CP/AutoDoor/',
      fileTree: [dir('real-assets', 'assets', [file('f-keep', 'keep.txt', blob)])],
    });
    const m2 = makeMod('m2', {
      sourcePath: 'CP/Other/',
      fileTree: [dir('src-docs', 'Docs', [file('f-move', 'move.txt')])],
    });
    // 让归档树里真实存在一条「合成空目录」：只有 sourcePath 前缀、无 fileTree。
    const m3 = makeMod('m3', { sourcePath: 'CP/AutoDoor/new/', fileTree: [] });
    const originalM1Tree = m1.fileTree;
    const originalM2Tree = m2.fileTree;
    const index = buildArchiveIndex([m1, m2, m3]);
    await mountProvider([m1, m2, m3]);

    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm2', nodeId: 'src-docs' }],
        archiveRef('CP/AutoDoor/new'),
        index,
      );
    });

    expect(result).toMatchObject({ ok: true, count: 1 });
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);

    const savedM1 = currentMod('m1');
    expect(savedM1.sourcePath).toBe('CP/AutoDoor/');
    expect(findByName(savedM1.fileTree, 'new')?.kind).toBe('dir');
    expect(findByName(savedM1.fileTree, 'Docs')?.nodeId).toBe('src-docs');
    expect(findByName(savedM1.fileTree, 'keep.txt')?.data).toBe(blob);
    expect(currentMod('m2').fileTree).toHaveLength(0);

    // 纯函数纪律：工作副本写新对象，绝不原地改 stateRef 快照/入参。
    expect(m1.fileTree).toBe(originalM1Tree);
    expect(m2.fileTree).toBe(originalM2Tree);
    expect(findNode(originalM1Tree, 'real-assets')!.children).toHaveLength(1);
    expect(originalM2Tree).toHaveLength(1);
  });

  it('同名源批量落同一目标：原节点保留，-2 副本不覆盖', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [dir('d2', 'Docs')] }),
      makeMod('m3', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }, { modId: 'm2', nodeId: 'd2' }],
        { modId: 'm3', nodeId: null },
      );
    });
    expect(result).toMatchObject({ ok: true, count: 2 });
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect(currentMod('m3').fileTree.map((node) => node.name).sort()).toEqual(['Docs', 'Docs-2']);
    expect(currentMod('m3').fileTree.find((node) => node.name === 'Docs')?.nodeId).toBe('d1');
    expect(currentMod('m3').fileTree.find((node) => node.name === 'Docs-2')?.nodeId).toBe('d2');
  });
});

describe('QA-v59 数据完整性 · 整包源自环与失败回滚', () => {
  it('整包源与同 mod 子节点同时提交：目标不得出现重复子树', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: null }, { modId: 'm1', nodeId: 'd1' }],
        { modId: 'm2', nodeId: null },
      );
    });
    const targetTree = currentMod('m2').fileTree;
    const docsCount = targetTree.reduce(
      (sum, node) => sum + (findByName([node], 'Docs') ? 1 : 0),
      0,
    );
    // 期望：整包先覆盖整棵树；同 mod 子节点源按 v58 逐项语义记为「源不存在」(NOT_FOUND + 原文案)，
    // 不再从旧 working 快照重复插入整棵子树。整包源仍成功，故 count=1、ok=true。
    expect(result?.ok).toBe(true);
    expect(result && 'count' in result ? result.count : -1).toBe(1);
    expect((result as Extract<FMMoveBatchResult, { ok: true }>).failed).toEqual([
      {
        ref: { modId: 'm1', nodeId: 'd1' },
        reason: 'NOT_FOUND',
        message: '未找到要移动的文件夹',
      },
    ]);
    expect(docsCount).toBeLessThanOrEqual(1);
    expect(findByName(targetTree, 'a.txt')).toBeDefined();
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect(mocks.deleteMod).toHaveBeenCalledWith('m1');
  });

  it('合成源移入自身归档子树：零落库，返回 SELF_SUBTREE', async () => {
    const m1 = makeMod('m1', {
      sourcePath: 'CP/AutoDoor/',
      fileTree: [dir('d-assets', 'assets', [dir('d-deep', 'deep')])],
    });
    const index = buildArchiveIndex([m1]);
    await mountProvider([m1]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [archiveRef('CP/AutoDoor')],
        archiveRef('CP/AutoDoor/assets/deep'),
        index,
      );
    });
    expect(result).toMatchObject({ ok: false, reason: 'SELF_SUBTREE' });
    expect(mocks.saveMods).not.toHaveBeenCalled();
    expect(mocks.deleteMod).not.toHaveBeenCalled();
  });

  it('落库失败时整包源不允许提前 deleteMod（防止跨存储不一致）', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    mocks.saveMods.mockRejectedValueOnce(new Error('IDB abort'));
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: null }],
        { modId: 'm2', nodeId: null },
      );
    });
    expect(result).toMatchObject({ ok: false, reason: 'SAVE_FAILED' });
    expect(mocks.deleteMod).not.toHaveBeenCalled();
    expect(currentMod('m1').fileTree[0].nodeId).toBe('d1');
    expect(currentMod('m2').fileTree).toHaveLength(0);
  });

  it('归档写入目标不存在：整体拒绝且不产生任何落库', async () => {
    const m1 = makeMod('m1', { sourcePath: 'CP/AutoDoor/', fileTree: [dir('d1', 'Docs')] });
    const index = buildArchiveIndex([m1]);
    await mountProvider([m1]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }],
        archiveRef('CP/NoSuchDir'),
        index,
      );
    });
    expect(result).toMatchObject({ ok: false, reason: 'NOT_FOUND' });
    expect(mocks.saveMods).not.toHaveBeenCalled();
    expect(currentMod('m1').fileTree[0].nodeId).toBe('d1');
  });

  it('【误伤验证】不同 mod 多个整包源：两棵子树均完整写入，count=2、两源均删除', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [dir('d2', 'Pics', [file('f2', 'b.txt')])] }),
      makeMod('m3', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: null }, { modId: 'm2', nodeId: null }],
        { modId: 'm3', nodeId: null },
      );
    });
    // 拦截条件 wholeModIds.has(source.modId) 对不同 mod 为 false，两源都应正常落库。
    expect(result).toMatchObject({ ok: true, count: 2 });
    expect((result as Extract<FMMoveBatchResult, { ok: true }>).failed).toEqual([]);
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect(mocks.deleteMod).toHaveBeenCalledWith('m1');
    expect(mocks.deleteMod).toHaveBeenCalledWith('m2');
    const targetTree = currentMod('m3').fileTree;
    expect(targetTree.map((node) => node.name).sort()).toEqual(['m1', 'm2']);
    expect(findByName(targetTree, 'a.txt')).toBeDefined();
    expect(findByName(targetTree, 'b.txt')).toBeDefined();
  });

  it('【误伤验证】反向顺序（子节点源在前、整包源在后）：两源均成功且无重复子树', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }, { modId: 'm1', nodeId: null }],
        { modId: 'm2', nodeId: null },
      );
    });
    // 子节点源先移走 d1，整包源随后移动已空的 m1；拦截此时尚未触发，两源都应成功，
    // 且目标只有一份 Docs/a.txt（符合 v58 逐项移动语义）。
    expect(result).toMatchObject({ ok: true, count: 2 });
    expect((result as Extract<FMMoveBatchResult, { ok: true }>).failed).toEqual([]);
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    const targetTree = currentMod('m2').fileTree;
    const docsCount = targetTree.reduce(
      (sum, node) => sum + (findByName([node], 'Docs') ? 1 : 0),
      0,
    );
    expect(docsCount).toBeLessThanOrEqual(1);
    expect(findByName(targetTree, 'a.txt')).toBeDefined();
  });
});

describe('QA-v59 结果类型与文案契约', () => {
  it('多源全部失败时 ok:false 且 failed 逐项保留原 ref 与逐字文案', async () => {
    await mountProvider([makeMod('m1', { fileTree: [] })]);
    const sources: NodeRef[] = [
      { modId: 'm1', nodeId: 'missing-1' },
      { modId: 'm1', nodeId: 'missing-2' },
    ];
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(sources, { modId: 'm1', nodeId: null });
    });
    expect(result?.ok).toBe(false);
    expect(result?.failed.map((item) => item.ref)).toEqual(sources);
    expect(result?.failed.every((item) => item.message === '未找到要移动的文件夹')).toBe(true);
    expect(mocks.saveMods).not.toHaveBeenCalled();
  });
});
