// @vitest-environment jsdom
/**
 * QA 严过关 · v67 独立 UI / 导入集成探针。
 * 重点：坏态横幅与护栏、空树占位不谎报空库、state 未水合导入不覆写 DB 老树。
 */
import 'fake-indexeddb/auto';
import JSZip from 'jszip';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { APP_CONFIG, FS_ROOT_ID } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import * as dbService from '../src/services/dbService';
import { parseModsZip } from '../src/services/zipService';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { findNode } from '../src/utils/fsTree';
import { NEEDS_REIMPORT_NOTE } from '../src/utils/unifiedTreeSelfHeal';
import { listVirtualChildren } from '../src/utils/virtualFS';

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

async function mountApp(): Promise<void> {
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
  // 启动 useEffect 内的异步水合在 act 之后可能仍未落地，显式再水合一次保证探针确定性。
  await act(async () => {
    await captured.actions!.hydrateLibrary();
  });
}

async function until(check: () => Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('等待条件超时');
}

function fileNode(nodeId: string, name: string, seed: number): FSTreeNode {
  return {
    nodeId, name, kind: 'file', children: [],
    data: new Blob([new Uint8Array(Array.from({ length: 16 }, (_, i) => (seed + i) % 251))]),
    size: 16,
  };
}

function oldRoot(): LocalMod {
  return {
    id: FS_ROOT_ID, role: 'fs-root', name: '全部文件',
    author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [],
    fileTree: [{
      nodeId: 'qy-old-dir', name: '旧分类', kind: 'dir', children: [
        fileNode('qy-old-file', 'old.bin', 5),
      ], size: 16,
    }],
    fileCount: 1, totalSize: 16, rootFolder: '', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', note: '', importKey: 'qy-old-import',
  };
}

function liveIndex(id: string, path: string): LocalMod {
  return {
    id, role: 'mod', name: id, author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 16,
    rootFolder: path.split('/').pop(), source: 'folder-zip', uniqueId: id, sourcePath: path,
    treeRootId: null, manifestNodeId: null, updateStatus: 'latest', updateInfo: null,
    checkError: '', note: `qa-${id}`, lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

function paths(tree: FSTreeNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const node of tree) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    out.push(path);
    if (node.kind === 'dir') {
      out.push(...paths(node.children, path));
    }
  }
  return out;
}

async function zipFromFile(entries: Record<string, string>, name: string): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

beforeEach(async () => {
  await dbService.clearAll(true);
  mocks.pushToast.mockClear();
  captured = { actions: null, state: null };
});

afterEach(() => {
  vi.restoreAllMocks();
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (container && container.parentNode) {
    container.parentNode.removeChild(container);
    container = null;
  }
});

