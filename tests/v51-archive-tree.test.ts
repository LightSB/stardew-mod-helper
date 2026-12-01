/**
 * 【v51/T02】归档树纯函数：
 * - sourcePath + fileTree 逐文件无损还原 zip 原始层级（含「前置」嵌套）；
 * - 只过滤 macOS 垃圾三件套，Thumbs.db 与其他文件全部保留；
 * - __root__ 散文件直达根、同名父目录合并、G1 兜底不去重、G2 祖先路径抑制。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  archivePathDisplayNames,
  archivePathOfNode,
  buildArchiveIndex,
  collectArchiveFiles,
  deriveSourcePath,
  isArchiveRef,
  listArchiveChildren,
  suppressAncestorPaths,
} from '../src/utils/archiveTree';
import { modPathSegments } from '../src/utils/format';

function blob(text: string): Blob {
  return new Blob([text], { type: 'text/plain' });
}

function file(name: string, text = name): FSTreeNode {
  return {
    nodeId: `f-${name}`,
    name,
    kind: 'file',
    children: [],
    data: blob(text),
    size: text.length,
    mime: 'text/plain',
  };
}

function dir(name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId: `d-${name}`, name, kind: 'dir', children, size: 0 };
}

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 10,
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

/** 「前置」多层嵌套夹具：manifest 模组 + 普通文件夹桶 + 根散文件 + 垃圾。 */
function nestedMods(): LocalMod[] {
  return [
    makeMod('m-manifest', {
      name: 'SomeMod',
      rootFolder: 'SomeMod',
      groupPath: '前置',
      sourcePath: '前置/SomeMod/',
      fileTree: [
        file('manifest.json', '{}'),
        dir('content', [file('patch.json', '{}'), dir('deep', [file('a.txt', 'A')])]),
      ],
    }),
    makeMod('m-plain', {
      name: '前置',
      rootFolder: '前置',
      groupPath: '',
      sourcePath: '前置/',
      isPlainFolder: true,
      fileTree: [dir('子目录', [file('readme.txt', 'R')]), file('readme.txt', 'TOP')],
    }),
    makeMod('m-loose', {
      name: 'archive',
      rootFolder: 'archive',
      sourcePath: '__root__/',
      isPlainFolder: true,
      fileTree: [file('loose.txt', 'L')],
    }),
    makeMod('m-junk', {
      name: 'junk',
      rootFolder: '__MACOSX',
      sourcePath: '__MACOSX/',
      fileTree: [file('._junk', 'junk')],
    }),
  ];
}

function names(nodes: Array<{ name: string }>): string[] {
  return nodes.map((node) => node.name);
}

function allFilePaths(index: ReturnType<typeof buildArchiveIndex>): string[] {
  return Array.from(index.byPath.keys()).filter((path) => index.byPath.get(path)?.kind === 'file').sort();
}

