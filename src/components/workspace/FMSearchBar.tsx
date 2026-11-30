interface FMSearchBarProps {
  value: string;
  onChange: (value: string) => void;
}

/**
 * 【v45】文件管理器顶部搜索框：文案与旧搜索段逐字一致。
 * 多 ID 识别 / 250ms 防抖勾选由 FileManagerPage 统一驱动，搜索框本身只转发文本。
 */
export default function FMSearchBar({ value, onChange }: FMSearchBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="输入关键词，或粘贴多个模组 ID（空格/逗号分隔）"
        aria-label="搜索模组库"
        className="tap-target min-w-0 flex-1 rounded-xl border px-3 text-xs text-[var(--app-text)]"
        style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
      />
      {value.length > 0 && (
        <button
          type="button"
          className="secondary-btn shrink-0 text-xs"
          aria-label="清空搜索"
          onClick={() => onChange('')}
        >
          清空
        </button>
      )}
    </div>
  );
}
