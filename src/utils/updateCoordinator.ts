/**
 * 【v48/P2-1】强更 reload 协调器：把「待刷新意图」与 controllerchange 早到竞态收口到一处。
 *
 * 竞态根因：controllerchange 可能早于 ensureLatest() 的异步版本戳返回。
 * 旧实现把 updatePending 放在 ensureLatest 返回后才置位，早到的 controllerchange
 * 因 updatePending=false 被丢弃；随后 controller 已非空，本会话再无刷新机会。
 *
 * 收口方案（两个正交信号）：
 *  - updatePending  ：某次查戳已确认需要刷新；
 *  - controllerChanged：新 SW 已接管（含早到竞态）。
 * 任一信号后到都会补发 reload；reloadScheduled 保证每页至多刷新一次；
 * 同一 stamp 的本会话防循环仍由 ensureLatest/markReloadAttempted 负责（不重复实现）。
 */
import { ensureLatest, type UpdateOutcome } from './appUpdate';

export interface UpdateCoordinatorDeps {
  /** 查戳实现，默认 ensureLatest；测试可注入可控 promise 复现竞态。 */
  check?: (reg?: ServiceWorkerRegistration | null) => Promise<UpdateOutcome>;
  /** 当前 SW controller；无 SW 支持时返回 null/undefined。 */
  getController?: () => unknown | null | undefined;
  /** 执行刷新；测试注入 spy 统计次数。 */
  reload?: () => void;
  /** 手动入口 outcome='updated' 时的提示，可选。 */
  notify?: () => void;
}

export interface UpdateCoordinator {
  /** 写入 onRegisteredSW 拿到的 registration。 */
  setRegistration(reg: ServiceWorkerRegistration | null): void;
  /** 查戳并按结果决定是否刷新 / 提示；visibilitychange 与手动入口也走这里。 */
  runUpdateCheck(notifyManual: boolean): Promise<void>;
  /** controllerchange 入口：无论早晚都保证刷新恰好一次。 */
  onControllerChange(): void;
}

/**
 * 创建协调器。默认依赖取自浏览器运行时；测试注入全部依赖即可纯逻辑回归。
 */
export function createUpdateCoordinator(deps: UpdateCoordinatorDeps = {}): UpdateCoordinator {
  const check = deps.check ?? ensureLatest;
  const getController = deps.getController ?? ((): unknown | null => (
    typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller ?? null : null
  ));
  const reload = deps.reload ?? ((): void => { window.location.reload(); });
  const notify = deps.notify ?? ((): void => {
    window.dispatchEvent(new CustomEvent('sdmh:update-notice'));
  });

  let registration: ServiceWorkerRegistration | null = null;
  let updatePending = false;
  let controllerChanged = false;
  let reloadScheduled = false;

  /** 每页至多刷新一次：所有刷新路径唯一出口，杜绝重复 reload。 */
  const reloadOnce = (): void => {
    if (reloadScheduled) {
      return;
    }
    reloadScheduled = true;
    reload();
  };

  const runUpdateCheck = async (notifyManual: boolean): Promise<void> => {
    const outcome: UpdateOutcome = await check(registration);
    if (outcome === 'reload') {
      updatePending = true;
      // 无 SW 托管 → 立即刷新；已观察到 controllerchange（含早到竞态）→ 立即刷新；
      // 否则等新 SW 接管后由 controllerchange 刷新，避免旧 SW 仍控制时加载到旧资源。
      if (controllerChanged || !getController()) {
        reloadOnce();
      }
      return;
    }
    if (notifyManual && outcome === 'updated') {
      notify();
    }
  };

  const onControllerChange = (): void => {
    controllerChanged = true;
    if (updatePending) {
      // 常规顺序：ensureLatest 已确认刷新，controller 到齐即落地。
      reloadOnce();
      return;
    }
    // 早到竞态：ensureLatest 尚未返回，补一次戳复查，复查命中后自行 reload。
    void runUpdateCheck(false);
  };

  const setRegistration = (reg: ServiceWorkerRegistration | null): void => {
    registration = reg;
  };

  return { setRegistration, runUpdateCheck, onControllerChange };
}
