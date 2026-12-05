// @vitest-environment jsdom
/**
 * v69 回归探针：导入完成后文件管理页必须「实时」列出刚解压的树，
 * 不需要切 Tab / 刷新 / 重开。使用真实 AppStoreProvider + 真实 parseModsZip +
 * 真实 FileManagerPage + fake-indexeddb，复现「导入 → state → FM 渲染」全链路。
 */
import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { clearAll, getFsRootMod } from '../src/services/dbService';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { FS_ROOT_ID } from '../src/config';
import { createWorkspaceInitialState, workspaceReducer } from '../src/hooks/workspaceReducer';
import { getFsRoot, listVirtualChildren } from '../src/utils/virtualFS';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}
let captured: Captured = { actions: null, state: null };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  const { state, actions } = useApp();
  captured.actions = actions;
  captured.state = state;
  return null;
}

async function zipFile(entries: Record<string, string>, name = 'mods.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

async function mount(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <AppStoreProvider>
        <ToastProvider>
          <Probe />
          <FileManagerPage onGoPack={() => undefined} />
        </ToastProvider>
      </AppStoreProvider>,
    );
  });
}

function rootNames(mods: AppState['localMods']): string[] {
  return listVirtualChildren([], mods).map((node) => node.name);
}

beforeEach(async () => {
  await clearAll(true);
  captured = { actions: null, state: null };
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (container && container.parentNode) {
    container.parentNode.removeChild(container);
    container = null;
  }
});

describe('v69 · 导入完成后 FM 立即可见新解压文件', () => {
  it('单包上传：done 当下 state 与 FM 列表同时出现新分类目录', async () => {
    await mount();
    const file = await zipFile({
      '前置/Alpha/manifest.json': '{"Name":"Alpha","UniqueID":"v69.alpha","UpdateKeys":[]}',
      '前置/Alpha/config.json': '{"a":1}',
      '功能/Beta/readme.txt': 'B',
    });
    await act(async () => {
      await captured.actions!.uploadFolderZip(file);
    });

    const mods = captured.state!.localMods;
    expect(captured.state!.uploadProgress?.phase).toBe('done');
    expect(mods.length).toBeGreaterThan(0);
    const fsRoot = await getFsRootMod();
    expect(fsRoot).not.toBeNull();
    expect(new Set(fsRoot!.fileTree.map((node) => node.name))).toEqual(new Set(['前置', '功能']));
    expect(new Set(rootNames(mods))).toEqual(new Set(['前置', '功能']));
    expect(container!.textContent).toContain('前置');
    expect(container!.textContent).toContain('功能');
    expect(container!.textContent).not.toContain('本地模组库还是空的');
    expect(captured.state!.libraryHealth?.needsHeal).not.toBe(true);
    expect(captured.state!.libraryHealth?.needsReimport).not.toBe(true);
  });

  it('二次导入：第二次包的新目录在 done 当下立即出现，且保留第一次的目录', async () => {
    await mount();
    await act(async () => {
      await captured.actions!.uploadFolderZip(await zipFile({
        '前置/Alpha/manifest.json': '{"Name":"Alpha","UniqueID":"v69.alpha","UpdateKeys":[]}',
      }, 'first.zip'));
    });
    expect(rootNames(captured.state!.localMods)).toContain('前置');

    await act(async () => {
      await captured.actions!.uploadFolderZip(await zipFile({
        '工具/Gamma/tool.txt': 'G',
      }, 'second.zip'));
    });

    const names = rootNames(captured.state!.localMods).sort();
    expect(names).toContain('前置');
    expect(names).toContain('工具');
    expect(container!.textContent).toContain('工具');
    expect(captured.state!.libraryHealth?.needsHeal).not.toBe(true);
    expect(captured.state!.libraryHealth?.needsReimport).not.toBe(true);
  });

  it('批量导入（uploadSingleZips）：多包合并后新目录在 done 当下立即出现，FsRoot 仍唯一', async () => {
    await mount();
    await act(async () => {
      await captured.actions!.uploadSingleZips([
        await zipFile({
          '前置/Alpha/manifest.json': '{"Name":"Alpha","UniqueID":"v69.a2","UpdateKeys":[]}',
        }, 'a.zip'),
        await zipFile({
          '工具/Gamma/g.txt': 'G',
        }, 'b.zip'),
      ]);
    });

    const mods = captured.state!.localMods;
    const fsRoots = mods.filter((mod) => mod.role === 'fs-root' || mod.id === FS_ROOT_ID);
    expect(fsRoots).toHaveLength(1);
    const names = rootNames(mods);
    expect(names).toContain('前置');
    expect(names).toContain('工具');
    expect(container!.textContent).toContain('工具');
    expect(captured.state!.libraryHealth?.needsHeal).not.toBe(true);
    expect(captured.state!.libraryHealth?.needsReimport).not.toBe(true);
  });
});

function appLikeState(): AppState {
  return {
    apiKey: '',
    ...createWorkspaceInitialState(),
    libraryScrollY: 0,
    librarySearchScrollY: 0,
  } as unknown as AppState;
}

function fsRootNode(name: string): LocalMod {
  return {
    id: FS_ROOT_ID,
    role: 'fs-root',
    name: 'FS',
    author: '',
    version: '',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [{ nodeId: `d-${name}`, name, kind: 'dir', children: [], size: 0 }],
    fileCount: 0,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: '',
    addedAt: '2024-01-01T00:00:00Z',
  };
}

function indexNode(id: string): LocalMod {
  return { ...fsRootNode('x'), id, role: 'mod', fileTree: [], name: id };
}

describe('v69 · reducer ADD_LOCAL_MODS 维持 FsRoot 单树不变量', () => {
  it('携带新 FsRoot 时替换旧树（不并存两个同 id 根），索引仍纯追加', () => {
    const state = appLikeState();
    const oldRoot = fsRootNode('旧目录');
    const oldIndex = indexNode('idx-old');
    let next = workspaceReducer(state, { type: 'ADD_LOCAL_MODS', mods: [oldRoot, oldIndex] });

    const newRoot = fsRootNode('新目录');
    const newIndex = indexNode('idx-new');
    next = workspaceReducer(next, { type: 'ADD_LOCAL_MODS', mods: [newRoot, newIndex] });

    const roots = next.localMods.filter((mod) => mod.role === 'fs-root' || mod.id === FS_ROOT_ID);
    expect(roots).toHaveLength(1);
    expect(getFsRoot(next.localMods)).toBe(newRoot);
    expect(listVirtualChildren([], next.localMods).map((node) => node.name)).toEqual(['新目录']);
    // 索引记录纯追加：两次导入的索引都保留。
    expect(next.localMods.some((mod) => mod.id === 'idx-old')).toBe(true);
    expect(next.localMods.some((mod) => mod.id === 'idx-new')).toBe(true);
  });

  it('不携带 FsRoot 的批次（纯索引）走原样追加，不误删现有树', () => {
    const state = appLikeState();
    const root = fsRootNode('保留目录');
    let next = workspaceReducer(state, { type: 'ADD_LOCAL_MODS', mods: [root] });
    next = workspaceReducer(next, { type: 'ADD_LOCAL_MODS', mods: [indexNode('idx-only')] });

    expect(getFsRoot(next.localMods)).toBe(root);
    expect(listVirtualChildren([], next.localMods).map((node) => node.name)).toEqual(['保留目录']);
    expect(next.localMods.some((mod) => mod.id === 'idx-only')).toBe(true);
  });
});
