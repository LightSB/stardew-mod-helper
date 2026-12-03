// @vitest-environment jsdom
/**
 * 【v64/BugFix】打包确认弹窗统计回归。
 * 真机现象：勾选 4 个模组 → 弹窗显示「0 个模组 · 0 文件 · 0.0 KB」→ 按钮禁用。
 * 根因：PackPanel 仍按旧模型读索引 mod.fileTree（v64 后恒空）；
 * 修复：与 packSelected 同源，按 treeRootId 从 FsRoot 唯一真实树取子树统计。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FS_ROOT_ID } from '../src/config';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import PackPanel, { collectPackSelection } from '../src/components/workspace/PackPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

function dir(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

function file(nodeId: string, name: string, size: number): FSTreeNode {
  return {
    nodeId, name, kind: 'file', children: [], size,
    data: new Blob([new Uint8Array(size)]),
  };
}

function makeMod(id: string, name: string, extra: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name, author: 'a', version: '1.0', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: '', source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...extra,
  };
}

/** 1 FsRoot（持有真实树）+ 4 有效索引（fileTree=[]）+ 1 空目录索引。 */
function buildV64Fixture() {
  const modA = dir('n-a', 'ModA', [file('f-a1', 'manifest.json', 100), file('f-a2', 'config.json', 200)]);
  const modB = dir('n-b', 'ModB', [file('f-b1', 'manifest.json', 300)]);
  const modC = dir('n-c', 'ModC', [file('f-c1', 'manifest.json', 400)]);
  const modD = dir('n-d', 'ModD', [file('f-d1', 'texture.png', 500)]);
  const empty = dir('n-empty', 'EmptyMod', []);
  const tree = [
    dir('n-pre', '前置', [modA, modB, empty]),
    dir('n-fun', '功能', [modC]),
    dir('n-bea', '美化', [modD]),
  ];
  const fsRoot = makeMod(FS_ROOT_ID, '全部文件', { role: 'fs-root', fileTree: tree });
  // idx-a 的索引 totalSize 故意写错，验证统计按子树现算而非信任索引字段。
  const idxA = makeMod('idx-a', 'ModA', { treeRootId: 'n-a', fileCount: 2, totalSize: 9999 });
  const idxB = makeMod('idx-b', 'ModB', { treeRootId: 'n-b', fileCount: 1, totalSize: 300 });
  const idxC = makeMod('idx-c', 'ModC', { treeRootId: 'n-c', fileCount: 1, totalSize: 400 });
  const idxD = makeMod('idx-d', 'ModD', { treeRootId: 'n-d', fileCount: 1, totalSize: 500 });
  const idxEmpty = makeMod('idx-empty', 'EmptyMod', { treeRootId: 'n-empty' });
  return {
    allMods: [fsRoot, idxA, idxB, idxC, idxD, idxEmpty],
    ids: ['idx-a', 'idx-b', 'idx-c', 'idx-d'],
    fsRoot, idxA, idxEmpty,
  };
}

describe('v64/BugFix · collectPackSelection 与 packSelected 同源统计', () => {
  it('索引 fileTree=[] 时按 treeRootId 取真实子树：4 个有效模组 / 5 文件 / 1500 字节', () => {
    const fixture = buildV64Fixture();
    const entries = collectPackSelection(fixture.allMods, new Set(fixture.ids));
    expect(entries.map((entry) => entry.mod.name)).toEqual(['ModA', 'ModB', 'ModC', 'ModD']);
    expect(entries.reduce((sum, entry) => sum + entry.fileCount, 0)).toBe(5);
    expect(entries.reduce((sum, entry) => sum + entry.totalSize, 0)).toBe(1500);
  });

  it('空子树（fileCount=0）与 fs-root 自身即使被勾选也不计入', () => {
    const fixture = buildV64Fixture();
    const entries = collectPackSelection(
      fixture.allMods,
      new Set([...fixture.ids, 'idx-empty', FS_ROOT_ID]),
    );
    expect(entries.map((entry) => entry.mod.name)).toEqual(['ModA', 'ModB', 'ModC', 'ModD']);
    expect(entries.some((entry) => entry.mod.role === 'fs-root')).toBe(false);
  });

  it('无 FsRoot 的旧库走 fileTree 回退口径', () => {
    const legacy = [
      makeMod('old-a', 'OldA', { fileTree: [dir('o-a', 'OldA', [file('o-a1', 'manifest.json', 10)])] }),
      makeMod('old-b', 'OldB', { fileTree: [] }),
    ];
    const entries = collectPackSelection(legacy, new Set(['old-a', 'old-b']));
    expect(entries.map((entry) => entry.mod.name)).toEqual(['OldA']);
    expect(entries[0].totalSize).toBe(10);
  });
});

