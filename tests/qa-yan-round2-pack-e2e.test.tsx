// @vitest-environment jsdom
/**
 * QA 严过关 · Round 2 独立端到端打包探针。
 * 刻意不 import buildPackPlan / buildAncestorTree / collectPackSelection 等被测 helper：
 * 自己写死期望 zip 路径，走真实 AppStoreProvider + PackPanel + packSelected，
 * 用 JSZip 回读产物，避免"用被测代码验证被测代码"的自证循环。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FS_ROOT_ID } from '../src/config';
import { AppStoreProvider, useApp } from '../src/hooks/useAppState';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import PackPanel from '../src/components/workspace/PackPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  captured: null as { blob: Blob; filename: string } | null,
  loadAllMods: vi.fn(async (_o?: unknown) => [] as LocalMod[]),
  loadMeta: vi.fn(async (_k: string) => undefined as unknown),
  saveMeta: vi.fn(async () => undefined),
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async () => undefined),
  saveModsAndDelete: vi.fn(async () => undefined),
  deleteMod: vi.fn(async () => undefined),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  loadAllMods: (o?: unknown) => mocks.loadAllMods(o),
  loadMeta: (k: string) => mocks.loadMeta(k),
  saveMeta: (...a: unknown[]) => mocks.saveMeta(...a),
  saveMod: (...a: unknown[]) => mocks.saveMod(...a),
  saveMods: (...a: unknown[]) => mocks.saveMods(...a),
  saveModsAndDelete: (...a: unknown[]) => mocks.saveModsAndDelete(...a),
  deleteMod: (...a: unknown[]) => mocks.deleteMod(...a),
}));

vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));

vi.mock('../src/utils/download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/download')>();
  return {
    ...actual,
    downloadBlobFile: async (blob: Blob, filename: string) => {
      mocks.captured = { blob, filename };
    },
  };
});

function f(nodeId: string, name: string, text: string): FSTreeNode {
  return {
    nodeId, name, kind: 'file', children: [], data: new Blob([text]),
    size: text.length, mime: 'text/plain',
  };
}
function d(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function mod(id: string, name: string, extra: Partial<LocalMod> = {}): LocalMod {
  return {
    id, name, author: 'a', version: '1.0', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree: [], fileCount: 0, totalSize: 0,
    rootFolder: '', source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    ...extra,
  };
}

/** 1 FsRoot：前置下有 CheckCompatibility 与未勾选兄弟 OtherMod；功能下有 ModB。 */
function buildFsFixture() {
  const cc = d('n-cc', 'CheckCompatibility', [
    f('f-cc-m', 'manifest.json', 'M'.repeat(600)),
    f('f-cc-c', 'config.json', 'C'.repeat(400)),
  ]);
  const other = d('n-other', 'OtherMod', [f('f-other', 'other.txt', 'O'.repeat(100))]);
  const mb = d('n-b', 'ModB', [f('f-b', 'x.txt', 'X'.repeat(300))]);
  const tree = [d('n-pre', '前置', [cc, other]), d('n-fun', '功能', [mb])];
  const fsRoot = mod(FS_ROOT_ID, '全部文件', { role: 'fs-root', fileTree: tree });
  // totalSize 故意写错，验证弹窗不采用错误索引值。
  const idxCC = mod('idx-cc', 'CheckCompatibility', { treeRootId: 'n-cc', totalSize: 9999 });
  const idxOther = mod('idx-other', 'OtherMod', { treeRootId: 'n-other' });
  const idxB = mod('idx-b', 'ModB', { treeRootId: 'n-b' });
  return {
    all: [fsRoot, idxCC, idxOther, idxB],
    idsCC: ['idx-cc'],
    idsCCAndOther: ['idx-cc', 'idx-other'],
    idsCCAndB: ['idx-cc', 'idx-b'],
  };
}

