// @vitest-environment jsdom
/**
 * 【v54/T04】报告真全屏 + 去常驻卡 + 浮层四角：
 * ① 报告内容区去 modal-scroll/max-h-[45vh]，外层 h-[100dvh] + safe-area，返回按钮 shrink-0；
 * ② 宿主 FileManagerPage 常驻卡 0 份、⋯ 菜单入口保留、DedupeReportPanel 兼容壳仍在；
 * ③ 浮层 wrapper 用 pack-overlay-scroll 且 CSS background:transparent，按钮/文案/aria 冻结。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf-8');
}

describe('v54/T04 · 重复报告真全屏（源码断言）', () => {
  const page = read('src/components/workspace/DedupeReportPage.tsx');

  it('内容区不限高：无 modal-scroll / max-h-[45vh]，flex-1 + min-h-0 + overscroll-contain', () => {
    expect(page).not.toContain('modal-scroll');
    expect(page).not.toContain('max-h-[45vh]');
    expect(page).toMatch(/min-h-0\s+flex-1\s+overflow-y-auto\s+overscroll-contain/);
  });

  it('外层 h-[100dvh] + safe-area inline style；header shrink-0；z-[60] 与 aria/按钮零改', () => {
    expect(page).toContain('h-[100dvh]');
    expect(page).toContain('z-[60]');
    expect(page).toContain('env(safe-area-inset-top)');
    expect(page).toContain('env(safe-area-inset-bottom)');
    expect(page).toContain('env(safe-area-inset-left)');
    expect(page).toContain('env(safe-area-inset-right)');
    expect(page).toMatch(/className="shrink-0 border-b px-4 py-3"/);
    expect(page).toContain('aria-label="关闭重复报告页面"');
    expect(page).toContain('aria-label="清空重复报告"');
    expect(page).toContain('aria-label="重复报告浏览"');
  });
});

describe('v54/T04 · 常驻卡移除 / 兼容壳与 ⋯ 入口保留', () => {
  const host = read('src/components/workspace/FileManagerPage.tsx');
  const shell = read('src/components/workspace/DedupeReportPanel.tsx');
  const moreMenu = read('src/components/workspace/FMMoreMenu.tsx');
  const actionsMenu = read('src/components/workspace/LibraryActionsMenu.tsx');

  it('宿主无 DedupeReportPanel import 与常驻渲染段', () => {
    expect(host).not.toContain("import DedupeReportPanel from './DedupeReportPanel'");
    expect(host).not.toContain('aria-label="重复报告常驻区"');
    expect(host).not.toContain('<DedupeReportPanel');
    // ⋯ 菜单入口唯一。
    expect(host).toContain('onOpenReportPage={() => setReportPageOpen(true)}');
  });

  it('DedupeReportPanel.tsx 兼容壳仍在且 props 完整', () => {
    expect(shell).toContain('export default function DedupeReportPanel');
    expect(shell).toContain('onOpenReport');
    expect(shell).toContain('aria-label="重复报告"');
  });

  it('⋯ 菜单链路保留：FMMoreMenu 透传 onOpenReportPage，菜单项 aria-label="重复报告" 存在', () => {
    expect(moreMenu).toContain('onOpenReportPage');
    expect(moreMenu).toContain('onShowDedupe');
    expect(actionsMenu).toContain('ariaLabel="重复报告"');
  });
});

describe('v54/T04 · 打包浮层透明圆角', () => {
  const pack = read('src/components/workspace/PackPanel.tsx');
  const css = read('src/index.css');

  it('浮层 wrapper 用 pack-overlay-scroll（非 modal-scroll），CSS 透明背景 + 80vh', () => {
    expect(pack).toContain('className="pack-overlay-scroll w-full max-w-md"');
    expect(pack).not.toContain('className="modal-scroll w-full max-w-md"');
    expect(css).toMatch(/\.pack-overlay-scroll\s*\{[^}]*max-height:\s*80vh[^}]*overflow-y:\s*auto[^}]*background:\s*transparent/);
  });

  it('内层卡片与全部按钮/文案/aria 逐字保留', () => {
    expect(pack).toContain('aria-label="打包所选"');
    expect(pack).toContain('aria-label="打包所选浮层"');
    expect(pack).toContain('aria-label="关闭打包浮层"');
    expect(pack).toContain('确认打包以下模组？');
    expect(pack).toContain('去勾选模组');
    expect(pack).toContain('打包所选');
  });
});
