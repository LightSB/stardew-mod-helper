// @vitest-environment jsdom
/**
 * v32 回归：
 *  1. iOS 输入字号 ≥16px 的全局 CSS 契约 + viewport 兜底；
 *  2. 查找替换（单个/全部）与定位滚动；
 *  3. 层级配色同色系明度递减（见 v29-ui 更新的配色用例）。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JsonEditDialog from '../src/components/workspace/JsonEditDialog';
import ManifestEditDialog from '../src/components/workspace/ManifestEditDialog';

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
  const proto = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

/** 【v50/T02 §9 适配】先点底栏按钮打开居中替换弹窗，输入后由弹窗「确定」提交。 */
async function replace(mode: 'one' | 'all', value: string): Promise<void> {
  await click(byTestId(mode === 'one' ? 'replace-one' : 'replace-all'));
  await change(byTestId('replace-input'), value);
  const confirm = document.querySelector('[aria-label="确定替换"]');
  expect(confirm, '替换弹窗确定按钮').not.toBeNull();
  await click(confirm!);
}

function byTestId(id: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${id}"]`);
  expect(element, `找不到 ${id}`).not.toBeNull();
  return element as HTMLElement;
}

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

describe('v32/R1 · iOS 聚焦不放大（编辑时才变大）', () => {
  it('CSS 仅在聚焦时把可输入控件字号提到 16px，排除类型不变；平时无全局 16px 规则', () => {
    const css = read('src/index.css');
    const rule = css.slice(css.indexOf("input:not([type='checkbox'])"));
    expect(rule).toContain('font-size: 16px !important');
    expect(rule).toContain("input:not([type='checkbox'])");
    expect(rule).toContain('textarea:focus');
    expect(rule).toContain('select:focus');
    expect(rule).not.toMatch(/^select\s*\{/m);
    for (const type of ['radio', 'file', 'range', 'color', 'submit', 'button', 'reset', 'image']) {
      expect(rule).toContain(`[type='${type}']`);
    }
  });

  it('viewport 含 maximum-scale=1 与 user-scalable=no 兜底', () => {
    const html = read('index.html');
    expect(html).toContain('maximum-scale=1');
    expect(html).toContain('user-scalable=no');
    expect(html).toContain('viewport-fit=cover');
  });

  it('顶栏搜索 + 底栏替换按钮 + 居中替换弹窗；testid 与 aria-label 保留，不遮挡底部按钮', async () => {
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: 'alpha', onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    const bar = byTestId('editor-search-bar');
    expect(bar.className).not.toContain('fixed');
    expect(bar.className).not.toContain('sticky');
    expect(byTestId('search-input').parentElement).toBe(bar);

    const toolbar = byTestId('editor-toolbar');
    expect(toolbar.className).toContain('flex');
    for (const id of ['search-prev', 'search-next', 'replace-one', 'replace-all']) {
      expect(byTestId(id).closest('[data-testid="editor-toolbar"]')).toBe(toolbar);
    }
    await change(byTestId('search-input'), 'alpha');
    await click(byTestId('replace-one'));
    const replaceDialog = document.querySelector('[aria-label="输入替换内容"]') as HTMLElement;
    expect(replaceDialog).toBeTruthy();
    expect(replaceDialog.className).toContain('z-[60]');
    expect(replaceDialog.className).toContain('items-center');
    expect(replaceDialog.style.display).not.toBe('none');
    expect(byTestId('replace-input').closest('[aria-label="输入替换内容"]')).toBe(replaceDialog);

    for (const id of ['search-prev', 'search-next']) {
      const button = byTestId(id);
      expect(button.className).toContain('rounded-full');
      expect(button.className).toContain('bg-brand-500/10');
      expect(button.className.split(/\s+/)).not.toContain('border');
    }
    for (const id of ['replace-one', 'replace-all']) {
      const button = byTestId(id);
      expect(button.className).toContain('rounded-full');
      expect(button.className).toContain('bg-[var(--app-surface)]');
      expect(button.className.split(/\s+/)).not.toContain('border');
    }
    for (const label of ['上一个匹配', '下一个匹配', '替换当前匹配', '替换全部匹配']) {
      expect(document.querySelector(`[aria-label="${label}"]`)).toBeTruthy();
    }
    expect(document.querySelector('[aria-label="保存文件"]')).toBeTruthy();
  });

  it.each([
    ['json' as const, JsonEditDialog, 'json-textarea'],
    ['manifest' as const, ManifestEditDialog, 'manifest-textarea'],
  ])('%s 编辑区去掉 font-mono，font-family 显式继承用户字体', async (_kind, Dialog, textareaId) => {
    await render(React.createElement(Dialog, {
      title: 'file.json', nodeId: 'n1', initialText: '{}', onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    const textarea = byTestId(textareaId);
    expect(textarea.className).not.toContain('font-mono');
    // 【v55/Q8】字号改由 --editor-code-font-size 变量统一驱动（10px），不再硬编码 text-[11px]。
    expect(textarea.style.fontSize).toBe('var(--editor-code-font-size)');
    expect(textarea.style.fontFamily).toBe('inherit');
  });
});

describe('v32/R2 · 查找替换', () => {
  const dialogs = [
    ['json' as const, JsonEditDialog, 'json-textarea'],
    ['manifest' as const, ManifestEditDialog, 'manifest-textarea'],
  ] as const;

  it.each(dialogs)('%s 弹窗：replace-one 替换当前匹配，未定位时替换第一个', async (_kind, Dialog, textareaId) => {
    const text = 'alpha alpha ALPHA';
    await render(React.createElement(Dialog, {
      title: 'file.json', nodeId: 'n1', initialText: text, onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    await change(byTestId('search-input'), 'ALPHA');
    expect(byTestId('search-count').textContent).toBe('0 / 3');

    await replace('one', 'Omega');
    expect((byTestId(textareaId) as HTMLTextAreaElement).value).toBe('Omega alpha ALPHA');
    // 替换后自动定位到下一处剩余匹配。
    expect(byTestId('search-count').textContent).toBe('1 / 2');

    await click(byTestId('search-next'));
    expect(byTestId('search-count').textContent).toBe('2 / 2');
    await replace('one', 'X');
    expect((byTestId(textareaId) as HTMLTextAreaElement).value).toBe('Omega alpha X');
  });

  it.each(dialogs)('%s 弹窗：replace-all 全部替换，大小写不敏感但替换值原样写入', async (_kind, Dialog, textareaId) => {
    await render(React.createElement(Dialog, {
      title: 'file.json', nodeId: 'n1', initialText: 'Alpha alpha ALPHA\n下一行', onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    await change(byTestId('search-input'), 'alpha');
    await replace('all', 'beta');
    expect((byTestId(textareaId) as HTMLTextAreaElement).value).toBe('beta beta beta\n下一行');
    expect(byTestId('search-count').textContent).toBe('无匹配');
  });

  it('特殊字符按字面替换，不构造正则；相同替换值不产生无意义变更', async () => {
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: 'a[b(c[b', onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    await change(byTestId('search-input'), '[');
    await replace('all', 'Q');
    expect((byTestId('json-textarea') as HTMLTextAreaElement).value).toBe('aQb(cQb');

    await cleanup();
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: 'alpha alpha', onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    await change(byTestId('search-input'), 'alpha');
    await replace('all', 'alpha');
    expect((byTestId('json-textarea') as HTMLTextAreaElement).value).toBe('alpha alpha');
  });

  it('空关键词或无匹配时替换按钮禁用；有匹配时可用', async () => {
    await render(React.createElement(ManifestEditDialog, {
      title: 'manifest.json', nodeId: 'n1', initialText: 'alpha', onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    expect((byTestId('replace-one') as HTMLButtonElement).disabled).toBe(true);
    expect((byTestId('replace-all') as HTMLButtonElement).disabled).toBe(true);

    await change(byTestId('search-input'), 'not-there');
    expect((byTestId('replace-one') as HTMLButtonElement).disabled).toBe(true);

    await change(byTestId('search-input'), 'alpha');
    expect((byTestId('replace-one') as HTMLButtonElement).disabled).toBe(false);
    expect((byTestId('replace-all') as HTMLButtonElement).disabled).toBe(false);
  });

  it('点下一个时选中匹配并把该行滚动进可视区', async () => {
    const text = 'line0\nline1\nline2\nline3\n需要定位的 ALPHA\nline5';
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: text, onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    const textarea = byTestId('json-textarea') as HTMLTextAreaElement;
    let scrollTop = 0;
    Object.defineProperty(textarea, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value; },
    });
    const setSelection = vi.spyOn(textarea, 'setSelectionRange');
    const focus = vi.spyOn(textarea, 'focus');

    await change(byTestId('search-input'), 'ALPHA');
    await click(byTestId('search-next'));
    expect(byTestId('search-count').textContent).toBe('1 / 1');
    expect(setSelection).toHaveBeenCalledWith(text.indexOf('ALPHA'), text.indexOf('ALPHA') + 5);
    // 【v54/A1】move() 已去掉 focus()：点「下一个」不弹键盘；setSelection / scrollTop 断言零改。
    expect(focus).not.toHaveBeenCalled();
    expect(scrollTop).toBeGreaterThan(0);
  });

  it('line-height 为无单位倍数时按聚焦后的 16px 计算 scrollTop，字号跳变不对齐', async () => {
    const text = 'a\nb\nc\nd\nTARGET';
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: text, onCancel: vi.fn(),
      onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    const textarea = byTestId('json-textarea') as HTMLTextAreaElement;
    let scrollTop = 0;
    Object.defineProperty(textarea, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value; },
    });
    const setSelection = vi.spyOn(textarea, 'setSelectionRange');
    const original = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      if (element === textarea) {
        return { fontSize: '16px', lineHeight: '1.625' } as unknown as CSSStyleDeclaration;
      }
      return original(element);
    });

    await change(byTestId('search-input'), 'TARGET');
    await click(byTestId('search-next'));
    expect(setSelection).toHaveBeenCalledWith(
      text.indexOf('TARGET'), text.indexOf('TARGET') + 6,
    );
    // 1.625 × 16px = 26px，第 4 行 → 4×26 + 26。
    expect(scrollTop).toBe(130);
  });
});
