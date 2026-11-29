/** v16/R1：搜索命中过滤到具体子模组——统一判定口径、29→1、空 query、父名退化、统计重算。 */
import { describe, expect, it, vi } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { formatModFullPath } from '../src/utils/format';
import {
  collectFileTreeStrings,
  groupLibraryHits,
  matchesLibraryMod,
  matchesLibraryUnit,
  searchLibrary,
} from '../src/utils/librarySearch';

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm',
    name: 'Demo Mod',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1024,
    rootFolder: 'DemoFolder',
    source: 'folder-zip',
    uniqueId: 'demo.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}


/** 供 fileTree 命中矩阵使用的两层树：节点名 tokennode，完整路径 tokenpath/tokennode.txt。 */
const tree: FSTreeNode[] = [
  {
    nodeId: 'd-token',
    name: 'tokenpath',
    kind: 'dir',
    size: 0,
    children: [{ nodeId: 'f-token', name: 'tokennode.txt', kind: 'file', size: 4, children: [] }],
  },
];

describe('v16/R1 · 统一判定函数 matchesLibraryMod / matchesLibraryUnit', () => {
  it('matchesLibraryMod 命中字段矩阵：元数据七项 + fileTree 节点名与路径，大小写不敏感子串', () => {
    const cases: Array<{ token: string; mod: LocalMod }> = [
      { token: 'tokenname', mod: makeMod({ name: 'TokenName Mod' }) },
      { token: 'tokenmanifest', mod: makeMod({ manifest: { Name: 'TokenManifest', Author: '', Version: '', Description: '', UpdateKeys: [], UniqueID: '' } }) },
      { token: 'tokenauthor', mod: makeMod({ author: 'TokenAuthor' }) },
      { token: 'tokenuid', mod: makeMod({ uniqueId: 'tokenuid.123' }) },
      { token: 'tokenroot', mod: makeMod({ rootFolder: 'TokenRoot' }) },
      { token: 'tokenkey', mod: makeMod({ updateKeys: ['Nexus:42@TokenKey'] }) },
      { token: '123456', mod: makeMod({ nexusModIds: [999, 123456] }) },
      { token: 'tokennode', mod: makeMod({ fileTree: tree }) },
      { token: 'tokenpath', mod: makeMod({ fileTree: tree }) },
    ];
    for (const { token, mod } of cases) {
      expect(matchesLibraryMod(mod, token), `字段 ${token} 应命中`).toBe(true);
      // 归一化唯一入口在 searchLibrary：大写 query 经 trim+lowercase 后仍命中。
      expect(searchLibrary([mod], { query: token.toUpperCase() }).map((h) => h.id), `字段 ${token} 大小写不敏感`).toEqual(['m']);
      expect(searchLibrary([mod], { query: token }).map((h) => h.id)).toEqual([
        'm',
      ]);
    }
    expect(collectFileTreeStrings(tree)).toContain('tokenpath/tokennode.txt');
    expect(matchesLibraryMod(makeMod(), 'not-present')).toBe(false);
    expect(matchesLibraryMod(makeMod(), '')).toBe(true);
  });

  it('matchesLibraryUnit 仅用 unitKey 子串判定，空 unitKey/空 query 走既定口径', () => {
    expect(matchesLibraryUnit('合集', '合')).toBe(true);
    expect(matchesLibraryUnit('239Bundle', '239')).toBe(true);
    expect(matchesLibraryUnit('合集', 'not-present')).toBe(false);
    expect(matchesLibraryUnit('', '合集')).toBe(false);
    expect(matchesLibraryUnit('合集', '')).toBe(true);
  });

  it('searchLibrary 本地 filter 与 matchesLibraryMod 同源，扁平契约字段齐全', () => {
    const mod = makeMod({ id: 'x', fileTree: tree });
    const hits = searchLibrary([mod], { query: 'tokennode' });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      key: 'x', kind: 'local', id: 'x', name: 'Demo Mod', selectable: true,
    });
  });
});