describe('v51/T02 · 归档索引无损还原', () => {
  it('复合包逐层还原：父层不剥、两个 mod 共享父目录不产生 -2', () => {
    const mods = [
      makeMod('alpha', {
        rootFolder: 'Alpha', groupPath: 'Mods', sourcePath: 'Mods/Alpha/',
        fileTree: [file('manifest.json'), dir('content', [file('a.txt')])],
      }),
      makeMod('plain', {
        rootFolder: 'Plain', sourcePath: 'Mods/Plain/', isPlainFolder: true,
        fileTree: [file('readme.txt'), dir('docs', [file('x.txt')])],
      }),
      makeMod('loose', { rootFolder: 'zip', sourcePath: '__root__/', fileTree: [file('loose.txt')] }),
    ];
    const index = buildArchiveIndex(mods);
    expect(names(index.roots).filter((name) => name === 'Mods')).toHaveLength(1);
    expect(names(index.roots)).toContain('loose.txt');
    expect(names(index.roots)).not.toContain('Alpha');
    expect(names(listArchiveChildren(index, ['Mods']))).toEqual(['Alpha', 'Plain']);
    expect(names(listArchiveChildren(index, ['Mods', 'Alpha', 'content']))).toEqual(['a.txt']);
    expect(index.byPath.get('Mods/Alpha/content/a.txt')?.archivePath).toBe('Mods/Alpha/content/a.txt');
    expect(index.byPath.get('Mods')?.isSynthetic).toBe(true);
    expect(isArchiveRef(index.byPath.get('Mods')?.ref)).toBe(true);
    expect(index.byPath.get('Mods/Alpha/content/a.txt')?.ref).toEqual({ modId: 'alpha', nodeId: 'f-a.txt' });
    expect(index.filesByPrefix('Mods').map((item) => item.path).sort()).toEqual([
      'Mods/Alpha/content/a.txt',
      'Mods/Alpha/manifest.json',
      'Mods/Plain/docs/x.txt',
      'Mods/Plain/readme.txt',
    ]);
  });

  it('任意层级垃圾不可见；Thumbs.db 与其他文件全部保留', () => {
    const mods = [
      makeMod('m1', {
        rootFolder: 'Root', sourcePath: 'Root/',
        fileTree: [
          file('manifest.json'),
          file('Thumbs.db', 'windows'),
          dir('.DS_Store', [file('hidden.txt')]),
          dir('docs', [file('._side.txt', 'apple'), file('keep.txt', 'keep')]),
          dir('__MACOSX', [file('junk')]),
        ],
      }),
    ];
    const index = buildArchiveIndex(mods);
    const paths = allFilePaths(index);
    expect(paths).toEqual(['Root/Thumbs.db', 'Root/docs/keep.txt', 'Root/manifest.json']);
    expect(paths.some((path) => path.includes('__MACOSX'))).toBe(false);
    expect(paths.some((path) => path.includes('._side.txt'))).toBe(false);
    expect(paths.some((path) => path.includes('.DS_Store'))).toBe(false);
  });

  it('空目录与 ≥4 层深层级逐层可见；纯函数不改入参', () => {
    const fileTree = [dir('Empty'), dir('a', [dir('b', [dir('c', [dir('d', [file('leaf.txt')])])])])];
    const mod = makeMod('deep', { rootFolder: 'Top', sourcePath: 'Top/', fileTree });
    const treeRef = mod.fileTree;
    const nodeRef = fileTree[0];
    const index = buildArchiveIndex([mod]);
    expect(names(listArchiveChildren(index, ['Top']))).toEqual(['Empty', 'a']);
    expect(listArchiveChildren(index, ['Top', 'Empty'])).toEqual([]);
    expect(names(listArchiveChildren(index, ['Top', 'a', 'b', 'c', 'd']))).toEqual(['leaf.txt']);
    collectArchiveFiles([mod], ['Top']);
    archivePathOfNode(mod, 'f-leaf.txt');
    expect(mod.fileTree).toBe(treeRef);
    expect(mod.fileTree[0]).toBe(nodeRef);
    expect(fileTree[0].name).toBe('Empty');
  });
});

