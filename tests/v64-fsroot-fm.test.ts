// @vitest-environment node
/**
 * 【v64/T04 验收点】压缩前 = 解压后 + 所见即所写：
 * FM 根层逐字 = [前置, 功能, 美化]，进分类 = 模组文件夹，进模组 = 文件；
 * 单份、不重复、不丢层、无包名挂载层。搜索仅名字命中，移动目标同源。
 */
import { describe, expect, it } from 'vitest';
import { FS_ROOT_ID } from '../src/config';
import type { FMPath, FSTreeNode, LocalMod } from '../src/types/workspace';
import { buildTreeFromPaths, findNode } from '../src/utils/fsTree';
import { findDeepNodeHits, collectNodeNames } from '../src/utils/librarySearch';
import { listMoveRootEntries, listMoveChildren } from '../src/utils/moveTargetTree';
import {
  findNodeByPath,
  isInSubtree,
  listVirtualChildren,
  pathDisplayNames,
} from '../src/utils/virtualFS';
import { buildFsRoot, buildIndexRecord } from '../src/utils/unifiedTreeMigration';

const blob = () => new Blob(['x']);

function fixture(): { mods: LocalMod[]; tree: FSTreeNode[] } {
  const tree = buildTreeFromPaths([
    { path: '前置/CheckCompatibility/manifest.json', blob: blob() },
    { path: '前置/CheckCompatibility/content/a.txt', blob: blob() },
    { path: '前置/其他模组/readme.txt', blob: blob() },
    { path: '功能/功能模组/manifest.json', blob: blob() },
    { path: '美化/美化模组/manifest.json', blob: blob() },
  ]);
  const root = buildFsRoot(tree, 'import-test');
  const mods: LocalMod[] = [root];
  for (const [id, sourcePath] of [
    ['cc', '前置/CheckCompatibility/'],
    ['other', '前置/其他模组/'],
    ['feature', '功能/功能模组/'],
    ['beauty', '美化/美化模组/'],
  ] as Array<[string, string]>) {
    mods.push({
      ...root,
      id,
      role: 'mod',
      name: id,
      fileTree: [],
      sourcePath,
    });
  }
  // 逐条通过真实定位逻辑生成 treeRootId / manifestNodeId。
  const indexed = mods.slice(1).map((mod) => buildIndexRecord(mod, tree, 'import-test')!);
  return { mods: [root, ...indexed], tree };
}

const ref = (node: FSTreeNode | undefined): FMPath => [
  { modId: FS_ROOT_ID, nodeId: node!.nodeId },
];

describe('v64/T04 · FM 虚拟根直接列真实分类层', () => {
  it('根层逐字 = [前置, 功能, 美化]；下钻 = 模组文件夹 → 文件，单份无重复', () => {
    const { mods, tree } = fixture();
    const rootChildren = listVirtualChildren([], mods);
    expect(rootChildren.map((node) => node.name).slice().sort()).toEqual(['前置', '功能', '美化']);
    expect(rootChildren.every((node) => node.ref.modId === FS_ROOT_ID && !node.isMountPoint)).toBe(true);

    const pre = tree.find((node) => node.name === '前置')!;
    expect(listVirtualChildren(ref(pre), mods).map((node) => node.name).slice().sort())
      .toEqual(['CheckCompatibility', '其他模组']);

    const cc = pre.children.find((node) => node.name === 'CheckCompatibility')!;
    expect(listVirtualChildren([...ref(pre), ...ref(cc)], mods).map((node) => node.name).sort())
      .toEqual(['content', 'manifest.json']);
    // 压缩前 = 解压后：前置 / CheckCompatibility 各只一份。
    expect(tree.filter((node) => node.name === '前置')).toHaveLength(1);
    expect(pre.children.filter((node) => node.name === 'CheckCompatibility')).toHaveLength(1);
    expect(pathDisplayNames([...ref(pre), ...ref(cc)], mods)).toEqual(['前置', 'CheckCompatibility']);
  });

  it('搜索只按名字命中：祖先「前置」不让后代误命中；面包屑/跳转同源', () => {
    const { mods } = fixture();
    const hits = findDeepNodeHits(mods, '前置');
    expect(hits.map((hit) => hit.name)).toEqual(['前置']);
    expect(hits[0].path).toBe('前置');
    expect(hits[0].modId).toBe(FS_ROOT_ID);
    const names = collectNodeNames(mods[0].fileTree);
    expect(names).toContain('manifest.json');
    expect(names.some((name) => name.includes('/'))).toBe(false);
    // 历史 nodeId:null 会话路径兜底为 FsRoot 根层。
    expect(listVirtualChildren([{ modId: 'legacy', nodeId: null }], mods).map((n) => n.name).slice().sort())
      .toEqual(['前置', '功能', '美化']);
    expect(findNodeByPath([{ modId: 'legacy', nodeId: null }], mods)).not.toBeNull();
  });

  it('移动目标树与 FM 根同源；子树判定按真实节点', () => {
    const { mods, tree } = fixture();
    const pre = tree.find((node) => node.name === '前置')!;
    const cc = pre.children.find((node) => node.name === 'CheckCompatibility')!;
    expect(listMoveRootEntries(mods).map((entry) => entry.name).slice().sort()).toEqual(['前置', '功能', '美化']);
    expect(listMoveChildren(mods, { kind: 'mount', path: ref(pre) }).map((entry) => entry.name).slice().sort())
      .toEqual(['CheckCompatibility', '其他模组']);
    expect(isInSubtree(ref(pre)[0], [...ref(pre), ...ref(cc)][1], mods)).toBe(true);
    expect(isInSubtree(ref(cc)[0], ref(pre)[0], mods)).toBe(false);
    expect(findNode(tree, cc.nodeId)?.name).toBe('CheckCompatibility');
  });
});
