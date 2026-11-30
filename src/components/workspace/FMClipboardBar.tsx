import type { FMClipboard } from '../../types/workspace';

interface FMClipboardBarProps {
  clipboard: FMClipboard | null;
  onPaste: () => void;
  onClear: () => void;
  disabled?: boolean;
}

/** 【v45】单一剪贴板槽位：会话态，不持久化；粘贴含整棵子树，cut 成功后由 action 清空。 */
export default function FMClipboardBar({
  clipboard,
  onPaste,
  onClear,
  disabled = false,
}: FMClipboardBarProps) {
  const items = clipboard && Array.isArray(clipboard.items) ? clipboard.items : [];
  if (items.length === 0) {
    return null;
  }
  return (
    <div
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
      style={{ backgroundColor: 'var(--app-surface)' }}
      role="status"
      aria-label="剪贴板"
    >
      <span className="min-w-0 truncate text-[11px] text-[var(--app-muted)]">
        剪贴板：{items.length} 项（{clipboard?.mode === 'cut' ? '剪切' : '复制'}）
      </span>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          className="primary-btn text-xs"
          disabled={disabled}
          onClick={onPaste}
          aria-label="粘贴到当前目录"
        >
          粘贴到此处
        </button>
        <button
          type="button"
          className="secondary-btn text-xs"
          onClick={onClear}
          aria-label="清空剪贴板"
        >
          清空剪贴板
        </button>
      </div>
    </div>
  );
}
