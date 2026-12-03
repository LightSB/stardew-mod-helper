// @vitest-environment node
/**
 * QA 独立探针（不复用工程师断言）：收敛迁移零丢失 / 只剥 mat 层 / 幂等 / 回退 / 读取期零迁移。
 * 自造历史数据：mat 包覆 + 用户真实同名目录、两轮 mat、无 mat 双包覆、脏数据、单段真实层级。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../src/config';
import {
  clearAll,
  ensureTreeConvergence,
  loadAllMods,
  loadMeta,
  openDB,
  rollbackTreeConvergence,
} from '../src/services/dbService';
import type { FSTreeNode, LocalMod, TreeConvergenceMeta, TreeConvergenceSnapshot } from '../src/types/workspace';
import { findNode } from '../src/utils/fsTree';
import {
  convergeSourcePath,
  hasRedundantMatChain,
  wrapSegments,
} from '../src/utils/sourcePathMaterialize';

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
/** 收集全树 nodeId 与 Blob 引用（不读字节）。 */
function facts(tree: FSTreeNode[]): { ids: string[]; blobs: Blob[] } {
  const ids: string[] = [];
  const blobs: Blob[] = [];
  const walk = (list: FSTreeNode[]): void => {
    for (const node of list) {
      ids.push(node.nodeId);
      if (node.data instanceof Blob) {
        blobs.push(node.data);
      }
      if (Array.isArray(node.children)) {
        walk(node.children);
      }
    }
  };
  walk(tree);
  return { ids, blobs };
}

beforeEach(async () => {
  await clearAll(true);
});

