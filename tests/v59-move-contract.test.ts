/**
 * 【v61/T05 迁移】移动目标层级树纯函数契约（单一真实树）：
 * 根层=全部挂载点（无归档根）/ 只列当前层 / 真实 ref（navRef===ref）/ cursor→target /
 * 面包屑 / 自环 blocked / 过滤纪律 / 实体化父链成为可点真实节点。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod, NodeRef } from '../src/types/workspace';
import { materializeSourcePath } from '../src/utils/sourcePathMaterialize';
import {
  cursorDisplayName,
  cursorNames,
  cursorTarget,
  jumpMoveCursor,
  listMoveChildren,
  listMoveRootEntries,
  pushMoveCursor,
  type MoveCursor,
} from '../src/utils/moveTargetTree';
import { refToKey } from '../src/utils/virtualFS';

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['x']), size: 1 };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, fileTree: FSTreeNode[], sourcePath = ''): LocalMod {
  return {
    id, name: id, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree, fileCount: 1, totalSize: 1,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...(sourcePath ? { sourcePath } : {}),
  };
}

const mods: LocalMod[] = [
  makeMod('m1', [
    dir('d-assets', 'assets', [dir('d-deep', 'deep', [file('f-a', 'a.txt')])]),
    dir('d-mac', '__MACOSX'),
    dir('d-dot', '._hidden'),
    dir('d-ds', '.DS_Store'),
    dir('d-thumbs', 'Thumbs.db'),
    file('f-root', 'manifest.json'),
  ], 'CP/AutoDoor/'),
  makeMod('m2', [dir('d-config', 'config', [file('f-c', 'c.json')])]),
];

const mountCursor: MoveCursor = { kind: 'mount', path: [{ modId: 'm1', nodeId: null }] };

describe('v61/T05-A · 根层并列与当前层枚举', () => {
  it('根层 = 全部真实挂载点，无归档根 / 合成目录', () => {
    const entries = listMoveRootEntries(mods);
    expect(entries.map((entry) => entry.name)).toEqual(['m1', 'm2']);
    expect(entries.every((entry) => entry.ref.nodeId === null)).toBe(true);
    expect(entries.every((entry) => entry.navRef === entry.ref)).toBe(true);
  });

  it('挂载点层只列当前层：有 assets 但无孙层 deep，且文件不入列', () => {
    const names = listMoveChildren(mods, mountCursor).map((entry) => entry.name);
    expect(names).toContain('assets');
    expect(names).not.toContain('deep');
    expect(names).not.toContain('manifest.json');
  });

  it('只过滤 __MACOSX / ._* / .DS_Store，Thumbs.db 必须保留', () => {
    const names = listMoveChildren(mods, mountCursor).map((entry) => entry.name);
    expect(names).not.toContain('__MACOSX');
    expect(names).not.toContain('._hidden');
    expect(names).not.toContain('.DS_Store');
    expect(names).toContain('Thumbs.db');
  });

  it('逐层下钻：进入 assets 才看到 deep，current 层目录数不递归统计', () => {
    const assets = listMoveChildren(mods, mountCursor).find((entry) => entry.name === 'assets')!;
    expect(assets.count).toBe(1); // 直接子项 deep，不含 deep 下的文件
    const next = pushMoveCursor(mountCursor, assets);
    expect(cursorTarget(next)).toEqual({ modId: 'm1', nodeId: 'd-assets' });
    expect(listMoveChildren(mods, next).map((entry) => entry.name)).toEqual(['deep']);
  });

  it('根层不可确认；面包屑回退任一级', () => {
    expect(cursorTarget({ kind: 'root' })).toBeNull();
    const assets = listMoveChildren(mods, mountCursor).find((entry) => entry.name === 'assets')!;
    const assetsCursor = pushMoveCursor(mountCursor, assets);
    const deepCursor = pushMoveCursor(assetsCursor, listMoveChildren(mods, assetsCursor)[0]);
    expect(cursorNames(deepCursor, mods)).toEqual(['m1', 'assets', 'deep']);
    expect(jumpMoveCursor(deepCursor, 0)).toEqual({ kind: 'mount', path: [{ modId: 'm1', nodeId: null }] });
    expect(jumpMoveCursor(deepCursor, -1)).toEqual({ kind: 'root' });
  });
});

describe('v61/T05-B · 实体化父链成为真实可移节点', () => {
  const materialized = mods.map((mod) => materializeSourcePath(mod));

  it('sourcePath 前缀实体化为真实目录，ref 为真实 modId::nodeId', () => {
    const cp = listMoveChildren(materialized, mountCursor).find((entry) => entry.name === 'CP')!;
    expect(cp.ref.modId).toBe('m1');
    expect(typeof cp.ref.nodeId).toBe('string');
    expect(cp.ref.nodeId).not.toBeNull();
    expect(cp.navRef).toEqual(cp.ref);

    const cpCursor = pushMoveCursor(mountCursor, cp);
    const autoDoor = listMoveChildren(materialized, cpCursor).find((entry) => entry.name === 'AutoDoor')!;
    expect(autoDoor.ref.modId).toBe('m1');
    expect(typeof autoDoor.ref.nodeId).toBe('string');

    const autoCursor = pushMoveCursor(cpCursor, autoDoor);
    const assets = listMoveChildren(materialized, autoCursor).find((entry) => entry.name === 'assets')!;
    expect(assets.ref).toEqual({ modId: 'm1', nodeId: 'd-assets' });
    expect(cursorTarget(pushMoveCursor(autoCursor, assets))).toEqual(assets.ref);
    expect(cursorNames(autoCursor, materialized)).toEqual(['m1', 'CP', 'AutoDoor']);
  });

  it('面包屑回退到挂载点与根层', () => {
    const cp = listMoveChildren(materialized, mountCursor).find((entry) => entry.name === 'CP')!;
    const cpCursor = pushMoveCursor(mountCursor, cp);
    expect(jumpMoveCursor(cpCursor, 0)).toEqual({ kind: 'mount', path: [{ modId: 'm1', nodeId: null }] });
    expect(jumpMoveCursor(cpCursor, -1)).toEqual({ kind: 'root' });
  });
});

describe('v61/T05-C · 自环标记与 ref 唯一来源', () => {
  it('源为 assets 时，assets 行 blocked、兄弟 config 不 blocked', () => {
    const sources: NodeRef[] = [{ modId: 'm1', nodeId: 'd-assets' }];
    const rows = listMoveChildren(mods, mountCursor, undefined, sources);
    expect(rows.find((entry) => entry.name === 'assets')?.blocked).toBe(true);
    expect(rows.find((entry) => entry.name === 'Thumbs.db')?.blocked).toBe(false);
    const otherMods: MoveCursor = { kind: 'mount', path: [{ modId: 'm2', nodeId: null }] };
    expect(listMoveChildren(mods, otherMods, undefined, sources).every((entry) => !entry.blocked)).toBe(true);
  });

  it('key 仍由 refToKey 唯一产生，@root 仅 key 串', () => {
    const entry = listMoveRootEntries(mods)[0];
    expect(refToKey(entry.ref)).toBe('m1::@root');
    expect(refToKey({ modId: 'm1', nodeId: 'd-assets' })).toBe('m1::d-assets');
    expect(cursorDisplayName(mountCursor, mods)).toBe('m1');
  });
});
