// @vitest-environment node
/**
 * 【v67/T01+T02】自愈纯逻辑独立探针：健康判定不误伤、P1/P2/P3/P4 种子、
 * Blob 守恒失败整批不写、索引重链用户字段零改、回退幂等、导入不变量。
 * DB 通过 SelfHealDb 端口注入，全程无 IndexedDB。
 */
import { describe, expect, it } from 'vitest';
import { APP_CONFIG, FS_ROOT_ID } from '../src/config';
import type { FSTreeNode, LocalMod, UnifiedTreeHealMeta, UnifiedTreeMeta } from '../src/types/workspace';
import { findNode } from '../src/utils/fsTree';
import {
  buildFsRoot,
  collectBlobRefs,
  type MigrationDb,
} from '../src/utils/unifiedTreeMigration';
import {
  hasRealLibraryData,
  inspectLibrary,
  isImportPersistable,
  NEEDS_REIMPORT_NOTE,
  rollbackUnifiedTreeHeal,
  runUnifiedTreeSelfHeal,
  type SelfHealDb,
} from '../src/utils/unifiedTreeSelfHeal';

function fileNode(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    data,
    size: data ? data.size : 0,
  };
}
function dirNode(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function indexMod(
  id: string,
  sourcePath: string,
  extra: Partial<LocalMod> = {},
): LocalMod {
  return {
    id,
    role: 'mod',
    name: `${id} Mod`,
    author: 'author',
    version: '1.0.0',
    description: 'desc',
    manifest: {
      Name: `${id} Mod`, Author: 'author', Version: '1.0.0', Description: 'desc',
      UpdateKeys: ['Nexus:2400'], UniqueID: id,
    },
    updateKeys: ['Nexus:2400'],
    nexusModIds: [2400],
    fileTree: [],
    fileCount: 2,
    totalSize: 12,
    rootFolder: sourcePath.split('/').pop() ?? '',
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    note: `note-${id}`,
    originalName: `orig-${id}`,
    lastCheckedAt: '2024-02-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z',
    sourcePath,
    treeRootId: 'stale-root-id',
    ...extra,
  };
}
function seedMod(id: string, sourcePath: string, blobs: Blob[]): LocalMod {
  const [manifestBlob, configBlob] = blobs;
  return indexMod(id, sourcePath, {
    fileTree: [
      dirNode(`dir-${id}-0`, '前置', [
        dirNode(`dir-${id}-1`, 'Alpha', [
          fileNode(`file-${id}-manifest`, 'manifest.json', manifestBlob),
          fileNode(`file-${id}-config`, 'config.json', configBlob),
        ]),
      ]),
    ],
  });
}
/** 本次坏库：1 个空壳 FsRoot + 160 条空树索引（此处用 3 条等价复现）。 */
function brokenLibrary(indexes: LocalMod[]): LocalMod[] {
  return [buildFsRoot([], 'bad-import', null), ...indexes];
}

interface MemoryDb extends SelfHealDb {
  mods: LocalMod[];
  meta: Map<string, unknown>;
  writes: LocalMod[][];
  metaWrites: Array<[string, unknown]>;
}

function memoryDb(mods: LocalMod[], meta: Record<string, unknown> = {}): MemoryDb {
  const state: MemoryDb = {
    mods: [...mods],
    meta: new Map<string, unknown>(Object.entries(meta)),
    writes: [],
    metaWrites: [],
    rawGetAllMods: async () => [...state.mods],
    readMeta: async <T,>(key: string): Promise<T | undefined> => state.meta.get(key) as T | undefined,
    writeMeta: async (key: string, value: unknown): Promise<void> => {
      state.metaWrites.push([key, value]);
      if (value === null) {
        state.meta.delete(key);
      } else {
        state.meta.set(key, value);
      }
    },
    writeMods: async (next: LocalMod[]): Promise<void> => {
      state.writes.push([...next]);
      for (const mod of next) {
        const at = state.mods.findIndex((item) => item.id === mod.id);
        if (at >= 0) {
          state.mods[at] = mod;
        } else {
          state.mods.push(mod);
        }
      }
    },
  };
  return state;
}

function fsRootOf(db: MemoryDb): LocalMod | null {
  return db.mods.find((mod) => mod.id === FS_ROOT_ID || mod.role === 'fs-root') ?? null;
}

function allPaths(tree: FSTreeNode[], prefix = ''): string[] {
  const result: string[] = [];
  for (const node of tree) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    result.push(path);
    if (node.kind === 'dir') {
      result.push(...allPaths(node.children, path));
    }
  }
  return result;
}

