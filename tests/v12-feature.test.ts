// @vitest-environment jsdom
/**
 * v12 增量功能测试（DESIGN-v12 §7）：纯函数基座 + 统一写入口 + 批量后缀 state 层。
 * 组件/DOM 部分见 tests/v12-feature-ui.test.ts（useAppState 需要独立 mock 作用域）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import type { AppState } from '../src/types/domain';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import { parseManifestText, patchManifestName } from '../src/services/zipService';
import type { BatchSuffixSummary, FSTreeNode, LocalMod } from '../src/types/workspace';
import { formatModFullPath } from '../src/utils/format';
import { findNode, isImageFile, readBlobText, writeTextToNode } from '../src/utils/fsTree';
import { normalizeLocalMod } from '../src/utils/normalizeLocalMod';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  openDB: vi.fn(async () => ({})),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
  openDB: () => mocks.openDB(),
}));

afterEach(() => {
  document.body.innerHTML = '';
});

/* ============================================================ T1 纯函数 */

describe('R1 · formatModFullPath 完整路径', () => {
  it('P1-1 groupPath + rootFolder → 完整 zip 相对路径', () => {
    expect(formatModFullPath({
      groupPath: 'Mods',
      rootFolder: '[AT] Junimo Sprinklers祝尼魔洒水器-144322',
      })).toBe('Mods/[AT] Junimo Sprinklers祝尼魔洒水器-144322');
  });


});

describe('R2 · fsTree 纯函数', () => {
  const file = (id: string, text: string, mime = 'application/json'): FSTreeNode => {
    const blob = new Blob([text], { type: mime });
    return { nodeId: id, name: `${id}.json`, kind: 'file', children: [], data: blob, size: blob.size, mime };
  };

  it('P2-1 writeTextToNode 写回新 Blob、重算 size、不改入参、未命中返回原引用', async () => {
    const target = file('target', '{}');
    const sibling = file('sibling', '{"a":1}');
    const dir: FSTreeNode = {
      nodeId: 'dir', name: 'dir', kind: 'dir', children: [target], size: 0,
    };
    const tree = [dir, sibling];
    const originalBlob = target.data;
    const nextText = '{"Name":"新名称","Long":"' + 'x'.repeat(500) + '"}';
    const next = writeTextToNode(tree, 'target', new Blob([nextText], { type: 'application/json' }));

    expect(next).not.toBe(tree);
    expect(next[0]).not.toBe(dir);
    expect(next[0].children[0]).not.toBe(target);
    expect(target.data).toBe(originalBlob);
    expect(dir.children[0].data).toBe(originalBlob);
    expect(next[0].children[0].size).toBe(new Blob([nextText]).size);
    expect(await readBlobText(next[0].children[0].data!)).toBe(nextText);
    expect(writeTextToNode(tree, 'missing', new Blob(['x']))).toBe(tree);
  });

  it('P2-2 isImageFile 扩展名 + mime 双判；bmp/svg/xnb 不在本期范围', () => {
    for (const name of ['a.png', 'A.PNG', 'b.jpg', 'c.jpeg', 'd.gif', 'e.webp']) {
      expect(isImageFile(name), name).toBe(true);
    }
    expect(isImageFile('no-extension', 'image/png')).toBe(true);
    expect(isImageFile('a.bin', 'IMAGE/JPEG; charset=binary')).toBe(true);
    expect(isImageFile('a.bmp', 'image/bmp')).toBe(false);
    expect(isImageFile('a.svg', 'image/svg+xml')).toBe(false);
    expect(isImageFile('a.xnb', 'application/octet-stream')).toBe(false);
  });
});

