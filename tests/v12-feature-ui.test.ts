// @vitest-environment jsdom
/**
 * v12 增量功能测试（DESIGN-v12 §7）组件/DOM 部分：R1 平铺、R2 双弹窗、R3 菜单、R4 写入卡片。
 * 统一入口与纯函数见 tests/v12-feature.test.ts（该文件使用真实 hook，不能与本文件共用 mock）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BatchSuffixDialog from '../src/components/workspace/BatchSuffixDialog';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import ImagePreviewDialog from '../src/components/workspace/ImagePreviewDialog';
import LibraryActionsMenu, { type LibraryActionsMenuProps } from '../src/components/workspace/LibraryActionsMenu';
import LocalModCard from '../src/components/workspace/LocalModCard';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import ManifestEditDialog from '../src/components/workspace/ManifestEditDialog';
import type { FSTreeNode, LocalMod, SortMode, WriteManifestResult } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  pushToast: vi.fn(),
  writeManifest: vi.fn(async (_modId: string, _nodeId: string, _text: string): Promise<WriteManifestResult> => ({ ok: true, mod: null as unknown as LocalMod })),
  appendNameSuffixToAll: vi.fn(async () => ({ total: 1, updated: 1, skipped: 0, failed: 0 })),
  translateText: vi.fn(),
  state: {
    apiKey: '', keyStatus: 'unset', tier: 'standard',
    selectedPackIds: [] as string[], checkingIds: [] as string[],
    // 【v21】排序与待更新勾选均提升为全局会话态；mock 需随组件契约一起补齐。
    selectedUpdateIds: [] as string[],
    librarySort: 'name' as SortMode,
    localMods: [] as LocalMod[], libraryHydrated: true,
    explorer: { modId: null as string | null, path: [] as string[] },
    uploadProgress: null,
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({
    state: mocks.state,
    actions: {
      closeFolder: vi.fn(), navigateInto: vi.fn(), navigateUp: vi.fn(),
      addFolderIntoNode: vi.fn(), pickFilesIntoNode: vi.fn(),
      renameNode: vi.fn(), deleteNode: vi.fn(),
      openFolder: vi.fn(), togglePackSelect: vi.fn(), checkOneUpdate: vi.fn(),
      removeLocalMod: vi.fn(), checkUpdates: vi.fn(), clearLocalLibrary: vi.fn(),
      exportLibrary: vi.fn(), uploadFolderZip: vi.fn(), uploadSingleZips: vi.fn(),
      // 【v21】排序改为全局 action；mock 写回 state，触发后续 render 读取新排序。
      setLibrarySort: vi.fn((sort: SortMode) => { mocks.state.librarySort = sort; }),
      writeManifest: mocks.writeManifest,
      appendNameSuffixToAll: mocks.appendNameSuffixToAll,
    },
  }),
}));
vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));
vi.mock('../src/services/translationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/translationService')>();
  return { ...actual, translateText: mocks.translateText };
});

/* ------------------------------------------------------------- DOM helpers */

interface Mounted {
  container: HTMLDivElement;
  root: Root;
}

function mount(element: React.ReactElement): Mounted {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { container, root: createRoot(container) };
}

async function render(mounted: Mounted, element: React.ReactElement): Promise<void> {
  await act(async () => { mounted.root.render(element); });
}

async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => { mounted.root.unmount(); });
  mounted.container.remove();
}

