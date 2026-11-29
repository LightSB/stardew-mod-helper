// @vitest-environment jsdom
/**
 * v17 增量测试：通用 JSON 文件直接编辑并落库。
 * 真实 useAppState + mock dbService 覆盖写入口；同一文件内直接渲染组件覆盖分流与弹窗。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import JsonEditDialog from '../src/components/workspace/JsonEditDialog';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod, WriteTextFileResult } from '../src/types/workspace';
import { findNode, readBlobText } from '../src/utils/fsTree';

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

/* ------------------------------------------------------------- 通用工具 */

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

function ToastProbe(): null {
  const { toasts } = useToast();
  captured.toasts = toasts.map((item) => item.message);
  return null;
}

function fileNode(id: string, name: string, text: string, mime = 'application/json'): FSTreeNode {
  const blob = new Blob([text], { type: mime });
  return { nodeId: id, name, kind: 'file', children: [], data: blob, size: blob.size, mime };
}

const MANIFEST_TEXT = JSON.stringify({
  Name: 'Old Mod', Author: 'Author', Version: '1.0.0', Description: 'old desc',
  UpdateKeys: ['Nexus:2400'], UniqueID: 'old.mod', CustomKey: 'keep-me',
});
const CONTENT_TEXT = JSON.stringify({
  Name: 'FROM_CONTENT_JSON', Version: '9.9', Patches: [{ Name: 'patch-1' }],
});

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  const fileTree = overrides.fileTree ?? [
    fileNode('manifest-1', 'manifest.json', MANIFEST_TEXT),
    fileNode('content-1', 'content.json', CONTENT_TEXT),
  ];
  return {
    id: 'v17-mod',
    name: 'Old Mod',
    author: 'Author',
    version: '1.0.0',
    description: 'old desc',
    manifest: {
      Name: 'Old Mod', Author: 'Author', Version: '1.0.0', Description: 'old desc',
      UpdateKeys: ['Nexus:2400'], UniqueID: 'old.mod',
    },
    updateKeys: ['Nexus:2400'],
    nexusModIds: [2400],
    fileTree,
    fileCount: fileTree.length,
    totalSize: fileTree.reduce((sum, node) => sum + node.size, 0),
    rootFolder: 'CP',
    source: 'folder-zip',
    uniqueId: 'old.mod',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: '2024-01-01T00:00:00Z',
    addedAt: '2024-01-01T00:00:00Z',
    groupPath: 'Mods',
    originalName: 'Origin Mod',
    note: 'old note',
    degraded: true,
    ...overrides,
  };
}

interface Mounted {
  container: HTMLDivElement;
  root: Root;
}

/** withExplorer=true 时把 FileTreeExplorer 挂进真实 Provider，验证端到端分流。 */
async function mountProvider(mods: LocalMod[], withExplorer = false): Promise<Mounted> {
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
          withExplorer ? React.createElement(FileTreeExplorer) : null,
        ),
      ),
    );
  });
  return { container, root };
}

async function unmountProvider(mounted: Mounted): Promise<void> {
  await act(async () => { mounted.root.unmount(); });
  mounted.container.remove();
}

