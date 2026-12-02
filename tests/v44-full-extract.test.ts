// @vitest-environment jsdom
/**
 * v44/T01-T02 · 两阶段全量解压 / 散文件聚合 / 双预算闸门 / 单文件跳过。
 * JSZip 造真实包作为 oracle；分类器单元测试覆盖预算与大文件边界。
 */
import { describe, expect, it } from 'vitest';
import { parseModsZip } from '../src/services/zipService';
import type { LocalMod } from '../src/types/workspace';
import {
  BUDGET_SKIP_REASON,
  ENTRY_SKIP_REASON,
  ORPHAN_MAX_BYTES,
  ORPHAN_MAX_ENTRIES,
  ORPHAN_MAX_SINGLE_FILE,
  TOTAL_MAX_BYTES,
  TOTAL_MAX_ENTRIES,
  ZipEntryBudget,
  buildPlainFolderMod,
  collectOrphanEntries,
} from '../src/utils/zipEntryClassifier';
import type { FSTreeNode } from '../src/types/workspace';
import {
  makeEntry,
  makeZipFile,
  manifestJson,
  type TestZipEntry,
} from './fixtures/v44PlainFolder';

/** 递归列出文件树中的相对文件路径。 */
function collectPaths(nodes: FSTreeNode[], prefix = ''): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    const path = prefix.length > 0 ? `${prefix}/${node.name}` : node.name;
    if (node.kind === 'file') {
      result.push(path);
    } else {
      result.push(...collectPaths(node.children, path));
    }
  }
  return result;
}

describe('v44 · 阶段一 manifest 模组优先 + 阶段二孤儿原样可见', () => {
  it('两阶段全量解压：模组在前、普通文件夹在后，散文件归入 __root__ 虚拟文件夹', async () => {
    const file = await makeZipFile('bundle.zip', {
      'Pack/Alpha/manifest.json': manifestJson('Alpha', 'alpha.v44'),
      'Pack/Alpha/content/a.txt': 'A',
      'Pack/Beta/manifest.json': manifestJson('Beta', 'beta.v44', '2.0'),
      'Pack/Beta/patch.json': '{}',
      'Pack/Plain/readme.txt': 'hello',
      'Pack/Plain/data/x.json': '{"x":1}',
      'loose.txt': 'root loose',
      '__MACOSX/._junk': 'junk',
    });
    const outcome = await parseModsZip(file, 'folder-zip');

    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(4);
    const [alpha, beta, plain, root] = outcome.mods;
    expect(alpha).toMatchObject({ name: 'Alpha', sourcePath: 'Pack/Alpha/' });
    expect(alpha.isPlainFolder).not.toBe(true);
    expect(beta).toMatchObject({ name: 'Beta', version: '2.0' });
    expect(plain).toMatchObject({
      name: 'Pack', displayName: 'Pack', isPlainFolder: true,
      sourcePath: 'Pack/', groupPath: '', fileCount: 2,
    });
    expect(collectPaths(plain.fileTree).sort()).toEqual([
      'Pack/Plain/data/x.json', 'Pack/Plain/readme.txt',
    ]);
    expect(root).toMatchObject({
      name: 'bundle.zip', displayName: 'bundle.zip', isPlainFolder: true,
      sourcePath: '__root__/', groupPath: '', fileCount: 1,
    });
    expect(collectPaths(root.fileTree)).toEqual(['loose.txt']);
    // 系统项永不进普通文件夹。
    expect(JSON.stringify(outcome.mods)).not.toContain('._junk');
    // 分组与识别集合仍只含真实模组。
    expect(outcome.recognizedFolders.sort()).toEqual(['Alpha', 'Beta']);
    expect(outcome.groups[0].childIds.sort()).toEqual([alpha.id, beta.id].sort());
  });

  it('只有散文件的包也全量可见，不再整包判无 manifest', async () => {
    const file = await makeZipFile('only-assets.zip', {
      'a.txt': 'a',
      'docs/readme.md': 'readme',
    });
    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toHaveLength(2);
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods.every((mod: LocalMod) => mod.isPlainFolder === true)).toBe(true);
    expect(collectPaths(outcome.mods[1].fileTree)).toEqual(['docs/readme.md']);
  });
});

describe('v44 · 孤儿归集与双预算', () => {
  it('按所在文件夹归桶，根层散文件进 __root__/', () => {
    const alpha = makeEntry('Mods/Alpha/manifest.json', '{}');
    const claimed = new Set<string>(['Mods/Alpha/manifest.json']);
    const buckets = collectOrphanEntries(
      new Map([
        [alpha.name, alpha],
        ['Mods/Other/a.txt', makeEntry('Mods/Other/a.txt', 'a')],
        ['Mods/Other/deep/b.txt', makeEntry('Mods/Other/deep/b.txt', 'b')],
        ['root.txt', makeEntry('root.txt', 'r')],
      ]),
      claimed,
    );
    expect(Array.from(buckets.keys())).toEqual(['Mods', '__root__/']);
    expect(buckets.get('Mods')).toHaveLength(2);
  });

  it('总账 8GiB / 20 万条，孤儿二级 2GiB / 5 万条，先判后入账', () => {
    const budget = new ZipEntryBudget();
    expect(budget.consume(1024, true, 1)).toBe(true);
    expect(budget).toMatchObject({ totalBytes: 1024, totalEntries: 1, orphanBytes: 1024, orphanEntries: 1 });

    expect(budget.consume(ORPHAN_MAX_BYTES, true, 1)).toBe(false);
    expect(budget.consume(0, true, ORPHAN_MAX_ENTRIES)).toBe(false);
    expect(budget.consume(0, true, 1)).toBe(true); // 上一条失败未入账
    expect(budget.orphanEntries).toBe(2);

    const stranger = new ZipEntryBudget();
    expect(stranger.consume(TOTAL_MAX_BYTES, false, 1)).toBe(true);
    expect(stranger.consume(1, false, 1)).toBe(false);
    expect(stranger.consume(0, false, TOTAL_MAX_ENTRIES)).toBe(false);
    expect(TOTAL_MAX_ENTRIES).toBe(200000);
  });

  it('单文件 >200MB 跳过并记日志；预算耗尽时返回 null 但不影响已落库条目', async () => {
    const big = makeEntry('Assets/huge.bin', 'x', ORPHAN_MAX_SINGLE_FILE + 1);
    const small = makeEntry('Assets/ok.txt', 'ok');
    const skipped: Array<{ name: string; reason: string }> = [];
    const mod = await buildPlainFolderMod(
      'Assets', [big, small], new ZipEntryBudget(), 'bundle.zip',
      {
        read: async (entry) => (entry as TestZipEntry).blob,
        onSkip: (entry, reason) => skipped.push({ name: entry.name, reason }),
      },
    );
    expect(skipped).toEqual([{ name: big.name, reason: ENTRY_SKIP_REASON }]);
    expect(mod?.fileCount).toBe(1);
    expect(mod?.isPlainFolder).toBe(true);

    const exhausted = new ZipEntryBudget();
    expect(exhausted.consume(ORPHAN_MAX_BYTES, true, 1)).toBe(true);
    const denied: string[] = [];
    const none = await buildPlainFolderMod(
      'Assets', [small], exhausted, 'bundle.zip',
      {
        read: async (entry) => (entry as TestZipEntry).blob,
        onSkip: (entry, reason) => denied.push(`${entry.name}:${reason}`),
      },
    );
    expect(none).toBeNull();
    expect(denied).toEqual([`${small.name}:${BUDGET_SKIP_REASON}`]);
  });
});
