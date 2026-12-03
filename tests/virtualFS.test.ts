/** 【v45】虚拟文件系统纯函数单测：ref 编解码 / 聚合 / 同名 / 子树 / 深度命中。 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod, VirtualNode } from '../src/types/workspace';
import { cloneSubtree, insertNode } from '../src/utils/fsTree';
import { compareVirtualNodesBySort } from '../src/utils/librarySort';
import { findDeepNodeHits } from '../src/utils/librarySearch';
import {
  buildVirtualRoot,
  collectDescendantIds,
  findNodeByPath,
  isInSubtree,
  listVirtualChildren,
  mountPointName,
  parseRefKey,
  pathDisplayNames,
  refToKey,
  resolveRef,
  uniqueName,
} from '../src/utils/virtualFS';

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: '',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 0,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function file(nodeId: string, name: string, size = 12): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['x']), size, mime: 'text/plain' };
}

function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

describe('v45 · ref 编解码', () => {
  it('挂载点与文件节点往返一致，非法 key 返回 null', () => {
    const mount = { modId: 'm1', nodeId: null };
    const node = { modId: 'm1', nodeId: 'n-1' };
    expect(refToKey(mount)).toBe('m1::@root');
    expect(refToKey(node)).toBe('m1::n-1');
    expect(parseRefKey(refToKey(mount))).toEqual(mount);
    expect(parseRefKey(refToKey(node))).toEqual(node);
    expect(parseRefKey('nope')).toBeNull();
    expect(parseRefKey('::n1')).toBeNull();
    expect(parseRefKey('m1::')).toBeNull();
  });
});

describe('v45 · 虚拟根聚合与下钻', () => {
  const mods = [
    makeMod('m1', {
      name: 'NameOne',
      displayName: '展示名一',
      rootFolder: 'RootOne',
      fileTree: [dir('d1', '子目录', [file('f1', 'a.json')]), file('f2', 'manifest.json')],
    }),
    makeMod('m2', {
      name: '散文件',
      rootFolder: '__root__/',
      isPlainFolder: true,
      fileTree: [file('f3', 'loose.txt')],
    }),
  ];

  it('虚拟根列出全部挂载点，显示名按 rootFolder ?? name（真实文件夹名）', () => {
    const root = buildVirtualRoot(mods);
    expect(root.name).toBe('全部文件');
    expect(root.ref).toEqual({ modId: '', nodeId: null });
    const nodes = listVirtualChildren([], mods);
    expect(nodes.map((node) => node.name)).toEqual(['RootOne', '__root__/']);
    expect(nodes.every((node) => node.isMountPoint)).toBe(true);
    expect(nodes[0].mod?.id).toBe('m1');
  });

  it('下钻到挂载点根与子目录，跨 modId 路径返回空', () => {
    const mount = { modId: 'm1', nodeId: null };
    const rootChildren = listVirtualChildren([mount], mods);
    expect(rootChildren.map((node) => node.name)).toEqual(['子目录', 'manifest.json']);
    const subChildren = listVirtualChildren([mount, { modId: 'm1', nodeId: 'd1' }], mods);
    expect(subChildren.map((node) => node.name)).toEqual(['a.json']);
    expect(subChildren[0].source?.nodeId).toBe('f1');
    expect(listVirtualChildren([mount, { modId: 'm2', nodeId: 'd1' }], mods)).toEqual([]);
  });

  it('resolveRef / findNodeByPath / pathDisplayNames 口径一致', () => {
    expect(resolveRef({ modId: 'm1', nodeId: 'f1' }, mods)?.name).toBe('a.json');
    expect(resolveRef({ modId: 'm1', nodeId: null }, mods)).toBeNull();
    expect(resolveRef({ modId: 'm1', nodeId: 'missing' }, mods)).toBeNull();
    const byPath = findNodeByPath([{ modId: 'm1', nodeId: null }, { modId: 'm1', nodeId: 'd1' }], mods);
    expect(byPath && 'nodeId' in byPath && byPath.nodeId).toBe('d1');
    expect(pathDisplayNames([{ modId: 'm1', nodeId: null }, { modId: 'm1', nodeId: 'd1' }], mods))
      .toEqual(['RootOne', '子目录']);
  });

  it('挂载点显示名优先级：rootFolder > name > displayName，空值回退不空白', () => {
    // 口径变更：优先文件树层级名，不再显示 manifest 模组名 / displayName。
    expect(mountPointName(makeMod('x', { name: 'N', rootFolder: 'R', displayName: 'D' }))).toBe('R');
    expect(mountPointName(makeMod('x', { name: 'N', rootFolder: 'R' }))).toBe('R');
    expect(mountPointName(makeMod('x', { name: 'N', rootFolder: undefined }))).toBe('N');
    expect(mountPointName(makeMod('x', { name: 'N', rootFolder: '' }))).toBe('N');
    expect(mountPointName(makeMod('x', { name: '', rootFolder: '  ', displayName: 'D' }))).toBe('D');
  });
});

describe('v45 · 同名规整（绝不静默覆盖）', () => {
  it('扩展名前加 -2/-3，目录与无扩展名 likewise', () => {
    const siblings = [file('1', 'a.json'), dir('2', 'docs'), file('3', 'a-2.json'), file('4', '.gitignore')];
    expect(uniqueName(siblings, 'a.json')).toBe('a-3.json');
    expect(uniqueName(siblings, 'docs')).toBe('docs-2');
    expect(uniqueName(siblings, 'new.txt')).toBe('new.txt');
    expect(uniqueName(siblings, '.gitignore')).toBe('.gitignore-2');
  });
});

describe('v45 · 子树判定', () => {
  const mods = [makeMod('m1', {
    fileTree: [dir('d1', 'A', [dir('d2', 'B', [file('f1', 'c.txt')]), file('f2', 'd.txt')])],
  }), makeMod('m2', { fileTree: [dir('d9', 'X')] })];

  it('收集全部后代 nodeId（不含自身）', () => {
    expect([...collectDescendantIds(mods[0].fileTree[0])].sort()).toEqual(['d2', 'f1', 'f2']);
  });

  it('自身与后代判定为子树内，兄弟 / 跨包 / 挂载点目标不误判', () => {
    const source = { modId: 'm1', nodeId: 'd1' };
    expect(isInSubtree(source, source, mods)).toBe(true);
    expect(isInSubtree(source, { modId: 'm1', nodeId: 'f1' }, mods)).toBe(true);
    expect(isInSubtree(source, { modId: 'm1', nodeId: null }, mods)).toBe(false);
    expect(isInSubtree(source, { modId: 'm2', nodeId: 'd9' }, mods)).toBe(false);
    expect(isInSubtree({ modId: 'm1', nodeId: null }, { modId: 'm1', nodeId: 'd1' }, mods)).toBe(true);
    expect(isInSubtree({ modId: 'm1', nodeId: 'f2' }, { modId: 'm1', nodeId: 'f1' }, mods)).toBe(false);
  });
});

describe('v45 · insertNode / cloneSubtree', () => {
  it('insertNode 保留原 nodeId，插到根或指定父目录', () => {
    const original = dir('d1', 'A', [file('f1', 'x.txt')]);
    const moved = insertNode([original], null, original);
    expect(moved[0].nodeId).toBe('d1');
    const nested = insertNode([original], 'd1', file('f2', 'y.txt'));
    expect(nested[0].children.map((node) => node.nodeId)).toEqual(['f1', 'f2']);
    expect(original.children).toHaveLength(1);
  });

  it('cloneSubtree 整棵子树重生成 nodeId，Blob 仅共享引用', () => {
    const blob = new Blob(['hello']);
    const source = dir('d1', 'A', [dir('d2', 'B', [{ nodeId: 'f1', name: 'x.txt', kind: 'file', children: [], data: blob, size: 5 }])]);
    const cloned = cloneSubtree(source);
    expect(cloned.nodeId).not.toBe('d1');
    expect(cloned.children[0].nodeId).not.toBe('d2');
    expect(cloned.children[0].children[0].nodeId).not.toBe('f1');
    expect(cloned.children[0].children[0].data).toBe(blob);
    expect(cloned.name).toBe('A');
  });
});

describe('v45 · findDeepNodeHits（仅定位不勾选）', () => {
  it('按文件名 / 文件夹名命中；路径前缀不再命中；空 query 返回空', () => {
    const mods = [makeMod('m1', {
      fileTree: [dir('d1', 'Textures', [file('f1', 'wood.png'), file('f2', 'note.txt')])],
    })];
    expect(findDeepNodeHits(mods, '')).toEqual([]);
    expect(findDeepNodeHits(mods, 'WOOD').map((hit) => hit.nodeId)).toEqual(['f1']);
    expect(findDeepNodeHits(mods, 'textures')[0]).toMatchObject({ nodeId: 'd1', path: 'Textures' });
    // 【v62根治/T05】收紧：'textures/wood' 不是任何节点的名字，不再产生命中。
    expect(findDeepNodeHits(mods, 'textures/wood')).toEqual([]);
    // path 字段仍完整回填，供命中后精确定位跳转。
    expect(findDeepNodeHits(mods, 'wood')[0].path).toBe('Textures/wood.png');
  });
});

describe('显示口径修正 · 虚拟节点默认按名称排序', () => {
  const nodes: VirtualNode[] = [
    { ref: { modId: 'm', nodeId: null }, name: 'zeta', kind: 'dir', isMountPoint: true, size: 0 },
    { ref: { modId: 'm', nodeId: 'f2' }, name: 'b.json', kind: 'file', isMountPoint: false, size: 1 },
    { ref: { modId: 'm', nodeId: 'd1' }, name: 'alpha', kind: 'dir', isMountPoint: false, size: 0 },
    { ref: { modId: 'm', nodeId: 'f1' }, name: 'a.json', kind: 'file', isMountPoint: false, size: 1 },
  ];

  it('文件夹在前、名称升序，非 name 模式退化为按名称且不改动原数组', () => {
    const expected = ['alpha', 'zeta', 'a.json', 'b.json'];
    expect([...nodes].sort((a, b) => compareVirtualNodesBySort(a, b, 'name')).map((n) => n.name))
      .toEqual(expected);
    expect([...nodes].sort((a, b) => compareVirtualNodesBySort(a, b, 'modId')).map((n) => n.name))
      .toEqual(expected);
    expect(nodes.map((n) => n.name)).toEqual(['zeta', 'b.json', 'alpha', 'a.json']);
  });
});
