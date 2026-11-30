import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';
import { ensureLatest } from './utils/appUpdate';
import { clearLegacyStorage } from './utils/legacyStorageCleanup';
import { createUpdateCoordinator } from './utils/updateCoordinator';

// 一次性清理已下线同步功能的浏览器遗留凭据；只删 localStorage 键，不触碰本地库。
// 【v37/A1】双保险：受限模式下存储访问抛错也不能阻断 React 挂载（白屏）。
try {
  clearLegacyStorage();
} catch {
  // 存储不可用时跳过清理，应用功能不受影响。
}

/**
 * 【v47/T01 + v48/P2-1】强更双层保险：
 * ① autoUpdate 已注入 skipWaiting/clientsClaim，activated→reload 由 registerSW 负责；
 * ② onRegisteredSW 立即 registration.update() + 版本戳对比 + controllerchange 一次性 reload；
 *    待刷新意图与 controllerchange 早到竞态交由 updateCoordinator 收口，保证恰好刷新一次；
 * ③ 回前台 visibilitychange 复查 + FMMoreMenu「检查更新」手动入口。
 */
const coordinator = createUpdateCoordinator({
  check: ensureLatest,
  getController: () => (typeof navigator !== 'undefined'
    ? navigator.serviceWorker?.controller ?? null
    : null),
  reload: () => { window.location.reload(); },
  notify: () => { window.dispatchEvent(new CustomEvent('sdmh:update-notice')); },
});

registerSW({
  immediate: true,
  onRegisteredSW: (_url, reg) => {
    if (!reg) {
      return;
    }
    coordinator.setRegistration(reg);
    // 旧版代码无版本检测：仅靠这一步拉新 sw.js → skipWaiting → activated → reload。
    void reg.update().catch(() => undefined);
    void coordinator.runUpdateCheck(false);
  },
});

// waiting 放行后新 SW 接管页面：仅更新流程触发一次 reload，首次安装不刷新。
if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    coordinator.onControllerChange();
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void coordinator.runUpdateCheck(false);
  }
});

// FMMoreMenu「检查更新」事件入口：不依赖 React context，纯 DOM 事件解耦。
window.addEventListener('sdmh:check-update', () => {
  void coordinator.runUpdateCheck(true);
});

const container = document.getElementById('root');
if (!container) {
  throw new Error('未找到 #root 挂载节点');
}

createRoot(container).render(<App />);
