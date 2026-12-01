// @vitest-environment jsdom
/**
 * 【v13 / iOS 实机暴露 Bug 回归】
 * 根因 1：zip 解压得到的 Blob.type 常为空 / application/octet-stream，
 *         iOS Safari 拒绝渲染其 blob URL，且 <a download> 常失效。
 * 根因 2：.app-card 的 backdrop-filter 创建 fixed containing block，
 *         菜单/弹窗被定位到卡片内而非视口（菜单错位、弹窗看不见）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BatchSuffixDialog from '../src/components/workspace/BatchSuffixDialog';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import ImagePreviewDialog from '../src/components/workspace/ImagePreviewDialog';
import LibraryActionsMenu, {
  type LibraryActionsMenuProps,
  type SortMode,
} from '../src/components/workspace/LibraryActionsMenu';
import ManifestEditDialog from '../src/components/workspace/ManifestEditDialog';
import type { ExportFormat } from '../src/services/exportService';
import { parseModsZip } from '../src/services/zipService';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { downloadBlobFile, rebuildBlobWithMime, resolveBlobMime } from '../src/utils/download';
import { blobToBytes } from '../src/utils/fsTree';
import { getPortalRoot } from '../src/utils/portal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** FileTreeExplorer 需要 useApp；仅第 4 个弹窗（只读预览）用到，其他被测组件不受影响。 */
const appMocks = vi.hoisted(() => ({
  state: {
    explorer: { modId: 'ft-mod', path: [] as string[] },
    localMods: [] as unknown[],
  },
  actions: {
    navigateInto: vi.fn(), navigateUp: vi.fn(), closeFolder: vi.fn(),
    addFolderIntoNode: vi.fn(), pickFilesIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(), openFolder: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true, mod: null })),
  },
}));
vi.mock('../src/hooks/useAppState', () => ({ useApp: () => appMocks }));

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

/** 包一层带 backdrop-filter 的 .app-card，复现真机 containing block。 */
function inBlurredCard(element: React.ReactElement): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'app-card', style: { backdropFilter: 'blur(16px)' }, 'data-testid': 'blurred-card' },
    element,
  );
}

function menuProps(overrides: Partial<LibraryActionsMenuProps> = {}): LibraryActionsMenuProps {
  return {
    sort: 'name' as SortMode,
    exportFormat: 'md' as ExportFormat,
    showIds: false,
    onToggleSort: vi.fn(),
    onToggleIds: vi.fn(),
    onExportFormatChange: vi.fn(),
    onExport: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
}

/** 递归找节点：zip 图片位于模组根目录下，不能用固定层级假定。 */
function findNode(nodes: FSTreeNode[], name: string): FSTreeNode | null {
  for (const node of nodes) {
    if (node.name === name) {
      return node;
    }
    const found = findNode(node.children ?? [], name);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** 真实 1x1 PNG（含 IHDR / IDAT / IEND 块），用于端到端验证字节不被解压链路破坏。 */
const PNG_1X1 = new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
));
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const originalCreate = URL.createObjectURL;
// jsdom 未提供 revokeObjectURL；恢复为 no-op，避免真实定时器在用例结束后触发 TypeError。
const originalRevoke: (url: string) => void = typeof URL.revokeObjectURL === 'function'
  ? URL.revokeObjectURL
  : () => undefined;
let createSpy: ReturnType<typeof vi.fn>;
let revokeSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  appMocks.state.explorer = { modId: 'ft-mod', path: [] };
  appMocks.state.localMods = [];
  createSpy = vi.fn(() => 'blob:v13-preview');
  revokeSpy = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true, writable: true, value: createSpy,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true, writable: true, value: revokeSpy,
  });
});

afterEach(() => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true, writable: true, value: originalCreate,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true, writable: true, value: originalRevoke,
  });
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'canShare');
  Reflect.deleteProperty(navigator, 'share');
  document.body.innerHTML = '';
});

/* ============================================ 根因 1 · Blob MIME 重建 */

