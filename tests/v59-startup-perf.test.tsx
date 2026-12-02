/**
 * 【v59/T04/P0】启动读库削峰：openCursor 逐条 normalize 与 getAll+normalize 完全等价。
 * 数据完整性优先：顺序、字段、Blob 引用一个不少；长任务被拆到多个 onsuccess tick。
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FSTreeNode, LocalMod } from '../src/types/workspace';
import { clearAll, loadAllMods, openDB, saveMods } from '../src/services/dbService';
import { normalizeLocalMod } from '../src/utils/normalizeLocalMod';
import { materializeSourcePath } from '../src/utils/sourcePathMaterialize';

function file(nodeId: string, name: string): FSTreeNode {
  return { nodeId, name, kind: 'file', children: [], data: new Blob([name]), size: name.length, mime: 'text/plain' };
}
function dir(nodeId: string, name: string, children: FSTreeNode[]): FSTreeNode {
  return { nodeId, name, kind: 'dir', children, size: 0 };
}
function makeMod(index: number): LocalMod {
  return {
    id: `mod-${String(index).padStart(3, '0')}`,
    name: `模组 ${index}`,
    author: 'T',
    version: '1',
    description: '',
    manifest: null,
    updateKeys: [],
    nexusModIds: [],
    fileTree: [dir('d1', 'assets', [file('f1', 'a.txt'), file('f2', 'b.txt')])],
    fileCount: 2,
    totalSize: 7,
    rootFolder: `Mod${index}`,
    source: 'folder-zip',
    uniqueId: `uid-${index}`,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: `2024-01-0${index + 1}T00:00:00Z`,
    sourcePath: `CP/Mod${index}/`,
  };
}

/** 原始 getAll 口径：与游标实现比对顺序与归一化结果。 */
async function rawGetAll(): Promise<LocalMod[]> {
  const db = await openDB();
  return new Promise<LocalMod[]>((resolve, reject) => {
    const request = db.transaction('mods', 'readonly').objectStore('mods').getAll();
    request.onsuccess = () => resolve(request.result as LocalMod[]);
    request.onerror = () => reject(request.error ?? new Error('getAll 失败'));
  });
}

beforeEach(async () => {
  await clearAll();
});

describe('v59/T04-A · 游标 hydrate 与 getAll 等价', () => {
  it('50 条记录：顺序、字段、Blob 引用与 getAll+normalize 完全一致', async () => {
    const mods = Array.from({ length: 50 }, (_, index) => makeMod(index));
    await saveMods(mods);

    const expected = (await rawGetAll()).map((raw) => materializeSourcePath(normalizeLocalMod(raw)));
    const actual = await loadAllMods();

    expect(actual.map((mod) => mod.id)).toEqual(expected.map((mod) => mod.id));
    expect(actual.map((mod) => mod.fileTree[0]?.children[0]?.children[0]?.children.length)).toEqual(Array(50).fill(2));
    expect(actual).toEqual(expected);
    expect(actual[0].fileTree[0].children[0].children[0].children[0].data).toBeInstanceOf(Blob);
    expect(actual[0].sourcePath).toBe('CP/Mod0/');
  });

  it('空库返回空数组，不 reject、不白屏', async () => {
    await expect(loadAllMods()).resolves.toEqual([]);
  });

  it('损坏记录仍按 normalizeLocalMod 兜底，不丢其他记录', async () => {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('mods', 'readwrite');
      transaction.objectStore('mods').put({ id: 'broken', fileTree: [{ kind: 'weird' }] });
      transaction.objectStore('mods').put(makeMod(1));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    const actual = await loadAllMods();
    expect(actual).toHaveLength(2);
    expect(actual.find((mod) => mod.id === 'broken')?.fileTree).toEqual([]);
    expect(actual.find((mod) => mod.id === 'mod-001')?.fileTree[0].children[0].children[0].children).toHaveLength(2);
  });
});

describe('v59/T04-B · 削峰实现纪律（源码护栏）', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/services/dbService.ts'), 'utf8');

  it('loadAllMods 使用 openCursor + cursor.continue，不再一次性 getAll', () => {
    const body = source.slice(source.indexOf('export function loadAllMods'), source.indexOf('/** 删除单个模组'));
    expect(body).toContain('openCursor()');
    expect(body).toContain('cursor.continue()');
    expect(body).not.toContain('store.getAll()');
    expect(body).toContain('normalizeLocalMod(cursor.value)');
    expect(body).toContain('materializeSourcePath(normalized)');
    expect(body).toContain('resolve(mods)');
  });
});
