// @vitest-environment jsdom
/**
 * v38 · iOS Safari 大包导入 OOM 修复回归。
 *  1. 结构：先只读 native 后端的中央目录识别 manifest 分组，逐组按需解压，用完立即释放，
 *     不再「先全量解压 items → 再 split slices」双层持有全包 Blob；
 *  2. 行为：manifest 与 unzip 阶段交错（边解压边组装），证明不是全量解压后再分组；
 *  3. 逐组性：manifest:1 回调前只解压第 1 组普通文件，manifest:2 后才是第 2 组，
 *     且每份 manifest 的 Blob 只解压一次（组装阶段复用预读 Blob）；
 *  4. 结果口径不变：多模组 / 父子归属 / 坏 manifest 失败隔离 / groups / duplicateNames。
 */
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const readProbe = vi.hoisted(() => ({ sink: [] as string[] }));

vi.mock('../src/services/zipBackend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/zipBackend')>();
  return {
    ...actual,
    readBlob: async (handle: {
      name: string;
      directory: boolean;
      uncompressedSize: number;
      raw: unknown;
    }): Promise<Blob> => {
      readProbe.sink.push(`read:${handle.name}`);
      return actual.readBlob(handle);
    },
  };
});

import { parseModsZip } from '../src/services/zipService';

function manifest(name: string, uid: string, version = '1.0.0'): string {
  return JSON.stringify({
    Name: name,
    Author: 'Tester',
    Version: version,
    Description: '',
    UpdateKeys: ['Nexus:520'],
    UniqueID: uid,
  });
}