describe('R2/R4 · manifest 文本解析与 Name 改写', () => {
  it('P3-1 parseManifestText：坏 JSON / 数组 / null / 标量均为失败', () => {
    expect(parseManifestText('{ bad')).toEqual({ ok: false, reason: 'INVALID_JSON' });
    expect(parseManifestText('[]')).toEqual({ ok: false, reason: 'NOT_JSON_OBJECT' });
    expect(parseManifestText('null')).toEqual({ ok: false, reason: 'NOT_JSON_OBJECT' });
    expect(parseManifestText('42')).toEqual({ ok: false, reason: 'NOT_JSON_OBJECT' });
  });

  it('P3-2 合法对象保留未知键、大小写不敏感解析', () => {
    const parsed = parseManifestText(JSON.stringify({
      name: 'Mod', author: 'Who', version: '1.2', description: 'D',
      updatekeys: ['Nexus:1'], uniqueid: 'u', CustomKey: { keep: true },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.manifest).toEqual({
      Name: 'Mod', Author: 'Who', Version: '1.2', Description: 'D',
      UpdateKeys: ['Nexus:1'], UniqueID: 'u',
    });
  });

  it('P3-3 patchManifestName 兼容小写 name，未知键完整保留；无 name 时补 Name', () => {
    const original = '{"name":"Old","CustomKey":{"keep":true},"Version":"1.0"}';
    const patched = JSON.parse(patchManifestName(original, '新名称')) as Record<string, unknown>;
    expect(patched.name).toBe('新名称');
    expect(patched.CustomKey).toEqual({ keep: true });
    expect(patched.Version).toBe('1.0');
    expect(patched.Name).toBeUndefined();

    const added = JSON.parse(patchManifestName('{"Custom":1}', 'X')) as Record<string, unknown>;
    expect(added).toEqual({ Custom: 1, Name: 'X' });
    expect(() => patchManifestName('[]', 'X')).toThrow();
  });

  it('P3-4 normalizeLocalMod 透传 originalName，旧记录缺字段保持 undefined', () => {
    const normalized = normalizeLocalMod({ originalName: '原名', name: '现名' });
    expect(normalized.originalName).toBe('原名');
    expect(normalizeLocalMod({ name: '现名' }).originalName).toBeUndefined();
  });
});

/* ================================ QA 补强：静态不变量（统一入口唯一性） */

const SRC_ROOT = join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

function sourceText(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), 'utf-8');
}

describe('v12 静态不变量 · 统一入口唯一性', () => {
  it('S1 全仓仅 writeManifest 改写 manifest Blob；组件层无第二条 save/dispatch/树写路径', () => {
    const writeCalls = sourceFiles(SRC_ROOT).flatMap((file) => {
      const text = readFileSync(file, 'utf-8');
      const calls = (text.match(/\bwriteTextToNode\(/g) ?? []).length;
      const definitions = (text.match(/function\s+writeTextToNode\(/g) ?? []).length;
      return calls - definitions > 0 ? [{ file: join(file), count: calls - definitions }] : [];
    });
    // v17：同一文件新增独立的通用文本写入口 writeTextFile（与 writeManifest 并存、互不干扰），
    // 故此处为 2 个合法调用点；v17 静态用例逐函数核对各自的 1 次调用，覆盖未弱化。
    expect(writeCalls).toEqual([
      { file: join(SRC_ROOT, 'hooks/useAppState.tsx'), count: 2 },
    ]);

    for (const file of sourceFiles(join(SRC_ROOT, 'components'))) {
      const text = readFileSync(file, 'utf-8');
      expect(text, file).not.toMatch(/\bsaveMod\(/);
      expect(text, file).not.toMatch(/REPLACE_LOCAL_MOD/);
      expect(text, file).not.toMatch(/\bwriteTextToNode\(/);
    }
  });


  it('S3 writeManifest 先 await saveMod 后 dispatch，且五类 reason 均有出口', () => {
    const stateSource = sourceText('src/hooks/useAppState.tsx');
    const start = stateSource.indexOf('const writeManifest = useCallback(');
    const end = stateSource.indexOf('const appendNameSuffixToAll = useCallback(', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = stateSource.slice(start, end);

    const saveAt = body.indexOf('await dbService.saveMod(nextMod)');
    const dispatchAt = body.indexOf("dispatch({ type: 'REPLACE_LOCAL_MOD'");
    expect(saveAt).toBeGreaterThan(-1);
    expect(dispatchAt).toBeGreaterThan(saveAt);
    for (const reason of [
      'MOD_NOT_FOUND', 'MANIFEST_NODE_NOT_FOUND', 'INVALID_JSON', 'NOT_JSON_OBJECT', 'SAVE_FAILED',
    ]) {
      expect(body, reason).toContain(reason);
    }
    expect(body).not.toContain('pushToast');
  });
});

/* ==================================================== T2 真实 hook 测试 */

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
  toasts: string[];
}

let captured: Captured = { actions: null, state: null, toasts: [] };

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

/** 记录统一入口是否误弹 toast（DESIGN §6-6：入口只返回结构化结果）。 */
function ToastProbe(): null {
  const { toasts } = useToast();
  captured.toasts = toasts.map((item) => item.message);
  return null;
}

function manifestNode(text: string): FSTreeNode {
  const blob = new Blob([text], { type: 'application/json' });
  return {
    nodeId: 'manifest-1', name: 'manifest.json', kind: 'file', children: [],
    data: blob, size: blob.size, mime: 'application/json',
  };
}

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  const baseText = JSON.stringify({
    Name: 'Old Mod', Author: 'Author', Version: '1.0.0', Description: 'old',
    UpdateKeys: ['Nexus:2400'], UniqueID: 'old.mod', CustomKey: 'keep-me',
  });
  const fileTree = overrides.fileTree ?? [manifestNode(baseText)];
  return {
    id: `mod-${Math.random().toString(36).slice(2)}`,
    name: 'Old Mod',
    author: 'Author',
    version: '1.0.0',
    description: 'old',
    manifest: null,
    updateKeys: ['Nexus:2400'],
    nexusModIds: [2400],
    fileTree,
    fileCount: 1,
    totalSize: fileTree[0]?.size ?? 0,
    rootFolder: 'CP',
    source: 'folder-zip',
    uniqueId: 'old.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: '2024-01-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z',
    groupPath: 'Mods',
    note: 'old note',
    degraded: true,
    ...overrides,
  };
}

async function mountProvider(mods: LocalMod[]): Promise<{ container: HTMLDivElement; root: Root }> {
  captured = { actions: null, state: null, toasts: [] };
  mocks.loadAllMods.mockResolvedValue(mods);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppStoreProvider,
          null,
          React.createElement(Probe),
          React.createElement(ToastProbe),
        ),
      ),
    );
  });
  return { container, root };
}

