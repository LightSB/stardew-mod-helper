/**
 * 【QA 独立验证 · v59/T04】openCursor 数据完整性独立复核：
 * 非字典序插入顺序 / 50 条等价 / Blob 字节 / 坏记录隔离 / 空库 / 重复读取不丢数据。
 * 与工程师测试不同：不复用其夹具，直接以原始 getAll + 同一 normalize 作黄金对照。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { clearAll, loadAllMods, openDB, saveMods } from '../src/services/dbService';
import { normalizeLocalMod } from '../src/utils/normalizeLocalMod';
import { materializeSourcePath } from '../src/utils/sourcePathMaterialize';

function node(nodeId: string, name: string, payload: string): FSTreeNode {
  return {
    nodeId,
    name,
    kind: 'file',
    children: [],
    data: new Blob([payload]),
    size: payload.length,
    mime: 'application/octet-stream',
  };
}
function makeRaw(index: number): LocalMod {
  return {
    id: `qa-${String(index).padStart(3, '0')}`,
    name: `QA 模组 ${index}`,
    author: 'QA',
    version: `v${index}`,
    description: 'desc',
    manifest: null,
    updateKeys: [],
    nexusModIds: [index],
    fileTree: [{ nodeId: `dir-${index}`, name: 'assets', kind: 'dir', size: 0, children: [node(`f-${index}`, `${index}.bin`, `bytes-${index}-二进制`)] }],
    fileCount: 1,
    totalSize: 10,
    rootFolder: `QAMod${index}`,
    source: 'folder-zip',
    uniqueId: `qa-uid-${index}`,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-06-01T00:00:00Z',
    sourcePath: `QA/M${index}/`,
  };
}

async function goldenGetAllNormalized(): Promise<LocalMod[]> {
  const db = await openDB();
  return new Promise<LocalMod[]>((resolve, reject) => {
    const request = db.transaction('mods', 'readonly').objectStore('mods').getAll();
    request.onsuccess = () => resolve((request.result as unknown[]).map((raw) => materializeSourcePath(normalizeLocalMod(raw))));
    request.onerror = () => reject(request.error ?? new Error('golden getAll failed'));
  });
}

beforeEach(async () => {
  await clearAll();
});

describe('QA-v59 openCursor 与 getAll+normalize 等价', () => {
  it('倒序插入 50 条：主键序遍历、全字段、Blob 字节逐条一致', async () => {
    const raw = Array.from({ length: 50 }, (_, index) => makeRaw(49 - index));
    await saveMods(raw);

    const expected = await goldenGetAllNormalized();
    const actual = await loadAllMods();

    expect(actual.map((mod) => mod.id)).toEqual(expected.map((mod) => mod.id));
    expect(actual.map((mod) => mod.id)).toEqual([...actual.map((mod) => mod.id)].sort());
    expect(actual).toEqual(expected);
    expect(actual[0].sourcePath).toBe('QA/M0/');
    expect(await (actual[0].fileTree[0].children[0].children[0].children[0].data as Blob).text()).toBe('bytes-0-二进制');
    expect(await (actual[49].fileTree[0].children[0].children[0].children[0].data as Blob).text()).toBe('bytes-49-二进制');
  });

  it('坏记录混入：坏记录自身归一化兜底且不影响前后好记录', async () => {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('mods', 'readwrite');
      const store = transaction.objectStore('mods');
      store.put(makeRaw(1));
      store.put({
        id: 'qa-broken',
        name: 42,
        fileTree: [{ nodeId: 'x', name: 'ghost', kind: 'unknown', children: 'oops' }, null, 7],
        updateKeys: 'not-array',
        nexusModIds: [NaN, 5],
        fileCount: 'bad',
      });
      store.put(makeRaw(3));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });

    const expected = await goldenGetAllNormalized();
    const actual = await loadAllMods();
    // 【QA 第2轮】normalizeLocalMod 对缺 addedAt 的坏记录用 new Date() 兜底，
    // golden 与 actual 是两次独立 normalize，跨毫秒时 addedAt 会差 1ms（测试竞态，非源码问题）。
    // 比较前统一该易失字段，保留其余全字段严格等价断言，消除偶发失败。
    const stableAddedAt = (mods: LocalMod[]): LocalMod[] => mods.map((mod) => (
      mod.id === 'qa-broken' ? { ...mod, addedAt: '<volatile>' } : mod
    ));
    expect(stableAddedAt(actual)).toEqual(stableAddedAt(expected));
    expect(actual.map((mod) => mod.id)).toEqual(['qa-001', 'qa-003', 'qa-broken']);
    expect(actual.find((mod) => mod.id === 'qa-broken')?.fileTree).toEqual([]);
    expect(actual.find((mod) => mod.id === 'qa-broken')?.updateKeys).toEqual([]);
    expect(actual.find((mod) => mod.id === 'qa-broken')?.nexusModIds).toEqual([5]);
    expect(actual.find((mod) => mod.id === 'qa-broken')?.fileCount).toBe(0);
    expect(actual.find((mod) => mod.id === 'qa-003')?.sourcePath).toBe('QA/M3/');
  });

  it('空库与重复读取：返回空数组且不 reject；重复读不丢记录', async () => {
    await expect(loadAllMods()).resolves.toEqual([]);
    await saveMods([makeRaw(0), makeRaw(7)]);
    const first = await loadAllMods();
    const second = await loadAllMods();
    expect(second.map((mod) => mod.id)).toEqual(first.map((mod) => mod.id));
    expect(second).toEqual(first);
  });

  it('大 Blob 不被读字节/不被 JSON 化：字节可读且大小保持', async () => {
    const big = 'x'.repeat(200_000);
    const raw = makeRaw(2);
    raw.fileTree[0].children[0].data = new Blob([big]);
    raw.fileTree[0].children[0].size = big.length;
    await saveMods([raw]);
    const loaded = await loadAllMods();
    const blob = loaded[0].fileTree[0].children[0].children[0].children[0].data as Blob;
    expect(blob.size).toBe(big.length);
    expect(await blob.text()).toBe(big);
    expect(loaded[0].fileTree[0].children[0].children[0].children[0].size).toBe(big.length);
  });
});
