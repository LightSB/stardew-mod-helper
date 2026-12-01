// @vitest-environment jsdom
/**
 * v34/R1 + R3 回归：
 *  1. 父文件夹展开时「含选中模组的子文件夹节点」置顶（真正根因：children 排序）；
 *  2. 两个文件编辑弹窗改为全屏 + iOS safe-area，查找替换/textarea/testid 全部保留。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FolderTreeNodeRow from '../src/components/workspace/FolderTreeNodeRow';
import JsonEditDialog from '../src/components/workspace/JsonEditDialog';
import ManifestEditDialog from '../src/components/workspace/ManifestEditDialog';
import type { LocalMod } from '../src/types/workspace';
import { buildFolderTree } from '../src/utils/folderTree';
import { sortNodesWithSelectedFirst } from '../src/utils/librarySort';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  selectedPackIds: [] as string[],
  selectedUpdateIds: [] as string[],
  checkingIds: [] as string[],
  togglePackSelect: vi.fn(),
  openFolder: vi.fn(),
  checkOneUpdate: vi.fn(),
  removeLocalMod: vi.fn(),
  writeManifest: vi.fn(),
  pushToast: vi.fn(),
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({
    state: {
      selectedPackIds: mocks.selectedPackIds,
      selectedUpdateIds: mocks.selectedUpdateIds,
      checkingIds: mocks.checkingIds,
    },
    actions: {
      togglePackSelect: mocks.togglePackSelect,
      openFolder: mocks.openFolder,
      checkOneUpdate: mocks.checkOneUpdate,
      removeLocalMod: mocks.removeLocalMod,
      writeManifest: mocks.writeManifest,
    },
  }),
}));
vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(element: React.ReactElement): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root!.render(element); });
}

afterEach(() => {
  if (root) { act(() => { root!.unmount(); }); }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  mocks.selectedPackIds = [];
  vi.clearAllMocks();
});

function makeMod(id: string, name: string, rootFolder: string): LocalMod {
  return {
    id, name, rootFolder, groupPath: '①前置', author: 'Tester', version: '1.0.0',
    description: '', manifest: null, updateKeys: [], nexusModIds: [], fileTree: [],
    fileCount: 1, totalSize: 1024, source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

describe('v34/R1 · 子文件夹节点按选中模组置顶', () => {
  const mods = [
    makeMod('a', 'Alpha', 'Alpha'),
    makeMod('b', 'Bravo', 'Bravo'),
    makeMod('c', 'Charlie', 'Charlie'),
  ];

  it('sortNodesWithSelectedFirst 稳定分区：含 pinned 子树的节点在前，组内顺序不变', () => {
    const parent = buildFolderTree(mods).roots[0];
    expect(parent.children.map((child) => child.name)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    const sorted = sortNodesWithSelectedFirst(parent.children, new Set(['b']));
    expect(sorted.map((child) => child.name)).toEqual(['Bravo', 'Alpha', 'Charlie']);
    // 纯函数：不改原数组
    expect(parent.children.map((child) => child.name)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    // 空集合行为不变
    expect(sortNodesWithSelectedFirst(parent.children, new Set()).map((n) => n.name))
      .toEqual(['Alpha', 'Bravo', 'Charlie']);
  });

  it('父节点展开后 DOM 中选中模组所在子文件夹排最前，递归透传 pinned', () => {
    const parent = buildFolderTree(mods).roots[0];
    mocks.selectedPackIds = ['b'];
    mount(
      React.createElement(FolderTreeNodeRow, {
        node: parent,
        depth: 0,
        sort: 'name',
        checkedKeys: new Set<string>(),
        pinnedModIds: new Set(['b']),
        expandMode: 'all',
        expandedOverrides: {},
        onToggleCheck: vi.fn(),
        onToggleExpand: vi.fn(),
      }),
    );
    const names = Array.from(document.querySelectorAll('section[data-folder-depth]'))
      .map((section) => section.getAttribute('aria-label'));
    expect(names).toEqual([
      '文件夹 ①前置', '文件夹 Bravo', '文件夹 Alpha', '文件夹 Charlie',
    ]);
  });

  it('无 pinned 时 children 顺序与既有 compareNodesBySort 完全一致', () => {
    const parent = buildFolderTree(mods).roots[0];
    mount(
      React.createElement(FolderTreeNodeRow, {
        node: parent,
        depth: 0,
        sort: 'name',
        checkedKeys: new Set<string>(),
        expandMode: 'all',
        expandedOverrides: {},
        onToggleCheck: vi.fn(),
        onToggleExpand: vi.fn(),
      }),
    );
    const names = Array.from(document.querySelectorAll('section[data-folder-depth]'))
      .map((section) => section.getAttribute('aria-label'));
    expect(names).toEqual([
      '文件夹 ①前置', '文件夹 Alpha', '文件夹 Bravo', '文件夹 Charlie',
    ]);
  });
});

describe('v34/R3 · 文件编辑弹窗全屏', () => {
  const commonProps = {
    title: '一个非常非常长的文件名用于验证标题换行而不挤掉取消按钮.json',
    nodeId: 'node-1',
    initialText: '{\n  "Name": "模组",\n  "Name": "Again"\n}',
    onCancel: vi.fn(),
    onSave: vi.fn(async () => ({ ok: true as const, mod: {} as LocalMod })),
  };

  it('JsonEditDialog 全屏容器、safe-area 与既有 testid 均存在', () => {
    mount(React.createElement(JsonEditDialog, commonProps));
    const dialog = document.querySelector('[data-testid="edit-dialog-fullscreen"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.className).toContain('fixed');
    expect(dialog.className).toContain('inset-0');
    expect(dialog.className).toContain('h-[100dvh]');
    expect(dialog.className).toContain('max-h-none');
    // 【v55/Q7】编辑弹窗根容器由 max-w-none 改为 max-w-[100vw] + overflow-x-hidden，杜绝横向滚动。
    expect(dialog.className).toContain('max-w-[100vw]');
    expect(dialog.className).toContain('overflow-x-hidden');
    expect(dialog.className).not.toContain('max-h-[90dvh]');
    expect(dialog.className).not.toContain('max-w-2xl');
    expect(dialog.style.paddingTop).toContain('safe-area-inset-top');
    expect(dialog.style.paddingBottom).toContain('safe-area-inset-bottom');
    expect(document.querySelector('[data-testid="json-textarea"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="editor-search-bar"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="replace-input"]')).toBeTruthy();
  });

  it('ManifestEditDialog 全屏容器与保存/取消/搜索逻辑保留', () => {
    mount(React.createElement(ManifestEditDialog, commonProps));
    const dialog = document.querySelector('[data-testid="edit-dialog-fullscreen"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.className).toContain('h-[100dvh]');
    expect(dialog.className).not.toContain('max-w-2xl');
    expect(document.querySelector('[data-testid="manifest-textarea"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="保存 manifest"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="取消编辑 manifest"]')).toBeTruthy();
    const searchInput = document.querySelector('[data-testid="search-input"]') as HTMLInputElement;
    expect(searchInput).toBeTruthy();
    act(() => {
      // React 受控 input 必须用原型 setter 才能触发 onChange。
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'Name');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.querySelector('[data-testid="search-count"]')?.textContent ?? '').toContain('2');
  });

  it('源码契约：两个弹窗都不再使用 90dvh / max-w-2xl', () => {
    for (const file of ['JsonEditDialog.tsx', 'ManifestEditDialog.tsx']) {
      const source = readFileSync(join(process.cwd(), 'src/components/workspace', file), 'utf-8');
      expect(source).not.toContain('max-h-[90dvh]');
      expect(source).not.toContain('max-w-2xl');
      expect(source).toContain('h-[100dvh]');
      expect(source).toContain('safe-area-inset');
    }
  });
});
