// @vitest-environment jsdom
/** v18/T3：解析失败面板的条件三行详情、中文文案，折叠 / 关闭 / 滚动行为保持 v16。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import ParseIssuesPanel from '../src/components/workspace/ParseIssuesPanel';
import type { SkippedItem } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

async function mount(issues: SkippedItem[], onClose = vi.fn()): Promise<Mounted & { onClose: ReturnType<typeof vi.fn> }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(ParseIssuesPanel, { issues, onClose }));
  });
  return { root, container, onClose };
}

async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => {
    mounted.root.unmount();
  });
  mounted.container.remove();
}

function item(lines: HTMLElement): HTMLElement[] {
  return Array.from(lines.querySelectorAll('p'));
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = container.querySelector(`button[aria-label="${label}"]`);
  if (!found) {
    throw new Error(`未找到按钮 ${label}`);
  }
  return found as HTMLButtonElement;
}

const WITH_DETAIL: SkippedItem = {
  name: 'BrokenMod',
  reason: 'manifest.json 语法错误（第 4 行第 12 列）',
  folderPath: 'Mods/BrokenMod',
  path: 'Mods/BrokenMod/manifest.json',
  issueDetail: {
    line: 4,
    column: 12,
    excerpt: '  "Version" "1.0.0"',
    hint: 'manifest.json 缺少逗号或冒号等分隔符',
  },
};

describe('v18/T3 · 有 issueDetail：固定三行后追加三行详情', () => {
  it('按顺序渲染六行，行列 / 片段 / 问题均为中文文案', async () => {
    const mounted = await mount([WITH_DETAIL]);
    const paragraphs = item(mounted.container.querySelector('li')!);
    expect(paragraphs).toHaveLength(6);
    expect(paragraphs[0].textContent).toBe('模组文件夹路径：Mods/BrokenMod');
    expect(paragraphs[1].textContent).toBe('文件路径：Mods/BrokenMod/manifest.json');
    expect(paragraphs[2].textContent).toBe('失败原因：manifest.json 语法错误（第 4 行第 12 列）');
    expect(paragraphs[3].textContent).toBe('第 4 行 第 12 列');
    expect(paragraphs[4].textContent).toBe('出错片段：  "Version" "1.0.0"');
    expect(paragraphs[5].textContent).toBe('问题：manifest.json 缺少逗号或冒号等分隔符');
    expect(paragraphs[4].className).toContain('break-all');
    expect(mounted.container.textContent).not.toMatch(/undefined|NaN/);
    await unmount(mounted);
  });

  it('detail 仅 hint（不可定位）时只追加「问题」一行，无空行列 / 空片段标签', async () => {
    const mounted = await mount([
      { name: 'broken.zip', reason: 'manifest.json 语法错误，请检查括号 / 引号 / 逗号', issueDetail: { hint: 'manifest.json 语法错误，请检查括号 / 引号 / 逗号' } },
    ]);
    const paragraphs = item(mounted.container.querySelector('li')!);
    expect(paragraphs).toHaveLength(4);
    expect(mounted.container.textContent).not.toContain('第 ');
    expect(mounted.container.textContent).not.toContain('出错片段');
    expect(paragraphs[3].textContent).toBe('问题：manifest.json 语法错误，请检查括号 / 引号 / 逗号');
    await unmount(mounted);
  });

  it('detail 只有行列时渲染行列 + 问题，片段行不出现', async () => {
    const mounted = await mount([
      { name: 'm', reason: 'r', issueDetail: { line: 2, column: 3, hint: 'manifest.json 括号 / 花括号不匹配' } },
    ]);
    expect(item(mounted.container.querySelector('li')!).map((p) => p.textContent)).toEqual([
      '模组文件夹路径：—',
      '文件路径：m',
      '失败原因：r',
      '第 2 行 第 3 列',
      '问题：manifest.json 括号 / 花括号不匹配',
    ]);
    await unmount(mounted);
  });
});

describe('v18/T3 · 无 issueDetail：完全保持 v16 三行行为', () => {
  it('旧数据与整包级失败均只渲染三行，无 undefined / 空标签', async () => {
    const mounted = await mount([
      { name: 'broken.zip', reason: '无法解压：文件可能已加密或损坏' },
      { name: 'BadMod', reason: '未找到 manifest.json', folderPath: 'Mods/BadMod' },
    ]);
    const items = Array.from(mounted.container.querySelectorAll('li'));
    expect(items).toHaveLength(2);
    for (const li of items) {
      expect(item(li)).toHaveLength(3);
    }
    expect(mounted.container.textContent).not.toMatch(/undefined|NaN|第 \d+ 行|出错片段|问题：/);
    expect(items[0].textContent).toContain('模组文件夹路径：—');
    expect(items[1].textContent).toContain('文件路径：BadMod');
    await unmount(mounted);
  });

  it('折叠仅收视觉不清数据；关闭调 onClose；max-h-56 滚动容器不变', async () => {
    const mounted = await mount([WITH_DETAIL]);
    const list = mounted.container.querySelector('[aria-label="解析失败列表"]')!;
    expect(list.className).toContain('max-h-56');
    expect(list.className).toContain('overflow-y-auto');

    await act(async () => {
      button(mounted.container, '折叠解析失败明细').click();
    });
    expect(mounted.container.querySelector('[aria-label="解析失败列表"]')).toBeNull();
    expect(mounted.container.querySelector('[aria-label="解析失败明细"]')).not.toBeNull();
    expect(mounted.onClose).not.toHaveBeenCalled();

    await act(async () => {
      button(mounted.container, '展开解析失败明细').click();
    });
    expect(item(mounted.container.querySelector('li')!)).toHaveLength(6);

    await act(async () => {
      button(mounted.container, '关闭解析失败明细').click();
    });
    expect(mounted.onClose).toHaveBeenCalledTimes(1);
    await unmount(mounted);
  });

  it('0 条失败仍不渲染面板', async () => {
    const mounted = await mount([]);
    expect(mounted.container.querySelector('[aria-label="解析失败明细"]')).toBeNull();
    await unmount(mounted);
  });
});
