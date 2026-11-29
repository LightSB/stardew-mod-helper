/** QA 独立审计（Yan）· v15 Q1 形态矩阵补强：10 个通用容器单包不得误聚合。 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { groupLibraryHits, searchLibrary } from '../src/utils/librarySearch';

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm',
    name: 'Demo',
    author: 'QA',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 1024,
    rootFolder: 'Root',
    source: 'folder-zip',
    uniqueId: 'qa.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

const tree: FSTreeNode[] = [
  {
    nodeId: 'd1',
    name: '25144',
    kind: 'dir',
    size: 0,
    children: [{ nodeId: 'f1', name: 'note_25144.txt', kind: 'file', size: 8, children: [] }],
  },
];

describe('QA · Q1 防误聚合补强', () => {
  it('10 个 groupPath 为 Mods/mods/MODS 的单包各自成 self 单元，命中不串组', () => {
    const mods = Array.from({ length: 10 }, (_, index) =>
      makeMod({
        id: `m${index}`,
        name: `Mod ${index}`,
        rootFolder: `Root${index}`,
        groupPath: index % 2 === 0 ? 'Mods' : 'MODS/mods',
        fileTree: index === 3 ? tree : [],
      }),
    );

    const allUnits = groupLibraryHits(
      searchLibrary(mods, { query: '' }),
      mods,
    );
    expect(allUnits).toHaveLength(10);
    expect(new Set(allUnits.map((unit) => unit.key)).size).toBe(10);
    expect(allUnits.every((unit) => unit.kind === 'self' && unit.childCount === 1)).toBe(true);
    expect(allUnits.map((unit) => unit.title)).toEqual(
      Array.from({ length: 10 }, (_, index) => `Root${index}`),
    );

    const hits = searchLibrary(mods, { query: '25144' });
    expect(hits.map((hit) => hit.id)).toEqual(['m3']);
    const units = groupLibraryHits(hits, mods);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      key: 'self:m3',
      kind: 'self',
      title: 'Root3',
      childCount: 1,
      fileCount: 1,
      totalSize: 1024,
    });
  });

  it('folder 单元只保留命中子模组，合计求和按命中项（v16/R1）', () => {
    const a = makeMod({
      id: 'a', name: 'A', groupPath: 'Mods/合集', fileCount: 10, totalSize: 100 * 1024,
      fileTree: tree,
    });
    const b = makeMod({
      id: 'b', name: 'B', groupPath: 'Mods/合集', fileCount: 20, totalSize: 200 * 1024,
    });
    const c = makeMod({
      id: 'c', name: 'C', groupPath: 'Mods/合集', fileCount: 5, totalSize: 50 * 1024,
    });
    const hits = searchLibrary([a, b, c], { query: '25144' });
    expect(hits.map((hit) => hit.id)).toEqual(['a']);
    const units = groupLibraryHits(hits, [a, b, c]);
    expect(units).toHaveLength(1);
    expect(units[0].children.map((child) => child.id)).toEqual(['a']);
    expect(units[0]).toMatchObject({ childCount: 1, fileCount: 10, totalSize: 100 * 1024 });
  });
});