async function unmountProvider(mounted: { root: Root }): Promise<void> {
  await act(async () => { mounted.root.unmount(); });
}

async function callWrite(
  modId: string,
  nodeId: string,
  text: string,
): Promise<Awaited<ReturnType<AppActions['writeManifest']>>> {
  let result!: Awaited<ReturnType<AppActions['writeManifest']>>;
  await act(async () => {
    result = await captured.actions!.writeManifest(modId, nodeId, text);
  });
  return result;
}

beforeEach(() => {
  mocks.saveMod.mockReset();
  mocks.saveMod.mockResolvedValue(undefined);
  mocks.loadAllMods.mockReset();
  mocks.loadAllMods.mockResolvedValue([]);
  mocks.saveMeta.mockReset();
  mocks.saveMeta.mockResolvedValue(undefined);
  mocks.loadMeta.mockReset();
  mocks.loadMeta.mockResolvedValue(undefined);
});

describe('writeManifest · 统一写入口', () => {

  it('U1-2 originalName O1–O3：首次存原名、再次保留、还原清空', async () => {
    const mod = makeMod();
    const mounted = await mountProvider([mod]);
    const patchName = async (name: string): Promise<void> => {
      const current = captured.state!.localMods[0];
      const node = findNode(current.fileTree, 'manifest-1')!;
      const text = patchManifestName(await readBlobText(node.data!), name);
      const result = await callWrite(current.id, 'manifest-1', text);
      expect(result.ok).toBe(true);
    };

    await patchName('译文 A');
    expect(captured.state!.localMods[0].originalName).toBe('Old Mod');
    await patchName('译文 B');
    expect(captured.state!.localMods[0].originalName).toBe('Old Mod');
    await patchName('Old Mod');
    expect(captured.state!.localMods[0].originalName).toBeUndefined();
    expect(captured.state!.localMods[0].manifest?.Name).toBe('Old Mod');
    await unmountProvider(mounted);
  });

  it('U1-3 五类失败均不 dispatch、不落库（SAVE_FAILED 只在落库阶段失败）', async () => {
    const mod = makeMod();
    const oldText = await readBlobText(findNode(mod.fileTree, 'manifest-1')!.data!);
    const mounted = await mountProvider([mod]);
    const unchanged = (): void => {
      expect(captured.state!.localMods[0]).toBe(captured.state!.localMods[0]);
      expect(captured.state!.localMods[0].name).toBe('Old Mod');
      expect(captured.state!.localMods[0].fileTree).toBe(mod.fileTree);
    };

    const cases: Array<{
      label: string; modId: string; nodeId: string; text: string;
      reason: string; message: string; saves: number;
    }> = [
      { label: 'MOD_NOT_FOUND', modId: 'missing', nodeId: 'manifest-1', text: '{}', reason: 'MOD_NOT_FOUND', message: '未找到该模组', saves: 0 },
      { label: 'MANIFEST_NODE_NOT_FOUND', modId: mod.id, nodeId: 'missing', text: '{}', reason: 'MANIFEST_NODE_NOT_FOUND', message: '未找到 manifest.json 文件', saves: 0 },
      { label: 'INVALID_JSON', modId: mod.id, nodeId: 'manifest-1', text: '{broken', reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试', saves: 0 },
      { label: 'NOT_JSON_OBJECT', modId: mod.id, nodeId: 'manifest-1', text: '[]', reason: 'NOT_JSON_OBJECT', message: 'manifest.json 必须是 JSON 对象', saves: 0 },
    ];
    for (const testCase of cases) {
      mocks.saveMod.mockClear();
      const result = await callWrite(testCase.modId, testCase.nodeId, testCase.text);
      expect(result.ok, testCase.label).toBe(false);
      if (result.ok) continue;
      expect(result.reason).toBe(testCase.reason);
      expect(result.message).toBe(testCase.message);
      expect(mocks.saveMod).toHaveBeenCalledTimes(testCase.saves);
      unchanged();
      expect(await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'manifest-1')!.data!)).toBe(oldText);
    }

    mocks.saveMod.mockClear();
    mocks.saveMod.mockRejectedValueOnce(new Error('idb down'));
    const failed = await callWrite(mod.id, 'manifest-1', '{"Name":"应该回滚"}');
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.reason).toBe('SAVE_FAILED');
      expect(failed.message).toBe('本地保存失败，刷新后可能丢失');
    }
    unchanged();
    expect(await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'manifest-1')!.data!)).toBe(oldText);
    await unmountProvider(mounted);
  });
});