async function callWriteText(
  modId: string,
  nodeId: string,
  text: string,
): Promise<WriteTextFileResult> {
  let result!: WriteTextFileResult;
  await act(async () => {
    result = await captured.actions!.writeTextFile(modId, nodeId, text);
  });
  return result;
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function change(element: Element, value: string): Promise<void> {
  const proto = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function byLabel(label: string): HTMLElement {
  // jsdom 的属性选择器对 aria-label 值大小写不敏感，这里手工精确匹配以支持 CONTENT.JSON。
  const element = Array.from(document.querySelectorAll('[aria-label]'))
    .find((item) => item.getAttribute('aria-label') === label);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function byTestId(testId: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  expect(element, `找不到 ${testId}`).not.toBeNull();
  return element as HTMLElement;
}

function dialog(): HTMLElement {
  const element = document.querySelector('[role="dialog"]');
  expect(element, '找不到弹窗').not.toBeNull();
  return element as HTMLElement;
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

afterEach(() => {
  document.body.innerHTML = '';
});

/* ======================================== T2 · writeTextFile 真实 hook */

describe('v17 · writeTextFile 通用文本写入口', () => {

  it('W1-2 合法 JSON 不强制对象：数组 / null / 标量都能原样写回', async () => {
    const mounted = await mountProvider([makeMod()]);
    for (const text of ['[1,2,3]', 'null', '42', '"text"']) {
      const result = await callWriteText('v17-mod', 'content-1', text);
      expect(result.ok, text).toBe(true);
      const current = captured.state!.localMods[0];
      expect(await readBlobText(findNode(current.fileTree, 'content-1')!.data!)).toBe(text);
    }
    expect(mocks.saveMod).toHaveBeenCalledTimes(4);
    expect(captured.state!.localMods[0].name).toBe('Old Mod');
    await unmountProvider(mounted);
  });

  it('W1-3 非法 JSON 返回 INVALID_JSON，不 dispatch、不落库、不 toast', async () => {
    const mounted = await mountProvider([makeMod()]);
    const before = captured.state!.localMods[0];
    const result = await callWriteText('v17-mod', 'content-1', '{ bad json');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('INVALID_JSON');
      expect(result.message).toBe('JSON 格式无效，请检查后重试');
    }
    expect(mocks.saveMod).not.toHaveBeenCalled();
    expect(captured.state!.localMods[0]).toBe(before);
    expect(await readBlobText(findNode(before.fileTree, 'content-1')!.data!)).toBe(CONTENT_TEXT);
    expect(captured.toasts).toEqual([]);
    await unmountProvider(mounted);
  });

  it('W1-4 MOD_NOT_FOUND / NODE_NOT_FOUND / SAVE_FAILED 三分支均不 dispatch', async () => {
    const mounted = await mountProvider([makeMod()]);
    const before = captured.state!.localMods[0];

    for (const testCase of [
      { label: 'MOD_NOT_FOUND', modId: 'missing', nodeId: 'content-1', reason: 'MOD_NOT_FOUND', message: '未找到该模组' },
      { label: 'NODE_NOT_FOUND', modId: 'v17-mod', nodeId: 'missing', reason: 'NODE_NOT_FOUND', message: '未找到该文件' },
    ]) {
      mocks.saveMod.mockClear();
      const result = await callWriteText(testCase.modId, testCase.nodeId, '{}');
      expect(result.ok, testCase.label).toBe(false);
      if (!result.ok) {
        expect(result.reason, testCase.label).toBe(testCase.reason);
        expect(result.message, testCase.label).toBe(testCase.message);
      }
      expect(mocks.saveMod, testCase.label).not.toHaveBeenCalled();
      expect(captured.state!.localMods[0]).toBe(before);
    }

    mocks.saveMod.mockClear();
    mocks.saveMod.mockRejectedValueOnce(new Error('idb down'));
    const failed = await callWriteText('v17-mod', 'content-1', '{"Name":"不应落地"}');
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.reason).toBe('SAVE_FAILED');
      expect(failed.message).toBe('本地保存失败，刷新后可能丢失');
    }
    expect(mocks.saveMod).toHaveBeenCalledTimes(1);
    expect(captured.state!.localMods[0]).toBe(before);
    expect(await readBlobText(findNode(before.fileTree, 'content-1')!.data!)).toBe(CONTENT_TEXT);
    await unmountProvider(mounted);
  });

  it('W1-5 先落库后 dispatch，>2000 字符全文完整写回且 saveMod 时内存态仍是旧值', async () => {
    const mounted = await mountProvider([makeMod()]);
    const before = captured.state!.localMods[0];
    const longText = JSON.stringify({ Patches: [{ Text: 'x'.repeat(5000) }] });
    expect(longText.length).toBeGreaterThan(2000);
    let stateAtSave: LocalMod | null = null;
    mocks.saveMod.mockImplementationOnce(async (saved: unknown) => {
      const savedMod = saved as LocalMod;
      stateAtSave = captured.state!.localMods[0];
      expect(savedMod.fileTree).not.toBe(before.fileTree);
      expect(savedMod.name).toBe('Old Mod');
    });

    const result = await callWriteText('v17-mod', 'content-1', longText);
    expect(result.ok).toBe(true);
    expect(stateAtSave).toBe(before);
    expect(captured.state!.localMods[0]).not.toBe(before);
    expect(await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'content-1')!.data!)).toBe(longText);
    await unmountProvider(mounted);
  });
});

/* ============================================ T2/T4 · 静态不变量与分流顺序 */

