// @vitest-environment node
/**
 * 【v61 紧急修复 · P0】本地库读取链路韧性测试：
 * 数据零丢失 / 脏数据迁移 / 幂等 / 大库性能 / normalize 单条异常不 abort 整库。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  containsNodeId,
  findNode,
} from '../src/utils/fsTree';
import { normalizeLocalMod } from '../src/utils/normalizeLocalMod';
import {
  deriveMaterializePath,
  isMaterialized,
  materializeSourcePath,
  splitSourceSegments,
} from '../src/utils/sourcePathMaterialize';
import {
  clearAll,
  loadAllMods,
  openDB,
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

beforeEach(async () => {
  await clearAll(true);
});

describe('v61 修复 A · 旧哨兵 / 脏数据迁移零丢失', () => {
  it('旧哨兵 nodeId=null→"" 不再触发实体化校验失败，且幂等打标', () => {
    const raw = makeRaw('legacy', {
      sourcePath: 'CP/Mod/',
      fileTree: [{ nodeId: null, name: 'manifest.json', kind: 'file', children: [], size: 1 }],
    });
    const normalized = normalizeLocalMod(raw);
    expect(normalized.fileTree[0].nodeId).toBe('');

    // 修复前此处抛「实体化校验失败」，导致每次启动重复全量遍历且永远迁移失败。
    const migrated = materializeSourcePath(normalized);
    expect(migrated.sourcePathMaterialized).toBe(true);
    expect(migrated.fileTree[0].name).toBe('CP');
    // 原节点原样保留（nodeId 仍为空字符串），数据零丢失。
    const leaf = findNode(migrated.fileTree, '');
    expect(leaf).not.toBeNull();
    expect(leaf?.name).toBe('manifest.json');
  });

  it('__archive__ / @root / 缺 sourcePath / 重复段混合脏数据不抛错、不丢条目', () => {
    const mods = [
      makeRaw('a', { sourcePath: '__root__/', fileTree: [file('f1', 'a.txt')] }),
      makeRaw('b', { sourcePath: '@root/sub/', fileTree: [file('f2', 'b.txt')] }),
      makeRaw('c', { fileTree: [file('', 'orphan.txt')] }),
      makeRaw('d', { sourcePath: '前置/前置/', fileTree: [file('f4', 'd.txt')] }),
    ];
    for (const raw of mods) {
      const migrated = materializeSourcePath(normalizeLocalMod(raw));
      expect(migrated).toBeTypeOf('object');
      expect(migrated.sourcePathMaterialized).toBe(true);
    }
    const d = materializeSourcePath(normalizeLocalMod(mods[3]));
    expect(d.fileTree[0].name).toBe('前置');
    expect(d.fileTree[0].children[0].name).toBe('前置');
    expect(deriveMaterializePath(normalizeLocalMod(mods[1]))).toBe('@root/sub');
    expect(splitSourceSegments('__root__/')).toEqual([]);
  });

  it('Blob 引用与所有原 nodeId 在实体化后完全可达（零丢失）', () => {
    const blob = new Blob(['payload']);
    const raw = makeRaw('integrity', {
      sourcePath: 'A/B/C/',
      fileTree: [dir('d1', 'x', [file('f1', 'a.txt', blob)]), file('f2', 'b.txt', blob)],
    });
    const migrated = materializeSourcePath(normalizeLocalMod(raw));
    for (const id of ['d1', 'f1', 'f2']) {
      expect(containsNodeId(migrated.fileTree, id)).toBe(true);
    }
    expect(findNode(migrated.fileTree, 'f1')?.data).toBe(blob);
    expect(findNode(migrated.fileTree, 'f2')?.data).toBe(blob);
  });
});

describe('v61 修复 B · 幂等', () => {
  it('迁移两次结果稳定，二次为纯跳过', () => {
    const raw = makeRaw('idem', { sourcePath: 'CP/Mod/', fileTree: [file('f', 'x.txt')] });
    const once = materializeSourcePath(normalizeLocalMod(raw));
    const twice = materializeSourcePath(once);
    expect(twice).toEqual(once);
    expect(isMaterialized(once)).toBe(true);
    expect(isMaterialized(twice)).toBe(true);
  });

  it('两次独立从原始记录迁移 nodeId 完全一致（DB 等价快照）', () => {
    const build = (): LocalMod => materializeSourcePath(normalizeLocalMod(
      makeRaw('stable', { sourcePath: 'A/B/', fileTree: [file('f-root', 'm.json')] }),
    ));
    expect(build().fileTree).toEqual(build().fileTree);
  });
});

describe('v61 修复 C · 大库性能（消除每根节点全树 DFS）', () => {
  it('1000 根节点 × 30 文件：一次实体化在合理时限内完成且不丢节点', () => {
    const roots: FSTreeNode[] = [];
    for (let r = 0; r < 1000; r += 1) {
      const files: FSTreeNode[] = [];
      for (let f = 0; f < 30; f += 1) {
        files.push(file(`f${r}-${f}`, `f${f}.txt`));
      }
      roots.push(dir(`r${r}`, `folder${r}`, files));
    }
    const mod = normalizeLocalMod(makeRaw('big', { sourcePath: 'CP/Big/', fileTree: roots }));
    const t0 = Date.now();
    const migrated = materializeSourcePath(mod);
    const elapsed = Date.now() - t0;
    // 旧版 O(节点数 × 根数) ≈ 3 万 × 1000 = 3000 万次递归访问；新版单次 O(N)。
    expect(elapsed).toBeLessThan(3000);
    expect(migrated.fileTree[0].name).toBe('CP');
    expect(findNode(migrated.fileTree, 'r999')?.children).toHaveLength(30);
    expect(findNode(migrated.fileTree, 'f999-29')).not.toBeNull();
  }, 15000);
});

describe('v61 修复 D · 读取链路数据零丢失', () => {
  it('混合脏库全量读取不 reject、条目一条不少、Blob 引用保留', async () => {
    const blob = new Blob(['keep-me']);
    await rawPut(makeRaw('good', { fileTree: [file('fg', 'g.txt', blob)] }));
    await rawPut(makeRaw('legacy', {
      sourcePath: 'CP/Mod/',
      fileTree: [{ nodeId: null, name: 'old.txt', kind: 'file', children: [], size: 1 }],
    }));
    await rawPut(makeRaw('dirty-path', { sourcePath: 'a'.repeat(5000), fileTree: [file('fd', 'd.txt')] }));

    const mods = await loadAllMods();
    expect(mods).toHaveLength(3);
    const byId = new Map(mods.map((m) => [m.id, m]));
    // fake-indexeddb 对 Blob 做结构化克隆，引用身份会变：改为校验内容仍完整可达。
    const goodBlob = findNode(byId.get('good')!.fileTree, 'fg')?.data as Blob | undefined;
    expect(goodBlob).toBeInstanceOf(Blob);
    expect(await goodBlob!.text()).toBe('keep-me');
    expect(byId.get('legacy')?.fileTree.length).toBeGreaterThan(0);
    expect(findNode(byId.get('dirty-path')!.fileTree, 'fd')).not.toBeNull();
  });

  it('读取过程不写库：两次读取得到同样的幂等快照，磁盘原始数据不被覆盖', async () => {
    await rawPut(makeRaw('rw', { sourcePath: 'CP/Mod/', fileTree: [file('f', 'x.txt')] }));
    const first = await loadAllMods();
    const second = await loadAllMods();
    expect(first).toEqual(second);
    // 磁盘记录仍是原始记录（未带 sourcePathMaterialized），保证可回退。
    const db = await openDB();
    const raw = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
      const req = db.transaction('mods', 'readonly').objectStore('mods').get('rw');
      req.onsuccess = () => resolve(req.result as Record<string, unknown> | undefined);
      req.onerror = () => reject(req.error);
    });
    expect(raw?.sourcePathMaterialized).toBeUndefined();
  });
});
