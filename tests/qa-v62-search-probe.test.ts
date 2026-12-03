// @vitest-environment node
/** QA 独立探针：搜索收紧只按 node.name；sourcePath 元数据不命中；ID 列表/Thumbs.db 零回归。 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { buildTreeFromPaths } from '../src/utils/fsTree';
import {
  findDeepNodeHits,
  matchesLibraryMod,
  parseIdListQuery,
  searchLibrary,
  searchLibraryByIds,
} from '../src/utils/librarySearch';

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name: id, author: 'QA', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
  };
}

describe('QA-v62 独立探针 · 搜索收紧', () => {
  it('findDeepNodeHits：搜「前置」只返回名字含前置的节点，祖先路径不再误伤后代', () => {
    const mod = makeMod('qa-search', {
      sourcePath: '前置/ModA/',
      fileTree: buildTreeFromPaths([
        { path: '前置/ModA/manifest.json', blob: new Blob(['{}']) },
        { path: '前置/ModA/content/a.txt', blob: new Blob(['A']) },
        { path: '前置/ModA/前置说明.md', blob: new Blob(['B']) },
      ]),
    });
    const hits = findDeepNodeHits([mod], '前置');
    expect(hits.map((hit) => hit.name).sort()).toEqual(['前置', '前置说明.md']);
    for (const name of ['ModA', 'manifest.json', 'content', 'a.txt']) {
      expect(hits.some((hit) => hit.name === name), `${name} 不应因祖先路径前缀命中`).toBe(false);
    }
    // path 字段仍回填供跳转。
    expect(hits.find((hit) => hit.name === '前置说明.md')?.path).toBe('前置/ModA/前置说明.md');
  });

  it('matchesLibraryMod：sourcePath 独有词不命中；真实 fileTree 分类目录仍命中；searchLibrary 同口径', () => {
    const metaOnly = makeMod('qa-meta', { name: 'Alpha', sourcePath: '前置/功能/', fileTree: [] });
    expect(matchesLibraryMod(metaOnly, '前置')).toBe(false);
    expect(matchesLibraryMod(metaOnly, '功能')).toBe(false);
    expect(searchLibrary([metaOnly], { query: '前置' })).toHaveLength(0);

    const realFolder = makeMod('qa-real', {
      name: 'Beta', sourcePath: '无关元数据/',
      fileTree: buildTreeFromPaths([{ path: '前置/功能/x.txt', blob: new Blob(['x']) }]),
    });
    expect(matchesLibraryMod(realFolder, '前置')).toBe(true);
    expect(searchLibrary([realFolder], { query: '前置' }).map((hit) => hit.id)).toEqual(['qa-real']);
  });

  it('多关键词与 ID 列表搜索零回归；Thumbs.db 仍可命中', () => {
    const withThumb = makeMod('qa-thumb', {
      name: 'ThumbPack', displayName: '美化 2400', nexusModIds: [2400],
      fileTree: [dirNode('qa-thumb-dir', 'Thumbs.db')],
    });
    expect(matchesLibraryMod(withThumb, 'thumbs.db')).toBe(true);
    expect(findDeepNodeHits([withThumb], 'Thumbs.db').map((hit) => hit.nodeId)).toEqual(['qa-thumb-dir']);

    expect(parseIdListQuery('2400, 1234')).toEqual([1234, 2400]);
    expect(parseIdListQuery('https://www.nexusmods.com/stardewvalley/mods/2400')).toEqual([2400]);
    expect(parseIdListQuery('前置')).toBeNull();
    expect(searchLibraryByIds([withThumb], [2400]).map((hit) => hit.id)).toEqual(['qa-thumb']);
    // 多关键词按 trim/lowercase 子串口径，空格不拆 AND。
    expect(matchesLibraryMod(withThumb, '美化 2400')).toBe(true);
  });
});

function dirNode(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'dir', children: [], size: 0 };
}