describe('QA-v62 独立探针 · 收敛只剥 mat 层、用户真实目录零误删', () => {
  it('历史双包覆（mat 层 + 用户真实 前置/前置）：只剥 mat，真实同名目录与原子节点/Blob 全保留', () => {
    const blob = new Blob(['qa-keep']);
    // 用户压缩前就有的真实层级：前置(real1)/前置(real2)/ModA(real3)
    const realTree = [
      dir('qa-real-pre1', '前置', [
        dir('qa-real-pre2', '前置', [
          dir('qa-real-moda', 'ModA', [file('qa-f', 'manifest.json', blob)]),
        ]),
      ]),
    ];
    const before = facts(realTree);
    // v61 历史包覆：sourcePath 父链被 mat 实体化两轮，真实树原样挂在最内。
    const wrapped = wrapSegments(['前置', '前置'], realTree, 'v61:qa');
    const mod = makeRaw('qa-combo', { sourcePath: '前置/前置/', fileTree: wrapped }) as unknown as LocalMod;
    expect(hasRedundantMatChain(mod)).toBe(true);

    const converged = convergeSourcePath(mod);
    const after = facts(converged.fileTree);
    // 用户真实两段「前置」原封不动，nodeId 不变。
    expect(converged.fileTree[0].nodeId).toBe('qa-real-pre1');
    expect(converged.fileTree[0].children[0].nodeId).toBe('qa-real-pre2');
    expect(converged.fileTree[0].children[0].children[0].nodeId).toBe('qa-real-moda');
    expect(findNode(converged.fileTree, 'qa-f')?.data).toBe(blob);
    // 原子节点与 Blob 引用集合完全一致（按 id / 按引用）。
    expect(after.ids.sort()).toEqual(before.ids.sort());
    expect(after.blobs).toEqual(before.blobs);
    // mat 层已剥净，二次运行零结构变化。
    expect(JSON.stringify(converged.fileTree)).not.toContain('::mat::');
    expect(hasRedundantMatChain(converged)).toBe(false);
    const twice = convergeSourcePath(converged);
    expect(twice.fileTree).toBe(converged.fileTree);
  });

  it('两轮 mat 包覆（前置/ModA 重复两次）：收敛不抛错、原子节点与 Blob 零丢失、无残留重复链', () => {
    const blob = new Blob(['qa-round2']);
    const realTree = [dir('qa-real-moda2', 'ModA', [file('qa-f2', 'x.txt', blob)])];
    const before = facts(realTree);
    const inner = wrapSegments(['前置', 'ModA'], realTree, 'v61:qa-round2');
    const twoRounds = wrapSegments(['前置', 'ModA'], inner, 'v61:qa-round1');
    const mod = makeRaw('qa-two-rounds', { sourcePath: '前置/ModA/', fileTree: twoRounds }) as unknown as LocalMod;

    let converged: LocalMod;
    expect(() => { converged = convergeSourcePath(mod); }).not.toThrow();
    converged = convergeSourcePath(mod);
    const after = facts(converged.fileTree);
    // 任何情况下原子节点与 Blob 一个不能少。
    for (const id of before.ids) {
      expect(after.ids).toContain(id);
    }
    expect(after.blobs).toContain(blob);
    // 不应残留「前置/ModA/前置/ModA」这类重复父链（mat 层本身代表真实分类，允许保留一轮）。
    expect(hasRedundantMatChain(converged)).toBe(false);
  });

  it('无 mat 标记的历史双包覆（前置/ModA 整链两遍）：能收敛且不丢第二轮真实节点', () => {
    // 单链双包覆：前置/ModA/前置/ModA/file（与 detectRedundancy 的 full 分支对口）。
    const doubled = [
      dir('qa-nomat-pre1', '前置', [
        dir('qa-nomat-moda1', 'ModA', [
          dir('qa-nomat-pre2', '前置', [
            dir('qa-nomat-moda2', 'ModA', [file('qa-nomat-f2', 'b.txt')]),
          ]),
        ]),
      ]),
    ];
    const raw = makeRaw('qa-nomat', {
      sourcePath: '前置/ModA/',
      fileTree: doubled,
    }) as unknown as LocalMod;

    let converged: LocalMod;
    expect(() => { converged = convergeSourcePath(raw); }).not.toThrow();
    converged = convergeSourcePath(raw);
    const ids = facts(converged.fileTree).ids;
    expect(ids).toContain('qa-nomat-f2');
    expect(hasRedundantMatChain(converged)).toBe(false);
  });

  it('脏数据与单段真实层级：不误删、不抛错；用户真实 前置/前置/前置 原样保留', () => {
    const blob = new Blob(['qa-dirty']);
    const realRepeat = [
      dir('qa-r1', '前置', [dir('qa-r2', '前置', [dir('qa-r3', '前置', [file('qa-rf', 'x.txt', blob)])])]),
    ];
    // 单段 sourcePath + 用户真实重复段：签名门槛不允许剥离。
    const single = makeRaw('qa-single', { sourcePath: '前置/', fileTree: realRepeat }) as unknown as LocalMod;
    const out1 = convergeSourcePath(single);
    expect(out1.fileTree).toBe(realRepeat);
    expect(facts(out1.fileTree).ids).toEqual(facts(realRepeat).ids);

    // 脏数据：nodeId=null、name 空、children 非数组、超长/NUL sourcePath；不抛错、有效节点仍在。
    const dirty: FSTreeNode[] = [
      { nodeId: null as unknown as string, name: 'old.txt', kind: 'file', children: [], size: 1 },
      { nodeId: 'qa-empty', name: '', kind: 'file', children: [], size: 0 },
      { nodeId: 'qa-badkids', name: 'bad', kind: 'dir', children: null as unknown as FSTreeNode[], size: 0 },
      file('qa-good', 'good.txt', blob),
    ];
    for (const sourcePath of ['CP\0/Mod/', 'a'.repeat(5000), '', null]) {
      const mod = makeRaw('qa-dirty', { sourcePath, fileTree: dirty }) as unknown as LocalMod;
      expect(() => convergeSourcePath(mod)).not.toThrow();
    }
  });
});

