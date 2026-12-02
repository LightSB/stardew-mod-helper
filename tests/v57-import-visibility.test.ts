/**
 * 【v57/BugFix】复现：导入压缩包后提示成功，但归档树 / 挂载点视图里看不到内容。
 *
 * 本文件是「先复现再修复」的探针：构造刚导入的 LocalMod（带 sourcePath + fileTree），
 * 断言根节点在两套视图里都可见。任一条失败即定位到过滤环节。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  archivePathOfNode,
  buildArchiveIndex,
  deriveSourcePath,
  listArchiveChildren,
} from '../src/utils/archiveTree';
import { buildFolderTree } from '../src/utils/folderTree';
import { isSystemEntry } from '../src/utils/systemEntry';
import { listVirtualChildren } from '../src/utils/virtualFS';

function file(name: string, text = name): FSTreeNode {
  return {
    nodeId: `f-${name}`,
    name,
    kind: 'file',
    children: [],
    data: new Blob([text], { type: 'text/plain' }),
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
    fileTree: [file('manifest.json', '{}'), dir('content', [file('a.txt')])],
    fileCount: 2,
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

function names(nodes: Array<{ name: string }>): string[] {
  return nodes.map((node) => node.name);
}

/** 归档根可见项（与 FileManagerPage.children 根态同源）。 */
function archiveRootNames(mods: LocalMod[]): string[] {
  return names(listArchiveChildren(buildArchiveIndex(mods), []));
}

describe('v57/BugFix · 刚导入的模组在归档树根可见', () => {
  it.each([
    ['Mods/MyMod/', 'Mods'],
    ['前置/Mods/MyMod/', '前置'],
    ['前置/MyMod/', '前置'],
    ['__root__/MyMod/', 'MyMod'],
    ['MyMod/', 'MyMod'],
    ['__root__/', 'manifest.json'],
  ])('sourcePath=%s 时根节点应包含 %s', (sourcePath, expectedRoot) => {
    const mod = makeMod('my-mod', { name: 'MyMod', rootFolder: 'MyMod', sourcePath });
    expect(deriveSourcePath(mod)).toBe(
      sourcePath === '__root__/' ? '' : sourcePath.replace(/^__root__\//, '').replace(/\/$/, ''),
    );
    expect(archiveRootNames([mod])).toContain(expectedRoot);
  });

  it('真实 manifest 模组（前置嵌套）逐级可见', () => {
    const mod = makeMod('manifest-mod', {
      name: 'SomeMod',
      rootFolder: 'SomeMod',
      groupPath: '前置',
      sourcePath: '前置/SomeMod/',
    });
    const index = buildArchiveIndex([mod]);
    expect(names(index.roots)).toEqual(['前置']);
    expect(names(listArchiveChildren(index, ['前置']))).toEqual(['SomeMod']);
    expect(names(listArchiveChildren(index, ['前置', 'SomeMod']))).toContain('manifest.json');
    expect(archivePathOfNode(mod, 'f-a.txt')).toBe('前置/SomeMod/content/a.txt');
  });

  it('普通文件夹 / 散文件虚拟文件夹导入后可见', () => {
    const plain = makeMod('plain', {
      name: 'MyFolder',
      rootFolder: 'MyFolder',
      sourcePath: 'Mods/MyFolder/',
      isPlainFolder: true,
      displayName: 'MyFolder',
      fileTree: [file('readme.txt')],
    });
    const loose = makeMod('loose', {
      name: 'archive.zip',
      rootFolder: 'archive.zip',
      sourcePath: '__root__/',
      isPlainFolder: true,
      displayName: 'archive.zip',
      fileTree: [file('loose.txt')],
    });
    expect(archiveRootNames([plain])).toEqual(['Mods']);
    expect(archiveRootNames([loose])).toEqual(['loose.txt']);
  });

  it('fileCount=0 但 fileTree 有文件的模组不应被树过滤', () => {
    const mod = makeMod('zero-count', {
      rootFolder: 'Zero',
      sourcePath: 'Mods/Zero/',
      fileCount: 0,
    });
    expect(archiveRootNames([mod])).toEqual(['Mods']);
    expect(names(listArchiveChildren(buildArchiveIndex([mod]), ['Mods', 'Zero']))).toContain('manifest.json');
  });

  it('系统垃圾三件套仍过滤，Thumbs.db 与正常目录保留', () => {
    const mod = makeMod('junk', {
      rootFolder: 'Root',
      sourcePath: 'Root/',
      fileTree: [
        file('manifest.json'),
        file('Thumbs.db'),
        file('._side.txt'),
        file('.DS_Store'),
        dir('__MACOSX', [file('junk')]),
        dir('docs', [file('keep.txt')]),
      ],
    });
    const index = buildArchiveIndex([mod]);
    const paths = Array.from(index.byPath.keys()).sort();
    expect(paths).toEqual(['Root', 'Root/Thumbs.db', 'Root/docs', 'Root/docs/keep.txt', 'Root/manifest.json']);
  });

  it('isSystemEntry 口径不误判正常目录名', () => {
    for (const name of ['MyMod', 'Thumbs.db', '前置', 'Mods', '_MyMod', 'my._mod', '.DS_Store2', '__MACOSX2']) {
      expect(isSystemEntry(name)).toBe(false);
    }
    for (const name of ['__MACOSX', '.DS_Store', '._MyMod', 'docs/._x.txt']) {
      expect(isSystemEntry(name)).toBe(true);
    }
  });
});

describe('v57/BugFix · 挂载点视图同样可见', () => {
  it('buildFolderTree / listVirtualChildren 能列出刚导入的模组', () => {
    const mod = makeMod('mount', {
      name: 'MyMod',
      rootFolder: 'MyMod',
      groupPath: 'Mods',
      sourcePath: 'Mods/MyMod/',
    });
    const tree = buildFolderTree([mod]);
    // modPathSegments(stripGeneric) 按既有口径剥掉通用 'Mods' 段，挂载点视图根为模组末级名。
    expect(names(tree.roots)).toContain('MyMod');
    expect(names(listVirtualChildren([], [mod]))).toEqual(['MyMod']);
    expect(names(listVirtualChildren([{ modId: mod.id, nodeId: null }], [mod]))).toContain('manifest.json');
  });
});
