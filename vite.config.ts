import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// 纯静态 PWA：只缓存应用壳，绝不缓存 API 响应（避免 Key 与模组数据落入 SW 缓存）。
// 【v36】base='./' 让同一份 dist 同时支持根路径托管与 GitHub Pages 项目子路径。
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // SW 由 src/main.tsx 中的 registerSW({ immediate: true }) 显式注册，
      // 关闭自动注入以免二次注册。
      injectRegister: null,
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
      manifest: {
        name: '星露谷模组下载助手',
        short_name: '模组助手',
        description: '粘贴模组 ID，一次看清文件、汉化与前置。',
        lang: 'zh-CN',
        // 【v36】相对 URL：相对于 manifest 所在目录（站点根或项目子路径根）解析。
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // 【v44 核对】globPatterns 覆盖 assets/ 下全部新 chunk（含 v44 拆分出的分类器 / 重复报告），
        // 无需新增依赖或改动 precache 策略；新包构建后 SW 自动更新即可离线访问。
        globPatterns: ['assets/**/*.{js,css}', 'index.html', 'icon*.{png,svg}', 'apple-touch-icon.png'],
        // 【v36】相对 SW 作用域解析；子路径部署时不再指向站点根。
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
});
