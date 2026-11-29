import { APP_CONFIG } from '../config';
import { useApp } from '../hooks/useAppState';
import { getKeyStatusBadge } from '../utils/keyStatusBadge';

/** 顶部状态条（v40）：标题 + 只读密钥状态徽标；字体/主题入口已移入设置页。 */
export default function StatusBar() {
  const { state, actions } = useApp();
  const keyBadge = getKeyStatusBadge(state.keyStatus, state.tier);
  const keyHighlighted = state.keyStatus !== 'valid';

  return (
    <header
      className="sticky top-0 z-40 border-b backdrop-blur-xl"
      style={{
        borderColor: 'var(--app-border)',
        backgroundColor: state.theme === 'dark' ? 'rgba(15, 23, 42, 0.82)' : 'rgba(255, 255, 255, 0.82)',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-3">
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-600/15 text-brand-500"
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor">
            <path d="M12 2v4h-2V2h2ZM6 6h4v3H8v3H6V6Zm8 0h4v6h-2V9h-2V6ZM4 12h16v3H4v-3Zm2 4h12v4H6v-4Z" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold tracking-tight text-[var(--app-text)]">
            {APP_CONFIG.appName}
          </h1>
          <p className="truncate text-[11px] text-[var(--app-muted)]">文件 · 汉化 · 前置，一屏看清</p>
        </div>
        <button
          type="button"
          onClick={() => actions.setTab('settings')}
          aria-label={`密钥状态：${keyBadge.label}，前往设置`}
          className={`tap-target inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            keyHighlighted ? 'border-rose-500/50 bg-rose-500/10 text-rose-400' : keyBadge.badge
          }`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${keyBadge.dot}`} />
          {keyBadge.label}
        </button>
      </div>
    </header>
  );
}
