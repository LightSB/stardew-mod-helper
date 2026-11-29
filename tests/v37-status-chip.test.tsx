// @vitest-environment jsdom
/** v37/A3 · 降级结果的状态 chip 绝不显示「已是最新版」。 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LocalModCard from '../src/components/workspace/LocalModCard';
import type { LocalMod } from '../src/types/workspace';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../src/hooks/useAppState', () => ({
  useApp: () => ({
    state: { selectedPackIds: [], selectedUpdateIds: [], checkingIds: [] },
    actions: {
      togglePackSelect: vi.fn(), openFolder: vi.fn(), checkOneUpdate: vi.fn(),
      removeLocalMod: vi.fn(), writeManifest: vi.fn(),
    },
  }),
}));
vi.mock('../src/hooks/useToast', () => ({
  useToast: () => ({ pushToast: vi.fn() }),
}));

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

function renderCard(mod: LocalMod): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(React.createElement(LocalModCard, { mod })); });
  return container;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('v37/A3 · 状态行不谎报最新版', () => {
  it('degraded latest 显示「检测未完成」，正常 latest 仍显示「已是最新版」', () => {
    const bad = renderCard(makeMod({ degraded: true, note: '检测未完成，网络繁忙请稍后重试' }));
    const chip = bad.querySelector('[data-testid="update-status-chip"]');
    expect(chip?.textContent).toContain('检测未完成');
    expect(chip?.textContent).not.toContain('已是最新版');
    expect(bad.textContent).toContain('检测未完成，网络繁忙请稍后重试');

    document.body.innerHTML = '';
    const good = renderCard(makeMod({ degraded: false }));
    expect(good.querySelector('[data-testid="update-status-chip"]')?.textContent)
      .toContain('已是最新版');
  });
});
