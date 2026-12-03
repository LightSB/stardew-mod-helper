/**
 * v68 删减回归：排序能力与四态轮换整体下线，所有列表固定按名称 A–Z，
 * 唯一口径为 compareText（localeCompare 'zh-CN'）。补回针对"默认 A–Z"
 * 的直接断言（原 v52-sort-effective.test.tsx 仅覆盖四态轮换，已随功能下线删除）。
 */
import { describe, expect, it } from 'vitest';
import type { LocalMod } from '../src/types/workspace';
import type { FolderTreeNode } from '../src/utils/folderTree';
import {
  compareModsBySort,
  compareNodesBySort,
  compareText,
} from '../src/utils/librarySort';

function makeMod(id: string, name: string): LocalMod {
  return { id, name } as unknown as LocalMod;
}

function makeNode(name: string): FolderTreeNode {
  return { name } as unknown as FolderTreeNode;
}

describe('v68 · 默认按名称 A–Z（localeCompare zh-CN）', () => {
  it('compareText 按 zh-CN collation 排序，空值统一排后', () => {
    const values = ['香蕉', 'apple', '', undefined, 'cherry'];
    // zh-CN collation 下汉字排在拉丁字母之前；空值恒沉底。
    expect([...values].sort(compareText)).toEqual(['香蕉', 'apple', 'cherry', '', undefined]);
  });

  it('模组卡片按名称 A–Z，与 id / 版本无关', () => {
    const mods = [makeMod('3', 'charlie'), makeMod('1', 'alpha'), makeMod('2', 'bravo')];
    expect([...mods].sort(compareModsBySort).map((m) => m.name)).toEqual([
      'alpha',
      'bravo',
      'charlie',
    ]);
  });

  it('树节点按名称 A–Z，不引入文件夹在前等旧规则', () => {
    const nodes = [makeNode('zeta'), makeNode('alpha'), makeNode('beta')];
    expect([...nodes].sort(compareNodesBySort).map((n) => n.name)).toEqual([
      'alpha',
      'beta',
      'zeta',
    ]);
  });

  it('排序稳定：同名元素保持原相对顺序', () => {
    const mods = [
      makeMod('a-first', 'same'),
      makeMod('b-second', 'same'),
      makeMod('c', 'aaa'),
    ];
    expect([...mods].sort(compareModsBySort).map((m) => m.id)).toEqual([
      'c',
      'a-first',
      'b-second',
    ]);
  });
});
