// @vitest-environment jsdom
/**
 * v47 · PWA 强制更新：构建戳对比 / no-store 拉取 / 防循环 / SW update + SKIP_WAITING。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_BUILD_STAMP,
  fetchRemoteStamp,
  markReloadAttempted,
  SKIP_WAITING_MESSAGE,
  stampMismatch,
  ensureLatest,
  VERSION_URL,
} from '../src/utils/appUpdate';

function stubFetch(stamp: unknown): void {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => ({
    ok: true,
    json: async () => ({ stamp }),
    init,
  })));
}

function makeReg(): ServiceWorkerRegistration {
  return {
    update: vi.fn(async () => undefined),
    waiting: { postMessage: vi.fn() },
    active: null,
  } as unknown as ServiceWorkerRegistration;
}

beforeEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('v47 · 构建戳来源', () => {
  it('未注入 define 的测试环境退化 dev，VERSION_URL 指向 version.json', () => {
    expect(typeof APP_BUILD_STAMP).toBe('string');
    expect(VERSION_URL).toContain('version.json');
  });

  it('stampMismatch：null 不触发，相等不触发，不同才触发', () => {
    expect(stampMismatch(null)).toBe(false);
    expect(stampMismatch(APP_BUILD_STAMP)).toBe(false);
    expect(stampMismatch(`${APP_BUILD_STAMP}-new`)).toBe(true);
  });
});

describe('v47 · version.json 永不缓存', () => {
  it('fetchRemoteStamp 带时间戳 + no-store，读取 stamp', async () => {
    stubFetch('remote-1');
    const stamp = await fetchRemoteStamp();
    expect(stamp).toBe('remote-1');
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain('version.json?t=');
    expect(init?.cache).toBe('no-store');
  });

  it('网络失败 / 非法载荷 / 非 ok 一律返回 null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await fetchRemoteStamp()).toBeNull();
    stubFetch(123);
    expect(await fetchRemoteStamp()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ stamp: 'x' }) })));
    expect(await fetchRemoteStamp()).toBeNull();
  });
});

describe('v47 · reload 防循环', () => {
  it('同一戳本会话首次 true、再次 false', () => {
    expect(markReloadAttempted('cycle-a')).toBe(true);
    expect(markReloadAttempted('cycle-a')).toBe(false);
    expect(sessionStorage.getItem('sdmh.upd.cycle-a')).toBe('1');
    expect(markReloadAttempted('cycle-b')).toBe(true);
  });
});

describe('v47 · ensureLatest 更新流程', () => {
  it('版本不同且首次：registration.update() + SKIP_WAITING，返回 reload', async () => {
    stubFetch('new-stamp-first');
    const reg = makeReg();
    await expect(ensureLatest(reg)).resolves.toBe('reload');
    expect(reg.update).toHaveBeenCalled();
    expect((reg.waiting as { postMessage: ReturnType<typeof vi.fn> }).postMessage).toHaveBeenCalledWith(SKIP_WAITING_MESSAGE);
  });

  it('同戳二次检测到新版：不再 reload，返回 updated 交手动入口', async () => {
    stubFetch('new-stamp-repeat');
    const first = makeReg();
    await expect(ensureLatest(first)).resolves.toBe('reload');
    const second = makeReg();
    await expect(ensureLatest(second)).resolves.toBe('updated');
  });

  it('版本一致：仍主动 update() 拉新 SW，返回 none 且不再发起 reload', async () => {
    stubFetch(APP_BUILD_STAMP);
    const reg = makeReg();
    await expect(ensureLatest(reg)).resolves.toBe('none');
    expect(reg.update).toHaveBeenCalled();
    expect(markReloadAttempted(APP_BUILD_STAMP)).toBe(true); // 未写入任何更新尝试标记
  });

  it('update() 抛错不阻断，仍走版本戳对比', async () => {
    stubFetch('new-stamp-throw');
    const reg = {
      update: vi.fn(async () => { throw new Error('network'); }),
      waiting: null,
    } as unknown as ServiceWorkerRegistration;
    await expect(ensureLatest(reg)).resolves.toBe('reload');
  });
});
