// @vitest-environment jsdom
/**
 * QA 严过关 · 模型级重构独立回归探针（不复用工程师断言）
 * 验收最高标准：压缩前 = 解压后（完整分类树）+ 老数据乱树归并零丢失。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { APP_CONFIG, FS_ROOT_ID } from '../src/config';
import type { FSTreeNode, LocalMod, UnifiedTreeSnapshot } from '../src/types/workspace';
import { parseModsZip } from '../src/services/zipService';
import { buildTreeFromPaths, computeStats, findNode } from '../src/utils/fsTree';
import { wrapSegments } from '../src/utils/sourcePathMaterialize';
import { listVirtualChildren } from '../src/utils/virtualFS';
import {
  buildIndexRecord,
  collectBlobRefs,
  runUnifiedTreeMigration,
  type MigrationDb,
} from '../src/utils/unifiedTreeMigration';

async function zipFile(entries: Record<string, string>, name = 'big.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) zip.file(path, text);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}
function paths(tree: FSTreeNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const node of tree) {
    const p = prefix ? `${prefix}/${node.name}` : node.name;
    out.push(p);
    if (node.kind === 'dir') out.push(...paths(node.children, p));
  }
  return out;
}
const childNames = (tree: FSTreeNode[]) => tree.map((n) => n.name);
const refPath = (tree: FSTreeNode[], names: string[]) => {
  const path: { modId: string; nodeId: string }[] = [];
  let level = tree;
  for (const name of names) {
    const node = level.find((n) => n.name === name);
    if (!node) throw new Error(`missing ${name}`);
    path.push({ modId: FS_ROOT_ID, nodeId: node.nodeId });
    level = node.children;
  }
  return path;
};

const manifest = (name: string, uid: string) =>
  JSON.stringify({ Name: name, UniqueID: uid, Author: 'a', Version: '1.0', UpdateKeys: ['Nexus:2400'] });

// ============ 探针 1：压缩前 = 解压后（真实 zip E2E） ============
describe('QA-YAN · 探针1 压缩前=解压后（真实 parseModsZip 链路）', () => {
  const ZIP: Record<string, string> = {
    '前置/CheckCompatibility/manifest.json': manifest('CheckCompatibility', 'cc'),
    '前置/CheckCompatibility/config.json': '{"x":1}',
    '前置/其他模组/manifest.json': manifest('其他模组', 'other'),
    '功能/ModB/manifest.json': manifest('ModB', 'modb'),
    '美化/xxx.txt': 'beauty',
  };

  it('1 FsRoot + N 索引；顶层逐字=[前置,功能,美化]；FM 各级无重复/不丢层', async () => {
    const outcome = await parseModsZip(await zipFile(ZIP), 'folder-zip');
    expect(outcome.skipped, '不应有解析失败').toEqual([]);
    const root = outcome.fsRoot!;
    expect(root, '必须产出 FsRoot').toBeDefined();
    expect(root.id).toBe(FS_ROOT_ID);
    expect(root.role).toBe('fs-root');

    // 顶层逐字 = 分类层，无包名挂载层
    expect(childNames(root.fileTree).slice().sort()).toEqual(['前置', '功能', '美化']);
    // 压缩前=解压后：每个路径恰好一份，无 CheckCompatibility/前置/CheckCompatibility
    const p = paths(root.fileTree);
    expect(p.slice().sort()).toEqual([
      '前置', '前置/CheckCompatibility', '前置/CheckCompatibility/config.json',
      '前置/CheckCompatibility/manifest.json', '前置/其他模组', '前置/其他模组/manifest.json',
      '功能', '功能/ModB', '功能/ModB/manifest.json', '美化', '美化/xxx.txt',
    ]);
    expect(p.filter((x) => x === 'CheckCompatibility')).toEqual([]); // 无末级重复顶层
    expect(p.filter((x) => x.split('/').pop() === 'CheckCompatibility')).toHaveLength(1);
    expect(JSON.stringify(root.fileTree)).not.toContain('::mat::');

    // 索引记录：fileTree 空、指向真实树
    const idx = outcome.indexMods ?? [];
    // cc / other / ModB 三条 manifest 索引 + 美化/xxx.txt 普通文件夹桶一条索引
    expect(idx.length).toBe(4);
    expect(idx.every((m) => m.role === 'mod' && m.fileTree.length === 0)).toBe(true);
    expect(idx.every((m) => !!m.treeRootId)).toBe(true);
    expect(idx.find((m) => m.name === 'CheckCompatibility')!.manifestNodeId).toBeTruthy();

    // FM 根层 + 逐级下钻（listVirtualChildren 真实路径）
    const allMods: LocalMod[] = [root, ...idx];
    expect(listVirtualChildren([], allMods).map((n) => n.name).slice().sort())
      .toEqual(['前置', '功能', '美化']);
    expect(listVirtualChildren(refPath(root.fileTree, ['前置']), allMods).map((n) => n.name).slice().sort())
      .toEqual(['CheckCompatibility', '其他模组']);
    expect(listVirtualChildren(refPath(root.fileTree, ['前置', 'CheckCompatibility']), allMods).map((n) => n.name).slice().sort())
      .toEqual(['config.json', 'manifest.json']);

    // legacyMounts 不污染：索引记录 fileTree=[] 不应出现在根层挂载点
    const rootChildren = listVirtualChildren([], allMods);
    expect(rootChildren.every((n) => !n.isMountPoint)).toBe(true);
    expect(rootChildren.every((n) => n.ref.modId === FS_ROOT_ID)).toBe(true);
  });
});

// ============ 探针 2：混合脏数据迁移 ============
function makeRaw(id: string, sourcePath: string, tree: FSTreeNode[], extra: Partial<LocalMod> = {}): LocalMod {
  const stats = computeStats(tree);
  return {
    id, name: id, author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: tree, fileCount: stats.fileCount,
    totalSize: stats.totalSize, rootFolder: sourcePath.split('/').filter(Boolean).pop() ?? '',
    source: 'folder-zip', uniqueId: id, updateStatus: 'latest', updateInfo: null,
    checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z', sourcePath,
    note: `note-${id}`, originalName: `orig-${id}`, ...extra,
  };
}
function dbOf(mods: LocalMod[], extra: Partial<LocalMod>[] = []) {
  const meta = new Map<string, unknown>();
  const state: MigrationDb & { mods: LocalMod[]; meta: Map<string, unknown>; writes: number } = {
    mods: [...mods], meta, writes: 0,
    rawGetAllMods: async () => [...state.mods],
    readMeta: async <T,>(k: string) => meta.get(k) as T | undefined,
    writeMeta: async (k: string, v: unknown) => { if (v === null) meta.delete(k); else meta.set(k, v); },
    writeMods: async (next: LocalMod[]) => {
      state.writes += 1;
      for (const m of next) {
        const at = state.mods.findIndex((x) => x.id === m.id);
        if (at >= 0) state.mods[at] = m; else state.mods.push(m);
      }
    },
    deleteMods: async (ids: string[]) => { state.mods = state.mods.filter((m) => !ids.includes(m.id)); },
  };
  void extra;
  return state;
}

describe('QA-YAN · 探针2 乱树→正确完整分类树 + Blob 引用守恒', () => {
  it('v63完整路径 + v60 strip + ::mat:: 包覆 + 损坏Blob引用混合：归为一棵树、零丢失、数据透传', async () => {
    const b1 = new Blob(['file1']);
    const b2 = new Blob(['file2']);
    const b3 = new Blob(['file3']);
    const b4 = new Blob(['file4']);
    // v63 完整路径树
    const v63 = makeRaw('v63', '前置/CheckCompatibility/', buildTreeFromPaths([
      { path: '前置/CheckCompatibility/manifest.json', blob: b1 },
      { path: '前置/CheckCompatibility/config.json', blob: b2 },
    ]), { nexusModIds: [2400], lastCheckedAt: '2024-05-01T00:00:00Z' });
    // v60 strip 树（分类层丢失）
    const v60 = makeRaw('v60', '功能/ModB/', buildTreeFromPaths([
      { path: 'manifest.json', blob: b3 },
    ]));
    // ::mat:: 冗余包覆
    const mat = makeRaw('mat', '美化/MatMod/', wrapSegments(
      ['美化', 'MatMod'], buildTreeFromPaths([{ path: 'manifest.json', blob: b4 }]), 'v61:qa',
    ));

    const db = dbOf([v63, v60, mat]);
    const meta = await runUnifiedTreeMigration(db);
    expect(meta?.status).toBe('done');
    expect(meta?.failed).toBe(0);

    const root = db.mods.find((m) => m.id === FS_ROOT_ID)!;
    const all = paths(root.fileTree);
    // 正确分类树：前置→模组→文件，功能→模组→文件，美化→模组→文件，无重复包覆
    expect(all).toContain('前置/CheckCompatibility/manifest.json');
    expect(all).toContain('前置/CheckCompatibility/config.json');
    expect(all).toContain('功能/ModB/manifest.json');
    expect(all).toContain('美化/MatMod/manifest.json');
    expect(all.filter((x) => x === '前置')).toHaveLength(1);
    expect(all.some((x) => x.includes('CheckCompatibility/CheckCompatibility'))).toBe(false);
    expect(all.some((x) => x.includes('美化/MatMod/MatMod'))).toBe(false);

    // Blob 引用守恒：归并前后按身份集合相等
    const before = new Set<object>([b1, b2, b3, b4]);
    const after = collectBlobRefs([root.fileTree]);
    expect(after.size).toBe(4);
    expect([...before].every((b) => after.has(b))).toBe(true);

    // 用户数据原样透传
    const a = db.mods.find((m) => m.id === 'v63')!;
    expect(a.note).toBe('note-v63');
    expect(a.originalName).toBe('orig-v63');
    expect(a.nexusModIds).toEqual([2400]);
    expect(a.lastCheckedAt).toBe('2024-05-01T00:00:00Z');
    expect(a.fileTree).toEqual([]);
    expect(a.treeRootId).toBeTruthy();
    expect(a.manifestNodeId).toBeTruthy();

    // 幂等：二次运行不写入
    const writes = db.writes;
    const again = await runUnifiedTreeMigration(db);
    expect(again).toBe(meta);
    expect(db.writes).toBe(writes);

    // 回退：原样 put 回，只覆盖快照 id，不 clear
    const snapshot = db.meta.get(APP_CONFIG.db.unifiedTreeSnapshotMetaKey) as UnifiedTreeSnapshot;
    expect(snapshot.mods).toHaveLength(3);
    const restoredCount = await (await import('../src/utils/unifiedTreeMigration')).runUnifiedTreeRollback(db);
    expect(restoredCount).toBe(3);
    for (const orig of snapshot.mods) {
      expect(db.mods.find((m) => m.id === orig.id)).toEqual(orig);
    }
    expect(db.mods.find((m) => m.id === FS_ROOT_ID), '回退不删除快照外数据时 FsRoot 应仍存在或被原样保留').toBeDefined();
  });

  it('损坏 Blob 引用（归一化丢弃）→ 整批不写、状态 failed、原始记录原样保留', async () => {
    const blob = new Blob(['lost']);
    const broken = makeRaw('broken', '前置/X/', [
      { nodeId: 'bad', name: 'lost.bin', kind: 'bogus', children: [], data: blob, size: blob.size } as unknown as FSTreeNode,
    ]);
    const db = dbOf([broken]);
    const meta = await runUnifiedTreeMigration(db);
    expect(meta?.status).toBe('failed');
    expect(db.writes).toBe(0);
    expect(db.mods).toEqual([broken]);
  });
});
