// @vitest-environment node
/**
 * 【v64/T03】单一真实树迁移独立探针：三形态判定 → 按路径归并 → Blob 守恒 →
 * 快照/回退/幂等/失败保留。DB 通过 MigrationDb 端口注入，全程无 IndexedDB。
 */
import { describe, expect, it } from 'vitest';
import { APP_CONFIG, FS_ROOT_ID } from '../src/config';
import type { FSTreeNode, LocalMod, UnifiedTreeMeta, UnifiedTreeSnapshot } from '../src/types/workspace';
import { buildTreeFromPaths, computeStats, findNode } from '../src/utils/fsTree';
import { wrapSegments } from '../src/utils/sourcePathMaterialize';
import {
  buildIndexRecord,
  collectBlobRefs,
  findManifestNode,
  hasFullPathPrefix,
  mergeByPath,
  restorePrefixForStripped,
  runUnifiedTreeMigration,
  runUnifiedTreeRollback,
  syncIndexStats,
  type MigrationDb,
} from '../src/utils/unifiedTreeMigration';

function makeMod(id: string, sourcePath: string, tree: FSTreeNode[], extra: Partial<LocalMod> = {}): LocalMod {
  const stats = computeStats(tree);
  return {
    id,
    name: id,
    author: '',
    version: '1.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: tree,
    fileCount: stats.fileCount,
    totalSize: stats.totalSize,
    rootFolder: sourcePath.split('/').filter(Boolean).pop() ?? '',
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    sourcePath,
    note: `note-${id}`,
    originalName: `orig-${id}`,
    ...extra,
  };
}