describe('v16/R1 · 29→1 过滤、空 query、统计重算', () => {
  it('父组 29 个子模组仅 X 的 fileTree 含 239：展开后 children 只有 X，统计只剩 1 项', () => {
    const mods = Array.from({ length: 29 }, (_, index) =>
      makeMod({
        id: `m${index}`,
        name: `Mod ${index}`,
        groupPath: 'Mods/合集',
        rootFolder: `R${index}`,
        fileCount: 10 + index,
        totalSize: (10 + index) * 1024,
        fileTree: index === 7
          ? [{ nodeId: 'd-239', name: '239', kind: 'dir', size: 0, children: [] }]
          : [],
      }),
    );
    const hits = searchLibrary(mods, { query: '239' });
    expect(hits.map((hit) => hit.id)).toEqual(['m7']);
    const units = groupLibraryHits(hits, mods);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      key: 'folder:合集',
      unitKey: '合集',
      kind: 'folder',
      title: '合集',
      childCount: 1,
      fileCount: 17,
      totalSize: 17 * 1024,
      selectable: true,
      // 代表模组仍取该 unitKey 的首个，目录路径口径与 v15 一致
      directoryPath: formatModFullPath(mods[0]),
    });
    expect(units[0].children.map((child) => child.id)).toEqual(['m7']);
  });

  it('空 query（含纯空白）命中集为全部，folder children 恢复整组，与 v15 全量统计一致', () => {
    const a = makeMod({ id: 'a', groupPath: 'Mods/合集', fileCount: 10, totalSize: 100 * 1024 });
    const b = makeMod({ id: 'b', groupPath: 'Mods/合集', fileCount: 20, totalSize: 200 * 1024 });
    const c = makeMod({ id: 'c', groupPath: 'Mods/合集', fileCount: 5, totalSize: 50 * 1024 });
    for (const query of ['', '   ']) {
      const hits = searchLibrary([a, b, c], { query });
      expect(hits.map((hit) => hit.id)).toEqual(['a', 'b', 'c']);
      const units = groupLibraryHits(hits, [a, b, c]);
      expect(units).toHaveLength(1);
      expect(units[0].children.map((child) => child.id)).toEqual(['a', 'b', 'c']);
      expect(units[0]).toMatchObject({ childCount: 3, fileCount: 35, totalSize: 350 * 1024 });
    }
  });

  it('过滤后副信息按命中项重算（R1-d），未命中兄弟不进入 children', () => {
    const a = makeMod({ id: 'a', name: 'Alpha', groupPath: 'Mods/精选', fileCount: 10, totalSize: 100 });
    const b = makeMod({ id: 'b', name: 'Beta', groupPath: 'Mods/精选', fileCount: 20, totalSize: 200 });
    const all = groupLibraryHits(
      searchLibrary([a, b], { query: '' }),
      [a, b],
    );
    const filtered = groupLibraryHits(
      searchLibrary([a, b], { query: 'alpha' }),
      [a, b],
    );
    expect(all[0]).toMatchObject({ childCount: 2, fileCount: 30, totalSize: 300 });
    expect(filtered[0]).toMatchObject({ childCount: 1, fileCount: 10, totalSize: 100 });
    expect(filtered[0].children.map((child) => child.id)).toEqual(['a']);
  });
});

describe('v16/R1/Q1 · 父名退化与正常命中优先级', () => {
  it('父名命中且无任何子模组命中：退化为整组全部子模组，不出现空单元', () => {
    const mods = [
      makeMod({ id: 'a', name: 'Alpha', groupPath: 'Mods/合集', rootFolder: 'A' }),
      makeMod({ id: 'b', name: 'Beta', groupPath: 'Mods/合集', rootFolder: 'B' }),
      makeMod({ id: 'c', name: 'Gamma', groupPath: 'Mods/合集', rootFolder: 'C' }),
    ];
    const hits = searchLibrary(mods, { query: '合集' });
    expect(hits.map((hit) => hit.id)).toEqual(['a', 'b', 'c']);
    const units = groupLibraryHits(hits, mods);
    expect(units).toHaveLength(1);
    expect(units[0].children.map((child) => child.id)).toEqual(['a', 'b', 'c']);
    expect(units[0]).toMatchObject({ childCount: 3, fileCount: 3, totalSize: 3072 });
  });

  it('父名命中 + 某子模组正常命中：正常命中优先，该组只显示命中的子模组', () => {
    const mods = [
      makeMod({ id: 'a', name: '239 Special', groupPath: 'Mods/239Bundle', rootFolder: 'A' }),
      makeMod({ id: 'b', name: 'Beta', groupPath: 'Mods/239Bundle', rootFolder: 'B' }),
      makeMod({ id: 'c', name: 'Gamma', groupPath: 'Mods/239Bundle', rootFolder: 'C' }),
    ];
    // 父名 239Bundle 与 query '239' 匹配，但 a 已正常命中 → 退化分支跳过该组
    const hits = searchLibrary(mods, { query: '239' });
    expect(hits.map((hit) => hit.id)).toEqual(['a']);
    const units = groupLibraryHits(hits, mods);
    expect(units[0].children.map((child) => child.id)).toEqual(['a']);
    expect(units[0]).toMatchObject({ childCount: 1, fileCount: 1, totalSize: 1024 });
  });

  it('父名未命中且子模组无命中：无单元、无退化', () => {
    const mods = [makeMod({ id: 'a', groupPath: 'Mods/合集', rootFolder: 'A' })];
    expect(searchLibrary(mods, { query: 'zzz' })).toEqual([]);
    expect(groupLibraryHits([], mods)).toEqual([]);
  });
});

