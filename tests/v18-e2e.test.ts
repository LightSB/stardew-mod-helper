// @vitest-environment jsdom
/** v18/T4：端到端 QA——两个真实截图场景、错误透传到面板数据、Q4 改名链路、Q1 严格回归。 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { readBlobText } from '../src/utils/fsTree';
import { patchManifestName, parseManifestText } from '../src/services/zipService';
import type { AppState } from '../src/types/domain';
import type { FSTreeNode, LocalMod, WriteManifestResult, WriteTextFileResult } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  saveMod: vi.fn(async (_mod: unknown) => undefined),
  saveMods: vi.fn(async (_mods: unknown[]) => undefined),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
  saveMeta: vi.fn(async (_key: string, _value: unknown) => undefined),
  loadMeta: vi.fn(async (_key: string) => undefined as unknown),
  deleteMod: vi.fn(async (_id: string) => undefined),
  clearAll: vi.fn(async (_includeMeta?: boolean) => undefined),
  pushToast: vi.fn(),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: (mod: unknown) => mocks.saveMod(mod),
  saveMods: (mods: unknown[]) => mocks.saveMods(mods),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: (key: string, value: unknown) => mocks.saveMeta(key, value),
  loadMeta: (key: string) => mocks.loadMeta(key),
  deleteMod: (id: string) => mocks.deleteMod(id),
  clearAll: (includeMeta?: boolean) => mocks.clearAll(includeMeta),
}));

vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: mocks.pushToast, toasts: [], dismissToast: vi.fn() }),
}));

let probe: { state: AppState; actions: AppActions } | null = null;

function current(): { state: AppState; actions: AppActions } {
  if (!probe) {
    throw new Error('测试探针未挂载');
  }
  return probe;
}

function Probe(): null {
  probe = useApp();
  return null;
}

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

async function mount(): Promise<Mounted> {
  probe = null;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(AppStoreProvider, null, React.createElement(Probe)));
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { root, container };
}

async function unmount(mounted: Mounted): Promise<void> {
  await act(async () => {
    mounted.root.unmount();
  });
  mounted.container.remove();
}

/** findNode 按 nodeId 查找；这里按文件名定位上传后树中的节点。 */
function findByName(tree: FSTreeNode[], name: string): FSTreeNode | null {
  for (const node of tree) {
    if (node.name === name) {
      return node;
    }
    if (node.kind === 'dir') {
      const found = findByName(node.children, name);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

async function zipFile(entries: Record<string, string>, name = 'mods.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(entries)) {
    zip.file(path, text);
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], name, { type: 'application/zip' });
}

const COMMENT_MANIFEST = [
  '{',
  '  // 截图场景 A：行注释',
  '  "Name": "场景A", /* 块注释 */',
  '  /* 跨行',
  '     第二行 */',
  '  "UpdateKeys": ["Nexus:520"],',
  '  "UniqueID": "scene.a"',
  '}',
].join('\n');

const TRAILING_MANIFEST =
  '{\n  "Name": "场景B",\n  "UpdateKeys": ["Nexus:520",],\n  "UniqueID": "scene.b",\n}';

const BAD_MANIFEST = '{\n  "Name": "坏模组",\n  "Author" "缺冒号"\n}';

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('v18/T4 · 截图场景真实上传链路', () => {
  it('场景 A/B 两个带注释 / 尾逗号的 manifest 全部入库，lastParseIssues 为空', async () => {
    const mounted = await mount();
    const file = await zipFile({
      'Mods/SceneA/manifest.json': COMMENT_MANIFEST,
      'Mods/SceneA/note.txt': 'a',
      'Mods/SceneB/manifest.json': TRAILING_MANIFEST,
      'Mods/SceneB/note.txt': 'b',
    });
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    const { state } = current();
    // 【v64/T02】1 FsRoot + 2 索引记录，一次 saveMods 单事务。
    expect(state.localMods).toHaveLength(3);
    expect(state.lastParseIssues).toEqual([]);
    expect(state.uploadProgress?.phase).toBe('done');
    expect(mocks.saveMods).toHaveBeenCalledTimes(1);
    expect((mocks.saveMods.mock.calls[0][0] as unknown[])).toHaveLength(3);
    expect(mocks.pushToast.mock.calls.some(([message]) => String(message).includes('无法解析'))).toBe(false);
    expect(state.localMods.filter((mod) => mod.role === 'mod').map((mod) => mod.name).sort())
      .toEqual(['场景A', '场景B']);
    await unmount(mounted);
  });

  it('真非法 manifest 的中文 detail 原样进入 lastParseIssues，零持久化', async () => {
    const mounted = await mount();
    const file = await zipFile({ 'Mods/BadOne/manifest.json': BAD_MANIFEST });
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    const issues = current().state.lastParseIssues;
    expect(issues).toHaveLength(1);
    expect(issues[0].folderPath).toBe('Mods/BadOne');
    expect(issues[0].issueDetail?.line).toBe(3);
    expect(issues[0].issueDetail?.hint).toContain('manifest.json');
    expect(issues[0].reason).toContain('第 3 行第');
    expect(issues[0].reason).not.toMatch(/Unexpected|Unrecognized|JSON Parse error/);
    expect(mocks.saveMeta.mock.calls.every(([key]) => key !== 'lastParseIssues')).toBe(true);
    await unmount(mounted);
  });

  it('严格 JSON 基线：字段解析与 v12 完全一致', () => {
    const text = JSON.stringify({
      Name: 'Strict', author: 'A', version: '1.2.3', description: 'D',
      UpdateKeys: 'Nexus:2400', UniqueID: 'strict.id', Custom: 'ignored',
    });
    const parsed = parseManifestText(text);
    expect(parsed).toEqual({
      ok: true,
      manifest: {
        Name: 'Strict', Author: 'A', Version: '1.2.3', Description: 'D',
        UpdateKeys: ['Nexus:2400'], UniqueID: 'strict.id',
      },
    });
  });
});

describe('v18/T4 · Q4 改名链路与 Q1 writeTextFile 严格回归', () => {
  it('带注释 manifest 改名 → writeManifest 校验通过，写回文本可被原生 JSON.parse 解析', async () => {
    const mounted = await mount();
    const file = await zipFile({ 'Mods/SceneA/manifest.json': COMMENT_MANIFEST });
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    const root = current().state.localMods.find((item) => item.role === 'fs-root')!;
    const mod = current().state.localMods.find((item) => item.role === 'mod')!;
    const node = findByName(root.fileTree, 'manifest.json');
    expect(node).not.toBeNull();

    const patched = patchManifestName(COMMENT_MANIFEST, '改名成功');
    expect(() => JSON.parse(patched)).not.toThrow();

    let result!: WriteManifestResult;
    await act(async () => {
      result = await current().actions.writeManifest(mod.id, node!.nodeId, patched);
    });
    expect(result.ok).toBe(true);
    const savedMod = current().state.localMods.find((item) => item.id === mod.id)!;
    expect(savedMod.name).toBe('改名成功');
    const savedRoot = current().state.localMods.find((item) => item.role === 'fs-root')!;
    expect(await readBlobText(findByName(savedRoot.fileTree, 'manifest.json')!.data!)).toBe(patched);
    // 导入 + FsRoot manifest 写回各一次 saveMods 单事务；真实树写入口不再是逐模 saveMod。
    expect(mocks.saveMods).toHaveBeenCalledTimes(2);
    expect(mocks.saveMod).toHaveBeenCalledTimes(0);
    await unmount(mounted);
  });

  it('Q1：普通 json 写回仍走严格 JSON.parse，带注释内容返回 INVALID_JSON', async () => {
    const mounted = await mount();
    const file = await zipFile({
      'Mods/Plain/manifest.json': JSON.stringify({ name: 'Plain', uniqueId: 'plain' }),
      'Mods/Plain/content.json': '{}',
    });
    await act(async () => {
      await current().actions.uploadFolderZip(file);
    });
    const mod = current().state.localMods[0];
    const node = findByName(mod.fileTree, 'content.json');
    expect(node).not.toBeNull();

    let result!: WriteTextFileResult;
    await act(async () => {
      result = await current().actions.writeTextFile(mod.id, node!.nodeId, '{\n // 注释\n "a": 1\n}');
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('INVALID_JSON');
      expect(result.message).toBe('JSON 格式无效，请检查后重试');
    }
    expect(await readBlobText(findByName(mod.fileTree, 'content.json')!.data!)).toBe('{}');
    await unmount(mounted);
  });
});
