// @vitest-environment jsdom
/**
 * 【v45/P2】压缩路径回归：
 * - FM 压缩子目录/文件时以节点自身为根，不再多套一层同名目录；
 * - packSelected 依赖的默认打包口径（套 rootFolder、-2 去重）逐字不变。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { packTreeToZip } from '../src/services/zipService';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

function blob(text: string): Blob {
  return new Blob([text], { type: 'text/plain' });
}

function fileNode(name: string, content: string): FSTreeNode {
  return {
    nodeId: `f-${name}`,
    name,
    kind: 'file',
    children: [],
    data: blob(content),
    size: content.length,
    mime: 'text/plain',
  };
}

function dirNode(name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId: `d-${name}`, name, kind: 'dir', children, size: 0 };
}

function makeMod(id: string, rootFolder: string, fileTree: FSTreeNode[]): LocalMod {
  return {
    id,
    name: id,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree,
    fileCount: 1,
    totalSize: 100,
    rootFolder,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

async function namesOf(zipBlob: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(await zipBlob.arrayBuffer());
  return Object.keys(zip.files)
    .filter((name) => !zip.files[name]?.dir)
    .sort();
}

describe('v45/P2 · FM 压缩以节点自身为根', () => {
  it('压缩子目录：wrapRootFolder=false 时 zip 内为 Docs/a.txt，无 Docs/Docs 重复层', async () => {
    const mod = makeMod('m1', 'Docs', [dirNode('Docs', [fileNode('a.txt', 'A')])]);
    expect(await namesOf(await packTreeToZip([mod], undefined, false))).toEqual(['Docs/a.txt']);
  });

  it('压缩单文件：wrapRootFolder=false 时 zip 内为 a.txt 本身', async () => {
    const mod = makeMod('m1', 'a.txt', [fileNode('a.txt', 'A')]);
    expect(await namesOf(await packTreeToZip([mod], undefined, false))).toEqual(['a.txt']);
  });

  it('多选同名子目录仍走 -2 去重：Docs-2/b.txt 与 Docs/a.txt', async () => {
    const first = makeMod('m1', 'Docs', [dirNode('Docs', [fileNode('a.txt', 'A')])]);
    const second = makeMod('m2', 'Docs', [dirNode('Docs', [fileNode('b.txt', 'B')])]);
    expect(await namesOf(await packTreeToZip([first, second], undefined, false))).toEqual([
      'Docs-2/b.txt',
      'Docs/a.txt',
    ]);
  });
});

describe('P3 · 混合勾选逐 mod 包裹标志', () => {
  it('挂载点 + 子目录同时打包：子目录不再多套一层 Docs/Docs', async () => {
    const mountPoint = makeMod('m1', 'MyMod', [
      fileNode('manifest.json', '{}'),
      dirNode('Assets', [fileNode('a.xnb', 'X')]),
    ]);
    const subDir = makeMod('m2', 'Docs', [dirNode('Docs', [fileNode('z.txt', 'Z')])]);
    const names = await namesOf(await packTreeToZip(
      [mountPoint, subDir],
      undefined,
      true,
      [true, false],
    ));
    expect(names).toEqual([
      'Docs/z.txt',
      'MyMod/Assets/a.xnb',
      'MyMod/manifest.json',
    ]);
    expect(names.some((name) => name.includes('Docs/Docs'))).toBe(false);
  });

  it('混合场景下同名仍走 -2 去重，且标志缺省时回落整批布尔', async () => {
    const mountPoint = makeMod('m1', 'Docs', [fileNode('manifest.json', '{}')]);
    const subDir = makeMod('m2', 'Docs', [dirNode('Docs', [fileNode('z.txt', 'Z')])]);
    expect(await namesOf(await packTreeToZip(
      [mountPoint, subDir],
      undefined,
      true,
      [true, false],
    ))).toEqual(['Docs-2/z.txt', 'Docs/manifest.json']);

    const onlySub = makeMod('m3', 'Docs', [dirNode('Docs', [fileNode('z.txt', 'Z')])]);
    expect(await namesOf(await packTreeToZip([onlySub], undefined, true))).toEqual(['Docs/Docs/z.txt']);
    expect(await namesOf(await packTreeToZip([onlySub], undefined, true, []))).toEqual(['Docs/Docs/z.txt']);
    expect(await namesOf(await packTreeToZip([onlySub], undefined, false, [true]))).toEqual(['Docs/Docs/z.txt']);
  });
});

describe('v45/P2 · packSelected 默认打包口径逐字不变', () => {
  it('不传第三参数与显式 true 产物一致，仍套一层 rootFolder', async () => {
    const mod = makeMod('m1', 'Docs', [dirNode('Docs', [fileNode('a.txt', 'A')])]);
    const byDefault = await namesOf(await packTreeToZip([mod]));
    const explicitTrue = await namesOf(await packTreeToZip([mod], undefined, true));
    expect(byDefault).toEqual(['Docs/Docs/a.txt']);
    expect(explicitTrue).toEqual(byDefault);
  });

  it('按模组打包产物：rootFolder/子目录/文件 + 同名 -2 去重不变', async () => {
    const first = makeMod('m1', 'MyMod', [
      fileNode('manifest.json', '{}'),
      dirNode('Assets', [fileNode('a.xnb', 'X')]),
      dirNode('EmptyDir', []),
    ]);
    const second = makeMod('m2', 'MyMod', [fileNode('readme.txt', 'hello')]);
    const names = await namesOf(await packTreeToZip([first, second]));
    expect(names).toEqual([
      'MyMod-2/readme.txt',
      'MyMod/Assets/a.xnb',
      'MyMod/manifest.json',
    ]);
    expect(names.some((name) => name.includes('EmptyDir'))).toBe(false);
  });
});
