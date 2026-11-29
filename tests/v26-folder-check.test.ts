/**
 * v26/A 纯函数回归：文件夹三态按实际模组覆盖计算、树路径文件夹名兜底。
 */
import { describe, expect, it } from 'vitest';
import type { LocalMod } from '../src/types/workspace';
import {
  buildFolderTree,
  getFolderCheckState,
  getFolderCheckStateByModIds,
  modFolderLabel,
  resolveCheckedModIdSet,
} from '../src/utils/folderTree';

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-a',
    name: 'Mod A',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: '',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('v26/A2 · 三态按实际模组覆盖实时判定', () => {
  it('父自身 key 未入集合，但全部子文件夹都勾选时父为 checked（旧实现恒为 indeterminate）', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能', rootFolder: 'Y' }),
    ]);
    const parent = tree.roots[0];
    const childX = parent.children[0];
    const childY = parent.children[1];
    const keys = new Set([childX.key, childY.key]);

    // 旧 key 口径：父 key 从未入集合 → 半选（正是用户截图里的 bug）。
    expect(getFolderCheckState(parent, keys)).toBe('indeterminate');
    const ids = resolveCheckedModIdSet(tree, keys);
    expect(Array.from(ids).sort()).toEqual(['a', 'b']);
    expect(getFolderCheckStateByModIds(parent, ids)).toBe('checked');
    expect(getFolderCheckStateByModIds(childX, ids)).toBe('checked');
    expect(getFolderCheckStateByModIds(childY, ids)).toBe('checked');
  });

  it('部分覆盖 indeterminate、零覆盖 unchecked、空子树 unchecked', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能', rootFolder: 'Y' }),
    ]);
    const parent = tree.roots[0];
    expect(getFolderCheckStateByModIds(parent, new Set(['a']))).toBe('indeterminate');
    expect(getFolderCheckStateByModIds(parent, new Set<string>())).toBe('unchecked');
    expect(getFolderCheckStateByModIds(parent, new Set(['a', 'b', 'ghost']))).toBe('checked');
    const empty = buildFolderTree([]).ungrouped;
    expect(getFolderCheckStateByModIds(empty, new Set(['a']))).toBe('unchecked');
  });

  it('父子 key 同时存在时 Set 去重，不影响覆盖判定', () => {
    const tree = buildFolderTree([
      makeMod({ id: 'a', groupPath: 'Mods/功能', rootFolder: 'X' }),
      makeMod({ id: 'b', groupPath: 'Mods/功能', rootFolder: 'Y' }),
    ]);
    const parent = tree.roots[0];
    const childX = parent.children[0];
    const ids = resolveCheckedModIdSet(tree, new Set([childX.key, 'folder:stale']));
    // 指向不存在的 key 不会产生幽灵 id，父 key 不入集合时也不会凭空全选。
    expect(Array.from(ids).sort()).toEqual(['a']);
    expect(getFolderCheckStateByModIds(parent, ids)).toBe('indeterminate');

    const withParent = resolveCheckedModIdSet(tree, new Set([parent.key, childX.key]));
    expect(Array.from(withParent).sort()).toEqual(['a', 'b']);
    expect(getFolderCheckStateByModIds(parent, withParent)).toBe('checked');
  });
});

describe('v26/B/C · 模组文件夹名展示口径', () => {
  it('rootFolder 优先，缺失时取 groupPath 末段，全空回退展示名', () => {
    expect(modFolderLabel(makeMod({ rootFolder: 'RealFolder', groupPath: 'Mods/Group', name: 'Display' }))).toBe('RealFolder');
    expect(modFolderLabel(makeMod({ rootFolder: '', groupPath: 'Mods/FallbackGroup', name: 'Display' }))).toBe('FallbackGroup');
    expect(modFolderLabel(makeMod({ rootFolder: '   ', groupPath: '', name: 'Display' }))).toBe('Display');
    expect(modFolderLabel(null)).toBe('');
  });
});