describe('v51/T02 · 前置嵌套专项', () => {
  it('根层只有「前置」，逐级下钻与面包屑逐字一致', () => {
    const mods = nestedMods();
    const index = buildArchiveIndex(mods);
    expect(names(index.roots).sort()).toEqual(['loose.txt', '前置']);
    expect(names(index.roots)).not.toContain('SomeMod');
    expect(names(listArchiveChildren(index, ['前置'])).sort()).toEqual(['SomeMod', 'readme.txt', '子目录']);
    expect(names(listArchiveChildren(index, ['前置', 'SomeMod', 'content', 'deep']))).toEqual(['a.txt']);
    expect(archivePathDisplayNames(['前置', 'SomeMod', 'content', 'deep'], mods)).toEqual([
      '前置', 'SomeMod', 'content', 'deep',
    ]);
    expect(archivePathOfNode(mods[0], 'f-a.txt')).toBe('前置/SomeMod/content/deep/a.txt');
    expect(allFilePaths(index)).toEqual([
      'loose.txt',
      '前置/SomeMod/content/deep/a.txt',
      '前置/SomeMod/content/patch.json',
      '前置/SomeMod/manifest.json',
      '前置/readme.txt',
      '前置/子目录/readme.txt',
    ]);
  });

  it('勾选「前置」收集两类 mod 的完整层级；勾选子目录顶层=所选目录', () => {
    const mods = nestedMods();
    const all = collectArchiveFiles(mods, ['前置']).map((item) => item.path).sort();
    expect(all).toEqual([
      '前置/SomeMod/content/deep/a.txt',
      '前置/SomeMod/content/patch.json',
      '前置/SomeMod/manifest.json',
      '前置/readme.txt',
      '前置/子目录/readme.txt',
    ]);
    expect(collectArchiveFiles(mods, ['前置/SomeMod']).map((item) => item.path).sort()).toEqual([
      'SomeMod/content/deep/a.txt',
      'SomeMod/content/patch.json',
      'SomeMod/manifest.json',
    ]);
  });

  it('【G2】祖先 + 后代同时勾选只保留最外层，产物与仅选祖先一致', () => {
    const mods = nestedMods();
    const outer = collectArchiveFiles(mods, ['前置']).map((item) => item.path).sort();
    const both = collectArchiveFiles(mods, ['前置', '前置/SomeMod']).map((item) => item.path).sort();
    expect(both).toEqual(outer);
    expect(suppressAncestorPaths(['前置', '前置/SomeMod', '前置', 'loose.txt'])).toEqual(['前置', 'loose.txt']);
    expect(suppressAncestorPaths(['A', '', 'A/B'])).toEqual(['']);
  });

  it('【G2】suppressAncestorPaths 与顺序无关的边界：空/单项/全重复/祖先链/同名不同层/反序', () => {
    // 空数组与单项
    expect(suppressAncestorPaths([])).toEqual([]);
    expect(suppressAncestorPaths(['A'])).toEqual(['A']);
    // 完全重复项去重
    expect(suppressAncestorPaths(['A', 'A', 'A'])).toEqual(['A']);
    // 祖先链只保留最外层，正序 / 反序一致
    expect(suppressAncestorPaths(['A', 'A/B', 'A/B/C'])).toEqual(['A']);
    expect(suppressAncestorPaths(['A/B/C', 'A/B', 'A'])).toEqual(['A']);
    // 同名不同层按段严格判断，不误吞兄弟；重复段（G1 真实层级）只被其祖先吞
    expect(suppressAncestorPaths(['Mods', 'Mods2'])).toEqual(['Mods', 'Mods2']);
    expect(suppressAncestorPaths(['前置/前置', '前置'])).toEqual(['前置']);
    // 反序：后代在前、祖先在后（用户勾选顺序 [后代, 祖先]）
    expect(suppressAncestorPaths(['前置/SomeMod', '前置'])).toEqual(['前置']);
    expect(suppressAncestorPaths(['前置/SomeMod', '前置/Another', '前置'])).toEqual(['前置']);
    // 空串（归档根）在任意位置吸收全部，重复空串归一
    expect(suppressAncestorPaths(['', 'A/B'])).toEqual(['']);
    expect(suppressAncestorPaths(['A/B', ''])).toEqual(['']);
    expect(suppressAncestorPaths(['', ''])).toEqual(['']);
    expect(suppressAncestorPaths(['./', '/'])).toEqual(['']);
  });

  it('同名顶层预先 -2 规整，不依赖 packTreeToZip 的 latter-wins', () => {
    const mods = [
      makeMod('a', { rootFolder: 'Docs', sourcePath: 'One/Docs/', fileTree: [file('a.txt')] }),
      makeMod('b', { rootFolder: 'Docs', sourcePath: 'Two/Docs/', fileTree: [file('b.txt')] }),
    ];
    expect(collectArchiveFiles(mods, ['One/Docs', 'Two/Docs']).map((item) => item.path).sort()).toEqual([
      'Docs-2/b.txt',
      'Docs/a.txt',
    ]);
  });
});

describe('v51/T02 · G1 存量兜底不去重相邻同名段', () => {
  it('无 sourcePath 时 groupPath + rootFolder 原样拼接，Mods / 前置均不剥层', () => {
    const legacy = makeMod('legacy', { groupPath: '前置', rootFolder: '前置', sourcePath: undefined });
    expect(deriveSourcePath(legacy)).toBe('前置/前置');
    // format.ts 的既有口径会吞掉一层，归档视图刻意不复用它。
    expect(modPathSegments(legacy, { stripGeneric: false })).toEqual(['前置']);
    const index = buildArchiveIndex([{
      ...legacy,
      fileTree: [file('inside.txt')],
    }]);
    expect(names(listArchiveChildren(index, ['前置']))).toEqual(['前置']);
    expect(names(listArchiveChildren(index, ['前置', '前置']))).toEqual(['inside.txt']);

    const modsLegacy = makeMod('mods', { groupPath: 'Mods', rootFolder: 'Mods', sourcePath: undefined });
    expect(deriveSourcePath(modsLegacy)).toBe('Mods/Mods');
    expect(modPathSegments(modsLegacy, { stripGeneric: false })).toEqual(['Mods']);
  });
});
