// @vitest-environment jsdom
/**
 * v12 线上实测 Bug 回归测试：
 * Bug 1（P0）：SEARCH_MODS_QUERY 移除 Nexus v2 User 类型不存在的 tagline/username；
 *             模拟 GraphQL errors 返回 []，无 errors 时正常返回节点且不改已验证的调用契约。
 * Bug 2：导出格式改用纯 button 选择区，规避 iOS Safari 原生 select 滚轮误关菜单。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LibraryActionsMenu, {
  type LibraryActionsMenuProps,
  type SortMode,
} from '../src/components/workspace/LibraryActionsMenu';
import { APP_CONFIG } from '../src/config';
import { fetchChineseTranslations, SEARCH_MODS_QUERY } from '../src/services/nexusApi';
import type { ExportFormat } from '../src/services/exportService';
import type { GraphqlSearchModNode } from '../src/types/nexus';
import {
  isChineseTranslation,
  scoreTranslationCandidate,
} from '../src/utils/chineseTranslation';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/* ------------------------------------------------------------- fetch helpers */

interface FetchCall {
  url: string;
  init: RequestInit;
}

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function captureFetch(
  impl: (url: string, init: RequestInit) => Promise<Response>,
): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return impl(String(url), init);
  }));
  return calls;
}

function bodyOf(call: FetchCall): { query: string; variables: Record<string, any> } {
  return JSON.parse(String(call.init.body));
}

const CORE = 'Stardew Valley Expanded';
const ORIGINAL_ID = 3753;

function makeNode(overrides: Partial<GraphqlSearchModNode> = {}): GraphqlSearchModNode {
  return {
    modId: 10342,
    name: `${CORE} - Chinese`,
    summary: null,
    version: '1.0.0',
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-07-05T00:00:00Z',
    author: 'Translator',
    uploader: { name: '汉化组' },
    ...overrides,
  };
}

/* =============================================== Bug 1 · P0 汉化搜索契约 */

