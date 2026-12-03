// @vitest-environment jsdom
/**
 * QA 独立探针（v64 改写）：真实 zip 解析链路「压缩前 = 解压后」。
 * 断言对象从「N 个模组各自完整树」改为「1 FsRoot 唯一完整树 + N 条索引记录」。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { FS_ROOT_ID } from '../src/config';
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

describe('QA-v64 独立探针 · 压缩前=解压后（单一真实树）', () => {
  it('一个大包多分类：FsRoot 树逐路径等于 zip 相对路径，顶层逐字为分类层', async () => {
    const outcome = await parseModsZip(await zipFile(ZIP_ENTRIES), 'folder-zip');
    expect(outcome.skipped).toEqual([]);
    const root = outcome.fsRoot!;
    expect(root).toBeDefined();
    expect(root.id).toBe(FS_ROOT_ID);
    expect(root.role).toBe('fs-root');
    // 【第一验收点】FM 根层逐字 = [前置, 功能]，无包名挂载层。
    expect(root.fileTree.map((node) => node.name).slice().sort()).toEqual(['前置', '功能']);
    expect(allPaths(root.fileTree).sort()).toEqual([
      '前置',
      '前置/ModA',
      '前置/ModA/content',
      '前置/ModA/content/a.txt',
      '前置/ModA/manifest.json',
      '功能',
      '功能/ModB',
      '功能/ModB/Thumbs.db',
      '功能/ModB/x.txt',
    ]);
    expect(countName(root.fileTree, '前置')).toBe(1);
    expect(countName(root.fileTree, 'ModA')).toBe(1);
    expect(JSON.stringify(root.fileTree)).not.toContain('::mat::');

    const indexed = outcome.indexMods ?? [];
    expect(indexed).toHaveLength(2);
    expect(indexed.every((mod) => mod.role === 'mod' && mod.fileTree.length === 0)).toBe(true);
    const modA = indexed.find((mod) => mod.name === 'ModA')!;
    expect(modA).toBeDefined();
    expect(modA.sourcePath).toBe('前置/ModA/');
    expect(modA.sourcePathMaterialized).toBe(true);
    expect(modA.treeRootId).toBeTruthy();
    expect(modA.manifestNodeId).toBeTruthy();
    const modB = indexed.find((mod) => mod.isPlainFolder === true)!;
    expect(modB).toBeDefined();
    expect(modB.sourcePath).toBe('功能/');
    // 解析层兼容视图仍逐字产出（不参与落库）。
    expect(outcome.mods).toHaveLength(2);
  });

  it('同目录已含重复段（前置/前置）时原样保留，不合并、不剥离', async () => {
    const outcome = await parseModsZip(await zipFile({
      '前置/前置/ModA/manifest.json': '{"Name":"Dup","UniqueID":"qa.dup","UpdateKeys":[]}',
      '前置/前置/ModA/readme.txt': 'R',
    }), 'real-dup.zip');
    expect(outcome.skipped).toEqual([]);
    expect(allPaths(outcome.fsRoot!.fileTree).sort()).toEqual([
      '前置',
      '前置/前置',
      '前置/前置/ModA',
      '前置/前置/ModA/manifest.json',
      '前置/前置/ModA/readme.txt',
    ]);
    expect(countName(outcome.fsRoot!.fileTree, '前置')).toBe(2);
  });
});
