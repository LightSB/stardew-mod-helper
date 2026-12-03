// @vitest-environment node
/**
 * QA 严过关 · Round 2 独立回归探针（不复用工程师断言）。
 * 独立构造两类历史数据 + 极端形状 + DB 幂等 + 循环上限，验证收敛与数据安全。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../src/config';
import {
  clearAll,
  loadAllMods,
  loadMeta,
  openDB,
  saveMeta,
} from '../src/services/dbService';
import type { FSTreeNode, LocalMod, TreeConvergenceMeta } from '../src/types/workspace';
import {
  convergeSourcePath,
  hasRedundantMatChain,
  wrapSegments,
} from '../src/utils/sourcePathMaterialize';

function F(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], ...(data ? { data } : {}), size: 1 } as FSTreeNode;
}
function D(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 } as FSTreeNode;
}
function R(id: string, ov: Record<string, unknown> = {}): LocalMod {
  return {
    id, name: id, author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: 'root', source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...ov,
  } as unknown as LocalMod;
}
function put(value: unknown): Promise<void> {
  return openDB().then((db) => new Promise<void>((res, rej) => {
    const tx = db.transaction('mods', 'readwrite');
    tx.objectStore('mods').put(value as never);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  }));
}
function getOne(id: string): Promise<Record<string, unknown> | undefined> {
  return openDB().then((db) => new Promise<Record<string, unknown> | undefined>((res, rej) => {
    const rq = db.transaction('mods', 'readonly').objectStore('mods').get(id);
    rq.onsuccess = () => res(rq.result as Record<string, unknown> | undefined);
    rq.onerror = () => rej(rq.error);
  }));
}
/** 独立地走顶层单子 dir 链，取 name 序列（不依赖被测模块的 leadingDirChain）。 */
function topChainNames(tree: FSTreeNode[]): string[] {
  const names: string[] = [];
  let level = tree;
  while (level.length === 1 && level[0] && level[0].kind === 'dir' && level[0].name.length > 0) {
    names.push(level[0].name);
    level = Array.isArray(level[0].children) ? level[0].children : [];
  }
  return names;
}
/** 独立重复链检测：name 序列中出现"两段连续完整 sourcePath"。 */
function dupChain(tree: FSTreeNode[], segs: string[]): boolean {
  const ns = topChainNames(tree);
  const len = segs.length;
  for (let i = 0; i + 2 * len <= ns.length; i += 1) {
    let same = true;
    for (let k = 0; k < len; k += 1) {
      if (ns[i + k] !== segs[k] || ns[i + len + k] !== segs[k]) {
        same = false;
        break;
      }
    }
    if (same) {
      return true;
    }
  }
  return false;
}
function findId(tree: FSTreeNode[], id: string): FSTreeNode | undefined {
  for (const node of tree) {
    if (node.nodeId === id) {
      return node;
    }
    const found = Array.isArray(node.children) ? findId(node.children, id) : undefined;
    if (found) {
      return found;
    }
  }
  return undefined;
}
function collectBlobs(tree: FSTreeNode[]): Set<object> {
  const set = new Set<object>();
  const walk = (list: FSTreeNode[]): void => {
    for (const node of list) {
      if (node.data !== undefined && node.data !== null && typeof node.data === 'object') {
        set.add(node.data as object);
      }
      if (Array.isArray(node.children)) {
        walk(node.children);
      }
    }
  };
  walk(tree);
  return set;
}

beforeEach(async () => {
  await clearAll(true);
});

