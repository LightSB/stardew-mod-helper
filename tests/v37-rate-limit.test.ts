/**
 * v37/A9 · 429 单一上报点：同一限流事件只降一次并发，不退化为双重降速。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NexusApiError } from '../src/utils/errors';

const mocks = vi.hoisted(() => ({
  fetchFiles: vi.fn(async (_id: number, _key: string) => [] as unknown[]),
  fetchGraphqlMod: vi.fn(async () => null as unknown),
}));

vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return {
    ...actual,
    fetchFiles: (id: number, key: string) => mocks.fetchFiles(id, key),
    fetchGraphqlMod: (...args: unknown[]) => mocks.fetchGraphqlMod(...(args as [])),
  };
});

import { AdaptiveLimiter } from '../src/services/requestRetry';
import { createSnapshotProvider } from '../src/services/updateScheduler';

beforeEach(() => {
  mocks.fetchFiles.mockReset();
  mocks.fetchGraphqlMod.mockReset();
  mocks.fetchFiles.mockResolvedValue([]);
  mocks.fetchGraphqlMod.mockResolvedValue(null);
});

afterEach(() => { vi.useRealTimers(); });

describe('v37/A9 · 429 只上报一次', () => {
  it('files.json 单次 429：noteRateLimited 恰好一次，退避后成功', async () => {
    vi.useFakeTimers();
    const limiter = new AdaptiveLimiter(12, 4);
    const report = vi.spyOn(limiter, 'noteRateLimited');
    mocks.fetchFiles
      .mockRejectedValueOnce(new NexusApiError('请求失败（HTTP 429）', 429, '/files.json', 50))
      .mockResolvedValue([]);

    const provider = createSnapshotProvider('key', 1303, limiter);
    const promise = provider(1915);
    await vi.advanceTimersByTimeAsync(500);
    const snapshot = await promise;

    expect(snapshot.files).toEqual([]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(mocks.fetchFiles).toHaveBeenCalledTimes(2);
  });

  it('GraphQL 单次 429：仅随 withRetry 回调上报一次', async () => {
    vi.useFakeTimers();
    const limiter = new AdaptiveLimiter(12, 4);
    const report = vi.spyOn(limiter, 'noteRateLimited');
    let calls = 0;
    mocks.fetchGraphqlMod.mockImplementation(async (
      _id: unknown, _gameId: unknown, _key: unknown,
      onRateLimited?: (retryAfterMs?: number) => void,
    ) => {
      calls += 1;
      if (calls === 1) {
        onRateLimited?.(50);
      }
      return null;
    });

    const provider = createSnapshotProvider('key', 1303, limiter);
    const promise = provider(1915);
    await vi.advanceTimersByTimeAsync(500);
    await promise;

    expect(report).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
  });
});
