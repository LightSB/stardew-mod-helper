// @vitest-environment jsdom
/**
 * 【v51/T02】真实 zip → parseModsZip（导入层零改动）→ buildArchiveIndex 端到端：
 * 垃圾零残留、正常文件零丢失、层级零重组，「前置」父链完整保留。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseModsZip } from '../src/services/zipService';
import { buildArchiveIndex, collectArchiveFiles, listArchiveChildren } from '../src/utils/archiveTree';
import { isSystemEntry } from '../src/utils/systemEntry';

function manifest(): string {
  return JSON.stringify({
    Name: 'SomeMod',
    Author: 'Tester',
    Version: '1.0.0',
    Description: '',
    UpdateKeys: ['Nexus:2400'],
    UniqueID: 'some.mod',
  });
}

async function zipToFile(entries: Record<string, string>): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], 'nested.zip', { type: 'application/zip' });
}

describe('v51/T02 · 共享垃圾判定', () => {
  it('只过滤三件套，大小写敏感，Thumbs.db 保留', () => {
    expect(isSystemEntry('__MACOSX')).toBe(true);
    expect(isSystemEntry('a/__MACOSX/b.txt')).toBe(true);
    expect(isSystemEntry('._junk')).toBe(true);
    expect(isSystemEntry('docs/.DS_Store')).toBe(true);
    expect(isSystemEntry('Thumbs.db')).toBe(false);
    expect(isSystemEntry('docs/Thumbs.db')).toBe(false);
    expect(isSystemEntry('__macosx')).toBe(false);
    expect(isSystemEntry('.ds_store')).toBe(false);
    expect(isSystemEntry('前置/SomeMod/manifest.json')).toBe(false);
  });
});

describe('v51/T02 · 真实包前置嵌套端到端', () => {
  it('拆解 → 归档树：层级逐字一致、垃圾全无、其他文件一个不少', async () => {
    const file = await zipToFile({
      '前置/SomeMod/manifest.json': manifest(),
      '前置/SomeMod/content/patch.json': '{}',
      '前置/SomeMod/content/deep/a.txt': 'A',
      '前置/子目录/readme.txt': 'R',
      '前置/readme.txt': 'TOP',
      '__MACOSX/._junk': 'junk',
      '前置/.DS_Store': 'cache',
      'Thumbs.db': 'windows',
      'loose.txt': 'L',
    });
    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.skipped).toEqual([]);

    const manifestMod = outcome.mods.find((mod) => mod.uniqueId === 'some.mod');
    expect(manifestMod).toBeDefined();
    expect(manifestMod?.sourcePath).toBe('前置/SomeMod/');
    expect(manifestMod?.rootFolder).toBe('SomeMod');
    expect(manifestMod?.groupPath).toBe('前置');
    const plainMod = outcome.mods.find((mod) => mod.isPlainFolder === true && mod.sourcePath === '前置/');
    expect(plainMod).toBeDefined();
    const rootMod = outcome.mods.find((mod) => mod.sourcePath === '__root__/');
    expect(rootMod).toBeDefined();

    const index = buildArchiveIndex(outcome.mods);
    const rootNames = listArchiveChildren(index, []).map((node) => node.name);
    expect(rootNames).toEqual(expect.arrayContaining(['前置', 'Thumbs.db', 'loose.txt']));
    expect(rootNames).not.toContain('SomeMod');
    expect(listArchiveChildren(index, ['前置']).map((node) => node.name).sort()).toEqual([
      'SomeMod', 'readme.txt', '子目录',
    ]);
    const files = Array.from(index.byPath.keys())
      .filter((path) => index.byPath.get(path)?.kind === 'file')
      .sort();
    expect(files).toEqual([
      'Thumbs.db',
      'loose.txt',
      '前置/SomeMod/content/deep/a.txt',
      '前置/SomeMod/content/patch.json',
      '前置/SomeMod/manifest.json',
      '前置/readme.txt',
      '前置/子目录/readme.txt',
    ]);
    expect(files.some((path) => path.includes('__MACOSX'))).toBe(false);
    expect(files.some((path) => path.includes('._junk'))).toBe(false);
    expect(files.some((path) => path.includes('.DS_Store'))).toBe(false);

    const compressed = collectArchiveFiles(outcome.mods, ['前置']).map((item) => item.path).sort();
    expect(compressed).toEqual([
      '前置/SomeMod/content/deep/a.txt',
      '前置/SomeMod/content/patch.json',
      '前置/SomeMod/manifest.json',
      '前置/readme.txt',
      '前置/子目录/readme.txt',
    ]);
    expect(compressed).not.toContain('loose.txt');
    expect(compressed.some((path) => path.startsWith('SomeMod/'))).toBe(false);
    expect(compressed.some((path) => path.includes('前置/前置/'))).toBe(false);
  });
});
