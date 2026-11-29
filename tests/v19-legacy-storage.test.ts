// @vitest-environment jsdom
/**
 * v19 · 已下线云端同步功能的 localStorage 遗留清理。
 * 验证：凭据键被删除、本地能力键零损伤、重复调用幂等、启动入口确实接线。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearLegacyStorage,
  collectLegacyStorageKeys,
  type KeyedStorage,
} from '../src/utils/legacyStorageCleanup';

const ROOT: string = process.cwd();
const readSrc = (relative: string): string =>
  readFileSync(join(ROOT, relative), 'utf-8');

/** localStorage 本身就是 KeyedStorage 的实现；这里显式收窄以验证接口契约。 */
function browserStorage(): KeyedStorage {
  return window.localStorage;
}

beforeEach(() => {
  localStorage.clear();
});

describe('v19 · 遗留 localStorage 键清理', () => {
  it('L1 删除 sdmh.githubToken 凭据键，本地能力键（apiKey/history/theme/lastIds）原样保留', () => {
    localStorage.setItem('sdmh.githubToken', 'ghp_SUPER_SECRET_123456');
    localStorage.setItem('sdmh.apiKey', 'nexus-key');
    localStorage.setItem('sdmh.history', '[{"modId":1}]');
    localStorage.setItem('sdmh.theme', 'dark');
    localStorage.setItem('sdmh.lastIds', '1,2,3');

    const removed: string[] = clearLegacyStorage(browserStorage());

    expect(removed).toEqual(['sdmh.githubToken']);
    expect(localStorage.getItem('sdmh.githubToken')).toBeNull();
    expect(localStorage.getItem('sdmh.apiKey')).toBe('nexus-key');
    expect(localStorage.getItem('sdmh.history')).toBe('[{"modId":1}]');
    expect(localStorage.getItem('sdmh.theme')).toBe('dark');
    expect(localStorage.getItem('sdmh.lastIds')).toBe('1,2,3');
  });

  it('L2 配置类遗留键与 sdmh.github* 变体一并删除，大小写不敏感', () => {
    localStorage.setItem('sdmh.githubConfig', '{"owner":"a"}');
    localStorage.setItem('sdmh.githubSettings', '{"branch":"main"}');
    localStorage.setItem('sdmh.githubLegacyExtra', 'old-value');
    localStorage.setItem('SDMH.GITHUBTOKEN', 'secret');
    localStorage.setItem('githubToken', 'bare-secret');

    const removed: string[] = clearLegacyStorage(browserStorage());

    expect(removed).toHaveLength(5);
    expect(removed).toEqual(expect.arrayContaining([
      'sdmh.githubConfig',
      'sdmh.githubSettings',
      'sdmh.githubLegacyExtra',
      'SDMH.GITHUBTOKEN',
      'githubToken',
    ]));
    expect(localStorage.length).toBe(0);
  });

  it('L3 非遗留键一律不动：业务键、无关第三方键、仅含 github 字样的普通笔记', () => {
    localStorage.setItem('sdmh.apiKey', 'keep');
    localStorage.setItem('sdmh.libraryView', 'grid');
    localStorage.setItem('unrelated.githubNote', 'this is mine');
    localStorage.setItem('note', 'github is down');

    const removed: string[] = clearLegacyStorage(browserStorage());

    expect(removed).toEqual([]);
    expect(localStorage.getItem('sdmh.apiKey')).toBe('keep');
    expect(localStorage.getItem('sdmh.libraryView')).toBe('grid');
    expect(localStorage.getItem('unrelated.githubNote')).toBe('this is mine');
    expect(localStorage.getItem('note')).toBe('github is down');
  });

  it('L4 幂等：第二次调用返回空数组，不产生任何额外写入', () => {
    localStorage.setItem('sdmh.githubToken', 'secret');
    expect(clearLegacyStorage(browserStorage())).toEqual(['sdmh.githubToken']);
    expect(clearLegacyStorage(browserStorage())).toEqual([]);
    expect(localStorage.getItem('sdmh.githubToken')).toBeNull();
  });

  it('L5 collect 只读不删：可在真正执行前审计将移除的键', () => {
    localStorage.setItem('sdmh.githubToken', 'secret');
    localStorage.setItem('sdmh.apiKey', 'keep');

    expect(collectLegacyStorageKeys(browserStorage())).toEqual(['sdmh.githubToken']);
    expect(localStorage.getItem('sdmh.githubToken')).toBe('secret');
    expect(localStorage.getItem('sdmh.apiKey')).toBe('keep');
  });

  it('L6 启动入口接线：main.tsx 在挂载 React 前调用一次性清理', () => {
    const main: string = readSrc('src/main.tsx');
    expect(main).toContain("import { clearLegacyStorage } from './utils/legacyStorageCleanup';");
    const importIndex: number = main.indexOf('clearLegacyStorage }');
    const callIndex: number = main.indexOf('clearLegacyStorage();');
    const renderIndex: number = main.indexOf('createRoot(container).render');
    expect(importIndex).toBeGreaterThanOrEqual(0);
    expect(callIndex).toBeGreaterThan(importIndex);
    expect(callIndex).toBeLessThan(renderIndex);
  });

  it('L7 清理模块零副作用面：不引用 IndexedDB / 网络 / 业务 state', () => {
    const source: string = readSrc('src/utils/legacyStorageCleanup.ts');
    expect(source).not.toMatch(/indexedDB|IDBDatabase|fetch\(|openDB|saveMod|loadAllMods/);
    expect(source).not.toMatch(/setItem|clear\(\)/);
  });
});
