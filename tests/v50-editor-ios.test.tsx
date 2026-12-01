// @vitest-environment jsdom
/** 【v50/T02】新编辑器页面：顶栏 / 行号 / 底栏 / 居中替换弹窗 / iOS 可视区适配 / 两弹窗共用。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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

function byTestId(id: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${id}"]`);
  expect(element, `找不到 ${id}`).not.toBeNull();
  return element as HTMLElement;
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function replaceDialog(): HTMLElement {
  return byLabel('输入替换内容');
}

async function confirmReplace(value: string): Promise<void> {
  await change(byTestId('replace-input'), value);
  await click(byLabel('确定替换'));
}

const dialogs = [
  ['json' as const, JsonEditDialog, 'json-textarea', '取消编辑文件', '保存文件'],
  ['manifest' as const, ManifestEditDialog, 'manifest-textarea', '取消编辑 manifest', '保存 manifest'],
] as const;

function props(kind: string, text: string, onCancel = vi.fn(), onSave = vi.fn(async () => ({ ok: true as const }))) {
  return {
    title: `${kind}.json`,
    nodeId: 'n1',
    initialText: text,
    onCancel,
    onSave,
  };
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

describe('v50/T02 · 两弹窗共用同一编辑器页面', () => {
  it.each(dialogs)('%s：顶栏取消/搜索/存储 + 正文 + 底栏五个按钮齐全', async (kind, Dialog, textareaId, cancelLabel, saveLabel) => {
    await render(React.createElement(Dialog, props(kind, '{"a":1}')));
    expect(byLabel(cancelLabel)).toBeTruthy();
    expect(byLabel(saveLabel).textContent).toContain('存储');
    expect(byTestId('editor-search-bar').contains(byTestId('search-input'))).toBe(true);

    const gutter = document.querySelector('.editor-gutter');
    expect(gutter).toBeTruthy();
    expect(gutter!.childNodes).toHaveLength(1);
    // 【v55/Q5】wrap off → soft：软换行配合行的可视行号，编辑器画面限制在手机屏内。
    expect(byTestId(textareaId).getAttribute('wrap')).toBe('soft');

    const toolbar = byTestId('editor-toolbar');
    for (const id of ['search-prev', 'search-next', 'search-count', 'replace-one', 'replace-all']) {
      if (id === 'search-count') {
        await change(byTestId('search-input'), 'a');
      }
      expect(toolbar.contains(byTestId(id)), `${id} 在底栏`).toBe(true);
    }
  });

  it.each(dialogs)('%s：行号单文本节点、与逻辑行 1:1，纵向滚动同步', async (kind, Dialog, textareaId) => {
    const text = 'line1\nline2\n\nline4';
    await render(React.createElement(Dialog, props(kind, text)));
    const gutter = document.querySelector('.editor-gutter') as HTMLElement;
    expect(gutter.childNodes).toHaveLength(1);
    expect(gutter.textContent).toBe('1\n2\n3\n4');
    expect(gutter.textContent!.split('\n')).toHaveLength(text.split('\n').length);

    const textarea = byTestId(textareaId) as HTMLTextAreaElement;
    let scrollTop = 0;
    Object.defineProperty(textarea, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value; },
    });
    let gutterScrollTop = 0;
    Object.defineProperty(gutter, 'scrollTop', {
      configurable: true,
      get: () => gutterScrollTop,
      set: (value: number) => { gutterScrollTop = value; },
    });
    scrollTop = 42;
    await act(async () => { textarea.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(gutterScrollTop).toBe(42);
  });
});

describe('v50/T02 · 替换弹窗与键盘规避', () => {
  it('点替换先 blur 当前焦点，再显示 fixed 居中 z-[60] 弹窗；确定后替换、取消不改文本', async () => {
    await render(React.createElement(JsonEditDialog, props('json', 'alpha alpha')));
    await change(byTestId('search-input'), 'alpha');
    const search = byTestId('search-input');
    search.focus();
    const blur = vi.spyOn(search, 'blur');

    await click(byTestId('replace-one'));
    expect(blur).toHaveBeenCalled();
    expect(replaceDialog().className).toContain('fixed');
    expect(replaceDialog().className).toContain('items-center');
    expect(replaceDialog().className).toContain('justify-center');
    expect(replaceDialog().className).toContain('z-[60]');

    await click(byLabel('取消替换'));
    expect((byTestId('json-textarea') as HTMLTextAreaElement).value).toBe('alpha alpha');

    await click(byTestId('replace-all'));
    await confirmReplace('Omega');
    expect((byTestId('json-textarea') as HTMLTextAreaElement).value).toBe('Omega Omega');
    expect(byTestId('search-count').textContent).toBe('无匹配');
  });

  it('visualViewport 变小时弹窗按可视区高度定位，仍在可视区中部', async () => {
    const listeners = new Map<string, () => void>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: (type: string, callback: () => void): void => { listeners.set(type, callback); },
      removeEventListener: (type: string): void => { listeners.delete(type); },
    };
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    try {
      await render(React.createElement(ManifestEditDialog, props('manifest', 'alpha')));
      await change(byTestId('search-input'), 'alpha');
      await click(byTestId('replace-one'));
      await act(async () => {
        viewport.height = 320;
        viewport.offsetTop = 40;
        listeners.get('resize')?.();
      });
      expect(replaceDialog().style.height).toBe('320px');
      expect(replaceDialog().style.top).toBe('40px');
      expect(replaceDialog().className).toContain('items-center');
    } finally {
      if (original) {
        Object.defineProperty(window, 'visualViewport', original);
      } else {
        Reflect.deleteProperty(window, 'visualViewport');
      }
    }
  });

  it('保存成功关闭，失败保留文本与错误提示', async () => {
    const onCancel = vi.fn();
    const onSave = vi.fn()
      .mockResolvedValueOnce({ ok: false, reason: 'INVALID_JSON', message: 'JSON 格式无效' })
      .mockResolvedValueOnce({ ok: true });
    await render(React.createElement(JsonEditDialog, { ...props('json', '{}', onCancel, onSave) }));
    await click(byLabel('保存文件'));
    expect(document.querySelector('[role="alert"]')!.textContent).toContain('JSON 格式无效');
    expect((byTestId('json-textarea') as HTMLTextAreaElement).value).toBe('{}');
    expect(onCancel).not.toHaveBeenCalled();

    await click(byLabel('保存文件'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
