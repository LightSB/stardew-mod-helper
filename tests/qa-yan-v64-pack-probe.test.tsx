// @vitest-environment jsdom
/**
 * QA 严过关 · v64 打包失效 Bug 独立回归探针（不复用工程师测试）。
 * 真实 AppStoreProvider + 真实 PackPanel + 真实 packSelected + JSZip 回读。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FS_ROOT_ID } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import PackPanel, { collectPackSelection } from '../src/components/workspace/PackPanel';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import { buildPackPlan } from '../src/utils/packSelection';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  loadAllMods: vi.fn(async (_o?: unknown) => [] as LocalMod[]),
  loadMeta: vi.fn(async (_k: string) => undefined as unknown),
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async () => undefined),
  saveMeta: vi.fn(async () => undefined),
  saveModsAndDelete: vi.fn(async () => undefined),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  pushToast: vi.fn(),
  captured: null as { blob: Blob; filename: string } | null,
  fakeState: null as unknown,
  fakeActions: null as unknown,
}));

vi.mock('../src/services/dbService', () => ({
  loadAllMods: (o?: unknown) => mocks.loadAllMods(o),
  loadMeta: (k: string) => mocks.loadMeta(k),
  saveMod: (...a: unknown[]) => mocks.saveMod(...a),
  saveMods: (...a: unknown[]) => mocks.saveMods(...a),
  saveMeta: (...a: unknown[]) => mocks.saveMeta(...a),
  saveModsAndDelete: (...a: unknown[]) => mocks.saveModsAndDelete(...a),
  deleteMod: (...a: unknown[]) => mocks.deleteMod(...a),
  clearAll: (...a: unknown[]) => mocks.clearAll(...a),
}));

vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));

vi.mock('../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/download')>();
  return {
    ...actual,
    downloadBlobFile: async (blob: Blob, filename: string) => {
      mocks.captured = { blob, filename };
    },
  };
});

// 默认走真实 useApp（Provider context）；仅在 FileTreeExplorer 探针里切到注入 state。
vi.mock('../src/hooks/useAppState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useAppState')>();
  return {
    ...actual,
    useApp: () => {
      if (mocks.fakeState) {
        return { state: mocks.fakeState, actions: mocks.fakeActions };
      }
      return actual.useApp();
    },
  };
});

function f(nodeId: string, name: string, text: string): FSTreeNode {
  return {
    nodeId, name, kind: 'file', children: [], data: new Blob([text]),
    size: text.length, mime: 'text/plain',
  };
}
function d(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function mod(id: string, name: string, extra: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name, author: 'a', version: '1.0', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: '', source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...extra,
  };
}

/** 1 FsRoot(真实分类树) + 3 索引(fileTree=[]、treeRootId、totalSize 故意写错 9999)。 */
function buildV64() {
  const cc = d('n-cc', 'CheckCompatibility', [
    f('f-cc-m', 'manifest.json', 'M'.repeat(600)),
    f('f-cc-c', 'config.json', 'C'.repeat(400)),
  ]);
  const mb = d('n-b', 'ModB', [f('f-b', 'x.txt', 'X'.repeat(300))]);
  const mc = d('n-c', 'ModC', [f('f-c', 'y.txt', 'Y'.repeat(200))]);
  const tree = [d('n-pre', '前置', [cc]), d('n-fun', '功能', [mb]), d('n-bea', '美化', [mc])];
  const fsRoot = mod(FS_ROOT_ID, '全部文件', { role: 'fs-root', fileTree: tree });
  const idxCC = mod('idx-cc', 'CheckCompatibility', { treeRootId: 'n-cc', totalSize: 9999, fileCount: 0 });
  const idxB = mod('idx-b', 'ModB', { treeRootId: 'n-b', totalSize: 9999, fileCount: 0 });
  const idxC = mod('idx-c', 'ModC', { treeRootId: 'n-c', totalSize: 9999, fileCount: 0 });
  return { all: [fsRoot, idxCC, idxB, idxC], ids: ['idx-cc', 'idx-b', 'idx-c'], fsRoot, tree };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let probe: { state: AppState; actions: AppActions } | null = null;

function Probe(): null {
  probe = useApp();
  return null;
}

function buttonByText(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!found) throw new Error(`未找到按钮：${text}`);
  return found as HTMLButtonElement;
}

