// @vitest-environment jsdom
/**
 * 【v59/T02】批量移动单事务护栏：saveMods 1 次 / dispatch 1 次 / 索引 0~1 次 /
 * 单项失败不中断 / 落库失败零 dispatch；并复核 fmMove 冻结契约不被第三参破坏。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FMMoveBatchResult, FMOpResult, FSTreeNode, LocalMod } from '../src/types/workspace';
import { archiveRef, buildArchiveIndex } from '../src/utils/archiveTree';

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
  buildArchiveIndexCalls: vi.fn(),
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
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});
vi.mock('../src/utils/archiveTree', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/archiveTree')>();
  return {
    ...actual,
    buildArchiveIndex: (mods: LocalMod[]) => {
      mocks.buildArchiveIndexCalls();
      return actual.buildArchiveIndex(mods);
    },
  };
});

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['data']), size: 4, mime: 'text/plain' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name: id, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 10,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

interface Captured { actions: AppActions | null; state: AppState | null }
let captured: Captured = { actions: null, state: null };
let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(React.createElement(
      ToastProvider,
      null,
      React.createElement(AppStoreProvider, null, React.createElement(Probe)),
    ));
  });
}
function currentMod(id: string): LocalMod {
  return captured.state!.localMods.find((mod) => mod.id === id)!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMods.mockResolvedValue(undefined);
  mocks.deleteMod.mockResolvedValue(undefined);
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

describe('v59/T02-A · fmMoveBatch 单事务', () => {
  it('N 个源一次 saveMods + 一次 dispatch，nodeId 原样保留', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')]), dir('d2', 'Pics')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }, { modId: 'm1', nodeId: 'd2' }],
        { modId: 'm2', nodeId: null },
      );
    });
    expect(result).toMatchObject({ ok: true, count: 2 });
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as LocalMod[]).map((mod) => mod.id)).toEqual(['m1', 'm2']);
    expect(currentMod('m1').fileTree).toHaveLength(0);
    expect(currentMod('m2').fileTree.map((node) => node.name).sort()).toEqual(['Docs', 'Pics']);
    expect(currentMod('m2').fileTree.find((node) => node.nodeId === 'd1')?.children[0].nodeId).toBe('f1');
  });

  it('单项失效 / 自环不中断其余项，failed 保留逐条文案', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs'), dir('d2', 'Pics', [dir('d3', 'Inner')])] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [
          { modId: 'm1', nodeId: 'd1' },            // 成功
          { modId: 'm1', nodeId: 'missing' },        // NOT_FOUND
          { modId: 'm1', nodeId: 'd2' },            // 自环（d3 在 d2 子树内）
        ],
        { modId: 'm1', nodeId: 'd3' },
      );
    });
    expect(result?.ok).toBe(true);
    expect((result as Extract<FMMoveBatchResult, { ok: true }>).count).toBe(1);
    expect((result as Extract<FMMoveBatchResult, { ok: true }>).failed.map((item) => item.reason))
      .toEqual(['NOT_FOUND', 'SELF_SUBTREE']);
    expect((result as Extract<FMMoveBatchResult, { ok: true }>).failed[1].message)
      .toBe('不能将文件夹移动到自身或其子目录中');
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect(currentMod('m1').fileTree.find((node) => node.nodeId === 'd1')).toBeUndefined();
  });

  it('落库失败：零 dispatch，全部源回退为 failed，UI 保持旧态', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    mocks.saveMods.mockRejectedValueOnce(new Error('boom'));
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }],
        { modId: 'm2', nodeId: null },
      );
    });
    expect(result).toMatchObject({ ok: false, reason: 'SAVE_FAILED' });
    expect(currentMod('m1').fileTree[0].nodeId).toBe('d1');
    expect(currentMod('m2').fileTree).toHaveLength(0);
  });

  it('整包源沿用两阶段：先写目标成功，再 deleteMod', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: null }],
        { modId: 'm2', nodeId: null },
      );
    });
    expect(result).toMatchObject({ ok: true, count: 1 });
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as LocalMod[]).map((mod) => mod.id)).toEqual(['m2']);
    expect(mocks.deleteMod).toHaveBeenCalledWith('m1');
    expect(currentMod('m2').fileTree[0]).toMatchObject({ name: 'm1', kind: 'dir' });
    expect(currentMod('m2').fileTree[0].children[0].nodeId).toBe('d1');
  });

  it('目标 mod 本身参与整包移动时整体拒绝，避免写入被 deleteMod 抹掉', async () => {
    await mountProvider([makeMod('m1', { fileTree: [dir('d1', 'Docs')] })]);
    let result: FMMoveBatchResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: null }],
        { modId: 'm1', nodeId: 'd1' },
      );
    });
    expect(result).toMatchObject({ ok: false, reason: 'SELF_SUBTREE' });
    expect(mocks.saveMods).not.toHaveBeenCalled();
  });
});

describe('v59/T02-B · 归档索引 0~1 次与冻结契约', () => {
  it('传入索引时零构建；未传时最多构建一次', async () => {
    const mods = [makeMod('m1', {
      sourcePath: 'CP/AutoDoor/', fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])],
    })];
    await mountProvider(mods);
    const index = buildArchiveIndex(mods);
    const callsBefore = mocks.buildArchiveIndexCalls.mock.calls.length;
    await act(async () => {
      await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }],
        archiveRef('CP/AutoDoor'),
        index,
      );
    });
    expect(mocks.buildArchiveIndexCalls).toHaveBeenCalledTimes(callsBefore);

    await mountProvider(mods);
    const before2 = mocks.buildArchiveIndexCalls.mock.calls.length;
    await act(async () => {
      await captured.actions!.fmMoveBatch(
        [{ modId: 'm1', nodeId: 'd1' }],
        archiveRef('CP/AutoDoor'),
      );
    });
    expect(mocks.buildArchiveIndexCalls).toHaveBeenCalledTimes(before2 + 1);
  });

  it('fmMove 冻结契约：saveMods 次数=1、参数顺序 [m1,m2]、返回 {ok:true,count:1}', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [dir('d2', 'Other')] }),
    ]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove(
        { modId: 'm1', nodeId: 'd1' },
        { modId: 'm2', nodeId: null },
      );
    });
    expect(result).toEqual({ ok: true, count: 1 });
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as LocalMod[]).map((mod) => mod.id)).toEqual(['m1', 'm2']);
    expect(currentMod('m1').fileTree).toHaveLength(0);
    expect(currentMod('m2').fileTree.find((node) => node.name === 'Docs')?.nodeId).toBe('d1');
  });
});
