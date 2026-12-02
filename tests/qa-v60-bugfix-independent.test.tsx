// @vitest-environment jsdom
/**
 * 【QA 独立复核 · v60 BugFix】方案是否真正解决用户抱怨。
 *
 * 用户抱怨原文：「移动功能将其他没勾选的文件或文件夹移动走了」「而且还删除不了」。
 * 工程师定位根因①：SET_FM_NAV 不清第五套勾选，跨导航残留旧 ref。
 * 工程师修复：self-heal effect 用 pruneStaleSelectionKeys 剔除「解析不到当前 fileTree」的
 * key，并对跨模组合成目录加二次确认后仍执行聚合操作。
 *
 * 本探针验证一个关键怀疑：导航不改变 fileTree，残留旧 ref 依然「存在」，
 * 因而 self-heal 的存在性校验根本清不掉它 —— Bug1 真正根因可能未被修复。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileManagerPage from '../src/components/workspace/FileManagerPage';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { archiveRef, buildArchiveIndex } from '../src/utils/archiveTree';
import {
  describeArchiveOpScope,
  pruneStaleSelectionKeys,
  resolveArchiveOpRefs,
} from '../src/utils/archiveOpScope';
import { classifyDeleteTargets } from '../src/utils/fmDeleteTargets';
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
vi.mock('../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/download')>();
  return {
    ...actual,
    downloadBlobFile: (...args: unknown[]) => mocks.downloadBlobFile(...args as [Blob, string, string]),
  };
});
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return {
    ...actual,
    useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
  };
});

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['x']), size: 1, mime: 'text/plain' };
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

interface Captured { actions: AppActions | null; state: AppState | null }
let captured: Captured = { actions: null, state: null };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}
async function mount(mods: LocalMod[]): Promise<void> {
  captured = { actions: null, state: null };
  mocks.loadAllMods.mockResolvedValue(mods);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(
      AppStoreProvider,
      null,
      React.createElement(Probe),
      React.createElement(FileManagerPage, { onGoPack: vi.fn() }),
    ));
  });
}
function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

beforeEach(() => { vi.clearAllMocks(); mocks.loadAllMods.mockResolvedValue([]); });
afterEach(async () => {
  if (root) { await act(async () => { root!.unmount(); }); }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

describe('QA 独立复核 · v60/BugFix 方案有效性', () => {
  it('[QA-P0] 跨导航后残留的旧勾选应自动清除（否则移动把当前不可见项卷入）', async () => {
    const mods = [
      makeMod('m1', { name: '功能模组', sourcePath: '功能/', fileTree: [dir('d-gn', '功能内容', [file('f-gn', 'a.txt')])] }),
      makeMod('m2', { name: '美化模组', sourcePath: '美化/', fileTree: [dir('d-bt', '美化内容', [file('f-bt', 'b.txt')])] }),
    ];
    await mount(mods);
    expect(captured.state!.fmNav.view).toBe('archive');
    expect(byLabel('文件夹行 功能')).toBeTruthy();
    expect(byLabel('文件夹行 美化')).toBeTruthy();

    const staleKey = '__archive__::功能';
    // 用户在"功能"合成目录层勾选（模拟旧勾选）
    await act(async () => { captured.actions!.setFMSelection([staleKey], true); });
    expect(captured.state!.fmSelectedNodeKeys).toContain(staleKey);

    // 用户导航到"美化"层：界面上再也看不到"功能"合成目录
    await act(async () => {
      captured.actions!.fmNavigate([{ modId: '__archive__', nodeId: '美化' }]);
    });
    await act(async () => { await Promise.resolve(); });
    expect(byLabel('文件夹行 美化内容')).toBeTruthy();

    // 正确行为：导航后，用户当前不可见的旧勾选必须被清除；
    // 否则 handleMoveSelected 遍历全部 selectedRefs，会把"功能"内容一起移走。
    expect(captured.state!.fmSelectedNodeKeys).not.toContain(staleKey);
  });

  it('[QA-P0] 自愈判定口径只校验存在性：导航后仍存在的归档 ref 被判为有效', () => {
    const mods = [makeMod('m1', { sourcePath: '功能/', fileTree: [dir('d-gn', '功能内容', [file('f-gn', 'a.txt')])] })];
    const index = buildArchiveIndex(mods);
    const ref = archiveRef('功能');
    // 归档索引与当前导航 path 无关，旧 ref 永远"存在"，self-heal 无法识别为 stale。
    expect(resolveArchiveOpRefs(index, mods, ref).invalid).toBe(false);
    expect(pruneStaleSelectionKeys([refToKey(ref)], mods, index)).toEqual([]);
  });

  it('[QA-P1] 真实节点旧勾选不触发任何二次确认，将被静默卷入移动', () => {
    const mods = [makeMod('m1', { sourcePath: '功能/', fileTree: [dir('d-gn', '功能内容', [file('f-gn', 'a.txt')])] })];
    const index = buildArchiveIndex(mods);
    // 二次确认仅对"跨模组合成目录"生效；真实节点残留勾选零提示。
    expect(describeArchiveOpScope(['m1::d-gn'], mods, index)).toEqual([]);
    expect(describeArchiveOpScope(['__archive__::功能'], mods, index)).toEqual([]);
  });

  it('[QA-P2] 删除修复正向：跨模组合成目录展开为真实节点，能真正删掉', () => {
    const mods = [
      makeMod('A', { sourcePath: 'Mods/美化/甲', fileTree: [dir('dA', '甲内容', [file('fA', 'a.txt')])] }),
      makeMod('B', { sourcePath: 'Mods/美化/乙', fileTree: [dir('dB', '乙内容', [file('fB', 'b.txt')])] }),
    ];
    const index = buildArchiveIndex(mods);
    const result = classifyDeleteTargets([refToKey(archiveRef('Mods/美化'))], mods, index);
    expect(result.nodeRefs.map((r) => `${r.modId}::${r.nodeId}`).sort()).toEqual(['A::dA', 'B::dB']);
    expect(result.skipped).toBe(0);
  });

  it('[QA-P2] 删除修复反向：确实失效项带可读原因且可被精准剔除', () => {
    const mods = [makeMod('A', { sourcePath: 'Mods/美化/甲', fileTree: [] })];
    const index = buildArchiveIndex(mods);
    const key = refToKey(archiveRef('Mods/美化'));
    const result = classifyDeleteTargets([key], mods, index);
    expect(result.skipped).toBe(1);
    expect(result.skippedDetails?.[0]).toMatch(/已不存在|已失效/);
    expect(pruneStaleSelectionKeys([key], mods, index)).toEqual([key]);
  });
});
