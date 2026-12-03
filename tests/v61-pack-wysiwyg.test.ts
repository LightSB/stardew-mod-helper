/**
 * 【v61/T05 · T02】打包所见即所得（I-3）：
 * packTreeToZip 第 6 参 wysiwyg=true 时，zip 内路径 = 真实 fileTree 所见路径，
 * 不叠加 sourcePath / rootFolder 前缀；同分类多模组保留真实分类目录（顶层不再 -2 去重），
 * -2 仅用于完整文件路径真正冲突；前 5 参产物逐字不变。
 */
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { packTreeToZip } from '../src/services/zipService';
import { buildTreeFromPaths } from '../src/utils/fsTree';

function file(nodeId: string, name: string, text = name): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob([text]), size: text.length, mime: 'text/plain' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'T',
    version: '1',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 10,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

async function zipNames(blob: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  return Object.keys(zip.files).filter((name) => !zip.files[name]?.dir).sort();
}

describe('v61/T02-A · wysiwyg 产物 = 真实树路径', () => {
  it('单一完整路径模组：zip 路径 = 原始 zip 层级，不叠加 sourcePath 前缀', async () => {
    // 【v62根治/T03】新导入直接按 zip 完整相对路径建树，无 ::mat:: 父链。
    const mod = makeMod('m1', {
      rootFolder: 'MyMod',
      sourcePath: 'Mods/MyMod/',
      sourcePathMaterialized: true,
      fileTree: buildTreeFromPaths([
        { path: 'Mods/MyMod/manifest.json', blob: new Blob(['{}']) },
        { path: 'Mods/MyMod/content/a.txt', blob: new Blob(['A']) },
      ]),
    });
    const blob = await packTreeToZip([mod], undefined, undefined, undefined, undefined, true);
    // 真实树顶层就是压缩包里的「Mods」，所见即所得，无额外 rootFolder 包裹。
    expect(await zipNames(blob)).toEqual([
      'Mods/MyMod/content/a.txt',
      'Mods/MyMod/manifest.json',
    ]);
  });

  it('导入→打包往返：wysiwyg 产物路径与上传 zip 完全一致（压缩前=解压后）', async () => {
    const original = [
      '前置/ModA/content/a.txt',
      '前置/ModA/manifest.json',
      '前置/功能包/配置.json',
    ];
    const mod = makeMod('roundtrip', {
      rootFolder: 'ModA',
      sourcePath: '前置/ModA/',
      sourcePathMaterialized: true,
      fileTree: buildTreeFromPaths(original.map((path) => ({ path, blob: new Blob([path]) }))),
    });
    // 跨模组去重不影响单模组往返；这里只验证路径集合逐字相等。
    const blob = await packTreeToZip([mod], undefined, undefined, undefined, undefined, true);
    expect(await zipNames(blob)).toEqual([...original].sort());
  });

  it('未实体化的真实子目录：以 fileTree 顶层为 zip 顶层', async () => {
    const mod = makeMod('m1', {
      rootFolder: 'DocsRoot',
      fileTree: [dir('d-docs', 'Docs', [file('f-a', 'a.txt', 'A')])],
    });
    const blob = await packTreeToZip([mod], undefined, undefined, undefined, undefined, true);
    expect(await zipNames(blob)).toEqual(['Docs/a.txt']);
  });

  it('跨模组同名顶层不再 -2：各自保留真实分类目录，路径不覆盖', async () => {
    const mods = [
      makeMod('m1', { fileTree: [dir('d1', '前置', [file('f1', 'a.txt', 'A')])] }),
      makeMod('m2', { fileTree: [dir('d2', '前置', [file('f2', 'b.txt', 'B')])] }),
    ];
    const blob = await packTreeToZip(mods, undefined, undefined, undefined, undefined, true);
    expect(await zipNames(blob)).toEqual(['前置/a.txt', '前置/b.txt']);
  });
});

describe('v61/T02-B · 前 5 参默认行为冻结', () => {
  it('不传 wysiwyg 时仍套 rootFolder（旧产物逐字不变）', async () => {
    const mod = makeMod('m1', {
      rootFolder: 'MyMod',
      fileTree: [file('f-manifest', 'manifest.json', '{}'), dir('d-content', 'content', [file('f-a', 'a.txt', 'A')])],
    });
    const blob = await packTreeToZip([mod]);
    expect(await zipNames(blob)).toEqual([
      'MyMod/content/a.txt',
      'MyMod/manifest.json',
    ]);
  });

  it('传 pathResolver 但无 wysiwyg：仍叠加 resolver 前缀（旧口径兼容）', async () => {
    const mod = makeMod('m1', {
      rootFolder: 'Inner',
      fileTree: [file('f', 'x.txt', 'X')],
    });
    const blob = await packTreeToZip([mod], undefined, undefined, undefined, () => '外层/前缀');
    expect(await zipNames(blob)).toEqual(['外层/前缀/x.txt']);
  });
});