async function click(mounted: Mounted, element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function change(mounted: Mounted, element: Element, value: string): Promise<void> {
  // React 受控输入需要通过原型 setter 赋值，否则值跟踪器会吞掉 onChange。
  const proto = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function byLabel(mounted: Mounted, label: string): HTMLElement {
  void mounted; // v13：弹窗 Portal 到 body，查询范围扩到 document
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function byText(mounted: Mounted, selector: string, text: string): HTMLElement {
  void mounted; // v13：弹窗 Portal 到 body，查询范围扩到 document
  const element = Array.from(document.querySelectorAll(selector))
    .find((item) => (item.textContent ?? '').includes(text));
  expect(element, `找不到包含 ${text} 的 ${selector}`).not.toBeNull();
  return element as HTMLElement;
}

function textBlob(text: string, mime = 'application/json'): Blob {
  return new Blob([text], { type: mime });
}

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  const blob = textBlob(JSON.stringify({
    Name: 'English Mod', Author: 'A', Version: '1.0', Description: 'D',
    UpdateKeys: ['Nexus:1915'], UniqueID: 'english.mod', CustomKey: 'keep-me',
  }));
  return {
    id: 'm1', name: 'English Mod', author: 'A', version: '1.0', description: 'D',
    manifest: null, updateKeys: ['Nexus:1915'], nexusModIds: [1915],
    fileTree: [{
      nodeId: 'manifest-1', name: 'manifest.json', kind: 'file', children: [],
      data: blob, size: blob.size, mime: 'application/json',
    }],
    fileCount: 2, totalSize: 4096, rootFolder: 'CP', source: 'folder-zip',
    uniqueId: 'english.mod', updateStatus: 'latest', updateInfo: null, checkError: '',
    lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z', groupPath: 'Mods',
    ...overrides,
  };
}

beforeEach(() => {
  mocks.pushToast.mockClear();
  mocks.writeManifest.mockReset();
  mocks.writeManifest.mockResolvedValue({ ok: true, mod: makeMod() });
  mocks.appendNameSuffixToAll.mockReset();
  mocks.appendNameSuffixToAll.mockResolvedValue({ total: 6, updated: 6, skipped: 0, failed: 0 });
  mocks.translateText.mockReset();
  mocks.translateText.mockResolvedValue({
    text: '（译文）English Mod', sourceLang: 'en', targetLang: 'zh-CN',
    engine: 'mymemory', segments: 1, translatedAt: '2024-01-01T00:00:00Z',
  });
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySort = 'name';
  mocks.state.checkingIds = [];
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/* ================================================== R2a ManifestEditDialog */

describe('R2a · ManifestEditDialog', () => {
  it('D1-1 全文不截断：>2000 字符完整载入，保存回传原文', async () => {
    const longText = JSON.stringify({ Name: 'X', Padding: 'a'.repeat(5000) });
    const onSave = vi.fn(async (_nodeId: string, _text: string): Promise<WriteManifestResult> => ({ ok: true, mod: makeMod() }));
    const onCancel = vi.fn();
    const mounted = mount(React.createElement(ManifestEditDialog, {
      title: 'manifest.json', nodeId: 'manifest-1', initialText: longText,
      onCancel, onSave,
    }));
    await render(mounted, React.createElement(ManifestEditDialog, {
      title: 'manifest.json', nodeId: 'manifest-1', initialText: longText,
      onCancel, onSave,
    }));
    const textarea = byLabel(mounted, 'manifest.json 全文') as HTMLTextAreaElement;
    expect(textarea.value).toBe(longText);
    expect(textarea.value.length).toBeGreaterThan(2000);
    expect(textarea.getAttribute('maxLength')).toBeNull();

    await click(mounted, byLabel(mounted, '保存 manifest'));
    expect(onSave).toHaveBeenCalledWith('manifest-1', longText);
    expect(onCancel).toHaveBeenCalledTimes(1);
    await unmount(mounted);
  });

  it('D1-2 非法 JSON 就地报错保留文本、弹窗不关；合法保存关闭', async () => {
    const initial = '{"Name":"X"}';
    const onCancel = vi.fn();
    const onSave = vi.fn()
      .mockResolvedValueOnce({ ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效，请检查后重试' })
      .mockResolvedValueOnce({ ok: true, mod: makeMod() });
    const mounted = mount(React.createElement(ManifestEditDialog, {
      title: 'MANIFEST.JSON', nodeId: 'n', initialText: initial, onCancel, onSave,
    }));
    await render(mounted, React.createElement(ManifestEditDialog, {
      title: 'MANIFEST.JSON', nodeId: 'n', initialText: initial, onCancel, onSave,
    }));

    await change(mounted, byLabel(mounted, 'MANIFEST.JSON 全文'), '{ bad');
    await click(mounted, byLabel(mounted, '保存 manifest'));
    expect(byText(mounted, '[role="alert"]', 'JSON 格式无效').textContent).toContain('JSON 格式无效');
    expect((byLabel(mounted, 'MANIFEST.JSON 全文') as HTMLTextAreaElement).value).toBe('{ bad');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(onCancel).not.toHaveBeenCalled();

    await click(mounted, byLabel(mounted, '保存 manifest'));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onCancel).toHaveBeenCalledTimes(1);
    await unmount(mounted);
  });
});

/* ===================================================== R2b ImagePreviewDialog */

describe('R2b · ImagePreviewDialog', () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let createSpy: ReturnType<typeof vi.fn>;
  let revokeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createSpy = vi.fn(() => 'blob:preview');
    revokeSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeSpy });
  });

  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
  });

  it('D2-1 图片在上、下载/删除在下，关闭与卸载释放 objectURL', async () => {
    const blob = textBlob('fake-image', 'image/png');
    const node = {
      nodeId: 'img-1', name: 'sprite.png', kind: 'file' as const, children: [],
      data: blob, size: blob.size, mime: 'image/png',
    };
    const onClose = vi.fn();
    const onDownload = vi.fn();
    const onDelete = vi.fn();
    const element = React.createElement(ImagePreviewDialog, {
      title: node.name, node, onClose, onDownload, onDelete,
    });
    const mounted = mount(element);
    await render(mounted, element);

    const image = document.querySelector('img')!;
    expect(image.getAttribute('src')).toBe('blob:preview');
    expect(image.getAttribute('alt')).toBe('sprite.png');
    expect(image.className).toContain('object-contain');
    const buttons = ['下载图片', '删除图片', '关闭预览'].map((label) => byLabel(mounted, label));
    for (const button of buttons) {
      expect(image.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
    }
    await click(mounted, buttons[0]);
    expect(onDownload).toHaveBeenCalledWith(node);
    await click(mounted, buttons[1]);
    expect(onDelete).toHaveBeenCalledWith(node);
    await click(mounted, buttons[2]);
    expect(onClose).toHaveBeenCalledTimes(1);

    await unmount(mounted);
    expect(createSpy).toHaveBeenCalledWith(blob);
    expect(revokeSpy).toHaveBeenCalledWith('blob:preview');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
  });
});

