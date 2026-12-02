// @vitest-environment jsdom
/**
 * 【v59/T03】层级选择器 UI：只渲染当前层、逐级下钻/面包屑回退、惰性索引、
 * 自环禁用、Q3 归档根二次确认、movingRef 防重入。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MoveTargetTree, { type MoveTargetTreeProps } from '../src/components/workspace/MoveTargetTree';
import { AppStoreProvider } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { FSTreeNode, LocalMod, NodeRef } from '../src/types/workspace';
import { buildArchiveIndex } from '../src/utils/archiveTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMods: vi.fn(async () => undefined),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
}));
vi.mock('../src/services/dbService', () => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: vi.fn(async () => undefined),
  openDB: () => mocks.openDB(),
}));

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob(['x']), size: 1 };
}
function dir(nodeId: string, name: string, children: FSTreeNode[] = []): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(id: string, fileTree: FSTreeNode[]): LocalMod {
  return {
    id, name: id, author: 'T', version: '1', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree, fileCount: 1, totalSize: 1,
    rootFolder: id, source: 'folder-zip', uniqueId: id, updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: null, addedAt: '2024-01-01T00:00:00Z',
    sourcePath: 'CP/AutoDoor/',
  };
}

const mods = [makeMod('m1', [
  dir('d-assets', 'assets', [dir('d-deep', 'deep', [file('f-a', 'a.txt')])]),
  dir('d-docs', 'docs'),
])];

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function mountTree(overrides: Partial<MoveTargetTreeProps> = {}): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const props: MoveTargetTreeProps = {
    sources: [{ modId: 'm2', nodeId: 'd-other' }],
    mods,
    defaultArchive: false,
    sort: 'name',
    getMoveArchiveIndex: () => buildArchiveIndex(mods),
    onConfirm: vi.fn(async () => undefined),
    onCancel: vi.fn(),
    ...overrides,
  };
  await act(async () => {
    root!.render(React.createElement(
      ToastProvider,
      null,
      React.createElement(AppStoreProvider, null, React.createElement(MoveTargetTree, props)),
    ));
  });
}

function findButton(label: string): HTMLButtonElement | undefined {
  return Array.from(document.body.querySelectorAll('button')).find((button) =>
    (button.getAttribute('aria-label') ?? button.textContent ?? '').includes(label),
  );
}
function bodyText(): string {
  return document.body.textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAllMods.mockResolvedValue(mods);
});
afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('v59/T03-A · 只列当前层与逐级浏览', () => {
  it('根层只有归档根 + 挂载点，绝不出现孙层目录或全路径拍平', async () => {
    await mountTree();
    expect(bodyText()).toContain('归档根（合并视图）');
    expect(bodyText()).toContain('m1');
    expect(bodyText()).not.toContain('assets');
    expect(bodyText()).not.toContain('deep');
    expect(bodyText()).not.toContain('CP/AutoDoor/assets');
  });

  it('点挂载点进入子层，只见 assets/docs；面包屑可回退上级', async () => {
    await mountTree();
    await act(async () => { findButton('进入 m1')!.click(); });
    expect(bodyText()).toContain('assets');
    expect(bodyText()).toContain('docs');
    expect(bodyText()).not.toContain('deep');
    expect(findButton('返回到 assets')).toBeUndefined();

    await act(async () => { findButton('进入 assets')!.click(); });
    expect(bodyText()).toContain('deep');
    expect(findButton('返回到 assets')).toBeDefined();

    await act(async () => { findButton('全部文件')!.click(); });
    expect(bodyText()).not.toContain('assets');
  });

  it('挂载点浏览路径零归档索引；首次进入归档根才构建一次', async () => {
    const getMoveArchiveIndex = vi.fn(() => buildArchiveIndex(mods));
    await mountTree({ getMoveArchiveIndex });
    expect(getMoveArchiveIndex).not.toHaveBeenCalled();
    await act(async () => { findButton('进入 归档根')!.click(); });
    expect(getMoveArchiveIndex).toHaveBeenCalledTimes(1);
    expect(bodyText()).toContain('CP');
  });
});

describe('v59/T03-B · 自环 / 二次确认 / 防重入', () => {
  it('源为 assets 时该行标记不可移入，以此目录为目标时禁用确认', async () => {
    const sources: NodeRef[] = [{ modId: 'm1', nodeId: 'd-assets' }];
    await mountTree({ sources });
    await act(async () => { findButton('进入 m1')!.click(); });
    const assetsRow = findButton('进入 assets')!;
    expect(assetsRow.textContent).toContain('不可移入');
    await act(async () => { assetsRow.click(); });
    const confirm = findButton('移动到当前文件夹')! as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(bodyText()).toContain('不能将文件夹移动到自身或其子目录中');
  });

  it('Q3：归档根作为目标需二次确认，取消不提交', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onConfirm = vi.fn(async () => undefined);
    await mountTree({ defaultArchive: true, onConfirm });
    const button = findButton('移动到当前文件夹')!;
    await act(async () => { button.click(); });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    await act(async () => { button.click(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toEqual({ modId: '__archive__', nodeId: '' });
  });

  it('防重入：确认进行中连续点击只提交一次', async () => {
    let release: () => void = () => undefined;
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => {
      release = resolve;
    }));
    await mountTree({ onConfirm });
    await act(async () => { findButton('进入 m1')!.click(); });
    const button = findButton('移动到当前文件夹')!;
    await act(async () => {
      button.click();
      button.click();
      button.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(bodyText()).toContain('正在移动，请稍候');
    await act(async () => { release(); });
  });
});
