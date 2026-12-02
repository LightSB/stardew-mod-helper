// @vitest-environment jsdom
/**
 * 【QA 独立探针 · v51】严过关（Yan）独立验证：不复用工程师测试夹具，
 * 用自造复合包与自造 LocalMod 逐项验证导入字段、垃圾过滤、G1 段口径与 fsTree 红线。
 * v61 归档投影视图已下线：原归档树/前缀抑制用例删除
 * （真实树可见性由 v61-filza-visibility、v61-qa-dom-visibility 覆盖）。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseModsZip } from '../src/services/zipService';
import { buildTreeFromPaths } from '../src/utils/fsTree';
import { modPathSegments } from '../src/utils/format';
import { deriveMaterializePath } from '../src/utils/sourcePathMaterialize';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

function qaFile(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['x']), size: 1, mime: 'text/plain' };
}

function qaMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'QA',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 0,
    totalSize: 0,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    manifestFoundPath: '',
    manifestDepth: -1,
    ...overrides,
  } as LocalMod;
}

function qaManifest(name: string, uid: string): string {
  return JSON.stringify({ Name: name, UniqueID: uid, UpdateKeys: ['Nexus:777'] });
}

async function qaZip(entries: Record<string, string>): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], 'qa-probe.zip', { type: 'application/zip' });
}

function collectNames(nodes: FSTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: FSTreeNode[]): void => {
    for (const node of list) {
      out.push(node.name);
      if (node.kind === 'dir') {
        walk(Array.isArray(node.children) ? node.children : []);
      }
    }
  };
  walk(nodes);
  return out;
}

describe('QA 独立探针 · 完整文件树导入字段与垃圾过滤', () => {
  it('自造复合包：导入字段逐字正确，垃圾全无、正常文件一个不少', async () => {
    const input = await qaZip({
      '前置/SomeMod/manifest.json': qaManifest('SomeMod', 'qa.some'),
      '前置/SomeMod/content/a/b/c/d/e.txt': 'DEEP',
      '前置/AnotherMod/manifest.json': qaManifest('AnotherMod', 'qa.another'),
      '前置/AnotherMod/notes.txt': 'NOTES',
      '前置/.gitignore': 'IGNORE',
      '前置/Thumbs.db': 'WIN',
      '前置/sub/keep.txt': 'KEEP',
      '前置/sub/.DS_Store': 'CACHE',
      '__MACOSX/meta/foo.txt': 'JUNK',
      'Mods/Plain/content.txt': 'PLAIN',
      'Thumbs.db': 'WINROOT',
      'loose.txt': 'LOOSE',
    });

    const outcome = await parseModsZip(input, 'folder-zip');
    expect(outcome.skipped).toEqual([]);

    const some = outcome.mods.find((m) => m.uniqueId === 'qa.some');
    expect(some).toBeDefined();
    expect(some?.sourcePath).toBe('前置/SomeMod/');
    expect(some?.rootFolder).toBe('SomeMod');
    expect(some?.groupPath).toBe('前置');
    expect(outcome.mods.find((m) => m.uniqueId === 'qa.another')?.sourcePath).toBe('前置/AnotherMod/');

    // 端到端垃圾过滤：遍历真实 fileTree，垃圾节点不存在、正常文件一个不少。
    const names = outcome.mods.flatMap((mod) => collectNames(mod.fileTree));
    for (const kept of ['manifest.json', 'e.txt', 'notes.txt', '.gitignore', 'Thumbs.db', 'keep.txt', 'content.txt', 'loose.txt']) {
      expect(names).toContain(kept);
    }
    for (const junk of ['__MACOSX', 'meta', 'foo.txt', '.DS_Store']) {
      expect(names).not.toContain(junk);
    }
  });
});

describe('QA 独立探针 · G1 老数据段口径（保留 format 对照）', () => {
  it('实体化保留重复段，format.ts 相邻同名段去重会吞掉一层（对照口径保留）', () => {
    const oldPre = qaMod('old-pre', {
      groupPath: '前置',
      rootFolder: '前置',
      fileTree: [qaFile('f1', 'a.txt')],
    });
    const oldMods = qaMod('old-mods', {
      groupPath: 'Mods',
      rootFolder: 'Mods',
      fileTree: [qaFile('f2', 'b.txt')],
    });

    // v61 实体化父链原样保留重复段；对照 format.ts 的去重口径。
    expect(deriveMaterializePath(oldPre)).toBe('前置/前置');
    expect(deriveMaterializePath(oldMods)).toBe('Mods/Mods');
    expect(modPathSegments(oldPre, { stripGeneric: false })).toEqual(['前置']);
    expect(modPathSegments(oldMods, { stripGeneric: false })).toEqual(['Mods']);
  });
});

describe('QA 独立探针 · 红线', () => {
  it('fsTree.buildTreeFromPaths 自身仍不过滤任何垃圾（v4-extra 红线）', () => {
    const tree = buildTreeFromPaths([
      { path: 'a/.DS_Store', blob: new Blob(['1']) },
      { path: 'a/Thumbs.db', blob: new Blob(['2']) },
      { path: 'a/._x', blob: new Blob(['3']) },
      { path: 'a/keep.txt', blob: new Blob(['4']) },
    ]);
    const root = tree[0];
    expect(root.name).toBe('a');
    expect(root.children.map((c) => c.name).sort()).toEqual(['._x', '.DS_Store', 'Thumbs.db', 'keep.txt'].sort());
  });
});
