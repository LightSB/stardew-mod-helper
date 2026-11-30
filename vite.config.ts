import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// @ts-ignore 本仓库未安装 @types/node；本配置仅由 Node 上的 Vite 执行（构建期）。
import { execSync } from 'node:child_process';

/**
 * 【v47/T01】构建戳：git 短 hash + 构建时间戳，保证每次 build 必不同。
 * 无 git 环境（CI 导出目录）退化为 `nogit-<时间戳>`，不阻断构建。
 */
function resolveBuildStamp(): string {
  let gitHash = 'nogit';
  try {
    const output = String(execSync('git rev-parse --short HEAD', { encoding: 'utf8' })).trim();
    if (output.length > 0) {
      gitHash = output;
    }
  } catch {
    // 无 git / 无权限：保持 nogit，仅用时间戳区分。
  }
  return `${gitHash}-${Date.now()}`;
}

const APP_BUILD_STAMP: string = resolveBuildStamp();

/**
 * 产出 version.json 供运行时 no-store 对比；该文件不进 precache，始终走网络。
 */
function versionStampPlugin(stamp: string): Plugin {
  return {
    name: 'v47-version-stamp',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify({ stamp }, null, 2)}\n`,
      });
    },
  };
}

// 纯静态 PWA：只缓存应用壳，绝不缓存 API 响应（避免 Key 与模组数据落入 SW 缓存）。
// 【v36】base='./' 让同一份 dist 同时支持根路径托管与 GitHub Pages 项目子路径。
export default defineConfig({
  base: './',
  // 【v47/T01】与 version.json 完全同源的唯一构建戳。
  define: {
    __APP_BUILD_STAMP__: JSON.stringify(APP_BUILD_STAMP),
  },
  plugins: [
    react(),
    versionStampPlugin(APP_BUILD_STAMP),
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
        // 【v47/T01】version.json 必须走网络 no-store，绝不进入 precache / runtime 缓存。
        globIgnores: ['**/version.json', 'version.json'],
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
