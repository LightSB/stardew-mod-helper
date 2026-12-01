// @vitest-environment jsdom
/**
 * v53/T02 · 清理缓存入口与对话框（§9 七项）：
 * ① 数据组条件行 / ② 先扫描预览 / ③ 取消不清理 / ④ 确认进度与成功 toast /
 * ⑤ 失败可重试且对话框不关 / ⑥ 忙与缺记录禁用确认 / ⑦ 不碰 SW cache 与 localStorage。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LibraryActionsMenu from '../src/components/workspace/LibraryActionsMenu';
import type { CacheCleanResult, CacheScanResult } from '../src/types/cacheCleanup';
import type { ExportFormat } from '../src/services/exportService';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toastMocks = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('../src/hooks/useToast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/hooks/useToast')>();
  return { ...actual, useToast: () => ({ pushToast: toastMocks.pushToast, toasts: [], dismissToast: vi.fn() }) };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const onToggleSort = vi.fn();
const onExportFormatChange = vi.fn();
const onExport = vi.fn();
const onClear = vi.fn();

const goodScan: CacheScanResult = {
  dbKeys: ['a', 'b', 'c', 'old-id'],
  orphanIds: ['old-id'],
  missingIds: [],
  stateCount: 3,
  usageBytes: 42 * 1024 * 1024,
  canProceed: true,
};

async function renderMenu(overrides: {
  onScanCache?: () => Promise<CacheScanResult>;
  onCleanCache?: () => Promise<CacheCleanResult>;
} = {}): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(LibraryActionsMenu, {
      sort: 'name' as const,
      exportFormat: 'md' as ExportFormat,
      onToggleSort,
      onExportFormatChange,
      onExport,
      onClear,
      ...overrides,
    }));
  });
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

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
  await flush();
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function dialog(): HTMLElement {
  const element = document.querySelector('[data-testid="cache-cleanup-dialog"]');
  expect(element, '清理缓存对话框未挂载').not.toBeNull();
  return element as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  await cleanup();
});

describe('v53/T02 · 清理缓存入口与状态机', () => {
  it('① 「清理缓存」在数据组且紧邻「清空本地库」；未传 props 时不存在', async () => {
    await renderMenu({
      onScanCache: vi.fn(async () => goodScan),
      onCleanCache: vi.fn(async () => ({ ok: true, kept: 3, dropped: 1 })),
    });
    await click(byLabel('更多操作'));
    const items = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'));
    const labels = items.map((item) => item.getAttribute('aria-label') ?? item.textContent ?? '');
    const cacheIndex = labels.findIndex((label) => label.includes('清理缓存'));
    const clearIndex = labels.findIndex((label) => label.includes('清空本地库'));
    expect(cacheIndex).toBeGreaterThanOrEqual(0);
    expect(clearIndex).toBe(cacheIndex + 1);
    await cleanup();

    await renderMenu();
    await click(byLabel('更多操作'));
    expect(document.querySelector('[aria-label="清理缓存"]')).toBeNull();
    expect(document.querySelector('[data-testid="cache-cleanup-dialog"]')).toBeNull();
  });

  it('② 点开先 scanCache 再显示「残留 N / 库 M / 当前占用」', async () => {
    const scan = vi.fn(async () => goodScan);
    await renderMenu({ onScanCache: scan, onCleanCache: vi.fn(async () => ({ ok: true, kept: 3, dropped: 1 })) });
    await click(byLabel('更多操作'));
    await click(byLabel('清理缓存'));
    expect(scan).toHaveBeenCalledTimes(1);
    expect(dialog().getAttribute('role')).toBe('dialog');
    expect(dialog().className).toContain('z-[60]');
    expect(dialog().textContent).toContain('残留 1 条');
    expect(dialog().textContent).toContain('当前库 3 个模组');
    expect(dialog().textContent).toContain('当前占用 42.0 MB');
  });

  it('③ 预览取消只关闭对话框，绝不调用 cleanCache', async () => {
    const clean = vi.fn(async () => ({ ok: true, kept: 3, dropped: 1 }));
    await renderMenu({ onScanCache: vi.fn(async () => goodScan), onCleanCache: clean });
    await click(byLabel('更多操作'));
    await click(byLabel('清理缓存'));
    await click(byLabel('取消'));
    expect(clean).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="cache-cleanup-dialog"]')).toBeNull();
  });

  it('④ 确认后经历 cleaning，并显示回收 toast 与完成文案', async () => {
    let resolveClean: ((value: CacheCleanResult) => void) | null = null;
    const clean = vi.fn(() => new Promise<CacheCleanResult>((resolve) => { resolveClean = resolve; }));
    await renderMenu({ onScanCache: vi.fn(async () => goodScan), onCleanCache: clean });
    await click(byLabel('更多操作'));
    await click(byLabel('清理缓存'));
    await click(byLabel('开始清理'));
    expect(clean).toHaveBeenCalledTimes(1);
    expect(dialog().textContent).toContain('正在清理缓存');
    await act(async () => {
      resolveClean!({ ok: true, kept: 3, dropped: 1 });
      await Promise.resolve();
    });
    expect(dialog().textContent).toContain('回收 1 条残留，重建 3 个模组');
    expect(dialog().textContent).toContain('以系统显示为准');
    expect(toastMocks.pushToast).toHaveBeenCalledWith('回收 1 条残留，重建 3 个模组', 'success');
  });

  it('⑤ cleanCache reject → 错误态 + 重试，对话框不关闭', async () => {
    const clean = vi.fn<() => Promise<CacheCleanResult>>()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce({ ok: true, kept: 3, dropped: 1 });
    await renderMenu({ onScanCache: vi.fn(async () => goodScan), onCleanCache: clean });
    await click(byLabel('更多操作'));
    await click(byLabel('清理缓存'));
    await click(byLabel('开始清理'));
    expect(dialog().textContent).toContain('db down');
    expect(dialog().querySelector('[role="alert"]')).not.toBeNull();
    await click(byLabel('重试'));
    expect(clean).toHaveBeenCalledTimes(2);
    expect(dialog().textContent).toContain('回收 1 条残留，重建 3 个模组');
  });

  it('⑥ 忙 / 缺记录时确认按钮 disabled 且给出 blockReason', async () => {
    const blocked: CacheScanResult[] = [
      { ...goodScan, canProceed: false, blockReason: '上传或压缩进行中，请稍后再试' },
      { ...goodScan, canProceed: false, missingIds: ['ghost-id'], blockReason: '本地库与存储记录不一致，请刷新后重试' },
    ];
    for (const scan of blocked) {
      await cleanup();
      await renderMenu({
        onScanCache: vi.fn(async () => scan),
        onCleanCache: vi.fn(async () => ({ ok: true, kept: 3, dropped: 1 })),
      });
      await click(byLabel('更多操作'));
      await click(byLabel('清理缓存'));
      const confirm = byLabel('开始清理') as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);
      expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(scan.blockReason!);
    }
  });

  it('⑦ 源码断言：不调用 caches.delete / localStorage.clear()', () => {
    const files = [
      'src/components/workspace/CacheCleanupDialog.tsx',
      'src/hooks/useAppState.tsx',
      'src/services/dbService.ts',
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source.includes('caches.delete'), `${file} 不得删除 SW cache`).toBe(false);
      expect(source.includes('localStorage.clear('), `${file} 不得清空业务 localStorage`).toBe(false);
    }
  });
});
