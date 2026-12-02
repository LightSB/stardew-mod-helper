// @vitest-environment jsdom
/** v16/R2：skipped 数据增强、lastParseIssues 会话态、上传编排与 toast 引导文案。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { createWorkspaceInitialState, workspaceReducer } from '../src/hooks/workspaceReducer';
import { parseModsZip } from '../src/services/zipService';
import type { AppState } from '../src/types/domain';
import type { LocalMod, SkippedItem } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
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
}));

vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));

/** 生成一个含 1 个坏 manifest slice 的 zip（另可带 1 个好模组）。 */
async function zipWithBadManifest(
  fileName: string,
  options: { includeGood?: boolean } = {},
): Promise<File> {
  const zip = new JSZip();
  if (options.includeGood === true) {
    zip.file(
      'Mods/GoodMod/manifest.json',
      JSON.stringify({ name: 'Good Mod', author: 'A', version: '1.0.0', uniqueId: 'good.mod' }),
    );
    zip.file('Mods/GoodMod/content.txt', 'ok');
  }
  zip.file('Mods/BadMod/manifest.json', '{ this is not valid json');
  zip.file('Mods/BadMod/content.txt', 'bad');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], fileName, { type: 'application/zip' });
}

describe('v16/R2-a · skipped 数据增强（仅 slice 失败带路径）', () => {
  it('单 slice manifest JSON 解析失败：skipped 含末级名、原因、folderPath 与完整 path', async () => {
    const file = await zipWithBadManifest('mods.zip', { includeGood: true });
    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.mods).toHaveLength(1);
    expect(outcome.mods[0].name).toBe('Good Mod');
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0]).toMatchObject({
      name: 'BadMod',
      folderPath: 'Mods/BadMod',
      path: 'Mods/BadMod/manifest.json',
    });
    expect(outcome.skipped[0].reason.length).toBeGreaterThan(0);
  });

  it('【v44 更新】整包级失败（空包 / 损坏 zip）无 folderPath 与 path；无 manifest 改作普通文件夹可见', async () => {
    const empty = new JSZip();
    const emptyBytes = await empty.generateAsync({ type: 'uint8array' });
    for (const file of [
      new File([emptyBytes as BlobPart], 'empty.zip', { type: 'application/zip' }),
      new File([new Uint8Array([1, 2, 3]) as BlobPart], 'broken.zip', { type: 'application/zip' }),
    ]) {
      const outcome = await parseModsZip(file, 'single-zip');
      expect(outcome.skipped).toHaveLength(1);
      expect(outcome.skipped[0].name).toBe(file.name);
      expect(outcome.skipped[0].folderPath).toBeUndefined();
      expect(outcome.skipped[0].path).toBeUndefined();
    }

    const noManifest = new JSZip();
    noManifest.file('readme.txt', 'nothing here');
    const noManifestBytes = await noManifest.generateAsync({ type: 'uint8array' });
    const plain = await parseModsZip(
      new File([noManifestBytes as BlobPart], 'no-manifest.zip', { type: 'application/zip' }),
      'single-zip',
    );
    expect(plain.skipped).toEqual([]);
    expect(plain.mods).toHaveLength(1);
    expect(plain.mods[0]).toMatchObject({ isPlainFolder: true, displayName: 'no-manifest.zip', sourcePath: '__root__/' });
  });
});

describe('v16/R2-b · lastParseIssues 会话态（reducer）', () => {
  it('初值为 [] 且保持初始态精确 15 键（v4/v15 精确键集断言不变），写入/清空/水合重置', () => {
    const initial = createWorkspaceInitialState();
    expect(initial.lastParseIssues).toEqual([]);
    expect(Object.keys(initial)).toHaveLength(12);
    expect(Object.prototype.propertyIsEnumerable.call(initial, 'lastParseIssues')).toBe(false);

    const issues: SkippedItem[] = [
      { name: 'BadMod', reason: 'JSON Parse error', folderPath: 'Mods/BadMod', path: 'Mods/BadMod/manifest.json' },
      { name: 'broken.zip', reason: '无法解压' },
    ];
    const appLike = { ...initial, lastParseIssues: [] as SkippedItem[] } as unknown as AppState;
    let state = workspaceReducer(appLike, { type: 'SET_LAST_PARSE_ISSUES', issues });
    expect(state.lastParseIssues).toEqual(issues);
    state = workspaceReducer(state, { type: 'SET_LAST_PARSE_ISSUES', issues: [] });
    expect(state.lastParseIssues).toEqual([]);

    state = workspaceReducer(state, { type: 'SET_LAST_PARSE_ISSUES', issues });
    state = workspaceReducer(state, { type: 'HYDRATE_LIBRARY', mods: [], meta: {} });
    expect(state.lastParseIssues).toEqual([]);
  });

  it('SET_LAST_PARSE_ISSUES 不影响勾选与模组等既有字段', () => {
    const base = { ...createWorkspaceInitialState(), lastParseIssues: [] as SkippedItem[], selectedPackIds: ['x'] } as unknown as AppState;
    const next = workspaceReducer(base, {
      type: 'SET_LAST_PARSE_ISSUES',
      issues: [{ name: 'm', reason: 'r' }],
    });
    expect(next.selectedPackIds).toEqual(['x']);
    expect(next.localMods).toEqual([]);
    expect(next).not.toBe(base);
  });
});