describe('v17 · 静态不变量', () => {
  const readSource = (relative: string): string =>
    readFileSync(join(process.cwd(), relative), 'utf8');


  it('S2 actions 对象与依赖数组两处都装配 writeTextFile（UI 不会拿到 undefined）', () => {
    const source = readSource('src/hooks/useAppState.tsx');
    expect(source.match(/\n      writeTextFile,\n/g) ?? []).toHaveLength(2);
    expect(source).toContain('writeTextFile(modId: string, nodeId: string, text: string): Promise<WriteTextFileResult>');
    expect(source).toContain('WriteTextFileResult,');
  });

  it('S3 FileTreeExplorer 分流顺序：manifest → 通用 json → 图片 → 其他文本', () => {
    const explorer = readSource('src/components/workspace/FileTreeExplorer.tsx');
    const manifestAt = explorer.indexOf('MANIFEST_BASENAME.test(node.name)');
    const jsonAt = explorer.indexOf('JSON_BASENAME(node.name)');
    const imageAt = explorer.indexOf('isImageFile(node.name');
    const textPreviewAt = explorer.indexOf('textPreview(blob');
    expect(manifestAt).toBeGreaterThan(-1);
    expect(jsonAt).toBeGreaterThan(manifestAt);
    expect(imageAt).toBeGreaterThan(jsonAt);
    expect(textPreviewAt).toBeGreaterThan(imageAt);
    expect(explorer).toContain("name.toLowerCase().endsWith('.json')");
    expect(explorer).toContain('actions.writeTextFile(mod.id, nodeId, text)');
    expect(explorer).toContain('setJsonEdit({ title: node.name, nodeId: node.nodeId, initialText, readError })');
  });
});

/* ============================================== T4 · FileTreeExplorer 分流 */

describe('v17 · JSON_BASENAME 四路分流', () => {
  it('D1 content.json / CONTENT.JSON 走通用编辑；manifest.json 仍走专用弹窗；图片与 .txt 分支不变', async () => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:img' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });

    const longText = JSON.stringify({ Name: 'Long Content', Padding: 'z'.repeat(3000) });
    const plainText = 'n'.repeat(2500);
    const mod = makeMod({
      fileTree: [
        fileNode('content-1', 'content.json', CONTENT_TEXT),
        fileNode('content-2', 'CONTENT.JSON', longText),
        fileNode('manifest-1', 'manifest.json', MANIFEST_TEXT),
        fileNode('img-1', 'sprite.png', 'png', 'image/png'),
        fileNode('txt-1', 'notes.txt', plainText, 'text/plain'),
      ],
    });
    const mounted = await mountProvider([mod], true);
    await act(async () => { captured.actions!.openFolder(mod.id); });

    for (const [name, text] of [
      ['content.json', CONTENT_TEXT],
      ['CONTENT.JSON', longText],
    ]) {
      await click(byLabel(`查看文件 ${name}`));
      expect(dialog().getAttribute('aria-label')).toBe(`编辑 ${name}`);
      const textarea = dialog().querySelector('[data-testid="json-textarea"]') as HTMLTextAreaElement;
      expect(textarea).not.toBeNull();
      expect(textarea.value).toBe(text);
      expect(textarea.value.length > 2000 || name === 'content.json').toBe(true);
      expect(dialog().querySelector('[data-testid="manifest-textarea"]')).toBeNull();
      expect(dialog().querySelector('pre')).toBeNull();
      await click(byLabel('取消编辑文件'));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }

    await click(byLabel('查看文件 manifest.json'));
    expect(dialog().getAttribute('aria-label')).toBe('编辑 manifest.json');
    expect(dialog().querySelector('[data-testid="manifest-textarea"]')).not.toBeNull();
    expect(dialog().querySelector('[data-testid="json-textarea"]')).toBeNull();
    await click(byLabel('取消编辑 manifest'));

    await click(byLabel('查看文件 sprite.png'));
    expect(document.querySelector('[role="dialog"][aria-label="预览图片 sprite.png"] img')).not.toBeNull();
    await click(byLabel('关闭图片预览'));

    await click(byLabel('查看文件 notes.txt'));
    expect(dialog().querySelector('pre')).not.toBeNull();
    expect(document.body.textContent).toContain('仅显示前 2000 字符（只读预览）');
    await click(dialog().querySelector('button')!);

    await unmountProvider(mounted);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
  });

  it('D2 弹窗保存走 actions.writeTextFile(mod.id, nodeId, text)，成功后关闭并更新内存态', async () => {
    const mod = makeMod();
    const mounted = await mountProvider([mod], true);
    await act(async () => { captured.actions!.openFolder(mod.id); });
    await click(byLabel('查看文件 content.json'));

    const updated = JSON.stringify({ Name: 'FROM_EDITOR', Patches: [{ Enabled: true }] });
    await change(byTestId('json-textarea'), updated);
    await click(byLabel('保存文件'));

    expect(mocks.saveMod).toHaveBeenCalledTimes(1);
    const saved = mocks.saveMod.mock.calls[0][0] as LocalMod;
    expect(await readBlobText(findNode(saved.fileTree, 'content-1')!.data!)).toBe(updated);
    expect(saved.name).toBe('Old Mod');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(await readBlobText(findNode(captured.state!.localMods[0].fileTree, 'content-1')!.data!)).toBe(updated);
    await unmountProvider(mounted);
  });
});

