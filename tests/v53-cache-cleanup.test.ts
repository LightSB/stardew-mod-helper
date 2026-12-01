// @vitest-environment jsdom
/**
 * v53/T01 · 缓存清理数据层基线（§9 七项）：
 *  ① 孤儿清除 / ② Blob 字节全等 / ③ meta 不变 / ④ 事务回滚原 4 条全在 /
 *  ⑤ keepIds mismatch 零写 / ⑥ 幂等 / ⑦ scanCache 忙守卫不读 DB。
 * 最高红线：compactMods 失败必须整事务回滚，绝不出现「库空了」。
 */
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, useApp, type AppActions } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import * as dbService from '../src/services/dbService';
import type { CacheScanResult } from '../src/types/cacheCleanup';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom 自带 Blob 无法被 fake-indexeddb 结构化克隆；换成 Node Blob（与 v4-db 的 node 环境等价）。
(globalThis as unknown as { Blob: typeof Blob }).Blob = NodeBlob as unknown as typeof Blob;

const scanMocks = vi.hoisted(() => ({
  getAllModKeys: vi.fn(async (): Promise<string[]> => []),
}));

vi.mock('../src/services/dbService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/dbService')>();
  return {
    ...actual,
    getAllModKeys: (...args: unknown[]): Promise<string[]> => scanMocks.getAllModKeys(...args),
  };
});

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-1', name: 'Alpha Mod', author: 'QA', version: '1.0.0', description: '',
    manifest: null, updateKeys: [], nexusModIds: [1915], fileTree: [], fileCount: 0,
    totalSize: 0, rootFolder: 'AlphaMod', source: 'folder-zip', uniqueId: 'qa.alpha',
    updateStatus: 'latest', updateInfo: null, checkError: '', lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

const BLOB_BYTES = new Uint8Array([0, 1, 2, 3, 255, 254, 128, 64, 32, 16, 8, 4]);

function blobTree(): FSTreeNode[] {
  const data = new Blob([BLOB_BYTES], { type: 'application/octet-stream' });
  return [{
    nodeId: 'dir-1', name: 'Assets', kind: 'dir', children: [
      { nodeId: 'file-1', name: 'a.xnb', kind: 'file', children: [], data, size: data.size },
    ],
    size: data.size,
  }];
}

/** 绕过 normalizeLocalMod，直接观察 mods store 中的原始记录。 */
async function rawMods(): Promise<Array<Record<string, unknown>>> {
  const db = await dbService.openDB();
  return new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
    const transaction = db.transaction('mods', 'readonly');
    const request = transaction.objectStore('mods').getAll();
    request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
    request.onerror = () => reject(request.error ?? new Error('读取原始记录失败'));
  });
}

async function rawMeta(key: string): Promise<unknown> {
  const db = await dbService.openDB();
  return new Promise<unknown>((resolve, reject) => {
    const transaction = db.transaction('meta', 'readonly');
    const request = transaction.objectStore('meta').get(key);
    request.onsuccess = () => resolve((request.result as { value?: unknown } | undefined)?.value);
    request.onerror = () => reject(request.error ?? new Error('读取 meta 失败'));
  });
}

