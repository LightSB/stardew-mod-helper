/**
 * v37 安全优化回归（纯函数 / 源码契约）：
 * A1 存储受限不白屏；A2 v1 请求内置超时与外部 signal 合并；
 * A3/A4 降级文案不再谎报 latest；A5 下载通道统一；B1 死代码清理。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { request } from '../src/services/nexusApi';
import {
  decideUpdateStatus,
  detectModUpdate,
  UPDATE_MESSAGES,
} from '../src/services/updateService';
import type { LocalMod } from '../src/types/workspace';
import { clearLegacyStorage, type KeyedStorage } from '../src/utils/legacyStorageCleanup';

const read = (relative: string): string => readFileSync(join(process.cwd(), relative), 'utf-8');

function makeMod(overrides: Partial<LocalMod> = {}): LocalMod {
  return {
    id: 'm1', name: 'Mod', version: '1.0.0', author: '', description: '',
    manifest: { Name: 'Mod', Author: '', Version: '1.0.0', Description: '', UpdateKeys: [], UniqueID: 'm' },
    updateKeys: [], nexusModIds: [1915], fileTree: [], fileCount: 1, totalSize: 1,
    rootFolder: 'Mod', source: 'folder-zip', uniqueId: 'm', updateStatus: 'latest',
    updateInfo: null, checkError: '', lastCheckedAt: '2026-01-01T00:00:00Z',
    addedAt: '2026-01-01T00:00:00Z', ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('v37/A1 · 受限存储不白屏', () => {
  it('storage 读取/删除抛错时 clearLegacyStorage 返回空数组且不抛', () => {
    const brokenRead: KeyedStorage = {
      length: 1,
      key: () => { throw new DOMException('denied', 'SecurityError'); },
      removeItem: vi.fn(),
    };
    expect(() => clearLegacyStorage(brokenRead)).not.toThrow();
    expect(clearLegacyStorage(brokenRead)).toEqual([]);

    const brokenRemove: KeyedStorage = {
      length: 1,
      key: () => 'sdmh.githubToken',
      removeItem: () => { throw new DOMException('denied', 'SecurityError'); },
    };
    expect(() => clearLegacyStorage(brokenRemove)).not.toThrow();
    expect(clearLegacyStorage(brokenRemove)).toEqual([]);
  });

  it('入口调用被 try/catch 包住', () => {
    const main = read('src/main.tsx');
    expect(main).toMatch(/try\s*\{[\s\S]{0,120}clearLegacyStorage\(\)/);
    expect(main).toContain('catch');
  });
});

describe('v37/A2 · v1 请求超时与外部 signal', () => {
  function pendingFetch(): ReturnType<typeof vi.fn> {
    return vi.fn((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
    );
  }

  it('超时抛可读 NexusApiError（status 0），不泄漏原始 AbortError', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', pendingFetch());
    const promise = request('/users/validate.json', 'key');
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'NexusApiError', status: 0, message: '请求超时，请稍后重试',
    });
    await vi.advanceTimersByTimeAsync(APP_CONFIG.requestTimeoutMs);
    await assertion;
  });

  it('外部 signal 中止仍保留 AbortError 语义', async () => {
    vi.stubGlobal('fetch', pendingFetch());
    const controller = new AbortController();
    const promise = request('/users/validate.json', 'key', controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('正常响应与 429 解析零变化', async () => {
    const okFetch = vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ name: 'ok' }),
    }));
    vi.stubGlobal('fetch', okFetch);
    await expect(request('/x', 'key')).resolves.toEqual({ name: 'ok' });

    const limitedFetch = vi.fn(async () => ({
      ok: false, status: 429, headers: { get: () => '5' },
    }));
    vi.stubGlobal('fetch', limitedFetch);
    await expect(request('/x', 'key')).rejects.toMatchObject({
      status: 429, retryAfterMs: 5000,
    });
  });
});

describe('v37/A3+A4 · 降级文案', () => {
  const local = makeMod();
  const info = {
    modId: 1915, version: '1.0.0', uploadedAt: '2026-01-01T00:00:00Z', fileId: 1,
  };

  it('部分失败用 partial，全部失败用 incomplete，正常 latest 无注记', () => {
    expect(decideUpdateStatus(local, [info], [999])).toMatchObject({
      status: 'latest', note: UPDATE_MESSAGES.partial, degraded: true,
    });
    expect(decideUpdateStatus(local, [], [])).toMatchObject({
      status: 'latest', note: UPDATE_MESSAGES.incomplete, degraded: true,
    });
    expect(decideUpdateStatus(local, [info], [])).toMatchObject({
      status: 'latest', note: '', degraded: false,
    });
  });

  it('全部请求失败（模拟 429）返回「检测未完成」，原始错误不进文案', async () => {
    const result = await detectModUpdate(
      makeMod(), 'key', APP_CONFIG.gameId,
      async () => { throw new Error('HTTP 429 rate limited secret'); },
    );
    expect(result.status).toBe('latest');
    expect(result.degraded).toBe(true);
    expect(result.note).toBe(UPDATE_MESSAGES.incomplete);
    expect(result.note).not.toMatch(/429|secret|Error/i);
  });
});

describe('v37/A5 + B1 · 下载通道与死代码', () => {
  it('打包与库导出统一走 downloadBlobFile，不再自建 1 秒 objectURL', () => {
    const app = read('src/hooks/useAppState.tsx');
    expect(app).toContain('await downloadBlobFile(blob, buildPackFileName(), \'application/zip\')');
    expect(app).not.toContain('URL.createObjectURL(blob)');
    expect(app).not.toContain('revokeObjectURL(url)');
    const exp = read('src/services/exportService.ts');
    expect(exp).toContain('void downloadBlobFile(blob, buildLibraryExportFileName(format), mimeType)');
    expect(exp).not.toContain('URL.createObjectURL');
    const dl = read('src/utils/download.ts');
    expect(dl).toContain('URL.revokeObjectURL(objectUrl), 30000');
    expect(dl).not.toContain('URL.revokeObjectURL(objectUrl), 1000');
  });

  it('历史导出死函数已删除，exportLibrary 系列保留', () => {
    const exp = read('src/services/exportService.ts');
    for (const fn of ['exportMods', 'buildExportData', 'renderMarkdown', 'renderJson', 'renderCsv', 'buildExportFileName']) {
      expect(exp).not.toContain(`function ${fn}`);
    }
    for (const fn of ['exportLibrary', 'buildLibraryExportData', 'renderLibraryMd', 'renderLibraryJson', 'renderLibraryCsv']) {
      expect(exp).toContain(`export function ${fn}`);
    }
  });
});
