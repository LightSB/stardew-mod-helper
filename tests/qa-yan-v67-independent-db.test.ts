// @vitest-environment node
/**
 * QA 严过关 · v67 独立回归探针（DB 层）。
 * 与工程师自测刻意采用不同坏库形态：
 * - 快照是「单份 FsRoot 形态完整分类树」而非逐模组同构种子；
 * - 目录层级含三级嵌套（前置/AlphaCore/扩展/ExtraPack）；
 * - Blob 为二进制字节，逐字节核对而非只数引用；
 * - 索引带 stale treeRootId / originalName / checkError / updateInfo 等字段。
 * 全部走真实 dbService + fake-indexeddb，不注入内存假端口。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_CONFIG, FS_ROOT_ID } from '../src/config';
import {
  clearAll,
  ensureUnifiedTreeHealth,
  getFsRootMod,
  loadAllMods,
  loadMeta,
  rawGetAllMods,
  saveMeta,
  saveMods,
} from '../src/services/dbService';
import { findNode } from '../src/utils/fsTree';
import { collectBlobRefs } from '../src/utils/unifiedTreeMigration';
import {
  inspectLibrary,
  isImportPersistable,
  NEEDS_REIMPORT_NOTE,
  runUnifiedTreeSelfHeal,
} from '../src/utils/unifiedTreeSelfHeal';
import type { FSTreeNode, LocalMod, UnifiedTreeHealMeta, UnifiedTreeMeta } from '../src/types/workspace';
import { listVirtualChildren } from '../src/utils/virtualFS';

interface Spec {
  id: string;
  path: string;
  seed: number;
  note: string;
}

const SPECS: Spec[] = [
  { id: 'qy-a', path: '前置/AlphaCore', seed: 11, note: '用户备注-A·中文' },
  { id: 'qy-b', path: '前置/AlphaCore/扩展/ExtraPack', seed: 29, note: '用户备注-B' },
  { id: 'qy-c', path: '工具箱/QaTool', seed: 47, note: '用户备注-C' },
  { id: 'qy-d', path: '工具箱/中文模组', seed: 83, note: '用户备注-D' },
  { id: 'qy-e', path: '前置/SoloMod', seed: 101, note: '用户备注-E' },
];

function bytes(seed: number, length = 24): number[] {
  return Array.from({ length }, (_, i) => (seed * 7 + i * 13) % 251);
}

function blobOf(seed: number): Blob {
  return new Blob([new Uint8Array(bytes(seed))]);
}

async function bytesOf(data: unknown): Promise<number[]> {
  if (!data || typeof data !== 'object') {
    return [];
  }
  const blob = data as Blob;
  if (typeof blob.arrayBuffer !== 'function') {
    return [];
  }
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

function fileNode(nodeId: string, name: string, seed: number): FSTreeNode {
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    data: blobOf(seed),
    size: bytes(seed).length,
    mime: 'application/octet-stream',
  };
}

function dirNode(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

/** 由 sourcePath 造一条完整目录链，叶下放两个带字节的文件。 */
function treeFor(spec: Spec): FSTreeNode[] {
  const segments = spec.path.split('/');
  const fileA = fileNode(`qy-${spec.id}-manifest`, 'manifest.json', spec.seed);
  const fileB = fileNode(`qy-${spec.id}-payload`, 'qa.bin', spec.seed + 1);
  let children: FSTreeNode[] = [fileA, fileB];
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    children = [dirNode(`qy-dir-${spec.id}-${i}`, segments[i], children)];
  }
  return children;
}

/** 单份 FsRoot 形态快照：把所有模组树按路径归并到同一棵分类树。 */
function snapshotFullTree(specs: Spec[]): FSTreeNode[] {
  let tree: FSTreeNode[] = [];
  for (const spec of specs) {
    const incoming = treeFor(spec);
    const mergeLevel = (target: FSTreeNode[], src: FSTreeNode[]): FSTreeNode[] => {
      const next = [...target];
      for (const node of src) {
        const hit = next.find((item) => item.name === node.name && item.kind === node.kind);
        if (hit && hit.kind === 'dir' && node.kind === 'dir') {
          hit.children = mergeLevel(hit.children, node.children);
        } else {
          next.push(node);
        }
      }
      return next;
    };
    tree = mergeLevel(tree, incoming);
  }
  return tree;
}