/* =============================================== R2a/R2b FileTreeExplorer */

describe('R2 · FileTreeExplorer 四路分流', () => {
  it('D3-1 MANIFEST.JSON 大小写不敏感 → 全文编辑；图片 → 预览；xnb → 二进制分支', async () => {
    const manifestText = JSON.stringify({ Name: 'X', Padding: 'z'.repeat(3000) });
    const manifestBlob = textBlob(manifestText);
    const pngBlob = textBlob('png', 'image/png');
    const xnbBlob = textBlob('xnb', 'application/octet-stream');
    mocks.state.explorer = { modId: 'm1', path: [] };
    mocks.state.localMods = [makeMod({
      fileTree: [
        { nodeId: 'mf', name: 'MANIFEST.JSON', kind: 'file', children: [], data: manifestBlob, size: manifestBlob.size, mime: 'application/json' },
        { nodeId: 'png', name: 'sprite.png', kind: 'file', children: [], data: pngBlob, size: pngBlob.size, mime: 'image/png' },
        { nodeId: 'xnb', name: 'texture.xnb', kind: 'file', children: [], data: xnbBlob, size: xnbBlob.size, mime: 'application/octet-stream' },
      ],
    })];

    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:img' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });

    const mounted = mount(React.createElement(FileTreeExplorer));
    await render(mounted, React.createElement(FileTreeExplorer));

    await click(mounted, byLabel(mounted, '查看文件 MANIFEST.JSON'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-label')).toBe('编辑 MANIFEST.JSON');
    expect((dialog.querySelector('textarea') as HTMLTextAreaElement).value).toBe(manifestText);
    await click(mounted, byLabel(mounted, '取消编辑 manifest'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await click(mounted, byLabel(mounted, '查看文件 sprite.png'));
    expect(document.querySelector('[role="dialog"][aria-label="预览图片 sprite.png"] img')).not.toBeNull();

    // 先关图片弹窗，再验证二进制分支不受影响。
    await click(mounted, byLabel(mounted, '关闭图片预览'));
    await click(mounted, byLabel(mounted, '查看文件 texture.xnb'));
    expect(document.body.textContent).toContain('二进制文件，不提供在线编辑');

    await unmount(mounted);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
  });

  it('D3-2 QA 补强：png/jpg/jpeg/gif/webp 均走图片弹窗，关闭即 revoke；bmp/xnb 二进制、json 全文编辑、txt/svg 只读预览', async () => {
    const node = (id: string, name: string, mime: string): FSTreeNode => {
      const blob = textBlob(`content-${id}`, mime);
      return { nodeId: id, name, kind: 'file', children: [], data: blob, size: blob.size, mime };
    };
    const images = [
      node('png', 'sprite.png', 'image/png'),
      node('jpg', 'cover.JPG', 'image/jpeg'),
      node('jpeg', 'photo.jpeg', 'image/jpeg'),
      node('gif', 'anim.gif', 'image/gif'),
      node('webp', 'tile.webp', 'image/webp'),
    ];
    // R2b 只扩大图片预览：非图片维持既有分流（bmp/xnb 二进制；svg 因 image/svg+xml 含 xml 仍走只读文本预览）。
    const binaries = [
      node('bmp', 'old.bmp', 'image/bmp'),
      node('xnb', 'texture.xnb', 'application/octet-stream'),
    ];
    // v17：所有 .json 改为通用全文编辑（不再只读预览）；txt/svg 仍走原只读文本预览。
    const jsons = [node('config', 'config.json', 'application/json')];
    const texts = [
      node('svg', 'vector.svg', 'image/svg+xml'),
      node('notes', 'notes.txt', 'text/plain'),
    ];
    const others = [...binaries, ...jsons, ...texts];
    mocks.state.explorer = { modId: 'm1', path: [] };
    mocks.state.localMods = [makeMod({ fileTree: [...images, ...others] })];

    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const createSpy = vi.fn(() => 'blob:qa-image');
    const revokeSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeSpy });

    const mounted = mount(React.createElement(FileTreeExplorer));
    await render(mounted, React.createElement(FileTreeExplorer));

    for (const [index, item] of images.entries()) {
      await click(mounted, byLabel(mounted, `查看文件 ${item.name}`));
      expect(
        document.querySelector(`[role="dialog"][aria-label="预览图片 ${item.name}"] img`),
        item.name,
      ).not.toBeNull();
      expect(document.querySelector('[role="dialog"]')!.getAttribute('aria-label')).toBe(`预览图片 ${item.name}`);
      await click(mounted, byLabel(mounted, '关闭图片预览'));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(revokeSpy, `${item.name} 关闭后应释放 objectURL`).toHaveBeenCalledTimes(index + 1);
    }
    expect(createSpy).toHaveBeenCalledTimes(images.length);

    for (const item of binaries) {
      await click(mounted, byLabel(mounted, `查看文件 ${item.name}`));
      expect(document.body.textContent).toContain('二进制文件，不提供在线编辑');
      expect(document.querySelector('[role="dialog"] img')).toBeNull();
      await click(mounted, document.querySelector('[role="dialog"] button')!);
    }
    for (const item of jsons) {
      await click(mounted, byLabel(mounted, `查看文件 ${item.name}`));
      const editDialog = document.querySelector('[role="dialog"]')!;
      expect(editDialog.getAttribute('aria-label')).toBe(`编辑 ${item.name}`);
      expect(editDialog.querySelector('[data-testid="json-textarea"]')).not.toBeNull();
      expect(editDialog.querySelector('pre')).toBeNull();
      await click(mounted, editDialog.querySelector('button')!);
    }
    for (const item of texts) {
      await click(mounted, byLabel(mounted, `查看文件 ${item.name}`));
      expect(document.querySelector('[role="dialog"] pre')).not.toBeNull();
      expect(document.querySelector('[role="dialog"] img')).toBeNull();
      await click(mounted, document.querySelector('[role="dialog"] button')!);
    }
    expect(createSpy).toHaveBeenCalledTimes(images.length);
    await unmount(mounted);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
  });
});

/* ================================================================ R3 菜单 */

function menuProps(overrides: Partial<LibraryActionsMenuProps> = {}): LibraryActionsMenuProps {
  return {
    sort: 'name', exportFormat: 'md', showIds: false, onToggleSort: vi.fn(), onToggleIds: vi.fn(),
    onExportFormatChange: vi.fn(), onExport: vi.fn(), onClear: vi.fn(),
    ...overrides,
  };
}

async function openMenu(mounted: Mounted): Promise<void> {
  await click(mounted, byLabel(mounted, '更多操作'));
}

describe('R3 · LibraryActionsMenu 定位与竖排', () => {
  it('D4-1 格式竖排：每项含格式名+说明+✓，点击只切换不导出、菜单不关', async () => {
    const props = menuProps();
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);

    const group = document.querySelector('[role="group"][aria-label="导出清单格式"]')!;
    expect(group.className).toContain('flex-col');
    const buttons = Array.from(group.querySelectorAll('[role="menuitem"]')) as HTMLElement[];
    expect(buttons.map((button) => button.getAttribute('aria-label')))
      .toEqual(['导出格式 MD', '导出格式 JSON', '导出格式 CSV']);
    expect(buttons[0].textContent).toContain('Markdown');
    expect(buttons[1].textContent).toContain('结构化数据');
    expect(buttons[2].textContent).toContain('表格数据');
    expect(buttons[0].querySelector('svg')).not.toBeNull();
    for (const button of buttons) {
      expect(button.className).toContain('tap-target');
    }
    await click(mounted, buttons[1]);
    expect(props.onExportFormatChange).toHaveBeenCalledWith('json');
    expect(props.onExport).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await unmount(mounted);
  });

  it('D4-2 批量行可选：传入回调才渲染；点击回调且菜单关闭', async () => {
    const onBatchAppendSuffix = vi.fn();
    const props = menuProps({ onBatchAppendSuffix });
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);
    const row = byText(mounted, '[role="menuitem"]', '批量追加名称后缀');
    expect(row.className).toContain('tap-target');
    expect(row.textContent).toContain('追加到全部本地模组');
    await click(mounted, row);
    expect(onBatchAppendSuffix).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await unmount(mounted);
  });

  it('D4-3 fixed 锚定按钮 rect、宽度用 dvw 且视口夹紧（320px）', async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 640 });
    const props = menuProps({ batchSuffixDisabled: true });
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    const trigger = byLabel(mounted, '更多操作');
    trigger.getBoundingClientRect = () => ({
      left: 280, top: 60, right: 315, bottom: 100, width: 35, height: 40,
      x: 280, y: 60, toJSON: () => ({}),
    }) as DOMRect;
    await openMenu(mounted);
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu.style.position).toBe('fixed');
    // jsdom 的 CSS 解析器不识别 min()/dvw，改以源码静态断言确认宽度口径。
    const menuSource = readFileSync(
      join(process.cwd(), 'src/components/workspace/LibraryActionsMenu.tsx'), 'utf-8',
    );
    expect(menuSource).toContain('width: \'min(16rem, calc(100dvw - 2rem))\'');
    expect(Number.parseInt(menu.style.left, 10)).toBeLessThanOrEqual(56);
    expect(Number.parseInt(menu.style.left, 10)).toBeGreaterThanOrEqual(8);
    expect(Number.parseInt(menu.style.top, 10)).toBeGreaterThanOrEqual(0);
    // v13：菜单 Portal 到 body，parentElement 为 body 而非 .app-card 的 relative 容器，
    // 这样 fixed 才相对视口解析，不会被 backdrop-filter 困住。
    expect(menu.parentElement).toBe(document.body);
    await unmount(mounted);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
  });

  it('D4-4 QA 补强：aria-pressed 随格式切换、副标题回显、点选不关菜单不导出', async () => {
    const props = menuProps({ exportFormat: 'csv' });
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);

    const group = document.querySelector('[role="group"][aria-label="导出清单格式"]')!;
    const buttons = Array.from(group.querySelectorAll('[role="menuitem"]')) as HTMLElement[];
    expect(buttons.map((button) => button.getAttribute('aria-label')))
      .toEqual(['导出格式 MD', '导出格式 JSON', '导出格式 CSV']);
    expect(buttons.map((button) => button.getAttribute('aria-pressed')))
      .toEqual(['false', 'false', 'true']);
    expect(byText(mounted, '[role="menuitem"]', '导出清单').textContent).toContain('格式 CSV');

    await click(mounted, buttons[0]);
    expect(props.onExportFormatChange).toHaveBeenCalledWith('md');
    expect(props.onExport).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    props.exportFormat = 'md';
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    const updatedButtons = Array.from(
      document.querySelectorAll('[role="group"][aria-label="导出清单格式"] [role="menuitem"]'),
    ) as HTMLElement[];
    expect(updatedButtons.map((button) => button.getAttribute('aria-pressed')))
      .toEqual(['true', 'false', 'false']);
    expect(byText(mounted, '[role="menuitem"]', '导出清单').textContent).toContain('格式 MD');
    await unmount(mounted);
  });
});

