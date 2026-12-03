// @vitest-environment jsdom
/**
 * 【v66/T01】纯文件树改名的数据层护栏（FsRoot 单一真实树模型）：
 * 1 个 FsRoot 持真实 fileTree + 1 个索引记录 fileTree=[]、treeRootId 指向真实目录。
 * 改名后：FM 数据源与面包屑/路径/打包路径都读新名，nodeId 与子树原样，saveMods 落库，
 * 索引记录的 name/displayName/manifest/updateKeys/nexusModIds 快照逐字不变。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FS_ROOT_ID } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { findNode, findPathByNodeId } from '../src/utils/fsTree';
import { findDeepNodeHits } from '../src/utils/librarySearch';
import { findNodeByPath, listVirtualChildren, pathDisplayNames } from '../src/utils/virtualFS';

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

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['abc']), size: 3, mime: 'text/plain' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function makeFsRoot(): LocalMod {
  return {
    id: FS_ROOT_ID, role: 'fs-root', name: '全部文件', author: '', version: '', description: '',
    manifest: null, updateKeys: [], nexusModIds: [],
    fileTree: [dir('cat-mods', 'Mods', [dir('n-docs', 'Docs', [file('f-a', 'a.txt')]), dir('n-pics', 'Pics')])],
    fileCount: 2, totalSize: 3, rootFolder: '', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

function makeIndexMod(): LocalMod {
  return {
    id: 'idx-1', role: 'mod', name: 'Alpha Mod', displayName: '阿尔法模组', author: 'T',
    version: '1.0.0', description: '',
    manifest: { Name: 'Alpha Mod', Author: 'T', Version: '1.0.0', Description: '', UpdateKeys: ['Nexus:2400'], UniqueID: 'alpha' },
    updateKeys: ['Nexus:2400'], nexusModIds: [2400], fileTree: [], fileCount: 1, totalSize: 3,
    rootFolder: 'Alpha', source: 'folder-zip', uniqueId: 'alpha', treeRootId: 'n-docs',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMods.mockResolvedValue(undefined);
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

describe('v66/T01 · FsRoot 真实树改名（actions.renameNode）', () => {
  it('改名后 FM 数据源/面包屑/路径/打包路径同步新名，nodeId 与子树不变，索引卡片字段零改', async () => {
    const indexBefore = makeIndexMod();
    await mountProvider([makeFsRoot(), indexBefore]);
    const indexPath = [
      { modId: FS_ROOT_ID, nodeId: 'cat-mods' },
      { modId: FS_ROOT_ID, nodeId: 'n-docs' },
    ];
    const snapshot = {
      name: indexBefore.name,
      displayName: indexBefore.displayName,
      manifest: JSON.stringify(indexBefore.manifest),
      updateKeys: [...indexBefore.updateKeys],
      nexusModIds: [...indexBefore.nexusModIds],
      fileTree: indexBefore.fileTree,
      treeRootId: indexBefore.treeRootId,
    };

    await act(async () => {
      captured.actions!.renameNode(FS_ROOT_ID, 'n-docs', 'Docs Renamed');
    });

    const mods = captured.state!.localMods;
    const fsRootAfter = mods.find((mod) => mod.id === FS_ROOT_ID)!;
    const renamed = findNode(fsRootAfter.fileTree, 'n-docs');
    expect(renamed?.name).toBe('Docs Renamed');
    expect(renamed?.nodeId).toBe('n-docs');
    expect(renamed?.children.map((node) => node.nodeId)).toEqual(['f-a']);
    expect(findNode(fsRootAfter.fileTree, 'n-pics')?.name).toBe('Pics');

    // 同事务落库：saveMods 1 次，首项是持有真实树的 FsRoot。
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as LocalMod[])[0].id).toBe(FS_ROOT_ID);

    // 索引记录只有统计同步，卡片名 / displayName / manifest / 检测字段 / 空 fileTree 原样。
    const indexAfter = mods.find((mod) => mod.id === 'idx-1')!;
    expect({
      name: indexAfter.name,
      displayName: indexAfter.displayName,
      manifest: JSON.stringify(indexAfter.manifest),
      updateKeys: [...indexAfter.updateKeys],
      nexusModIds: [...indexAfter.nexusModIds],
      fileTree: indexAfter.fileTree,
      treeRootId: indexAfter.treeRootId,
    }).toEqual(snapshot);

    // FM 可见层（与页面同源的 listVirtualChildren）、面包屑、zip 相对路径都读同一棵树的 name。
    expect(listVirtualChildren([{ modId: FS_ROOT_ID, nodeId: 'cat-mods' }], mods).map((node) => node.name))
      .toContain('Docs Renamed');
    expect(pathDisplayNames(indexPath, mods)).toEqual(['Mods', 'Docs Renamed']);
    expect(findPathByNodeId(fsRootAfter.fileTree, 'f-a')).toBe('Mods/Docs Renamed/a.txt');
    expect(findDeepNodeHits(mods, 'Docs Renamed')).toEqual([
      { modId: FS_ROOT_ID, nodeId: 'n-docs', name: 'Docs Renamed', path: 'Mods/Docs Renamed' },
    ]);
    const packRoot = findNodeByPath(indexPath, mods);
    expect(packRoot && 'name' in packRoot ? packRoot.name : '').toBe('Docs Renamed');
  });
});
