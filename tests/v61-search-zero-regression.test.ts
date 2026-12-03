/**
 * 【v61/T05 → v62根治/T05】搜索收紧（用户明确授权解除"四函数零改动"硬约束）。
 *
 * 新口径：
 * - findDeepNodeHits **仅按 node.name 匹配**：输入关键词只出现名字匹配的文件夹/文件；
 *   祖先路径前缀（如 前置/ModA/…）不再让整类后代命中。
 * - matchesLibraryMod 保留原匹配字段，但移除 sourcePath（纯元数据，不是用户可见文件名）。
 * - parseIdListQuery / searchLibraryByIds 语义不变（ID 列表搜索不受影响）。
 * - Thumbs.db 仍可命中，系统垃圾过滤口径不变。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  findDeepNodeHits,
  matchesLibraryMod,
  parseIdListQuery,
  searchLibraryByIds,
} from '../src/utils/librarySearch';
import { buildTreeFromPaths } from '../src/utils/fsTree';

function file(nodeId: string, name: string, data?: Blob): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], ...(data ? { data } : {}), size: 1 };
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

const rawMods: LocalMod[] = [
  makeMod('m1', {
    name: '美化包2400',
    displayName: '前置美化2400',
    sourcePath: '前置/美化/',
    nexusModIds: [2400],
    fileTree: [
      file('f-manifest', 'manifest.json'),
      dir('d-cfg', 'config', [file('f-cfg', 'config.json')]),
      file('f-thumbs', 'Thumbs.db'),
    ],
  }),
  makeMod('m2', {
    name: '功能包',
    sourcePath: '前置/功能/',
    isPlainFolder: true,
    fileTree: [file('f-fn', 'feature.json')],
  }),
  makeMod('m3', {
    name: '散文件',
    sourcePath: '__root__/',
    isPlainFolder: true,
    fileTree: [file('f-loose', 'loose.txt')],
  }),
];

/** query 归一化：searchLibrary 用 trim + lowercase（空格即多关键词与语义）。 */
function nq(query: string): string {
  return query.trim().toLowerCase();
}

describe('v62根治/T05-A · findDeepNodeHits 仅按节点名匹配', () => {
  it('祖先名前缀不再让后代命中：搜「前置」只有名字含前置的节点出现', () => {
    const mods = [
      makeMod('nested', {
        sourcePath: '前置/ModA/',
        sourcePathMaterialized: true,
        fileTree: buildTreeFromPaths([
          { path: '前置/ModA/manifest.json', blob: new Blob(['{}']) },
          { path: '前置/ModA/content/a.txt', blob: new Blob(['A']) },
          { path: '前置/ModA/前置说明.txt', blob: new Blob(['B']) },
        ]),
      }),
    ];
    const hits = findDeepNodeHits(mods, '前置');
    expect(hits.map((hit) => hit.name).sort()).toEqual(['前置', '前置说明.txt']);
    // 关键回归：manifest.json / content / a.txt / ModA 不得因路径前缀命中。
    expect(hits.some((hit) => hit.name === 'manifest.json')).toBe(false);
    expect(hits.some((hit) => hit.name === 'content')).toBe(false);
    expect(hits.some((hit) => hit.name === 'a.txt')).toBe(false);
    expect(hits.some((hit) => hit.name === 'ModA')).toBe(false);
  });

  it('真实文件名/文件夹名仍精确命中，path 字段仍回填供定位跳转', () => {
    const hits = findDeepNodeHits(rawMods, 'config');
    expect(hits.some((hit) => hit.nodeId === 'd-cfg' && hit.path === 'config')).toBe(true);
    expect(hits.some((hit) => hit.nodeId === 'f-cfg' && hit.path === 'config/config.json')).toBe(true);
    // 路径含 config 但名字不含 → 不命中（收紧口径）。
    expect(hits.some((hit) => hit.nodeId === 'f-manifest')).toBe(false);
  });

  it('空 query 恒返回空', () => {
    expect(findDeepNodeHits(rawMods, '')).toEqual([]);
    expect(findDeepNodeHits(rawMods, '   ')).toEqual([]);
  });
});

describe('v62根治/T05-B · matchesLibraryMod 移除 sourcePath 元数据命中', () => {
  it('sourcePath 独有的分类名不再命中卡片；fileTree 真实目录名仍命中', () => {
    const metaOnly = makeMod('meta-only', { name: 'PlainMod', sourcePath: '前置/元数据/' });
    expect(matchesLibraryMod(metaOnly, nq('前置'))).toBe(false);

    const realFolder = makeMod('real-folder', {
      name: 'PlainMod2',
      sourcePath: '前置/元数据/',
      sourcePathMaterialized: true,
      fileTree: buildTreeFromPaths([{ path: '前置/元数据/x.txt', blob: new Blob(['x']) }]),
    });
    expect(matchesLibraryMod(realFolder, nq('前置'))).toBe(true);
  });

  it('原有元数据匹配字段（name / displayName / manifest.Name / ID）全部保留', () => {
    expect(matchesLibraryMod(rawMods[0], nq('美化包2400'))).toBe(true);
    expect(matchesLibraryMod(rawMods[0], nq('前置美化2400'))).toBe(true);
    expect(matchesLibraryMod(rawMods[0], nq('2400'))).toBe(true);
    expect(matchesLibraryMod(rawMods[0], nq('config'))).toBe(true);
  });
});

describe('v62根治/T05-C · ID 列表语义零改', () => {
  it('parseIdListQuery 口径零改', () => {
    expect(parseIdListQuery('2400, 1234')).toEqual([1234, 2400]);
    expect(parseIdListQuery('239')).toBeNull();
    expect(parseIdListQuery('abc')).toBeNull();
    expect(parseIdListQuery('')).toBeNull();
  });

  it('searchLibraryByIds 命中集合零改', () => {
    const ids = searchLibraryByIds(rawMods, [2400]).map((hit) => hit.id);
    expect(ids).toEqual(['m1']);
    expect(ids).toContain('m1');
  });
});

describe('v62根治/T05-D · 过滤口径不变（Thumbs.db 保留）', () => {
  it('Thumbs.db 仍可被搜索命中，系统垃圾不额外扩大过滤', () => {
    expect(matchesLibraryMod(rawMods[0], nq('Thumbs.db'))).toBe(true);
    expect(findDeepNodeHits(rawMods, 'Thumbs.db').some((hit) => hit.nodeId === 'f-thumbs')).toBe(true);
  });
});