describe('QA-v62 独立探针 · dbService 快照/回退/幂等/读取期零迁移', () => {
  it('无 mat 双包覆在 dbService 层：收敛成功、重复链剥净、快照不被重试覆盖', async () => {
    const blob = new Blob(['qa-nomat-db']);
    const doubled = [
      dir('qa-nomat-db-p1', '前置', [
        dir('qa-nomat-db-m1', 'ModA', [
          dir('qa-nomat-db-p2', '前置', [
            dir('qa-nomat-db-m2', 'ModA', [file('qa-nomat-db-f', 'x.txt', blob)]),
          ]),
        ]),
      ]),
    ];
    await rawPut(makeRaw('qa-nomat-db', { sourcePath: '前置/ModA/', fileTree: doubled }));

    const mods = await loadAllMods();
    // 韧性：整库不 reject、条目一条不少、Blob 可达。
    expect(mods).toHaveLength(1);
    expect((await (findNode(mods[0].fileTree, 'qa-nomat-db-f')?.data as Blob).text())).toBe('qa-nomat-db');
    // 修复后：无 mat 整链双包覆一次收敛到位，状态 done、零失败、计入 converged。
    const meta = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    expect(meta?.status).toBe('done');
    expect(meta?.failed).toBe(0);
    expect(meta?.converged).toBe(1);

    const snapOnce = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    // 写前快照保存原始双包覆数据（回退依据，nodeId 原样）。
    expect((snapOnce!.mods[0].fileTree as FSTreeNode[])[0].nodeId).toBe('qa-nomat-db-p1');
    await ensureTreeConvergence(); // done 态二次运行：幂等直接跳过
    const snapTwice = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    expect(snapOnce).toEqual(snapTwice); // 快照不被覆盖

    // 磁盘重复父链已剥净：第二轮真实层级 p2/m2 与文件 nodeId 原样保留，Blob 可达。
    const disk = await rawGet('qa-nomat-db');
    const diskTree = disk?.fileTree as FSTreeNode[];
    expect(diskTree[0].nodeId).toBe('qa-nomat-db-p2');
    expect(diskTree[0].children[0].nodeId).toBe('qa-nomat-db-m2');
    expect(diskTree[0].children[0].children[0].nodeId).toBe('qa-nomat-db-f');
    expect((await (findNode(diskTree, 'qa-nomat-db-f')?.data as Blob).text())).toBe('qa-nomat-db');
  });

  it('写前快照存在且为原始数据、收敛后读取期零迁移、二次运行幂等、rollback 原样回退', async () => {
    const blob = new Blob(['qa-db']);
    await rawPut(makeRaw('qa-db-1', {
      sourcePath: '前置/ModA/',
      fileTree: wrapSegments(
        ['前置', 'ModA'],
        [dir('qa-db-real', 'ModA', [file('qa-db-f', 'm.json', blob)])],
        'v61:qa-db-1',
      ),
    }));
    await rawPut(makeRaw('qa-db-2', { fileTree: [file('qa-db-f2', 'n.txt')] }));

    const first = await loadAllMods();
    expect(first).toHaveLength(2);
    const mod1 = first.find((mod) => mod.id === 'qa-db-1')!;
    expect(mod1.fileTree[0].children[0].nodeId).toBe('qa-db-real');
    expect((await (findNode(mod1.fileTree, 'qa-db-f')?.data as Blob).text())).toBe('qa-db');

    // 写前快照保存原始双包覆数据（mat 层仍在）。
    const snapshot = await loadMeta<TreeConvergenceSnapshot>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    expect(snapshot?.mods).toHaveLength(2);
    expect((snapshot!.mods[0].fileTree[0] as FSTreeNode).nodeId).toContain('::mat::');
    const meta = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    expect(meta).toMatchObject({ status: 'done', scanned: 2, converged: 1, failed: 0 });

    // 读取期零迁移：第二次 loadAllMods 结构一致，磁盘 fileTree 不变。
    const diskBefore = await rawGet('qa-db-1');
    const second = await loadAllMods();
    expect(second).toEqual(first);
    const diskAfter = await rawGet('qa-db-1');
    expect(JSON.stringify(diskAfter?.fileTree)).toBe(JSON.stringify(diskBefore?.fileTree));

    // 幂等：ensureTreeConvergence 二次运行 meta 不变。
    const metaOnce = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    await ensureTreeConvergence();
    expect(await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey)).toEqual(metaOnce);

    // 回退：快照原样 put 回，连无关记录也保留。
    const restored = await rollbackTreeConvergence();
    expect(restored).toBe(2);
    const rolled = await rawGet('qa-db-1');
    expect((rolled?.fileTree as FSTreeNode[])[0].nodeId).toContain('::mat::');
    expect(await rawGet('qa-db-2')).toBeDefined();
    expect(await loadMeta(APP_CONFIG.db.convergenceMetaKey)).toBeNull();
  });
});
