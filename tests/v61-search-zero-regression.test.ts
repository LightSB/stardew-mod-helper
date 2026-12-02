/**
 * 【v61/T05 · 硬约束】多关键词搜索四函数零回归：
 * matchesLibraryMod / findDeepNodeHits / parseIdListQuery / searchLibraryByIds 代码零改动；
 * 实体化后口径「命中只增不减」——原命中一条不丢，父链节点只新增命中。
 * 多关键词组合 + ID 列表 + Thumbs.db 保留 + 系统垃圾过滤口径用例。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  findDeepNodeHits,
  matchesLibraryMod,
  parseIdListQuery,
  searchLibraryByIds,
} from '../src/utils/librarySearch';
import { materializeSourcePath } from '../src/utils/sourcePathMaterialize';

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

describe('v61/T05-A · matchesLibraryMod 命中只增不减', () => {
  it('实体化前后：原命中集合完全是子集', () => {
    const migrated = rawMods.map((mod) => materializeSourcePath(mod));
    const queries = ['前置', '美化', '2400', 'config', 'Thumbs.db', '不存在的关键字xyz'];
    for (const query of queries) {
      const before = rawMods.filter((mod) => matchesLibraryMod(mod, nq(query))).map((mod) => mod.id);
      const after = migrated.filter((mod) => matchesLibraryMod(mod, nq(query))).map((mod) => mod.id);
      for (const id of before) {
        expect(after, `query=${query} 原命中 ${id} 丢失`).toContain(id);
      }
    }
  });

  it('多关键词组合 "前置 美化 2400" 命中集合稳定（口径零改、只增不减）', () => {
    const migrated = rawMods.map((mod) => materializeSourcePath(mod));
    // matches 口径：整串子串匹配（空格按字面），迁移前后必须用完全相同的 query 归一化。
    for (const query of ['前置 美化 2400', '前置 美化', '美化 2400']) {
      const before = rawMods.filter((mod) => matchesLibraryMod(mod, nq(query))).map((mod) => mod.id);
      const after = migrated.filter((mod) => matchesLibraryMod(mod, nq(query))).map((mod) => mod.id);
      for (const id of before) {
        expect(after, `query=${query} 原命中 ${id} 丢失`).toContain(id);
      }
    }
    // 单个关键词仍稳定命中 m1（实体化父链只是增强，不削弱原元数据命中）。
    expect(migrated.filter((mod) => matchesLibraryMod(mod, nq('2400'))).map((mod) => mod.id)).toContain('m1');
  });
});

describe('v61/T05-B · findDeepNodeHits 原命中不丢', () => {
  it('实体化前后：原始文件/目录命中全部保留（父链节点只做正向增强）', () => {
    const migrated = rawMods.map((mod) => materializeSourcePath(mod));
    for (const query of ['config', 'manifest', 'Thumbs.db', 'loose']) {
      const before = findDeepNodeHits(rawMods, query);
      const after = findDeepNodeHits(migrated, query);
      const beforeKeys = new Set(before.map((hit) => `${hit.modId}::${hit.nodeId}`));
      const afterKeys = new Set(after.map((hit) => `${hit.modId}::${hit.nodeId}`));
      for (const key of beforeKeys) {
        expect(afterKeys.has(key), `query=${query} 深度命中 ${key} 丢失`).toBe(true);
      }
    }
  });

  it('空 query 恒返回空', () => {
    expect(findDeepNodeHits(rawMods, '')).toEqual([]);
    expect(findDeepNodeHits(rawMods, '   ')).toEqual([]);
  });
});

describe('v61/T05-C · parseIdListQuery / searchLibraryByIds 结果一致', () => {
  it('ID 列表解析口径零改', () => {
    expect(parseIdListQuery('2400, 1234')).toEqual([1234, 2400]);
    expect(parseIdListQuery('239')).toBeNull(); // 单个纯数字走关键词
    expect(parseIdListQuery('abc')).toBeNull();
    expect(parseIdListQuery('')).toBeNull();
  });

  it('ID 搜索命中集合实体化前后一致', () => {
    const migrated = rawMods.map((mod) => materializeSourcePath(mod));
    const before = searchLibraryByIds(rawMods, [2400]).map((hit) => hit.id);
    const after = searchLibraryByIds(migrated, [2400]).map((hit) => hit.id);
    expect(after).toEqual(before);
    expect(after).toContain('m1');
  });
});

describe('v61/T05-D · 过滤口径不变（Thumbs.db 保留）', () => {
  it('Thumbs.db 仍可被搜索命中，系统垃圾不额外扩大过滤', () => {
    expect(matchesLibraryMod(rawMods[0], nq('Thumbs.db'))).toBe(true);
    expect(findDeepNodeHits(rawMods, 'Thumbs.db').some((hit) => hit.nodeId === 'f-thumbs')).toBe(true);
  });
});
