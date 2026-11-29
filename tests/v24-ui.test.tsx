// @vitest-environment jsdom
/**
 * v24 UI 专项回归：
 * R1 showIds 展开态 localStorage 持久化并经菜单写回；
 * R4 文件夹名完整显示（无 truncate）；
 * R5 检测按钮短文案「检测所选（N）」+ 三按钮等高单行；
 * R6 StatusBar 字体按钮契约与 CSS @font-face / data-font 选择器。
 * 仅 mock useApp / useToast，useLocalStorage 走真实实现。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPanel from '../src/components/SettingsPanel';
import LocalModLibrary from '../src/components/workspace/LocalModLibrary';
import { APP_CONFIG } from '../src/config';
import type { AppState } from '../src/types/domain';
import type { FolderTreeUiState, LocalMod, SortMode } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    apiKey: '', keyStatus: 'valid', tier: 'standard', userName: null, keyMessage: '',
    idsInput: '', mods: [], loadingIds: [], loadErrors: {}, selectedFiles: {}, includeChinese: {},
    history: [], theme: 'light', fontMode: 'system' as 'system' | 'custom', tab: 'workspace',
    localMods: [] as LocalMod[],
    selectedPackIds: [] as string[],
    selectedUpdateIds: [] as string[],
    librarySort: 'name' as SortMode,
    folderTreeUi: {
      checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {},
    } as FolderTreeUiState,
    librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    checkingIds: [] as string[],
    uploadProgress: null, packProgress: null,
    libraryHydrated: true, libraryScrollY: 0, librarySearchScrollY: 0, lastParseIssues: [],
  },
  actions: {
    setLibraryScrollY: vi.fn(), setSearchScrollY: vi.fn(),
    uploadFolderZip: vi.fn(async () => undefined), uploadSingleZips: vi.fn(async () => undefined),
    togglePackSelect: vi.fn(), setPackSelect: vi.fn(), removeLocalMod: vi.fn(),
    checkUpdates: vi.fn(async () => undefined), checkOneUpdate: vi.fn(async () => undefined),
    setLibraryQuery: vi.fn(), openFolder: vi.fn(),
    navigateInto: vi.fn(), navigateUp: vi.fn(), closeFolder: vi.fn(),
    pickFilesIntoNode: vi.fn(async () => undefined), addFolderIntoNode: vi.fn(),
    renameNode: vi.fn(), deleteNode: vi.fn(),
    writeManifest: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    writeTextFile: vi.fn(async () => ({ ok: true, mod: null as unknown as LocalMod })),
    appendNameSuffixToAll: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    appendNameSuffixToSelected: vi.fn(async () => ({ total: 0, updated: 0, skipped: 0, failed: 0 })),
    exportLibrary: vi.fn(), clearLocalLibrary: vi.fn(),
    copyOutdatedIds: vi.fn(async () => undefined),
    toggleUpdateSelect: vi.fn(), setUpdateSelect: vi.fn(),
    setLibrarySort: vi.fn((_sort: SortMode) => undefined),
    setFolderCheck: vi.fn(), clearFolderCheck: vi.fn(),
    setFolderExpandMode: vi.fn(), toggleFolderExpand: vi.fn(),
    selectByIds: vi.fn(), clearPackSelection: vi.fn(),
    setFontMode: vi.fn((_mode: 'system' | 'custom') => undefined),
    setTheme: vi.fn(), setTab: vi.fn(),
  },
}));

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({ state: mocks.state as unknown as AppState, actions: mocks.actions }),
}));
vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: vi.fn(), toasts: [], dismissToast: vi.fn() }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeMod(id: string, groupPath: string, rootFolder: string): LocalMod {
  return {
    id, name: `Mod ${id}`, author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [Number(id.replace(/\D/g, '')) || 1],
    fileTree: [], fileCount: 1, totalSize: 0, rootFolder, groupPath,
    source: 'folder-zip', uniqueId: id, updateStatus: 'latest', updateInfo: null,
    checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
  };
}

async function render(element: React.ReactElement): Promise<void> {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(element); });
}

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 aria-label=${label}`).not.toBeNull();
  return element as HTMLElement;
}

function byText(selector: string, text: string): HTMLElement {
  const element = Array.from(document.querySelectorAll(selector))
    .find((node) => (node.textContent ?? '').includes(text));
  expect(element, `找不到文本 ${text}`).not.toBeNull();
  return element as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.librarySort = 'name';
  mocks.state.fontMode = 'system';
  mocks.state.theme = 'light';
  mocks.state.checkingIds = [];
  mocks.state.folderTreeUi = { checkedFolderKeys: [], expandMode: 'default', expandedOverrides: {} };
});

afterEach(async () => {
  await cleanup();
});

describe('v24/R1 · 按 ID 勾选面板展开态持久化', () => {
  it('U1 从 localStorage 初始化展开态；菜单切换后写回 localStorage', async () => {
    mocks.state.localMods = [makeMod('m1', 'Mods/A', 'Alpha')];

    localStorage.setItem(APP_CONFIG.storageKeys.showIds, JSON.stringify(true));
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).not.toBeNull();
    await cleanup();

    localStorage.setItem(APP_CONFIG.storageKeys.showIds, JSON.stringify(false));
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).toBeNull();

    await click(byLabel('更多操作'));
    await click(byText('[role="menuitem"]', '按 ID 勾选'));
    expect(JSON.parse(localStorage.getItem(APP_CONFIG.storageKeys.showIds) ?? 'null')).toBe(true);
    expect(document.querySelector('[aria-label="按 ID 勾选模组"]')).not.toBeNull();
  });

  it('U1b 存储键契约固定为 sdmh.showIds', () => {
    expect(APP_CONFIG.storageKeys.showIds).toBe('sdmh.showIds');
  });
});

describe('v24/R4 · 文件夹名完整显示', () => {
  it('U2 长文件夹名不被 truncate，className 含 break-words / min-w-0', async () => {
    const longName = '超长文件夹名称'.repeat(20);
    mocks.state.localMods = [makeMod('m1', `Mods/${longName}`, longName)];
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));

    const row = byText('span', longName);
    expect(row.textContent).toContain(longName);
    expect(row.className).toContain('break-words');
    expect(row.className).toContain('min-w-0');
    expect(row.className).not.toContain('truncate');

    const source = readFileSync(
      join(process.cwd(), 'src/components/workspace/FolderTreeNodeRow.tsx'), 'utf-8',
    );
    expect(source).toContain('min-w-0 break-words leading-snug');
    expect(source).not.toMatch(/className="[^"]*break-words[^"]*truncate/);
  });
});

describe('v24/R5 · 检测按钮形状与短文案', () => {
  it('U3 勾选后显示「检测所选（N）」，三按钮统一 h-11 + whitespace-nowrap', async () => {
    mocks.state.localMods = [
      makeMod('m1', 'Mods/A', 'Alpha'),
      makeMod('m2', 'Mods/A', 'Beta'),
    ];
    mocks.state.folderTreeUi = {
      checkedFolderKeys: ['folder:A'], expandMode: 'default', expandedOverrides: {},
    };
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));

    const detect = byText('button', '检测所选（1）');
    expect(detect.textContent).toBe('检测所选（1）');
    expect(detect.getAttribute('aria-label')).toBe('检测所选（1）');
    const pack = byText('button', '打包所选');
    const more = byLabel('更多操作');
    for (const button of [detect, pack, more]) {
      expect(button.className).toContain('h-11');
      expect(button.className).toContain('whitespace-nowrap');
      expect(button.className).toContain('w-full');
    }
    expect(mocks.state.localMods.length).toBe(2);
  });

  it('U4 0 勾选显示「检测全部」，文案不含「个文件夹」', async () => {
    mocks.state.localMods = [makeMod('m1', 'Mods/A', 'Alpha')];
    await render(React.createElement(LocalModLibrary, { onGoPack: vi.fn() }));
    const detect = byText('button', '检测全部');
    expect(detect.textContent).toBe('检测全部');
    expect(document.body.textContent).not.toContain('个文件夹');
  });
});

describe('v24/R6 · 字体按钮与 CSS 契约（v40 移入设置页）', () => {
  it('U5 设置页字体按钮按 fontMode 切换 aria-label / aria-pressed 并调用 setFontMode', async () => {
    mocks.state.fontMode = 'system';
    await render(React.createElement(SettingsPanel));
    const systemButton = byLabel('切换到犬神志字体');
    expect(systemButton.getAttribute('aria-pressed')).toBe('false');
    await click(systemButton);
    expect(mocks.actions.setFontMode).toHaveBeenCalledWith('custom');
    await cleanup();

    mocks.state.fontMode = 'custom';
    await render(React.createElement(SettingsPanel));
    // 分段按钮的 aria-pressed 表示「当前是否已选中该模式」，与旧单切换按钮语义不同。
    expect(byLabel('切换到犬神志字体').getAttribute('aria-pressed')).toBe('true');
    const customButton = byLabel('切换到系统字体');
    expect(customButton.getAttribute('aria-pressed')).toBe('false');
    await click(customButton);
    expect(mocks.actions.setFontMode).toHaveBeenLastCalledWith('system');
  });

  it('U6 index.css 含 @font-face 与 data-font 选择器，字体不进 PWA precache', () => {
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf-8');
    expect(css).toContain('@font-face');
    expect(css).toContain("font-family: 'InugamiPro'");
    expect(css).toContain('/fonts/InugamiPro85.woff2');
    expect(css).toContain('font-display: swap');
    expect(css).toContain("html[data-font='custom'] body");

    const vite = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf-8');
    expect(vite).not.toContain('fonts/**');
    expect(APP_CONFIG.storageKeys.fontMode).toBe('sdmh.fontMode');
  });
});
