/**
 * 【v61/T05 · T01】sourcePath 实体化迁移测试：
 * 幂等 / 老记录兜底 / 重复段保留 / Blob 引用不变 / nodeId 稳定 / 脏数据防御 / 失败回退。
 * 纯函数层，不碰 IndexedDB、不读 Blob 字节。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  deriveMaterializePath,
  isMaterialized,
  materializeSourcePath,
  splitSourceSegments,
  wrapSegments,
} from '../src/utils/sourcePathMaterialize';
import { containsNodeId, findNode } from '../src/utils/fsTree';

function file(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    ...(data ? { data } : {}),
    size: 1,
  };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'T',
    version: '1',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('v61/T01-A · splitSourceSegments 拆段', () => {
  it('去 ./ 空段 . .. __root__，保留重复段', () => {
    expect(splitSourceSegments('前置/功能/美化/')).toEqual(['前置', '功能', '美化']);
    expect(splitSourceSegments('./前置//./功能/../x')).toEqual(['前置', '功能', 'x']);
    expect(splitSourceSegments('__root__/')).toEqual([]);
    expect(splitSourceSegments('前置/前置/子')).toEqual(['前置', '前置', '子']);
    expect(splitSourceSegments(null)).toEqual([]);
    expect(splitSourceSegments(123)).toEqual([]);
  });

  it('deriveMaterializePath：sourcePath 优先，缺失时 groupPath + rootFolder 兜底', () => {
    expect(deriveMaterializePath(makeMod('m', { sourcePath: 'CP/Mod/' }))).toBe('CP/Mod');
    expect(deriveMaterializePath(makeMod('m', { groupPath: '外层', rootFolder: '内层' }))).toBe('外层/内层');
    expect(deriveMaterializePath(null)).toBe('');
  });
});

describe('v61/T01-B · 实体化结构', () => {
  it('sourcePath 拆段包成真实父链，原子节点 nodeId 与 Blob 引用原样保留', () => {
    const blob = new Blob(['payload']);
    const originalTree = [dir('d-assets', 'assets', [file('f-a', 'a.txt', blob)])];
    const mod = makeMod('m1', { sourcePath: 'CP/AutoDoor/', fileTree: originalTree });
    const migrated = materializeSourcePath(mod);

    expect(migrated.sourcePath).toBe('CP/AutoDoor/');
    expect(migrated.sourcePathMaterialized).toBe(true);
    expect(migrated.fileTree[0].name).toBe('CP');
    expect(migrated.fileTree[0].children[0].name).toBe('AutoDoor');
    expect(migrated.fileTree[0].children[0].children[0].nodeId).toBe('d-assets');
    expect(findNode(migrated.fileTree, 'd-assets')).toBeDefined();
    expect(findNode(migrated.fileTree, 'f-a')?.data).toBe(blob);
    // 纯函数：入参 fileTree 引用不变。
    expect(mod.fileTree).toBe(originalTree);
  });

  it('没有 sourcePath / groupPath / rootFolder 的老记录：仅打幂等标记，fileTree 原样', () => {
    const tree = [file('f-root', 'manifest.json')];
    const mod = makeMod('legacy', { fileTree: tree, groupPath: '', rootFolder: '' });
    const migrated = materializeSourcePath(mod);
    expect(migrated.fileTree).toBe(tree);
    expect(migrated.sourcePathMaterialized).toBe(true);
  });

  it('重复段保留为真实层级', () => {
    const migrated = materializeSourcePath(makeMod('m', {
      sourcePath: '前置/前置/',
      fileTree: [file('f', 'x.txt')],
    }));
    expect(migrated.fileTree[0].name).toBe('前置');
    expect(migrated.fileTree[0].children[0].name).toBe('前置');
    expect(migrated.fileTree[0].children[0].children[0].nodeId).toBe('f');
  });
});

describe('v61/T01-C · 幂等与稳定 nodeId', () => {
  it('同一 mod 迁移两次产物深度相等（父链 nodeId 稳定可重放）', () => {
    const raw = makeMod('m1', { sourcePath: 'CP/Mod/', fileTree: [file('f', 'x.txt')] });
    const once = materializeSourcePath(raw);
    const twice = materializeSourcePath(once);
    expect(twice).toEqual(once);
    expect(twice.fileTree).toEqual(once.fileTree);
  });

  it('两次独立从原始记录迁移，nodeId 完全一致（DB 等价快照）', () => {
    const build = (): LocalMod => materializeSourcePath(
      makeMod('m-stable', { sourcePath: 'A/B/', fileTree: [file('f-root', 'manifest.json')] }),
    );
    const left = build();
    const right = build();
    expect(left.fileTree[0].nodeId).toBe(right.fileTree[0].nodeId);
    expect(left.fileTree).toEqual(right.fileTree);
  });

  it('isMaterialized：显式标记或结构已完整均跳过', () => {
    const tree = [file('f', 'x.txt')];
    expect(isMaterialized(makeMod('m', { fileTree: tree, sourcePathMaterialized: true }))).toBe(true);
    expect(isMaterialized(makeMod('m', { fileTree: tree, sourcePath: 'CP/' }))).toBe(false);
    const already = materializeSourcePath(makeMod('m', { sourcePath: 'CP/', fileTree: tree }));
    expect(isMaterialized(already)).toBe(true);
  });

  it('wrapSegments 父链 nodeId 由 idBase + pathKey 派生', () => {
    const wrapped = wrapSegments(['A', 'B'], [file('f', 'x')], 'v61:m1');
    expect(wrapped[0].nodeId).toBe('v61:m1::mat::A');
    expect(wrapped[0].children[0].nodeId).toBe('v61:m1::mat::A/B');
  });
});

describe('v61/T01-D · 数据完整性护栏', () => {
  it('所有原原子节点在实体化后按 nodeId 可达', () => {
    const tree = [dir('d1', 'a', [file('f1', 'x')]), dir('d2', 'b', [file('f2', 'y')])];
    const migrated = materializeSourcePath(makeMod('m', { sourcePath: 'CP/Mod/', fileTree: tree }));
    expect(containsNodeId(migrated.fileTree, 'd1')).toBe(true);
    expect(containsNodeId(migrated.fileTree, 'd2')).toBe(true);
    expect(containsNodeId(migrated.fileTree, 'f1')).toBe(true);
    expect(containsNodeId(migrated.fileTree, 'f2')).toBe(true);
  });

  it('脏 sourcePath（NUL 剥离 / 超长不参与）不抛错、不坏数据', () => {
    const tree = [file('f', 'x.txt')];
    // NUL 被剥离后 'CP/Mod/' 是合法父链，正常实体化且不抛错。
    const withNul = materializeSourcePath(makeMod('m', { sourcePath: 'CP\0/Mod/', fileTree: tree }));
    expect(withNul.fileTree[0].name).toBe('CP');
    expect(findNode(withNul.fileTree, 'f')).toBeDefined();
    // 超长 sourcePath 按无父链处理，fileTree 原样保留。
    const long = 'a'.repeat(5000);
    const withLong = materializeSourcePath(makeMod('m', { sourcePath: long, fileTree: tree }));
    expect(withLong.fileTree).toBe(tree);
  });
});
