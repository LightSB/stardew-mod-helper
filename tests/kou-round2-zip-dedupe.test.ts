// @vitest-environment jsdom
/**
 * 工程师回归 · QA Round2「同分类多模组被加 -2」Bug 修复验证。
 * 直接调 packTreeToZip / buildModsZip，用 JSZip 回读，精确锁定三件事：
 * 1) wysiwyg 同分类多模组路径逐字等于所见、不含 -2；
 * 2) wysiwyg 仅完整文件路径真正冲突时才 -2，且加在最后一段（保留父链）；
 * 3) 非 wysiwyg 旧产物（默认包裹 / wrapRootFolder=false / modWrapFlags /
 *    pathResolver / buildModsZip 别名）逐字不变，零回归。
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildModsZip, packTreeToZip } from '../src/services/zipService';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

function f(name: string, text: string): FSTreeNode {
  return {
    nodeId: `f-${name}-${text.length}`,
    name,
    kind: 'file',
    children: [],
    data: new Blob([text], { type: 'text/plain' }),
    size: text.length,
    mime: 'text/plain',
  };
}

function d(name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId: `d-${name}`, name, kind: 'dir', children, size: 0 };
}

function mod(id: string, rootFolder: string, fileTree: FSTreeNode[]): LocalMod {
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
    fileCount: 0,
    totalSize: 0,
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

async function pathsOf(blob: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  return Object.keys(zip.files)
    .filter((name) => !zip.files[name]?.dir)
    .sort();
}

/** 走第 6 参 wysiwyg=true；第 3/4/5 参显式 undefined 冻结旧签名。 */
async function wysiwyg(mods: LocalMod[]): Promise<string[]> {
  return pathsOf(await packTreeToZip(mods, undefined, undefined, undefined, undefined, true));
}

describe('Round2 · wysiwyg 顶层不再按分类名去重', () => {
  it('同分类多模组：真实父链逐字保留，无 前置-2', async () => {
    const cc = mod('cc', '', [
      d('前置', [d('CheckCompatibility', [f('config.json', 'C'), f('manifest.json', 'M')])]),
    ]);
    const other = mod('other', '', [
      d('前置', [d('OtherMod', [f('other.txt', 'O')])]),
    ]);

    const paths = await wysiwyg([cc, other]);
    expect(paths).toEqual([
      '前置/CheckCompatibility/config.json',
      '前置/CheckCompatibility/manifest.json',
      '前置/OtherMod/other.txt',
    ]);
    expect(paths.some((p) => p.includes('前置-2'))).toBe(false);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('同分类 + 跨分类混合：各自落到自己的分类目录，全程无 -2', async () => {
    const cc = mod('cc', '', [d('前置', [d('CheckCompatibility', [f('config.json', 'C')])])]);
    const other = mod('other', '', [d('前置', [d('OtherMod', [f('other.txt', 'O')])])]);
    const mb = mod('mb', '', [d('功能', [d('ModB', [f('x.txt', 'X')])])]);

    expect(await wysiwyg([cc, other, mb])).toEqual([
      '前置/CheckCompatibility/config.json',
      '前置/OtherMod/other.txt',
      '功能/ModB/x.txt',
    ]);
  });

  it('完整文件路径真正冲突：-2 加在最后一段文件名，父链不变', async () => {
    const first = mod('a', '', [
      d('前置', [d('DupMod', [f('same.txt', 'A'), f('only-a.txt', 'A')])]),
    ]);
    const second = mod('b', '', [
      d('前置', [d('DupMod', [f('same.txt', 'B'), f('only-b.txt', 'B')])]),
    ]);

    const paths = await wysiwyg([first, second]);
    expect(paths).toEqual([
      '前置/DupMod/only-a.txt',
      '前置/DupMod/only-b.txt',
      '前置/DupMod/same.txt',
      '前置/DupMod/same.txt-2',
    ]);
    // -2 绝不能污染分类层或模组层。
    expect(paths.some((p) => p.includes('前置-2') || p.includes('DupMod-2'))).toBe(false);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('Round2 · 非 wysiwyg 旧产物逐字不变（零回归）', () => {
  it('默认包裹 rootFolder + 顶层同名 -2：packSelected 旧口径逐字不变', async () => {
    const first = mod('m1', 'MyMod', [
      f('manifest.json', '{}'),
      d('Assets', [f('a.xnb', 'X')]),
      d('EmptyDir', []),
    ]);
    const second = mod('m2', 'MyMod', [f('readme.txt', 'hello')]);

    expect(await pathsOf(await packTreeToZip([first, second]))).toEqual([
      'MyMod-2/readme.txt',
      'MyMod/Assets/a.xnb',
      'MyMod/manifest.json',
    ]);
  });

  it('wrapRootFolder=false 顶层同名仍走 -2：Docs-2/b.txt 不变', async () => {
    const first = mod('m1', 'Docs', [d('Docs', [f('a.txt', 'A')])]);
    const second = mod('m2', 'Docs', [d('Docs', [f('b.txt', 'B')])]);

    expect(await pathsOf(await packTreeToZip([first, second], undefined, false))).toEqual([
      'Docs-2/b.txt',
      'Docs/a.txt',
    ]);
  });

  it('modWrapFlags 混合勾选产物逐字不变', async () => {
    const mountPoint = mod('m1', 'MyMod', [
      f('manifest.json', '{}'),
      d('Assets', [f('a.xnb', 'X')]),
    ]);
    const subDir = mod('m2', 'Docs', [d('Docs', [f('z.txt', 'Z')])]);

    expect(await pathsOf(await packTreeToZip(
      [mountPoint, subDir],
      undefined,
      true,
      [true, false],
    ))).toEqual([
      'Docs/z.txt',
      'MyMod/Assets/a.xnb',
      'MyMod/manifest.json',
    ]);
  });

  it('pathResolver 第 5 参与 buildModsZip 兼容别名产物逐字不变', async () => {
    const withResolver = mod('m1', 'ShouldBeIgnored', [f('manifest.json', '{}')]);
    expect(await pathsOf(await packTreeToZip(
      [withResolver],
      undefined,
      undefined,
      undefined,
      () => '前置/CheckCompatibility',
    ))).toEqual(['前置/CheckCompatibility/manifest.json']);

    const legacy = mod('m2', 'Docs', [d('Docs', [f('a.txt', 'A')])]);
    expect(await pathsOf(await buildModsZip([legacy]))).toEqual(['Docs/Docs/a.txt']);
  });
});