async function zipToFile(entries: Record<string, string>, name = 'mods.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

/** 仅通过 zipBackend 的 readBlob 观测读取顺序，不触碰 zip.js API。 */
function resetReadProbe(): void {
  readProbe.sink.length = 0;
}

beforeEach(() => {
  resetReadProbe();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('v38 · 分组逐批解压（结构回归）', () => {
  it('源码先读目录、逐组解压、及时释放，不再一次性全量解压 items', () => {
    const source = readFileSync(join(process.cwd(), 'src/services/zipService.ts'), 'utf-8');
    // 整包副本依旧不持有；File 只交给 native 后端一次。
    expect(source).not.toContain('await file.arrayBuffer()');
    expect(source).not.toContain('JSZip.loadAsync(file)');
    expect(source).toContain('withZipReader(file, async (zip) => {');
    // ① 只遍历目录元数据
    expect(source).toContain('for await (const entry of zip.listEntries())');
    // ③ 逐组按需解压 + 及时释放
    expect(source).toContain('for (const skeletonItem of slice.items)');
    expect(source).toContain('await readBlob(entry)');
    expect(source).toContain('items.length = 0');
    expect(source).toContain('manifestBlobByPath.clear()');
    // 旧版「全量解压成长驻 items」特征必须消失。
    expect(source).not.toMatch(/const items: FlatFileItem\[\] = \[\];\s*\n\s*let readCount = 0;/);
  });
});

describe('v38 · 分组逐批解压（行为回归）', () => {
  it('manifest 与 unzip 阶段交错：边解压边组装，而非全量解压后再分组', async () => {
    const file = await zipToFile({
      'Pack/Alpha/manifest.json': manifest('Alpha', 'alpha.mod'),
      'Pack/Alpha/a.txt': 'a',
      'Pack/Beta/manifest.json': manifest('Beta', 'beta.mod'),
      'Pack/Beta/b.txt': 'b',
    });
    const phases: string[] = [];
    const outcome = await parseModsZip(file, 'folder-zip', (p) => phases.push(p.phase));
    expect(outcome.mods).toHaveLength(2);

    const firstManifest = phases.indexOf('manifest');
    expect(firstManifest).toBeGreaterThanOrEqual(0);
    // 第一个 manifest 回调之后仍有 unzip → 后续组是边解压边组装。
    expect(phases.slice(firstManifest + 1)).toContain('unzip');
    // manifest 阶段回调次数 = 模组数 + 1（初始 0 + 每组完成），与旧版一致。
    expect(phases.filter((phase) => phase === 'manifest')).toHaveLength(3);
    // 读取 / 解压完成文案仍在。
    expect(phases).toContain('reading');
    expect(phases).toContain('unzip');
  });

  it('逐组性：普通文件只在所属组的窗口内解压，manifest:1 后才有 Beta 文件', async () => {
    const file = await zipToFile({
      'Pack/Alpha/manifest.json': manifest('Alpha', 'alpha.mod'),
      'Pack/Alpha/a.txt': 'a',
      'Pack/Alpha/b.txt': 'b',
      'Pack/Beta/manifest.json': manifest('Beta', 'beta.mod'),
      'Pack/Beta/c.txt': 'c',
      'Pack/Beta/d.txt': 'd',
    });
    const sequence = readProbe.sink;
    const outcome = await parseModsZip(file, 'folder-zip', (p) => {
      if (p.phase === 'manifest') {
        sequence.push(`manifest:${p.current}`);
      }
    });
    expect(outcome.mods).toHaveLength(2);

    const idxManifest1 = sequence.indexOf('manifest:1');
    const idxManifest2 = sequence.indexOf('manifest:2');
    expect(idxManifest1).toBeGreaterThanOrEqual(0);
    expect(idxManifest2).toBeGreaterThan(idxManifest1);

    const isManifestAsync = (entry: string): boolean =>
      entry.toLowerCase().includes('manifest.json');
    const isFileAsync = (entry: string): boolean =>
      entry.startsWith('read:') && !isManifestAsync(entry);

    // manifest:1 之前的普通文件解压只来自 Alpha 组（预读阶段只解压 manifest 本身，已排除）。
    const beforeFirst = sequence.slice(0, idxManifest1).filter(isFileAsync);
    expect(beforeFirst.length).toBeGreaterThan(0);
    expect(beforeFirst.every((entry) => entry.includes('Alpha'))).toBe(true);
    // manifest:1 与 manifest:2 之间的普通文件解压只来自 Beta 组。
    const between = sequence.slice(idxManifest1 + 1, idxManifest2).filter(isFileAsync);
    expect(between.length).toBeGreaterThan(0);
    expect(between.every((entry) => entry.includes('Beta'))).toBe(true);
  });

  it('manifest 预读 Blob 被组装阶段复用：每份 manifest 只解压一次、每个 entry 恰好解压一次', async () => {
    const file = await zipToFile({
      'Mods/A/manifest.json': manifest('Alpha', 'alpha.mod'),
      'Mods/A/patch.json': '{}',
      'Mods/B/manifest.json': manifest('Beta', 'beta.mod'),
      'Mods/B/patch.json': '{}',
    });
    const asyncNames = readProbe.sink;
    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toHaveLength(2);

    const manifestAsyncs = asyncNames.filter((name) => name.toLowerCase().includes('manifest.json'));
    expect(manifestAsyncs).toHaveLength(2); // 2 份 manifest，各预读解压一次
    // 组装阶段复用预读 manifest Blob，不重复解压：2 manifest + 2 patch = 4 次。
    // 若退化为「全量解压 + 组装二次解压 manifest」会达到 6 次，此断言即为回归护栏。
    expect(asyncNames).toHaveLength(4);
  });

  it('结果口径不变：多模组 / 父子归属 / 坏 manifest 隔离 / groups / duplicateNames', async () => {
    const file = await zipToFile({
      'Pack/Alpha/manifest.json': manifest('Alpha', 'alpha.mod'),
      'Pack/Alpha/content/a.txt': 'A',
      'Pack/Beta/manifest.json': manifest('Beta', 'beta.mod'),
      'Pack/Beta/patch.json': '{}',
      'Pack/Broken/manifest.json': '{ "Name": "坏", "Version" "1.0" }',
      'Pack/loose.txt': 'orphan',
      '__MACOSX/._junk': 'junk',
    });
    const outcome = await parseModsZip(file, 'folder-zip');
    // 【v44 更新】父层散文件 Pack/loose.txt 不再被忽略：原样成为普通文件夹条目。
    expect(outcome.mods).toHaveLength(3);
    expect(outcome.mods.map((mod) => mod.name).sort()).toEqual(['Alpha', 'Beta', 'Pack']);
    expect(outcome.mods.filter((mod) => mod.isPlainFolder === true)).toHaveLength(1);
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0].name).toBe('Broken');
    expect(outcome.skipped[0].folderPath).toBe('Pack/Broken');
    expect(outcome.skipped[0].issueDetail).toBeDefined();
    expect(outcome.recognizedFolders.sort()).toEqual(['Alpha', 'Beta', 'Broken']);
    expect(outcome.groups).toHaveLength(1);
    expect(outcome.groups[0]).toMatchObject({ parentPath: 'Pack', parentName: 'Pack' });
    expect(outcome.groups[0].childIds.sort()).toEqual(
      outcome.mods.filter((mod) => mod.isPlainFolder !== true).map((mod) => mod.id).sort(),
    );
    expect(outcome.duplicateNames).toEqual([]);

    // 每个模组 fileTree 仅含自身子树（路径已 strip），父层散文件不混入。
    const alpha = outcome.mods.find((mod) => mod.name === 'Alpha')!;
    expect(alpha.fileTree.some((node) => node.name === 'loose.txt')).toBe(false);
  });
});
