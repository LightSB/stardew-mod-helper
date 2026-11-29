import { useApp } from '../hooks/useAppState';
import type { TabKey } from '../types/domain';

const tabs: Array<{ key: TabKey; label: string }> = [
  { key: 'download', label: '下载' },
  { key: 'workspace', label: '工作区' },
  { key: 'settings', label: '设置' },
];

function TabIcon({ tab }: { tab: TabKey }) {
  if (tab === 'download') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (tab === 'workspace') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" strokeLinejoin="round" />
        <path d="M3 11h18" strokeLinecap="round" />
      </svg>
    );
  }
  if (tab === 'settings') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 .6 1.5 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.13.36.35.67.64.9.3.24.66.37 1.04.4H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5.7Z" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return null;
}

/** 底部固定三 Tab（下载 / 工作区 / 设置）：44px 以上触控区并适配 iOS 安全区。 */
export default function TabBar() {
  const { state, actions } = useApp();

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-xl"
      style={{
        borderColor: 'var(--app-border)',
        backgroundColor: state.theme === 'dark' ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.88)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
      role="tablist"
      aria-label="主导航"
    >
      <div className="mx-auto flex w-full max-w-2xl">
        {tabs.map((tab) => {
          const active = state.tab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`切换到${tab.label}`}
              onClick={() => actions.setTab(tab.key)}
              className={`tap-target flex min-h-[56px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold transition ${
                active ? 'text-brand-500' : 'text-[var(--app-muted)]'
              }`}
            >
              <TabIcon tab={tab.key} />
              {tab.label}
              {active && <span aria-hidden="true" className="h-0.5 w-6 rounded-full bg-brand-500" />}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
