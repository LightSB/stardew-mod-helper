/**
 * 【v47/T01】PWA 强制更新的运行时检测：版本戳对比 + 一次性 reload 防循环。
 * 红线：版本戳只走静态资源 version.json（no-store + 时间戳），绝不让 API 响应进入 SW 缓存。
 * 兼容 iOS Safari 15.4：只使用 fetch / sessionStorage / postMessage / ServiceWorkerRegistration。
 */

/** 构建戳的唯一来源：vite define 注入；测试环境未注入时退化为 'dev'。 */
export const APP_BUILD_STAMP: string = typeof __APP_BUILD_STAMP__ === 'string' && __APP_BUILD_STAMP__.length > 0
  ? __APP_BUILD_STAMP__
  : 'dev';

/** version.json 路径：base='./' 时由 import.meta.env.BASE_URL 提供相对前缀。 */
export const VERSION_URL: string = `${import.meta.env.BASE_URL}version.json`;

/** sessionStorage 防循环键前缀：同一远端戳本会话只允许尝试一次。 */
const RELOAD_ATTEMPT_PREFIX = 'sdmh.upd.';

/** SKIP_WAITING 消息类型：与 vite-plugin-pwa autoUpdate 注入的 SW 约定一致。 */
export const SKIP_WAITING_MESSAGE = { type: 'SKIP_WAITING' } as const;

export type UpdateOutcome = 'updated' | 'reload' | 'none';

/** 读取远端构建戳；网络失败 / 格式异常一律返回 null，绝不误判为版本一致。 */
export async function fetchRemoteStamp(signal?: AbortSignal): Promise<string | null> {
  try {
    const response: Response = await fetch(`${VERSION_URL}?t=${Date.now()}`, {
      cache: 'no-store',
      signal,
    });
    if (!response.ok) {
      return null;
    }
    const payload: unknown = await response.json();
    if (typeof payload === 'object' && payload !== null && 'stamp' in payload) {
      const stamp = (payload as { stamp?: unknown }).stamp;
      if (typeof stamp === 'string' && stamp.length > 0) {
        return stamp;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** 仅远端戳存在且与本地不同才判为不一致；null 视为「无法判断」不触发更新。 */
export function stampMismatch(remote: string | null): boolean {
  return remote !== null && remote !== APP_BUILD_STAMP;
}

/**
 * 本会话首次尝试该戳返回 true 并写入标记；重复调用返回 false（降级为手动提示）。
 * sessionStorage 不可用时退化为模块内 Set，保证同会话仍不循环。
 */
const fallbackAttempted = new Set<string>();

export function markReloadAttempted(stamp: string): boolean {
  if (typeof stamp !== 'string' || stamp.length === 0) {
    return false;
  }
  const key = `${RELOAD_ATTEMPT_PREFIX}${stamp}`;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (sessionStorage.getItem(key) !== null) {
        return false;
      }
      sessionStorage.setItem(key, '1');
      return true;
    }
  } catch {
    // 受限模式：退化为内存标记。
  }
  if (fallbackAttempted.has(key)) {
    return false;
  }
  fallbackAttempted.add(key);
  return true;
}

/** 通知 SW 跳过 waiting；失败不阻断主流程（autoUpdate 仍可能在 activated 时自行 reload）。 */
function postSkipWaiting(reg: ServiceWorkerRegistration | null | undefined): void {
  const worker = reg?.waiting;
  if (!worker) {
    return;
  }
  try {
    worker.postMessage(SKIP_WAITING_MESSAGE);
  } catch {
    // 旧 SW 不识别消息时忽略，registration.update() 仍已执行。
  }
}

/**
 * 更新检查：始终先让 SW 主动拉一次 sw.js；随后比对版本戳。
 * - 'reload'：远端有新版且本会话首次 → 已 SKIP_WAITING，调用方等 controllerchange 后 reload 一次。
 * - 'updated'：远端有新版但本会话已尝试过 → 不 reload，提示「检查更新」手动入口。
 * - 'none'：版本一致或无法判断 → 正常运行。
 */
export async function ensureLatest(
  reg?: ServiceWorkerRegistration | null,
): Promise<UpdateOutcome> {
  if (reg) {
    try {
      await reg.update();
    } catch {
      // 离线 / 更新失败：继续走版本戳对比，不抛错给调用方。
    }
    postSkipWaiting(reg);
  }

  const remote: string | null = await fetchRemoteStamp();
  if (!stampMismatch(remote)) {
    return 'none';
  }
  if (!markReloadAttempted(remote as string)) {
    return 'updated';
  }
  // 首次发现新版：再拉一次并放行 waiting，确保新 SW 尽快 activated。
  if (reg) {
    try {
      await reg.update();
    } catch {
      // 忽略：controllerchange 监听仍可能由先前触发的 update 产生。
    }
    postSkipWaiting(reg);
  }
  return 'reload';
}