describe('v67 健康判定：needsHeal 不误伤健康库', () => {
  it('真空库不判病：无真实数据、无 FsRoot 时 needsHeal=false', () => {
    const report = inspectLibrary([]);
    expect(report.hasRealData).toBe(false);
    expect(report.treeOk).toBe(false);
    expect(report.needsHeal).toBe(false);
    expect(report.availableSources).toEqual(['METADATA_ONLY']);
  });

  it('健康库：FsRoot 有树 + 索引 fileTree=[] + meta done，零重建', async () => {
    const blob = new Blob(['ok']);
    const root = buildFsRoot([
      dirNode('d-pre', '前置', [dirNode('d-alpha', 'Alpha', [fileNode('f-1', 'manifest.json', blob)])]),
    ], 'healthy');
    const mods = [root, indexMod('idx-1', '前置/Alpha', { treeRootId: 'd-alpha' })];
    const report = inspectLibrary(mods);
    expect(report.hasRealData).toBe(true);
    expect(report.treeOk).toBe(true);
    expect(report.needsHeal).toBe(false);
    expect(report.needsRelink).toBe(false);
    expect(hasRealLibraryData(mods)).toBe(true);

    const db = memoryDb(mods, { [APP_CONFIG.db.unifiedTreeMetaKey]: { status: 'done', schemaVersion: 7 } });
    const meta = await runUnifiedTreeSelfHeal(db);
    expect(meta.status).toBe('done');
    expect(db.writes).toHaveLength(0);
    expect(db.metaWrites).toHaveLength(0);
    expect(fsRootOf(db)?.fileTree).toEqual(root.fileTree);
  });

  it('本次坏库形态命中 needsHeal：空 FsRoot + 空树索引', () => {
    const mods = brokenLibrary([
      indexMod('i-1', '前置/Alpha'),
      indexMod('i-2', '功能/Beta'),
    ]);
    const report = inspectLibrary(mods);
    expect(report.hasRealData).toBe(true);
    expect(report.treeOk).toBe(false);
    expect(report.legacyTrees).toHaveLength(0);
    expect(report.needsHeal).toBe(true);
    expect(report.dataRecordCount).toBe(2);
    expect(report.fsRootTreeSize).toBe(0);
  });

  it('FsRoot 完全缺失但索引有非空旧树时走常规迁移，不算 needsHeal', () => {
    const legacy = seedMod('i-1', '前置/Alpha', [new Blob(['a']), new Blob(['b'])]);
    const report = inspectLibrary([legacy]);
    expect(report.needsHeal).toBe(false);
    expect(report.legacyTrees).toHaveLength(1);
    expect(report.availableSources).toContain('CURRENT_RECORDS');
  });
});