function emptyFsRoot(): LocalMod {
  return {
    id: FS_ROOT_ID,
    role: 'fs-root',
    name: '全部文件',
    author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: '', source: 'folder-zip', uniqueId: '', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2023-12-31T00:00:00Z',
    note: '', degraded: false, importKey: 'qy-broken-import',
  };
}

function liveIndex(spec: Spec): LocalMod {
  return {
    id: spec.id,
    role: 'mod',
    name: `QA ${spec.path.split('/').pop()}`,
    author: '严过关',
    version: '9.9.9',
    description: `desc-${spec.id}`,
    manifest: { Name: `QA ${spec.id}`, UniqueID: `qa.${spec.id}`, UpdateKeys: ['Nexus:2400'] },
    updateKeys: ['Nexus:2400'],
    nexusModIds: [2400, 2600 + spec.seed],
    fileTree: [],
    fileCount: 2,
    totalSize: 4096 + spec.seed,
    rootFolder: spec.path.split('/').pop(),
    source: 'folder-zip',
    uniqueId: `qa.${spec.id}`,
    sourcePath: spec.path,
    treeRootId: `stale-${spec.id}`,
    manifestNodeId: null,
    updateStatus: 'outdated',
    updateInfo: { latestVersion: '9.9.10' },
    checkError: `check-error-${spec.id}`,
    note: spec.note,
    originalName: `原包名-${spec.id}.zip`,
    lastCheckedAt: '2024-05-02T00:00:00Z',
    addedAt: '2024-05-01T00:00:00Z',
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

async function fingerprint(mods: LocalMod[]): Promise<string> {
  const walk = async (nodes: FSTreeNode[]): Promise<unknown[]> => Promise.all(
    nodes.map(async (node) => ({
      nodeId: node.nodeId,
      name: node.name,
      kind: node.kind,
      size: node.size,
      bytes: await bytesOf(node.data),
      children: await walk(node.children ?? []),
    })),
  );
  return JSON.stringify(await Promise.all(
    mods.map(async (mod) => ({
      id: mod.id, role: mod.role, note: mod.note, fileTree: await walk(mod.fileTree ?? []),
    })),
  ));
}

async function metaSnapshot(): Promise<string> {
  const keys = [
    APP_CONFIG.db.unifiedTreeMetaKey,
    APP_CONFIG.db.unifiedTreeSnapshotMetaKey,
    APP_CONFIG.db.unifiedTreeHealMetaKey,
    APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey,
  ];
  return JSON.stringify(await Promise.all(keys.map((key) => loadMeta(key))));
}

async function markConvergenceDone(): Promise<void> {
  await saveMeta(APP_CONFIG.db.convergenceMetaKey, {
    schemaVersion: APP_CONFIG.db.convergenceSchemaVersion,
    status: 'done', startedAt: '2024-01-01T00:00:00Z', finishedAt: '2024-01-01T00:00:00Z',
    scanned: 0, converged: 0, failed: 0, failedIds: [],
  });
}

async function seedBadLibrary(options: {
  schema7?: boolean;
  schema6?: boolean;
  extraIndexes?: LocalMod[];
} = {}): Promise<void> {
  await saveMods([emptyFsRoot(), ...SPECS.map(liveIndex), ...(options.extraIndexes ?? [])]);
  await saveMeta(APP_CONFIG.db.unifiedTreeMetaKey, {
    schemaVersion: 7, status: 'done',
    startedAt: '2024-02-01T00:00:00Z', finishedAt: '2024-02-02T00:00:00Z',
    scanned: SPECS.length, merged: 0, failed: 0, failedIds: [],
    importKey: 'qy-original-done',
  } satisfies UnifiedTreeMeta);
  if (options.schema7 !== false) {
    await saveMeta(APP_CONFIG.db.unifiedTreeSnapshotMetaKey, {
      takenAt: '2024-02-01T00:00:00Z', schemaVersion: 7,
      mods: [
        { ...emptyFsRoot(), fileTree: snapshotFullTree(SPECS) },
        ...SPECS.map(liveIndex),
      ],
    });
  }
  if (options.schema6) {
    await saveMeta(APP_CONFIG.db.convergenceSnapshotMetaKey, {
      takenAt: '2024-01-15T00:00:00Z', schemaVersion: 6,
      mods: SPECS.map((spec) => ({ ...liveIndex(spec), fileTree: treeFor(spec) })),
    });
  }
  await markConvergenceDone();
}

beforeEach(async () => {
  await clearAll(true);
});

describe('QA-YAN v67 · 独立坏库自愈探针（真实 IDB + 真实 loadAllMods）', () => {
  it('01 空壳 FsRoot + 空树索引 → 单份三级分类树 + 二进制 Blob 逐字节守恒 + 用户字段原样', async () => {
    await seedBadLibrary();
    const before = await rawGetAllMods();
    expect(before).toHaveLength(SPECS.length + 1);
    expect(inspectLibrary(before).needsHeal).toBe(true);

    await loadAllMods({ unified: true });
    const after = await rawGetAllMods();
    const root = await getFsRootMod();
    expect(root).not.toBeNull();
    expect(root!.fileTree.length).toBeGreaterThan(0);
    expect(after).toHaveLength(SPECS.length + 1);

    const expected = SPECS.flatMap((spec) => {
      const parts = spec.path.split('/');
      return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
        .concat([`${spec.path}/manifest.json`, `${spec.path}/qa.bin`]);
    });
    expect(allPaths(root!.fileTree).sort()).toEqual([...new Set(expected)].sort());
    // 单份：任何路径不重复
    const paths = allPaths(root!.fileTree);
    expect(new Set(paths).size).toBe(paths.length);

    // Blob 按字节身份守恒（比只数引用更严）
    expect(collectBlobRefs([root!.fileTree]).size).toBe(SPECS.length * 2);
    for (const spec of SPECS) {
      for (const [suffix, seed] of [['manifest', spec.seed], ['payload', spec.seed + 1]] as const) {
        const node = findNode(root!.fileTree, `qy-${spec.id}-${suffix}`);
        expect(node).not.toBeNull();
        expect(await bytesOf(node!.data)).toEqual(bytes(seed));
      }
    }

    // 索引用户数据 spread 原样 + treeRootId 重链到真实节点
    for (const spec of SPECS) {
      const indexed = after.find((mod) => mod.id === spec.id)!;
      expect(indexed.note).toBe(spec.note);
      expect(indexed.originalName).toBe(`原包名-${spec.id}.zip`);
      expect(indexed.nexusModIds).toEqual([2400, 2600 + spec.seed]);
      expect(indexed.checkError).toBe(`check-error-${spec.id}`);
      expect(indexed.updateStatus).toBe('outdated');
      expect(findNode(root!.fileTree, indexed.treeRootId ?? '')).not.toBeNull();
    }

    const oldMeta = await loadMeta<UnifiedTreeMeta>(APP_CONFIG.db.unifiedTreeMetaKey);
    expect(oldMeta?.status).toBe('done');
    expect(oldMeta?.importKey).toBe('qy-original-done');
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta).toMatchObject({
      status: 'done', source: 'UNIFIED_SNAPSHOT',
      mergedFiles: SPECS.length * 2, relinked: SPECS.length, unresolvedIds: [],
    });
    expect(healMeta?.needsReimport).toBeUndefined();
    expect(await loadMeta(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey)).toBeDefined();
    expect(inspectLibrary(after).needsHeal).toBe(false);
    expect(listVirtualChildren([], after).length).toBeGreaterThan(0);
  });

  it('02 P2：只有 schema6 收敛快照（无 schema7）也能恢复，来源标记正确', async () => {
    await seedBadLibrary({ schema7: false, schema6: true });
    await loadAllMods({ unified: true });
    const root = await getFsRootMod();
    expect(root!.fileTree.length).toBeGreaterThan(0);
    expect(collectBlobRefs([root!.fileTree]).size).toBe(SPECS.length * 2);
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta?.source).toBe('CONVERGENCE_SNAPSHOT');
    expect(healMeta?.status).toBe('done');
    expect(await bytesOf(findNode(root!.fileTree, 'qy-qy-e-payload')!.data)).toEqual(bytes(102));
  });

  it('03 快照早于当前导入：快照后的空树索引记录不丢，unresolved 如实记录', async () => {
    const late = liveIndex({ id: 'qy-late', path: '新分类/LateMod', seed: 199, note: '快照后导入' });
    await seedBadLibrary({ extraIndexes: [late] });
    await loadAllMods({ unified: true });
    const after = await rawGetAllMods();
    const preserved = after.find((mod) => mod.id === 'qy-late');
    expect(preserved).toBeDefined();
    expect(preserved!.note).toBe('快照后导入');
    expect(preserved!.nexusModIds).toEqual([2400, 2799]);
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta?.unresolvedIds).toEqual(['qy-late']);
    // 快照中的 5 个模组仍全部恢复
    expect(collectBlobRefs([(await getFsRootMod())!.fileTree]).size).toBe(SPECS.length * 2);
  });

  it('04 归并而非替换：P1 快照 + 当前残留树同路径不同字节，两份都保留', async () => {
    await seedBadLibrary();
    const raws = await rawGetAllMods();
    // 当前库里造一棵快照后新增的树（与被 forced 的 report 一起走 merge 分支）
    const extra = liveIndex({ id: 'qy-current', path: '前置/AlphaCore', seed: 233, note: '当前残留' });
    extra.fileTree = treeFor({ id: 'qy-current', path: '前置/AlphaCore', seed: 233, note: '' });
    const db = {
      rawGetAllMods: async () => [...raws, extra],
      readMeta: async <T,>(key: string) => loadMeta<T>(key),
      writeMeta: async (key: string, value: unknown) => { await saveMeta(key, value); },
      writeMods: async (mods: LocalMod[]) => { await saveMods(mods); },
    };
    const forced = { ...inspectLibrary(await db.rawGetAllMods()), needsHeal: true };
    const meta = await runUnifiedTreeSelfHeal(db, forced);
    expect(meta.status).toBe('done');
    const root = (await rawGetAllMods()).find((mod) => mod.id === FS_ROOT_ID)!;
    const alpha = findNode(root.fileTree, 'qy-dir-qy-a-1')!;
    const names = alpha.children.filter((node) => node.kind === 'file').map((node) => node.name).sort();
    expect(names).toEqual(['manifest-2.json', 'manifest.json', 'qa-2.bin', 'qa.bin']);
    const allBytes = await Promise.all(alpha.children.map((node) => bytesOf(node.data)));
    expect(allBytes).toContainEqual(bytes(11));
    expect(allBytes).toContainEqual(bytes(233));
  });

  it('05 守恒失败：同 nodeId 不同 Blob → 整批不写、原记录磁盘原样、状态 failed', async () => {
    await seedBadLibrary();
    // 在 schema7 快照里塞第二棵树：同 nodeId、不同字节，强制守恒失败
    const snapshot = await loadMeta<{ schemaVersion: number; mods: LocalMod[] }>(
      APP_CONFIG.db.unifiedTreeSnapshotMetaKey,
    );
    const shadow = liveIndex({ id: 'qy-shadow', path: '前置/AlphaCore', seed: 307, note: '' });
    shadow.fileTree = treeFor({ id: 'qy-shadow', path: '前置/AlphaCore', seed: 307, note: '' });
    // 把影子树里的文件 nodeId 改成与快照主树相同，但 Blob 内容不同
    const shadowWalk = (nodes: FSTreeNode[]): FSTreeNode[] => nodes.map((node) => ({
      ...node,
      nodeId: node.kind === 'file'
        ? (node.name === 'manifest.json' ? 'qy-qy-a-manifest' : 'qy-qy-a-payload')
        : node.nodeId,
      children: shadowWalk(node.children ?? []),
    }));
    shadow.fileTree = shadowWalk(shadow.fileTree);
    await saveMeta(APP_CONFIG.db.unifiedTreeSnapshotMetaKey, {
      ...snapshot!, mods: [...snapshot!.mods, shadow],
    });
    const modsBefore = await rawGetAllMods();
    const fpBefore = await fingerprint(modsBefore);
    const metaBefore = await metaSnapshot();

    const result = await ensureUnifiedTreeHealth();
    expect(result?.needsHeal).toBe(true); // 仍坏：没有写入伪成功树
    expect(await fingerprint(await rawGetAllMods())).toBe(fpBefore);
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta?.status).toBe('failed');
    expect(healMeta?.reason).toContain('守恒');
    expect(await loadMeta(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey)).toBeDefined();
    expect(await metaSnapshot()).not.toBe(metaBefore); // 只多了独立 heal meta
  });

  it('06 幂等：自愈后再跑两次，树/记录/快照零变化', async () => {
    await seedBadLibrary();
    await ensureUnifiedTreeHealth();
    const first = await fingerprint(await rawGetAllMods());
    const metaFirst = await metaSnapshot();
    await ensureUnifiedTreeHealth();
    await loadAllMods({ unified: true });
    expect(await fingerprint(await rawGetAllMods())).toBe(first);
    expect(await metaSnapshot()).toBe(metaFirst);
  });

  it('07 P4 无快照：诚实骨架 + needsReimport + 保留全部索引，不谎报恢复', async () => {
    await seedBadLibrary({ schema7: false });
    // 清掉可能由收敛阶段生成的 schema6 快照，确保真的无种子
    await saveMeta(APP_CONFIG.db.convergenceSnapshotMetaKey, null);
    await loadAllMods({ unified: true });
    const root = await getFsRootMod();
    expect(root!.fileTree.length).toBeGreaterThan(0);
    expect(root!.note.startsWith(NEEDS_REIMPORT_NOTE)).toBe(true);
    expect(root!.degraded).toBe(true);
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta?.status).toBe('done');
    expect(healMeta?.source).toBe('METADATA_ONLY');
    expect(healMeta?.needsReimport).toBe(true);
    expect(healMeta?.mergedFiles).toBe(0);
    expect(inspectLibrary(await rawGetAllMods()).needsReimport).toBe(true);
    expect((await rawGetAllMods()).filter((mod) => mod.id !== FS_ROOT_ID)).toHaveLength(SPECS.length);
  });

  it('08 needsHeal 不误伤：真空库/健康库/legacy 两种分支均零写入', async () => {
    // ① 真空库
    expect(inspectLibrary([]).needsHeal).toBe(false);
    const fpEmpty = await fingerprint(await rawGetAllMods());
    const metaEmpty = await metaSnapshot();
    await ensureUnifiedTreeHealth();
    expect(await fingerprint(await rawGetAllMods())).toBe(fpEmpty);
    expect(await metaSnapshot()).toBe(metaEmpty);

    // ② 健康库：非空 FsRoot
    await clearAll(true);
    const healthyRoot = emptyFsRoot();
    healthyRoot.fileTree = treeFor(SPECS[0]);
    await saveMods([healthyRoot, liveIndex(SPECS[0])]);
    expect(inspectLibrary(await rawGetAllMods()).needsHeal).toBe(false);
    const fpHealthy = await fingerprint(await rawGetAllMods());
    const metaHealthy = await metaSnapshot();
    await ensureUnifiedTreeHealth();
    expect(await fingerprint(await rawGetAllMods())).toBe(fpHealthy);
    expect(await metaSnapshot()).toBe(metaHealthy);

    // ③ FsRoot 缺失但有 legacy 树
    await clearAll(true);
    const legacyA = liveIndex(SPECS[0]);
    legacyA.fileTree = treeFor(SPECS[0]);
    await saveMods([legacyA]);
    expect(inspectLibrary(await rawGetAllMods()).needsHeal).toBe(false);

    // ④ FsRoot 空树但有 legacy 树
    await clearAll(true);
    const legacyB = liveIndex(SPECS[1]);
    legacyB.fileTree = treeFor(SPECS[1]);
    await saveMods([emptyFsRoot(), legacyB]);
    const report = inspectLibrary(await rawGetAllMods());
    expect(report.needsHeal).toBe(false);
    expect(report.legacyTrees).toHaveLength(1);
    const fpLegacy = await fingerprint(await rawGetAllMods());
    await ensureUnifiedTreeHealth();
    expect(await fingerprint(await rawGetAllMods())).toBe(fpLegacy);
  });

  it('09 导入不变量：空树 FsRoot + 非空索引一律判不可落库', async () => {
    expect(isImportPersistable(emptyFsRoot(), [liveIndex(SPECS[0])])).toBe(false);
    expect(isImportPersistable(null, [liveIndex(SPECS[0])])).toBe(false);
    const root = emptyFsRoot();
    root.fileTree = treeFor(SPECS[0]);
    expect(isImportPersistable(root, [liveIndex(SPECS[0])])).toBe(true);
    expect(isImportPersistable(root, [])).toBe(true);
  });

  it('11 真实规模：1 空壳 FsRoot + 160 空树索引 + 320 个 Blob，逐字节抽样守恒', async () => {
    const many: Spec[] = Array.from({ length: 160 }, (_, i) => ({
      id: `qy-scale-${i}`,
      path: `${['前置', '功能', '美化', '工具箱'][Math.floor(i / 40)]}/Scaled${String(i + 1).padStart(3, '0')}`,
      seed: 1000 + i,
      note: `规模备注-${i}`,
    }));
    await saveMods([emptyFsRoot(), ...many.map(liveIndex)]);
    await saveMeta(APP_CONFIG.db.unifiedTreeMetaKey, {
      schemaVersion: 7, status: 'done', startedAt: '2024-03-01T00:00:00Z',
      finishedAt: '2024-03-02T00:00:00Z', scanned: 160, merged: 0, failed: 0,
      failedIds: [], importKey: 'qy-scale',
    });
    await saveMeta(APP_CONFIG.db.unifiedTreeSnapshotMetaKey, {
      takenAt: '2024-03-01T00:00:00Z', schemaVersion: 7,
      mods: [{ ...emptyFsRoot(), fileTree: snapshotFullTree(many) }, ...many.map(liveIndex)],
    });
    await markConvergenceDone();

    await loadAllMods({ unified: true });
    const root = (await getFsRootMod())!;
    expect(collectBlobRefs([root.fileTree]).size).toBe(320);
    // 每模组 3 个唯一路径（模组目录 + 2 文件）+ 4 个共享分类目录
    expect(new Set(allPaths(root.fileTree)).size).toBe(160 * 3 + 4);
    const after = await rawGetAllMods();
    expect(after).toHaveLength(161);
    for (const i of [0, 39, 40, 119, 159]) {
      const spec = many[i];
      expect(await bytesOf(findNode(root.fileTree, `qy-${spec.id}-manifest`)!.data)).toEqual(bytes(spec.seed));
      expect(after.find((mod) => mod.id === spec.id)!.note).toBe(spec.note);
    }
    const healMeta = await loadMeta<UnifiedTreeHealMeta>(APP_CONFIG.db.unifiedTreeHealMetaKey);
    expect(healMeta).toMatchObject({
      status: 'done', mergedFiles: 320, relinked: 160, unresolvedIds: [],
    });
  });

  it('10 回退：只覆盖快照中的 id，不 clear、不删除快照外数据', async () => {
    await seedBadLibrary();
    await ensureUnifiedTreeHealth();
    const extra = liveIndex({ id: 'qy-outside', path: '外部/KeepMe', seed: 401, note: '快照外数据' });
    await saveMods([extra]); // 自愈之后新增、不在 healSnapshot 中
    const { rollbackUnifiedTreeHeal } = await import('../src/services/dbService');
    const count = await rollbackUnifiedTreeHeal();
    expect(count).toBe(SPECS.length + 1);
    const after = await rawGetAllMods();
    expect(after.find((mod) => mod.id === 'qy-outside')?.note).toBe('快照外数据');
    expect(after.find((mod) => mod.id === 'qy-a')?.note).toBe(SPECS[0].note);
    expect(await loadMeta(APP_CONFIG.db.unifiedTreeHealMetaKey)).toBeNull();
    expect(await loadMeta(APP_CONFIG.db.unifiedTreeHealSnapshotMetaKey)).toBeDefined();
    expect((await loadMeta<UnifiedTreeMeta>(APP_CONFIG.db.unifiedTreeMetaKey))?.status).toBe('done');
  });
});
