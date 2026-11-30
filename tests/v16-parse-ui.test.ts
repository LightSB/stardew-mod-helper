// @vitest-environment jsdom
/** v16/R2-c/Q2/Q3：解析失败面板默认展开、折叠不清数据、关闭清数据、缺失值兜底、面板内滚动、跨分段保留。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParseIssuesPanel from '../src/components/workspace/ParseIssuesPanel';
import WorkspacePanel from '../src/components/workspace/WorkspacePanel';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { LocalMod, SkippedItem } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
}));

vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

async function mountElement(element: React.ReactElement): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { root, container };
}

async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => {
    mounted.root.unmount();
  });
  mounted.container.remove();
}

function panel(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[aria-label="解析失败明细"]');
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const button = container.querySelector(`button[aria-label="${label}"]`);
  if (!button) {
    throw new Error(`未找到按钮 ${label}`);
  }
  return button as HTMLButtonElement;
}

function issues(count: number): SkippedItem[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `mod-${index}`,
    reason: `reason-${index}`,
    folderPath: `Mods/Folder${index}`,
    path: `Mods/Folder${index}/manifest.json`,
  }));
}

describe('v16/R2-c · ParseIssuesPanel 展示契约', () => {
  it('默认展开：逐条列出模组文件夹路径 / 文件路径 / 失败原因', async () => {
    const list = issues(2);
    const onClose = vi.fn();
    const mounted = await mountElement(
      React.createElement(ParseIssuesPanel, { issues: list, onClose }),
    );
    expect(panel(mounted.container)).not.toBeNull();
    expect(mounted.container.textContent).toContain('2 个文件无法解析（点击查看）');
    expect(mounted.container.textContent).toContain('模组文件夹路径：Mods/Folder0');
    expect(mounted.container.textContent).toContain('文件路径：Mods/Folder0/manifest.json');
    expect(mounted.container.textContent).toContain('失败原因：reason-0');
    expect(mounted.container.querySelectorAll('[aria-label="解析失败列表"] > li')).toHaveLength(2);
    await unmount(mounted);
  });

  it('folderPath 缺失显示「—」，path 缺失回退 name', async () => {
    const list: SkippedItem[] = [
      { name: 'broken.zip', reason: '无法解压' },
      { name: 'NoPathMod', reason: '未找到 manifest.json', folderPath: 'Mods/NoPathMod' },
    ];
    const mounted = await mountElement(
      React.createElement(ParseIssuesPanel, { issues: list, onClose: vi.fn() }),
    );
    const text = mounted.container.textContent ?? '';
    expect(text).toContain('模组文件夹路径：—');
    expect(text).toContain('文件路径：broken.zip');
    expect(text).toContain('文件路径：NoPathMod');
    await unmount(mounted);
  });

  it('折叠仅收视觉、不清数据；关闭调用 onClose 清数据', async () => {
    const onClose = vi.fn();
    const mounted = await mountElement(
      React.createElement(ParseIssuesPanel, { issues: issues(3), onClose }),
    );
    await act(async () => {
      findButton(mounted.container, '折叠解析失败明细').click();
    });
    expect(mounted.container.querySelector('[aria-label="解析失败列表"]')).toBeNull();
    expect(panel(mounted.container)).not.toBeNull();
    expect(onClose).toHaveBeenCalledTimes(0);
    await act(async () => {
      findButton(mounted.container, '展开解析失败明细').click();
    });
    expect(mounted.container.querySelectorAll('[aria-label="解析失败列表"] > li')).toHaveLength(3);
    await act(async () => {
      findButton(mounted.container, '关闭解析失败明细').click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    await unmount(mounted);
  });

  it('Q3：不设上限，25 条全部列出且列表容器可滚动', async () => {
    const mounted = await mountElement(
      React.createElement(ParseIssuesPanel, { issues: issues(25), onClose: vi.fn() }),
    );
    const list = mounted.container.querySelector('[aria-label="解析失败列表"]')!;
    expect(list.querySelectorAll('li')).toHaveLength(25);
    expect(list.className).toContain('overflow-y-auto');
    await unmount(mounted);
  });

  it('0 条失败：返回 null，不渲染任何面板', async () => {
    const mounted = await mountElement(
      React.createElement(ParseIssuesPanel, { issues: [], onClose: vi.fn() }),
    );
    expect(panel(mounted.container)).toBeNull();
    await unmount(mounted);
  });
});

/* ===================== 上传区挂载 / 跨分段 ===================== */

let probe: { state: AppState; actions: AppActions } | null = null;

function current(): { state: AppState; actions: AppActions } {
  if (!probe) {
    throw new Error('测试探针未挂载');
  }
  return probe;
}

