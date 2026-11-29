/** v15 纯函数回归：Q1 剥离形态矩阵、文件夹单元聚合/退化/求和、fileTree 命中、固定打包名。 */
import { describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { buildPackFileName } from '../src/services/zipService';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { formatModFullPath } from '../src/utils/format';
import {
  collectFileTreeStrings,
  groupLibraryHits,
  localModToHit,
  searchLibrary,
  stripGenericContainers,
  unitKeyOf,
  type LibraryHit,
} from '../src/utils/librarySearch';

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1',
    name: 'Demo Mod',
    author: 'Tester',
    version: '1.0.0',
    description: 'demo',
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


function nestedTree(): FSTreeNode[] {
  return [
    {
      nodeId: 'dir-25144',
      name: '25144',
      kind: 'dir',
      children: [
        { nodeId: 'f-readme', name: 'README.txt', kind: 'file', children: [], size: 4 },
        {
          nodeId: 'dir-assets',
          name: 'assets',
          kind: 'dir',
          children: [
            { nodeId: 'f-secret', name: 'Secret_25144.cfg', kind: 'file', children: [], size: 8 },
          ],
          size: 0,
        },
      ],
      size: 0,
    },
  ];
}

describe('Q1 · stripGenericContainers / unitKeyOf 形态矩阵', () => {
  it('大小写不敏感、多级剥离、空路径退化，常量来源为 config', () => {
    const cases: Array<[string, string]> = [
      ['Mods', ''],
      ['mods', ''],
      ['MODS', ''],
      ['MODS/mods/合集', '合集'],
      ['Mods/25144', '25144'],
      ['Mods/合集', '合集'],
      ['合集/模组A', '合集/模组A'],
      ['', ''],
      ['///', ''],
      ['  Mods  /  合集  ', '合集'],
    ];
    expect(APP_CONFIG.libraryGrouping.genericContainerSegments).toEqual(['Mods']);
    for (const [input, expected] of cases) {
      expect(stripGenericContainers(input)).toBe(expected);
      expect(unitKeyOf({ groupPath: input })).toBe(expected);
    }
    expect(stripGenericContainers(undefined as unknown as string)).toBe('');
    expect(unitKeyOf({})).toBe('');
  });
});

describe('R2 · searchLibrary 扩围与命中字段', () => {
  it('collectFileTreeStrings 递归收集节点名与从模组根起的完整路径', () => {
    const strings = collectFileTreeStrings(nestedTree());
    expect(strings).toContain('25144');
    expect(strings).toContain('README.txt');
    expect(strings).toContain('assets');
    expect(strings).toContain('Secret_25144.cfg');
    expect(strings).toContain('25144/assets/Secret_25144.cfg');
    expect(collectFileTreeStrings(undefined as unknown as FSTreeNode[])).toEqual([]);
  });

  it('fileTree 文件名/路径命中：大小写不敏感、子串匹配；旧元数据命中保持；空 query 全部', () => {
    const mod = makeMod({ id: 'a', name: 'Alpha', fileTree: nestedTree() });
    const find = (query: string): string[] =>
      searchLibrary([mod], { query }).map((hit) => hit.id);
    expect(find('25144')).toEqual(['a']);
    expect(find('SECRET_25144')).toEqual(['a']);
    expect(find('assets')).toEqual(['a']);
    expect(find('README')).toEqual(['a']);
    expect(find('alpha')).toEqual(['a']);
    expect(find('DemoFolder')).toEqual(['a']);
    expect(find('不存在的关键词')).toEqual([]);
    expect(searchLibrary([mod], { query: '  ' })).toHaveLength(1);
  });


  it('localModToHit 是新增字段的唯一来源，扁平契约字段齐全', () => {
    const mod = makeMod({ id: 'x', groupPath: 'Mods/合集', rootFolder: 'X' });
    const hit = localModToHit(mod);
    expect(hit).toMatchObject({
      key: 'x',
      kind: 'local',
      id: 'x',
      groupPath: 'Mods/合集',
      rootFolder: 'X',
      selectable: true,
    });
  });
});

describe('R2 · groupLibraryHits 聚合 / 退化 / 求和', () => {
  it('folder 单元只含命中的子模组（v16/R1 29→1），childCount/fileCount/totalSize/目录路径正确', () => {
    const a = makeMod({
      id: 'a', name: 'A Mod', groupPath: 'Mods/合集', rootFolder: 'A',
      fileCount: 10, totalSize: 100 * 1024,
    });
    const b = makeMod({
      id: 'b', name: 'B Mod', groupPath: 'Mods/合集', rootFolder: 'B',
      fileCount: 20, totalSize: 200 * 1024,
    });
    const c = makeMod({ id: 'c', name: 'C Mod', groupPath: 'Mods', rootFolder: 'C' });
    const hits = searchLibrary([a, b, c], { query: 'A Mod' });
    expect(hits.map((hit) => hit.id)).toEqual(['a']);
    const units = groupLibraryHits(hits, [a, b, c]);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      key: 'folder:合集',
      unitKey: '合集',
      kind: 'folder',
      title: '合集',
      childCount: 1,
      fileCount: 10,
      totalSize: 100 * 1024,
      selectable: true,
      directoryPath: formatModFullPath(a),
    });
    expect(units[0].children.map((child) => child.id)).toEqual(['a']);
    expect(units[0].children[0].name).toBe('A Mod');
  });

  it('self 退化：Mods / mods / 空 / /// 均自身成单元，标题 rootFolder 优先', () => {
    const mods = [
      makeMod({ id: 'a', groupPath: 'Mods', rootFolder: 'A' }),
      makeMod({ id: 'b', groupPath: 'mods', rootFolder: 'B' }),
      makeMod({ id: 'c', groupPath: '', rootFolder: '' }),
      makeMod({ id: 'd', groupPath: '///', rootFolder: 'D' }),
    ];
    const hits = searchLibrary(mods, { query: '' });
    const units = groupLibraryHits(hits, mods);
    expect(units).toHaveLength(4);
    expect(units.map((unit) => unit.key)).toEqual(['self:a', 'self:b', 'self:c', 'self:d']);
    expect(units.map((unit) => unit.title)).toEqual(['A', 'B', 'Demo Mod', 'D']);
    expect(units.every((unit) => unit.kind === 'self' && unit.childCount === 1)).toBe(true);
  });

  it('多级容器剥离后聚合，顺序按首次命中稳定，Map 每键仅一个单元', () => {
    const a = makeMod({ id: 'a', groupPath: 'MODS/mods/精选', rootFolder: 'A' });
    const b = makeMod({ id: 'b', groupPath: 'Mods/精选', rootFolder: 'B' });
    const c = makeMod({ id: 'c', groupPath: '合集/模组A', rootFolder: 'C' });
    const hits = searchLibrary([a, b, c], { query: '' });
    const units = groupLibraryHits(hits, [a, b, c]);
    expect(units.map((unit) => unit.key)).toEqual(['folder:精选', 'folder:合集/模组A']);
    expect(units[0].children.map((child) => child.id)).toEqual(['a', 'b']);
    expect(units[1].title).toBe('模组A');
  });


  it('脏数据兜底：命中无对应 LocalMod 时退化为自身单元，不丢数据', () => {
    const orphan: LibraryHit = {
      ...localModToHit(makeMod({ id: 'ghost', rootFolder: 'Ghost' })),
      groupPath: 'Mods/任意',
    };
    const units = groupLibraryHits([orphan], []);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ key: 'self:ghost', kind: 'self', title: 'Ghost', childCount: 1 });
  });
});

describe('R3 · buildPackFileName 固定 Mods.zip', () => {
  it('无参、传日期均返回 Mods.zip，前缀唯一来自 config', () => {
    expect(APP_CONFIG.pack.fileNamePrefix).toBe('Mods');
    expect(buildPackFileName()).toBe('Mods.zip');
    expect(buildPackFileName(new Date('2026-06-01T12:34:56Z'))).toBe('Mods.zip');
  });
});
