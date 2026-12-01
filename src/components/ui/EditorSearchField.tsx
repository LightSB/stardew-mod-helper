/** 【v50/T02】编辑器顶栏搜索字段：保留 editor-search-bar / search-input 契约，普通文档流不 fixed。 */
import type { ReactElement } from 'react';

export interface EditorSearchFieldProps {
  query: string;
  countLabel: string;
  onQueryChange: (value: string) => void;
}

export default function EditorSearchField({
  query,
  countLabel,
  onQueryChange,
}: EditorSearchFieldProps): ReactElement {
  return (
    <div data-testid="editor-search-bar" className="min-w-0 flex-1">
      <input
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="搜索文件内容"
        aria-label="搜索文件内容"
        data-testid="search-input"
        className="tap-target w-full rounded-xl border px-3 text-xs text-[var(--app-text)] placeholder:text-[var(--app-muted)]"
        style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
      />
      {/* 计数同时以无障碍播报形式出现，唯一 data-testid="search-count" 由底栏承载。 */}
      <span className="sr-only" role="status" aria-live="polite">{countLabel}</span>
    </div>
  );
}
