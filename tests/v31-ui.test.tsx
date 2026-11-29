// @vitest-environment jsdom
/**
 * v31 本轮三项回归：
 *  1. EmptyState 彻底无 SVG，四处空态文案保留；
 *  2. 上传区单一多选入口与分流规则、完成阶段 resultText、打包进度不受影响；
 *  3. 文件夹模组数独立靠右、名称与计数分离，单模组不显示计数。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EmptyState from '../src/components/ui/EmptyState';
import FolderTreeNodeRow from '../src/components/workspace/FolderTreeNodeRow';
import ProgressBar from '../src/components/workspace/ProgressBar';
import UploadZone from '../src/components/workspace/UploadZone';
import type { AppState } from '../src/types/domain';
import type { LocalMod, ProgressInfo } from '../src/types/workspace';
import { buildFolderTree } from '../src/utils/folderTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    uploadProgress: null as ProgressInfo | null,
    lastParseIssues: [] as unknown[],
  },
  actions: {
    uploadFolderZip: vi.fn(async (_file: File) => undefined),
    uploadSingleZips: vi.fn(async (_files: File[]) => undefined),
    clearParseIssues: vi.fn(),
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({ state: mocks.state as unknown as AppState, actions: mocks.actions }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(id: string, groupPath: string): LocalMod {
  return {
    id, name: `Mod ${id}`, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 1024,
    rootFolder: `Folder ${id}`, groupPath, source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

async function render(element: React.ReactElement): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(element); });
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

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

async function changeFiles(element: Element, files: File[]): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    Object.defineProperty(element, 'files', { value: files, configurable: true });
    setter?.call(element, '');
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function dropFiles(element: Element, files: File[]): Promise<void> {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files } });
  await act(async () => { element.dispatchEvent(event); });
}

function byTestId(id: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${id}"]`);
  expect(element, `找不到 ${id}`).not.toBeNull();
  return element as HTMLElement;
}

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.uploadProgress = null;
  mocks.state.lastParseIssues = [];
});

afterEach(async () => { await cleanup(); });

describe('v31/R1 · EmptyState 插画彻底删除', () => {
  it('默认/true/false 三种传参均无 SVG，文案与描述仍渲染', async () => {
    for (const illustration of [undefined, true, false]) {
      await cleanup();
      await render(React.createElement(EmptyState, {
        title: '空态标题', description: '空态说明', illustration,
      }));
      expect(document.body.textContent).toContain('空态标题');
      expect(document.body.textContent).toContain('空态说明');
      expect(document.querySelector('svg')).toBeNull();
    }
  });

  it('源码无 svg/viewBox；illustration prop 保留且标记 deprecated；四处空态文案仍在', () => {
    const source = read('src/components/ui/EmptyState.tsx');
    expect(source).not.toMatch(/<svg\b/);
    expect(source).not.toContain('viewBox="0 0 120 120"');
    expect(source).toContain('illustration?: boolean');
    expect(source).toContain('@deprecated');

    const texts: Array<readonly [string, string]> = [
      ['src/App.tsx', '粘贴 ID，开始整理模组'],
      ['src/components/workspace/LocalModLibrary.tsx', '本地模组库还是空的'],
      ['src/components/workspace/LibrarySearch.tsx', '没有匹配的模组，换个关键词试试'],
      ['src/components/workspace/FileTreeExplorer.tsx', '此文件夹为空'],
    ];
    for (const [path, text] of texts) {
      expect(read(path), `${path} 应保留空态文案`).toContain(text);
    }
  });
});

describe('v31/R2 · 上传入口整合与完成数值', () => {
  const zip = (name: string): File => new File([new Uint8Array([80, 75, 3, 4])], name, {
    type: 'application/zip',
  });

  it('只有一个主按钮与 multiple input；无 details / 旧说明句 / 旧按钮文案', async () => {
    const source = read('src/components/workspace/UploadZone.tsx');
    expect(source).not.toContain('<details');
    expect(source).not.toContain('更多方式');
    expect(source).not.toContain('上传把 Mods 文件夹所有模组一起压缩的 zip');
    expect(source).not.toContain('选择单个模组 zip');

    await render(React.createElement(UploadZone));
    expect(byTestId('upload-primary-btn').textContent).toBe('导入模组压缩包（可多选）');
    const input = byTestId('upload-files-input') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(document.querySelector('details')).toBeNull();
    expect(document.body.textContent).not.toContain('更多方式');
  });

  it('单文件走 uploadFolderZip，多文件走 uploadSingleZips；拖放同口径', async () => {
    await render(React.createElement(UploadZone));
    const input = byTestId('upload-files-input');
    const dropZone = input.parentElement as HTMLElement;

    await changeFiles(input, [zip('one.zip')]);
    expect(mocks.actions.uploadFolderZip).toHaveBeenCalledTimes(1);
    expect(mocks.actions.uploadSingleZips).not.toHaveBeenCalled();

    await changeFiles(input, [zip('a.zip'), zip('b.zip')]);
    expect(mocks.actions.uploadSingleZips).toHaveBeenCalledTimes(1);

    await dropFiles(dropZone, [zip('drop-one.zip')]);
    expect(mocks.actions.uploadFolderZip).toHaveBeenCalledTimes(2);

    await dropFiles(dropZone, [zip('drop-a.zip'), zip('drop-b.zip')]);
    expect(mocks.actions.uploadSingleZips).toHaveBeenCalledTimes(2);
  });

  it('busy 时主按钮禁用', async () => {
    mocks.state.uploadProgress = { phase: 'reading', current: 1, total: 2 };
    await render(React.createElement(UploadZone));
    expect((byTestId('upload-primary-btn') as HTMLButtonElement).disabled).toBe(true);
    await click(byTestId('upload-primary-btn'));
    expect(mocks.actions.uploadFolderZip).not.toHaveBeenCalled();
  });

  it('完成阶段带 resultText 显示模组数；无 resultText 与打包进度仍显示字节百分比', async () => {
    await render(React.createElement(ProgressBar, {
      progress: { phase: 'done', current: 64282, total: 64282, message: '导入完成', resultText: '35 个模组' },
    }));
    expect(document.body.textContent).toContain('35 个模组');
    expect(document.body.textContent).not.toContain('64282/64282');

    await cleanup();
    await render(React.createElement(ProgressBar, {
      progress: { phase: 'done', current: 10, total: 10, message: '打包完成' },
    }));
    expect(document.body.textContent).toContain('10/10 · 100%');

    await cleanup();
    await render(React.createElement(ProgressBar, {
      progress: { phase: 'packing', current: 3, total: 4, message: '正在打包' },
    }));
    expect(document.body.textContent).toContain('3/4 · 75%');
  });
});

describe('v31/R3 · 模组数固定在行尾最右侧', () => {
  function renderFolder(mods: LocalMod[], depth = 0): Promise<void> {
    const node = buildFolderTree(mods).roots[0];
    return render(React.createElement(FolderTreeNodeRow, {
      node, depth, sort: 'name', checkedKeys: new Set<string>(),
      expandMode: 'none', expandedOverrides: {},
      onToggleCheck: vi.fn(), onToggleExpand: vi.fn(),
    }));
  }

  it('多模组时名称与计数是不同节点；计数带 ml-auto shrink-0 靠右，箭头仍在行尾', async () => {
    await renderFolder([makeMod('a', 'Mods/合集'), makeMod('b', 'Mods/合集')]);
    const name = byTestId('folder-name');
    const count = byTestId('folder-mod-count');

    expect(name.textContent).toBe('合集');
    expect(name.className).toContain('min-w-0');
    expect(name.className).toContain('break-words');
    expect(count.textContent).toBe('[2 个模组]');
    expect(count.className).toContain('ml-auto');
    expect(count.className).toContain('shrink-0');
    expect(name.contains(count)).toBe(false);

    const button = name.parentElement as HTMLElement;
    expect(Array.from(button.children).map((child) => child.getAttribute('data-testid')))
      .toEqual(['folder-name', 'folder-mod-count', null]);
    expect(button.lastElementChild?.getAttribute('aria-hidden')).toBe('true');
  });

  it('单模组不显示计数；勾选与展开控件仍可用', async () => {
    await renderFolder([makeMod('solo', 'Mods/独行')]);
    expect(byTestId('folder-name').textContent).toBe('独行');
    expect(document.querySelector('[data-testid="folder-mod-count"]')).toBeNull();
    expect(document.querySelector('[aria-label="勾选文件夹 独行"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="展开 独行"]')?.getAttribute('aria-expanded'))
      .toBe('false');
  });
});
