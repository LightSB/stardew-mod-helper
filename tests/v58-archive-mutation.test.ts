/**
 * 【v58/T02】合成目录可删可移的数据层回归：
 * ① 合成 ref → 跨 mod 真实 ref（去重 + 祖先抑制 + 自环防护）；
 * ② 合成目录作移动目标 → 承载 mod + 真实目录链（不改 sourcePath）；
 * ③ classifyDeleteTargets 传 archiveIndex 时展开合成目录、clearedKeys 只含成功项；
 * ④ __archive__ 的 nodeId 不吃 @root 哨兵（问题11）。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  archiveRef,
  buildArchiveIndex,
  resolveArchiveNodeRefs,
  resolveArchiveWriteTarget,
} from '../src/utils/archiveTree';
import { classifyDeleteTargets } from '../src/utils/fmDeleteTargets';
import { isInSubtree, parseRefKey, refToKey } from '../src/utils/virtualFS';

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], size: 1, data: new Blob(['x']) };
}

function dir(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function makeMod(id: string, sourcePath: string, fileTree: FSTreeNode[]): LocalMod {
  return {
    id,
    name: id,
    author: 'T',
    version: '1',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree,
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
    sourcePath,
  };
}

/** 前置/ 下同时有 M1 的 CP/config 目录与 M2 的散文件 config.json。 */
const mods: LocalMod[] = [
  makeMod('M1', '前置/CP/', [dir('d-config', 'config', [file('f-a', 'a.json')])]),
  makeMod('M2', '前置/', [file('f-root', 'config.json')]),
];
const index = buildArchiveIndex(mods);

describe('v58/T02-A · resolveArchiveNodeRefs', () => {
  it('非合成 ref 原样返回；不存在的归档路径返回空数组', () => {
    expect(resolveArchiveNodeRefs(index, { modId: 'M1', nodeId: 'd-config' })).toEqual([
      { modId: 'M1', nodeId: 'd-config' },
    ]);
    expect(resolveArchiveNodeRefs(index, archiveRef('不存在'))).toEqual([]);
  });

  it('合成目录展开为跨 mod 的真实 ref（去重保序）', () => {
    const refs = resolveArchiveNodeRefs(index, archiveRef('前置'));
    const keys = refs.map(refToKey).sort();
    expect(keys).toEqual(['M1::d-config', 'M2::f-root']);
  });

  it('祖先 + 后代同时勾选时按归档路径去重，不会重复删同一真实节点', () => {
    const parent = resolveArchiveNodeRefs(index, archiveRef('前置'));
    const child = resolveArchiveNodeRefs(index, archiveRef('前置/CP'));
    // 后代子树是父的子集：合并去重后恰好等于父集合（不会重复删同一真实节点）。
    const merged = new Set([...parent, ...child].map(refToKey));
    expect(merged.size).toBe(parent.length);
    expect(merged).toEqual(new Set(parent.map(refToKey)));
  });

  it('合成目录作源不能移入自身子树（问题1 P0）', () => {
    expect(isInSubtree(archiveRef('前置'), archiveRef('前置/CP'), mods)).toBe(true);
    expect(isInSubtree(archiveRef('前置'), archiveRef('前置'), mods)).toBe(true);
    expect(isInSubtree(archiveRef('前置/CP'), archiveRef('前置'), mods)).toBe(false);
    expect(isInSubtree(archiveRef('前置'), archiveRef('其它'), mods)).toBe(false);
  });
});

describe('v58/T02-B · resolveArchiveWriteTarget', () => {
  it('子树内存在真实目录时直接锚定其真实 ref（不改 sourcePath）', () => {
    const target = resolveArchiveWriteTarget(index, mods, archiveRef('前置'));
    expect(target).toEqual({ modId: 'M1', nodeId: 'd-config', ensureDirs: [] });
  });

  it('纯合成空壳路径：选承载 mod 并给出待补建目录链', () => {
    const carrier = makeMod('M3', '外层/子/', [file('f-x', 'x.txt')]);
    const shellIndex = buildArchiveIndex([carrier]);
    const target = resolveArchiveWriteTarget(shellIndex, [carrier], archiveRef('外层'));
    expect(target).toEqual({ modId: 'M3', nodeId: null, ensureDirs: ['外层'] });
    expect(carrier.sourcePath).toBe('外层/子/');
  });

  it('归档索引中不存在该合成路径且无承载 mod 时返回 null', () => {
    expect(resolveArchiveWriteTarget(index, [], archiveRef('不存在的目录'))).toBeNull();
  });
});

describe('v58/T02-C · classifyDeleteTargets 合成展开', () => {
  it('合成 key 展开为真实节点，clearedKeys 只含成功项，skipped 保留失效项', () => {
    const result = classifyDeleteTargets(
      ['__archive__::前置', 'M1::d-config', 'M2::missing', 'bad-key'],
      mods,
      index,
    );
    const keys = [...result.nodeRefs.map(refToKey)].sort();
    expect(keys).toEqual(['M1::d-config', 'M2::f-root']);
    expect(result.skipped).toBe(2);
    expect(result.clearedKeys).toEqual(['__archive__::前置', 'M1::d-config']);
  });

  it('不传 archiveIndex 时保持旧签名：合成 ref 仍 skipped', () => {
    const result = classifyDeleteTargets(['__archive__::前置'], mods);
    expect(result.nodeRefs).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(result.clearedKeys).toEqual([]);
  });
});

describe('v58/T02-D · @root 哨兵边界（问题11）', () => {
  it('__archive__ 不吃 ROOT_TOKEN；真实 mod 仍旧解析为挂载点', () => {
    expect(parseRefKey('__archive__::@root')).toEqual({ modId: '__archive__', nodeId: '@root' });
    expect(parseRefKey('M1::@root')).toEqual({ modId: 'M1', nodeId: null });
    expect(refToKey(archiveRef(''))).toBe('__archive__::@root');
  });
});
