// @vitest-environment node
/**
 * v4 补充测试：dbService（IndexedDB 持久化）往返验证。
 * 使用 fake-indexeddb 提供内存 IndexedDB；node 环境原生 Blob 可被结构化克隆，
 * 与浏览器行为一致，可直接验证「Blob 字节不被 JSON 序列化破坏」。
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../src/config';
import {
  clearAll,
  deleteMod,
  loadAllMods,
  loadMeta,
  openDB,
  saveMeta,
  saveMod,
} from '../src/services/dbService';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

function makeLocalMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'db-mod-1',
    name: 'Blob Roundtrip',
    author: 'QA',
    version: '1.0.0',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [1915],
    fileTree: [],
    fileCount: 0,
    totalSize: 0,
    rootFolder: 'BlobMod',
    source: 'folder-zip',
    uniqueId: 'qa.blob',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}


beforeEach(async () => {
  await clearAll(true);
});

describe('D. dbService——IndexedDB 三 store 幂等与 Blob 字节往返', () => {

  it('D2 saveMod → loadAllMods 往返，fileTree 内 Blob 字节完整且仍为 Blob', async () => {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) bytes[i] = i;
    const data = new Blob([bytes], { type: 'application/octet-stream' });
    const tree: FSTreeNode[] = [
      {
        nodeId: 'dir-1', name: 'Assets', kind: 'dir', size: 0,
        children: [{ nodeId: 'file-1', name: 'a.xnb', kind: 'file', children: [], data, size: data.size }],
      },
    ];
    const mod = makeLocalMod({ fileTree: tree, fileCount: 1, totalSize: bytes.length });
    await saveMod(mod);
    const loaded = await loadAllMods();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe(mod.id);
    const findFile = (nodes: typeof loaded[0].fileTree): FSTreeNode | null => {
      for (const n of nodes) {
        if (n.kind === 'file' && n.nodeId === 'file-1') return n;
        const found = findFile(n.children);
        if (found) return found;
      }
      return null;
    };
    const fileNode = findFile(loaded[0].fileTree)!;
    const stored = fileNode.data!;
    expect(stored).toBeInstanceOf(Blob);
    const restored = new Uint8Array(await stored.arrayBuffer());
    expect(Array.from(restored)).toEqual(Array.from(bytes));
    expect(fileNode.nodeId).toBe('file-1');
  });

  it('D3 saveMod 同 id 再存为 upsert（put 非 add），deleteMod 移除单条', async () => {
    await saveMod(makeLocalMod({ id: 'x', name: 'Old' }));
    await saveMod(makeLocalMod({ id: 'x', name: 'New' }));
    expect((await loadAllMods()).map((m) => m.name)).toEqual(['New']);
    await saveMod(makeLocalMod({ id: 'y', name: 'Keep' }));
    await deleteMod('x');
    expect((await loadAllMods()).map((m) => m.id)).toEqual(['y']);
  });




});
