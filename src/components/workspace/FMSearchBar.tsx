/**
 * 【v46】文件管理器顶部搜索框：新增 expanded/onToggle 折叠态。
 * 输入框 placeholder / aria-label「搜索模组库」/ 清空文案逐字保留，v40/v25 断言零改。
 * 多 ID 识别 / 250ms 防抖勾选由 FileManagerPage / LibrarySearch 原样驱动，本组件只转发文本。
 */
import type { ReactElement } from 'react';
import { SearchIcon } from './FMIcons';

export interface FMSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  expanded?: boolean;
  onToggle?: () => void;
  /** 【v52/T02】顶部「清空」的附加副作用；文案 / aria-label / 显示条件逐字不变。 */
  onClear?: () => void;
}

export default function FMSearchBar({
  value,
  onChange,
  expanded = true,
  onToggle,
  onClear,
}: FMSearchBarProps): ReactElement {
  return (
    <div className="fm-search-bar" aria-label="文件管理搜索">
      <button
        type="button"
        className="tap-target flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[var(--app-muted)]"
        onClick={onToggle}
        aria-label={expanded ? '收起搜索' : '展开搜索'}
        aria-expanded={expanded}
      >
        <SearchIcon className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[11px]">
          {value.length > 0 ? `搜索：${value}` : '搜索模组库 / 粘贴多个 ID'}
        </span>
      </button>
      {/* 折叠态仍保留 input 节点（hidden 而非卸载），确保 aria-label「搜索模组库」锚点常在。 */}
      <div className={`mt-1 flex flex-wrap items-center gap-2 ${expanded ? '' : 'hidden'}`}>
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
            onClick={() => {
              onChange('');
              onClear?.();
            }}
          >
            清空
          </button>
        )}
      </div>
    </div>
  );
}