describe('V13 · 图片 Blob MIME 重建（iOS Safari 渲染）', () => {
  it('V13-1 空 type 的 zip Blob 预览时按 node.mime 重建，卸载后释放 objectURL', async () => {
    // iOS 实机：entry.async("blob") 得到的 Blob.type 为空，node.mime 才是 image/png。
    const raw = new Blob(['fake-png-bytes'], { type: '' });
    const node: FSTreeNode = {
      nodeId: 'img-1', name: 'Texture_0.png', kind: 'file', children: [],
      data: raw, size: raw.size, mime: 'image/png',
    };
    const element = React.createElement(ImagePreviewDialog, {
      title: node.name, node,
      onClose: vi.fn(), onDownload: vi.fn(), onDelete: vi.fn(),
    });
    const mounted = mount(element);
    await render(mounted, element);

    expect(createSpy).toHaveBeenCalledTimes(1);
    const passedBlob = createSpy.mock.calls[0][0] as Blob;
    expect(passedBlob).toBeInstanceOf(Blob);
    expect(passedBlob.type).toBe('image/png');
    expect(passedBlob).not.toBe(raw); // 确认确实重建，而非复用空 type 的原始 blob
    const image = document.querySelector('img')!;
    expect(image.getAttribute('src')).toBe('blob:v13-preview');
    expect(image.getAttribute('alt')).toBe('Texture_0.png');

    await unmount(mounted);
    expect(revokeSpy).toHaveBeenCalledWith('blob:v13-preview');
  });

  it('V13-2 resolveBlobMime / rebuildBlobWithMime：优先 node.mime，回退扩展名，正确时复用原 Blob', () => {
    expect(resolveBlobMime('Texture_0.png', 'application/octet-stream')).toBe('image/png');
    expect(resolveBlobMime('cover.JPG', '')).toBe('image/jpeg');
    expect(resolveBlobMime('sprite.webp', 'image/webp')).toBe('image/webp');
    expect(resolveBlobMime('notes.txt', undefined)).toBe('text/plain');

    const typed = new Blob(['x'], { type: 'image/png' });
    expect(rebuildBlobWithMime(typed, 'image/png')).toBe(typed);
    const untyped = new Blob(['x'], { type: '' });
    expect(rebuildBlobWithMime(untyped, 'image/png').type).toBe('image/png');
  });
});

/* ============================================ 根因 1 · iOS 下载兜底 */

describe('V13 · downloadBlobFile（iOS Safari 下载）', () => {
  it('V13-3 canShare 时优先系统分享，File 带正确 MIME，不创建 blob URL', async () => {
    const share = vi.fn(async (_payload: { files: File[]; title: string }) => undefined);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: vi.fn(() => true) });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    await downloadBlobFile(new Blob(['png'], { type: '' }), 'Texture_0.png', 'image/png');

    expect(share).toHaveBeenCalledTimes(1);
    const shared = share.mock.calls[0][0] as { files: File[]; title: string };
    expect(shared.files).toHaveLength(1);
    expect(shared.files[0]).toBeInstanceOf(File);
    expect(shared.files[0].name).toBe('Texture_0.png');
    expect(shared.files[0].type).toBe('image/png');
    expect(shared.title).toBe('Texture_0.png');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('V13-4 无分享能力时回退带 MIME 的 a.download，并在 30s 后释放 objectURL', async () => {
    vi.useFakeTimers();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    await downloadBlobFile(new Blob(['png'], { type: '' }), 'Texture_0.png', 'image/png');

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect((createSpy.mock.calls[0][0] as Blob).type).toBe('image/png');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    const anchor = clickSpy.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(anchor.download).toBe('Texture_0.png');
    expect(anchor.href).toBe('blob:v13-preview');
    expect(revokeSpy).not.toHaveBeenCalled();
    // 【v37/A5】1 秒硬释放对大文件太短；改为 30 秒，先断言 1 秒时仍有效。
    vi.advanceTimersByTime(1000);
    expect(revokeSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(29000);
    expect(revokeSpy).toHaveBeenCalledWith('blob:v13-preview');
  });

  it('V13-5 系统分享被用户取消（reject）时回退下载，不卡死入口', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: vi.fn(() => true) });
    Object.defineProperty(navigator, 'share', {
      configurable: true, value: vi.fn(async () => { throw new Error('AbortError'); }),
    });

    await downloadBlobFile(new Blob(['png'], { type: '' }), 'Texture_0.png', 'image/png');

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });
});

/* ============================================ 根因 2 · Portal 定位 */

