// @vitest-environment jsdom
/** 【v45】FM 动作层回归：move/copy/paste 单事务与回滚、同名 -2、源失效跳过、五套勾选隔离、流式压缩。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FMOpResult } from '../src/types/workspace';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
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
  packTreeToZip: vi.fn(async (_mods: unknown, _progress?: unknown, _wrapRootFolder?: unknown, _modWrapFlags?: unknown) => new Blob(['zip'])),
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
  return {
    ...actual,
    packTreeToZip: (mods: unknown, progress?: unknown, wrapRootFolder?: unknown, modWrapFlags?: unknown) =>
      mocks.packTreeToZip(mods, progress, wrapRootFolder, modWrapFlags),
  };
});
vi.mock('../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/download')>();
  return {
    ...actual,
    downloadBlobFile: (blob: Blob, name: string, mime: string) => mocks.downloadBlobFile(blob, name, mime),
  };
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
let mountedRoot: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

async function mountProvider(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  mountedContainer = document.createElement('div');
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  await act(async () => {
    mountedRoot!.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(AppStoreProvider, null, React.createElement(Probe)),
      ),
    );
  });
}

function currentMod(id: string): LocalMod {
  return captured.state!.localMods.find((mod) => mod.id === id)!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMods.mockResolvedValue(undefined);
});

afterEach(async () => {
  if (mountedRoot) {
    await act(async () => { mountedRoot!.unmount(); });
  }
  mountedRoot = null;
  mountedContainer?.remove();
  mountedContainer = null;
  document.body.innerHTML = '';
});

describe('v45 · fmMove 跨包移动、禁止自身子树与事务回滚', () => {
  it('跨包移动：单事务 put 两个 mod，nodeId 原样保留，源树被删除', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [dir('d2', 'Other')] }),
    ]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove({ modId: 'm1', nodeId: 'd1' }, { modId: 'm2', nodeId: null });
    });
    expect(result).toEqual({ ok: true, count: 1 });
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as LocalMod[]).map((mod) => mod.id)).toEqual(['m1', 'm2']);
    expect(currentMod('m1').fileTree).toHaveLength(0);
    expect(currentMod('m2').fileTree.find((node) => node.name === 'Docs')?.nodeId).toBe('d1');
  });

  it('移入自身子树：零落库、零 dispatch，返回 SELF_SUBTREE', async () => {
    await mountProvider([makeMod('m1', { fileTree: [dir('d1', 'Docs', [dir('d2', 'Nested')])] })]);
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove({ modId: 'm1', nodeId: 'd1' }, { modId: 'm1', nodeId: 'd2' });
    });
    expect(result).toMatchObject({ ok: false, reason: 'SELF_SUBTREE' });
    expect(mocks.saveMods).not.toHaveBeenCalled();
    expect(currentMod('m1').fileTree[0].children).toHaveLength(1);
  });

  it('事务失败：不 dispatch，UI 保持旧态，返回 SAVE_FAILED', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    mocks.saveMods.mockRejectedValueOnce(new Error('boom'));
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmMove({ modId: 'm1', nodeId: 'd1' }, { modId: 'm2', nodeId: null });
    });
    expect(result).toMatchObject({ ok: false, reason: 'SAVE_FAILED' });
    expect(currentMod('m1').fileTree[0].nodeId).toBe('d1');
    expect(currentMod('m2').fileTree).toHaveLength(0);
  });

  it('同名目标走 -2，绝不静默覆盖', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [dir('d9', 'Docs')] }),
    ]);
    await act(async () => {
      await captured.actions!.fmMove({ modId: 'm1', nodeId: 'd1' }, { modId: 'm2', nodeId: null });
    });
    expect(currentMod('m2').fileTree.map((node) => node.name).sort()).toEqual(['Docs', 'Docs-2']);
    expect(currentMod('m2').fileTree.find((node) => node.name === 'Docs')?.nodeId).toBe('d9');
  });
});

describe('v45 · 复制 / 剪切 / 粘贴', () => {
  it('copy 粘贴整棵子树重生成 nodeId，源保持不变', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    await act(async () => {
      captured.actions!.fmCopy([{ modId: 'm1', nodeId: 'd1' }]);
    });
    expect(captured.state!.fmClipboard).toEqual({
      mode: 'copy',
      items: [{ modId: 'm1', nodeId: 'd1' }],
    });
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmPaste({ modId: 'm2', nodeId: null });
    });
    expect(result).toEqual({ ok: true, count: 1 });
    const pasted = currentMod('m2').fileTree[0];
    expect(pasted.name).toBe('Docs');
    expect(pasted.nodeId).not.toBe('d1');
    expect(pasted.children[0].nodeId).not.toBe('f1');
    expect(currentMod('m1').fileTree[0].nodeId).toBe('d1');
    expect(captured.state!.fmClipboard?.mode).toBe('copy');
  });

  it('cut 粘贴保留 nodeId、删除源节点并清空剪贴板', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    await act(async () => { captured.actions!.fmCut([{ modId: 'm1', nodeId: 'd1' }]); });
    await act(async () => {
      await captured.actions!.fmPaste({ modId: 'm2', nodeId: null });
    });
    expect(currentMod('m1').fileTree).toHaveLength(0);
    expect(currentMod('m2').fileTree[0].nodeId).toBe('d1');
    expect(captured.state!.fmClipboard).toBeNull();
  });

  it('源被删逐项跳过并 toast，其余照常粘贴', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    await act(async () => {
      captured.actions!.fmCopy([
        { modId: 'm1', nodeId: 'd1' },
        { modId: 'm1', nodeId: 'already-deleted' },
      ]);
    });
    mocks.pushToast.mockClear();
    let result: FMOpResult | undefined;
    await act(async () => {
      result = await captured.actions!.fmPaste({ modId: 'm2', nodeId: null });
    });
    expect(result).toEqual({ ok: true, count: 1 });
    expect(mocks.pushToast).toHaveBeenCalledWith('1 项已失效被跳过', 'info');
    expect(currentMod('m2').fileTree).toHaveLength(1);
  });

  it('粘贴事务失败：零 dispatch，UI 保持旧态', async () => {
    await mountProvider([
      makeMod('m1', { fileTree: [dir('d1', 'Docs')] }),
      makeMod('m2', { fileTree: [] }),
    ]);
    await act(async () => { captured.actions!.fmCopy([{ modId: 'm1', nodeId: 'd1' }]); });
    mocks.saveMods.mockRejectedValueOnce(new Error('boom'));
    await act(async () => {
      await captured.actions!.fmPaste({ modId: 'm2', nodeId: null });
    });
    expect(currentMod('m2').fileTree).toHaveLength(0);
    expect(currentMod('m1').fileTree[0].nodeId).toBe('d1');
  });
});

describe('v45 · 五套勾选隔离与压缩', () => {
  it('第五套勾选只写 fmSelectedNodeKeys，四套既有勾选逐项不变', async () => {
    await mountProvider([makeMod('m1', { fileTree: [dir('d1', 'Docs')] }), makeMod('m2')]);
    const key = refToKey({ modId: 'm1', nodeId: 'd1' });
    await act(async () => {
      captured.actions!.togglePackSelect('m2');
      captured.actions!.setModSelect([1915], true);
      captured.actions!.setUpdateSelect(['m1'], true);
      captured.actions!.setFolderCheck(['folder:Mods'], true);
      captured.actions!.fmToggleSelect(key, true);
    });
    const state = captured.state!;
    expect(state.fmSelectedNodeKeys).toEqual([key]);
    expect(state.selectedPackIds).toEqual(['m2', 'mod:1915']);
    expect(state.selectedUpdateIds).toEqual(['m1']);
    expect(state.folderTreeUi.checkedFolderKeys).toEqual(['folder:Mods']);
    expect(state.fmSelectedNodeKeys.every((item) => item !== 'm1' && item !== 'mod:1915')).toBe(true);
  });

  it('压缩只把所选子树交给 packTreeToZip，流式下载并完成进度', async () => {
    await mountProvider([makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] })]);
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: 'm1', nodeId: 'd1' }]);
    });
    const packedMods = mocks.packTreeToZip.mock.calls[0][0] as LocalMod[];
    expect(packedMods).toHaveLength(1);
    expect(packedMods[0].fileTree.map((node) => node.nodeId)).toEqual(['d1']);
    expect(packedMods[0].rootFolder).toBe('Docs');
    expect(mocks.downloadBlobFile).toHaveBeenCalledWith(expect.any(Blob), 'Docs.zip', 'application/zip');
    expect(captured.state!.packProgress?.phase).toBe('done');
  });

  it('清空勾选：多选 N 项一次清零，四套既有勾选逐项不变', async () => {
    await mountProvider([makeMod('m1'), makeMod('m2'), makeMod('m3')]);
    const keys = [
      refToKey({ modId: 'm1', nodeId: null }),
      refToKey({ modId: 'm2', nodeId: 'd2' }),
      refToKey({ modId: 'm3', nodeId: 'f3' }),
    ];
    await act(async () => {
      captured.actions!.togglePackSelect('m2');
      captured.actions!.setModSelect([1915], true);
      captured.actions!.setUpdateSelect(['m1'], true);
      captured.actions!.setFolderCheck(['folder:Mods'], true);
      keys.forEach((key) => captured.actions!.fmToggleSelect(key, true));
    });
    expect(captured.state!.fmSelectedNodeKeys).toEqual(keys);
    await act(async () => {
      captured.actions!.clearFMSelection();
    });
    expect(captured.state!.fmSelectedNodeKeys).toEqual([]);
    expect(captured.state!.selectedPackIds).toEqual(['m2', 'mod:1915']);
    expect(captured.state!.selectedUpdateIds).toEqual(['m1']);
    expect(captured.state!.folderTreeUi.checkedFolderKeys).toEqual(['folder:Mods']);
  });

  it('压缩子目录/文件传 wrapRootFolder=false，挂载点仍按源包名包裹', async () => {
    await mountProvider([makeMod('m1', { fileTree: [dir('d1', 'Docs', [file('f1', 'a.txt')])] })]);
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: 'm1', nodeId: 'd1' }]);
    });
    expect(mocks.packTreeToZip.mock.calls[0][2]).toBe(false);
    expect((mocks.packTreeToZip.mock.calls[0][0] as LocalMod[])[0].rootFolder).toBe('Docs');
    expect(mocks.downloadBlobFile).toHaveBeenCalledWith(expect.any(Blob), 'Docs.zip', 'application/zip');

    mocks.packTreeToZip.mockClear();
    await act(async () => {
      await captured.actions!.fmCompress([{ modId: 'm1', nodeId: null }]);
    });
    expect(mocks.packTreeToZip.mock.calls[0][2]).toBe(true);
    expect((mocks.packTreeToZip.mock.calls[0][0] as LocalMod[])[0].rootFolder).toBe('m1');
    expect(mocks.downloadBlobFile).toHaveBeenCalledWith(expect.any(Blob), 'm1.zip', 'application/zip');
  });

  it('【P3】混合勾选挂载点+子目录：单次打包/单次下载，解压无 Docs/Docs 重复层', async () => {
    await mountProvider([
      makeMod('m1', {
        rootFolder: 'MyMod',
        fileTree: [dir('d1', 'Docs', [file('f1', 'z.txt')]), file('f2', 'manifest.json')],
      }),
    ]);
    await act(async () => {
      await captured.actions!.fmCompress([
        { modId: 'm1', nodeId: null },
        { modId: 'm1', nodeId: 'd1' },
      ]);
    });
    expect(mocks.packTreeToZip).toHaveBeenCalledTimes(1);
    const call = mocks.packTreeToZip.mock.calls[0];
    expect((call[0] as LocalMod[]).map((mod) => mod.rootFolder)).toEqual(['MyMod', 'Docs']);
    expect(call[3]).toEqual([true, false]);
    expect(mocks.downloadBlobFile).toHaveBeenCalledTimes(1);
    expect(mocks.downloadBlobFile.mock.calls[0][1]).toBe('Mods.zip');

    // 用真实 packTreeToZip 重放捕获到的伪 mod 与逐 mod 标志，解压验证产物路径。
    const actual = await vi.importActual<typeof import('../src/services/zipService')>(
      '../src/services/zipService',
    );
    const realBlob = await actual.packTreeToZip(
      call[0] as LocalMod[],
      undefined,
      call[2] as boolean,
      call[3] as boolean[],
    );
    const zip = await JSZip.loadAsync(await realBlob.arrayBuffer());
    const names = Object.keys(zip.files)
      .filter((name) => !zip.files[name]?.dir)
      .sort();
    expect(names).toEqual(['Docs/z.txt', 'MyMod/Docs/z.txt', 'MyMod/manifest.json']);
    expect(names.some((name) => name.includes('Docs/Docs'))).toBe(false);
  });

  it('packSelected 仍走默认 packTreeToZip（未传第三参数），既有打包行为不变', async () => {
    await mountProvider([makeMod('m1', { fileTree: [file('f1', 'a.txt')] })]);
    await act(async () => {
      captured.actions!.togglePackSelect('m1');
    });
    await act(async () => {
      await captured.actions!.packSelected();
    });
    const call = mocks.packTreeToZip.mock.calls[0];
    expect(call[0]).toHaveLength(1);
    expect(call[2]).toBeUndefined();
    expect(mocks.downloadBlobFile).toHaveBeenCalledWith(expect.any(Blob), 'Mods.zip', 'application/zip');
  });
});
