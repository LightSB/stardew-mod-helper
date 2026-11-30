// @vitest-environment jsdom
/**
 * v48 · P2-1 回归：controllerchange 与 ensureLatest 的竞态。
 * 无论谁先返回，本会话都 reload 恰好一次；首次安装不刷新；sessionStorage 防循环不破。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_BUILD_STAMP, ensureLatest } from '../src/utils/appUpdate';
import { createUpdateCoordinator } from '../src/utils/updateCoordinator';

function makeReg(): ServiceWorkerRegistration {
  return {
    update: vi.fn(async () => undefined),
    waiting: { postMessage: vi.fn() },
    active: null,
  } as unknown as ServiceWorkerRegistration;
}

/** 可控 fetch：version.json 响应挂起，直到测试显式 resolve（模拟 iOS 弱网慢响应）。 */
function deferredFetch(): { resolve(stamp: string): void } {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  vi.stubGlobal('fetch', vi.fn(() => promise));
  return {
    resolve(stamp: string): void {
      resolve({ ok: true, json: async () => ({ stamp }) } as Response);
    },
  };
}

function immediateFetch(stamp: string): void {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ stamp }),
  })));
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('v48/P2-1 · reload 竞态', () => {
  it('controllerchange 早于 ensureLatest 返回：仍 reload 恰好一次', async () => {
    const pending = deferredFetch();
    const reload = vi.fn();
    const controller = { active: true };
    const coordinator = createUpdateCoordinator({
      check: ensureLatest,
      getController: () => controller,
      reload,
    });
    coordinator.setRegistration(makeReg());

    // 查戳先发起、卡在 version.json；此时 controller 已非空。
    void coordinator.runUpdateCheck(false);
    await flushMicrotasks();
    expect(reload).not.toHaveBeenCalled();

    // controllerchange 抢在 ensureLatest 返回前到达：补一次戳复查，仍挂起。
    coordinator.onControllerChange();
    await flushMicrotasks();
    expect(reload).not.toHaveBeenCalled();

    // 慢响应落地：两个并发查戳只有一个拿到首次 token，故只 reload 一次。
    pending.resolve(`${APP_BUILD_STAMP}-new-early`);
    await flushMicrotasks();

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('controllerchange 晚于 ensureLatest 返回：只 reload 一次，重复事件不叠加', async () => {
    immediateFetch(`${APP_BUILD_STAMP}-new-late`);
    const reload = vi.fn();
    const controller = { active: true };
    const coordinator = createUpdateCoordinator({
      check: ensureLatest,
      getController: () => controller,
      reload,
    });
    coordinator.setRegistration(makeReg());

    // ensureLatest 已确认刷新但新 SW 尚未接管：按原语义等待 controllerchange。
    await coordinator.runUpdateCheck(false);
    expect(reload).not.toHaveBeenCalled();

    coordinator.onControllerChange();
    expect(reload).toHaveBeenCalledTimes(1);

    coordinator.onControllerChange();
    coordinator.onControllerChange();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('首次安装（远端戳与本地一致）：controllerchange 不触发刷新', async () => {
    immediateFetch(APP_BUILD_STAMP);
    const reload = vi.fn();
    const coordinator = createUpdateCoordinator({
      check: ensureLatest,
      getController: () => null,
      reload,
    });
    coordinator.setRegistration(makeReg());

    await coordinator.runUpdateCheck(false);
    coordinator.onControllerChange();
    await flushMicrotasks();

    expect(reload).not.toHaveBeenCalled();
  });

  it('无 SW 托管：查戳命中立即刷新；同一戳反复复查仍只一次，手动提示保留', async () => {
    immediateFetch(`${APP_BUILD_STAMP}-new-nosw`);
    const reload = vi.fn();
    const notify = vi.fn();
    const coordinator = createUpdateCoordinator({
      check: ensureLatest,
      getController: () => null,
      reload,
      notify,
    });
    coordinator.setRegistration(makeReg());

    await coordinator.runUpdateCheck(false);
    expect(reload).toHaveBeenCalledTimes(1);

    coordinator.onControllerChange();
    await coordinator.runUpdateCheck(true); // 二次命中降级手动提示
    coordinator.onControllerChange();
    await flushMicrotasks();

    expect(reload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
