// @vitest-environment jsdom
/**
 * 【v59/T05/P1】首屏派生延后 + 防重入回归：
 * validateSilent 让出首帧、useDeferredValue 已接入、首屏无全量 moveTargets、
 * archiveIndex 仍只在归档视图构建、fmMoveBatch 单事务接线保留。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG } from '../src/config';
import { AppStoreProvider } from '../src/hooks/useAppState';
import { ToastProvider } from '../src/hooks/useToast';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  validateKey: vi.fn(async (_key: string) => ({
    status: 'valid', tier: 'standard', userName: 'tester', message: '',
  })),
  loadAllMods: vi.fn(async () => [] as LocalMod[]),
}));

vi.mock('../src/services/dbService', () => ({
  saveMod: vi.fn(async () => undefined),
  saveMods: vi.fn(async () => undefined),
  loadAllMods: () => mocks.loadAllMods(),
  saveMeta: vi.fn(async () => undefined),
  loadMeta: vi.fn(async () => undefined as unknown),
  deleteMod: vi.fn(async () => undefined),
  clearAll: vi.fn(async () => undefined),
  openDB: vi.fn(async () => ({})),
}));
vi.mock('../src/services/nexusApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/nexusApi')>();
  return {
    ...actual,
    validateKey: (key: string) => mocks.validateKey(key) as never,
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.loadAllMods.mockResolvedValue([]);
});
afterEach(async () => {
  if (root) {
    await act(async () => { root!.unmount(); });
  }
  root = null;
  container?.remove();
  container = null;
  localStorage.clear();
});

describe('v59/T05-A · 静默校验延后到宏任务', () => {
  it('挂载当帧不发网络校验，一个 tick 后才调用 validateKey', async () => {
    localStorage.setItem(APP_CONFIG.storageKeys.apiKey, JSON.stringify('test-key'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // 同步 act：只 flush effect，不推进宏任务，验证「首帧未发网络校验」。
    act(() => {
      root!.render(React.createElement(
        ToastProvider,
        null,
        React.createElement(AppStoreProvider, null, React.createElement('div')),
      ));
    });
    expect(mocks.validateKey).not.toHaveBeenCalled();
    await act(async () => {
      await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
    });
    expect(mocks.validateKey).toHaveBeenCalledTimes(1);
    expect(mocks.validateKey).toHaveBeenCalledWith('test-key');
  });

  it('无密钥时不发起任何静默校验', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(
        ToastProvider,
        null,
        React.createElement(AppStoreProvider, null, React.createElement('div')),
      ));
    });
    await act(async () => {
      await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
    });
    expect(mocks.validateKey).not.toHaveBeenCalled();
  });
});

describe('v59/T05-B · 首屏派生与防重入纪律（源码护栏）', () => {
  const page = readFileSync(
    resolve(process.cwd(), 'src/components/workspace/FileManagerPage.tsx'),
    'utf8',
  );
  const state = readFileSync(
    resolve(process.cwd(), 'src/hooks/useAppState.tsx'),
    'utf8',
  );

  it('首屏不再 collectMoveTargets / moveTargets，改用层级组件', () => {
    expect(page).not.toContain('function collectMoveTargets');
    expect(page).not.toContain('const moveTargets =');
    expect(page).toContain('<MoveTargetTree');
    expect(page).toContain('fmMoveBatch(');
  });

  it('非紧急派生用 useDeferredValue；v61 归档投影下线，页面不再构建 archiveIndex', () => {
    expect(page).toContain('useDeferredValue(mods)');
    expect(page).toContain('buildFolderTree(deferredMods)');
    expect(page).toContain('collectOutdatedModIds(deferredMods)');
    expect(page).not.toContain('buildArchiveIndex');
    expect(page).not.toContain('archiveView');
  });

  it('防重入锁与单事务接线保留；validateSilent 经 setTimeout 延后', () => {
    expect(page).toContain('moveSubmittingRef.current');
    expect(state).toContain('const fmMoveBatch = useCallback(');
    expect(state).toContain("window.setTimeout(() => {\n      void validateSilent(key);");
    expect(state).toContain('fmMoveBatch,');
  });
});
