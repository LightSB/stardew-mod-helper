// @vitest-environment jsdom
/**
 * 【v55/T04】删除目标分类 + 底栏删除/toggle 渲染回归：
 * ① classifyDeleteTargets 把第五套 key 分成 nodeRefs / wholeModIds / skipped；
 * ② 合成目录 / 解析失败 / 不存在的源一律 skipped；
 * ③ 【v58/T03/Q2】删除/移动仅多选态渲染，常态保持 5 格；空勾选点击走 onDisabledHint；
 * ④ 多选栏全选⇄清空合并为单 toggle 按钮，allSelected 切换 label，空集合走 disabledHint；
 * ⑤ 未提供 onToggleSelectAll 时回退旧 onSelectAll / onClear 渲染（旧 mock 不炸）。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FMTaskBar from '../src/components/workspace/FMTaskBar';
import { classifyDeleteTargets } from '../src/utils/fmDeleteTargets';
import type { LocalMod } from '../src/types/workspace';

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

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

function makeMod(id: string): LocalMod {
  return {
    id, name: `Mod ${id}`, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [],
    fileTree: [{ nodeId: 'd1', name: 'Docs', kind: 'dir', size: 0, children: [
      { nodeId: 'f1', name: 'a.txt', kind: 'file', size: 1, children: [], data: new Blob(['a']) },
    ] }],
    fileCount: 1, totalSize: 1, rootFolder: id, source: 'folder-zip', uniqueId: id,
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

const mods = [makeMod('m1'), makeMod('m2')];

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => { await cleanup(); vi.restoreAllMocks(); });

describe('v55/T01 · classifyDeleteTargets 分类', () => {
  it('挂载点=整包、真实节点=节点，合成/失效/不存在跳过', () => {
    const result = classifyDeleteTargets(
      ['m1::@root', 'm1::d1', 'm1::f1', '__archive__::a/b', 'mX::d9', 'm2::missing', 'bad-key'],
      mods,
    );
    expect(result.wholeModIds).toEqual(['m1']);
    expect(result.nodeRefs.map((ref) => `${ref.modId}::${ref.nodeId}`)).toEqual(['m1::d1', 'm1::f1']);
    // 合成（无 archiveIndex，旧签名兼容）+ 不存在 mod + 不存在的节点 + 非法 key = 4 项跳过。
    expect(result.skipped).toBe(4);
    // 【v58/Q7】只回传真正可删的 key，skipped 项不进 clearedKeys。
    expect(result.clearedKeys).toEqual(['m1::@root', 'm1::d1', 'm1::f1']);
  });

  it('整包 id 去重保序；空 key 列表零目标', () => {
    const result = classifyDeleteTargets(['m2::@root', 'm1::@root', 'm2::@root'], mods);
    expect(result.wholeModIds).toEqual(['m2', 'm1']);
    expect(result.clearedKeys).toEqual(['m2::@root', 'm1::@root']);
    expect(classifyDeleteTargets([], mods)).toEqual({ nodeRefs: [], wholeModIds: [], skipped: 0, clearedKeys: [] });
  });
});

describe('v58/T03 · 底栏删除/移动入口（仅多选态恢复）', () => {
  const baseProps = {
    clipboardCount: 0,
    canPaste: false,
    canCompress: false,
    onSelect: vi.fn(),
    onSort: vi.fn(),
    onUpload: vi.fn(),
    onPack: vi.fn(),
    onPaste: vi.fn(),
    onCompress: vi.fn(),
  };

  it('常态栏保持 5 格，不渲染「删除 / 移动」', async () => {
    await render(
      <FMTaskBar
        {...baseProps}
        multiSelectMode={false}
        canDelete
        onDelete={vi.fn()}
        canMove
        onMove={vi.fn()}
      />,
    );
    expect(document.querySelector('[aria-label="删除"]')).toBeNull();
    expect(document.querySelector('[aria-label="移动"]')).toBeNull();
    expect(document.querySelectorAll('.fm-task-btn')).toHaveLength(5);
  });

  it('多选态渲染「删除 / 移动」两格；空勾选走 onDisabledHint', async () => {
    const hint = vi.fn();
    const onDelete = vi.fn();
    const onMove = vi.fn();
    await render(
      <FMTaskBar
        {...baseProps}
        multiSelectMode
        canDelete={false}
        onDelete={onDelete}
        canMove={false}
        onMove={onMove}
        onDisabledHint={hint}
      />,
    );
    await click(byLabel('删除'));
    await click(byLabel('移动'));
    expect(hint).toHaveBeenCalledWith('删除');
    expect(hint).toHaveBeenCalledWith('移动');
    expect(onDelete).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
    // 不恢复复制 / 剪切 / 粘贴。
    expect(document.querySelector('[aria-label="复制"]')).toBeNull();
    expect(document.querySelector('[aria-label="剪切"]')).toBeNull();
    expect(document.querySelector('[aria-label="粘贴"]')).toBeNull();
  });

  it('多选态勾选非空时点击删除/移动触发各自回调', async () => {
    const onDelete = vi.fn();
    const onMove = vi.fn();
    await render(
      <FMTaskBar {...baseProps} multiSelectMode canDelete onDelete={onDelete} canMove onMove={onMove} />,
    );
    await click(byLabel('删除'));
    await click(byLabel('移动'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledTimes(1);
  });
});

describe('v55/T02 · 全选/清空 toggle', () => {
  const baseProps = {
    clipboardCount: 0,
    multiSelectMode: true,
    canPaste: false,
    canCompress: false,
    onSelect: vi.fn(),
    onSort: vi.fn(),
    onUpload: vi.fn(),
    onPack: vi.fn(),
    onPaste: vi.fn(),
    onCompress: vi.fn(),
  };

  it('只渲染一个 toggle 按钮；allSelected 切换 label，点击回调 onToggleSelectAll', async () => {
    const onToggle = vi.fn();
    await render(<FMTaskBar {...baseProps} allSelected={false} onToggleSelectAll={onToggle} />);
    expect(byLabel('全选')).toBeTruthy();
    expect(document.querySelector('[aria-label="清空勾选"]')).toBeNull();
    await click(byLabel('全选'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    await cleanup();

    await render(<FMTaskBar {...baseProps} allSelected onToggleSelectAll={onToggle} />);
    expect(byLabel('清空勾选')).toBeTruthy();
    expect(document.querySelector('[aria-label="全选"]')).toBeNull();
  });

  it('空集合：toggle 走 onDisabledHint(\'全选\')', async () => {
    const hint = vi.fn();
    const onToggle = vi.fn();
    await render(
      <FMTaskBar {...baseProps} allSelected={false} canToggleSelectAll={false} onToggleSelectAll={onToggle} onDisabledHint={hint} />,
    );
    await click(byLabel('全选'));
    expect(hint).toHaveBeenCalledWith('全选');
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('未提供 onToggleSelectAll 时回退旧 全选 + 清空勾选 两个按钮', async () => {
    const onSelectAll = vi.fn();
    const onClear = vi.fn();
    await render(<FMTaskBar {...baseProps} onSelectAll={onSelectAll} onClear={onClear} />);
    expect(byLabel('全选')).toBeTruthy();
    expect(byLabel('清空勾选')).toBeTruthy();
    await click(byLabel('全选'));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    await click(byLabel('清空勾选'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
