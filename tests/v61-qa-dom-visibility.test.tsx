// @vitest-environment jsdom
/**
 * 【QA 补充 · ROUTE: QA】v61 核心 Bug 的组件级 DOM 可见性验证。
 *
 * 工程师的 v61-filza-visibility.test.tsx 只做到「挂载 Provider → 直调 action →
 * 遍历真实 fileTree 断言」，属于数据层可见性，存在「数据对但视图没渲染」的盲区。
 * 本文件补上主理人要求的真实交互链：
 *   进入模组 → 勾选 → 点「移动」→ 层级选择器逐级下钻 → 确认 → 进入目标目录
 *   → 断言 DOM 中目标节点可见、源目录消失。
 * 验证层级：vitest + jsdom 组件集成（React 18 createRoot + act），非 Playwright 真机 E2E。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { AppStoreProvider } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }) };
});

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['data']), size: 4, mime: 'text/plain' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name: id, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 1, totalSize: 10,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function mount(mods: LocalMod[]): Promise<void> {
  mocks.loadAllMods.mockResolvedValue(mods);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(
      ToastProvider, null,
      React.createElement(
        AppStoreProvider, null,
        React.createElement(FileManagerPage, { onGoPack: vi.fn() }),
      ),
    ));
  });
}
async function click(el: HTMLElement | undefined | null): Promise<void> {
  expect(el, '待点击元素不存在').not.toBeNull();
  await act(async () => { el!.click(); });
}
/** 精确按 aria-label 找元素（排除隐藏 legend 之外的真实按钮）。 */
function byLabel(label: string): HTMLElement | undefined {
  return Array.from(document.body.querySelectorAll('[aria-label]'))
    .find((el) => el.getAttribute('aria-label') === label) as HTMLElement | undefined;
}
function byLabelIncludes(fragment: string): HTMLElement | undefined {
  return Array.from(document.body.querySelectorAll('[aria-label]'))
    .find((el) => (el.getAttribute('aria-label') ?? '').includes(fragment)) as HTMLElement | undefined;
}
function bodyText(): string {
  return document.body.textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMods.mockResolvedValue(undefined);
  mocks.deleteMod.mockResolvedValue(undefined);
});
afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

describe('v62根治/T04 · DOM 级层级形态（无重复包父链）', () => {
  it('完整 zip 路径树在 DOM 中逐级显示一次，不出现 ModA/ModA 重复层', async () => {
    const { buildTreeFromPaths } = await import('../src/utils/fsTree');
    const tree = buildTreeFromPaths([
      { path: '前置/ModA/content/a.txt', blob: new Blob(['A']) },
      { path: '前置/ModA/manifest.json', blob: new Blob(['{}']) },
    ]);
    await mount([makeMod('m1', {
      rootFolder: 'ModA',
      sourcePath: '前置/ModA/',
      sourcePathMaterialized: true,
      fileTree: tree,
    })]);

    await click(byLabel('进入文件夹 ModA'));
    expect(byLabel('进入文件夹 前置')).not.toBeUndefined();
    await click(byLabel('进入文件夹 前置'));
    expect(byLabel('进入文件夹 ModA')).not.toBeUndefined();
    await click(byLabel('进入文件夹 ModA'));
    expect(byLabel('进入文件夹 content')).not.toBeUndefined();
    // 不应出现第三层同名 ModA（重复包父链）。
    expect(byLabel('进入文件夹 ModA')).toBeUndefined();
  });
});

describe('v61 QA · DOM 级移动后可见（真实交互链，非纯函数遍历）', () => {
  it('单文件夹：进入模组→勾选→移动→逐级选目标→确认→进入目标目录→DOM 可见，源消失', async () => {
    await mount([makeMod('m1', {
      fileTree: [
        dir('d-src', '待移文件夹', [file('f-x', 'x.txt')]),
        dir('d-dst', '目标'),
      ],
    })]);

    // 1) 根层是挂载点，进入模组 m1。
    expect(byLabel('进入文件夹 m1')).toBeDefined();
    await click(byLabel('进入文件夹 m1'));
    expect(byLabel('进入文件夹 待移文件夹')).toBeDefined();
    expect(byLabel('进入文件夹 目标')).toBeDefined();

    // 2) 进入多选态并勾选源文件夹。
    await click(byLabel('选择'));
    await click(byLabel('勾选 待移文件夹'));

    // 3) 点「移动」唤起层级选择器。
    await click(byLabel('移动'));
    expect(document.querySelector('[aria-label="移动目标"]')).not.toBeNull();

    // 4) 选择器逐级下钻：根层 → m1 → 目标。
    await click(byLabel('进入 m1'));
    await click(byLabel('进入 目标'));
    // 5) 确认提交真实 nodeId。
    await click(byLabelIncludes('移动到当前文件夹'));

    // 6) 选择器关闭、落库完成。
    expect(document.querySelector('[aria-label="移动目标"]')).toBeNull();
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);

    // 7) 退出多选态：源层不再显示待移文件夹。
    await click(byLabel('完成选择'));
    expect(byLabel('进入文件夹 待移文件夹')).toBeUndefined();

    // 8) 进入目标目录：DOM 中可见移动过来的文件夹；再进入可见其内容。
    await click(byLabel('进入文件夹 目标'));
    expect(byLabel('进入文件夹 待移文件夹')).not.toBeUndefined();
    await click(byLabel('进入文件夹 待移文件夹'));
    expect(bodyText()).toContain('x.txt');
  });

  it('多选批量：两个文件夹移动后，在目标目录 DOM 中同时可见', async () => {
    await mount([makeMod('m1', {
      fileTree: [
        dir('d-a', '甲', [file('f-a', 'a.txt')]),
        dir('d-b', '乙', [file('f-b', 'b.txt')]),
        dir('d-dst', '目标'),
      ],
    })]);

    await click(byLabel('进入文件夹 m1'));
    await click(byLabel('选择'));
    await click(byLabel('勾选 甲'));
    await click(byLabel('勾选 乙'));
    await click(byLabel('移动'));
    expect(document.querySelector('[aria-label="移动目标"]')).not.toBeNull();

    await click(byLabel('进入 m1'));
    await click(byLabel('进入 目标'));
    await click(byLabelIncludes('移动到当前文件夹'));

    expect(document.querySelector('[aria-label="移动目标"]')).toBeNull();
    // 批量走单事务 fmMoveBatch。
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);

    // 批量分支 onMovePicked 会 selection.clear('node') 自动退出多选态，按钮可能已是「选择」。
    const done = byLabel('完成选择');
    if (done) {
      await click(done);
    }
    expect(byLabel('进入文件夹 甲')).toBeUndefined();
    expect(byLabel('进入文件夹 乙')).toBeUndefined();

    await click(byLabel('进入文件夹 目标'));
    expect(byLabel('进入文件夹 甲')).not.toBeUndefined();
    expect(byLabel('进入文件夹 乙')).not.toBeUndefined();
  });
});
