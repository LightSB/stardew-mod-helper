// @vitest-environment jsdom
/**
 * v26/D 故障回归：大库场景下 Blob 读取失败 / createObjectURL 失败 / 数据缺失时，
 * 图片预览与 JSON 编辑弹窗必须照常可见，且错误就地提示，不再「点了没反应」。
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileTreeExplorer from '../src/components/workspace/FileTreeExplorer';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { readBlobText } from '../src/utils/fsTree';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const bump = (): void => {
    version += 1;
    listeners.forEach((listener) => listener());
  };
  const state = {
    localMods: [] as LocalMod[],
    explorer: { modId: null as string | null, path: [] as string[] },
  };
  const noop = vi.fn(() => undefined);
  return {
    state, bump,
    actions: {
      closeFolder: noop, navigateInto: noop, navigateUp: noop,
      addFolderIntoNode: noop, renameNode: noop, deleteNode: noop,
      pickFilesIntoNode: vi.fn(async () => undefined),
      writeManifest: vi.fn(async () => ({ ok: true })),
      writeTextFile: vi.fn(async () => ({ ok: true })),
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getVersion: (): number => version,
  };
});

vi.mock('../src/hooks/useAppState', async () => {
  const ReactModule = await import('react');
  return {
    useApp: () => {
      ReactModule.useSyncExternalStore(mocks.subscribe, mocks.getVersion, mocks.getVersion);
      return { state: mocks.state as unknown as AppState, actions: mocks.actions };
    },
  };
});

function fileNode(id: string, name: string, data?: Blob, mime = 'application/json'): FSTreeNode {
  return {
    nodeId: id, name, kind: 'file', children: [],
    data, size: data?.size ?? 0, mime,
  };
}

function makeMod(fileTree: FSTreeNode[]): LocalMod {
  return {
    id: 'm1', name: 'Display', author: '', version: '', description: '', manifest: null,
    updateKeys: [], nexusModIds: [], fileTree, fileCount: fileTree.length, totalSize: 0,
    rootFolder: 'Root', groupPath: 'Mods', source: 'folder-zip', uniqueId: '',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderExplorer(nodes: FSTreeNode[]): Promise<void> {
  mocks.state.localMods = [makeMod(nodes)];
  mocks.state.explorer = { modId: 'm1', path: [] };
  mocks.bump();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(React.createElement(FileTreeExplorer)); });
}

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
}

function byLabel(label: string): HTMLElement {
  const element = document.querySelector(`[aria-label="${label}"]`);
  expect(element, `找不到 ${label}`).not.toBeNull();
  return element as HTMLElement;
}

function dialog(label: string): HTMLElement {
  return byLabel(label);
}

async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click(); });
}

/** 读取兜底链含 setTimeout(FileReader)，需要等微任务/定时器结束后再断言弹窗。 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

/** 模拟已分离/损坏 Blob：text() 与 arrayBuffer() 都 reject，FileReader 也失败。 */
function detachedBlob(): Blob {
  return {
    size: 11,
    type: 'application/json',
    text: () => Promise.reject(new Error('blob is detached')),
    arrayBuffer: () => Promise.reject(new Error('blob is detached')),
  } as unknown as Blob;
}

class FailingFileReader {
  onerror: ((event: unknown) => void) | null = null;
  readAsArrayBuffer(): void {
    window.setTimeout(() => this.onerror?.(new Event('error')), 0);
  }
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(async () => { await cleanup(); });

describe('v26/D · Blob 读取兜底', () => {
  it('text() 抛错时回退 arrayBuffer()/TextDecoder 仍能读出原文', async () => {
    const real = new Blob(['{"Name":"fallback"}'], { type: 'application/json' });
    const brokenText = {
      ...real,
      text: () => Promise.reject(new Error('text() unavailable')),
      arrayBuffer: () => real.arrayBuffer(),
    } as unknown as Blob;
    await expect(readBlobText(brokenText)).resolves.toBe('{"Name":"fallback"}');
  });

  it('11MB+ 大 Blob 文本读取不截断、不报错', async () => {
    const bytes = new Uint8Array(11 * 1024 * 1024 + 1);
    bytes.fill(65);
    const text = await readBlobText(new Blob([bytes]));
    expect(text.length).toBe(bytes.length);
    expect(text[0]).toBe('A');
  });

  it('所有读取通道都失败才抛中文可读错误', async () => {
    vi.stubGlobal('FileReader', FailingFileReader);
    await expect(readBlobText(detachedBlob())).rejects.toThrow('无法读取文件内容');
  });
});

describe('v26/D · 弹窗不再静默消失', () => {
  it('content.json Blob 读取彻底失败时仍打开编辑弹窗并就地提示', async () => {
    vi.stubGlobal('FileReader', FailingFileReader);
    await renderExplorer([fileNode('json-1', 'content.json', detachedBlob())]);
    await click(byLabel('查看文件 content.json'));
    await settle();
    expect(dialog('编辑 content.json')).toBeTruthy();
    expect(document.querySelector('[data-testid="json-textarea"]')).toBeTruthy();
    expect(document.body.textContent).toContain('文件内容读取失败');
  });

  it('manifest.json Blob 读取彻底失败时仍打开编辑弹窗', async () => {
    vi.stubGlobal('FileReader', FailingFileReader);
    await renderExplorer([fileNode('manifest-1', 'manifest.json', detachedBlob())]);
    await click(byLabel('查看文件 manifest.json'));
    await settle();
    expect(dialog('编辑 manifest.json')).toBeTruthy();
    expect(document.querySelector('[data-testid="manifest-textarea"]')).toBeTruthy();
    expect(document.body.textContent).toContain('文件内容读取失败');
  });

  it('createObjectURL 抛错时图片预览弹窗保留并显示降级提示', async () => {
    const original = URL.createObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => { throw new Error('object url limit'); },
    });
    try {
      const png = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
      await renderExplorer([fileNode('img-1', 'sprite.png', png, 'image/png')]);
      await click(byLabel('查看文件 sprite.png'));
      await settle();
      expect(dialog('预览图片 sprite.png')).toBeTruthy();
      expect(document.body.textContent).toContain('图片预览不可用');
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: original });
    }
  });

  it('节点 data 缺失时也有可见预览弹窗，不再静默 return', async () => {
    await renderExplorer([fileNode('missing-1', 'content.json', undefined)]);
    await click(byLabel('查看文件 content.json'));
    await settle();
    expect(dialog('预览 content.json')).toBeTruthy();
    expect(document.body.textContent).toContain('文件数据不可用');
  });
});
