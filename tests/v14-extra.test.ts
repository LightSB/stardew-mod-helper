// @vitest-environment jsdom
/** 【v14 QA 独立回归补强】不信任自述：范围隔离的真实字节、失败隔离、预览措辞、
 * 菜单监听/滚动锁/安全区在 667 与 812 两个视口的实际计算。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryActionsMenu, {
  type LibraryActionsMenuProps,
} from '../src/components/workspace/LibraryActionsMenu';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { readBlobText } from '../src/utils/fsTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  loadAllMods: vi.fn(async () => [] as unknown[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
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

interface Captured {
  actions: AppActions | null;
  state: AppState | null;
}

let captured: Captured = { actions: null, state: null };
let selectedIds: string[] = [];

function Probe(): null {
  const app = useApp();
  captured.actions = app.actions;
  captured.state = app.state;
  return null;
}

function manifestNode(id: string, name: string): FSTreeNode {
  const text = JSON.stringify({
    Name: name,
    Author: `Author-${id}`,
    Version: '1.0.0',
    UniqueID: `unique.${id}`,
    Extra: 'must-stay-byte-identical',
  });
  const blob = new Blob([text], { type: 'application/json' });
  return {
    nodeId: `manifest-${id}`,
    name: 'manifest.json',
    kind: 'file',
    children: [],
    data: blob,
    size: blob.size,
    mime: 'application/json',
  };
}

function makeMod(id: string, name: string, withManifest = true): LocalMod {
  const fileTree = withManifest ? [manifestNode(id, name)] : [];
  return {
    id, name, author: 'A', version: '1.0.0', description: 'D', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree, fileCount: fileTree.length,
    totalSize: 1, rootFolder: 'CP', source: 'folder-zip', uniqueId: id,
    
    addedAt: '2024-01-01T00:00:00Z', groupPath: 'Mods',
  };
}

async function mountProvider(
  mods: LocalMod[],
  ids: string[],
): Promise<{ root: Root; container: HTMLDivElement }> {
  captured = { actions: null, state: null };
  selectedIds = ids;
  mocks.loadAllMods.mockResolvedValue(mods as unknown[]);
  mocks.loadMeta.mockImplementation((key: string) =>
    Promise.resolve(key === 'selectedPackIds' ? [...selectedIds] : undefined));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(AppStoreProvider, null, React.createElement(Probe)),
      ),
    );
  });
  return { root, container };
}

function modById(id: string): LocalMod {
  const mod = captured.state!.localMods.find((item) => item.id === id);
  expect(mod, `找不到模组 ${id}`).toBeDefined();
  return mod!;
}

async function manifestText(id: string): Promise<string> {
  const node = modById(id).fileTree.find((item) => item.name === 'manifest.json');
  expect(node?.data, `${id} 缺少 manifest Blob`).toBeDefined();
  return readBlobText(node!.data!);
}

function menuProps(overrides: Partial<LibraryActionsMenuProps> = {}): LibraryActionsMenuProps {
  return {
    exportFormat: 'md', showIds: false, onToggleIds: vi.fn(),
    onExportFormatChange: vi.fn(), onExport: vi.fn(), onClear: vi.fn(),
    ...overrides,
  };
}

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

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function change(element: Element, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function rectAt(left: number, top: number, bottom: number): DOMRect {
  return {
    left, top, bottom, right: left + 40, width: 40, height: bottom - top,
    x: left, y: top, toJSON: () => ({}),
  } as DOMRect;
}

beforeEach(() => {
  mocks.saveMod.mockReset();
  mocks.saveMod.mockResolvedValue(undefined);
  mocks.saveMeta.mockReset();
  mocks.saveMeta.mockResolvedValue(undefined);
  selectedIds = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.body.style.overflow = '';
});

/* ============================ 范围隔离真实性 ============================ */

describe('v14-extra · LibraryActionsMenu 监听 / 滚动锁 / 安全区', () => {
  it('X-5 动态断言零 scroll 监听、仅 resize 重算；overflow 在 Esc 与外部点击关闭后均恢复', async () => {
    document.body.style.overflow = 'auto';
    const source = readFileSync(
      join(process.cwd(), 'src/components/workspace/LibraryActionsMenu.tsx'), 'utf-8',
    );
    expect(source).not.toMatch(/addEventListener\(\s*['"]scroll['"]/);
    expect(source).toContain('overscroll-contain');

    const element = React.createElement(LibraryActionsMenu, menuProps());
    const mounted = mount(element);
    await render(mounted, element);
    const trigger = byLabel('更多操作');
    trigger.getBoundingClientRect = () => rectAt(20, 40, 80);
    const addWindow = vi.spyOn(window, 'addEventListener');
    const addDocument = vi.spyOn(document, 'addEventListener');
    const removeWindow = vi.spyOn(window, 'removeEventListener');

    await click(trigger);
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu.className).toContain('overscroll-contain');
    expect(menu.getAttribute('aria-label')).toBe('更多操作菜单');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');
    expect(addWindow.mock.calls.filter((call) => call[0] === 'scroll')).toHaveLength(0);
    expect(addDocument.mock.calls.filter((call) => call[0] === 'scroll')).toHaveLength(0);
    expect(addWindow.mock.calls.filter((call) => call[0] === 'resize')).toHaveLength(1);

    const topBefore = menu.style.top;
    const leftBefore = menu.style.left;
    const inner = document.createElement('div');
    menu.appendChild(inner);
    await act(async () => {
      inner.dispatchEvent(new Event('scroll', { bubbles: true }));
      document.dispatchEvent(new Event('scroll', { bubbles: true }));
      window.dispatchEvent(new Event('scroll'));
    });
    expect(menu.style.top).toBe(topBefore);
    expect(menu.style.left).toBe(leftBefore);
    expect(document.body.style.overflow).toBe('hidden');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.body.style.overflow).toBe('auto');
    expect(removeWindow.mock.calls.filter((call) => call[0] === 'resize')).toHaveLength(1);

    await click(trigger);
    expect(document.body.style.overflow).toBe('hidden');
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    await act(async () => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.body.style.overflow).toBe('auto');
    outside.remove();
    await unmount(mounted);
  });

  it.each([667, 812])('X-6 vh=%i：近底部按钮触发上翻后 top 与 maxHeight 仍落在安全区', async (vh) => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: vh });
    try {
      const element = React.createElement(LibraryActionsMenu, menuProps());
      const mounted = mount(element);
      await render(mounted, element);
      const trigger = byLabel('更多操作');
      trigger.getBoundingClientRect = () => rectAt(20, vh - 40, vh);
      await click(trigger);
      const menu = document.querySelector('[role="menu"]') as HTMLElement;
      const top = Number.parseFloat(menu.style.top);
      const maxHeight = Number.parseFloat(menu.style.maxHeight);
      const expectedMaxHeight = Math.max(160, Math.min(vh - 56 - 76 - 16, vh * 0.62));

      expect(Number.parseFloat(menu.style.left)).toBeGreaterThanOrEqual(8);
      expect(top).toBeGreaterThanOrEqual(56);
      expect(maxHeight).toBeCloseTo(expectedMaxHeight, 2);
      expect(top + maxHeight).toBeLessThanOrEqual(vh - 76 + 0.01);
      expect(top + maxHeight).toBeCloseTo(vh - 76, 2);
      expect(document.body.style.overflow).toBe('hidden');
      await unmount(mounted);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
    }
  });
});