/* ======================================================== R1/R4a 卡片行为 */

describe('R1/R4a · LocalModCard 完整路径与写入本地', () => {
  it('D5-1 所在文件夹显示完整路径，Mods/Mods 去重', async () => {
    const mod = makeMod({ groupPath: 'Mods', rootFolder: 'CP' });
    const mounted = mount(React.createElement(LocalModCard, { mod }));
    await render(mounted, React.createElement(LocalModCard, { mod }));
    expect(document.body.textContent).toContain('所在文件夹：Mods/CP');
    await unmount(mounted);

    const duplicate = makeMod({ groupPath: 'Mods', rootFolder: 'Mods' });
    const second = mount(React.createElement(LocalModCard, { mod: duplicate }));
    await render(second, React.createElement(LocalModCard, { mod: duplicate }));
    expect(second.container.textContent).toContain('所在文件夹：Mods');
    expect(second.container.textContent).not.toContain('所在文件夹：Mods/Mods');
    await unmount(second);
  });

  it('D5-2 译文写入本地：二次确认 → 统一入口 → 成功清会话译文 + Toast', async () => {
    const mod = makeMod({ name: 'English Mod' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.writeManifest.mockResolvedValue({ ok: true, mod: makeMod({ name: '（译文）English Mod' }) });
    const mounted = mount(React.createElement(LocalModCard, { mod }));
    await render(mounted, React.createElement(LocalModCard, { mod }));

    await click(mounted, byLabel(mounted, '翻译模组名称 English Mod'));
    expect(document.body.textContent).toContain('（译文）English Mod');
    await click(mounted, byLabel(mounted, '写入本地 English Mod'));

    expect(mocks.writeManifest).toHaveBeenCalledTimes(1);
    const [modId, nodeId, text] = mocks.writeManifest.mock.calls[0] as [string, string, string];
    expect(modId).toBe('m1');
    expect(nodeId).toBe('manifest-1');
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.Name).toBe('（译文）English Mod');
    expect(parsed.CustomKey).toBe('keep-me');
    expect(mocks.pushToast).toHaveBeenCalledWith('已写入本地', 'success');
    expect(document.body.textContent).not.toContain('（译文）English Mod');
    await unmount(mounted);
  });

  it('D5-3 写入失败：Toast 原因、译文保留可重试；还原原名走同一入口', async () => {
    const mod = makeMod({ name: 'English Mod' });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.writeManifest.mockResolvedValue({
      ok: false, reason: 'SAVE_FAILED', message: '本地保存失败，刷新后可能丢失',
    });
    const mounted = mount(React.createElement(LocalModCard, { mod }));
    await render(mounted, React.createElement(LocalModCard, { mod }));
    await click(mounted, byLabel(mounted, '翻译模组名称 English Mod'));
    await click(mounted, byLabel(mounted, '写入本地 English Mod'));
    expect(mocks.pushToast).toHaveBeenCalledWith('本地保存失败，刷新后可能丢失', 'error');
    expect(document.body.textContent).toContain('（译文）English Mod');
    await unmount(mounted);

    mocks.writeManifest.mockResolvedValue({ ok: true, mod: makeMod() });
    const withOriginal = makeMod({ name: 'New Name', originalName: 'Old Name' });
    const second = mount(React.createElement(LocalModCard, { mod: withOriginal }));
    await render(second, React.createElement(LocalModCard, { mod: withOriginal }));
    await click(second, byLabel(second, '还原原名 Old Name'));
    const [, nodeId, text] = mocks.writeManifest.mock.calls[1] as [string, string, string];
    expect(nodeId).toBe('manifest-1');
    expect((JSON.parse(text) as Record<string, unknown>).Name).toBe('Old Name');
    await unmount(second);
  });
});

/* =========================================================== R4b 批量弹窗 */

describe('R4b · BatchSuffixDialog', () => {
  it('D6-1 N/M 实时预览 + trim + 二次确认', async () => {
    const mods = [makeMod({ id: 'a', name: 'Alpha' }), makeMod({ id: 'b', name: 'Beta 汉化版' })];
    const onConfirm = vi.fn(async () => ({ total: 2, updated: 1, skipped: 1, failed: 0 }));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const mounted = mount(React.createElement(BatchSuffixDialog, {
      mods, total: 2, scope: 'all', onCancel: vi.fn(), onConfirm,
    }));
    await render(mounted, React.createElement(BatchSuffixDialog, {
      mods, total: 2, scope: 'all', onCancel: vi.fn(), onConfirm,
    }));
    expect(document.body.textContent).toContain('全部 2 个');
    await change(mounted, byLabel(mounted, '后缀文本'), '  汉化版  ');
    expect(document.body.textContent).toContain('预计更新 1 个，预计跳过 1 个');
    await click(mounted, byLabel(mounted, '确认批量追加后缀'));
    expect(confirmSpy.mock.calls[0][0]).toContain('全部 2 个');
    expect(confirmSpy.mock.calls[0][0]).toContain('预计跳过 1 个');
    expect(onConfirm).toHaveBeenCalledWith('汉化版');
    await unmount(mounted);
  });

  it('D6-2 空/纯空白输入不写入，就地提示', async () => {
    const onConfirm = vi.fn(async () => ({ total: 1, updated: 0, skipped: 0, failed: 0 }));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const mounted = mount(React.createElement(BatchSuffixDialog, {
      mods: [makeMod()], total: 1, scope: 'all', onCancel: vi.fn(), onConfirm,
    }));
    await render(mounted, React.createElement(BatchSuffixDialog, {
      mods: [makeMod()], total: 1, scope: 'all', onCancel: vi.fn(), onConfirm,
    }));
    await click(mounted, byLabel(mounted, '确认批量追加后缀'));
    expect(byText(mounted, '[role="alert"]', '请输入后缀文本')).not.toBeNull();
    await change(mounted, byLabel(mounted, '后缀文本'), '   ');
    await click(mounted, byLabel(mounted, '确认批量追加后缀'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    await unmount(mounted);
  });
});

/* ================================================== R1/R4b 本地库集成 */

describe('R1/R4b · LocalModLibrary 平铺与批量入口', () => {
  it('D7-1 6 个同父模组平铺渲染，无折叠头，排序统一', async () => {
    mocks.state.localMods = Array.from({ length: 6 }, (_, index) => makeMod({
      id: `m${index}`,
      name: `Mod ${String.fromCharCode(70 - index)}`,
      updateStatus: index === 3 ? 'outdated' : 'latest',
    }));
    const mounted = mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await render(mounted, React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(document.querySelectorAll('article[aria-label^="本地模组 "]')).toHaveLength(6);
    expect(document.body.textContent).not.toContain('个子模组');
    expect(document.querySelector('[aria-label*="展开 Mods"]')).toBeNull();

    await openMenu(mounted);
    await click(mounted, byText(mounted, '[role="menuitem"]', '排序切换'));
    // 【v21】排序已提升为全局 state；mock 写回后需重渲染让 useMemo 依据 librarySort 重排。
    await render(mounted, React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const names = Array.from(document.querySelectorAll('article[aria-label^="本地模组 "]'))
      .map((article) => article.getAttribute('aria-label'));
    expect(names[0]).toContain('Mod C');
    await unmount(mounted);
  });

  it('D7-2 菜单入口 → 批量弹窗 → 汇总 Toast', async () => {
    mocks.state.localMods = [makeMod()];
    const mounted = mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await render(mounted, React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await openMenu(mounted);
    await click(mounted, byText(mounted, '[role="menuitem"]', '批量追加名称后缀'));
    expect(document.querySelector('[aria-label="批量追加名称后缀"]')).not.toBeNull();
    await change(mounted, byLabel(mounted, '后缀文本'), '汉化版');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await click(mounted, byLabel(mounted, '确认批量追加后缀'));
    expect(mocks.appendNameSuffixToAll).toHaveBeenCalledWith('汉化版');
    expect(mocks.pushToast).toHaveBeenCalledWith(
      '已更新 6 个，跳过 0 个（其中失败 0 个）', 'success',
    );
    await unmount(mounted);
  });

  it('D7-3 QA 补强：平铺死代码清零，状态排序作用于全部卡片（无组内/组外两段）', async () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/workspace/LocalModLibrary.tsx'), 'utf-8',
    );
    expect(source).not.toMatch(/ModGroup|expandedGroups|groups-flat/);
    // v23：unitKeyOf 拉平渲染改为真实层级树；卡片仍由 LocalModCard 统一渲染。
    expect(source).toContain('buildFolderTree(state.localMods)');
    expect(source).toContain('FolderTreeNodeRow');
    const rowSource = readFileSync(
      join(process.cwd(), 'src/components/workspace/FolderTreeNodeRow.tsx'), 'utf-8',
    );
    expect(rowSource).toContain('<LocalModCard');
    expect(rowSource).toContain('browseOrigin={browseOrigin}');

    mocks.state.localMods = [
      makeMod({ id: 'a', name: 'Alpha', updateStatus: 'latest' }),
      makeMod({ id: 'b', name: 'Beta', updateStatus: 'outdated' }),
      makeMod({ id: 'c', name: 'Charlie', updateStatus: 'latest' }),
    ];
    const mounted = mount(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await render(mounted, React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    await openMenu(mounted);
    await click(mounted, byText(mounted, '[role="menuitem"]', '排序切换'));
    // 【v21】mock setLibrarySort 写回 state.librarySort，重渲染触发 status 优先排序。
    await render(mounted, React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const names = Array.from(document.querySelectorAll('article[aria-label^="本地模组 "]'))
      .map((article) => article.getAttribute('aria-label')!.replace('本地模组 ', ''));
    expect(names).toEqual(['Beta', 'Alpha', 'Charlie']);
    await unmount(mounted);
  });
});
