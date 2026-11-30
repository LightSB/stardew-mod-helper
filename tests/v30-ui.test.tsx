// @vitest-environment jsdom
/**
 * v30 · 全项目像素插画清零回归：
 *  浏览页空文件夹空态无插画、文案保留；
 *  源码级固化「4 处 EmptyState 全部 illustration={false}」，且无其他组件/图片资源渲染该插画。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    localMods: [] as LocalMod[],
    explorer: { modId: null as string | null, path: [] as string[] },
    selectedPackIds: [] as string[],
  },
  actions: {
    closeFolder: vi.fn(), navigateUp: vi.fn(), navigateInto: vi.fn(),
    openFolder: vi.fn(), pickFilesIntoNode: vi.fn(async () => undefined),
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({ state: mocks.state as unknown as AppState, actions: mocks.actions }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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

function srcFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return srcFiles(full);
    }
    return /\.(tsx?|js|jsx|css)$/.test(entry.name) ? [full] : [];
  });
}

beforeEach(() => {
  mocks.state.localMods = [];
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => { await cleanup(); });

describe('v30 · 浏览页空文件夹空态', () => {
  it('文案与操作入口仍在，但不再渲染像素插画 svg', async () => {
    mocks.state.localMods = [{
      id: 'empty-mod', name: 'Empty Mod', author: '', version: '1.0.0', description: '',
      manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
      rootFolder: 'EmptyFolder', groupPath: 'Mods', source: 'folder-zip', uniqueId: '',
      updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
      addedAt: '2024-01-01T00:00:00Z',
    }];
    mocks.state.explorer = { modId: 'empty-mod', path: [] };

    await render(React.createElement(FileTreeExplorer));
    expect(document.body.textContent).toContain('此文件夹为空');
    expect(document.body.textContent).toContain('用上方按钮添加文件或新建文件夹。');
    expect(document.querySelector('[aria-label="添加文件到当前目录"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="新建文件夹"]')).toBeTruthy();
    expect(document.querySelector('svg')).toBeNull();
    expect(document.querySelector('[aria-label="空状态插画：一块像素草地与蘑菇"]')).toBeNull();
  });
});

describe('v30 · 全项目插画清零契约', () => {
  it('src 中恰有 5 处 EmptyState 调用，且每处都传 illustration={false}（v45 文件管理器空态）', () => {
    const blocks = srcFiles(join(process.cwd(), 'src')).flatMap((file) => {
      const source = readFileSync(file, 'utf-8');
      return (source.match(/<EmptyState\b[\s\S]*?\/>/g) ?? []).map((block) => ({ file, block }));
    });
    expect(blocks).toHaveLength(5);
    for (const { file, block } of blocks) {
      expect(block, `${file} 的空态应关闭插画`).toContain('illustration={false}');
    }
  });

  it('插画 SVG 定义已彻底删除，全项目无其他渲染点或图片资源', () => {
    const files = srcFiles(join(process.cwd(), 'src'));
    const illustrationFiles = files.filter((file) => {
      const source = readFileSync(file, 'utf-8');
      return source.includes('空状态插画：一块像素草地与蘑菇') || source.includes('viewBox="0 0 120 120"');
    });
    expect(illustrationFiles).toEqual([]);

    const source = readFileSync(join(process.cwd(), 'src/components/ui/EmptyState.tsx'), 'utf-8');
    expect(source).not.toMatch(/<svg\b/);
    expect(source).toContain('illustration?: boolean');
    expect(source).toContain('@deprecated');

    const publicFiles = readdirSync(join(process.cwd(), 'public')).sort();
    expect(publicFiles.some((name) => /empty|illustr|pixel|插画/i.test(name))).toBe(false);
  });
});
