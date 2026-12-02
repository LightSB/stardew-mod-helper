/**
 * 【v52/T01+T05】packTreeToZip 旧签名 pathResolver 兼容 + 排序断言。
 * v61 归档投影已下线：buildArchiveIndex / collectSubtreeModIds 用例删除；
 * resolvePackRelativePath 为保住 packTreeToZip 第 5 参旧签名兼容测试而内联
 * （不再 import 已删除的 archiveTree.ts）。
 */
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  compareVirtualNodesBySort,
  decorateVirtualNodesForSort,
} from '../src/utils/librarySort';
import { packTreeToZip } from '../src/services/zipService';

const ROOT_TOKEN = '__root__';

function splitSegments(path: string | undefined | null): string[] {
  if (typeof path !== 'string' || path.length === 0) {
    return [];
  }
  return path
    .replace(/^\.\//, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

function sanitizeTopName(name: string, fallback: string): string {
  const cleaned = (typeof name === 'string' ? name : '')
    .replace(/[<>:"/\\|?*\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/** 内联自 archiveTree（已下线）：仅服务 packTreeToZip 旧签名兼容测试。 */
function resolvePackRelativePath(mod: LocalMod | null | undefined): string {
  if (!mod || typeof mod !== 'object') {
    return 'mod';
  }
  const hasSourcePath = typeof mod.sourcePath === 'string' && mod.sourcePath.length > 0;
  let derived = '';
  if (hasSourcePath) {
    const segments = splitSegments(mod.sourcePath);
    if (segments.length > 0 && segments[0] === ROOT_TOKEN) {
      segments.shift();
    }
    derived = segments.join('/');
  }
  const raw = derived.length > 0
    ? derived
    : splitSegments(mod.rootFolder).join('/')
      || sanitizeTopName(typeof mod.name === 'string' ? mod.name : '', '')
      || `mod-${mod.id}`;
  const segments = splitSegments(raw)
    .map((segment) => sanitizeTopName(segment, ''))
    .filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments.join('/') : `mod-${mod.id}`;
}

function blob(text: string): Blob {
  return new Blob([text], { type: 'text/plain' });
}

function file(name: string, text = name): FSTreeNode {
  return {
    nodeId: `f-${name}`,
    name,
    kind: 'file',
    children: [],
    data: blob(text),
    size: text.length,
    mime: 'text/plain',
  };
}

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [file('manifest.json', '{}'), file('content.json', '{}')],
    fileCount: 2,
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

async function zipPaths(archive: Blob): Promise<string[]> {
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  return Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort();
}

describe('v52/T01 · resolvePackRelativePath 路径公式（内联旧签名兼容）', () => {
  it('完整 sourcePath（含「前置」父链）逐段净化，中文段名逐字保留', () => {
    const mod = makeMod('m1', { sourcePath: '前置/ContentPatcher-1915/' });
    expect(resolvePackRelativePath(mod)).toBe('前置/ContentPatcher-1915');
    expect(mod.sourcePath).toBe('前置/ContentPatcher-1915/'); // 纯函数不改入参
  });

  it('逐段净化：段内非法字符被去掉，但「/」分隔层级保留', () => {
    const mod = makeMod('m1', { sourcePath: '前置/CP:1915?/' });
    expect(resolvePackRelativePath(mod)).toBe('前置/CP1915');
  });

  it('__root__ 与缺失 sourcePath 均回退 rootFolder（Q5/Q6）', () => {
    expect(resolvePackRelativePath(makeMod('m1', {
      sourcePath: '__root__/', rootFolder: '散文件桶', groupPath: '前置',
    }))).toBe('散文件桶');
    expect(resolvePackRelativePath(makeMod('m1', {
      rootFolder: 'OldMod', groupPath: '前置',
    }))).toBe('OldMod');
  });
});

describe('v52/T01 · 排序键与装饰（保留有效断言）', () => {
  it('旧夹具无排序键时比较器按名称排序，dir 恒定在前', () => {
    const nodes = [
      { ref: { modId: 'm', nodeId: 'z' }, name: 'z.txt', kind: 'file' as const, isMountPoint: false, size: 1 },
      { ref: { modId: 'm', nodeId: 'b' }, name: 'b', kind: 'dir' as const, isMountPoint: false, size: 0 },
      { ref: { modId: 'm', nodeId: 'a' }, name: 'a.txt', kind: 'file' as const, isMountPoint: false, size: 1 },
    ];
    const ordered = [...nodes].sort((a, b) => compareVirtualNodesBySort(a, b, 'status'));
    expect(ordered.map((node) => node.name)).toEqual(['b', 'a.txt', 'z.txt']);
  });

  it('decorate 返回浅拷贝新节点，不改入参', () => {
    const original = { ref: { modId: 'm', nodeId: null }, name: 'M', kind: 'dir' as const, isMountPoint: true, size: 0 };
    const decorated = decorateVirtualNodesForSort([original], [makeMod('m')], null, false);
    expect(decorated[0]).not.toBe(original);
    expect(original).not.toHaveProperty('sortModId');
    expect(decorated[0].sortStatusRank).toBe(1);
  });
});

describe('v52/T05 · packTreeToZip pathResolver', () => {
  it('未传 resolver 时逐字旧行为：Mods.zip 顶层就是 rootFolder', async () => {
    const archive = await packTreeToZip([makeMod('Alpha', { rootFolder: 'Alpha' })]);
    expect(await zipPaths(archive)).toEqual(['Alpha/content.json', 'Alpha/manifest.json']);
  });

  it('传入 resolver 时产物含完整父链，共享父级不重复层', async () => {
    const mods = [
      makeMod('m1', { rootFolder: 'ContentPatcher-1915', sourcePath: '前置/ContentPatcher-1915/' }),
      makeMod('m2', { rootFolder: 'Other-2400', sourcePath: '前置/Other-2400/' }),
    ];
    const archive = await packTreeToZip(mods, undefined, undefined, undefined, resolvePackRelativePath);
    expect(await zipPaths(archive)).toEqual([
      '前置/ContentPatcher-1915/content.json',
      '前置/ContentPatcher-1915/manifest.json',
      '前置/Other-2400/content.json',
      '前置/Other-2400/manifest.json',
    ]);
  });

  it('同名前缀 -2 后缀加到最后一段', async () => {
    const mods = [
      makeMod('m1', { rootFolder: 'SomeMod', sourcePath: '前置/SomeMod/' }),
      makeMod('m2', { rootFolder: 'SomeMod', sourcePath: '前置/SomeMod/' }),
    ];
    const archive = await packTreeToZip(mods, undefined, undefined, undefined, resolvePackRelativePath);
    const paths = await zipPaths(archive);
    expect(paths).toContain('前置/SomeMod/manifest.json');
    expect(paths).toContain('前置/SomeMod-2/manifest.json');
    expect(paths.some((path) => path.includes('前置/前置'))).toBe(false);
  });
});