describe('V13 · Portal 到 body（fixed 相对视口）', () => {
  it('V13-6 getPortalRoot 返回 body；.app-card 的 backdrop-filter 是根因', () => {
    expect(getPortalRoot()).toBe(document.body);
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf-8');
    expect(css).toMatch(/\.app-card\s*\{[\s\S]*?backdrop-filter:\s*blur\(16px\)/);
    expect(css).toMatch(/\.modal-mask\s*\{\s*@apply fixed inset-0/);
  });

  it('V13-7 三个弹窗均挂在 body 而非 .app-card 内，aria 语义保留', async () => {
    const cases: ReadonlyArray<{ label: string; element: React.ReactElement }> = [
      {
        label: '编辑 manifest.json',
        element: React.createElement(ManifestEditDialog, {
          title: 'manifest.json', nodeId: 'n1', initialText: '{"Name":"X"}',
          onCancel: vi.fn(), onSave: vi.fn(async (_nodeId: string, _text: string) => ({ ok: true as const, mod: null as unknown as LocalMod })),
        }),
      },
      {
        label: '预览图片 Texture_0.png',
        element: React.createElement(ImagePreviewDialog, {
          title: 'Texture_0.png',
          node: {
            nodeId: 'i1', name: 'Texture_0.png', kind: 'file', children: [],
            data: new Blob(['png'], { type: '' }), size: 3, mime: 'image/png',
          },
          onClose: vi.fn(), onDownload: vi.fn(), onDelete: vi.fn(),
        }),
      },
      {
        label: '批量追加名称后缀',
        element: React.createElement(BatchSuffixDialog, {
          mods: [], total: 0, scope: 'all', onCancel: vi.fn(),
          onConfirm: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
        }),
      },
    ];

    for (const { label, element } of cases) {
      const mounted = mount(inBlurredCard(element));
      await render(mounted, inBlurredCard(element));
      const dialog = document.querySelector(`[role="dialog"][aria-label="${label}"]`)!;
      expect(dialog, label).not.toBeNull();
      expect((dialog as HTMLElement).className).toContain('modal-mask');
      expect(dialog.parentElement).toBe(document.body);
      expect(document.querySelector('[data-testid="blurred-card"]')!.contains(dialog)).toBe(false);
      await unmount(mounted);
    }
  });

  it('V13-8 菜单 Portal 到 body 后锚定按钮 rect；点菜单项不误关，点外部仍关闭', async () => {
    const props = menuProps();
    const mounted = mount(inBlurredCard(React.createElement(LibraryActionsMenu, props)));
    await render(mounted, inBlurredCard(React.createElement(LibraryActionsMenu, props)));

    await click(mounted, document.querySelector('[aria-label="更多操作"]')!);
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).not.toBeNull();
    expect(menu.parentElement).toBe(document.body);
    expect(menu.style.position).toBe('fixed');

    // 菜单项在 Portal 内：外部点击判定必须识别 menuRef，否则会被误关。
    const jsonButton = document.querySelector('[aria-label="导出格式 JSON"]')!;
    await click(mounted, jsonButton);
    expect(props.onExportFormatChange).toHaveBeenCalledWith('json');
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    const outside = document.createElement('div');
    document.body.appendChild(outside);
    await click(mounted, outside);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    outside.remove();
    await unmount(mounted);
  });
});

/* ============================== QA 补强 · 真实 zip 图片字节与 MIME 端到端 */

describe('V13 · QA 补强：zip → parseModsZip → 真实图片字节与 MIME', () => {
  it('V13-9 真实 1x1 PNG 经 parseModsZip 后签名与全字节完好，重建 Blob 为 image/png 且 size 不变', async () => {
    expect(Array.from(PNG_1X1.slice(0, 8))).toEqual(PNG_SIGNATURE);
    const zip = new JSZip();
    zip.file('TextureMod/manifest.json', JSON.stringify({
      Name: 'Texture Mod', UniqueID: 'qa.texture', Version: '1.0.0',
    }));
    zip.file('TextureMod/Texture_0.png', PNG_1X1);
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([zipBytes as BlobPart], 'texture-mod.zip', { type: 'application/zip' });

    const outcome = await parseModsZip(file, 'folder-zip');
    expect(outcome.skipped).toEqual([]);
    expect(outcome.mods).toHaveLength(1);

    const node = findNode(outcome.mods[0].fileTree, 'Texture_0.png');
    expect(node, '解压树中应存在 Texture_0.png').not.toBeNull();
    expect(node!.data).toBeInstanceOf(Blob);
    // iOS 根因复现：JSZip entry.async("blob") 的 type 为空或 octet-stream。
    expect(['', 'application/octet-stream']).toContain(node!.data!.type);

    const bytes = await blobToBytes(node!.data!);
    expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
    expect(Array.from(bytes)).toEqual(Array.from(PNG_1X1));

    const mime = resolveBlobMime(node!.name, node!.mime ?? node!.data!.type);
    expect(mime).toBe('image/png');
    const rebuilt = rebuildBlobWithMime(node!.data!, mime);
    expect(rebuilt.type).toBe('image/png');
    expect(rebuilt.size).toBe(PNG_1X1.length);
    expect(Array.from(await blobToBytes(rebuilt))).toEqual(Array.from(PNG_1X1));
  });

  it('V13-10 zip 内 webp 同样应推断出 image/webp（v12 支持格式）', async () => {
    // 真实 WebP 容器头：RIFF / WEBP / VP8 。
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
      0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
    ]);
    expect(String.fromCharCode(...webpBytes.slice(8, 12))).toBe('WEBP');
    const zip = new JSZip();
    zip.file('TextureMod/manifest.json', JSON.stringify({ Name: 'WebP Mod', UniqueID: 'qa.webp' }));
    zip.file('TextureMod/tile.webp', webpBytes);
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    const outcome = await parseModsZip(
      new File([zipBytes as BlobPart], 'webp-mod.zip', { type: 'application/zip' }),
      'folder-zip',
    );

    const node = findNode(outcome.mods[0].fileTree, 'tile.webp');
    expect(node, '解压树中应存在 tile.webp').not.toBeNull();
    expect(resolveBlobMime(node!.name, node!.mime ?? node!.data!.type)).toBe('image/webp');
  });
});