async function callAppend(suffix: string): Promise<BatchSuffixSummary> {
  let result!: BatchSuffixSummary;
  await act(async () => {
    result = await captured.actions!.appendNameSuffixToAll(suffix);
  });
  return result;
}

describe('appendNameSuffixToAll · 批量后缀', () => {
  it('B1-1 空/纯空白输入零写入，返回全 0', async () => {
    const mounted = await mountProvider([makeMod()]);
    for (const input of ['', '   \t ']) {
      expect(await callAppend(input)).toEqual({ total: 1, updated: 0, skipped: 0, failed: 0 });
    }
    expect(mocks.saveMod).not.toHaveBeenCalled();
    await unmountProvider(mounted);
  });

  it('B1-2 全库范围、trim、1 个半角空格、幂等跳过、重复执行不叠加', async () => {
    const alpha = makeMod({ id: 'alpha', name: 'Alpha' });
    const beta = makeMod({ id: 'beta', name: 'Beta 汉化版' });
    const mounted = await mountProvider([alpha, beta]);

    let summary = await callAppend('  汉化版  ');
    expect(summary).toEqual({ total: 2, updated: 1, skipped: 1, failed: 0 });
    expect(captured.state!.localMods.find((mod) => mod.id === 'alpha')?.name).toBe('Alpha 汉化版');
    expect(captured.state!.localMods.find((mod) => mod.id === 'beta')?.name).toBe('Beta 汉化版');

    mocks.saveMod.mockClear();
    summary = await callAppend('汉化版');
    expect(summary).toEqual({ total: 2, updated: 0, skipped: 2, failed: 0 });
    expect(mocks.saveMod).not.toHaveBeenCalled();
    await unmountProvider(mounted);
  });

  it('B1-3 单模组失败隔离：缺 manifest / JSON 非法只计失败，其余继续', async () => {
    const good = makeMod({ id: 'good', name: 'Good' });
    const noManifest = makeMod({ id: 'no-manifest', name: 'No Manifest', fileTree: [] });
    const brokenBlob = new Blob(['{bad json'], { type: 'application/json' });
    const badJson = makeMod({
      id: 'bad-json',
      name: 'Bad Json',
      fileTree: [{
        nodeId: 'manifest-broken', name: 'manifest.json', kind: 'file', children: [],
        data: brokenBlob, size: brokenBlob.size, mime: 'application/json',
      }],
    });
    const mounted = await mountProvider([good, noManifest, badJson]);

    const summary = await callAppend('汉化版');
    expect(summary).toEqual({ total: 3, updated: 1, skipped: 0, failed: 2 });
    expect(captured.state!.localMods.find((mod) => mod.id === 'good')?.name).toBe('Good 汉化版');
    expect(captured.state!.localMods.find((mod) => mod.id === 'no-manifest')?.name).toBe('No Manifest');
    expect(captured.state!.localMods.find((mod) => mod.id === 'bad-json')?.name).toBe('Bad Json');
    await unmountProvider(mounted);
  });
});

