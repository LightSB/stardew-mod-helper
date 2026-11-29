import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';
import { clearLegacyStorage } from './utils/legacyStorageCleanup';

// 一次性清理已下线同步功能的浏览器遗留凭据；只删 localStorage 键，不触碰本地库。
// 【v37/A1】双保险：受限模式下存储访问抛错也不能阻断 React 挂载（白屏）。
try {
  clearLegacyStorage();
} catch {
  // 存储不可用时跳过清理，应用功能不受影响。
}

// 应用壳由 Service Worker 接管；API 响应不进入缓存（见 vite.config.ts）。
registerSW({ immediate: true });

const container = document.getElementById('root');
if (!container) {
  throw new Error('未找到 #root 挂载节点');
}

createRoot(container).render(<App />);
