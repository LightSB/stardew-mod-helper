// @vitest-environment jsdom
/** 【v14 / iOS 实机增量】UI 层回归：两个入口、大白话说明/实时预览、菜单滚动锁定与安全区定位。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LibraryActionsMenu, {
  type LibraryActionsMenuProps,
} from '../src/components/workspace/LibraryActionsMenu';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const appMocks = vi.hoisted(() => {
  const base: Record<string, unknown> = {
    
    
    
    exportLibrary: vi.fn(),
    clearLocalLibrary: vi.fn(),
    togglePackSelect: vi.fn(),
  };
  return {
    state: {
      localMods: [] as LocalMod[],
      selectedPackIds: [] as string[],
      
      explorer: { modId: null, path: [] as string[] },
      libraryHydrated: true,
      uploadProgress: null,
    },
    actions: new Proxy(base, {
      get(target, prop) {
        return prop in target ? target[prop as string] : vi.fn();
      },
    }),
    pushToast: vi.fn(),
  };
});

vi.mock('../src/hooks/useAppState', () => ({ useApp: () => appMocks }));
vi.mock('../src/hooks/useToast', () => ({ useToast: () => ({ pushToast: appMocks.pushToast }) }));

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

function byText(text: string): HTMLElement {
  const element = Array.from(document.querySelectorAll('[role="menuitem"]'))
    .find((item) => (item.textContent ?? '').includes(text));
  expect(element, `找不到菜单项 ${text}`).not.toBeNull();
  return element as HTMLElement;
}

function makeMod(id: string, name: string): LocalMod {
  return {
    id, name, author: 'A', version: '1', description: 'D', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 1,
    rootFolder: 'CP', source: 'folder-zip', uniqueId: id, 
    
    addedAt: '2024-01-01T00:00:00Z', groupPath: 'Mods',
  };
}

function menuProps(overrides: Partial<LibraryActionsMenuProps> = {}): LibraryActionsMenuProps {
  return {
    exportFormat: 'md', showIds: false, onToggleIds: vi.fn(),
    onExportFormatChange: vi.fn(), onExport: vi.fn(), onClear: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});
describe('v14 · LibraryActionsMenu 滚动锁定与安全区定位', () => {
  it('V14-9 无 capture scroll 监听；打开锁 body overflow、关闭恢复；top clamp 在安全区', async () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/workspace/LibraryActionsMenu.tsx'), 'utf-8',
    );
    expect(source).not.toContain("window.addEventListener('scroll'");
    expect(source).toContain("document.body.style.overflow = 'hidden'");
    expect(source).toContain('const SAFE_TOP = 56');
    expect(source).toContain('const SAFE_BOTTOM = 76');
    expect(source).toContain('overscroll-contain');

    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const previousOverflow = document.body.style.overflow;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 667 });

    const element = React.createElement(LibraryActionsMenu, menuProps());
    const mounted = mount(element);
    await render(mounted, element);
    const trigger = byLabel('更多操作');
    trigger.getBoundingClientRect = () => ({
      left: 20, top: 620, right: 60, bottom: 660, width: 40, height: 40,
      x: 20, y: 620, toJSON: () => ({}),
    }) as DOMRect;
    await click(trigger);

    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(document.body.style.overflow).toBe('hidden');
    const top = Number.parseFloat(menu.style.top);
    const maxHeight = Number.parseFloat(menu.style.maxHeight);
    expect(top).toBeGreaterThanOrEqual(56);
    expect(top + maxHeight).toBeLessThanOrEqual(667 - 76 + 0.01);
    expect(menu.parentElement).toBe(document.body);

    await unmount(mounted);
    expect(document.body.style.overflow).toBe(previousOverflow);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
  });
});
