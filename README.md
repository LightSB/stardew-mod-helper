# 星露谷模组下载助手

一个纯静态的 iOS PWA，帮助玩家整理《星露谷物语》模组：粘贴 N 网模组 ID，一次看清文件列表、汉化候选与前置依赖；同时提供本地模组库、文件夹树浏览、更新检测、打包导出等能力。**全部数据只保存在浏览器本机，不上传服务器。**

## 功能说明

- **下载整理**：按模组 ID 解析主文件、中文翻译候选与前置依赖，生成可复制的下载清单。
- **本地模组库**：导入 Mods 文件夹压缩包或单个模组 zip，自动识别 `manifest.json` 并生成层级文件夹树；支持四态排序、勾选、三态文件夹勾选、展开/折叠记忆（本地持久化）。
- **文件浏览与编辑**：在模组内浏览文件树，全文编辑 `manifest.json` / 普通 JSON，支持查找替换与全屏编辑。
- **更新检测与打包**：基于 N 网 files.json 检测最新版本，按最新版本去重导入，勾选模组打包为 `Mods.zip`。
- **隐私**：API Key 仅存本机 localStorage，绝不进入 Service Worker 缓存；PWA 只缓存应用壳，不缓存任何 API 响应。

## 本地开发

需要 Node.js 20+。

```bash
npm install       # 首次安装依赖
npm run dev       # 开发服务器（默认 http://localhost:5173）
npm run build     # 生产构建，输出到 dist/
npm run preview   # 本地预览构建产物
npm run typecheck # TypeScript 类型检查
npm test          # 运行全量测试（vitest）
```

## 两种部署方式

构建产物 `dist/` 是**同一份静态文件**，可同时用于两处部署——Vite `base: './'` 使 JS/CSS、manifest、图标、字体全部使用相对路径：

1. **WorkBuddy 根路径托管**：直接把 `dist/` 内容放到站点根目录，访问 `https://域名/` 即可；带查询参数（如 `?sharecode=xxx`）也能正确解析资源。
2. **GitHub Pages 项目站点**：站点地址为 `https://lightsb.github.io/stardew-mod-helper/`，把 `dist/` 内容放到仓库根目录或由 Actions 发布即可。注意项目站点 URL 需保留尾部斜杠（GitHub 会自动补），否则相对资源会解析到站点根。

`.github/workflows/deploy.yml` 已准备好：push 到 `main` 或手动触发时，用 Node 20 执行 `npm ci && npm run build`，再通过官方 Pages Actions 发布 `dist/`。启用前需在仓库 Settings → Pages → Build and deployment 把 Source 设为 **GitHub Actions**。本工作流目前仅准备、未推送、未执行。

`public/.nojekyll` 随构建进入 `dist/`，避免 GitHub Pages 用 Jekyll 处理静态文件。

## 字体说明

内置字体 `InugamiPro85.woff2`（约 8.8 MB）位于 `public/fonts/`，由 `src/index.css` 的 `@font-face` 引用。用户可在顶部工具栏切换「内置犬神志字体 / 系统字体」，偏好存于 localStorage（`sdmh.fontMode`）；编辑区字体跟随该选择。

由于 Vite 会把 CSS 中的 `url('/fonts/...')` 自动改写为相对 `url(../fonts/...)`，同一份 `dist` 在根路径和 Pages 子路径都能正确加载字体，无需为字体单独配置。

> 推送到 GitHub 时需注意：GitHub 的 MCP 文本推送工具无法直接提交二进制文件。字体与 PNG 图标当前以真实二进制存在于 `public/`；若仓库只通过文本工具写入，请先按方案 A（base64 文本块 + Actions 构建前解码脚本）处理，详见本轮交付汇报。

## 隐私与缓存

Service Worker 采用 `generateSW`，仅预缓存应用壳（HTML / JS / CSS / 图标 / manifest），`navigateFallback: 'index.html'` 为相对作用域路径；不缓存任何 Nexus API 响应，避免密钥与模组数据落入 SW 缓存。
