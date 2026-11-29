/**
 * 【v23】本次检测内的远端快照 Provider：
 * 同一 nexusModId 的 files.json + GraphQL 各自只请求一次，Promise 在途合并；
 * 所有网络请求走 AdaptiveLimiter，429 统一交给 withRetryOn429。
 */
import type { ModFile } from '../types/nexus';
import { NexusApiError } from '../utils/errors';
import { fetchFiles, fetchGraphqlMod } from './nexusApi';
import { AdaptiveLimiter, withRetryOn429 } from './requestRetry';

export interface ModRemoteSnapshot {
  files: ModFile[];
  version: string | null;
}

export type SnapshotProvider = (modId: number) => Promise<ModRemoteSnapshot>;

/** GraphQL version 归一提取：非空字符串 trim 后返回，其余一律 null。 */
export function graphqlVersionOf(payload: unknown): string | null {
  const version = (payload as { version?: unknown } | null)?.version;
  return typeof version === 'string' && version.trim().length > 0 ? version.trim() : null;
}

/** 创建单次检测专用的快照缓存；失败项从 Map 移除，后续检测可重新获取。 */
export function createSnapshotProvider(
  apiKey: string,
  gameId: number,
  limiter: AdaptiveLimiter,
): SnapshotProvider {
  const cache = new Map<number, Promise<ModRemoteSnapshot>>();

  return (modId: number): Promise<ModRemoteSnapshot> => {
    const cached = cache.get(modId);
    if (cached) {
      return cached;
    }

    const filesPromise = withRetryOn429(
      () => limiter.run(() => fetchFiles(modId, apiKey)),
      { onRateLimited: (retryAfterMs) => limiter.noteRateLimited(retryAfterMs) },
    );

    const versionPromise = withRetryOn429(async () => {
      let rateLimited = false;
      let retryAfterMs: number | undefined;
      const payload = await limiter.run(() =>
        fetchGraphqlMod(modId, gameId, apiKey, (value) => {
          // 【v37/A9】此处只记录 429 事实；限流上报统一由 withRetryOn429 的
          // onRateLimited 单点完成，避免同一 429 触发两次降并发。
          if (!rateLimited) {
            rateLimited = true;
            retryAfterMs = value;
          }
        }),
      );
      if (rateLimited) {
        // GraphQL 原本吞掉 429；此处转成可重试错误，返回语义对上层仍保持“降级”。
        throw new NexusApiError('请求失败（HTTP 429）', 429, '/v2/graphql', retryAfterMs);
      }
      return graphqlVersionOf(payload);
    }, { onRateLimited: (retryAfterMs) => limiter.noteRateLimited(retryAfterMs) });

    // 必须等两个分支都结束：Promise.all 会在首个 429 拒绝时提前返回，残留请求会污染后续检测。
    const snapshot = Promise.allSettled([filesPromise, versionPromise]).then((results) => {
      const failed = results.find((result) => result.status === 'rejected');
      if (failed && failed.status === 'rejected') {
        throw failed.reason;
      }
      const filesResult = results[0];
      const versionResult = results[1];
      if (filesResult.status !== 'fulfilled' || versionResult.status !== 'fulfilled') {
        throw new NexusApiError('检测数据不完整', 0, '/update/snapshot');
      }
      return { files: filesResult.value, version: versionResult.value } as ModRemoteSnapshot;
    });
    cache.set(modId, snapshot);
    void snapshot.catch(() => {
      if (cache.get(modId) === snapshot) {
        cache.delete(modId);
      }
    });
    return snapshot;
  };
}
