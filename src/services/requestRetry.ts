/**
 * 【v23】429 唯一处理点：指数退避 + 抖动 + Retry-After 下限；
 * AdaptiveLimiter 提供动态并发上限（12 → 最低 4，成功后逐步恢复）。
 */
import { APP_CONFIG } from '../config';
import { NexusApiError } from '../utils/errors';

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  onRateLimited?: (retryAfterMs?: number) => void;
}

function isRateLimited(error: unknown): boolean {
  if (error instanceof NexusApiError) {
    return error.status === 429;
  }
  if (error && typeof error === 'object') {
    return (error as { status?: number }).status === 429;
  }
  return false;
}

function retryAfterOf(error: unknown): number | undefined {
  if (error instanceof NexusApiError) {
    return error.retryAfterMs;
  }
  if (error && typeof error === 'object') {
    const value = (error as { retryAfterMs?: number }).retryAfterMs;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  return undefined;
}

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

/** 429 重试；非 429 立即抛出，绝不重试。 */
export async function withRetryOn429<T>(
  task: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const config = APP_CONFIG.update.retry;
  const maxAttempts = Math.max(1, options.maxAttempts ?? config.maxAttempts);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? config.baseDelayMs);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? config.maxDelayMs);
  const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? config.jitterRatio));

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (!isRateLimited(error) || attempt >= maxAttempts) {
        throw error;
      }
      const exponential = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      const jitter = 1 + (Math.random() * 2 - 1) * jitterRatio;
      const jittered = Math.round(exponential * jitter);
      const retryAfter = retryAfterOf(error);
      const delay = Math.max(0, retryAfter === undefined ? jittered : Math.max(retryAfter, jittered));
      if (typeof options.onRateLimited === 'function') {
        options.onRateLimited(delay);
      }
      await sleep(delay);
    }
  }
}

/** 并发闸门：run 内部只放行当前上限数量的任务；429 立即降并发，冷却后成功逐步恢复。 */
export class AdaptiveLimiter {
  private readonly maxLimit: number;
  private readonly minLimit: number;
  private currentLimit: number;
  private active = 0;
  private cooldownUntil = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(max?: number, min?: number) {
    const configLimit = APP_CONFIG.update.concurrency * 2;
    this.maxLimit = Number.isSafeInteger(max) && Number(max) > 0 ? Number(max) : configLimit;
    this.minLimit =
      Number.isSafeInteger(min) && Number(min) > 0
        ? Math.min(Number(min), this.maxLimit)
        : Math.min(4, this.maxLimit);
    this.currentLimit = this.maxLimit;
  }

  /** 当前允许同时在途的网络槽数。 */
  get limit(): number {
    return this.currentLimit;
  }

  /** 当前在途任务数，便于测试与诊断。 */
  get activeCount(): number {
    return this.active;
  }

  private acquire(): Promise<void> {
    if (this.active < this.currentLimit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) {
      // 名额直接交接，active 保持不变，避免微任务间隙造成超限。
      next();
      return;
    }
    this.active -= 1;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      const value = await task();
      this.noteSuccess();
      return value;
    } finally {
      this.release();
    }
  }

  /** 429：上限减半（最低 min），并按 Retry-After 或配置设置冷却窗口。 */
  noteRateLimited(retryAfterMs?: number): void {
    this.currentLimit = Math.max(this.minLimit, Math.floor(this.currentLimit / 2));
    const fallback = APP_CONFIG.update.retry.cooldownMs;
    const cooldown =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? Math.min(retryAfterMs, fallback * 4)
        : fallback;
    this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + cooldown);
  }

  /** 冷却结束后的连续成功每次恢复 2 个槽，直到上限。 */
  noteSuccess(): void {
    if (Date.now() < this.cooldownUntil || this.currentLimit >= this.maxLimit) {
      return;
    }
    this.currentLimit = Math.min(this.maxLimit, this.currentLimit + 2);
  }
}