describe('QA-YAN v67 · 独立 UI / 导入集成探针', () => {
  it('01 P4 坏态：横幅明示需重传、不显示空库文案、破坏性入口点了有明确 toast', async () => {
    await dbService.saveMods([{ ...oldRoot(), fileTree: [] }, liveIndex('qy-ui-a', '前置/Alpha')]);
    await dbService.saveMeta(APP_CONFIG.db.unifiedTreeMetaKey, {
      schemaVersion: 7, status: 'done', startedAt: '2024-01-01T00:00:00Z',
      finishedAt: '2024-01-01T00:00:00Z', scanned: 1, merged: 0, failed: 0,
      failedIds: [], importKey: 'qy-ui',
    });
    await dbService.saveMeta(APP_CONFIG.db.convergenceMetaKey, {
      schemaVersion: 6, status: 'done', startedAt: '2024-01-01T00:00:00Z',
      finishedAt: '2024-01-01T00:00:00Z', scanned: 0, converged: 0, failed: 0, failedIds: [],
    });
    await dbService.saveMeta(APP_CONFIG.db.convergenceSnapshotMetaKey, null);
    await mountApp();

    expect(container!.textContent).toContain(NEEDS_REIMPORT_NOTE);
    expect(container!.textContent).not.toContain('本地模组库还是空的');
    expect((await dbService.getFsRootMod())!.note.startsWith(NEEDS_REIMPORT_NOTE)).toBe(true);
    expect(captured.state?.libraryHealth?.needsReimport).toBe(true);

    const compress = container!.querySelector<HTMLButtonElement>('button[aria-label="压缩所选"]');
    expect(compress).not.toBeNull();
    expect(compress!.getAttribute('aria-disabled')).toBe('true');
    act(() => compress!.click());
    expect(mocks.pushToast).toHaveBeenCalledWith(
      expect.stringContaining('文件树待恢复'), 'info',
    );
  });

  it('02 needsHeal 坏态：空树有真实数据时列占位挂载点 + 恢复横幅，绝不显示空库', async () => {
    const badMods: LocalMod[] = [
      { ...oldRoot(), fileTree: [] },
      liveIndex('qy-ui-b', '前置/Beta'),
      liveIndex('qy-ui-c', '工具箱/Gamma'),
    ];
    const spy = vi.spyOn(dbService, 'loadAllMods').mockResolvedValue(badMods);
    await mountApp();

    const placeholders = listVirtualChildren([], badMods);
    expect(placeholders).toHaveLength(2);
    expect(placeholders.every((node) => node.recoveryPlaceholder === true)).toBe(true);
    expect(container!.textContent).toContain('文件树待恢复');
    expect(container!.textContent).toContain('检测到 2 条本地记录');
    expect(container!.textContent).toContain('Beta');
    expect(container!.textContent).toContain('Gamma');
    expect(container!.textContent).not.toContain('本地模组库还是空的');
    expect(captured.state?.libraryHealth?.needsHeal).toBe(true);
    const compress = container!.querySelector<HTMLButtonElement>('button[aria-label="压缩所选"]');
    expect(compress!.getAttribute('aria-disabled')).toBe('true');
    expect(spy).toHaveBeenCalled();
  });

  it('03 state 未水合导入：DB 现读老 FsRoot，归并后老树与 Blob 不被覆写', async () => {
    await dbService.saveMods([oldRoot()]);
    await dbService.saveMeta(APP_CONFIG.db.convergenceMetaKey, {
      schemaVersion: 6, status: 'done', startedAt: '2024-01-01T00:00:00Z',
      finishedAt: '2024-01-01T00:00:00Z', scanned: 0, converged: 0, failed: 0, failedIds: [],
    });
    // 模拟 state 尚未水合：UI 读到空库，DB 里却有老树
    vi.spyOn(dbService, 'loadAllMods').mockResolvedValue([]);
    await mountApp();
    expect(captured.state?.localMods).toHaveLength(0);

    const zip = await zipFromFile({
      '工具箱/NewMod/manifest.json': JSON.stringify({
        Name: 'NewMod', UniqueID: 'qa.newmod', UpdateKeys: ['Nexus:3100'],
      }),
      '工具箱/NewMod/patch.json': '{}',
    }, 'newmod.zip');
    await act(async () => {
      await captured.actions!.uploadFolderZip(zip);
    });
    await until(async () => {
      const root = await dbService.getFsRootMod();
      return !!root && paths(root.fileTree).includes('工具箱/NewMod/patch.json');
    });

    const root = (await dbService.getFsRootMod())!;
    const all = paths(root.fileTree);
    expect(all).toContain('旧分类');
    expect(all).toContain('旧分类/old.bin');
    expect(all).toContain('工具箱/NewMod/patch.json');
    const oldFile = findNode(root.fileTree, 'qy-old-file')!;
    expect(oldFile).toBeDefined();
    expect(oldFile.nodeId).toBe('qy-old-file');
    expect(oldFile.size).toBe(16);
  });

  it('04 极端 zip：只有系统垃圾 / 无 manifest 无孤儿 → 不产出空 FsRoot 或孤儿索引', async () => {
    const junk = await zipFromFile({
      '__MACOSX/._junk': 'junk',
      '.DS_Store': 'cache',
    }, 'junk.zip');
    const outcome = await parseModsZip(junk, 'folder-zip');
    expect(outcome.fsRoot).toBeNull();
    expect(outcome.indexMods).toEqual([]);
    expect(outcome.skipped.length).toBeGreaterThan(0);
  });
});

async function rawBytes(node: FSTreeNode): Promise<number[]> {
  const data = node.data as Blob | undefined;
  if (!data || typeof data.arrayBuffer !== 'function') {
    return [];
  }
  return Array.from(new Uint8Array(await data.arrayBuffer()));
}
