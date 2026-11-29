// @vitest-environment jsdom
/** 【v14 / iOS 实机增量】UI 层回归：两个入口、大白话说明/实时预览、菜单滚动锁定与安全区定位。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BatchSuffixDialog from '../src/components/workspace/BatchSuffixDialog';
import LibraryActionsMenu, {
  type LibraryActionsMenuProps,
} from '../src/components/workspace/LibraryActionsMenu';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const appMocks = vi.hoisted(() => {
  const base: Record<string, unknown> = {
    appendNameSuffixToAll: vi.fn(async () => ({ total: 3, updated: 3, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 2, updated: 2, skipped: 0, failed: 0 })),
    checkUpdates: vi.fn(async () => undefined),
    exportLibrary: vi.fn(),
    clearLocalLibrary: vi.fn(),
    togglePackSelect: vi.fn(),
  };
  return {
    state: {
      localMods: [] as LocalMod[],
      selectedPackIds: [] as string[],
      checkingIds: [] as string[],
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
    rootFolder: 'CP', source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', groupPath: 'Mods',
  };
}

function menuProps(overrides: Partial<LibraryActionsMenuProps> = {}): LibraryActionsMenuProps {
  return {
    sort: 'name', exportFormat: 'md', showIds: false, onToggleSort: vi.fn(), onToggleIds: vi.fn(),
    onExportFormatChange: vi.fn(), onExport: vi.fn(), onClear: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('v14 · LibraryActionsMenu 两个入口', () => {
  it('V14-4 新增「只改勾选模组名称」行：副标题回显、回调、关闭；原「批量追加名称后缀」不变', async () => {
    const onBatchAppendSuffix = vi.fn();
    const onBatchAppendSuffixSelected = vi.fn();
    const props = menuProps({
      onBatchAppendSuffix, onBatchAppendSuffixSelected, selectedCount: 2,
    });
    const element = React.createElement(LibraryActionsMenu, props);
    const mounted = mount(element);
    await render(mounted, element);
    await click(byLabel('更多操作'));

    const allRow = byText('批量追加名称后缀');
    const selectedRow = byText('只改勾选模组名称');
    expect(allRow.textContent).toContain('追加到全部本地模组');
    expect(selectedRow.textContent).toContain('已勾选 2 个');
    expect((selectedRow as HTMLButtonElement).disabled).toBe(false);

    await click(selectedRow);
    expect(onBatchAppendSuffixSelected).toHaveBeenCalledTimes(1);
    expect(onBatchAppendSuffix).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await unmount(mounted);
  });

  it('V14-5 未勾选时新行提示「请先勾选模组」并禁用；未传回调时不渲染（旧 DOM 契约）', async () => {
    const onBatchAppendSuffix = vi.fn();
    const props = menuProps({
      onBatchAppendSuffix, onBatchAppendSuffixSelected: vi.fn(),
      selectedCount: 0, selectedSuffixDisabled: true,
    });
    const element = React.createElement(LibraryActionsMenu, props);
    const mounted = mount(element);
    await render(mounted, element);
    await click(byLabel('更多操作'));
    const selectedRow = byText('只改勾选模组名称') as HTMLButtonElement;
    expect(selectedRow.textContent).toContain('请先勾选模组');
    expect(selectedRow.disabled).toBe(true);
    await click(selectedRow);
    expect(onBatchAppendSuffix).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await unmount(mounted);

    const legacyProps = menuProps({ onBatchAppendSuffix: vi.fn() });
    const legacyElement = React.createElement(LibraryActionsMenu, legacyProps);
    const legacyMounted = mount(legacyElement);
    await render(legacyMounted, legacyElement);
    await click(byLabel('更多操作'));
    expect(document.body.textContent).not.toContain('只改勾选模组名称');
    await unmount(legacyMounted);
  });
});

describe('v14 · BatchSuffixDialog 大白话与实时预览', () => {
  it('V14-6 selected scope：说明按已勾选措辞，预览随输入更新，确认文案同步', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onConfirm = vi.fn(async () => ({ total: 1, updated: 1, skipped: 0, failed: 0 }));
    const element = React.createElement(BatchSuffixDialog, {
      mods: [makeMod('a', 'Alpha')],
      total: 1,
      scope: 'selected',
      sampleName: '[AT] Junimo Sprinklers',
      onCancel: vi.fn(),
      onConfirm,
    });
    const mounted = mount(element);
    await render(mounted, element);

    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('已勾选的 1 个模组');
    expect(dialog.textContent).toContain('只会改模组显示名称');
    expect(dialog.textContent).toContain('首尾空白会自动去除');
    const preview = document.querySelector('[data-testid="batch-suffix-preview"]') as HTMLElement;
    expect(preview.textContent).toContain('输入文字后，这里会显示改名后的效果');

    await change(byLabel('后缀文本'), '  汉化版  ');
    expect(preview.textContent).toContain('[AT] Junimo Sprinklers');
    expect(preview.textContent).toContain('→');
    expect(preview.textContent).toContain('[AT] Junimo Sprinklers 汉化版');
    expect(dialog.textContent).toContain('已勾选的 1 个');

    await click(byLabel('确认批量追加后缀'));
    expect(confirmSpy.mock.calls[0][0]).toContain('已勾选的 1 个模组');
    expect(onConfirm).toHaveBeenCalledWith('汉化版');
    await unmount(mounted);
  });

  it('V14-7 all scope：保持「全部 N 个」措辞，无 sampleName 时使用固定示例名', async () => {
    const element = React.createElement(BatchSuffixDialog, {
      mods: [], total: 3, scope: 'all', onCancel: vi.fn(),
      onConfirm: vi.fn(async () => ({ total: 3, updated: 3, skipped: 0, failed: 0 })),
    });
    const mounted = mount(element);
    await render(mounted, element);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('全部 3 个模组');
    await change(byLabel('后缀文本'), '汉化版');
    const preview = document.querySelector('[data-testid="batch-suffix-preview"]') as HTMLElement;
    expect(preview.textContent).toContain('[AT] Junimo Sprinklers');
    expect(preview.textContent).toContain('→');
    expect(preview.textContent).toContain('[AT] Junimo Sprinklers 汉化版');
    await unmount(mounted);
  });
});

describe('v14 · LocalModLibrary 两入口联动', () => {
  it('V14-8 勾选入口走 Selected、全量入口走 All；弹窗 mods/total 按 scope 过滤', async () => {
    const allMock = appMocks.actions.appendNameSuffixToAll as ReturnType<typeof vi.fn>;
    const selectedMock = appMocks.actions.appendNameSuffixToSelected as ReturnType<typeof vi.fn>;
    allMock.mockClear();
    selectedMock.mockClear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    appMocks.state.localMods = [
      makeMod('a', 'Alpha'), makeMod('b', 'Beta'), makeMod('c', 'Gamma'),
    ];
    appMocks.state.selectedPackIds = ['a', 'c'];

    const element = React.createElement(LocalModLibrary, { onGoPack: vi.fn() });
    const mounted = mount(element);
    await render(mounted, element);

    await click(byLabel('更多操作'));
    await click(byText('只改勾选模组名称'));
    let dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('已勾选的 2 个模组');
    expect(dialog.textContent).toContain('Alpha');
    await change(byLabel('后缀文本'), '汉化版');
    await click(byLabel('确认批量追加后缀'));
    expect(selectedMock).toHaveBeenCalledWith('汉化版');
    expect(allMock).not.toHaveBeenCalled();

    await click(byLabel('更多操作'));
    await click(byText('批量追加名称后缀'));
    dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('全部 3 个模组');
    await change(byLabel('后缀文本'), '版');
    await click(byLabel('确认批量追加后缀'));
    expect(allMock).toHaveBeenCalledWith('版');
    expect(selectedMock).toHaveBeenCalledTimes(1);
    await unmount(mounted);
  });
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
