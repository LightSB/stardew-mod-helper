// @vitest-environment jsdom
/**
 * v21/T05 端到端：链路 A（标题勾选→悬浮菜单全选/取消全选→复制已选链接）与
 * 链路 B（本地库检测→selectedUpdateIds+status 排序→复制 ID 填入→去下载页识别→手动勾选→复制链接）。
 * v21 已彻底删除批量打开与 BatchActionBar，改用 FloatingSelectionMenu。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FloatingSelectionMenu from '../src/components/FloatingSelectionMenu';
import DownloadActions from '../src/components/DownloadActions';
import ModCard from '../src/components/ModCard';
import LibraryActionsMenu from '../src/components/workspace/LibraryActionsMenu';
import { apiPath } from '../src/config';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { buildParsedMod } from '../src/services/modParser';
import { ToastProvider, useToast } from '../src/hooks/useToast';
import type { AppState, PremiumTier } from '../src/types/domain';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async (_key: string) => ({
    valid: true,
    tier: 'standard' as PremiumTier,
    userName: 'Tester',
    message: '密钥有效',
  })),
  fetchModInfo: vi.fn(async (id: number, _key: string) => ({
    mod_id: id,
    game_id: 1303,
    name: `Mod ${id}`,
    version: '1.0.0',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
    authors: [{ user_id: 1, name: 'Tester' }],
    summary: '',
    description: '',
    picture_url: null,
  })),
  fetchFiles: vi.fn(async (_id: number, _key: string) => [{
    file_id: 100,
    file_name: 'Alpha.zip',
    version: '1.0.0',
    category_name: 'Main Files',
    is_primary: true,
    size_kb: 10,
    uploaded_at: '2024-01-01T00:00:00Z',
  }]),
  fetchModImages: vi.fn(async (_id: number, _key: string, _gameId: number) => []),
  fetchGraphqlMod: vi.fn(async (_id: number, _gameId: number, _key: string) => null),
  fetchChineseTranslations: vi.fn(async (_query: string, _key: string, _count: number) => []),
  translateText: vi.fn(async (_text: string, _lang?: string) => ({
    text: '',
    sourceLang: 'en',
    targetLang: 'zh-CN',
    engine: 'mymemory',
  })),
  detectAllUpdates: vi.fn(async (
    mods: LocalMod[],
    _key: string,
    onResult: (id: string, result: { status: 'outdated' | 'latest'; updateInfo: null; checkError: string; note: string; degraded: boolean }) => void,
  ) => {
    for (const mod of mods) {
      onResult(mod.id, {
        status: mod.updateStatus === 'outdated' ? 'outdated' : 'latest',
        updateInfo: null,
        checkError: '',
        note: '',
        degraded: false,
      });
    }
    return {};
  }),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  saveMod: vi.fn(async (_mod: LocalMod) => undefined),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
}));

vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return {
    ...actual,
    validateKey: (key: string) => mocks.validateKey(key),
    fetchModInfo: (id: number, key: string) => mocks.fetchModInfo(id, key),
    fetchFiles: (id: number, key: string) => mocks.fetchFiles(id, key),
    fetchModImages: (id: number, key: string, gameId: number) => mocks.fetchModImages(id, key, gameId),
    fetchGraphqlMod: (id: number, gameId: number, key: string) =>
      mocks.fetchGraphqlMod(id, gameId, key),
    fetchChineseTranslations: (query: string, key: string, count: number) =>
      mocks.fetchChineseTranslations(query, key, count),
  };
});

vi.mock('../src/services/translationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/translationService')>();
  return {
    ...actual,
    translateText: (text: string, lang?: string) => mocks.translateText(text, lang),
  };
});

vi.mock('../src/services/updateService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/updateService')>();
  return {
    ...actual,
    detectAllUpdates: (
      mods: LocalMod[],
      key: string,
      onResult: (id: string, result: { status: 'outdated' | 'latest'; updateInfo: null; checkError: string; note: string; degraded: boolean }) => void,
    ) => mocks.detectAllUpdates(mods, key, onResult),
  };
});

vi.mock('../src/services/dbService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/dbService')>();
  return {
    ...actual,
    loadAllMods: () => mocks.loadAllMods(),
    loadMeta: (key: string) => mocks.loadMeta(key),
    saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
    saveMod: (mod: LocalMod) => mocks.saveMod(mod),
    deleteMod: (id: string) => mocks.deleteMod(id),
    clearAll: () => mocks.clearAll(),
    openDB: () => mocks.openDB(),
  };
});

let captured: { actions: AppActions | null; state: AppState | null } = { actions: null, state: null };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe(): null {
  captured = useApp();
  return null;
}

function outdatedMod(): LocalMod {
  return {
    id: 'local-outdated',
    name: 'Outdated Mod',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [1915],
    fileTree: [],
    fileCount: 1,
    totalSize: 0,
    rootFolder: '',
    source: 'folder-zip',
    uniqueId: 'outdated.mod',
    updateStatus: 'outdated',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

function parsedMod(modId: number) {
  return buildParsedMod(modId, {
    mod_id: modId,
    game_id: 1303,
    name: `Mod ${modId}`,
    version: '1.0.0',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
    authors: [],
    summary: '',
    description: '',
    picture_url: null,
  }, []);
}

async function mount(children: React.ReactNode[], localMods: LocalMod[] = []): Promise<void> {
  captured = { actions: null, state: null };
  localStorage.clear();
  localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
  mocks.loadAllMods.mockResolvedValue(localMods);
  mocks.loadMeta.mockImplementation(async (key: string) =>
    key === 'selectedPackIds' ? [] : undefined,
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppStoreProvider,
          null,
          React.createElement(Probe),
          ...children,
        ),
      ),
    );
  });
  await act(async () => { await captured.actions!.validate(); });
}

async function unmount(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  document.body.innerHTML = '';
}

function byLabel(label: string): HTMLElement {
  const found = document.querySelector(`[aria-label="${label}"]`);
  expect(found, `找不到 ${label}`).not.toBeNull();
  return found as HTMLElement;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v21 链路 A · 下载页标题勾选 + 悬浮菜单', () => {
  it('F-A1 悬浮菜单全选/取消全选只影响已加载模组；标题勾选后可复制已选链接', async () => {
    await mount([
      React.createElement(FloatingSelectionMenu),
      React.createElement(ModCard, { mod: parsedMod(1915) }),
    ]);
    await act(async () => { await captured.actions!.resolveMods('1915\n2400'); });

    expect(byLabel('已选模组操作')).not.toBeNull();
    await act(async () => { byLabel('已选模组操作').click(); });
    await act(async () => { byLabel('全选当前已加载模组').click(); });
    expect(captured.state!.selectedPackIds).toContain('mod:1915');
    expect(captured.state!.selectedPackIds).toContain('mod:2400');

    await act(async () => { byLabel('已选模组操作').click(); });
    await act(async () => { byLabel('取消全选当前已加载模组').click(); });
    expect(captured.state!.selectedPackIds).not.toContain('mod:1915');
    expect(captured.state!.selectedPackIds).not.toContain('mod:2400');

    await act(async () => { byLabel('选择模组 1915 以便复制链接').click(); });
    expect(captured.state!.selectedPackIds).toContain('mod:1915');

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    await act(async () => { byLabel('已选模组操作').click(); });
    await act(async () => { byLabel('复制已选链接').click(); });
    expect(writeText).toHaveBeenCalledWith(apiPath.modPage(1915));
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmount();
  });

  it('F-A2 ModCard 标题按钮写入 mod: 命名空间；N 网链接是 h3 兄弟节点，不会触发选中', async () => {
    localStorage.setItem('sdmh.apiKey', JSON.stringify('unit-test-key'));
    await mount([
      React.createElement(FloatingSelectionMenu),
      React.createElement(ModCard, { mod: parsedMod(1915) }),
    ]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });

    const titleButton = byLabel('选择模组 1915 以便复制链接');
    await act(async () => { titleButton.click(); });
    expect(captured.state!.selectedPackIds).toContain('mod:1915');
    expect(captured.state!.selectedPackIds.every((id) => !id.includes('-'))).toBe(true);

    // 标题按钮在 h3 内，N 网 <a> 是 h3 的兄弟：点链接天然不会冒泡到标题选中。
    const h3 = titleButton.closest('h3');
    const link = byLabel('在 N 网查看 Mod 1915');
    expect(h3).not.toBeNull();
    expect(h3!.contains(link)).toBe(false);
    expect(h3!.parentElement).toBe(link.parentElement);
    await unmount();
  });
});

describe('v21 链路 B · 更新检测带到下载页', () => {
  it('F-B1 检测后 status 排序 + 待更新勾选 → 更多操作菜单复制 ID 填入 → 跨页识别 → 悬浮菜单勾选复制链接', async () => {
    // 「复制待更新 ID」已移入更多操作菜单；「去下载页」UI 入口已删除，action 保留由测试直接调用。
    const menu = React.createElement(LibraryActionsMenu, {
      sort: 'name' as const,
      exportFormat: 'md' as const,
      showIds: false,
      onToggleSort: vi.fn(),
      onToggleIds: vi.fn(),
      onExportFormatChange: vi.fn(),
      onExport: vi.fn(),
      onClear: vi.fn(),
      onCopyOutdatedIds: () => void captured.actions!.copyOutdatedIds(),
      outdatedCount: 1,
    });
    await mount([menu, React.createElement(FloatingSelectionMenu)], [outdatedMod()]);
    await act(async () => { await captured.actions!.checkUpdates(false); });

    expect(captured.state!.selectedUpdateIds).toContain('local-outdated');
    expect(captured.state!.librarySort).toBe('status');
    // 检测绝不写下载页 mod: 勾选。
    expect(captured.state!.selectedPackIds).not.toContain('mod:1915');

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    await act(async () => { byLabel('更多操作').click(); });
    await act(async () => { byLabel('复制待更新 ID').click(); });
    expect(writeText).toHaveBeenCalledWith('1915');
    expect(captured.state!.idsInput).toBe('1915');

    // 去下载页按钮已移除：直接调用保留的 action 验证跨页识别链路仍完整。
    expect(document.querySelector('[aria-label="去下载页"]')).toBeNull();
    await act(async () => { await captured.actions!.goOutdatedToDownload(); });
    await act(async () => { await Promise.resolve(); });

    expect(captured.state!.tab).toBe('download');
    expect(captured.state!.mods.map((mod) => mod.modId)).toContain(1915);
    expect(captured.state!.selectedPackIds).not.toContain('mod:1915');

    await act(async () => { byLabel('已选模组操作').click(); });
    await act(async () => { byLabel('全选当前已加载模组').click(); });
    expect(captured.state!.selectedPackIds).toContain('mod:1915');

    writeText.mockClear();
    await act(async () => { byLabel('已选模组操作').click(); });
    await act(async () => { byLabel('复制已选链接').click(); });
    expect(writeText).toHaveBeenCalledWith(apiPath.modPage(1915));
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmount();
  });
});

describe('v20/T05 链接生成统一静态回归', () => {
  it('S1 src 内无 modPage 字符串硬编码，全部走 apiPath.modPage', () => {
    const root = join(process.cwd(), 'src');
    const sources = readFileSync(join(root, 'config/index.ts'), 'utf-8');
    expect(sources).toContain('modPage: (modId: number) =>');
    const parser = readFileSync(join(root, 'services/modParser.ts'), 'utf-8');
    expect(parser).not.toContain('modPageUrl');
    expect(parser).not.toContain('webBaseUrl');
  });
});

describe('v20 UI · DownloadActions 与 A1 分流保持一致', () => {
  it('U1 key 未校验时 open/copy 按钮可点击，并真的打开主页 / 复制主页链接', async () => {
    await mount([React.createElement(DownloadActions, { modId: 1915 })]);
    await act(async () => { await captured.actions!.resolveMods('1915'); });
    await act(async () => { captured.actions!.clearKey(); });
    expect(captured.state!.keyStatus).toBe('unset');

    const openButton = byLabel('打开模组 1915 的 N 网主页') as HTMLButtonElement;
    const copyButton = byLabel('复制模组 1915 的主页链接') as HTMLButtonElement;
    expect(openButton.disabled).toBe(false);
    expect(copyButton.disabled).toBe(false);

    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    await act(async () => { openButton.click(); });
    expect(open).toHaveBeenCalledWith(apiPath.modPage(1915), '_blank', 'noopener');

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    await act(async () => { copyButton.click(); });
    expect(writeText).toHaveBeenCalledWith(apiPath.modPage(1915));
    Reflect.deleteProperty(navigator, 'clipboard');
    await unmount();
  });

  it('U2 Premium 一键下载仍保留 keyStatus 禁用守卫；open/copy 两按钮不再带 disabled', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/components/DownloadActions.tsx'),
      'utf-8',
    );
    expect(source).toContain("const disabled = state.keyStatus !== 'valid';");
    expect(source).toContain('一键下载');
    const premiumBlock = source.slice(source.indexOf('if (isPremium)'), source.indexOf('return (\n    <div', source.indexOf('if (isPremium)') + 1));
    expect(premiumBlock).toContain('disabled={disabled}');
    expect(source.match(/disabled=\{disabled\}/g)).toHaveLength(1);
    expect(source).not.toMatch(/download\(modId, 'open'\)\}[\s\S]{0,120}?disabled=/);
    expect(source).not.toMatch(/download\(modId, 'copy'\)\}[\s\S]{0,120}?disabled=/);
  });

  it('U3 Premium 且 key 有效时一键下载按钮可点（守卫未误伤真实下载）', async () => {
    await mount([React.createElement(DownloadActions, { modId: 1915 })]);
    mocks.validateKey.mockResolvedValueOnce({
      valid: true,
      tier: 'premium' as const,
      userName: 'Tester',
      message: '密钥有效',
    });
    await act(async () => { await captured.actions!.validate(); });
    const downloadButton = byLabel('一键下载模组 1915') as HTMLButtonElement;
    expect(downloadButton.disabled).toBe(false);
    await unmount();
  });
});

