// @vitest-environment node
/**
 * 【v61 紧急修复 → v62根治】本地库读取链路韧性 + 一次性收敛迁移测试：
 * 读取期零迁移 / 写前快照 / 收敛幂等 / 脏数据零丢失 / 失败保留原记录可重试 / 大库性能 /
 * 单条脏数据不 abort 整库 / 可回退。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod, TreeConvergenceMeta, TreeConvergenceSnapshot } from '../src/types/workspace';
import { containsNodeId, findNode } from '../src/utils/fsTree';
import { normalizeLocalMod } from '../src/utils/normalizeLocalMod';
import {
  convergeSourcePath,
  deriveMaterializePath,
  splitSourceSegments,
  wrapSegments,
} from '../src/utils/sourcePathMaterialize';
import { APP_CONFIG } from '../src/config';
import {
  clearAll,
  ensureTreeConvergence,
  loadAllMods,
  loadMeta,
  openDB,
  rollbackTreeConvergence,
  saveMeta,
  SCHEMA_VERSION,
} from '../src/services/dbService';

function file(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], ...(data ? { data } : {}), size: 1 };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeRaw(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, name: id, author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: 'root', source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}
function rawPut(value: unknown): Promise<void> {
  return openDB().then(
    (db) => new Promise<void>((resolve, reject) => {
      const tx = db.transaction('mods', 'readwrite');
      tx.objectStore('mods').put(value as never);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    }),
  );
}
function rawGet(id: string): Promise<Record<string, unknown> | undefined> {
  return openDB().then(
    (db) => new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
      const req = db.transaction('mods', 'readonly').objectStore('mods').get(id);
      req.onsuccess = () => resolve(req.result as Record<string, unknown> | undefined);
      req.onerror = () => reject(req.error);
    }),
  );
}

beforeEach(async () => {
  await clearAll(true);
});

describe('v62根治/T01-D · 读取期零迁移', () => {
  it('单次 mat 包覆的历史记录：读取结果不新增父链、磁盘原样保留（可回退）', async () => {
    const raw = makeRaw('legacy', {
      sourcePath: 'CP/Mod/',
      fileTree: wrapSegments(['CP', 'Mod'], [file('f', 'old.txt')], 'v61:legacy'),
    });
    await rawPut(raw);

    const loaded = await loadAllMods();
    expect(loaded).toHaveLength(1);
    // 读取期零迁移：顶层仍是 CP，没有第二次包父链。
    expect(loaded[0].fileTree[0].name).toBe('CP');
    expect(loaded[0].fileTree[0].children[0].children[0].nodeId).toBe('f');
    // 无结构变化 → 不写回 mods，磁盘记录保持原始（缺 sourcePathMaterialized）。
    const disk = await rawGet('legacy');
    expect(disk?.sourcePathMaterialized).toBeUndefined();
    expect(Array.isArray(disk?.fileTree)).toBe(true);
  });

  it('两次读取得到同样的快照，重复启动不重复包父链', async () => {
    await rawPut(makeRaw('rw', {
      sourcePath: 'CP/Mod/',
      fileTree: wrapSegments(['CP', 'Mod'], [file('f', 'x.txt')], 'v61:rw'),
    }));
    const first = await loadAllMods();
    const second = await loadAllMods();
    expect(first).toEqual(second);
    expect(first[0].fileTree[0].children[0].children[0].nodeId).toBe('f');
  });
});

describe('v62根治/T01-E · 一次性收敛（写前快照 / 单条失败保留 / 幂等）', () => {
  it('冗余包覆被收敛：写前快照保存原始记录，磁盘只写变化记录，meta 标记完成', async () => {
    const blob = new Blob(['keep-me']);
    const atom = [file('fg', 'g.txt', blob)];
    await rawPut(makeRaw('dup', {
      sourcePath: '前置/ModA/',
      fileTree: wrapSegments(['前置', 'ModA'], [dir('d-real-modA', 'ModA', atom)], 'v61:dup'),
    }));

    const loaded = await loadAllMods();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].fileTree[0].children[0].nodeId).toBe('d-real-modA');
    expect(findNode(loaded[0].fileTree, 'fg')?.data).toBeInstanceOf(Blob);

    // 快照在任何写库之前落 meta，保存原始 fileTree（Blob 结构化克隆，未 JSON 化）。
    const snapshot = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    expect(snapshot?.schemaVersion).toBe(SCHEMA_VERSION);
    expect(snapshot?.mods).toHaveLength(1);
    expect(snapshot?.mods[0].fileTree[0].nodeId).toBe('v61:dup::mat::前置');

    const meta = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    expect(meta).toMatchObject({ schemaVersion: SCHEMA_VERSION, status: 'done', scanned: 1, converged: 1, failed: 0 });

    // 磁盘记录确实被收敛（仅此一条变化）。
    const disk = await rawGet('dup');
    const diskTree = (disk?.fileTree ?? []) as FSTreeNode[];
    expect(diskTree[0].children[0].nodeId).toBe('d-real-modA');
  });

  it('幂等：第二次 ensureTreeConvergence 直接跳过，结构零变化', async () => {
    await rawPut(makeRaw('idem', {
      sourcePath: '前置/ModA/',
      fileTree: wrapSegments(['前置', 'ModA'], [dir('d-real', 'ModA', [file('f', 'x.txt')])], 'v61:idem'),
    }));
    const first = await loadAllMods();
    const metaOnce = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    await ensureTreeConvergence();
    const second = await loadAllMods();
    const metaTwice = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    expect(second).toEqual(first);
    expect(metaTwice).toEqual(metaOnce);
  });

  it('回退：从快照原样 put 回原始记录，不 clear、不删除其它数据', async () => {
    await rawPut(makeRaw('a', {
      sourcePath: '前置/ModA/',
      fileTree: wrapSegments(['前置', 'ModA'], [dir('d-real', 'ModA', [file('f', 'x.txt')])], 'v61:a'),
    }));
    await rawPut(makeRaw('b', { fileTree: [file('fb', 'b.txt')] }));
    await loadAllMods();
    const restored = await rollbackTreeConvergence();
    expect(restored).toBe(2);
    const a = await rawGet('a');
    expect(a?.fileTree[0].nodeId).toBe('v61:a::mat::前置');
    const b = await rawGet('b');
    expect(b).toBeDefined();
    expect(await loadMeta(APP_CONFIG.db.convergenceMetaKey)).toBeNull();
  });

  it('失败重试不覆盖首次快照（回退依据始终是迁移前原始数据）', async () => {
    const firstSnapshot: TreeConvergenceSnapshot = {
      takenAt: '2024-01-01T00:00:00Z',
      schemaVersion: SCHEMA_VERSION,
      mods: [makeRaw('original', { fileTree: [file('f-original', 'original.txt')] }) as LocalMod],
    };
    await saveMeta(APP_CONFIG.db.convergenceSnapshotMetaKey, firstSnapshot);
    await saveMeta(APP_CONFIG.db.convergenceMetaKey, {
      schemaVersion: SCHEMA_VERSION,
      status: 'failed',
      startedAt: '2024-01-01T00:00:00Z',
      finishedAt: '2024-01-01T00:00:01Z',
      scanned: 1,
      converged: 0,
      failed: 1,
      failedIds: ['original'],
    } satisfies TreeConvergenceMeta);
    await rawPut(makeRaw('original', { fileTree: [file('f-new', 'new.txt')] }));

    await ensureTreeConvergence();
    const kept = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    expect(kept?.takenAt).toBe('2024-01-01T00:00:00Z');
    expect(kept?.mods).toHaveLength(1);
    expect((kept?.mods[0].fileTree[0] as FSTreeNode).nodeId).toBe('f-original');
  });

  it('混合脏库全量读取不 reject、条目一条不少、Blob 内容完整可达', async () => {
    await rawPut(makeRaw('good', { fileTree: [file('fg', 'g.txt', new Blob(['keep-me']))] }));
    await rawPut(makeRaw('legacy', {
      sourcePath: 'CP/Mod/',
      fileTree: [{ nodeId: null, name: 'old.txt', kind: 'file', children: [], size: 1 }],
    }));
    await rawPut(makeRaw('dirty-path', { sourcePath: 'a'.repeat(5000), fileTree: [file('fd', 'd.txt')] }));

    const mods = await loadAllMods();
    expect(mods).toHaveLength(3);
    const byId = new Map(mods.map((mod) => [mod.id, mod]));
    const goodBlob = findNode(byId.get('good')!.fileTree, 'fg')?.data as Blob | undefined;
    expect(goodBlob).toBeInstanceOf(Blob);
    expect(await goodBlob!.text()).toBe('keep-me');
    expect(byId.get('legacy')?.fileTree.length).toBeGreaterThan(0);
    expect(findNode(byId.get('dirty-path')!.fileTree, 'fd')).not.toBeNull();
  });

  it('大库性能：1000 根 × 30 文件，收敛/读取一次 O(N) 在合理时限内完成且不丢节点', async () => {
    const roots: FSTreeNode[] = [];
    for (let r = 0; r < 1000; r += 1) {
      const files: FSTreeNode[] = [];
      for (let f = 0; f < 30; f += 1) {
        files.push(file(`f${r}-${f}`, `f${f}.txt`));
      }
      roots.push(dir(`r${r}`, `folder${r}`, files));
    }
    await rawPut(makeRaw('big', { sourcePath: 'CP/Big/', fileTree: roots }));
    const t0 = Date.now();
    const mods = await loadAllMods();
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(5000);
    expect(mods[0].fileTree).toHaveLength(1000);
    expect(mods[0].fileTree[0].nodeId).toBe('r0');
    expect(findNode(mods[0].fileTree, 'f999-29')).not.toBeNull();
  }, 15000);
});

describe('v62根治/T01-F · 签名原语复用（历史口径不回归）', () => {
  it('旧哨兵 nodeId=null→"" 读取不抛错、不丢条目', () => {
    const normalized = normalizeLocalMod(makeRaw('legacy', {
      sourcePath: 'CP/Mod/',
      fileTree: [{ nodeId: null, name: 'manifest.json', kind: 'file', children: [], size: 1 }],
    }));
    expect(normalized.fileTree[0].nodeId).toBe('');
    expect(deriveMaterializePath(normalized)).toBe('CP/Mod');
    expect(splitSourceSegments('__root__/')).toEqual([]);
  });

  it('原子节点可达性守卫：收敛后所有原 nodeId 与 Blob 均可达', () => {
    const blob = new Blob(['payload']);
    const atom = [dir('d1', 'x', [file('f1', 'a.txt', blob)]), file('f2', 'b.txt', blob)];
    const raw = makeRaw('integrity', {
      sourcePath: 'A/B/',
      fileTree: wrapSegments(['A', 'B'], atom, 'v61:integrity'),
    });
    const normalized = normalizeLocalMod(raw);
    const converged = convergeSourcePath(normalized);
    for (const id of ['d1', 'f1', 'f2']) {
      expect(containsNodeId(converged.fileTree, id)).toBe(true);
    }
    expect(findNode(converged.fileTree, 'f1')?.data).toBe(blob);
    expect(findNode(converged.fileTree, 'f2')?.data).toBe(blob);
  });
});
