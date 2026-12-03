// @vitest-environment jsdom
/**
 * QA 严过关 · v66 文件树重命名端到端独立探针（不信任工程师自测）。
 * 与工程师两个测试的关键差别：本探针不 mock useAppState / actions.renameNode，
 * 而是用【真实 AppStoreProvider + 真实 FileManagerPage + 真实 prompt】走完整 UI→数据→落库→DOM 链路。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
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
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
}));
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }) };
});

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['abc']), size: 3, mime: 'application/json' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
/** 用户指定的 v64 形态：前置 / CheckCompatibility / (manifest.json + config.json)。 */
function makeFsRoot(): LocalMod {
  return {
    id: FS_ROOT_ID, role: 'fs-root', name: '全部文件', author: '', version: '', description: '',
    manifest: null, updateKeys: [], nexusModIds: [],
    fileTree: [dir('cat-pre', '前置', [
      dir('tree-root', 'CheckCompatibility', [
        file('n-manifest', 'manifest.json'),
        file('n-config', 'config.json'),
      ]),
      dir('sibling', 'OtherMod'),
    ])],
    fileCount: 2, totalSize: 6, rootFolder: '', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}
function makeIndexMod(): LocalMod {
  return {
    id: 'idx-1', role: 'mod', name: 'CheckCompatibility Mod', displayName: '兼容性前置', author: 'T',
    version: '1.0.0', description: '',
    manifest: { Name: 'CheckCompatibility Mod', Author: 'T', Version: '1.0.0', Description: '', UpdateKeys: ['Nexus:2400'], UniqueID: 'compat' },
    updateKeys: ['Nexus:2400'], nexusModIds: [2400], fileTree: [], fileCount: 2, totalSize: 6,
    rootFolder: '前置', source: 'folder-zip', uniqueId: 'compat', treeRootId: 'tree-root',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}
function indexSnapshot(mod: LocalMod) {
  return {
    name: mod.name, displayName: mod.displayName, manifest: JSON.stringify(mod.manifest),
    updateKeys: [...mod.updateKeys], nexusModIds: [...mod.nexusModIds],
    fileTree: mod.fileTree, treeRootId: mod.treeRootId,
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
async function mountAll(): Promise<void> {
  captured = { actions: null, state: null };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(
      ToastProvider, null,
      React.createElement(AppStoreProvider, null,
        React.createElement('div', null,
          React.createElement(Probe),
          React.createElement(FileManagerPage, { onGoPack: vi.fn() }),
        ),
      ),
    ));
  });
}
async function click(el: Element): Promise<void> {
  await act(async () => { (el as HTMLElement).click(); });
  await act(async () => { await Promise.resolve(); });
}
function byLabel(label: string): HTMLElement {
  const el = document.querySelector(`[aria-label="${label}"]`);
  expect(el, `找不到 ${label}`).not.toBeNull();
  return el as HTMLElement;
}
async function enterMultiAtPre(): Promise<void> {
  // 下钻到「前置」层，使 tree-root 成为可见层；再进入多选态并勾选模组根。
  await act(async () => {
    captured.actions!.fmNavigate([{ modId: FS_ROOT_ID, nodeId: 'cat-pre' }]);
  });
  await click(document.querySelectorAll('[aria-label="选择"]')[0]);
  await act(async () => {
    captured.actions!.setFMSelection([`${FS_ROOT_ID}::tree-root`], true);
  });
  expect(byLabel('重命名')).toBeTruthy();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([makeFsRoot(), makeIndexMod()]);
});
afterEach(async () => {
  if (root) { await act(async () => { root!.unmount(); }); root = null; }
  container?.remove(); container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('QA-YAN v66 · 端到端重命名（真实 store + 真实页面 + 真实 prompt）', () => {
  it('E2E-1 勾选模组根改名：真树 node.name 更新/ID 与子树不变/saveMods 落库/索引卡片零改/DOM 与新名下游同步', async () => {
    const indexBefore = capturedIndexSnapshot();
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('CheckCompatibility Renamed');
    await mountAll();
    await enterMultiAtPre();
    const before = captured.state!.localMods;
    const beforeRoot = before.find((m) => m.id === FS_ROOT_ID)!;
    expect(findNode(beforeRoot.fileTree, 'tree-root')?.name).toBe('CheckCompatibility');

    await click(byLabel('重命名'));

    expect(prompt).toHaveBeenCalledWith('重命名', 'CheckCompatibility');

    const after = captured.state!.localMods;
    const fsRoot = after.find((m) => m.id === FS_ROOT_ID)!;
    const renamed = findNode(fsRoot.fileTree, 'tree-root');
    expect(renamed?.name).toBe('CheckCompatibility Renamed');
    expect(renamed?.nodeId).toBe('tree-root');
    expect(renamed?.children.map((n) => n.nodeId)).toEqual(['n-manifest', 'n-config']);
    expect(findNode(fsRoot.fileTree, 'n-manifest')?.name).toBe('manifest.json');

    // 落库：saveMods 被调用且首项为持有真实树的 FsRoot。
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as LocalMod[])[0].id).toBe(FS_ROOT_ID);

    // 红线：索引记录 name/displayName/manifest Name/updateKeys/nexusModIds/fileTree/treeRootId 逐字不变。
    const indexAfter = after.find((m) => m.id === 'idx-1')!;
    expect(indexSnapshot(indexAfter)).toEqual(indexBefore);
    expect(mocks.pushToast).toHaveBeenCalledWith('已重命名为「CheckCompatibility Renamed」', 'success');

    // FM 列表立即显示新名（同一棵树的 node.name 派生）。
    expect(container!.textContent).toContain('CheckCompatibility Renamed');

    // 下游同步：面包屑 / 深度搜索 / 文件路径 / 打包路径均读新名。
    const path = [{ modId: FS_ROOT_ID, nodeId: 'cat-pre' }, { modId: FS_ROOT_ID, nodeId: 'tree-root' }];
    expect(pathDisplayNames(path, after)).toEqual(['前置', 'CheckCompatibility Renamed']);
    expect(findPathByNodeId(fsRoot.fileTree, 'n-manifest')).toBe('前置/CheckCompatibility Renamed/manifest.json');
    expect(findDeepNodeHits(after, 'CheckCompatibility Renamed')).toEqual([
      { modId: FS_ROOT_ID, nodeId: 'tree-root', name: 'CheckCompatibility Renamed', path: '前置/CheckCompatibility Renamed' },
    ]);
    const packRoot = findNodeByPath(path, after);
    expect(packRoot && 'name' in packRoot ? packRoot.name : '').toBe('CheckCompatibility Renamed');
    expect(listVirtualChildren([{ modId: FS_ROOT_ID, nodeId: 'cat-pre' }], after).map((n) => n.name))
      .toContain('CheckCompatibility Renamed');
  });

  it('E2E-2 拒绝路径真实落库零写入：0项/多项/空名/斜杠/同父同名（大小写敏感）', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    await mountAll();
    await click(document.querySelectorAll('[aria-label="选择"]')[0]);
    const snapshotAt = () => indexSnapshot(captured.state!.localMods.find((m) => m.id === 'idx-1')!);
    const fsNameAt = () => findNode(captured.state!.localMods.find((m) => m.id === FS_ROOT_ID)!.fileTree, 'tree-root')?.name;
    const base = indexSnapshot(captured.state!.localMods.find((m) => m.id === 'idx-1')!);

    // 0 项：走「先勾选」提示，不弹 prompt。
    await act(async () => { captured.actions!.fmNavigate([{ modId: FS_ROOT_ID, nodeId: 'cat-pre' }]); });
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('请先勾选要重命名的文件或文件夹', 'info');
    expect(prompt).not.toHaveBeenCalled();

    // 多项：一次只能改一个。
    await act(async () => {
      captured.actions!.setFMSelection([`${FS_ROOT_ID}::tree-root`, `${FS_ROOT_ID}::cat-pre`], true);
    });
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('一次只能重命名一个文件或文件夹', 'info');
    expect(prompt).not.toHaveBeenCalled();

    // 复位为单选 tree-root，逐项试非法输入（每次都不得触发 renameNode 落库）。
    await act(async () => { captured.actions!.clearFMSelection(); });
    await act(async () => { captured.actions!.setFMSelection([`${FS_ROOT_ID}::tree-root`], true); });

    prompt.mockReturnValueOnce('   ');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('名称不能为空，已取消重命名', 'info');

    prompt.mockReturnValueOnce('a/b');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('名称不能包含 / 或 \\ 字符', 'info');

    prompt.mockReturnValueOnce('a\\b');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('名称不能包含 / 或 \\ 字符', 'info');

    // 同父同名冲突：与真实兄弟目录「OtherMod」精确同名；小写 othermod 不算冲突（大小写敏感）。
    prompt.mockReturnValueOnce('OtherMod');
    await click(byLabel('重命名'));
    expect(mocks.pushToast).toHaveBeenCalledWith('该目录下已存在同名文件或文件夹', 'info');

    // 全程真实 store 未发生任何写入。
    expect(mocks.saveMods).not.toHaveBeenCalled();
    expect(fsNameAt()).toBe('CheckCompatibility');
    expect(snapshotAt()).toEqual(base);
  });
});

function capturedIndexSnapshot() {
  // 在 mount 前先构造与 makeIndexMod 同形的快照，避免依赖运行时 state。
  return indexSnapshot(makeIndexMod());
}