describe('YAN-R2 · 两类历史数据收敛（核心）', () => {
  it('两轮 mat 包覆：循环剥离到单份层级、幂等、Blob 零丢失', () => {
    const blob = new Blob(['yan-r2']);
    const realTree = [D('yan-real', 'ModA', [F('yan-f', 'm.json', blob)])];
    const inner = wrapSegments(['前置', 'ModA'], realTree, 'yan:r2');
    const twoRounds = wrapSegments(['前置', 'ModA'], inner, 'yan:r1');
    const mod = R('yan-two', { sourcePath: '前置/ModA/', fileTree: twoRounds });
    const beforeBlobs = collectBlobs(twoRounds);

    let out!: LocalMod;
    expect(() => { out = convergeSourcePath(mod); }).not.toThrow();
    // 单份层级：name 链恰为 前置/ModA，无重复父链
    expect(topChainNames(out.fileTree)).toEqual(['前置', 'ModA']);
    expect(dupChain(out.fileTree, ['前置', 'ModA'])).toBe(false);
    expect(hasRedundantMatChain(out)).toBe(false);
    // 幂等：二次运行 fileTree 引用不变
    expect(convergeSourcePath(out).fileTree).toBe(out.fileTree);
    // Blob 按引用零丢失、原子节点保留
    const afterBlobs = collectBlobs(out.fileTree);
    expect(afterBlobs.size).toBe(beforeBlobs.size);
    for (const item of beforeBlobs) {
      expect(afterBlobs.has(item)).toBe(true);
    }
    expect(findId(out.fileTree, 'yan-real')).toBeDefined();
    expect(findId(out.fileTree, 'yan-f')?.data).toBe(blob);
    // 入参未被改动（纯函数）
    expect(dupChain(twoRounds, ['前置', 'ModA'])).toBe(true);
  });

  it('无 mat 双包覆：收敛到单份层级、磁盘重复链消失', () => {
    const blob = new Blob(['yan-nomat']);
    const doubled = [
      D('yan-p1', '前置', [D('yan-m1', 'ModA', [
        D('yan-p2', '前置', [D('yan-m2', 'ModA', [F('yan-f', 'x.txt', blob)])]),
      ])]),
    ];
    const mod = R('yan-nomat', { sourcePath: '前置/ModA/', fileTree: doubled });

    let out!: LocalMod;
    expect(() => { out = convergeSourcePath(mod); }).not.toThrow();
    expect(topChainNames(out.fileTree)).toEqual(['前置', 'ModA']);
    expect(dupChain(out.fileTree, ['前置', 'ModA'])).toBe(false);
    expect(hasRedundantMatChain(out)).toBe(false);
    // 保留第二轮真实 nodeId 与文件、Blob
    expect(findId(out.fileTree, 'yan-p2')).toBeDefined();
    expect(findId(out.fileTree, 'yan-m2')).toBeDefined();
    expect(findId(out.fileTree, 'yan-f')?.data).toBe(blob);
  });

  it('无 mat 双包覆 DB 级：done/0 failed、loadAllMods 幂等、磁盘单份', async () => {
    const blob = new Blob(['yan-db']);
    const doubled = [
      D('yan-db-p1', '前置', [D('yan-db-m1', 'ModA', [
        D('yan-db-p2', '前置', [D('yan-db-m2', 'ModA', [F('yan-db-f', 'x', blob)])]),
      ])]),
    ];
    await put(R('yan-db-nomat', { sourcePath: '前置/ModA/', fileTree: doubled }));

    const first = await loadAllMods();
    expect(first).toHaveLength(1);
    const meta = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    expect(meta?.status).toBe('done');
    expect(meta?.failed).toBe(0);
    expect(meta?.converged).toBe(1);

    const diskTree = (await getOne('yan-db-nomat'))?.fileTree as FSTreeNode[];
    expect(dupChain(diskTree, ['前置', 'ModA'])).toBe(false);
    expect(diskTree[0].nodeId).toBe('yan-db-p2');
    expect((diskTree[0].children[0].children[0] as FSTreeNode).nodeId).toBe('yan-db-f');

    // 读取期零迁移 + 幂等
    const diskJson = JSON.stringify(diskTree);
    const second = await loadAllMods();
    expect(second).toEqual(first);
    expect(JSON.stringify((await getOne('yan-db-nomat'))?.fileTree)).toBe(diskJson);
  });
});

describe('YAN-R2 · 真实目录绝不误删 + 极端形状', () => {
  it('真实 前置/前置、前置/前置/前置 无 mat 标记时原样保留', () => {
    const real3 = [D('y1', '前置', [D('y2', '前置', [D('y3', '前置', [F('yf', 'x')])])])];
    const real2 = [D('y4', '前置', [D('y5', '前置', [F('yf2', 'x')])])];
    // 单段 sourcePath + 三层真实
    expect(convergeSourcePath(R('y-s1', { sourcePath: '前置/', fileTree: real3 })).fileTree).toBe(real3);
    // 两段 sourcePath + 三层真实（chain 长度 3 < 2×2=4，门槛不足）
    expect(convergeSourcePath(R('y-s2', { sourcePath: '前置/前置/', fileTree: real3 })).fileTree).toBe(real3);
    // 两段 sourcePath + 两段真实（chain 长度 2 < 4）
    expect(convergeSourcePath(R('y-s3', { sourcePath: '前置/前置/', fileTree: real2 })).fileTree).toBe(real2);
  });

  it('mat 混合真实同名：只剥 mat 层，真实层 nodeId 原样', () => {
    const blob = new Blob(['yan-mix']);
    const real = [D('yan-realpre', '前置', [D('yan-realmoda', 'ModA', [F('yan-mix-f', 'm', blob)])])];
    const wrapped = wrapSegments(['前置', 'ModA'], real, 'yan:mat');
    const out = convergeSourcePath(R('yan-mix', { sourcePath: '前置/ModA/', fileTree: wrapped }));
    expect(JSON.stringify(out.fileTree)).not.toContain('::mat::');
    expect(findId(out.fileTree, 'yan-realpre')).toBeDefined();
    expect(findId(out.fileTree, 'yan-realmoda')).toBeDefined();
    expect(findId(out.fileTree, 'yan-mix-f')?.data).toBe(blob);
  });

  it('极端形状：mat 层夹在真实层之间，名字序列不匹配签名 → 不剥离不抛错', () => {
    const blob = new Blob(['yan-sandwich']);
    const tree = [
      D('yan-rp1', '前置', [
        D('yan-matpre::mat::sandwich', '前置', [
          D('yan-rp2', '前置', [D('yan-rm', 'ModA', [F('yan-sf', 'x', blob)])]),
        ]),
      ]),
    ];
    let out!: LocalMod;
    expect(() => { out = convergeSourcePath(R('yan-sand', { sourcePath: '前置/ModA/', fileTree: tree })); }).not.toThrow();
    expect(out.fileTree).toBe(tree);
    expect(findId(out.fileTree, 'yan-sf')?.data).toBe(blob);
  });

  it('极端形状：三层以上无 mat 重复 → 循环剥离到单份', () => {
    const blob = new Blob(['yan-tri']);
    const tri = [
      D('t1', '前置', [D('t2', 'ModA', [
        D('t3', '前置', [D('t4', 'ModA', [
          D('t5', '前置', [D('t6', 'ModA', [F('tf', 'x', blob)])]),
        ])]),
      ])]),
    ];
    let out!: LocalMod;
    expect(() => { out = convergeSourcePath(R('yan-tri', { sourcePath: '前置/ModA/', fileTree: tri })); }).not.toThrow();
    expect(topChainNames(out.fileTree)).toEqual(['前置', 'ModA']);
    expect(dupChain(out.fileTree, ['前置', 'ModA'])).toBe(false);
    expect(findId(out.fileTree, 't5')).toBeDefined();
    expect(findId(out.fileTree, 'tf')?.data).toBe(blob);
  });

  it('极端形状：空 nodeId / null children 混合 → 不抛错、有效数据仍在', () => {
    const blob = new Blob(['yan-dirty']);
    const dirty = [
      { nodeId: null, name: '前置', kind: 'dir', children: null, size: 0 } as unknown as FSTreeNode,
      D('yan-dmat::mat::x', '前置', [D('yan-dreal', 'ModA', [F('yan-df', 'x', blob)])]),
      F('yan-ok', 'ok.txt', blob),
    ];
    let out!: LocalMod;
    expect(() => { out = convergeSourcePath(R('yan-dirty', { sourcePath: '前置/ModA/', fileTree: dirty })); }).not.toThrow();
    // 顶层为分叉（>1 节点），leadingDirChain 不成立 → 不剥离
    expect(out.fileTree).toBe(dirty);
    expect(findId(out.fileTree, 'yan-df')?.data).toBe(blob);
  });
});