describe('v67 P1 自愈：快照重建、Blob 守恒、重链、独立 meta、可回退', () => {
  it('从 schema7 快照恢复完整分类树；原 done 不动；用户字段零改；安全快照只写一次', async () => {
    const manifestBlob = new Blob(['{"Name":"Alpha"}']);
    const configBlob = new Blob(['config']);
    const seed = seedMod('i-1', '前置/Alpha', [manifestBlob, configBlob]);
    const badIndexes = [indexMod('i-1', '前置/Alpha'), indexMod('i-2', '功能/Beta', { note: 'keep-me' })];
    const originalDone: UnifiedTreeMeta = {
      schemaVersion: 7, status: 'done', startedAt: 'a', finishedAt: 'b',
      scanned: 2, merged: 0, failed: 0, failedIds: [], importKey: 'bad-import',
    };
    const db = memoryDb(brokenLibrary(badIndexes), {
      [APP_CONFIG.db.unifiedTreeMetaKey]: originalDone,
      [APP_CONFIG.db.unifiedTreeSnapshotMetaKey]: {
        takenAt: '2024-01-01T00:00:00Z', schemaVersion: 7, mods: [seed],
      },
    });

    const meta = await runUnifiedTreeSelfHeal(db);
    expect(meta.status).toBe('done');
    expect(meta.source).toBe('UNIFIED_SNAPSHOT');
    expect(meta.needsReimport).toBeUndefined();
    expect(meta.relinked).toBeGreaterThan(0);

    const root = fsRootOf(db);
    expect(root).not.toBeNull();
    expect(allPaths(root!.fileTree)).toEqual(expect.arrayContaining([
      '前置', '前置/Alpha', '前置/Alpha/manifest.json', '前置/Alpha/config.json',
    ]));
    // Blob 按引用守恒：不复制字节。
    const outBlobs = collectBlobRefs([root!.fileTree]);
    expect(outBlobs.has(manifestBlob)).toBe(true);
    expect(outBlobs.has(configBlob)).toBe(true);

    // 索引重链：treeRootId 指向真实节点，其余字段 spread 原样。
    const reI1 = db.mods.find((mod) => mod.id === 'i-1')!;
    const reI2 = db.mods.find((mod) => mod.id === 'i-2')!;
    expect(findNode(root!.fileTree, reI1.treeRootId ?? '')?.name).toBe('Alpha');
    expect(reI1.note).toBe('note-i-1');
    expect(reI1.originalName).toBe('orig-i-1');
    expect(reI1.manifest?.UniqueID).toBe('i-1');
    expect(reI1.nexusModIds).toEqual([2400]);
    expect(reI2.note).toBe('keep-me');
    // 定位不到的 i-2 原样保留并记入 unresolvedIds。
    expect(db.mods).toHaveLength(3);
    expect(meta.unresolvedIds).toContain('i-2');

    // 原 done 标记不动；heal meta 独立写入；安全快照先写且不被覆盖。
    expect(db.meta.get(APP_CONFIG.db.unifiedTreeMetaKey)).toEqual(originalDone);
    const healMeta = db.meta.get(APP_CONFIG.db.unifiedTreeHealMetaKey) as UnifiedTreeHealMeta;
    expect(healMeta.status).toBe('done');
    const snap = db.meta.get(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey) as { mods: LocalMod[] };
    expect(snap.mods).toHaveLength(3);
    expect(snap.mods.find((mod) => mod.id === FS_ROOT_ID)?.fileTree).toEqual([]);
    const snapWrites = db.metaWrites.filter(([key]) => key === APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey);
    expect(snapWrites).toHaveLength(1);

    // 写后复检健康。
    expect(inspectLibrary(db.mods).needsHeal).toBe(false);
  });

  it('二次调用幂等：健康库零写入、不重建 nodeId', async () => {
    const blob = new Blob(['x']);
    const seed = seedMod('i-1', '前置/Alpha', [blob, new Blob(['y'])]);
    const db = memoryDb(brokenLibrary([indexMod('i-1', '前置/Alpha')]), {
      [APP_CONFIG.db.unifiedTreeSnapshotMetaKey]: { schemaVersion: 7, mods: [seed] },
    });
    await runUnifiedTreeSelfHeal(db);
    const treeBefore = fsRootOf(db)!.fileTree;
    const writesBefore = db.writes.length;
    const meta2 = await runUnifiedTreeSelfHeal(db);
    expect(meta2.status).toBe('done');
    expect(db.writes).toHaveLength(writesBefore);
    expect(fsRootOf(db)!.fileTree).toEqual(treeBefore);
  });

  it('P2：schema6 收敛快照经 normalizeLegacyTree 恢复', async () => {
    const seed = seedMod('i-1', '前置/Alpha', [new Blob(['1']), new Blob(['2'])]);
    const db = memoryDb(brokenLibrary([indexMod('i-1', '前置/Alpha')]), {
      [APP_CONFIG.db.convergenceSnapshotMetaKey]: { schemaVersion: 6, mods: [seed] },
    });
    const meta = await runUnifiedTreeSelfHeal(db);
    expect(meta.source).toBe('CONVERGENCE_SNAPSHOT');
    expect(allPaths(fsRootOf(db)!.fileTree)).toContain('前置/Alpha/manifest.json');
  });

  it('P3：当前残留非空树参与自愈（meta done 仍被突破）', async () => {
    const seed = seedMod('i-1', '前置/Alpha', [new Blob(['1']), new Blob(['2'])]);
    const db = memoryDb(brokenLibrary([seed]), {
      [APP_CONFIG.db.unifiedTreeMetaKey]: { schemaVersion: 7, status: 'done', failedIds: [] },
    });
    // inspectLibrary 判定 legacyTrees>0 时不算 needsHeal，但直接指定 report 时自愈仍可执行。
    const report = inspectLibrary(db.mods);
    report.needsHeal = true;
    const meta = await runUnifiedTreeSelfHeal(db, report);
    expect(meta.source).toBe('CURRENT_RECORDS');
    expect(fsRootOf(db)!.fileTree.length).toBeGreaterThan(0);
  });

  it('守恒失败：重复 nodeId 携带不同 Blob 时整批不写，heal meta=failed', async () => {
    const blobA = new Blob(['A']);
    const blobB = new Blob(['B']);
    const seed = seedMod('i-1', '前置/Alpha', [blobA, new Blob(['ok'])]);
    const conflicting = seedMod('i-1', '前置/Alpha', [blobB, new Blob(['ok2'])]);
    const db = memoryDb(brokenLibrary([conflicting]), {
      [APP_CONFIG.db.unifiedTreeSnapshotMetaKey]: { schemaVersion: 7, mods: [seed] },
    });
    const forced = inspectLibrary(db.mods);
    forced.needsHeal = true;
    const meta = await runUnifiedTreeSelfHeal(db, forced);
    expect(meta.status).toBe('failed');
    expect(meta.reason).toContain('守恒');
    expect(db.writes).toHaveLength(0);
    // 原记录原样保留，可重试。
    expect(fsRootOf(db)?.fileTree).toEqual([]);
    expect(db.meta.get(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey)).toBeDefined();
  });
});

