// @vitest-environment jsdom
/** 【v50/T04-T05】底栏 fixed / ⓘ 移除 / 挂载点复制剪切移动 / 压缩包名口径。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FMOpResult, FSTreeNode, LocalMod } from '../src/types/workspace';
import { refToKey } from '../src/utils/virtualFS';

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
  packTreeToZip: vi.fn(async () => new Blob(['zip'])),
  downloadBlobFile: vi.fn(async () => undefined),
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
vi.mock('../src/services/zipService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/zipService')>();
  return { ...actual, packTreeToZip: (...args: unknown[]) => mocks.packTreeToZip(...args) };
});
vi.mock('../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/download')>();
  return { ...actual, downloadBlobFile: (...args: unknown[]) => mocks.downloadBlobFile(...args as [Blob, string, string]) };
});
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});

function makeMod(id: string, overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id,
    name: id,
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [],
    fileCount: 1,
    totalSize: 10,
    rootFolder: id,
    source: 'folder-zip',
    uniqueId: id,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['data']), size: 4, mime: 'text/plain' };
}

function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}

let captured: Captured = { actions: null, state: null };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  captured.actions = useApp().actions;
  captured.state = useApp().state;
  return null;
}

async function mount(mods: LocalMod[], withPage = false): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppStoreProvider,
          null,
          React.createElement(Probe),
          withPage ? React.createElement(FileManagerPage, { onGoPack: vi.fn() }) : null,
        ),
      ),
    );
  });
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function currentMod(id: string): LocalMod | undefined {
  return captured.state!.localMods.find((mod) => mod.id === id);
}

function touchEvent(type: string, touches: Array<{ clientX: number; clientY: number }>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: unknown[];
    changedTouches: unknown[];
  };
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMods.mockResolvedValue(undefined);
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

describe('v50/T01 · 底栏 fixed 与层级', () => {
  // 【v56/BugFix · v66】常态栏 5 格（去粘贴/删除）；多选栏 7 格（全选/反选/压缩/删除/移动/重命名/完成）。
  it('常态 5 格与多选 7 格均 fixed z-30，与 TabBar bottom-0 z-40 不重叠', async () => {
    await mount([makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] })], true);
    const normal = document.querySelector('.fm-task-bar') as HTMLElement;
    expect(normal.className).toContain('fixed');
    expect(normal.className).toContain('z-30');
    expect(normal.querySelectorAll('button')).toHaveLength(5);

    await click(byLabel('选择'));
    const multi = document.querySelector('.fm-task-bar') as HTMLElement;
    expect(multi.className).toContain('fixed');
    expect(multi.className).toContain('z-30');
    expect(multi.querySelectorAll('button')).toHaveLength(7);
  });
});

describe('v50/T03 · 【v57/BugFix】长按与右键菜单均已移除', () => {
  it('不存在信息按钮；长按与右键均不弹操作面板', async () => {
    await mount([makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] })], true);
    expect(document.querySelector('[aria-label^="信息 "]')).toBeNull();
    // 手势只在进入模组后的浏览态启用（与 v46 一致）；虚拟根挂载点右键也不再弹菜单。
    await click(byLabel('进入文件夹 Desert'));
    const row = document.querySelector('[data-fm-key="m1::d1"]') as HTMLElement;
    expect(row).toBeTruthy();

    vi.useFakeTimers();
    await act(async () => { row.dispatchEvent(touchEvent('touchstart', [{ clientX: 15, clientY: 100 }])); });
    await act(async () => { vi.advanceTimersByTime(500); });
    await act(async () => { await Promise.resolve(); });
    vi.useRealTimers();
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();

    await act(async () => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[aria-label="操作 Docs"]')).toBeNull();
    expect(document.querySelector('[aria-label="关闭操作菜单"]')).toBeNull();
  });
});

describe('v50/T04 · 挂载点勾选与按钮态', () => {
  it('底栏复制/剪切未恢复，移动仅多选态可见；挂载点操作能力保留在底层 action', async () => {
    await mount([makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] })], true);
    await click(byLabel('选择'));
    await click(byLabel('勾选 Desert'));
    const bar = document.querySelector('.fm-task-bar') as HTMLElement;
    // 【v58/T03/Q2】移动在多选态恢复（挂载点勾选 → canMove=true）；复制/剪切仍不渲染。
    expect(bar.querySelector('[aria-label="移动"]')).toBeTruthy();
    for (const label of ['复制', '剪切']) {
      expect(bar.querySelector(`[aria-label="${label}"]`), `底栏不应有 ${label}`).toBeNull();
    }

    // 底层 action 语义不变：挂载点复制/剪切仍写剪贴板，不出现禁用 toast。
    mocks.pushToast.mockClear();
    await act(async () => { captured.actions!.fmCopy([{ modId: 'm1', nodeId: null }]); });
    await act(async () => { captured.actions!.fmCut([{ modId: 'm1', nodeId: null }]); });
    const hints = mocks.pushToast.mock.calls.map((call) => String(call[0]));
    for (const hint of ['请先勾选要复制的文件夹', '请先勾选要剪切的文件夹', '请先勾选要移动的文件夹']) {
      expect(hints).not.toContain(hint);
    }
    expect(captured.state!.fmClipboard).toEqual({ mode: 'cut', items: [{ modId: 'm1', nodeId: null }] });
  });
});

describe('v50/T04 · 整包 paste / move 事务', () => {
  it('整包 copy → paste 生成 mountPointName 包裹节点，源 mod 不变', async () => {
    await mount([
      makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')]), file('f2', 'manifest.json')] }),
      makeMod('m2', { rootFolder: 'Target', fileTree: [] }),
    ]);
    await act(async () => { captured.actions!.fmCopy([{ modId: 'm1', nodeId: null }]); });
    let result: FMOpResult | undefined;
    await act(async () => { result = await captured.actions!.fmPaste({ modId: 'm2', nodeId: null }); });
    expect(result).toEqual({ ok: true, count: 1 });
    const pasted = currentMod('m2')!.fileTree[0];
    expect(pasted.name).toBe('Desert');
    expect(pasted.children.map((node) => node.name)).toEqual(['Docs', 'manifest.json']);
    expect(pasted.nodeId).not.toBe('d1');
    expect(currentMod('m1')!.fileTree[0].nodeId).toBe('d1');
    expect(captured.state!.fmClipboard?.mode).toBe('copy');
    expect(mocks.deleteMod).not.toHaveBeenCalled();
  });

  it('整包 cut → paste 先写目标后删源，清理 selectedPackIds / 勾选 / 剪贴板', async () => {
    await mount([
      makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { rootFolder: 'Target', fileTree: [] }),
    ]);
    await act(async () => { captured.actions!.togglePackSelect('m1'); });
    await act(async () => { captured.actions!.fmToggleSelect(refToKey({ modId: 'm1', nodeId: null }), true); });
    await act(async () => { captured.actions!.fmCut([{ modId: 'm1', nodeId: null }]); });
    await act(async () => { await captured.actions!.fmPaste({ modId: 'm2', nodeId: null }); });

    const saved = mocks.saveMods.mock.calls[0][0] as LocalMod[];
    expect(saved.map((mod) => mod.id)).toEqual(['m2']);
    expect(mocks.deleteMod).toHaveBeenCalledWith('m1');
    expect(currentMod('m1')).toBeUndefined();
    expect(currentMod('m2')!.fileTree[0].name).toBe('Desert');
    expect(captured.state!.selectedPackIds).not.toContain('m1');
    expect(captured.state!.fmSelectedNodeKeys).toEqual([]);
    expect(captured.state!.fmClipboard).toBeNull();
  });

  it('混合 cut：整包源被删，子项源的新树同批落库', async () => {
    await mount([
      makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { rootFolder: 'Other', fileTree: [dir('d2', 'Notes')] }),
      makeMod('m3', { rootFolder: 'Target', fileTree: [] }),
    ]);
    await act(async () => {
      captured.actions!.fmCut([{ modId: 'm1', nodeId: null }, { modId: 'm2', nodeId: 'd2' }]);
    });
    await act(async () => { await captured.actions!.fmPaste({ modId: 'm3', nodeId: null }); });
    const saved = mocks.saveMods.mock.calls[0][0] as LocalMod[];
    expect(saved.map((mod) => mod.id).sort()).toEqual(['m2', 'm3']);
    expect(mocks.deleteMod).toHaveBeenCalledWith('m1');
    expect(currentMod('m1')).toBeUndefined();
    expect(currentMod('m2')!.fileTree).toHaveLength(0);
    expect(currentMod('m3')!.fileTree.map((node) => node.name).sort()).toEqual(['Desert', 'Notes']);
  });

  it('整包 cut 写目标失败：零 dispatch、源 mod 保留、deleteMod 未调用', async () => {
    await mount([
      makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { rootFolder: 'Target', fileTree: [] }),
    ]);
    await act(async () => { captured.actions!.fmCut([{ modId: 'm1', nodeId: null }]); });
    mocks.saveMods.mockRejectedValueOnce(new Error('boom'));
    let result: FMOpResult | undefined;
    await act(async () => { result = await captured.actions!.fmPaste({ modId: 'm2', nodeId: null }); });
    expect(result).toMatchObject({ ok: false, reason: 'SAVE_FAILED' });
    expect(currentMod('m1')!.fileTree[0].nodeId).toBe('d1');
    expect(currentMod('m2')!.fileTree).toHaveLength(0);
    expect(captured.state!.fmClipboard?.mode).toBe('cut');
    expect(mocks.deleteMod).not.toHaveBeenCalled();
  });

  it('整包 move：跨 mod 先写目标后删源；自身 mod 拒绝且零落库', async () => {
    await mount([
      makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { rootFolder: 'Target', fileTree: [dir('d9', 'Docs')] }),
    ]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove({ modId: 'm1', nodeId: null }, { modId: 'm2', nodeId: null });
    });
    expect(result).toEqual({ ok: true, count: 1 });
    expect(currentMod('m1')).toBeUndefined();
    expect(currentMod('m2')!.fileTree.map((node) => node.name).sort()).toEqual(['Desert', 'Docs']);

    mocks.saveMods.mockClear();
    mocks.deleteMod.mockClear();
    await act(async () => {
      result = await captured.actions!.fmMove({ modId: 'm2', nodeId: null }, { modId: 'm2', nodeId: 'd9' });
    });
    expect(result).toMatchObject({ ok: false, reason: 'SELF_SUBTREE' });
    expect(mocks.saveMods).not.toHaveBeenCalled();
    expect(mocks.deleteMod).not.toHaveBeenCalled();
  });

  it('整包 move 写目标失败：源保留且无中间 dispatch', async () => {
    await mount([
      makeMod('m1', { rootFolder: 'Desert', fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { rootFolder: 'Target', fileTree: [] }),
    ]);
    mocks.saveMods.mockRejectedValueOnce(new Error('boom'));
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove({ modId: 'm1', nodeId: null }, { modId: 'm2', nodeId: null });
    });
    expect(result).toMatchObject({ ok: false, reason: 'SAVE_FAILED' });
    expect(currentMod('m1')!.fileTree[0].nodeId).toBe('d1');
    expect(currentMod('m2')!.fileTree).toHaveLength(0);
    expect(mocks.deleteMod).not.toHaveBeenCalled();
  });
});

describe('v50/T05 · 压缩包名口径', () => {
  it('虚拟根多选为 Mods.zip；具名目录内仍用目录名', async () => {
    await mount([
      makeMod('m1', {
        rootFolder: 'MyMod',
        fileTree: [dir('d1', 'Docs', [file('f1', 'z.txt'), file('f3', 'y.txt')]), file('f2', 'manifest.json')],
      }),
    ]);
    await act(async () => {
      await captured.actions!.fmCompress([
        { modId: 'm1', nodeId: null },
        { modId: 'm1', nodeId: 'd1' },
      ]);
    });
    expect(mocks.downloadBlobFile.mock.calls[0][1]).toBe('Mods.zip');

    mocks.downloadBlobFile.mockClear();
    await act(async () => {
      captured.actions!.fmNavigate([{ modId: 'm1', nodeId: 'd1' }]);
    });
    await act(async () => {
      await captured.actions!.fmCompress([
        { modId: 'm1', nodeId: 'f1' },
        { modId: 'm1', nodeId: 'f3' },
      ]);
    });
    expect(mocks.downloadBlobFile.mock.calls[0][1]).toBe('Docs.zip');
  });
});
