/**
 * 【v59/T01】移动目标层级树纯函数契约：
 * 根层并列 / 只列当前层 / 归档真实与合成 ref / cursor→target / 面包屑 / 自环 / 过滤纪律。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod, NodeRef } from '../src/types/workspace';
import { archiveRef, buildArchiveIndex, isArchiveRef } from '../src/utils/archiveTree';
import {
  archiveSegmentsOf,
  cursorDisplayName,
  cursorNames,
  cursorTarget,
  isArchiveRootRef,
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
    dir('d-junk', '__MACOSX'),
    dir('d-dot', '._hidden'),
    dir('d-ds', '.DS_Store'),
    dir('d-thumbs', 'Thumbs.db'),
    file('f-root', 'manifest.json'),
  ], 'CP/AutoDoor/'),
  makeMod('m2', [dir('d-config', 'config', [file('f-c', 'c.json')])], 'CP/Content/'),
];

const mountCursor: MoveCursor = { kind: 'mount', path: [{ modId: 'm1', nodeId: null }] };
const archiveCursor: MoveCursor = { kind: 'archive', path: 'CP', targetRef: archiveRef('CP') };

describe('v59/T01-A · 根层并列与当前层枚举', () => {
  it('根层 = 归档根 + 全部挂载点，归档根恒为第一项', () => {
    const entries = listMoveRootEntries(mods);
    expect(entries[0]).toMatchObject({ name: '归档根（合并视图）', isSynthetic: true });
    expect(isArchiveRef(entries[0].ref)).toBe(true);
    expect(entries.slice(1).map((entry) => entry.name)).toEqual(['m1', 'm2']);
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
    const deepCursor = pushMoveCursor(pushMoveCursor(mountCursor, assets),
      listMoveChildren(mods, pushMoveCursor(mountCursor, assets))[0]);
    expect(cursorNames(deepCursor, mods)).toEqual(['m1', 'assets', 'deep']);
    expect(jumpMoveCursor(deepCursor, 0)).toEqual({ kind: 'mount', path: [{ modId: 'm1', nodeId: null }] });
    expect(jumpMoveCursor(deepCursor, -1)).toEqual({ kind: 'root' });
  });
});

describe('v59/T01-B · 归档层级与真实/合成 ref', () => {
  const index = buildArchiveIndex(mods);
  const rootCursor: MoveCursor = { kind: 'archive', path: '', targetRef: archiveRef('') };

  it('归档根下钻只列 CP 合成层，targetRef 为归档根哨兵', () => {
    const entries = listMoveChildren(mods, rootCursor, index);
    expect(entries.map((entry) => entry.name)).toContain('CP');
    expect(entries.every((entry) => entry.isSynthetic)).toBe(true);
    expect(cursorTarget(rootCursor)).toEqual(archiveRef(''));
    expect(isArchiveRootRef(cursorTarget(rootCursor))).toBe(true);
  });

  it('真实目录用真实 ref 写入，sourcePath 投影的合成目录用 archiveRef', () => {
    const cpCursor = pushMoveCursor(rootCursor,
      listMoveChildren(mods, rootCursor, index).find((entry) => entry.name === 'CP')!);
    const entries = listMoveChildren(mods, cpCursor, index);
    // sourcePath 前缀层（CP/AutoDoor、CP/Content）是合成投影，无对应 FSTreeNode。
    const autoDoor = entries.find((entry) => entry.name === 'AutoDoor')!;
    expect(autoDoor.isSynthetic).toBe(true);
    expect(isArchiveRef(autoDoor.ref)).toBe(true);
    expect(isArchiveRef(autoDoor.navRef)).toBe(true);
    const content = entries.find((entry) => entry.name === 'Content')!;
    expect(isArchiveRef(content.ref)).toBe(true);

    // 进入 AutoDoor 后 assets 是真实目录：写入用真实 ref，下钻仍走归档段。
    const autoDoorCursor = pushMoveCursor(cpCursor, autoDoor);
    const assets = listMoveChildren(mods, autoDoorCursor, index).find((entry) => entry.name === 'assets')!;
    expect(assets.isSynthetic).toBe(false);
    expect(assets.ref).toEqual({ modId: 'm1', nodeId: 'd-assets' });
    expect(isArchiveRef(assets.navRef)).toBe(true);
    const next = pushMoveCursor(autoDoorCursor, assets);
    // 【Q2】归档视图真实目录确认时用真实 ref 提交
    expect(cursorTarget(next)).toEqual(assets.ref);
    expect(cursorNames(next, mods)).toEqual(['归档根（合并视图）', 'CP', 'AutoDoor', 'assets']);
    expect(archiveSegmentsOf('CP/AutoDoor/x')).toEqual(['CP', 'CP/AutoDoor', 'CP/AutoDoor/x']);
  });

  it('归档面包屑可回退到归档根与中间级', () => {
    expect(jumpMoveCursor(archiveCursor, 0)).toEqual({ kind: 'archive', path: '', targetRef: archiveRef('') });
    expect(jumpMoveCursor(archiveCursor, -1)).toEqual({ kind: 'root' });
    expect(jumpMoveCursor(archiveCursor, 1, index)).toEqual(archiveCursor);
  });
});

describe('v59/T01-C · 自环标记与 ref 唯一来源', () => {
  it('源为 assets 时，assets 行 blocked、兄弟 config 不 blocked', () => {
    const sources: NodeRef[] = [{ modId: 'm1', nodeId: 'd-assets' }];
    const rows = listMoveChildren(mods, mountCursor, null, sources);
    expect(rows.find((entry) => entry.name === 'assets')?.blocked).toBe(true);
    expect(rows.find((entry) => entry.name === 'Thumbs.db')?.blocked).toBe(false);
    const otherMods: MoveCursor = { kind: 'mount', path: [{ modId: 'm2', nodeId: null }] };
    expect(listMoveChildren(mods, otherMods, null, sources).every((entry) => !entry.blocked)).toBe(true);
  });

  it('key 仍由 refToKey 唯一产生，@root 仅 key 串', () => {
    const entry = listMoveRootEntries(mods)[1];
    expect(refToKey(entry.ref)).toBe('m1::@root');
    expect(refToKey(archiveRef('CP'))).toBe('__archive__::CP');
    expect(cursorDisplayName(mountCursor, mods)).toBe('m1');
  });
});