/* ===================== 上传编排 / toast 集成 ===================== */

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

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

async function mount(): Promise<Mounted> {
  probe = null;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(AppStoreProvider, null, React.createElement(Probe)));
  });
  await act(async () => {
    await Promise.resolve();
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

describe('v16/R2-b/d · 上传编排：清空、写入、toast 引导、手动关闭', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploadFolderZip：有 skipped → 写 lastParseIssues + 引导文案 toast；clearParseIssues 清空', async () => {
    const mounted = await mount();
    const file = await zipWithBadManifest('mods.zip');
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    const { state, actions } = current();
    expect(state.lastParseIssues).toHaveLength(1);
    expect(state.lastParseIssues[0]).toMatchObject({
      name: 'BadMod', folderPath: 'Mods/BadMod', path: 'Mods/BadMod/manifest.json',
    });
    expect(mocks.pushToast).toHaveBeenCalledWith(
      '1 个文件无法解析，详情见上传区下方',
      'error',
    );
    // 会话态零持久化：从不以 lastParseIssues 为键写存储。
    expect(mocks.saveMeta.mock.calls.every(([key]) => key !== 'lastParseIssues')).toBe(true);

    await act(async () => {
      actions.clearParseIssues();
    });
    expect(current().state.lastParseIssues).toEqual([]);
    await unmount(mounted);
  });

  it('连续两次上传：第二次开始时清空旧清单，完成后只剩第二次的失败项', async () => {
    const mounted = await mount();
    const first = await zipWithBadManifest('first.zip');
    await act(async () => {
      await current().actions.uploadFolderZip(first);
    });
    expect(current().state.lastParseIssues[0].name).toBe('BadMod');

    const second = new JSZip();
    second.file('Mods/OtherBad/manifest.json', 'not-json');
    const bytes = await second.generateAsync({ type: 'uint8array' });
    const secondFile = new File([bytes as BlobPart], 'second.zip', { type: 'application/zip' });
    await act(async () => {
      await current().actions.uploadSingleZips([secondFile]);
    });
    expect(current().state.lastParseIssues).toHaveLength(1);
    expect(current().state.lastParseIssues[0]).toMatchObject({
      name: 'OtherBad',
      folderPath: 'Mods/OtherBad',
      path: 'Mods/OtherBad/manifest.json',
    });
    expect(mocks.pushToast).toHaveBeenCalledWith(
      '1 个文件无法解析，详情见上传区下方',
      'error',
    );
    await unmount(mounted);
  });

  it('0 失败上传：不写失败清单、不弹失败 toast；成功入库与进度正常', async () => {
    const mounted = await mount();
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
    expect(current().state.lastParseIssues).toEqual([]);
    expect(current().state.uploadProgress?.phase).toBe('done');
    expect(current().state.uploadProgress?.resultText).toBe('1 个模组与文件夹');
    // 【v58/Q5】导入改为一次 saveMods 单事务。
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect(mocks.pushToast.mock.calls.some(([message]) => String(message).includes('无法解析'))).toBe(false);
    await unmount(mounted);
  });

  it('多个 single-zip 导入完成：resultText 汇总为实际模组数', async () => {
    const mounted = await mount();
    const files: File[] = [];
    for (const name of ['Alpha', 'Beta']) {
      const zip = new JSZip();
      zip.file(
        `${name}/manifest.json`,
        JSON.stringify({ name, author: 'A', version: '1.0.0', uniqueId: name.toLowerCase() }),
      );
      const bytes = await zip.generateAsync({ type: 'uint8array' });
      files.push(new File([bytes as BlobPart], `${name}.zip`, { type: 'application/zip' }));
    }
    await act(async () => {
      await current().actions.uploadSingleZips(files);
    });
    expect(current().state.uploadProgress?.phase).toBe('done');
    expect(current().state.uploadProgress?.resultText).toBe('2 个模组与文件夹');
    await unmount(mounted);
  });
});
