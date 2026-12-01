// @vitest-environment jsdom
/**
 * 【v54/T03】编辑器四合一新增断言：
 * ① 点「下一个」不 focus、setSelectionRange 仍调用；
 * ② editor-toolbar 在 editor-search-bar 之后、json-textarea 之前（DOM 顺序）；
 * ③ 全部 testid/aria 冻结清单存在；
 * ④ 源码断言 index.css 禁选规则与 .desc-scroll / textarea:focus 共存。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JsonEditDialog from '../src/components/workspace/JsonEditDialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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

async function change(element: Element, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function byTestId(id: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${id}"]`);
  expect(element, `找不到 ${id}`).not.toBeNull();
  return element as HTMLElement;
}

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

const text = 'alpha\nbeta\nalpha\ntarget line';

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

async function mountEditor(): Promise<void> {
  await render(React.createElement(JsonEditDialog, {
    title: 'config.json', nodeId: 'n1', initialText: text,
    onCancel: vi.fn(), onSave: vi.fn(async () => ({ ok: true as const })),
  }));
}

describe('v54/T03 · 点下一个不弹键盘', () => {
  it('search-next 后 focus 未被调用，setSelectionRange 仍被调用', async () => {
    await mountEditor();
    const textarea = byTestId('json-textarea') as HTMLTextAreaElement;
    const focus = vi.spyOn(textarea, 'focus');
    const setSelection = vi.spyOn(textarea, 'setSelectionRange');

    await change(byTestId('search-input'), 'alpha');
    await click(byTestId('search-next'));
    expect(focus).not.toHaveBeenCalled();
    expect(setSelection).toHaveBeenCalledWith(text.indexOf('alpha'), text.indexOf('alpha') + 5);
  });
});

describe('v54/T03 · 工具条 DOM 顺序与冻结契约', () => {
  it('editor-toolbar 在 editor-search-bar 之后、json-textarea 之前', async () => {
    await mountEditor();
    const bar = byTestId('editor-search-bar');
    const toolbar = byTestId('editor-toolbar');
    const textarea = byTestId('json-textarea');
    // compareDocumentPosition：DOCUMENT_POSITION_FOLLOWING = 4。
    expect(bar.compareDocumentPosition(toolbar) & 4).toBe(4);
    expect(toolbar.compareDocumentPosition(textarea) & 4).toBe(4);
  });

  it('冻结 testid / aria 清单逐字存在', async () => {
    await mountEditor();
    // search-count 仅在 hasQuery 时渲染，先输入关键词再核对清单。
    await change(byTestId('search-input'), 'alpha');
    for (const id of [
      'edit-dialog-fullscreen', 'editor-search-bar', 'search-input', 'editor-toolbar',
      'search-prev', 'search-next', 'search-count', 'replace-one', 'replace-all',
      'json-textarea',
    ]) {
      expect(document.querySelector(`[data-testid="${id}"]`), `缺 ${id}`).not.toBeNull();
    }
    expect(document.querySelector('[aria-label="取消编辑文件"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="保存文件"]')).not.toBeNull();
  });
});

describe('v54/T03 · CSS 禁选与既有规则共存', () => {
  it('index.css 含 .fm-node-list 禁选/callout、.pack-overlay-scroll，且 desc-scroll/textarea:focus 零改', () => {
    const css = read('src/index.css');
    expect(css).toMatch(/\.fm-node-list,\s*\.fm-node-list \*\s*\{[^}]*user-select:\s*none/);
    expect(css).toContain('-webkit-touch-callout: none');
    expect(css).toMatch(/\.pack-overlay-scroll\s*\{[^}]*background:\s*transparent/);
    // 既有两条规则逐字保留。
    expect(css).toMatch(/\.desc-scroll\s*\{[^}]*user-select:\s*text/);
    expect(css).toContain('textarea:focus');
    expect(css).toContain('font-size: 16px !important');
    // 禁选规则不误伤说明区：两条选择器分属不同声明块。
    const noSelectBlock = css.slice(css.indexOf('.fm-node-list,'), css.indexOf('-webkit-touch-callout: none') + 40);
    expect(noSelectBlock).not.toContain('.desc-scroll');
  });
});