function Probe(): null {
  probe = useApp();
  return null;
}

async function mountWorkspace(): Promise<Mounted> {
  probe = null;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(AppStoreProvider, null, React.createElement(WorkspacePanel), React.createElement(Probe)),
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { root, container };
}

describe('v16/R2-c/e · UploadZone 条件渲染与跨分段保留', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('有失败才显示面板，ProgressBar 下方；切到 library/pack 再回 local 仍在；关闭清数据', async () => {
    const mounted = await mountWorkspace();
    expect(panel(mounted.container)).toBeNull();

    const zip = new JSZip();
    zip.file('Mods/BadMod/manifest.json', 'not-json');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([bytes as BlobPart], 'bad.zip', { type: 'application/zip' });
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    expect(panel(mounted.container)).not.toBeNull();
    expect(current().state.lastParseIssues).toHaveLength(1);

    // local → library → pack → local：AppState 不卸载，面板随 UploadZone 重挂载读回。
    const tabs = Array.from(mounted.container.querySelectorAll('button[role="tab"]')) as HTMLElement[];
    await act(async () => {
      tabs[1].click();
    });
    expect(panel(mounted.container)).toBeNull();
    await act(async () => {
      tabs[2].click();
    });
    await act(async () => {
      tabs[0].click();
    });
    expect(panel(mounted.container)).not.toBeNull();
    expect(current().state.lastParseIssues).toHaveLength(1);

    await act(async () => {
      findButton(mounted.container, '关闭解析失败明细').click();
    });
    expect(panel(mounted.container)).toBeNull();
    expect(current().state.lastParseIssues).toEqual([]);
    await unmount(mounted);
  });

  it('0 失败上传后不显示面板', async () => {
    const mounted = await mountWorkspace();
    const zip = new JSZip();
    zip.file(
      'Mods/GoodOnly/manifest.json',
      JSON.stringify({ name: 'Good Only', author: 'A', version: '1.0.0', uniqueId: 'good.only' }),
    );
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([bytes as BlobPart], 'good.zip', { type: 'application/zip' });
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    expect(panel(mounted.container)).toBeNull();
    expect(current().state.lastParseIssues).toEqual([]);
    await unmount(mounted);
  });
});

/* ===================== v16-regression · 搜索页交互 ===================== */

describe('v16-regression · 过滤后整体勾选 / 单勾 / 浏览 / 去打包 / 零网络', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('关键词过滤后整体勾选只选可见命中项，去打包计数一致；selectedPackIds 仍唯一', async () => {
    const mounted = await mountWorkspace();
    const zip = new JSZip();
    zip.file(
      'Mods/合集/A239/manifest.json',
      JSON.stringify({ name: 'A239 Special', author: 'A', version: '1.0.0', uniqueId: 'a.239' }),
    );
    zip.file('Mods/合集/A239/note239.txt', 'hit');
    zip.file(
      'Mods/合集/BMod/manifest.json',
      JSON.stringify({ name: 'B Mod', author: 'B', version: '1.0.0', uniqueId: 'b.mod' }),
    );
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await act(async () => {
      await current().actions.uploadFolderZip(
        new File([bytes as BlobPart], 'group.zip', { type: 'application/zip' }),
      );
    });

    const tabs = Array.from(mounted.container.querySelectorAll('button[role="tab"]')) as HTMLElement[];
    await act(async () => {
      tabs[1].click();
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await act(async () => {
      current().actions.setLibraryQuery('239');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(0);
    // 过滤后只剩 A239（含 manifest + note239.txt 两个文件），未命中兄弟不计入统计。
    expect(mounted.container.textContent).toContain('1 个子模组 · 2 个文件');

    await act(async () => {
      findButton(mounted.container, '展开 合集').click();
    });
    expect(mounted.container.querySelectorAll('input[aria-label^="勾选 "]')).toHaveLength(1);

    const unitCheckbox = mounted.container.querySelector(
      'input[aria-label="整体勾选 合集"]',
    ) as HTMLInputElement;
    expect(unitCheckbox).not.toBeNull();
    await act(async () => {
      unitCheckbox.click();
    });
    expect(new Set(current().state.selectedPackIds).size).toBe(current().state.selectedPackIds.length);
    expect(current().state.selectedPackIds).toHaveLength(1);

    const goPack = Array.from(mounted.container.querySelectorAll('button')).find((button) =>
      (button.textContent ?? '').includes('去打包（已选 1）'),
    );
    expect(goPack).toBeDefined();
    await act(async () => {
      goPack!.click();
    });
    expect((tabs[2] as HTMLElement).getAttribute('aria-selected')).toBe('true');
    expect(fetchSpy).toHaveBeenCalledTimes(0);
    await unmount(mounted);
  });
});
