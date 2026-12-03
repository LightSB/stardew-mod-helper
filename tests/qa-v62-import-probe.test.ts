// @vitest-environment jsdom
/**
 * QA 独立探针（不复用工程师断言）：真实 zip 解析链路「压缩前 = 解压后」。
 * 直接调 parseModsZip（zip.js native 后端 + splitTreeByManifests + zipEntryClassifier
 * + buildTreeFromPaths），构造多级分类目录，逐路径比对 fileTree 与 zip 原始相对路径。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { FSTreeNode } from '../src/types/workspace';
import { parseModsZip } from '../src/services/zipService';

async function zipFile(entries: Record<string, string>, name = 'classified.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

/** 收集所有节点（含目录）的完整路径，重复层级会体现在数组里。 */
function allPaths(tree: FSTreeNode[], prefix = ''): string[] {
  const out: string[] = [];
  for (const node of tree) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    out.push(path);
    if (node.kind === 'dir') {
      out.push(...allPaths(Array.isArray(node.children) ? node.children : [], path));
    }
  }
  return out;
}

function countName(tree: FSTreeNode[], name: string): number {
  return allPaths(tree).filter((path) => path.split('/').pop() === name).length;
}

const ZIP_ENTRIES: Record<string, string> = {
  '前置/ModA/manifest.json': '{"Name":"ModA","UniqueID":"qa.moda","UpdateKeys":["Nexus:2400"]}',
  '前置/ModA/content/a.txt': 'A',
  '功能/ModB/x.txt': 'B',
  '功能/ModB/Thumbs.db': 'T',
};

describe('QA-v62 独立探针 · 压缩前=解压后（真实 zip 链路）', () => {
  it('多级分类目录导入后 fileTree 逐路径等于 zip 相对路径：单份、不重复、不丢层、无 ::mat::', async () => {
    const outcome = await parseModsZip(await zipFile(ZIP_ENTRIES), 'folder-zip');
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(2);

    const byRoot = new Map(outcome.mods.map((mod) => [mod.rootFolder, mod]));
    const modA = byRoot.get('ModA');
    expect(modA, 'manifest 模组 ModA 未生成').toBeDefined();
    // 完整相对路径建树：前置 → ModA → manifest.json / content → a.txt
    expect(allPaths(modA!.fileTree).sort()).toEqual([
      '前置',
      '前置/ModA',
      '前置/ModA/content',
      '前置/ModA/content/a.txt',
      '前置/ModA/manifest.json',
    ]);
    expect(modA!.sourcePath).toBe('前置/ModA/');
    expect(modA!.sourcePathMaterialized).toBe(true);

    const modB = outcome.mods.find((mod) => mod.isPlainFolder === true);
    expect(modB, '普通文件夹桶 ModB 未生成').toBeDefined();
    expect(allPaths(modB!.fileTree).sort()).toEqual([
      '功能',
      '功能/ModB',
      '功能/ModB/Thumbs.db',
      '功能/ModB/x.txt',
    ]);
    expect(modB!.sourcePath).toBe('功能/');
    expect(modB!.sourcePathMaterialized).toBe(true);

    // 全局形态：无工具标记、无重复父链（前置/ModA 各只一份）。
    for (const mod of outcome.mods) {
      expect(JSON.stringify(mod.fileTree)).not.toContain('::mat::');
      expect(countName(mod.fileTree, '前置')).toBeLessThanOrEqual(1);
      expect(countName(mod.fileTree, 'ModA')).toBeLessThanOrEqual(1);
    }
    expect(countName(modA!.fileTree, '前置')).toBe(1);
    expect(countName(modB!.fileTree, '功能')).toBe(1);
  });

  it('同目录已含重复段（前置/前置）时原样保留，不合并、不剥离', async () => {
    const outcome = await parseModsZip(await zipFile({
      '前置/前置/ModA/manifest.json': '{"Name":"Dup","UniqueID":"qa.dup","UpdateKeys":[]}',
      '前置/前置/ModA/readme.txt': 'R',
    }), 'real-dup.zip');
    expect(outcome.skipped).toEqual([]);
    const mod = outcome.mods[0];
    expect(allPaths(mod.fileTree).sort()).toEqual([
      '前置',
      '前置/前置',
      '前置/前置/ModA',
      '前置/前置/ModA/manifest.json',
      '前置/前置/ModA/readme.txt',
    ]);
    expect(countName(mod.fileTree, '前置')).toBe(2);
  });
});
