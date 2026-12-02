// @vitest-environment jsdom
/**
 * 【v51/T02】真实 zip → parseModsZip：垃圾零残留、正常文件零丢失、前置父链字段正确。
 * v61 归档投影已下线：buildArchiveIndex / collectArchiveFiles / listArchiveChildren 断言删除，
 * 端到端垃圾过滤改为遍历真实 fileTree 验证。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseModsZip } from '../src/services/zipService';
import { isSystemEntry } from '../src/utils/systemEntry';
import type { FSTreeNode } from '../src/types/workspace';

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

function collectNames(nodes: FSTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: FSTreeNode[]): void => {
    for (const node of list) {
      out.push(node.name);
      if (node.kind === 'dir') {
        walk(Array.isArray(node.children) ? node.children : []);
      }
    }
  };
  walk(nodes);
  return out;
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
  it('拆解 → 真实 fileTree：字段正确、垃圾全无、其他文件一个不少', async () => {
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

    // 端到端垃圾过滤：遍历真实 fileTree，垃圾节点不存在、正常文件一个不少。
    const names = outcome.mods.flatMap((mod) => collectNames(mod.fileTree));
    for (const kept of ['manifest.json', 'patch.json', 'a.txt', 'readme.txt', 'Thumbs.db', 'loose.txt']) {
      expect(names).toContain(kept);
    }
    for (const junk of ['__MACOSX', '._junk', '.DS_Store']) {
      expect(names).not.toContain(junk);
    }
  });
});