/* =============================== QA 补强：写入顺序 / 失败零变更 / 原文规则 */

describe('writeManifest · QA 补强边界', () => {
  it('U2-1 saveMod 调用时内存态仍是旧模组；落库成功后才 dispatch 更新', async () => {
    const mod = makeMod();
    const mounted = await mountProvider([mod]);
    const before = captured.state!.localMods[0];
    let stateAtSave: LocalMod | null = null;

    mocks.saveMod.mockImplementationOnce(async (saved: unknown) => {
      const savedMod = saved as LocalMod;
      stateAtSave = captured.state!.localMods[0];
      expect(savedMod.name).toBe('新名称');
      expect(savedMod.fileTree).not.toBe(before.fileTree);
    });

    const result = await callWrite(mod.id, 'manifest-1', JSON.stringify({ Name: '新名称' }));
    expect(result.ok).toBe(true);
    expect(stateAtSave).toBe(before);
    expect(captured.state!.localMods[0]).not.toBe(before);
    expect(captured.state!.localMods[0].name).toBe('新名称');
    expect(mocks.saveMod).toHaveBeenCalledTimes(1);
    await unmountProvider(mounted);
  });

  it('U2-2 五类失败全字段与 Blob 零变更；入口不 toast；SAVE_FAILED 仅一次落库尝试', async () => {
    const mod = makeMod({ originalName: undefined });
    const mounted = await mountProvider([mod]);
    const before = captured.state!.localMods[0];
    const fields = [
      'name', 'author', 'version', 'description', 'manifest', 'updateKeys', 'nexusModIds',
      'uniqueId', 'fileTree', 'fileCount', 'totalSize', 'groupPath', 'rootFolder',
      'lastCheckedAt', 'updateStatus', 'updateInfo', 'checkError', 'note', 'degraded', 'originalName',
    ] as const;
    const snapshot = fields.map((key) => before[key]);
    const oldText = await readBlobText(findNode(before.fileTree, 'manifest-1')!.data!);
    const assertUnchanged = (label: string): void => {
      const after = captured.state!.localMods[0];
      expect(after, label).toBe(before);
      expect(fields.map((key) => after[key]), label).toEqual(snapshot);
      expect(
        findNode(after.fileTree, 'manifest-1')!.data,
        `${label} Blob 引用`,
      ).toBe(findNode(before.fileTree, 'manifest-1')!.data);
    };

    const cases = [
      { label: 'MOD_NOT_FOUND', modId: 'missing', nodeId: 'manifest-1', text: '{"Name":"X"}', reason: 'MOD_NOT_FOUND' },
      { label: 'MANIFEST_NODE_NOT_FOUND', modId: mod.id, nodeId: 'nope', text: '{"Name":"X"}', reason: 'MANIFEST_NODE_NOT_FOUND' },
      { label: 'INVALID_JSON', modId: mod.id, nodeId: 'manifest-1', text: '{ bad', reason: 'INVALID_JSON' },
      { label: 'NOT_JSON_OBJECT []', modId: mod.id, nodeId: 'manifest-1', text: '[]', reason: 'NOT_JSON_OBJECT' },
      { label: 'NOT_JSON_OBJECT null', modId: mod.id, nodeId: 'manifest-1', text: 'null', reason: 'NOT_JSON_OBJECT' },
    ] as const;
    for (const testCase of cases) {
      mocks.saveMod.mockClear();
      const result = await callWrite(testCase.modId, testCase.nodeId, testCase.text);
      expect(result.ok, testCase.label).toBe(false);
      if (!result.ok) {
        expect(result.reason, testCase.label).toBe(testCase.reason);
      }
      expect(mocks.saveMod, testCase.label).not.toHaveBeenCalled();
      assertUnchanged(testCase.label);
      expect(await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'manifest-1')!.data!)).toBe(oldText);
    }

    mocks.saveMod.mockClear();
    mocks.saveMod.mockRejectedValueOnce(new Error('idb down'));
    const failed = await callWrite(mod.id, 'manifest-1', '{"Name":"应该回滚"}');
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.reason).toBe('SAVE_FAILED');
      expect(failed.message).toBe('本地保存失败，刷新后可能丢失');
    }
    expect(mocks.saveMod).toHaveBeenCalledTimes(1);
    assertUnchanged('SAVE_FAILED');
    expect(await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'manifest-1')!.data!)).toBe(oldText);
    expect(captured.toasts).toEqual([]);
    await unmountProvider(mounted);
  });

  it('U2-3 manifest 全文 >2000 字符完整写回 Blob，字段与派生 ID 同步', async () => {
    const mod = makeMod();
    const mounted = await mountProvider([mod]);
    const longText = JSON.stringify({
      Name: '长文本模组', Author: 'QA', Version: '9.9.9',
      UpdateKeys: ['Nexus:777'], UniqueID: 'qa.long', Padding: 'x'.repeat(5000),
    });
    expect(longText.length).toBeGreaterThan(2000);

    const result = await callWrite(mod.id, 'manifest-1', longText);
    expect(result.ok).toBe(true);
    const saved = mocks.saveMod.mock.calls[0][0] as LocalMod;
    const node = findNode(saved.fileTree, 'manifest-1')!;
    expect(await readBlobText(node.data!)).toBe(longText);
    expect(node.size).toBe(new Blob([longText]).size);
    expect(saved.nexusModIds).toEqual([777]);
    expect(saved.version).toBe('9.9.9');
    expect((await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'manifest-1')!.data!))).toBe(longText);
    await unmountProvider(mounted);
  });
});

