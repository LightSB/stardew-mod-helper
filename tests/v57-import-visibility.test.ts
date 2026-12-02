/**
 * 【v57/BugFix】导入可见性回归。
 * v61 归档投影视图已下线：原「归档树根可见」用例随归档投影一起删除
 * （真实树/挂载点可见性已由 v61-filza-visibility、v61-qa-dom-visibility 覆盖）。
 * 本文件只保留仍有效的「系统垃圾过滤口径」与「挂载点视图可见」断言。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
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

describe('v57/BugFix · 系统垃圾过滤口径（保留有效断言）', () => {
  it('isSystemEntry 口径不误判正常目录名，Thumbs.db 保留', () => {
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
