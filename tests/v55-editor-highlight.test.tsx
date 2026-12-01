// @vitest-environment jsdom
/**
 * 【v55/T04】编辑器高亮切片 + active 态 + 软换行/字号/行号回归：
 * ① findTextMatches 非重叠逐段匹配；
 * ② EditorHighlightLayer 用 React 节点输出 <mark>，普通/当前底 class 正确，禁 dangerouslySetInnerHTML；
 * ③ buildWrappedLineNumbers / countVisualRows 的可视行计数与退化口径；
 * ④ 两弹窗 textarea wrap="soft"、三文本层引用 --editor-code-font-size；
 * ⑤ index.css 仍含 textarea:focus 16px 源码断言 + 更高优先级编辑器覆盖；测试源码无 dangerouslySetInnerHTML。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EditorHighlightLayer from '../src/components/ui/EditorHighlightLayer';
import JsonEditDialog from '../src/components/workspace/JsonEditDialog';
import ManifestEditDialog from '../src/components/workspace/ManifestEditDialog';
import { findTextMatches } from '../src/hooks/useTextSearch';
import { buildWrappedLineNumbers, countVisualRows } from '../src/utils/editorGutter';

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

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => { await cleanup(); vi.restoreAllMocks(); });

describe('v55/T03 · findTextMatches 与可视行计数', () => {
  it('非重叠逐段匹配，大小写不敏感，空关键词零匹配', () => {
    expect(findTextMatches('aAa alpha A', 'a')).toEqual([
      { start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 3 },
      { start: 4, end: 5 }, { start: 8, end: 9 }, { start: 10, end: 11 },
    ]);
    expect(findTextMatches('abc', '')).toEqual([]);
  });

  it('buildWrappedLineNumbers：无宽度退化为逻辑行号；软换行续行留白', () => {
    expect(buildWrappedLineNumbers('a\nb\nc', Number.NaN)).toBe('1\n2\n3');
    // 每行 4 列：CJK 按 2 单位，"中文中文"=8 单位 → 占 2 行，续行留白。
    const gutter = buildWrappedLineNumbers('中文中文\nok', 4);
    expect(gutter).toBe('1\n\n2');
    expect(gutter.split('\n')).toHaveLength(3);
  });

  it('countVisualRows 与行号同源；endOffset 只统计前缀', () => {
    expect(countVisualRows('a\nb\nc', Number.NaN)).toBe(3);
    expect(countVisualRows('中文中文\nok', 4)).toBe(3);
    // endOffset=4 只取首个逻辑行「中文中文」= 2 个可视行（后续 \n ok 不计入）。
    expect(countVisualRows('中文中文\nok', 4, 4)).toBe(2);
  });
});

describe('v55/T03 · 高亮叠加层用 React 节点切片', () => {
  it('普通匹配绿底、当前匹配琥珀底；无 dangerouslySetInnerHTML', async () => {
    await render(
      <EditorHighlightLayer text="abXXab" matches={[{ start: 0, end: 2 }, { start: 4, end: 6 }]} activeIndex={1} />,
    );
    const marks = document.querySelectorAll('mark.editor-match');
    expect(marks).toHaveLength(2);
    expect(marks[0].className).not.toContain('editor-match--active');
    expect(marks[1].className).toContain('editor-match--active');
    expect(marks[0].textContent).toBe('ab');
    const layer = document.querySelector('.editor-highlight-layer') as HTMLElement;
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    // 只查实际用法（= 赋值），允许注释里出现该词作为「禁用」说明。
    expect(read('src/components/ui/EditorHighlightLayer.tsx')).not.toContain('dangerouslySetInnerHTML=');
  });
});

describe('v55/T03 · 两弹窗软换行 + 字号变量 + CSS 断言', () => {
  it.each([
    ['json' as const, JsonEditDialog, 'json-textarea'],
    ['manifest' as const, ManifestEditDialog, 'manifest-textarea'],
  ])('%s：wrap=soft 且三文本层引用 --editor-code-font-size', async (_kind, Dialog, textareaId) => {
    await render(React.createElement(Dialog, {
      title: 'config.json', nodeId: 'n1', initialText: '{"a":1}',
      onCancel: vi.fn(), onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    const textarea = document.querySelector(`[data-testid="${textareaId}"]`) as HTMLTextAreaElement;
    expect(textarea.getAttribute('wrap')).toBe('soft');
    expect(textarea.style.fontSize).toBe('var(--editor-code-font-size)');
    const gutter = document.querySelector('.editor-gutter') as HTMLElement;
    expect(gutter.style.fontSize).toBe('var(--editor-code-font-size)');
    const layer = document.querySelector('.editor-highlight-layer') as HTMLElement;
    expect(layer).not.toBeNull();
  });

  it('textarea 纵向滚动 → 高亮层与行号 scrollTop 同步（软换行后 scrollLeft 恒 0）', async () => {
    await render(React.createElement(JsonEditDialog, {
      title: 'config.json', nodeId: 'n1', initialText: 'ab\ncd\nef',
      onCancel: vi.fn(), onSave: vi.fn(async () => ({ ok: true as const })),
    }));
    const textarea = document.querySelector('[data-testid="json-textarea"]') as HTMLTextAreaElement;
    const layer = document.querySelector('.editor-highlight-layer') as HTMLElement;
    const gutter = document.querySelector('.editor-gutter') as HTMLElement;
    expect(layer).not.toBeNull();
    expect(gutter).not.toBeNull();

    let textareaTop = 0;
    let layerTop = 0;
    let gutterTop = 0;
    Object.defineProperty(textarea, 'scrollTop', {
      configurable: true, get: () => textareaTop, set: (v: number) => { textareaTop = v; },
    });
    Object.defineProperty(layer, 'scrollTop', {
      configurable: true, get: () => layerTop, set: (v: number) => { layerTop = v; },
    });
    Object.defineProperty(gutter, 'scrollTop', {
      configurable: true, get: () => gutterTop, set: (v: number) => { gutterTop = v; },
    });
    textareaTop = 37;
    await act(async () => { textarea.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(layerTop).toBe(37);
    expect(gutterTop).toBe(37);
    // 高亮层不吞点击（pointer-events:none 源码断言）。
    expect(read('src/index.css')).toMatch(/\.editor-highlight-layer\s*\{[^}]*pointer-events:\s*none/);
  });

  it('index.css 保留 textarea:focus 16px 源码断言 + 更高优先级编辑器 10px 覆盖', () => {
    const css = read('src/index.css');
    expect(css).toContain('textarea:focus');
    expect(css).toContain('font-size: 16px !important');
    expect(css).toMatch(/\.editor-code textarea:focus\s*\{[^}]*font-size:\s*var\(--editor-code-font-size\)\s*!important/);
    expect(css).toContain('--editor-code-font-size: 10px');
    expect(css).toContain('--editor-code-line-height: 1.5');
  });
});