// ---- 组件渲染：完整复现真机弹窗 ----
const runtime = vi.hoisted(() => ({ state: null as unknown, actions: null as unknown }));

vi.mock('../src/hooks/useAppState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useAppState')>();
  return {
    ...actual,
    useApp: () => ({ state: runtime.state, actions: runtime.actions }),
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function buttonByText(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!found) {
    throw new Error(`未找到按钮：${text}`);
  }
  return found as HTMLButtonElement;
}

async function renderPanel(selectedIds: string[]): Promise<void> {
  const fixture = buildV64Fixture();
  runtime.actions = {
    packSelected: vi.fn(async () => undefined),
  };
  runtime.state = {
    localMods: fixture.allMods,
    selectedPackIds: selectedIds,
    packProgress: null,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(PackPanel, { onGoLocal: vi.fn(), overlay: true, onClose: vi.fn() }));
  });
}

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(async () => {
  await cleanup();
});

describe('v64/BugFix · 打包浮层统计恢复（真机现象复现）', () => {
  it('勾选 4 个索引模组：弹窗显示 4 模组 / 5 文件 / 1.5 KB，按钮可点并可确认打包', async () => {
    await renderPanel(['idx-a', 'idx-b', 'idx-c', 'idx-d']);
    const text = document.body.textContent ?? '';
    expect(text).toContain('已选 4 个模组 · 5 个文件 · 1.5 KB');
    expect(text).toContain('ModA');
    expect(text).not.toContain('已选 0 个模组');

    const packButton = buttonByText('打包所选');
    expect(packButton.disabled).toBe(false);
    await act(async () => { packButton.click(); });

    expect(document.body.textContent).toContain('确认打包以下模组？');
    expect(document.body.textContent).toContain('共 4 个模组 / 5 个文件 / 1.5 KB');
    await act(async () => { buttonByText('确认打包').click(); });
    expect((runtime.actions as { packSelected: ReturnType<typeof vi.fn> }).packSelected)
      .toHaveBeenCalledTimes(1);
  });

  it('未勾选任何有效模组时按钮仍禁用（原有语义不变）', async () => {
    await renderPanel([]);
    const text = document.body.textContent ?? '';
    expect(text).toContain('已选 0 个模组 · 0 个文件 · 0.0 KB');
    expect(buttonByText('打包所选').disabled).toBe(true);
  });
});

describe('v64/BugFix · 防退化：执行体与浏览链路不被误改', () => {
  const hook = read('src/hooks/useAppState.tsx');
  const packBody = hook.slice(hook.indexOf('const packSelected'), hook.indexOf('const packSelected') + 3500);

  it('packSelected 仍走 FsRoot 子树 + wysiwyg（第 6 参 true），无路径前缀逻辑', () => {
    expect(packBody).toContain('getFsRoot(allMods)');
    expect(packBody).toContain('fsTree.findNode(fsRoot.fileTree, mod.treeRootId)');
    expect(packBody).toMatch(/packTreeToZip\([\s\S]*?\n\s*true,\n\s*\);/);
  });

  it('卡片进入浏览由 openFolder 落到 FsRoot 真实树，FileTreeExplorer/Breadcrumb 无需改', () => {
    expect(hook).toContain('fsTree.findNodeIdPath(fsRoot.fileTree, target.treeRootId)');
    expect(hook).toContain("dispatch({ type: 'SET_EXPLORER', explorer: { modId: fsRoot.id, path } })");
    const explorer = read('src/components/workspace/FileTreeExplorer.tsx');
    const breadcrumb = read('src/components/workspace/Breadcrumb.tsx');
    expect(explorer).toContain('listChildren(mod.fileTree, path)');
    expect(breadcrumb).toContain('resolveNames(Array.isArray(mod.fileTree) ? mod.fileTree : [], safePath)');
  });
});
