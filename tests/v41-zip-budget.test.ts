// @vitest-environment jsdom
/**
 * v41 · 90MB 模组包预算误报修复回归：
 *  1. 中央目录声明值含 ZIP64 哨兵 / 0 / 非有限数时不再触发预算误杀；
 *  2. 真实解压出的 Blob 总量超 8GiB 仍被拦截，中文 reason 逐字不变；
 *  3. 条目数 200000 放行 / 200001 拒绝；
 *  4. 单条 >512MiB 的合法大文件仅提示不拒绝，避免误杀大贴图。
 * 本文件 mock zip.js native 边界以精确控制声明值与解压产物；
 * tests/v40-zip-native.test.ts 继续覆盖真实 zip 全流程。
 */
import { describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';

interface MockEntry {
  name: string;
  directory: boolean;
  declared: number;
  blob: Blob;
}

const probe = vi.hoisted(() => ({
  entries: [] as MockEntry[],
}));

vi.mock('@zip.js/zip.js/index-native.js', () => ({
  configure: () => undefined,
  BlobReader: class {
    constructor(_file: Blob) {}
  },
  BlobWriter: class {
    writable = new WritableStream<Uint8Array>();
    size = 0;
    async init(): Promise<void> {}
    async getData(): Promise<Blob> {
      return new Blob([]);
    }
  },
  ZipReader: class {
    constructor(_reader: unknown) {}
    async *getEntriesGenerator() {
      for (const entry of probe.entries) {
        yield {
          filename: entry.name,
          directory: entry.directory,
          uncompressedSize: entry.declared,
          getData: async () => entry.blob,
        };
      }
    }
    async close(): Promise<void> {}
  },
  ZipWriter: class {
    async add(): Promise<void> {}
    async close(): Promise<Blob> {
      return new Blob([]);
    }
  },
}));

import { parseModsZip } from '../src/services/zipService';

const BUDGET_REASON = '压缩包超出限制：条目数或解压后总量过大';

function manifestBlob(name: string, uid: string): Blob {
  return new Blob([
    JSON.stringify({
      Name: name,
      Author: 'Tester',
      Version: '1.0.0',
      Description: '',
      UniqueID: uid,
      UpdateKeys: ['Nexus:520'],
    }),
  ], { type: 'application/json' });
}

function setEntries(entries: MockEntry[]): void {
  probe.entries.length = 0;
  // 逐条 push：200000 项直接展开成参数会触发 Maximum call stack size exceeded。
  for (const entry of entries) {
    probe.entries.push(entry);
  }
}

function zipFile(name: string): File {
  return new File([new Uint8Array([0x50, 0x4b])], name, { type: 'application/zip' });
}

describe('v41 · 不可信声明值不再误报', () => {
  it('0xFFFFFFFF / 0xFFFFFFFFFFFFFFFF / 0 / NaN / Infinity 声明值均不触发预算拒绝', async () => {
    setEntries([
      {
        name: 'Pack/Alpha/manifest.json', directory: false,
        declared: 0xFFFFFFFF, blob: manifestBlob('Alpha', 'alpha.mod'),
      },
      {
        name: 'Pack/Alpha/patch.json', directory: false,
        declared: 0xFFFFFFFFFFFFFFFF, blob: new Blob(['{"Patches":[]}']),
      },
      {
        name: 'Pack/Alpha/note.txt', directory: false,
        declared: 0, blob: new Blob(['note']),
      },
      {
        name: 'Pack/Alpha/nan.txt', directory: false,
        declared: Number.NaN, blob: new Blob(['x']),
      },
      {
        name: 'Pack/Alpha/inf.txt', directory: false,
        declared: Number.POSITIVE_INFINITY, blob: new Blob(['y']),
      },
    ]);

    const outcome = await parseModsZip(zipFile('sentinel.zip'), 'folder-zip');
    expect(outcome.mods.map((mod) => mod.name)).toEqual(['Alpha']);
    expect(outcome.skipped).toEqual([]);
  });

  it('单条解压超过 512MiB 仅提示、不拒绝，合法大贴图保留', async () => {
    const bigManifest = manifestBlob('Big', 'big.mod');
    Object.defineProperty(bigManifest, 'size', {
      value: APP_CONFIG.zip.maxEntryUncompressed + 1,
    });
    setEntries([
      { name: 'Pack/Big/manifest.json', directory: false, declared: 1, blob: bigManifest },
    ]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const outcome = await parseModsZip(zipFile('big-entry.zip'), 'folder-zip');
      expect(outcome.mods.map((mod) => mod.name)).toEqual(['Big']);
      expect(outcome.skipped).toEqual([]);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('v41 · 真实字节与条目数硬门槛', () => {
  it('真实解压总量超 8GiB 时按 blob.size 拦截，中文 reason 逐字固定', async () => {
    const huge = new Blob(['x']);
    Object.defineProperty(huge, 'size', {
      value: APP_CONFIG.zip.maxTotalUncompressed + 1,
    });
    setEntries([
      { name: 'Pack/Alpha/manifest.json', directory: false, declared: 1, blob: huge },
    ]);

    const outcome = await parseModsZip(zipFile('huge-real.zip'), 'folder-zip');
    expect(outcome.mods).toEqual([]);
    expect(outcome.skipped).toEqual([{ name: 'huge-real.zip', reason: BUDGET_REASON }]);
  });

  it('条目数 200000 放行、200001 拒绝', async () => {
    const shared = manifestBlob('Alpha', 'alpha.mod');
    // 绝大多数条目设为目录：中央目录计数照常累加，但无需解压 20 万个 Blob。
    const build = (count: number): MockEntry[] => {
      const entries: MockEntry[] = [
        { name: 'Pack/Alpha/manifest.json', directory: false, declared: 1, blob: shared },
      ];
      for (let index = 1; index < count; index += 1) {
        entries.push({
          name: `Pack/Alpha/d${index}/`, directory: true, declared: 1, blob: shared,
        });
      }
      return entries;
    };

    setEntries(build(APP_CONFIG.zip.maxEntries));
    const ok = await parseModsZip(zipFile('edge-ok.zip'), 'folder-zip');
    expect(ok.mods.map((mod) => mod.name)).toEqual(['Alpha']);
    expect(ok.skipped).toEqual([]);

    setEntries(build(APP_CONFIG.zip.maxEntries + 1));
    const bad = await parseModsZip(zipFile('edge-bad.zip'), 'folder-zip');
    expect(bad.mods).toEqual([]);
    expect(bad.skipped).toEqual([{ name: 'edge-bad.zip', reason: BUDGET_REASON }]);
  });
});