/**
 * QA 自造：前置下两个「同名同构」模组目录（nodeId 不同但 name 相同），
 * 各自含 same.txt，用于制造「完整 zip 路径真正冲突」上端到端验证 -2 只加末段且不覆盖内容。
 */
function buildDupFixture() {
  const dupA = d('n-dup-a', 'DupMod', [
    f('f-dup-a-same', 'same.txt', 'AAAA'),
    f('f-dup-a-only', 'only-a.txt', 'AA'),
  ]);
  const dupB = d('n-dup-b', 'DupMod', [
    f('f-dup-b-same', 'same.txt', 'BBBB'),
    f('f-dup-b-only', 'only-b.txt', 'BB'),
  ]);
  const tree = [d('n-dup-pre', '前置', [dupA, dupB])];
  const fsRoot = mod(FS_ROOT_ID, '全部文件', { role: 'fs-root', fileTree: tree });
  const idxA = mod('idx-dup-a', 'DupMod', { treeRootId: 'n-dup-a' });
  const idxB = mod('idx-dup-b', 'DupMod', { treeRootId: 'n-dup-b' });
  return { all: [fsRoot, idxA, idxB], ids: ['idx-dup-a', 'idx-dup-b'] };
}

/** 无 FsRoot 旧库：文件藏在下级子目录，顶层只有 dir。 */
function buildLegacyFixture() {
  const nested = d('o-nested', 'nested', [f('f-old', 'manifest.json', 'B'.repeat(2048))]);
  const oldA = mod('old-a', 'OldA', { fileTree: [d('o-a', 'OldA', [nested])] });
  const oldB = mod('old-b', 'OldB', { fileTree: [] });
  return { all: [oldA, oldB], ids: ['old-a', 'old-b'] };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function buttonByText(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!found) throw new Error(`未找到按钮：${text}`);
  return found as HTMLButtonElement;
}

async function mount(fixture: { all: LocalMod[]; ids: string[] }): Promise<void> {
  mocks.captured = null;
  mocks.loadAllMods.mockResolvedValue(fixture.all);
  mocks.loadMeta.mockResolvedValue(fixture.ids);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      React.createElement(
        AppStoreProvider,
        null,
        React.createElement(PackPanel, { onGoLocal: () => undefined, overlay: true, onClose: () => undefined }),
      ),
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function clickConfirmPack(): Promise<void> {
  await act(async () => { buttonByText('打包所选').click(); });
  expect(document.body.textContent).toContain('确认打包以下模组？');
  await act(async () => { buttonByText('确认打包').click(); });
  const start = Date.now();
  while (!mocks.captured && Date.now() - start < 3000) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(mocks.captured).not.toBeNull();
}

async function readZipPaths(): Promise<string[]> {
  const zip = await JSZip.loadAsync(mocks.captured!.blob.arrayBuffer());
  return Object.keys(zip.files).filter((name) => !zip.files[name]?.dir).sort();
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mocks.captured = null;
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  mocks.captured = null;
});