/** 4 条记录：3 条在库 + 1 条孤儿；每条带 Blob，全部含自定义字段验证原样写回。 */
async function seedFour(): Promise<LocalMod[]> {
  const mods = [
    makeMod({ id: 'mod-1', name: 'Alpha', fileTree: blobTree(), totalSize: BLOB_BYTES.length }),
    makeMod({ id: 'mod-2', name: 'Beta', fileTree: blobTree(), totalSize: BLOB_BYTES.length }),
    makeMod({ id: 'mod-3', name: 'Gamma', fileTree: blobTree(), totalSize: BLOB_BYTES.length }),
    makeMod({ id: 'orphan-1', name: 'Deleted Long Ago', fileTree: blobTree(), totalSize: BLOB_BYTES.length }),
  ];
  for (const mod of mods) {
    await dbService.saveMod(mod);
  }
  return mods;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function cleanup(): Promise<void> {
  if (root) {
    await act(async () => { root!.unmount(); });
    root = null;
  }
  container?.remove();
  container = null;
  document.body.innerHTML = '';
}

beforeEach(async () => {
  await dbService.clearAll(true);
  await dbService.saveMeta('schemaVersion', 4);
  await dbService.saveMeta('selectedPackIds', ['mod-2']);
  scanMocks.getAllModKeys.mockReset();
  scanMocks.getAllModKeys.mockImplementation(async () => ['mod-1', 'mod-2', 'mod-3', 'orphan-1']);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

describe('v53/T01 · compactMods 单事务原子重建', () => {
  it('① 3 个模组的库 + 1 个孤儿 → 重建后只剩 3 条，库内模组完好', async () => {
    await seedFour();
    const outcome = await dbService.compactMods(['mod-1', 'mod-2', 'mod-3']);
    expect(outcome).toEqual({ ok: true, kept: 3, dropped: 1 });
    expect((await rawMods()).map((item) => item.id).sort()).toEqual(['mod-1', 'mod-2', 'mod-3']);
    const loaded = await dbService.loadAllMods();
    expect(loaded.map((mod) => mod.id).sort()).toEqual(['mod-1', 'mod-2', 'mod-3']);
    expect(loaded.some((mod) => mod.id === 'orphan-1')).toBe(false);
  });

  it('② 重建后 Blob 仍是 Blob 且逐字节相等；原始记录不经 normalizeLocalMod', async () => {
    const seeded = await seedFour();
    // 原始记录塞入 normalizeLocalMod 会丢弃的字段：压缩后必须原样保留。
    const db = await dbService.openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('mods', 'readwrite');
      const store = transaction.objectStore('mods');
      const record = { ...seeded[0], v53RawSentinel: 'must-survive' };
      store.put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    const outcome = await dbService.compactMods(['mod-1', 'mod-2', 'mod-3']);
    expect(outcome.ok).toBe(true);
    const raw = await rawMods();
    const sentinel = raw.find((item) => item.id === 'mod-1');
    expect(sentinel?.v53RawSentinel).toBe('must-survive');
    const loaded = await dbService.loadAllMods();
    const file = loaded.find((mod) => mod.id === 'mod-1')!.fileTree[0].children[0].data!;
    expect(file).toBeInstanceOf(Blob);
    expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual(Array.from(BLOB_BYTES));
  });

  it('③ meta 的 schemaVersion=4 / selectedPackIds 一字未改', async () => {
    await seedFour();
    await dbService.compactMods(['mod-1', 'mod-2', 'mod-3']);
    expect(await rawMeta('schemaVersion')).toBe(4);
    expect(await rawMeta('selectedPackIds')).toEqual(['mod-2']);
    expect(dbService.SCHEMA_VERSION).toBe(4);
  });

  it('④ 一次 put 抛错 → promise reject；重开库后原 4 条（含孤儿）全在', async () => {
    await seedFour();
    const before = (await rawMods()).map((item) => item.id).sort();
    expect(before).toEqual(['mod-1', 'mod-2', 'mod-3', 'orphan-1']);
    const originalPut = IDBObjectStore.prototype.put;
    let putCalls = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ): IDBRequest<IDBValidKey> {
      putCalls += 1;
      if (putCalls === 1) {
        throw new Error('injected put failure');
      }
      return originalPut.call(this, value as never, key as never);
    });
    await expect(dbService.compactMods(['mod-1', 'mod-2', 'mod-3'])).rejects.toThrow('injected put failure');
    spy.mockRestore();
    // 事务已回滚：clear 与后续 put 均未落盘。
    expect((await rawMods()).map((item) => item.id).sort()).toEqual(before);
  });

  it('⑤ keepIds 含 DB 中不存在的 id → ok:false / dropped:0 / 零写', async () => {
    await seedFour();
    const before = await rawMods();
    const outcome = await dbService.compactMods(['mod-1', 'mod-2', 'mod-3', 'ghost-id']);
    expect(outcome).toEqual({ ok: false, kept: 0, dropped: 0 });
    expect(await rawMods()).toEqual(before);
  });

  it('⑥ 连续执行两次：第二次 dropped=0，库仍为 3 条', async () => {
    await seedFour();
    const first = await dbService.compactMods(['mod-1', 'mod-2', 'mod-3']);
    const second = await dbService.compactMods(['mod-1', 'mod-2', 'mod-3']);
    expect(first).toEqual({ ok: true, kept: 3, dropped: 1 });
    expect(second).toEqual({ ok: true, kept: 3, dropped: 0 });
    expect((await rawMods()).map((item) => item.id).sort()).toEqual(['mod-1', 'mod-2', 'mod-3']);
  });
});

describe('v53/T01 · scanCache 忙守卫', () => {
  it('⑦ uploadProgress 非 done → canProceed=false 且未调用 getAllModKeys', async () => {
    let probeActions: AppActions | null = null;
    let probeState: unknown = null;
    function Probe(): null {
      const app = useApp();
      probeActions = app.actions;
      probeState = app.state;
      return null;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(ToastProvider, null,
          React.createElement(AppStoreProvider, null, React.createElement(Probe))),
      );
    });
    expect(probeActions).not.toBeNull();
    // 启动水合会重置 uploadProgress；等水合落地后再置忙，避免测试自身的竞态。
    for (let attempt = 0; attempt < 30 && !(probeState as { libraryHydrated?: boolean }).libraryHydrated; attempt += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    }
    await act(async () => {
      probeActions!.setProgress('upload', { phase: 'reading', current: 0, total: 1 });
    });
    let result: CacheScanResult | undefined;
    await act(async () => {
      result = await probeActions!.scanCache();
    });
    expect(result!.canProceed).toBe(false);
    expect(result!.blockReason).toBeTruthy();
    expect(scanMocks.getAllModKeys).not.toHaveBeenCalled();
  });
});
