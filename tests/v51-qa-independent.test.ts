// @vitest-environment jsdom
/**
 * 【QA 独立探针 · v51】严过关（Yan）独立验证：不复用工程师测试夹具，
 * 用自造复合包与自造 LocalMod 逐项验证 8 项重点，含工程师未覆盖的反序 G2 场景。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseModsZip } from '../src/services/zipService';
import {
  archivePathDisplayNames,
  buildArchiveIndex,
  collectArchiveFiles,
  deriveSourcePath,
  listArchiveChildren,
  suppressAncestorPaths,
} from '../src/utils/archiveTree';
import { buildTreeFromPaths } from '../src/utils/fsTree';
import { modPathSegments } from '../src/utils/format';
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

describe('QA 独立探针 · 完整文件树 / 前置嵌套', () => {
  it('自造复合包：根层无平铺 SomeMod、共享前置合并、5 层下钻、面包屑逐字、垃圾全无、Thumbs.db/隐藏文件保留', async () => {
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

    const index = buildArchiveIndex(outcome.mods);
    expect(listArchiveChildren(index, []).map((n) => n.name).sort()).toEqual(
      ['Mods', 'Thumbs.db', 'loose.txt', '前置'].sort(),
    );
    // 两个 manifest mod 共享前置：前置下无 SomeMod-2 / AnotherMod-2
    expect(listArchiveChildren(index, ['前置']).map((n) => n.name).sort()).toEqual(
      ['.gitignore', 'AnotherMod', 'SomeMod', 'Thumbs.db', 'sub'].sort(),
    );
    // 5 层深层级逐级可下钻
    for (const p of [
      '前置/SomeMod/content',
      '前置/SomeMod/content/a',
      '前置/SomeMod/content/a/b',
      '前置/SomeMod/content/a/b/c',
      '前置/SomeMod/content/a/b/c/d',
    ]) {
      expect(index.byPath.get(p)?.kind).toBe('dir');
    }
    expect(listArchiveChildren(index, ['前置/SomeMod/content/a/b/c/d']).map((n) => n.name)).toEqual(['e.txt']);
    expect(archivePathDisplayNames(['前置', '前置/SomeMod', '前置/SomeMod/content'], outcome.mods)).toEqual([
      '前置',
      'SomeMod',
      'content',
    ]);

    const files = [...index.byPath.entries()]
      .filter(([, node]) => node.kind === 'file')
      .map(([path]) => path)
      .sort();
    expect(files).toEqual(
      [
        'Mods/Plain/content.txt',
        'Thumbs.db',
        'loose.txt',
        '前置/.gitignore',
        '前置/AnotherMod/manifest.json',
        '前置/AnotherMod/notes.txt',
        '前置/SomeMod/content/a/b/c/d/e.txt',
        '前置/SomeMod/manifest.json',
        '前置/Thumbs.db',
        '前置/sub/keep.txt',
      ].sort(),
    );
    expect(files.some((p) => p.includes('__MACOSX') || p.includes('.DS_Store'))).toBe(false);

    const whole = collectArchiveFiles(outcome.mods, ['前置']).map((i) => i.path).sort();
    expect(whole).toEqual(
      [
        '前置/.gitignore',
        '前置/AnotherMod/manifest.json',
        '前置/AnotherMod/notes.txt',
        '前置/SomeMod/content/a/b/c/d/e.txt',
        '前置/SomeMod/manifest.json',
        '前置/Thumbs.db',
        '前置/sub/keep.txt',
      ].sort(),
    );
    expect(whole.some((p) => p.startsWith('SomeMod/'))).toBe(false);
    expect(whole.some((p) => p.includes('前置/前置/'))).toBe(false);
    expect(whole).not.toContain('loose.txt');

    expect(collectArchiveFiles(outcome.mods, ['前置/SomeMod']).map((i) => i.path).sort()).toEqual(
      ['SomeMod/content/a/b/c/d/e.txt', 'SomeMod/manifest.json'].sort(),
    );
  });
});

describe('QA 独立探针 · G1 老数据兜底', () => {
  it('无 sourcePath 时 groupPath + rootFolder 原样拼接；对照 format.ts 会吞层，archiveTree 不误用', () => {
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

    expect(deriveSourcePath(oldPre)).toBe('前置/前置');
    expect(deriveSourcePath(oldMods)).toBe('Mods/Mods');
    // format.ts 的相邻同名段去重会吞掉一层——证明 archiveTree 绝不能复用它
    expect(modPathSegments(oldPre, { stripGeneric: false })).toEqual(['前置']);
    expect(modPathSegments(oldMods, { stripGeneric: false })).toEqual(['Mods']);

    const index = buildArchiveIndex([oldPre, oldMods]);
    expect([...index.byPath.keys()].filter((p) => index.byPath.get(p)?.kind === 'file').sort()).toEqual(
      ['Mods/Mods/b.txt', '前置/前置/a.txt'].sort(),
    );
    expect(listArchiveChildren(index, []).map((n) => n.name).sort()).toEqual(['Mods', '前置'].sort());
  });
});

describe('QA 独立探针 · G2 前缀抑制（含工程师未覆盖的反序）', () => {
  const mods = [
    qaMod('m1', {
      rootFolder: 'SomeMod',
      sourcePath: '前置/SomeMod/',
      fileTree: [qaFile('f1', 'manifest.json')],
    }),
    qaMod('m2', {
      rootFolder: 'root',
      sourcePath: '前置/',
      fileTree: [qaFile('f2', 'readme.txt')],
    }),
  ];

  it('正序（祖先在前）与工程师用例一致', () => {
    expect(suppressAncestorPaths(['前置', '前置/SomeMod', '前置'])).toEqual(['前置']);
    expect(collectArchiveFiles(mods, ['前置', '前置/SomeMod']).map((i) => i.path).sort()).toEqual(
      collectArchiveFiles(mods, ['前置']).map((i) => i.path).sort(),
    );
  });

  it('反序（后代在前、祖先在后）：也应只保留最外层，产物与仅选祖先一致', () => {
    // 需求意图：无论勾选先后，祖先+后代同时勾选都不重复写入。
    expect(suppressAncestorPaths(['前置/SomeMod', '前置'])).toEqual(['前置']);
    expect(collectArchiveFiles(mods, ['前置/SomeMod', '前置']).map((i) => i.path).sort()).toEqual(
      collectArchiveFiles(mods, ['前置']).map((i) => i.path).sort(),
    );
  });

  it('空串吸收全部后代；兄弟路径互不吞', () => {
    expect(suppressAncestorPaths(['前置/SomeMod', ''])).toEqual(['']);
    expect(suppressAncestorPaths(['Mods', 'Mods2'])).toEqual(['Mods', 'Mods2']);
  });
});

describe('QA 独立探针 · 红线与同名顶层', () => {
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

  it('同名顶层预先 -2 规整；两个 mod 共享父目录不产生 -2', () => {
    const two = [
      qaMod('a', { rootFolder: 'Docs', sourcePath: 'One/Docs/', fileTree: [qaFile('f1', 'x.txt')] }),
      qaMod('b', { rootFolder: 'Docs', sourcePath: 'Two/Docs/', fileTree: [qaFile('f2', 'y.txt')] }),
    ];
    expect(collectArchiveFiles(two, ['One/Docs', 'Two/Docs']).map((i) => i.path).sort()).toEqual([
      'Docs-2/y.txt',
      'Docs/x.txt',
    ]);

    const shared = [
      qaMod('s1', { rootFolder: 'Alpha', sourcePath: 'Mods/Alpha/', fileTree: [qaFile('g1', 'a.txt')] }),
      qaMod('s2', { rootFolder: 'Plain', sourcePath: 'Mods/Plain/', fileTree: [qaFile('g2', 'b.txt')] }),
    ];
    const index = buildArchiveIndex(shared);
    expect(listArchiveChildren(index, []).map((n) => n.name)).toEqual(['Mods']);
    expect(listArchiveChildren(index, ['Mods']).map((n) => n.name).sort()).toEqual(['Alpha', 'Plain']);
  });
});
