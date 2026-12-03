/**
 * 【v61/T01 → v62根治/T01】树形态契约测试：
 * 拆段 / 签名判定（isMatLayer / hasRedundantMatChain）/ 收敛剥离（convergeSourcePath）/
 * 显式标记 && 结构签名双条件（isMaterialized）/ 幂等 / 原子节点与 Blob 零丢失 /
 * 真实分类目录（含用户自建重复段）绝不误删 / 失败保留原数据。
 *
 * 纯函数层，不碰 IndexedDB、不读 Blob 字节。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  convergeSourcePath,
  deriveMaterializePath,
  hasRedundantMatChain,
  isMatLayer,
  isMaterialized,
  matPathKey,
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

/** legacy 包覆：wrapSegments 造出的 ::mat:: 父链 + 原子 fileTree。 */
function legacyWrapped(
  mod: LocalMod,
  segments: string[],
  atomTree: FSTreeNode[],
): LocalMod {
  return { ...mod, fileTree: wrapSegments(segments, atomTree, `v61:${mod.id}`) };
}

describe('v62根治/T01-A · 拆段与签名原语', () => {
  it('splitSourceSegments 去 ./ 空段 . .. __root__，保留重复段', () => {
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

  it('isMatLayer / matPathKey 只认 ::mat:: 的 dir，真实目录绝不误判', () => {
    const mat = dir('v61:m1::mat::前置/ModA', 'ModA');
    const real = dir('uuid-1234', 'ModA');
    expect(isMatLayer(mat)).toBe(true);
    expect(matPathKey(mat)).toBe('前置/ModA');
    expect(isMatLayer(real)).toBe(false);
    expect(matPathKey(real)).toBe('');
    expect(isMatLayer(file('f', 'x.txt'))).toBe(false);
  });
});

describe('v62根治/T01-B · 收敛剥离 ::mat:: 冗余父链', () => {
  it('前置/ModA/ModA 形态：剥离工具 mat 层，原子节点与 Blob 引用按引用原样保留', () => {
    const blob = new Blob(['payload']);
    const atomTree = [file('f-manifest', 'manifest.json'), dir('d-content', 'content', [file('f-a', 'a.txt', blob)])];
    const wrapped = legacyWrapped(
      makeMod('m1', { sourcePath: '前置/ModA/' }),
      ['前置', 'ModA'],
      [dir('d-modA-real', 'ModA', atomTree)],
    );
    expect(hasRedundantMatChain(wrapped)).toBe(true);

    const converged = convergeSourcePath(wrapped);
    // 剥离一层后：前置(mat) → ModA(真实)，不再有重复父链。
    expect(converged.fileTree[0].name).toBe('前置');
    expect(converged.fileTree[0].children[0].name).toBe('ModA');
    expect(converged.fileTree[0].children[0].nodeId).toBe('d-modA-real');
    expect(findNode(converged.fileTree, 'f-a')?.data).toBe(blob);
    expect(containsNodeId(converged.fileTree, 'd-content')).toBe(true);
    // 纯函数：入参 fileTree 引用不变。
    expect(wrapped.fileTree).not.toBe(converged.fileTree);
    expect(converged.sourcePathMaterialized).toBe(true);
    expect(hasRedundantMatChain(converged)).toBe(false);
  });

  it('整链被复制两遍：剥离第一轮 mat 链，保留第二轮真实链', () => {
    const atomTree = [file('f', 'x.txt')];
    const wrapped = legacyWrapped(
      makeMod('m2', { sourcePath: '前置/ModA/' }),
      ['前置', 'ModA'],
      [dir('d-pre-real', '前置', [dir('d-modA-real', 'ModA', atomTree)])],
    );
    const converged = convergeSourcePath(wrapped);
    expect(converged.fileTree[0].nodeId).toBe('d-pre-real');
    expect(converged.fileTree[0].children[0].nodeId).toBe('d-modA-real');
    expect(findNode(converged.fileTree, 'f')).not.toBeNull();
  });

  it('无冗余签名的历史 mat 包覆：结构原样保留（真实分类目录不丢）', () => {
    const atomTree = [file('f', 'x.txt')];
    const single = legacyWrapped(makeMod('m3', { sourcePath: 'CP/Mod/' }), ['CP', 'Mod'], atomTree);
    expect(hasRedundantMatChain(single)).toBe(false);
    const converged = convergeSourcePath(single);
    expect(converged.fileTree).toBe(single.fileTree);
    expect(findNode(converged.fileTree, 'f')).not.toBeNull();
    expect(converged.fileTree[0].name).toBe('CP');
    expect(converged.fileTree[0].children[0].name).toBe('Mod');
  });

  it('用户压缩前就存在的重复段（前置/前置）：真实层级，绝不剥离', () => {
    const realTree = [dir('d-real1', '前置', [dir('d-real2', '前置', [file('f', 'x.txt')])])];
    const mod = makeMod('real-repeat', { sourcePath: '前置/前置/', fileTree: realTree });
    expect(hasRedundantMatChain(mod)).toBe(false);
    const converged = convergeSourcePath(mod);
    expect(converged.fileTree).toBe(realTree);
    expect(converged.fileTree[0].children[0].name).toBe('前置');
    expect(findNode(converged.fileTree, 'f')).not.toBeNull();
  });

  it('无 sourcePath / groupPath / rootFolder 的老记录：仅补契约标记，fileTree 原样', () => {
    const tree = [file('f-root', 'manifest.json')];
    const mod = makeMod('legacy', { fileTree: tree, groupPath: '', rootFolder: '' });
    const converged = convergeSourcePath(mod);
    expect(converged.fileTree).toBe(tree);
    expect(converged.sourcePathMaterialized).toBe(true);
  });

  it('脏 sourcePath（NUL 剥离 / 超长不参与）不抛错、不坏数据', () => {
    const tree = [file('f', 'x.txt')];
    const withNul = convergeSourcePath(makeMod('m', { sourcePath: 'CP\0/Mod/', fileTree: tree }));
    expect(withNul.fileTree).toBe(tree);
    const long = 'a'.repeat(5000);
    const withLong = convergeSourcePath(makeMod('m', { sourcePath: long, fileTree: tree }));
    expect(withLong.fileTree).toBe(tree);
  });
});

describe('v62根治/T01-C · 幂等与双条件判定', () => {
  it('收敛两次产物深度相等（第二次纯跳过）', () => {
    const atomTree = [file('f', 'x.txt')];
    const wrapped = legacyWrapped(
      makeMod('idem', { sourcePath: '前置/ModA/' }),
      ['前置', 'ModA'],
      [dir('d-modA-real', 'ModA', atomTree)],
    );
    const once = convergeSourcePath(wrapped);
    const twice = convergeSourcePath(once);
    expect(twice).toEqual(once);
    expect(twice.fileTree).toBe(once.fileTree);
  });

  it('两次独立收敛从同一原始记录得到完全一致快照', () => {
    const build = (): LocalMod => convergeSourcePath(legacyWrapped(
      makeMod('stable', { sourcePath: 'A/B/' }),
      ['A', 'B'],
      [dir('d-b-real', 'B', [file('f-root', 'manifest.json')])],
    ));
    expect(build()).toEqual(build());
  });

  it('isMaterialized = 显式标记 && 无冗余签名（去掉纯名字匹配）', () => {
    const tree = [file('f', 'x.txt')];
    expect(isMaterialized(makeMod('m', { fileTree: tree, sourcePathMaterialized: true }))).toBe(true);
    expect(isMaterialized(makeMod('m', { fileTree: tree, sourcePath: 'CP/' }))).toBe(false);
    // 只有标记、但结构仍有冗余：不算收敛完成。
    const redundant = legacyWrapped(
      makeMod('m', { sourcePath: '前置/ModA/', sourcePathMaterialized: true }),
      ['前置', 'ModA'],
      [dir('d-real', 'ModA', tree)],
    );
    expect(isMaterialized(redundant)).toBe(false);
    expect(isMaterialized(convergeSourcePath(redundant))).toBe(true);
  });

  it('wrapSegments 父链 nodeId 仍由 idBase + 路径键派生（仅历史夹具）', () => {
    const wrapped = wrapSegments(['A', 'B'], [file('f', 'x')], 'v61:m1');
    expect(wrapped[0].nodeId).toBe('v61:m1::mat::A');
    expect(wrapped[0].children[0].nodeId).toBe('v61:m1::mat::A/B');
  });
});