describe('YAN-R2 · 安全不变式', () => {
  it('写前快照保留原始数据；强制重试不覆盖快照', async () => {
    const blob = new Blob(['yan-retry']);
    const doubled = [
      D('r-p1', '前置', [D('r-m1', 'ModA', [D('r-p2', '前置', [D('r-m2', 'ModA', [F('r-f', 'x', blob)])])])]),
    ];
    await put(R('yan-retry', { sourcePath: '前置/ModA/', fileTree: doubled }));
    await loadAllMods();
    const snap1 = await loadMeta<{ mods: LocalMod[] }>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    expect((snap1!.mods[0].fileTree as FSTreeNode[])[0].nodeId).toBe('r-p1');

    // 模拟上次收敛中途失败：把状态改为 failed 以触发下次启动重试
    const meta = await loadMeta<TreeConvergenceMeta>(APP_CONFIG.db.convergenceMetaKey);
    await saveMeta(APP_CONFIG.db.convergenceMetaKey, { ...meta, status: 'failed' });
    await loadAllMods();
    const snap2 = await loadMeta<{ mods: LocalMod[] }>(APP_CONFIG.db.convergenceSnapshotMetaKey);
    expect(snap2).toEqual(snap1);
  });

  it('单条脏数据不 abort 整库：正常记录照常收敛，Blob 零丢失', async () => {
    const blob = new Blob(['yan-bulk']);
    const wrapped = wrapSegments(
      ['前置', 'ModA'],
      [D('yan-bulk-real', 'ModA', [F('yan-bulk-f', 'm', blob)])],
      'yan:bulk',
    );
    await put(R('yan-good', { sourcePath: '前置/ModA/', fileTree: wrapped }));
    await put({ id: 'yan-bad', name: 123, fileTree: 'not-an-array' });
    const mods = await loadAllMods();
    expect(mods).toHaveLength(2);
    const good = mods.find((item) => item.id === 'yan-good')!;
    expect(findId(good.fileTree, 'yan-bulk-real')).toBeDefined();
    const allBlobs = collectBlobs(good.fileTree);
    // IndexedDB 存取会结构化克隆 Blob，引用身份不保持；按内容校验零丢失。
    expect(allBlobs.size).toBeGreaterThan(0);
    const texts = await Promise.all(Array.from(allBlobs).map((item) => (item as Blob).text()));
    expect(texts).toContain('yan-bulk');
  });

  it('循环上限防死循环：极端 mat 链在有限轮内结束、不挂起', () => {
    let inner: FSTreeNode[] = [F('yan-loop-f', 'x', new Blob(['x']))];
    for (let i = 0; i < 200; i += 1) {
      inner = [D(`yan-loop::mat::${i}`, '前置', inner)];
    }
    const mod = R('yan-loop', { sourcePath: '前置/', fileTree: inner });
    const started = Date.now();
    let out!: LocalMod;
    expect(() => { out = convergeSourcePath(mod); }).not.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(hasRedundantMatChain(out)).toBe(false);
  }, 6000);
});
