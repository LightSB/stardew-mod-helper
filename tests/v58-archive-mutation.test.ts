/**
 * 【v61/T05 迁移】真实树删除/自环数据层回归：
 * ① classifyDeleteTargets 只接受真实节点，历史归档 ref / 失效 key 一律 skipped（I-4 兼容保留）；
 * ② isInSubtree 只做真实节点子树判定（跨 mod 恒 false）；
 * ③ @root 仅表示真实挂载点，不再是归档哨兵特例。
 * 【v61 收尾】resolveArchiveNodeRefs / buildArchiveIndex 等归档投影能力随死文件删除；
 * 失效项可读原因断言从 v60-archive-op-scope 迁入本文件（有效能力，保住覆盖）。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { classifyDeleteTargets } from '../src/utils/fmDeleteTargets';
import { isInSubtree, parseRefKey, refToKey } from '../src/utils/virtualFS';

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], size: 1, data: new Blob(['x']) };
}

function dir(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function makeMod(id: string, sourcePath: string, fileTree: FSTreeNode[]): LocalMod {
  return {
    id,
    name: id,
    author: 'T',
    version: '1',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree,
    fileCount: 1,
    totalSize: 1,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    sourcePath,
  };
}

const mods: LocalMod[] = [
  makeMod('M1', '前置/CP/', [dir('d-config', 'config', [file('f-a', 'a.json')])]),
  makeMod('M2', '前置/', [file('f-root', 'config.json')]),
];

describe('v61/T05-B · isInSubtree 真实子树判定', () => {
  it('真实目录含自身及其后代；跨 mod 恒 false', () => {
    expect(isInSubtree({ modId: 'M1', nodeId: 'd-config' }, { modId: 'M1', nodeId: 'f-a' }, mods)).toBe(true);
    expect(isInSubtree({ modId: 'M1', nodeId: 'd-config' }, { modId: 'M1', nodeId: 'd-config' }, mods)).toBe(true);
    expect(isInSubtree({ modId: 'M1', nodeId: 'f-a' }, { modId: 'M1', nodeId: 'd-config' }, mods)).toBe(false);
    expect(isInSubtree({ modId: 'M1', nodeId: 'd-config' }, { modId: 'M2', nodeId: 'f-root' }, mods)).toBe(false);
  });
});

describe('v61/T05-C · classifyDeleteTargets 真实节点分类', () => {
  it('真实 key 命中节点；历史归档 key / 失效 key / 非法 key 一律 skipped', () => {
    const result = classifyDeleteTargets(
      ['__archive__::前置', 'M1::d-config', 'M2::missing', 'bad-key'],
      mods,
    );
    const keys = [...result.nodeRefs.map(refToKey)].sort();
    expect(keys).toEqual(['M1::d-config']);
    expect(result.skipped).toBe(3);
    expect(result.clearedKeys).toEqual(['M1::d-config']);
  });

  it('不传 archiveIndex 时保持旧签名口径', () => {
    const result = classifyDeleteTargets(['__archive__::前置'], mods);
    expect(result.nodeRefs).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(result.clearedKeys).toEqual([]);
  });

  it('真实节点失效时给出可读原因（从 v60-archive-op-scope 迁入，保住有效覆盖）', () => {
    const staleKey = 'M1::已删除的文件';
    const result = classifyDeleteTargets([staleKey], mods);
    expect(result.nodeRefs).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(result.skippedDetails?.[0]).toMatch(/已失效|不存在/);
    expect(result.clearedKeys).toEqual([]);
  });
});

describe('v61/T05-D · @root 语义收敛', () => {
  it('@root 只代表真实挂载点；历史 __archive__ key 不再特殊放行', () => {
    expect(parseRefKey('__archive__::@root')).toEqual({ modId: '__archive__', nodeId: null });
    expect(parseRefKey('M1::@root')).toEqual({ modId: 'M1', nodeId: null });
    expect(refToKey({ modId: '__archive__', nodeId: '@root' })).toBe('__archive__::@root');
  });
});