describe('QA Round2 · 不依赖 helper 的端到端打包验证', () => {
  it('A1 只勾选前置/CheckCompatibility：zip 含完整分类层，未勾选兄弟与跨分类模组均不卷入', async () => {
    const fx = buildFsFixture();
    await mount({ all: fx.all, ids: fx.idsCC });

    const text = document.body.textContent ?? '';
    expect(text).toContain('已选 1 个模组 · 2 个文件 · 1.0 KB');
    expect(text).not.toContain('9.8 KB'); // 9999 字节错误索引值不应被采用
    expect(text).not.toContain('OtherMod');
    expect(text).not.toContain('ModB');
    expect(buttonByText('打包所选').disabled).toBe(false);

    await clickConfirmPack();
    const paths = await readZipPaths();
    // 期望路径手写，不调用任何生产 helper。
    expect(paths).toEqual([
      '前置/CheckCompatibility/config.json',
      '前置/CheckCompatibility/manifest.json',
    ]);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.every((p) => !p.startsWith('/') && !p.includes('undefined') && !p.includes('//'))).toBe(true);
  });

  it('A2 同分类多模组勾选：各自带正确分类层，无 -2 去重后缀/重复父链', async () => {
    const fx = buildFsFixture();
    await mount({ all: fx.all, ids: fx.idsCCAndOther });

    const text = document.body.textContent ?? '';
    expect(text).toContain('已选 2 个模组 · 3 个文件 · 1.1 KB');
    expect(buttonByText('打包所选').disabled).toBe(false);

    await clickConfirmPack();
    const paths = await readZipPaths();
    expect(paths).toEqual([
      '前置/CheckCompatibility/config.json',
      '前置/CheckCompatibility/manifest.json',
      '前置/OtherMod/other.txt',
    ]);
    expect(paths.some((p) => p.includes('前置-2'))).toBe(false);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('A3 跨分类勾选 CheckCompatibility+ModB：前置/与功能/各自正确、互不串类、无 -2', async () => {
    const fx = buildFsFixture();
    await mount({ all: fx.all, ids: fx.idsCCAndB });

    const text = document.body.textContent ?? '';
    // CheckCompatibility 1000B + ModB 300B = 1300B = 1.3 KB（A2 的 1.1KB 是 CC+OtherMod）
    expect(text).toContain('已选 2 个模组 · 3 个文件 · 1.3 KB');
    expect(text).not.toContain('OtherMod'); // 未勾选的同分类兄弟不卷入

    await clickConfirmPack();
    const paths = await readZipPaths();
    // 期望路径手写：跨分类各自保留自己的分类层，无串类、无 -2。
    // 排序：前(U+524D) < 功(U+529F)，故前置在前。
    expect(paths).toEqual([
      '前置/CheckCompatibility/config.json',
      '前置/CheckCompatibility/manifest.json',
      '功能/ModB/x.txt',
    ]);
    expect(paths.some((p) => p.includes('-2'))).toBe(false);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('A4 完整路径真正冲突：仅末段加 -2、父链不变、两份内容不静默覆盖', async () => {
    const fx = buildDupFixture();
    await mount(fx);

    await clickConfirmPack();
    const zip = await JSZip.loadAsync(mocks.captured!.blob.arrayBuffer());
    const paths = Object.keys(zip.files)
      .filter((name) => !zip.files[name]?.dir)
      .sort();
    // 期望：只有冲突的 same.txt 第二份加 -2（末段），父链「前置/DupMod」不变。
    expect(paths).toEqual([
      '前置/DupMod/only-a.txt',
      '前置/DupMod/only-b.txt',
      '前置/DupMod/same.txt',
      '前置/DupMod/same.txt-2',
    ]);
    expect(paths.some((p) => p.includes('前置-2') || p.includes('DupMod-2'))).toBe(false);
    expect(new Set(paths).size).toBe(paths.length);
    // 关键：冲突的两份内容各自保留，未被静默覆盖。
    expect(await zip.file('前置/DupMod/same.txt')!.async('string')).toBe('AAAA');
    expect(await zip.file('前置/DupMod/same.txt-2')!.async('string')).toBe('BBBB');
    expect(await zip.file('前置/DupMod/only-a.txt')!.async('string')).toBe('AA');
    expect(await zip.file('前置/DupMod/only-b.txt')!.async('string')).toBe('BB');
  });

  it('B1 旧库无 FsRoot：弹窗显示可打包 → 点确认必产出 zip，子目录文件在产物中且统计一致', async () => {
    const fx = buildLegacyFixture();
    await mount(fx);

    const text = document.body.textContent ?? '';
    expect(text).toContain('已选 1 个模组 · 1 个文件 · 2.0 KB');
    expect(text).not.toContain('已选 0 个模组');
    expect(buttonByText('打包所选').disabled).toBe(false);

    await clickConfirmPack();
    const paths = await readZipPaths();
    expect(paths).toEqual(['OldA/nested/manifest.json']);
  });
});
