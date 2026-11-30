/**
 * v36 部署适配契约：同一份 dist 同时兼容根路径与 GitHub Pages 子路径。
 * 断言源码配置、Actions 工作流与（若已构建）dist 产物的相对路径口径。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (relative: string): string => readFileSync(join(root, relative), 'utf-8');

describe('v36 · Vite / PWA 相对路径配置', () => {
  it('base、manifest 与 navigateFallback 均为相对路径', () => {
    const config = read('vite.config.ts');
    expect(config).toContain("base: './'");
    expect(config).toContain("start_url: './'");
    expect(config).toContain("scope: './'");
    expect(config).toContain("navigateFallback: 'index.html'");
    expect(config).toContain("globPatterns: ['assets/**/*.{js,css}', 'index.html'");
    expect(config).not.toContain("start_url: '/'");
    expect(config).not.toContain("navigateFallback: '/index.html'");
  });

  it('manifest icons 去掉开头斜杠，index.html 图标链接相对', () => {
    const config = read('vite.config.ts');
    for (const icon of ['icon-192.png', 'icon-512.png', 'icon.svg']) {
      expect(config).toContain(`src: '${icon}'`);
      expect(config).not.toContain(`src: '/${icon}'`);
    }
    const html = read('index.html');
    expect(html).toContain('href="./apple-touch-icon.png"');
    expect(html).toContain('href="./icon.svg"');
    expect(html).not.toContain('href="/apple-touch-icon.png"');
    expect(html).not.toContain('href="/icon.svg"');
    // script src 由 Vite 按 base 自动改写，禁止手动写死绝对路径。
    expect(html).toContain('src="/src/main.tsx"');
  });

  it('registerSW 仍由 virtual:pwa-register 自动处理 base，无需硬编码路径', () => {
    const main = read('src/main.tsx');
    expect(main).toContain("from 'virtual:pwa-register'");
    // 【v47/T01】registerSW 需接收 onRegisteredSW 回调做主动 update，实参改为多行对象。
    expect(main).toContain('registerSW({');
    expect(main).toContain('immediate: true');
    expect(main).not.toContain('/sw.js');
  });
});

describe('v36 · Pages 工作流与 .nojekyll', () => {
  it('deploy.yml 使用官方 Actions、正确权限、Node 20 与并发控制', () => {
    expect(existsSync(join(root, '.github/workflows/deploy.yml'))).toBe(true);
    const yaml = read('.github/workflows/deploy.yml');
    for (const action of [
      'actions/checkout@v4', 'actions/setup-node@v4', 'actions/configure-pages@v5',
      'actions/upload-pages-artifact@v3', 'actions/deploy-pages@v4',
    ]) {
      expect(yaml).toContain(action);
    }
    expect(yaml).toContain('branches: [main]');
    expect(yaml).toContain('contents: read');
    expect(yaml).toContain('pages: write');
    expect(yaml).toContain('id-token: write');
    expect(yaml).toContain("node-version: '20'");
    expect(yaml).toContain('npm ci');
    expect(yaml).toContain('npm run build');
    expect(yaml).toContain('path: dist');
    expect(yaml).toContain('concurrency:');
  });

  it('public/.nojekyll 随构建进入产物', () => {
    expect(existsSync(join(root, 'public/.nojekyll'))).toBe(true);
  });
});

describe('v36 · 已构建产物契约', () => {
  const distIndex = join(root, 'dist/index.html');
  const built = existsSync(distIndex);

  it.skipIf(!built)('index.html / manifest / CSS / SW 全为相对路径', () => {
    const html = readFileSync(distIndex, 'utf-8');
    const refs = Array.from(html.matchAll(/(?:href|src)="([^"]+)"/g)).map((match) => match[1]);
    expect(refs.some((ref) => ref.startsWith('./assets/'))).toBe(true);
    expect(refs).toContain('./manifest.webmanifest');
    expect(refs.filter((ref) => ref.startsWith('/'))).toEqual([]);

    const manifest = JSON.parse(read('dist/manifest.webmanifest')) as {
      start_url: string; scope: string; icons: Array<{ src: string }>;
    };
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.icons.every((icon) => !icon.src.startsWith('/'))).toBe(true);

    const cssName = readdirSync(join(root, 'dist/assets')).find((name) => name.endsWith('.css'));
    expect(cssName, 'dist/assets 下应有 CSS 产物').toBeTruthy();
    const css = readFileSync(join(root, 'dist/assets', cssName as string), 'utf-8');
    expect(css).toContain('../fonts/InugamiPro85.woff2');
    expect(css).not.toContain('url(/fonts/');

    const sw = read('dist/sw.js');
    expect(sw).toContain('createHandlerBoundToURL("index.html")');
    expect(sw).not.toContain('"/index.html"');
  });
});
