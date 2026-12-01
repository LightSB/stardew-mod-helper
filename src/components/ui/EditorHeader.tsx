/** 【v50/T02】编辑器顶栏：取消 / 搜索字段 / 存储，shrink-0 贴顶不被键盘顶走。 */
import type { ReactElement } from 'react';
import EditorSearchField from './EditorSearchField';

export interface EditorHeaderProps {
  title: string;
  cancelLabel: string;
  saveLabel: string;
  saving: boolean;
  query: string;
  countLabel: string;
  onQueryChange: (value: string) => void;
  onCancel: () => void;
  onSave: () => void;
}

export default function EditorHeader({
  title,
  cancelLabel,
  saveLabel,
  saving,
  query,
  countLabel,
  onQueryChange,
  onCancel,
  onSave,
}: EditorHeaderProps): ReactElement {
  return (
    <header className="shrink-0">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="secondary-btn min-w-0 shrink-0 text-xs"
          onClick={onCancel}
          aria-label={cancelLabel}
        >
          取消
        </button>
        <EditorSearchField query={query} countLabel={countLabel} onQueryChange={onQueryChange} />
        <button
          type="button"
          className="primary-btn min-w-0 shrink-0 text-xs"
          disabled={saving}
          onClick={onSave}
          aria-label={saveLabel}
        >
          {saving ? '存储中…' : '存储'}
        </button>
      </div>
      <h3 className="mt-2 min-w-0 break-words leading-snug text-sm font-semibold text-[var(--app-text)]">
        编辑 {title}
      </h3>
    </header>
  );
}
