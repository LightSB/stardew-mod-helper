// @vitest-environment jsdom
/**
 * QA 严过关 · v67 空壳 FsRoot 端到端独立探针（不信任工程师自测）。
 * 用真实 dbService + fake-indexeddb + 真实 AppStoreProvider + 真实 FileManagerPage：
 * 构造 161 条「1 空壳 FsRoot + 160 空树索引」坏库 + schema7 真实快照（含 Blob），
 * 启动水合后必须自动恢复出正确分类树、Blob 内容零丢失、列表非空、meta 正确。
 */
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { APP_CONFIG, FS_ROOT_ID } from '../src/config';
import {
  clearAll,
  getFsRootMod,
  loadAllMods,
  loadMeta,
  rawGetAllMods,
  saveMeta,
  saveMods,
} from '../src/services/dbService';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod, UnifiedTreeHealMeta, UnifiedTreeMeta } from '../src/types/workspace';
import { findNode } from '../src/utils/fsTree';
import { collectBlobRefs } from '../src/utils/unifiedTreeMigration';
import { inspectLibrary } from '../src/utils/unifiedTreeSelfHeal';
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

const CATEGORIES = ['前置', '功能', '美化', '工具'] as const;
const TOTAL_INDEXES = 160;

function fileNode(nodeId: string, name: string, content: string): FSTreeNode {
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    data: new Blob([content]),
    size: content.length,
    mime: name.endsWith('.json') ? 'application/json' : 'text/plain',
  };
}
function dirNode(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function sourcePathAt(index: number): string {
  return `${CATEGORIES[Math.floor(index / 40)]}/Mod${String(index + 1).padStart(3, '0')}`;
}

function makeIndex(index: number): LocalMod {
  const path = sourcePathAt(index);
  const leaf = path.split('/')[1];
  return {
    id: `idx-${index + 1}`,
    role: 'mod',
    name: `${leaf} Mod`,
    author: 'QA',
    version: '1.0.0',
    description: '',
    manifest: {
      Name: `${leaf} Mod`, Author: 'QA', Version: '1.0.0', Description: '',
      UpdateKeys: ['Nexus:2400'], UniqueID: leaf,
    },
    updateKeys: ['Nexus:2400'],
    nexusModIds: [2400],
    fileTree: [],
    fileCount: 2,
    totalSize: 2 * 1024 * 1024,
    rootFolder: leaf,
    source: 'folder-zip',
    uniqueId: leaf,
    sourcePath: path,
    treeRootId: null,
    manifestNodeId: null,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    note: `qa-note-${index + 1}`,
    lastCheckedAt: '2024-03-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z',
  };
}

function makeSnapshotSeed(index: number): LocalMod {
  const base = makeIndex(index);
  const [category, leaf] = sourcePathAt(index).split('/');
  return {
    ...base,
    fileTree: [
      dirNode(`seed-dir-${index}-cat`, category, [
        dirNode(`seed-dir-${index}-mod`, leaf, [
          fileNode(`seed-file-${index}-manifest`, 'manifest.json', `manifest-${index + 1}`),
          fileNode(`seed-file-${index}-config`, 'config.json', `config-${index + 1}`),
        ]),
      ]),
    ],
  };
}

function makeEmptyFsRoot(): LocalMod {
  return {
    id: FS_ROOT_ID,
    role: 'fs-root',
    name: '全部文件',
    author: '',
    version: '',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 0,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

function allPaths(tree: FSTreeNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const node of tree) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    out.push(path);
    if (node.kind === 'dir') {
      out.push(...allPaths(node.children, path));
    }
  }
  return out;
}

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

async function seedBrokenLibrary(): Promise<void> {
  const indexes = Array.from({ length: TOTAL_INDEXES }, (_, index) => makeIndex(index));
  await saveMods([makeEmptyFsRoot(), ...indexes]);
  await saveMeta(APP_CONFIG.db.unifiedTreeMetaKey, {
    schemaVersion: 7,
    status: 'done',
    startedAt: '2024-01-01T00:00:00Z',
    finishedAt: '2024-01-02T00:00:00Z',
    scanned: TOTAL_INDEXES,
    merged: 0,
    failed: 0,
    failedIds: [],
    importKey: 'broken-import',
  } satisfies UnifiedTreeMeta);
  await saveMeta(APP_CONFIG.db.unifiedTreeSnapshotMetaKey, {
    takenAt: '2024-01-01T00:00:00Z',
    schemaVersion: 7,
    mods: Array.from({ length: TOTAL_INDEXES }, (_, index) => makeSnapshotSeed(index)),
  });
}

beforeEach(async () => {
  await clearAll(true);
  mocks.pushToast.mockClear();
  captured = { actions: null, state: null };
  await seedBrokenLibrary();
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

describe('v67 QA：161 条空壳坏库启动自愈端到端', () => {
  it('坏库判定命中、done 幂等被突破，恢复出 4 类完整层级与 320 个 Blob', async () => {
    const before = await rawGetAllMods();
    expect(before).toHaveLength(TOTAL_INDEXES + 1);
    expect(inspectLibrary(before).needsHeal).toBe(true);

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
    // 启动水合内部已完成自愈；显式再水合一次，验证二次调用不破坏结果。
    await act(async () => {
      await captured.actions!.hydrateLibrary();
    });

    const after = await rawGetAllMods();
    expect(after).toHaveLength(TOTAL_INDEXES + 1); // 零 delete、零丢记录
    const fsRoot = await getFsRootMod();
    expect(fsRoot).not.toBeNull();
    expect(fsRoot!.fileTree.length).toBeGreaterThan(0);

    const paths = allPaths(fsRoot!.fileTree);
    for (const category of CATEGORIES) {
      expect(paths).toContain(category);
    }
    expect(paths).toContain('前置/Mod001');
    expect(paths).toContain('前置/Mod001/manifest.json');
    expect(paths).toContain('工具/Mod160/config.json');

    // Blob 引用守恒：快照里 160×2 个文件全部按引用落进唯一树。
    expect(collectBlobRefs([fsRoot!.fileTree]).size).toBe(TOTAL_INDEXES * 2);
    const firstManifest = findNode(fsRoot!.fileTree, 'seed-file-0-manifest');
    expect(firstManifest?.data).toBeDefined();
    // fake-indexeddb 在 jsdom 下把 Blob 克隆为不透明对象（无 text/size），
    // 因此以「data 引用个数 + 节点 size 元数据」校验零丢失；真机 IDB 为原生 Blob 结构化克隆。
    expect(typeof firstManifest!.data).toBe('object');
    expect(firstManifest!.size).toBe('manifest-1'.length);
    const lastConfig = findNode(fsRoot!.fileTree, `seed-file-${TOTAL_INDEXES - 1}-config`);
    expect(typeof lastConfig!.data).toBe('object');
    expect(lastConfig!.size).toBe(`config-${TOTAL_INDEXES}`.length);

    // 全部索引重链到真实节点；用户字段保持原样。
    const tree = fsRoot!.fileTree;
    for (const mod of after.filter((item) => item.id !== FS_ROOT_ID)) {
      expect(findNode(tree, mod.treeRootId ?? '')).not.toBeNull();
      expect(mod.note).toBe(`qa-note-${Number(mod.id.slice(4))}`);
    }

    // meta：原 unifiedTree done 不动；heal meta 独立且正确；安全快照保留。
    const originalMeta = await loadMeta<UnifiedTreeMeta>(APP_CONFIG.db.unifiedTreeMetaKey);
    expect(originalMeta?.status).toBe('done');
    expect(originalMeta?.importKey).toBe('broken-import');
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta?.status).toBe('done');
    expect(healMeta?.source).toBe('UNIFIED_SNAPSHOT');
    expect(healMeta?.relinked).toBe(TOTAL_INDEXES);
    expect(healMeta?.unresolvedIds).toEqual([]);
    expect(healMeta?.needsReimport).toBeUndefined();
    expect(await loadMeta(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey)).toBeDefined();

    // 展示：列表非空、面包屑与列表同源、绝不出现「本地模组库还是空的」。
    const hydrated = await loadAllMods({ unified: true });
    expect(listVirtualChildren([], hydrated).length).toBeGreaterThan(0);
    expect(container!.textContent).toContain('前置');
    expect(container!.textContent).not.toContain('本地模组库还是空的');
    expect(captured.state?.libraryHealth?.needsHeal).toBe(false);
  });
});