describe('appendNameSuffixToAll · QA 补强边界', () => {
  it('B2-1 O1/O3：首次后缀存原文，已有原文不清空；幂等跳过不再改原文', async () => {
    const alpha = makeMod({ id: 'alpha', name: 'Alpha' });
    const gamma = makeMod({ id: 'gamma', name: 'Gamma', originalName: 'Gamma 原始' });
    const mounted = await mountProvider([alpha, gamma]);

    expect(await callAppend('  汉化版  ')).toEqual({ total: 2, updated: 2, skipped: 0, failed: 0 });
    expect(captured.state!.localMods.find((mod) => mod.id === 'alpha')?.originalName).toBe('Alpha');
    expect(captured.state!.localMods.find((mod) => mod.id === 'gamma')?.originalName).toBe('Gamma 原始');
    expect(captured.state!.localMods.find((mod) => mod.id === 'alpha')?.name).toBe('Alpha 汉化版');

    mocks.saveMod.mockClear();
    expect(await callAppend('汉化版')).toEqual({ total: 2, updated: 0, skipped: 2, failed: 0 });
    expect(mocks.saveMod).not.toHaveBeenCalled();
    expect(captured.state!.localMods.find((mod) => mod.id === 'alpha')?.originalName).toBe('Alpha');
    expect(captured.state!.localMods.find((mod) => mod.id === 'gamma')?.originalName).toBe('Gamma 原始');
    expect(captured.state!.localMods.find((mod) => mod.id === 'alpha')?.name).toBe('Alpha 汉化版');
    await unmountProvider(mounted);
  });

  it('B2-2 单模组 saveMod 失败隔离：该模组全字段零变更，其余继续并正确汇总', async () => {
    const good = makeMod({ id: 'good', name: 'Good' });
    const bad = makeMod({ id: 'bad', name: 'Bad' });
    const skipped = makeMod({ id: 'skipped', name: 'Skipped 汉化版' });
    const badText = await readBlobText(findNode(bad.fileTree, 'manifest-1')!.data!);
    const mounted = await mountProvider([good, bad, skipped]);

    mocks.saveMod.mockImplementation(async (saved: unknown) => {
      if ((saved as LocalMod).id === 'bad') {
        throw new Error('idb down');
      }
    });
    expect(await callAppend('汉化版')).toEqual({ total: 3, updated: 1, skipped: 1, failed: 1 });

    const goodAfter = captured.state!.localMods.find((mod) => mod.id === 'good')!;
    const badAfter = captured.state!.localMods.find((mod) => mod.id === 'bad')!;
    expect(goodAfter.name).toBe('Good 汉化版');
    expect(goodAfter.originalName).toBe('Good');
    expect(badAfter.name).toBe('Bad');
    expect(badAfter.originalName).toBeUndefined();
    expect(badAfter.fileTree).toBe(bad.fileTree);
    expect(await readBlobText(findNode(badAfter.fileTree, 'manifest-1')!.data!)).toBe(badText);
    await unmountProvider(mounted);
  });
});
