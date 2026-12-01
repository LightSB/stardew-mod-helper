// @vitest-environment jsdom
/**
 * v29 增量回归：
 *  R1 文件夹树 6 档浅色层级配色、树内模组卡片同口径取色（本地库 + 搜索页）；
 *  R2 两个全文编辑弹窗的文本搜索：计数、大小写不敏感、循环定位、特殊字符、空词禁用。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JsonEditDialog from '../src/components/workspace/JsonEditDialog';
import FolderTreeNodeRow from '../src/components/workspace/FolderTreeNodeRow';
import LibrarySearch from '../src/components/workspace/LibrarySearch';
import LocalModCard from '../src/components/workspace/LocalModCard';
import ManifestEditDialog from '../src/components/workspace/ManifestEditDialog';
import { findTextMatches } from '../src/hooks/useTextSearch';
import type { AppState } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';
import { FOLDER_BG_VARS, folderBackground } from '../src/utils/folderBackground';
import { buildFolderTree } from '../src/utils/folderTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  state: {
    apiKey: '', keyStatus: 'valid' as const, tier: 'standard' as const,
    selectedPackIds: [] as string[], selectedUpdateIds: [] as string[], checkingIds: [] as string[],
    localMods: [] as LocalMod[], librarySearch: { query: '' },
    explorer: { modId: null as string | null, path: [] as string[] },
    librarySearchScrollY: 0,
  },
  actions: {
    togglePackSelect: vi.fn(), checkOneUpdate: vi.fn(async () => undefined),
    openFolder: vi.fn(), removeLocalMod: vi.fn(), writeManifest: vi.fn(async () => ({ ok: true })),
    setSearchScrollY: vi.fn(), setLibraryQuery: vi.fn(), selectByIds: vi.fn(),
    setPackSelect: vi.fn(),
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

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1', name: 'Alpha Mod', author: 'Tester', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 2, totalSize: 1024,
    rootFolder: 'AlphaFolder', groupPath: 'Mods/功能', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z', ...overrides,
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
  await act(async () => { (element as HTMLElement).click(); });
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

function byTestId(id: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${id}"]`);
  expect(element, `找不到 ${id}`).not.toBeNull();
  return element as HTMLElement;
}

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.localMods = [];
  mocks.state.selectedPackIds = [];
  mocks.state.selectedUpdateIds = [];
  mocks.state.checkingIds = [];
  mocks.state.librarySearch = { query: '' };
  mocks.state.explorer = { modId: null, path: [] };
});

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

describe('v29/R1 · 文件夹树 6 档层级配色', () => {
  it('folderBackground 覆盖 0~5；溢出取最后一档、负数/NaN 回退 0、小数向下取整', () => {
    expect(FOLDER_BG_VARS).toHaveLength(6);
    for (let level = 0; level < 6; level += 1) {
      expect(folderBackground(level)).toBe(`var(--folder-bg-${level})`);
    }
    expect(folderBackground(9)).toBe('var(--folder-bg-5)');
    expect(folderBackground(-3)).toBe('var(--folder-bg-0)');
    expect(folderBackground(Number.NaN)).toBe('var(--folder-bg-0)');
    expect(folderBackground(2.9)).toBe('var(--folder-bg-2)');
  });

  it('浅色/暗色各 6 档均为同一绿色系、明度单调递减、无纯白与刺眼深色', () => {
    const css = read('src/index.css');
    const light = css.slice(css.indexOf(':root {'), css.indexOf(':root.dark'));
    const dark = css.slice(css.indexOf(':root.dark'));
    const levels = [0, 1, 2, 3, 4, 5];

    const values = (scope: string): string[] => levels.map((level) => {
      const match = scope.match(new RegExp(`--folder-bg-${level}:\\s*([^;]+);`));
      expect(match, `--folder-bg-${level}`).not.toBeNull();
      expect(match![1]).toContain('linear-gradient');
      return match![1].trim();
    });
    const firstRgb = (value: string): [number, number, number] => {
      const hex = value.match(/#([0-9A-Fa-f]{6})/);
      if (hex) {
        return [0, 2, 4].map((offset) => parseInt(hex[1].slice(offset, offset + 2), 16)) as [
          number, number, number,
        ];
      }
      const rgba = value.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      expect(rgba, value).not.toBeNull();
      return [Number(rgba![1]), Number(rgba![2]), Number(rgba![3])];
    };

    for (const [scope, sumRange] of [
      [values(light), [500, 760]],
      [values(dark), [70, 160]],
    ] as const) {
      const sums = scope.map((value, level) => {
        const [red, green, blue] = firstRgb(value);
        // 同一绿色系：G 通道主导；明度逐级递减且相邻温和。
        expect(green, `第 ${level} 档应偏绿`).toBeGreaterThan(red);
        expect(green, `第 ${level} 档应偏绿`).toBeGreaterThan(blue);
        return red + green + blue;
      });
      for (let index = 1; index < sums.length; index += 1) {
        expect(sums[index], '明度应单调递减').toBeLessThan(sums[index - 1]);
        expect(sums[index - 1] - sums[index], '相邻差异应温和').toBeLessThan(30);
      }
      for (const sum of sums) {
        expect(sum).toBeGreaterThan(sumRange[0]);
        expect(sum).toBeLessThan(sumRange[1]);
      }
    }
    for (const value of values(light)) {
      expect(value.toUpperCase()).not.toContain('#FFFFFF');
      expect(value).not.toContain('#fff');
    }
    expect(dark).toContain('rgba(');
    expect(css).toContain('color: var(--app-text)');
  });

  it('树节点按 depth 取色，树内卡片深一级；无 depth 的卡片保持原样', async () => {
    const mod = makeMod({ groupPath: 'Mods' });
    const node = buildFolderTree([mod]).roots[0];
    await render(React.createElement(FolderTreeNodeRow, {
      node, depth: 0, sort: 'name', checkedKeys: new Set<string>(),
      expandMode: 'all', expandedOverrides: {},
      onToggleCheck: vi.fn(), onToggleExpand: vi.fn(),
    }));
    const folder = document.querySelector(`[aria-label="文件夹 ${node.name}"]`) as HTMLElement;
    expect(folder.getAttribute('style')).toContain('background: var(--folder-bg-0)');
    const card = document.querySelector(`[aria-label="本地模组 ${mod.name}"]`) as HTMLElement;
    expect(card.getAttribute('style')).toContain('background: var(--folder-bg-1)');

    await cleanup();
    await render(React.createElement(LocalModCard, { mod }));
    const standalone = document.querySelector(`[aria-label="本地模组 ${mod.name}"]`) as HTMLElement;
    expect(standalone.getAttribute('style') ?? '').not.toContain('folder-bg');

    await cleanup();
    await render(React.createElement(LocalModCard, { mod, depth: 5 }));
    const deep = document.querySelector(`[aria-label="本地模组 ${mod.name}"]`) as HTMLElement;
    expect(deep.getAttribute('style')).toContain('background: var(--folder-bg-5)');
  });

  it('搜索页层级树与本地库使用同一套变量：父文件夹 0 档、模组行 1 档', async () => {
    mocks.state.localMods = [makeMod()];
    await render(React.createElement(LibrarySearch, { onGoPack: vi.fn() }));
    const folder = document.querySelector('[aria-label="文件夹单元 功能"]') as HTMLElement;
    expect(folder.getAttribute('style')).toContain('background: var(--folder-bg-0)');

    await click(document.querySelector('[aria-label="展开 功能"]') as HTMLElement);
    const modRow = document.querySelector('[aria-label="模组 AlphaFolder"]') as HTMLElement;
    expect(modRow.getAttribute('style')).toContain('background: var(--folder-bg-1)');
  });
});

describe('v29/R2 · 编辑弹窗文本搜索', () => {
  const TEXT = '{"alpha": "Alpha 值", "note": "alpha beta"}';

  it('findTextMatches 大小写不敏感、非重叠、特殊字符按字面匹配', () => {
    expect(findTextMatches(TEXT, 'ALPHA').map((item) => [item.start, item.end]))
      .toEqual(findTextMatches(TEXT, 'alpha').map((item) => [item.start, item.end]));
    expect(findTextMatches(TEXT, 'alpha')).toHaveLength(3);
    expect(findTextMatches(TEXT, '')).toEqual([]);
    expect(findTextMatches(TEXT, '[')).toEqual([]);
    expect(findTextMatches('{"a": "[x(", "b": "[y("}', '[')).toHaveLength(2);
    expect(findTextMatches('{"a": "[x(", "b": "[y("}', '(')).toHaveLength(2);
  });

  it.each([
    ['json' as const, JsonEditDialog, 'json-textarea'],
    ['manifest' as const, ManifestEditDialog, 'manifest-textarea'],
  ])('%s 弹窗：计数实时更新、空词隐藏计数且按钮禁用', async (_kind, Dialog, textareaId) => {
    const onSave = vi.fn(async () => ({ ok: true as const }));
    await render(React.createElement(Dialog, {
      title: 'config.json', nodeId: 'n1', initialText: TEXT, onCancel: vi.fn(), onSave,
    }));

    expect(document.querySelector('[data-testid="search-count"]')).toBeNull();
    expect((byTestId('search-prev') as HTMLButtonElement).disabled).toBe(true);
    expect((byTestId('search-next') as HTMLButtonElement).disabled).toBe(true);

    await change(byTestId('search-input'), 'ALPHA');
    expect(byTestId('search-count').textContent).toBe('0 / 3');
    expect((byTestId('search-prev') as HTMLButtonElement).disabled).toBe(false);

    await change(byTestId('search-input'), 'not-there');
    expect(byTestId('search-count').textContent).toBe('无匹配');
    expect((byTestId('search-next') as HTMLButtonElement).disabled).toBe(true);

    await change(byTestId('search-input'), 'alpha');
    await change(byTestId(textareaId), `${TEXT} alpha`);
    expect(byTestId('search-count').textContent).toBe('0 / 4');

    await change(byTestId('search-input'), '');
    expect(document.querySelector('[data-testid="search-count"]')).toBeNull();
    expect((byTestId('search-prev') as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ['json' as const, JsonEditDialog, 'json-textarea'],
    ['manifest' as const, ManifestEditDialog, 'manifest-textarea'],
  ])('%s 弹窗：上一个/下一个循环并用 setSelectionRange 定位到匹配', async (_kind, Dialog, textareaId) => {
    await render(React.createElement(Dialog, {
      title: 'config.json', nodeId: 'n1', initialText: TEXT, onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    await change(byTestId('search-input'), 'alpha');
    const textarea = byTestId(textareaId) as HTMLTextAreaElement;
    const setSelection = vi.spyOn(textarea, 'setSelectionRange');
    const focusSpy = vi.spyOn(textarea, 'focus');
    const expected = findTextMatches(TEXT, 'alpha');

    await click(byTestId('search-next'));
    expect(byTestId('search-count').textContent).toBe('1 / 3');
    expect(setSelection).toHaveBeenLastCalledWith(expected[0].start, expected[0].end);
    // 【v54/A1 同类】move() 已去掉 focus()：点上一个/下一个不弹键盘；setSelectionRange 断言零改。
    expect(focusSpy).not.toHaveBeenCalled();

    await click(byTestId('search-next'));
    await click(byTestId('search-next'));
    expect(byTestId('search-count').textContent).toBe('3 / 3');
    expect(setSelection).toHaveBeenLastCalledWith(
      expected[2].start, expected[2].end,
    );

    await click(byTestId('search-next'));
    expect(byTestId('search-count').textContent).toBe('1 / 3');
    expect(setSelection).toHaveBeenLastCalledWith(expected[0].start, expected[0].end);

    await click(byTestId('search-prev'));
    expect(byTestId('search-count').textContent).toBe('3 / 3');
    expect(setSelection).toHaveBeenLastCalledWith(
      expected[2].start, expected[2].end,
    );
  });

  it('搜索栏不遮挡底部按钮；保存/取消与 readError 逻辑保持不变', async () => {
    const onCancel = vi.fn();
    const onSave = vi.fn(async () => ({ ok: true as const }));
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: TEXT, readError: '读取失败示例',
      onCancel, onSave,
    }));
    const bar = byTestId('editor-search-bar');
    const textarea = byTestId('json-textarea');
    expect(bar.className).not.toContain('fixed');
    expect(bar.className).not.toContain('sticky');
    expect(bar.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await change(byTestId('search-input'), 'alpha');
    await click(document.querySelector('[aria-label="保存文件"]') as HTMLElement);
    expect(onSave).toHaveBeenCalledWith('n1', TEXT);
    expect(onCancel).toHaveBeenCalled();
  });
});
