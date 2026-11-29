/** 全文编辑弹窗共用的搜索/替换栏：两行分组、浅色圆角按钮，回调与禁用口径不变。 */
import { useState, type ReactElement } from 'react';

interface EditorSearchBarProps {
  query: string;
  countLabel: string;
  hasQuery: boolean;
  hasMatches: boolean;
  onQueryChange: (value: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onReplaceOne: (replacement: string) => void;
  onReplaceAll: (replacement: string) => void;
}

/** 普通文档流布局（非 fixed/sticky），不遮挡弹窗底部保存/取消按钮。 */
export default function EditorSearchBar({
  query,
  countLabel,
  hasQuery,
  hasMatches,
  onQueryChange,
  onPrev,
  onNext,
  onReplaceOne,
  onReplaceAll,
}: EditorSearchBarProps): ReactElement {
  const [replacement, setReplacement] = useState<string>('');
  const disabled = !hasQuery || !hasMatches;

  return (
    <div className="mt-2 space-y-2" data-testid="editor-search-bar">
      {/* 第一行：查找 */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="搜索文件内容"
          aria-label="搜索文件内容"
          data-testid="search-input"
          className="tap-target min-w-0 flex-1 rounded-xl border px-3 text-xs text-[var(--app-text)] placeholder:text-[var(--app-muted)]"
          style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
        />
        {hasQuery && (
          <span
            className="shrink-0 text-[11px] text-[var(--app-muted)]"
            data-testid="search-count"
            role="status"
          >
            {countLabel}
          </span>
        )}
        <button
          type="button"
          className="tap-target shrink-0 rounded-full bg-brand-500/10 px-3 text-[11px] font-medium text-brand-600 disabled:opacity-40"
          disabled={disabled}
          onClick={onPrev}
          aria-label="上一个匹配"
          data-testid="search-prev"
        >
          ↑ 上一个
        </button>
        <button
          type="button"
          className="tap-target shrink-0 rounded-full bg-brand-500/10 px-3 text-[11px] font-medium text-brand-600 disabled:opacity-40"
          disabled={disabled}
          onClick={onNext}
          aria-label="下一个匹配"
          data-testid="search-next"
        >
          ↓ 下一个
        </button>
      </div>

      {/* 第二行：替换 */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={replacement}
          onChange={(event) => setReplacement(event.target.value)}
          placeholder="替换为"
          aria-label="替换为"
          data-testid="replace-input"
          className="tap-target min-w-0 flex-1 rounded-xl border px-3 text-xs text-[var(--app-text)] placeholder:text-[var(--app-muted)]"
          style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
        />
        <button
          type="button"
          className="tap-target shrink-0 rounded-full bg-[var(--app-surface)] px-3 text-[11px] font-medium text-[var(--app-muted)] ring-1 ring-inset ring-[var(--app-border)] disabled:opacity-40"
          disabled={disabled}
          onClick={() => onReplaceOne(replacement)}
          aria-label="替换当前匹配"
          data-testid="replace-one"
        >
          替换
        </button>
        <button
          type="button"
          className="tap-target shrink-0 rounded-full bg-[var(--app-surface)] px-3 text-[11px] font-medium text-[var(--app-muted)] ring-1 ring-inset ring-[var(--app-border)] disabled:opacity-40"
          disabled={disabled}
          onClick={() => onReplaceAll(replacement)}
          aria-label="替换全部匹配"
          data-testid="replace-all"
        >
          全部替换
        </button>
      </div>
    </div>
  );
}
