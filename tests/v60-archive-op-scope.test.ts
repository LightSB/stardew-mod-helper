/**
 * 【v60/BugFix 复现】归档合成目录的删除/移动作用域与失效提示。
 *
 * 复现现场：mod A 的 sourcePath=Mods/美化/甲，mod B 的 sourcePath=Mods/美化/乙。
 * 归档投影把二者合并为同一合成目录 Mods/美化；用户只勾选这一个目录。
 *
 * 期望：
 * 1) v58 的跨 mod 展开能力保留（resolveArchiveNodeRefs 仍返回两个 mod 的真实 ref）；
 * 2) 操作层必须显式识别「一个合成目录聚合多个模组」，给出可读告警，禁止静默卷入；
 * 3) 唯一解析的合成目录不得产生歧义告警，也不得卷入兄弟目录；
 * 4) 目录内容已消失时，分类结果必须带可读失效原因，勾选键可被精准剔除。
 */
import { describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import {
  archiveRef,
  buildArchiveIndex,
  resolveArchiveNodeRefs,
} from '../src/utils/archiveTree';
import {
  describeArchiveOpScope,
  pruneStaleSelectionKeys,
  resolveArchiveOpRefs,
} from '../src/utils/archiveOpScope';
import { classifyDeleteTargets } from '../src/utils/fmDeleteTargets';
import { refToKey } from '../src/utils/virtualFS';

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], size: 1, data: new Blob(['x']) };
}

function dir(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function makeMod(id: string, sourcePath: string, fileTree: FSTreeNode[]): LocalMod {
  return {
    id,
    name: `模组${id}`,
    author: 'Tester',
    version: '1.0.0',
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
  makeMod('A', 'Mods/美化/甲', [dir('dA', '甲内容', [file('fA', 'a.txt')])]),
  makeMod('B', 'Mods/美化/乙', [dir('dB', '乙内容', [file('fB', 'b.txt')])]),
];
const index = buildArchiveIndex(mods);

describe('v60/BugFix · 合成目录跨 mod 卷入复现', () => {
  it('v58 能力保留：合成目录 Mods/美化 仍展开出 A、B 两个模组的真实节点', () => {
    const keys = resolveArchiveNodeRefs(index, archiveRef('Mods/美化')).map(refToKey).sort();
    expect(keys).toEqual(['A::dA', 'B::dB']);
  });

  it('操作层必须把多模组合成目录标记为歧义，并列出所有会被影响的模组', () => {
    const key = refToKey(archiveRef('Mods/美化'));
    const resolved = resolveArchiveOpRefs(index, mods, archiveRef('Mods/美化'));
    expect(resolved.invalid).toBe(false);
    expect([...resolved.modIds].sort()).toEqual(['A', 'B']);
    expect(resolved.refs.map(refToKey).sort()).toEqual(['A::dA', 'B::dB']);

    const warnings = describeArchiveOpScope([key], mods, index);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('模组A');
    expect(warnings[0].message).toContain('模组B');
    expect(warnings[0].message).toContain('单独勾选');
  });

  it('唯一解析的合成目录无歧义告警，绝不卷入兄弟目录', () => {
    const key = refToKey(archiveRef('Mods/美化/甲'));
    const resolved = resolveArchiveOpRefs(index, mods, archiveRef('Mods/美化/甲'));
    expect(resolved.modIds).toEqual(['A']);
    expect(resolved.refs.map(refToKey)).toEqual(['A::dA']);
    expect(describeArchiveOpScope([key], mods, index)).toEqual([]);
  });
});

describe('v60/BugFix · 删除失效项复现', () => {
  it('归档路径已消失时分类 skipped 且给出可读原因，勾选键可被精准剔除', () => {
    const emptied = [makeMod('A', 'Mods/美化/甲', [])];
    const emptiedIndex = buildArchiveIndex(emptied);
    const key = refToKey(archiveRef('Mods/美化'));

    const result = classifyDeleteTargets([key], emptied, emptiedIndex);
    expect(result.nodeRefs).toEqual([]);
    expect(result.skipped).toBe(1);
    expect(result.skippedDetails?.[0]).toMatch(/已不存在|已失效/);

    expect(pruneStaleSelectionKeys([key], emptied, emptiedIndex)).toEqual([key]);
    expect(resolveArchiveOpRefs(emptiedIndex, emptied, archiveRef('Mods/美化')).invalid).toBe(true);
  });

  it('真实节点失效时同样给出可读原因', () => {
    const staleKey = 'A::已删除的文件';
    const result = classifyDeleteTargets([staleKey], mods, index);
    expect(result.skipped).toBe(1);
    expect(result.skippedDetails?.[0]).toMatch(/已失效|不存在/);
    expect(pruneStaleSelectionKeys([staleKey], mods, index)).toEqual([staleKey]);
  });
});