function treeOf(...entries: Array<[string, Blob]>): FSTreeNode[] {
  return buildTreeFromPaths(entries.map(([path, blob]) => ({ path, blob })));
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

function dbWith(mods: LocalMod[]): MigrationDb & { mods: LocalMod[]; meta: Map<string, unknown>; writes: number; writesLog: LocalMod[][] } {
  const meta = new Map<string, unknown>();
  const state = {
    mods: [...mods],
    meta,
    writes: 0,
    writesLog: [] as LocalMod[][],
    rawGetAllMods: async () => [...state.mods],
    readMeta: async <T,>(key: string): Promise<T | undefined> => meta.get(key) as T | undefined,
    writeMeta: async (key: string, value: unknown): Promise<void> => {
      if (value === null) {
        meta.delete(key);
      } else {
        meta.set(key, value);
      }
    },
    writeMods: async (next: LocalMod[]): Promise<void> => {
      state.writes += 1;
      state.writesLog.push(next);
      for (const mod of next) {
        const at = state.mods.findIndex((item) => item.id === mod.id);
        if (at >= 0) {
          state.mods[at] = mod;
        } else {
          state.mods.push(mod);
        }
      }
    },
    deleteMods: async (ids: string[]): Promise<void> => {
      state.mods = state.mods.filter((mod) => !ids.includes(mod.id));
    },
  };
  return state;
}

describe('v64/T03 · 按路径归并（无同包识别、Blob 按引用、同路径 -2）', () => {
  it('三形态签名：v63 完整路径直用、v60 strip 补前缀、::mat:: 冗余先收敛', () => {
    const blob = new Blob(['x']);
    const full = makeMod('full', '前置/ModA/', treeOf(['前置/ModA/manifest.json', blob]));
    expect(hasFullPathPrefix(full)).toBe(true);
    expect(restorePrefixForStripped(full)).toBe(full.fileTree);

    const stripped = makeMod('stripped', '前置/ModA/', treeOf(['manifest.json', blob]));
    expect(hasFullPathPrefix(stripped)).toBe(false);
    expect(paths(restorePrefixForStripped(stripped))).toEqual([
      '前置', '前置/ModA', '前置/ModA/manifest.json',
    ]);
    expect(restorePrefixForStripped(stripped)[0].children[0].children[0].data).toBe(blob);

    const matTree = wrapSegments(['前置', 'ModA'], treeOf(['manifest.json', blob]), 'v61:mat');
    const mat = makeMod('mat', '前置/ModA/', matTree);
    expect(JSON.stringify(matTree)).toContain('::mat::');
  });

  it('目录按名合并、同路径文件 -2、nodeId 与 Blob 引用守恒', () => {
    const a = new Blob(['A']);
    const b = new Blob(['B']);
    const left = treeOf(['前置/ModA/manifest.json', a]);
    const right = treeOf(['前置/ModA/manifest.json', b]);
    const r = mergeByPath([], [left, right]);
    const nodes = paths(r.tree);
    expect(nodes).toContain('前置/ModA/manifest.json');
    expect(nodes).toContain('前置/ModA/manifest-2.json');
    expect(r.report.renamedFiles).toHaveLength(1);
    expect(findNode(r.tree, left[0].children[0].children[0].nodeId)?.data).toBe(a);
    expect(findNode(r.tree, right[0].children[0].children[0].nodeId)?.data).toBe(b);
    expect(collectBlobRefs([r.tree]).size).toBe(2);
  });

  it('findManifestNode 根优先：只认 manifest.json 文件名', () => {
    const blob = new Blob(['{}']);
    const tree = treeOf(['前置/ModA/content/manifest.json', blob], ['前置/ModA/manifest.json', blob]);
    const node = findManifestNode(tree);
    expect(node?.name).toBe('manifest.json');
  });
});

describe('v64/T03 · ensureUnifiedTree 编排（快照 / 幂等 / 零丢失 / 回退）', () => {
  it('乱树 → 唯一完整分类树 + N 索引，用户数据原样透传，二次运行幂等', async () => {
    const blobA = new Blob(['A']);
    const blobB = new Blob(['B']);
    const modA = makeMod('a', '前置/ModA/', treeOf(['前置/ModA/manifest.json', blobA]), {
      nexusModIds: [2400],
      lastCheckedAt: '2024-05-01T00:00:00Z',
    });
    const modB = makeMod('b', '功能/ModB/', treeOf(['功能/ModB/x.txt', blobB]));
    const db = dbWith([modA, modB]);

    const meta = await runUnifiedTreeMigration(db);
    expect(meta?.status).toBe('done');
    expect(meta?.schemaVersion).toBe(APP_CONFIG.db.schemaVersion);
    expect(meta?.failed).toBe(0);

    const root = db.mods.find((mod) => mod.id === FS_ROOT_ID)!;
    expect(root.role).toBe('fs-root');
    expect(root.fileTree.map((node) => node.name)).toEqual(['前置', '功能']);
    expect(paths(root.fileTree).sort()).toEqual([
      '前置', '前置/ModA', '前置/ModA/manifest.json', '功能', '功能/ModB', '功能/ModB/x.txt',
    ]);
    expect(collectBlobRefs([root.fileTree])).toEqual(new Set<object>([blobA, blobB]));

    const indexed = db.mods.filter((mod) => mod.role === 'mod');
    expect(indexed).toHaveLength(2);
    expect(indexed.every((mod) => mod.fileTree.length === 0)).toBe(true);
    expect(indexed.find((mod) => mod.id === 'a')?.treeRootId).toBe(
      findNode(root.fileTree, indexed.find((mod) => mod.id === 'a')!.treeRootId!)?.nodeId,
    );
    expect(indexed.find((mod) => mod.id === 'a')?.manifestNodeId).toBeTruthy();
    expect(indexed.find((mod) => mod.id === 'a')?.note).toBe('note-a');
    expect(indexed.find((mod) => mod.id === 'a')?.originalName).toBe('orig-a');
    expect(indexed.find((mod) => mod.id === 'a')?.nexusModIds).toEqual([2400]);
    expect(indexed.find((mod) => mod.id === 'a')?.lastCheckedAt).toBe('2024-05-01T00:00:00Z');

    const snapshot = db.meta.get(APP_CONFIG.db.unifiedTreeSnapshotMetaKey) as UnifiedTreeSnapshot;
    expect(snapshot.mods).toHaveLength(2);
    const writesAfterFirst = db.writes;
    const again = await runUnifiedTreeMigration(db);
    expect(again).toBe(meta);
    expect(db.writes).toBe(writesAfterFirst);

    const restored = await runUnifiedTreeRollback(db);
    expect(restored).toBe(2);
    // 只覆盖快照中出现的 id；FsRoot 等非快照 id 保持原样（不 clear / 不删快照外数据）。
    for (const original of snapshot.mods) {
      expect(db.mods.find((mod) => mod.id === original.id)).toEqual(original);
    }
    expect(db.meta.has(APP_CONFIG.db.unifiedTreeMetaKey)).toBe(false);
  });

  it('v60 strip + ::mat:: 冗余混合数据也能并回完整树', async () => {
    const blob = new Blob(['m']);
    const stripped = makeMod('s', '前置/StripMod/', treeOf(['manifest.json', blob]));
    const mat = makeMod('m', '美化/MatMod/', wrapSegments(['美化', 'MatMod'], treeOf(['manifest.json', blob]), 'v61:mid'));
    const db = dbWith([stripped, mat]);
    const meta = await runUnifiedTreeMigration(db);
    expect(meta?.status).toBe('done');
    const root = db.mods.find((mod) => mod.id === FS_ROOT_ID)!;
    const all = paths(root.fileTree);
    expect(all).toContain('前置/StripMod/manifest.json');
    expect(all).toContain('美化/MatMod/manifest.json');
    // STRUCT 签名只剥离"重复父链"；单层 mat 目录已是真实路径，nodeId 标记原样保留。
    expect(all.filter((path) => path === '美化/MatMod')).toHaveLength(1);
  });

  it('Blob 守恒失败：整批不写、状态 failed、原始记录原样保留', async () => {
    const blob = new Blob(['lost']);
    // kind 非法的节点会被归一化丢弃 → 输入 Blob 无法在归并树中原样出现。
    const broken = makeMod('broken', '前置/X/', [
      { nodeId: 'bad-node', name: 'lost.bin', kind: 'bogus', children: [], data: blob, size: blob.size } as unknown as FSTreeNode,
    ]);
    const db = dbWith([broken]);
    const meta = await runUnifiedTreeMigration(db);
    expect(meta?.status).toBe('failed');
    expect(db.writes).toBe(0);
    expect(db.mods).toEqual([broken]);
    expect(db.meta.get(APP_CONFIG.db.unifiedTreeSnapshotMetaKey)).toBeTruthy();
  });

  it('buildIndexRecord / syncIndexStats：定位不到根目录返回 null，统计按 treeRootId 重算', () => {
    const blob = new Blob(['12345']);
    const tree = treeOf(['前置/ModA/manifest.json', blob]);
    const raw = makeMod('a', '前置/ModA/', tree);
    const index = buildIndexRecord(raw, tree, 'import-1')!;
    expect(index.role).toBe('mod');
    expect(index.fileTree).toEqual([]);
    expect(index.treeRootId).toBe(tree[0].children[0].nodeId);
    expect(index.manifestNodeId).toBe(tree[0].children[0].children[0].nodeId);
    expect(buildIndexRecord(makeMod('x', '不存在/路径/', tree), tree, 'k')).toBeNull();

    const fsRoot = { ...raw, id: FS_ROOT_ID, role: 'fs-root' as const, fileTree: tree };
    const stale = { ...index, fileCount: 0, totalSize: 0 };
    const stats = syncIndexStats(fsRoot, [stale]);
    expect(stats[0].fileCount).toBe(1);
    expect(stats[0].totalSize).toBe(5);
  });
});
