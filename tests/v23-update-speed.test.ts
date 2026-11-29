/**
 * v23/T05 检测加速回归：快照 Promise 去重 / 在途合并 / 429 退避 / 动态降并发 / 旧签名兼容。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalMod } from '../src/types/workspace';
import { NexusApiError } from '../src/utils/errors';
import { AdaptiveLimiter, withRetryOn429 } from '../src/services/requestRetry';
import { createSnapshotProvider } from '../src/services/updateScheduler';
import { detectAllUpdates, detectModUpdate } from '../src/services/updateService';

const mocks = vi.hoisted(() => ({
  fetchFiles: vi.fn<(modId: number, key: string) => Promise<unknown>>(),
  fetchGraphqlMod: vi.fn<(modId: number, gameId: number, key: string, onRateLimited?: (ms?: number) => void) => Promise<unknown>>(),
}));

vi.mock('../src/services/nexusApi', () => ({
  fetchFiles: (modId: number, key: string) => mocks.fetchFiles(modId, key),
  fetchGraphqlMod: (
    modId: number,
    gameId: number,
    key: string,
    onRateLimited?: (ms?: number) => void,
  ) => mocks.fetchGraphqlMod(modId, gameId, key, onRateLimited),
}));

function file(modId: number, version = '2.0.0') {
  return {
    file_id: 500 + modId,
    file_name: `mod-${modId}.zip`,
    version,
    category_name: 'Main Files',
    is_primary: true,
    size_kb: 10,
    uploaded_at: '2024-06-01T00:00:00Z',
  };
}

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'mod-a',
    name: 'Mod A',
    author: 'Tester',
    version: '1.0.0',
    description: '',
    manifest: {
      Name: 'Mod A', Author: 'Tester', Version: '1.0.0', Description: '',
      UpdateKeys: ['Nexus:777'], UniqueID: 'mod.a',
    },
    updateKeys: ['Nexus:777'],
    nexusModIds: [777],
    fileTree: [],
    fileCount: 1,
    totalSize: 0,
    rootFolder: 'ModA',
    source: 'folder-zip',
    uniqueId: 'mod.a',
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    lastCheckedAt: null,
    addedAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  mocks.fetchFiles.mockReset();
  mocks.fetchGraphqlMod.mockReset();
  mocks.fetchFiles.mockResolvedValue([file(777)]);
  mocks.fetchGraphqlMod.mockResolvedValue({ modId: '777', version: '2.0.0' });
});

describe('v23/T03 · SnapshotProvider 去重与在途合并', () => {
  it('S1 同一 modId 多次调用复用同一个 Promise，files+GraphQL 各一次', async () => {
    const provider = createSnapshotProvider('key', 1303, new AdaptiveLimiter());
    const first = provider(777);
    const second = provider(777);
    expect(first).toBe(second);
    const snapshot = await first;
    expect(snapshot.version).toBe('2.0.0');
    expect(snapshot.files).toHaveLength(1);
    expect(mocks.fetchFiles).toHaveBeenCalledTimes(1);
    expect(mocks.fetchGraphqlMod).toHaveBeenCalledTimes(1);
  });

  it('S2 跨模组共享同一 modId 时批量检测只请求一次双源', async () => {
    const mods = [
      makeMod({ id: 'a', nexusModIds: [777] }),
      makeMod({ id: 'b', nexusModIds: [777] }),
    ];
    const onResult = vi.fn();
    const results = await detectAllUpdates(mods, 'key', onResult, true);
    expect(Object.keys(results)).toEqual(['a', 'b']);
    expect(onResult).toHaveBeenCalledTimes(2);
    expect(mocks.fetchFiles).toHaveBeenCalledTimes(1);
    expect(mocks.fetchGraphqlMod).toHaveBeenCalledTimes(1);
  });

  it('S3 旧 3 参 detectModUpdate 仍走公开双源，不触达 download_link', async () => {
    const result = await detectModUpdate(makeMod(), 'key');
    expect(result.status).toBe('outdated');
    expect(mocks.fetchFiles).toHaveBeenCalledTimes(1);
    expect(mocks.fetchGraphqlMod).toHaveBeenCalledTimes(1);
  });
});

describe('v23/T03 · 429 退避与动态并发', () => {
  it('S4 withRetryOn429 仅重试 429，非 429 立即抛出', async () => {
    const task = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NexusApiError('rate', 429, '/x'))
      .mockResolvedValue('ok');
    const onRateLimited = vi.fn();
    await expect(withRetryOn429(task, {
      maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 2, jitterRatio: 0, onRateLimited,
    })).resolves.toBe('ok');
    expect(task).toHaveBeenCalledTimes(2);
    expect(onRateLimited).toHaveBeenCalledTimes(1);

    const fatal = vi.fn<() => Promise<string>>()
      .mockRejectedValue(new NexusApiError('forbidden', 403, '/x'));
    await expect(withRetryOn429(fatal, { baseDelayMs: 1 })).rejects.toMatchObject({ status: 403 });
    expect(fatal).toHaveBeenCalledTimes(1);
  });

  it('S5 GraphQL 429 hook 触发重试，最终仍可拿到版本', async () => {
    let calls = 0;
    mocks.fetchGraphqlMod.mockImplementation(async (
      _modId, _gameId, _key, onRateLimited,
    ) => {
      calls += 1;
      if (calls === 1) {
        onRateLimited?.(1);
        return null;
      }
      return { version: '3.0.0' };
    });
    const provider = createSnapshotProvider('key', 1303, new AdaptiveLimiter());
    const snapshot = await provider(777);
    expect(snapshot.version).toBe('3.0.0');
    expect(mocks.fetchGraphqlMod).toHaveBeenCalledTimes(2);
  });

  it('S6 AdaptiveLimiter 限流并把 429 后的上限减半（最低 4）', async () => {
    const limiter = new AdaptiveLimiter(6, 4);
    expect(limiter.limit).toBe(6);
    let active = 0;
    let maxActive = 0;
    const tasks = Array.from({ length: 10 }, () => limiter.run(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
    }));
    await Promise.all(tasks);
    expect(maxActive).toBeLessThanOrEqual(6);
    expect(maxActive).toBeGreaterThanOrEqual(2);
    limiter.noteRateLimited(0);
    expect(limiter.limit).toBe(4);
    limiter.noteRateLimited(0);
    expect(limiter.limit).toBe(4);
  });
});
