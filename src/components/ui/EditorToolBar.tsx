/** 【v50/T02】编辑器底栏：上一个 / 下一个 / 计数 / 替换 / 全部替换，shrink-0 贴底。 */
import type { ReactElement } from 'react';

export interface EditorToolBarProps {
  countLabel: string;
  hasQuery: boolean;
  hasMatches: boolean;
  onPrev: () => void;
  onNext: () => void;
  onReplace: (mode: 'one' | 'all') => void;
}

export default function EditorToolBar({
  countLabel,
  hasQuery,
  hasMatches,
  onPrev,
  onNext,
  onReplace,
}: EditorToolBarProps): ReactElement {
  const disabled = !hasQuery || !hasMatches;
  const navClass = 'tap-target shrink-0 rounded-full bg-brand-500/10 px-3 text-[11px] font-medium text-brand-600 disabled:opacity-40';
  const replaceClass = 'tap-target shrink-0 rounded-full bg-[var(--app-surface)] px-3 text-[11px] font-medium text-[var(--app-muted)] ring-1 ring-inset ring-[var(--app-border)] disabled:opacity-40';

  return (
    <div data-testid="editor-toolbar" className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          className={navClass}
          disabled={disabled}
          onClick={onPrev}
          aria-label="上一个匹配"
          data-testid="search-prev"
        >
          ↑ 上一个
        </button>
        <button
          type="button"
          className={navClass}
          disabled={disabled}
          onClick={onNext}
          aria-label="下一个匹配"
          data-testid="search-next"
        >
          ↓ 下一个
        </button>
        {hasQuery && (
          <span
            className="shrink-0 text-[11px] text-[var(--app-muted)]"
            data-testid="search-count"
            role="status"
          >
            {countLabel}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          className={replaceClass}
          disabled={disabled}
          onClick={() => onReplace('one')}
          aria-label="替换当前匹配"
          data-testid="replace-one"
        >
          替换
        </button>
        <button
          type="button"
          className={replaceClass}
          disabled={disabled}
          onClick={() => onReplace('all')}
          aria-label="替换全部匹配"
          data-testid="replace-all"
        >
          全部替换
        </button>
      </div>
    </div>
  );
}
