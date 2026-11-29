// @vitest-environment jsdom
/** 【v14 / iOS 实机增量】appendNameSuffixToSelected 的 state 层回归：
 * 只处理勾选模组、trim/幂等/失败隔离/汇总与 v12 全量口径一致，全量 action 对外行为不变。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import { ToastProvider } from '../src/hooks/useToast';
import type { BatchSuffixSummary, FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  openDB: vi.fn(async () => ({})),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}

let captured: Captured = { actions: null, state: null };
let selectedIds: string[] = [];

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

function manifestNode(name: string): FSTreeNode {
  const text = JSON.stringify({
    Name: name, Author: 'A', Version: '1', Description: 'D', UniqueID: 'v14.mod',
  });
  const blob = new Blob([text], { type: 'application/json' });
  return {
    nodeId: 'manifest-1', name: 'manifest.json', kind: 'file', children: [],
    data: blob, size: blob.size, mime: 'application/json',
  };
}

function makeMod(id: string, name: string, withManifest = true): LocalMod {
  const fileTree = withManifest ? [manifestNode(name)] : [];
  return {
    id, name, author: 'A', version: '1', description: 'D', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree, fileCount: fileTree.length,
    totalSize: 1, rootFolder: 'CP', source: 'folder-zip', uniqueId: id,
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', groupPath: 'Mods',
  };
}

async function mountProvider(
  mods: LocalMod[],
): Promise<{ root: Root; container: HTMLDivElement }> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods as unknown[]);
  mocks.loadMeta.mockImplementation((key: string) =>
    Promise.resolve(key === 'selectedPackIds' ? [...selectedIds] : undefined));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(AppStoreProvider, null, React.createElement(Probe)),
      ),
    );
  });
  return { root, container };
}

async function callSelected(suffix: string): Promise<BatchSuffixSummary> {
  let result!: BatchSuffixSummary;
  await act(async () => {
    result = await captured.actions!.appendNameSuffixToSelected(suffix);
  });
  return result;
}

beforeEach(() => {
  mocks.saveMod.mockReset();
  mocks.saveMod.mockResolvedValue(undefined);
  mocks.saveMeta.mockReset();
  mocks.saveMeta.mockResolvedValue(undefined);
  selectedIds = [];
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('v14 · appendNameSuffixToSelected', () => {
  it('V14-1 只处理勾选模组：幂等跳过、失败隔离、汇总；未勾选模组零改动', async () => {
    const alpha = makeMod('alpha', 'Alpha');
    const beta = makeMod('beta', 'Beta');
    const gamma = makeMod('gamma', 'Gamma 汉化版');
    const delta = makeMod('delta', 'Delta', false);
    selectedIds = ['alpha', 'gamma', 'delta'];
    const mounted = await mountProvider([alpha, beta, gamma, delta]);

    expect(captured.state?.selectedPackIds).toEqual(['alpha', 'gamma', 'delta']);
    expect(await callSelected('  汉化版  ')).toEqual({
      total: 3, updated: 1, skipped: 1, failed: 1,
    });
    expect(captured.state!.localMods.find((mod) => mod.id === 'alpha')?.name).toBe('Alpha 汉化版');
    expect(captured.state!.localMods.find((mod) => mod.id === 'beta')?.name).toBe('Beta');
    expect(captured.state!.localMods.find((mod) => mod.id === 'gamma')?.name).toBe('Gamma 汉化版');
    expect(captured.state!.localMods.find((mod) => mod.id === 'delta')?.name).toBe('Delta');
    expect(mocks.saveMod).toHaveBeenCalledTimes(1);

    expect(await callSelected('汉化版')).toEqual({
      total: 3, updated: 0, skipped: 2, failed: 1,
    });
    expect(mocks.saveMod).toHaveBeenCalledTimes(1);
    await act(async () => { mounted.root.unmount(); });
  });

  it('V14-2 空输入零写入；appendNameSuffixToAll 对外行为不变（仍覆盖全库）', async () => {
    selectedIds = ['alpha'];
    const mounted = await mountProvider([makeMod('alpha', 'Alpha'), makeMod('beta', 'Beta')]);

    expect(await callSelected('   \t ')).toEqual({
      total: 1, updated: 0, skipped: 0, failed: 0,
    });
    expect(mocks.saveMod).not.toHaveBeenCalled();

    let all!: BatchSuffixSummary;
    await act(async () => {
      all = await captured.actions!.appendNameSuffixToAll('版');
    });
    expect(all).toEqual({ total: 2, updated: 2, skipped: 0, failed: 0 });
    expect(captured.state!.localMods.map((mod) => mod.name)).toEqual(['Alpha 版', 'Beta 版']);
    await act(async () => { mounted.root.unmount(); });
  });

  it('V14-3 未勾选任何模组时 total=0、零写入', async () => {
    const mounted = await mountProvider([makeMod('alpha', 'Alpha')]);
    selectedIds = [];
    expect(await callSelected('汉化版')).toEqual({
      total: 0, updated: 0, skipped: 0, failed: 0,
    });
    expect(mocks.saveMod).not.toHaveBeenCalled();
    await act(async () => { mounted.root.unmount(); });
  });
});