/* ================================================ T3 · JsonEditDialog 弹窗 */

describe('v17 · JsonEditDialog', () => {
  function renderDialog(): Mounted {
    const container = document.createElement('div');
    document.body.appendChild(container);
    return { container, root: createRoot(container) };
  }

  async function show(mounted: Mounted, initialText: string, onSave: (nodeId: string, text: string) => Promise<WriteTextFileResult>, onCancel: () => void): Promise<void> {
    await act(async () => {
      mounted.root.render(React.createElement(JsonEditDialog, {
        title: 'content.json', nodeId: 'content-1', initialText, onCancel, onSave,
      }));
    });
  }

  it('J1 Portal + 全文不截断 + 通用提示文案 + 保存按钮语义；保存回传原文并关闭', async () => {
    const longText = JSON.stringify({ Name: 'X', Padding: 'a'.repeat(5000) });
    const onSave = vi.fn(async (): Promise<WriteTextFileResult> => ({ ok: true, mod: makeMod() }));
    const onCancel = vi.fn();
    const mounted = renderDialog();
    await show(mounted, longText, onSave, onCancel);

    const textarea = byTestId('json-textarea') as HTMLTextAreaElement;
    expect(textarea.getAttribute('aria-label')).toBe('content.json 全文');
    expect(textarea.value).toBe(longText);
    expect(textarea.value.length).toBeGreaterThan(2000);
    expect(textarea.getAttribute('maxLength')).toBeNull();
    expect(textarea.style.userSelect).toBe('text');
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(dialog().parentElement).toBe(document.body);
    // 【v34/R3】编辑弹窗已改全屏：旧 90dvh 容器口径反转。
    expect(dialog().querySelector('.app-card')!.className).toContain('h-[100dvh]');
    expect(dialog().querySelector('.app-card')!.className).not.toContain('max-h-[90dvh]');
    expect(document.body.textContent).toContain('修改后仅保存合法 JSON，内容会完整写回文件并保存到本机浏览器。');
    expect(document.body.textContent).not.toContain('manifest');

    await click(byLabel('保存文件'));
    expect(onSave).toHaveBeenCalledWith('content-1', longText);
    expect(onCancel).toHaveBeenCalledTimes(1);
    await unmountProvider(mounted);
  });

  it('J2 非法 JSON 就地报错保留文本、弹窗不关；再次保存成功才关闭', async () => {
    const onSave = vi.fn(async (): Promise<WriteTextFileResult> => ({ ok: true, mod: makeMod() }));
    onSave.mockResolvedValueOnce({
      ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试',
    });
    const onCancel = vi.fn();
    const initial = JSON.stringify({ Name: 'X' });
    const mounted = renderDialog();
    await show(mounted, initial, onSave, onCancel);

    await change(byTestId('json-textarea'), '{ bad');
    await click(byLabel('保存文件'));
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('JSON 格式无效');
    expect((byTestId('json-textarea') as HTMLTextAreaElement).value).toBe('{ bad');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    await click(byLabel('保存文件'));
    expect(onSave).toHaveBeenCalledTimes(2);
    // 受控弹窗：关闭由父组件响应 onCancel 完成（D2 集成用例验证真实卸载）。
    expect(onCancel).toHaveBeenCalledTimes(1);
    await unmountProvider(mounted);
  });
});