describe('v67 P4 诚实兜底与回退', () => {
  it('无快照无字节：构造层级可见、文件为空的骨架并标注 needsReimport', async () => {
    const indexes = [
      indexMod('i-1', '前置/Alpha'),
      indexMod('i-2', '功能/Beta'),
      indexMod('i-3', '美化/Gamma'),
    ];
    const db = memoryDb(brokenLibrary(indexes));
    const report = inspectLibrary(db.mods);
    expect(report.needsHeal).toBe(true);
    expect(report.availableSources).toEqual(['METADATA_ONLY']);

    const meta = await runUnifiedTreeSelfHeal(db, report);
    expect(meta.status).toBe('done');
    expect(meta.source).toBe('METADATA_ONLY');
    expect(meta.needsReimport).toBe(true);
    const root = fsRootOf(db)!;
    expect(root.note).toBe(NEEDS_REIMPORT_NOTE);
    expect(root.degraded).toBe(true);
    expect(allPaths(root.fileTree)).toEqual(expect.arrayContaining([
      '前置', '前置/Alpha', '功能', '功能/Beta', '美化', '美化/Gamma',
    ]));
    // 占位文件无字节、size=0；不谎报恢复成功。
    let placeholderCount = 0;
    const walk = (nodes: FSTreeNode[]): void => {
      for (const node of nodes) {
        if (node.kind === 'file') {
          placeholderCount += 1;
          expect(node.data).toBeUndefined();
          expect(node.size).toBe(0);
        } else {
          walk(node.children);
        }
      }
    };
    walk(root.fileTree);
    expect(placeholderCount).toBe(3);
    // P4 不覆盖用户统计（仍显示原有 359MB 口径）。
    expect(db.mods.find((mod) => mod.id === 'i-1')?.totalSize).toBe(12);
    expect(inspectLibrary(db.mods).needsReimport).toBe(true);
  });

  it('回退幂等：只 put 快照中的 id，两次回退结果一致，heal meta 被清', async () => {
    const seed = seedMod('i-1', '前置/Alpha', [new Blob(['1']), new Blob(['2'])]);
    const bad = brokenLibrary([indexMod('i-1', '前置/Alpha')]);
    const db = memoryDb(bad, {
      [APP_CONFIG.db.unifiedTreeSnapshotMetaKey]: { schemaVersion: 7, mods: [seed] },
    });
    await runUnifiedTreeSelfHeal(db);
    const first = await rollbackUnifiedTreeHeal(db);
    const restored = fsRootOf(db)!;
    expect(first).toBe(bad.length);
    expect(restored.fileTree).toEqual([]);
    expect(db.meta.has(APP_CONFIG.db.unifiedTreeHealMetaKey)).toBe(false);
    const second = await rollbackUnifiedTreeHeal(db);
    expect(second).toBe(first);
    expect(fsRootOf(db)!.fileTree).toEqual([]);
    // 快照本身保留，可重复回退。
    expect(db.meta.get(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey)).toBeDefined();
  });

  it('无安全快照时回退返回 0 且不改任何记录', async () => {
    const mods = brokenLibrary([indexMod('i-1', '前置/Alpha')]);
    const db = memoryDb(mods);
    expect(await rollbackUnifiedTreeHeal(db)).toBe(0);
    expect(db.writes).toHaveLength(0);
  });
});

describe('v67 导入落库不变量', () => {
  it('indexMods 非空必须有非空 FsRoot；空库与无索引批次放行', () => {
    const root = buildFsRoot([dirNode('d', '前置')], 'k');
    expect(isImportPersistable(root, [indexMod('i', '前置/A')])).toBe(true);
    expect(isImportPersistable(buildFsRoot([], 'k'), [indexMod('i', '前置/A')])).toBe(false);
    expect(isImportPersistable(null, [indexMod('i', '前置/A')])).toBe(false);
    expect(isImportPersistable(null, [])).toBe(true);
    expect(isImportPersistable(buildFsRoot([], 'k'), undefined)).toBe(true);
  });
});

/** 保证 MigrationDb 端口形状与本测试注入对象保持兼容（编译期断言）。 */
const _migrationPortCompat: MigrationDb = memoryDb([]);
void _migrationPortCompat;
