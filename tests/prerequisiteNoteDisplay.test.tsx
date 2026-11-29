// @vitest-environment jsdom
/**
 * 前置类型标注「默认中文、无按钮」组件回归：
 * - 本地固定映射同步命中（Required / Optional | Recommended），零翻译请求；
 * - 未知英文标注走在线兜底，成功显示中文、失败静默保留原文；
 * - 不含中文的原样保留，不新增任何切换按钮。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PrerequisiteList from '../src/components/PrerequisiteList';
import { translateText } from '../src/services/translationService';
import type { PrecisePrerequisite } from '../src/types/domain';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../src/services/translationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/translationService')>();
  return { ...actual, translateText: vi.fn() };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function item(modId: number, name: string, note: string): PrecisePrerequisite {
  return { modId, name, url: `https://www.nexusmods.com/stardewvalley/mods/${modId}`, note, source: 'requirement-id' };
}

async function mount(items: PrecisePrerequisite[]): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(PrerequisiteList, { items }));
  });
  // 展开清单（唯一按钮就是展开/收起）。
  const toggle = container!.querySelector('button');
  expect(toggle).not.toBeNull();
  await act(async () => {
    toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function unmount(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  document.body.innerHTML = '';
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('PrerequisiteList · 前置类型标注默认中文、无按钮', () => {
  it('P1 Required / Optional | Recommended 同步显示中文，且零翻译请求', async () => {
    vi.mocked(translateText).mockResolvedValue({
      text: '不应被调用', sourceLang: 'en', targetLang: 'zh-CN',
      engine: 'mymemory', segments: 1, translatedAt: '2026-01-01T00:00:00Z',
    });
    await mount([
      item(1915, 'Content Patcher', 'Required'),
      item(2400, 'SpaceCore', 'Optional | Recommended'),
    ]);

    const text = container!.textContent ?? '';
    expect(text).toContain('必需');
    expect(text).toContain('可选 | 推荐');
    expect(text).not.toContain('Required');
    expect(text).not.toContain('Optional | Recommended');
    expect(translateText).not.toHaveBeenCalled();
    await unmount();
  });

  it('P2 含中文的备注原样显示，不翻译、不发请求', async () => {
    const cn = '大型扩展模组，常作为其他模组的前置';
    await mount([item(1915, 'Content Patcher', cn)]);
    expect(container!.textContent).toContain(cn);
    expect(translateText).not.toHaveBeenCalled();
    await unmount();
  });

  it('P3 未知英文类型标注走在线兜底：成功后显示中文，无新增按钮', async () => {
    vi.mocked(translateText).mockResolvedValue({
      text: '待定要求', sourceLang: 'en', targetLang: 'zh-CN',
      engine: 'mymemory', segments: 1, translatedAt: '2026-01-01T00:00:00Z',
    });
    await mount([item(1915, 'Content Patcher', 'Undetermined Requirement')]);

    // 等待 effect 中的异步翻译落地。
    await act(async () => { await Promise.resolve(); });
    expect(container!.textContent).toContain('待定要求');
    expect(translateText).toHaveBeenCalledWith('Undetermined Requirement', 'zh-CN');
    // 只有一个展开/收起按钮，没有「原文/翻译」切换或翻译按钮。
    expect(container!.querySelectorAll('button')).toHaveLength(1);
    await unmount();
  });

  it('P4 在线翻译失败静默保留原文，不弹 toast、不新增按钮', async () => {
    vi.mocked(translateText).mockRejectedValue(new Error('network down'));
    await mount([item(1915, 'Content Patcher', 'Undetermined Requirement')]);
    await act(async () => { await Promise.resolve(); });

    expect(container!.textContent).toContain('Undetermined Requirement');
    expect(container!.querySelectorAll('button')).toHaveLength(1);
    await unmount();
  });

  it('P5 普通英文说明（含数字/句点）不走在线翻译，原文保留', async () => {
    await mount([item(1915, 'Content Patcher', 'Only for CP 1.6')]);
    await act(async () => { await Promise.resolve(); });
    expect(container!.textContent).toContain('Only for CP 1.6');
    expect(translateText).not.toHaveBeenCalled();
    await unmount();
  });

  it('P6 用户报告的三条标注（带版本号/描述）经在线翻译后显示中文', async () => {
    const reported: Array<[string, string]> = [
      ['Required for version 3.0+', '3.0 及以上版本必需'],
      ['Required for versions 1.10.0 +', '1.10.0 及以上版本必需'],
      ['Required for Happy Birthday Content Packs written for Content Patcher',
        'Content Patcher 版生日快乐内容包必需'],
    ];
    const zhByNote = new Map(reported);
    vi.mocked(translateText).mockImplementation(async (text: string) => ({
      text: zhByNote.get(text) ?? text,
      sourceLang: 'en', targetLang: 'zh-CN',
      engine: 'mymemory', segments: 1, translatedAt: '2026-01-01T00:00:00Z',
    }));

    await mount(reported.map(([note], index) => item(3000 + index, `Prereq ${index}`, note)));
    await act(async () => { await Promise.resolve(); });

    const text = container!.textContent ?? '';
    for (const [, zh] of reported) {
      expect(text).toContain(zh);
    }
    for (const [note] of reported) {
      expect(translateText).toHaveBeenCalledWith(note, 'zh-CN');
      expect(text).not.toContain(note);
    }
    // 仍然只有展开/收起一个按钮，无切换态。
    expect(container!.querySelectorAll('button')).toHaveLength(1);
    await unmount();
  });
});