/* ==================================== QA 补强 · 第 4 个弹窗（只读预览） */

describe('V13 · QA 补强：FileTreeExplorer 只读预览 Portal', () => {
  it('V13-11 只读预览弹窗挂在 body，不落到 .app-card 后代，关闭行为保留', async () => {
    const textBlob = new Blob(['hello qa'], { type: 'text/plain' });
    appMocks.state.explorer = { modId: 'ft-mod', path: [] };
    appMocks.state.localMods = [{
      id: 'ft-mod', name: 'FT Mod', fileTree: [{
        nodeId: 'txt-1', name: 'notes.txt', kind: 'file', children: [],
        data: textBlob, size: textBlob.size, mime: 'text/plain',
      }],
    } as unknown as LocalMod];

    const element = inBlurredCard(React.createElement(FileTreeExplorer));
    const mounted = mount(element);
    await render(mounted, element);
    expect(document.querySelector('[data-testid="blurred-card"]')).not.toBeNull();

    await click(mounted, document.querySelector('[aria-label="查看文件 notes.txt"]')!);
    const dialog = document.querySelector('[role="dialog"][aria-label="预览 notes.txt"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.className).toContain('modal-mask');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.parentElement).toBe(document.body);
    expect(document.querySelector('[data-testid="blurred-card"]')!.contains(dialog)).toBe(false);
    expect(dialog.querySelector('pre')!.textContent).toContain('hello qa');

    await click(mounted, dialog.querySelector('button')!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await unmount(mounted);
  });
});

/* ==================================== QA 补强 · 菜单定位与外部点击 */

describe('V13 · QA 补强：菜单 scroll/resize 重算与 menuRef 外部点击', () => {
  it('V13-12 菜单 fixed 锚定按钮 rect；打开锁定背景滚动、scroll 不再重算、resize 仍重算并夹紧安全区', async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const previousOverflow = document.body.style.overflow;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });

    let rect = {
      left: 20, top: 40, right: 55, bottom: 80, width: 35, height: 40,
      x: 20, y: 40, toJSON: () => ({}),
    } as DOMRect;
    const props = menuProps();
    const element = inBlurredCard(React.createElement(LibraryActionsMenu, props));
    const mounted = mount(element);
    await render(mounted, element);
    const trigger = document.querySelector('[aria-label="更多操作"]') as HTMLButtonElement;
    trigger.getBoundingClientRect = () => rect;
    await click(mounted, trigger);

    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu.style.position).toBe('fixed');
    expect(Number.parseInt(menu.style.left, 10)).toBe(20);
    expect(Number.parseInt(menu.style.top, 10)).toBe(88);
    expect(menu.parentElement).toBe(document.body);
    // v14/P0：打开即锁定背景滚动，避免内部滚动冒泡触发位置重算（卡顿根因）。
    expect(document.body.style.overflow).toBe('hidden');

    // v14：不再监听 capture scroll —— 派发 scroll 后位置保持不变。
    rect = {
      left: 120, top: 200, right: 155, bottom: 240, width: 35, height: 40,
      x: 120, y: 200, toJSON: () => ({}),
    } as DOMRect;
    await act(async () => { document.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(Number.parseInt(menu.style.left, 10)).toBe(20);
    expect(Number.parseInt(menu.style.top, 10)).toBe(88);

    // v14：resize 仍重算，并 clamp 到安全区内（844 - 76 - maxHeight ≈ 244）。
    rect = {
      left: 60, top: 300, right: 95, bottom: 340, width: 35, height: 40,
      x: 60, y: 300, toJSON: () => ({}),
    } as DOMRect;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(Number.parseInt(menu.style.left, 10)).toBe(60);
    const topAfterResize = Number.parseInt(menu.style.top, 10);
    expect(topAfterResize).toBe(244);
    expect(topAfterResize).toBeGreaterThanOrEqual(56);
    expect(topAfterResize + Number.parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(844 - 76);

    await unmount(mounted);
    expect(document.body.style.overflow).toBe(previousOverflow);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
  });

  it('V13-13 完整 mousedown+click 序列：菜单行/格式按钮/面板内部都不误关，外部 mousedown 仍关闭', async () => {
    const props = menuProps();
    const element = inBlurredCard(React.createElement(LibraryActionsMenu, props));
    const mounted = mount(element);
    await render(mounted, element);
    await click(mounted, document.querySelector('[aria-label="更多操作"]')!);
    const menu = document.querySelector('[role="menu"]') as HTMLElement;

    // 【v52/A2】「按 ID 勾选」行已移除；改用「排序切换」行验证同一 mousedown+click 序列不误关菜单。
    const sortRow = Array.from(document.querySelectorAll('[role="menuitem"]'))
      .find((item) => item.querySelector('.whitespace-nowrap')?.textContent === '排序切换')!;
    await act(async () => {
      sortRow.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      sortRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(props.onToggleSort).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    const jsonButton = document.querySelector('[aria-label="导出格式 JSON"]')!;
    await act(async () => {
      jsonButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      jsonButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(props.onExportFormatChange).toHaveBeenCalledWith('json');
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    await click(mounted, menu); // target === menuRef 自身
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    const outside = document.createElement('div');
    document.body.appendChild(outside);
    await act(async () => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    outside.remove();
    await unmount(mounted);
  });
});

/* ==================================== QA 补强 · 推断 MIME 下载与文案 */

describe('V13 · QA 补强：downloadBlobFile 推断 MIME 与批量后缀文案', () => {
  it('V13-14 空 type 的原始 Blob：分享 File 与 a.download 回退都是推断出的 image/png，回退释放 URL', async () => {
    const raw = new Blob([PNG_1X1 as BlobPart], { type: '' });
    const mime = resolveBlobMime('Texture_0.png', raw.type);
    expect(mime).toBe('image/png');

    const share = vi.fn(async (_payload: { files: File[]; title: string }) => undefined);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: vi.fn(() => true) });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    await downloadBlobFile(raw, 'Texture_0.png', mime);
    const sharedFile = (share.mock.calls[0][0] as { files: File[] }).files[0];
    expect(sharedFile.type).toBe('image/png');
    expect(sharedFile.size).toBe(PNG_1X1.length);
    expect(raw.type).toBe(''); // 重建不篡改原 Blob

    Reflect.deleteProperty(navigator, 'canShare');
    Reflect.deleteProperty(navigator, 'share');
    vi.useFakeTimers();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await downloadBlobFile(raw, 'Texture_0.png', mime);
    const passedBlob = createSpy.mock.calls[0][0] as Blob;
    expect(passedBlob.type).toBe('image/png');
    expect(passedBlob.size).toBe(PNG_1X1.length);
    expect((clickSpy.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe('Texture_0.png');
    expect(revokeSpy).not.toHaveBeenCalled();
    // 【v37/A5】1 秒硬释放对大文件太短；改为 30 秒，先断言 1 秒时仍有效。
    vi.advanceTimersByTime(1000);
    expect(revokeSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(29000);
    expect(revokeSpy).toHaveBeenCalledWith('blob:v13-preview');
  });

  it('V13-15 批量后缀弹窗文案明确修改 manifest.json 中的 Name，二次确认消息同步', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const element = React.createElement(BatchSuffixDialog, {
      mods: [], total: 3, scope: 'all', onCancel: vi.fn(),
      onConfirm: vi.fn(async () => ({ total: 3, updated: 3, skipped: 0, failed: 0 })),
    });
    const mounted = mount(element);
    await render(mounted, element);
    const dialog = document.querySelector('[role="dialog"][aria-label="批量追加名称后缀"]')!;
    expect(dialog.textContent).toContain('manifest.json 中的 Name');
    expect(dialog.parentElement).toBe(document.body);

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(document.querySelector('[aria-label="后缀文本"]'), '汉化版');
      document.querySelector('[aria-label="后缀文本"]')!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(mounted, document.querySelector('[aria-label="确认批量追加后缀"]')!);
    expect(confirmSpy.mock.calls[0][0]).toContain('manifest.json 中的名称');
    await unmount(mounted);
  });
});