describe('Bug 1 · GraphQL User 字段契约（P0）', () => {
  it('V12-1 SEARCH_MODS_QUERY 不含不存在的 tagline/username，只查询合法 uploader.name', () => {
    expect(SEARCH_MODS_QUERY).not.toContain('tagline');
    expect(SEARCH_MODS_QUERY).not.toContain('username');
    expect(SEARCH_MODS_QUERY).toContain('uploader { name }');
    expect(SEARCH_MODS_QUERY).toContain('$filter: ModsFilter');
    expect(SEARCH_MODS_QUERY).toContain('$count: Int');
  });

  it('V12-1b SEARCH_MODS_QUERY 与线上实测通过的字符串逐字一致（防止再引入非法字段）', () => {
    // 该字符串已用真实网络 POST https://api.nexusmods.com/v2/graphql 验证：
    // HTTP 200、无 errors、totalCount=98、nodes 含 modId 10342 "Stardew Valley Expanded - Chinese"。
    // 逐字断言可拦截 V12-1 的「不含 tagline/username」无法覆盖的新增非法字段回归。
    const liveVerifiedQuery = `query SearchChineseTranslations($filter: ModsFilter, $count: Int) {
  mods(filter: $filter, count: $count) {
    nodes { modId name summary version createdAt updatedAt author uploader { name } }
    totalCount
  }
}`;
    expect(SEARCH_MODS_QUERY).toBe(liveVerifiedQuery);
  });

  it('V12-2 模拟真实 GraphQL errors（User 无 tagline/username）时返回 []', async () => {
    const calls = captureFetch(async () => okResponse({
      errors: [
        { message: "Field 'tagline' doesn't exist on type 'User'" },
        { message: "Field 'username' doesn't exist on type 'User'" },
      ],
      data: { mods: { nodes: [makeNode()], totalCount: 98 } },
    }));

    await expect(fetchChineseTranslations(CORE, '任意key')).resolves.toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('V12-3 无 errors 时正常返回节点；WILDCARD / count / 空 key 契约不变', async () => {
    const bodyNode = makeNode({ modId: 10342 });
    const supplement = makeNode({ modId: '10343', name: `${CORE} Chinese fix` });
    const calls = captureFetch(async () => okResponse({
      data: { mods: { nodes: [bodyNode, supplement], totalCount: 98 } },
    }));

    const result = await fetchChineseTranslations(CORE, '用户key');

    expect(result).toEqual([bodyNode, supplement]);
    expect(result.map((item) => item.modId)).toEqual([10342, '10343']);
    const { query, variables } = bodyOf(calls[0]);
    expect(query).toBe(SEARCH_MODS_QUERY);
    expect(variables.filter.name[0]).toEqual({ value: CORE, op: 'WILDCARD' });
    expect(variables.filter.name[0].value).not.toContain('*');
    expect(variables.filter.gameId[0]).toEqual({ value: String(APP_CONFIG.gameId) });
    expect(variables.count).toBe(100);
    expect(variables.count).toBe(APP_CONFIG.chineseTranslations.count);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.apikey).toBeUndefined();
    expect(headers['Content-Type']).toBe('application/json');
    expect(calls[0].init.method).toBe('POST');
  });

  it('V12-4 uploader.name 纳入识别与打分，权重体系保持 +40/+30', () => {
    const node = makeNode({ name: CORE, uploader: { name: '简体中文组' } });
    expect(isChineseTranslation(node, ORIGINAL_ID)).toBe(true);
    // 强中文词 +40（仅来自 uploader.name）、核心名开头 +30；无结构加分与噪声扣分。
    expect(scoreTranslationCandidate(node, CORE, ORIGINAL_ID)).toBe(70);
  });
});

/* ============================================ Bug 2 · iOS 导出格式选择 */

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

async function clickElement(mounted: Mounted, element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function pressKey(mounted: Mounted, element: Element, key: string): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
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

async function openMenu(mounted: Mounted): Promise<void> {
  await clickElement(mounted, document.querySelector('[aria-label="更多操作"]')!);
}

function formatButtons(mounted: Mounted): HTMLElement[] {
  void mounted; // v13：菜单 Portal 到 body，查询范围扩到 document
  return Array.from(document.querySelectorAll(
    '[role="group"][aria-label="导出清单格式"] [role="menuitem"]',
  )) as HTMLElement[];
}

describe('Bug 2 · 导出格式选择（iOS Safari 原生 select 兼容）', () => {
  it('V12-5 菜单内无原生 select；三个格式 button 具备 menuitem / aria-pressed 语义', async () => {
    const props = menuProps();
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);

    expect(document.querySelector('select')).toBeNull();
    const buttons = formatButtons(mounted);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      '导出格式 MD', '导出格式 JSON', '导出格式 CSV',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'true', 'false', 'false',
    ]);
    for (const button of buttons) {
      expect(button.tagName).toBe('BUTTON');
      expect(button.className).toContain('tap-target');
    }
    await unmount(mounted);
  });

  it('V12-6 点击 JSON 触发 onExportFormatChange 且菜单不被关闭', async () => {
    const props = menuProps();
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);

    await clickElement(mounted, formatButtons(mounted)[1]);
    expect(props.onExportFormatChange).toHaveBeenCalledWith('json');
    expect(props.onExportFormatChange).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    await unmount(mounted);
  });

  it('V12-7 Enter/Space 可触发格式切换；导出主按钮仍按当前 exportFormat 调用 onExport', async () => {
    const props = menuProps({ exportFormat: 'json' as ExportFormat });
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);

    const csvButton = formatButtons(mounted)[2];
    await pressKey(mounted, csvButton, 'Enter');
    await pressKey(mounted, csvButton, ' ');
    expect(props.onExportFormatChange).toHaveBeenCalledWith('csv');
    expect(props.onExportFormatChange).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    const exportRow = Array.from(document.querySelectorAll('[role="menuitem"]'))
      .find((item) => item.querySelector('.whitespace-nowrap')?.textContent === '导出清单')!;
    await clickElement(mounted, exportRow);
    expect(props.onExport).toHaveBeenCalledWith('json');
    await unmount(mounted);
  });

  it('V12-8 点击格式按钮之外仍关闭菜单（外部点击回归）', async () => {
    const props = menuProps();
    const mounted = mount(React.createElement(LibraryActionsMenu, props));
    await render(mounted, React.createElement(LibraryActionsMenu, props));
    await openMenu(mounted);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    await clickElement(mounted, document.body);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await unmount(mounted);
  });

  it('V12-9 三个格式按钮在 mousedown+click 完整指针序列下回调正确且菜单保持展开', async () => {
    // 组件同时监听 document 的 mousedown 与 click；V12-6 只派发 click，
    // 这里补齐真实指针序列，覆盖 iOS 上外部点击监听误关菜单的根因路径。
    const cases: ReadonlyArray<{ index: number; expected: ExportFormat }> = [
      { index: 0, expected: 'md' },
      { index: 1, expected: 'json' },
      { index: 2, expected: 'csv' },
    ];
    for (const { index, expected } of cases) {
      const props = menuProps();
      const mounted = mount(React.createElement(LibraryActionsMenu, props));
      await render(mounted, React.createElement(LibraryActionsMenu, props));
      await openMenu(mounted);
      const mainButton = document.querySelector('[aria-label="更多操作"]')!;
      const formatButton = formatButtons(mounted)[index];

      await act(async () => {
        formatButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        formatButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      expect(props.onExportFormatChange).toHaveBeenCalledTimes(1);
      expect(props.onExportFormatChange).toHaveBeenCalledWith(expected);
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
      expect(mainButton.getAttribute('aria-expanded')).toBe('true');

      // 选完格式后外部点击仍应正常关闭，避免「永不关闭」式过度修复。
      await clickElement(mounted, document.body);
      expect(document.querySelector('[role="menu"]')).toBeNull();
      await unmount(mounted);
    }
  });
});
