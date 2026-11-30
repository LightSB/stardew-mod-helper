// @vitest-environment jsdom
/**
 * P1 回归：阶段二孤儿条目解压触发真实字节预算超限（ZipBudgetError）时，
 * onSkip 必须记 BUDGET_SKIP_REASON（不得误报「加密或损坏」），且预算耗尽后
 * 立即停止后续桶，避免每个孤儿条目重复「完整解压→抛错→记日志」。
 * mock zip.js native 边界，用超大 blob.size 让 zipBackend 自然抛 ZipBudgetError，
 * 与 tests/v41-zip-budget.test.ts 的预算口径一致。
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
  /** getData 调用次数：spy 证明预算耗尽后不再重复解压后续桶。 */
  getDataCalls: 0,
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
          getData: async () => {
            probe.getDataCalls += 1;
            return entry.blob;
          },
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
import {
  BUDGET_SKIP_REASON,
  CORRUPT_SKIP_REASON,
} from '../src/utils/zipEntryClassifier';

function manifestBlob(): Blob {
  return new Blob([
    JSON.stringify({
      Name: 'Alpha',
      Author: 'Tester',
      Version: '1.0.0',
      Description: '',
      UniqueID: 'alpha.p1',
      UpdateKeys: ['Nexus:520'],
    }),
  ], { type: 'application/json' });
}

function zipFile(name: string): File {
  return new File([new Uint8Array([0x50, 0x4b])], name, { type: 'application/zip' });
}

describe('P1 · 孤儿条目真实字节预算超限的分类与止损', () => {
  it('预算超限记 BUDGET_SKIP_REASON，且后续桶不再重复解压', async () => {
    const huge = new Blob(['x']);
    Object.defineProperty(huge, 'size', {
      value: APP_CONFIG.zip.maxTotalUncompressed + 1,
    });
    probe.entries.length = 0;
    probe.getDataCalls = 0;
    for (const entry of [
      { name: 'Pack/Alpha/manifest.json', directory: false, declared: 1, blob: manifestBlob() },
      { name: 'Pack/Alpha/content.txt', directory: false, declared: 1, blob: new Blob(['c']) },
      // 第一个孤儿桶：真实字节超限，zip.readBlob 抛 ZipBudgetError。
      { name: 'OrphanA/huge.bin', directory: false, declared: 0, blob: huge },
      // 后续两个桶：预算耗尽后绝不应再被解压。
      { name: 'OrphanB/never.txt', directory: false, declared: 1, blob: new Blob(['b']) },
      { name: 'OrphanC/never.txt', directory: false, declared: 1, blob: new Blob(['c']) },
    ] as MockEntry[]) {
      probe.entries.push(entry);
    }

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const outcome = await parseModsZip(zipFile('p1-budget.zip'), 'folder-zip');

      // 预算类错误被正确分类，绝不误报「加密或损坏」。
      expect(outcome.skipped).toEqual([{
        name: 'huge.bin',
        reason: BUDGET_SKIP_REASON,
        folderPath: 'OrphanA',
        path: 'OrphanA/huge.bin',
      }]);
      expect(outcome.skipped.some((item) => item.reason === CORRUPT_SKIP_REASON)).toBe(false);

      // manifest 预读 1 次 + 阶段一 content.txt 1 次 + 阶段二 huge.bin 1 次 = 3。
      // 若后续桶仍无效解压会变成 4 / 5，spy 计数直接证明 break 生效。
      expect(probe.getDataCalls).toBe(3);
    } finally {
      warn.mockRestore();
    }
  });
});