async function mountReal(fixture: { all: LocalMod[]; ids: string[] }): Promise<void> {
  mocks.fakeState = null;
  mocks.fakeActions = null;
  mocks.captured = null;
  mocks.loadAllMods.mockResolvedValue(fixture.all);
  mocks.loadMeta.mockResolvedValue(fixture.ids);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        AppStoreProvider,
        null,
        React.createElement(Probe),
        React.createElement(PackPanel, { onGoLocal: () => undefined, overlay: true, onClose: () => undefined }),
      ),
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function cleanup(): Promise<void> {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  probe = null;
  mocks.fakeState = null;
  mocks.fakeActions = null;
}

describe('QA 严过关 · v64 打包回归独立探针（真实执行链路）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.captured = null;
  });
  afterEach(async () => {
    await cleanup();
  });

  it('P1 用户场景复现：勾选 3 索引 → 弹窗统计 3 模组/4 文件/1.5KB、chip 正确、按钮可点、totalSize 现算', async () => {
    await mountReal(buildV64());
    expect(probe).not.toBeNull();
    // hydrate 不应改写 treeRootId（否则探针数据形态不真实）
    expect(probe!.state.localMods.some((m) => m.treeRootId === 'n-cc')).toBe(true);
    expect(probe!.state.selectedPackIds).toEqual(['idx-cc', 'idx-b', 'idx-c']);

    const text = document.body.textContent ?? '';
    expect(text).toContain('已选 3 个模组 · 4 个文件 · 1.5 KB');
    expect(text).not.toContain('已选 0 个模组');
    expect(text).toContain('CheckCompatibility');
    expect(text).toContain('ModB');
    expect(text).toContain('ModC');
    // 索引 totalSize 全是 9999（合计 29997≈29.3KB）；现算应为 1500=1.5KB
    expect(text).not.toContain('29.3 KB');
    expect(buttonByText('打包所选').disabled).toBe(false);
  });

  it('P2 端到端：点确认走真实 packSelected → zip 非空且路径=所见真实树(含分类层)', async () => {
    await mountReal(buildV64());
    await act(async () => { buttonByText('打包所选').click(); });
    expect(document.body.textContent).toContain('确认打包以下模组？');
    await act(async () => { buttonByText('确认打包').click(); });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(mocks.captured).not.toBeNull();
    const blob = mocks.captured!.blob;
    expect(blob.size).toBeGreaterThan(0);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const paths = Object.keys(zip.files).filter((name) => !zip.files[name]?.dir).sort();
    expect(paths).toEqual([
      '前置/CheckCompatibility/config.json',
      '前置/CheckCompatibility/manifest.json',
      '功能/ModB/x.txt',
      '美化/ModC/y.txt',
    ]);
  });

  it('P3 无 FsRoot 旧库回退：弹窗统计口径应与执行体过滤口径一致（实测不一致）', () => {
    const legacy = [
      mod('old-a', 'OldA', { fileTree: [d('o-a', 'OldA', [f('f-oa', 'manifest.json', 'A'.repeat(10))])] }),
      mod('old-b', 'OldB', { fileTree: [] }),
    ];
    const entries = collectPackSelection(legacy, new Set(['old-a', 'old-b']));
    expect(entries.map((e) => e.mod.name)).toEqual(['OldA']);
    expect(entries[0].totalSize).toBe(10);
    // packSelected 旧库分支与弹窗共用 buildPackPlan 口径：文件在子目录也算可打包。
    // 探针改为调用真实执行体口径（不再内联旧逻辑），验证两处过滤结果一致。
    const executed = buildPackPlan(legacy, new Set(['old-a', 'old-b'])).map((p) => p.mod);
    expect(executed.map((m) => m.name)).toEqual(['OldA']);
  });

  it('P4 openFolder 落 FsRoot 真实树 + FileTreeExplorer 列出真实文件', async () => {
    const fx = buildV64();
    await mountReal(fx);
    await act(async () => { probe!.actions.openFolder('idx-cc'); });
    expect(probe!.state.explorer.modId).toBe(FS_ROOT_ID);
    expect(probe!.state.explorer.path).toEqual(['n-pre', 'n-cc']);

    mocks.fakeState = probe!.state;
    mocks.fakeActions = probe!.actions;
    const c2 = document.createElement('div');
    document.body.appendChild(c2);
    const r2 = createRoot(c2);
    await act(async () => { r2.render(React.createElement(FileTreeExplorer)); });
    const text = document.body.textContent ?? '';
    expect(text).toContain('manifest.json');
    expect(text).toContain('config.json');
    expect(text).not.toContain('x.txt');
    await act(async () => { r2.unmount(); });
    c2.remove();
  });
});
