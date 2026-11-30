/**
 * 【v46】Filza 式底部图标任务栏：工作区页面内 sticky，位于全局 TabBar 之上（z-30 < z-40）。
 * 承载：选择 / 搜索 / 排序 / 上传 / 打包所选 / 更多操作 / 粘贴 / 压缩。
 * 「打包所选」保留 textContent 逐字不变，v40 断言零改；下载页不渲染本组件。
 */
import type { ReactElement } from 'react';
import {
  CompressIcon,
  MoreIcon,
  PackIcon,
  PasteIcon,
  SearchIcon,
  SelectIcon,
  SortIcon,
  UploadIcon,
} from './FMIcons';

export interface FMTaskBarProps {
  clipboardCount: number;
  multiSelectMode: boolean;
  canPaste: boolean;
  canCompress: boolean;
  onSelect: () => void;
  onSort: () => void;
  onSearch: () => void;
  onUpload: () => void;
  onMore: () => void;
  onPack: () => void;
  onPaste: () => void;
  onCompress: () => void;
}

interface TaskButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  badge?: number;
  children: ReactElement;
}

function TaskButton({
  label,
  onClick,
  disabled = false,
  active = false,
  badge,
  children,
}: TaskButtonProps): ReactElement {
  return (
    <button
      type="button"
      className={`fm-task-btn tap-target relative flex min-h-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] leading-none transition ${
        active ? 'bg-brand-500/15 text-brand-600' : 'text-[var(--app-muted)]'
      } disabled:cursor-not-allowed disabled:opacity-40`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
    >
      {children}
      <span className="whitespace-nowrap">{label}</span>
      {typeof badge === 'number' && badge > 0 && (
        <span
          className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[9px] font-semibold text-white"
          aria-hidden="true"
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
}

export default function FMTaskBar({
  clipboardCount,
  multiSelectMode,
  canPaste,
  canCompress,
  onSelect,
  onSort,
  onSearch,
  onUpload,
  onMore,
  onPack,
  onPaste,
  onCompress,
}: FMTaskBarProps): ReactElement {
  return (
    <div className="fm-task-bar sticky z-30" aria-label="文件管理任务栏">
      <TaskButton label="选择" onClick={onSelect} active={multiSelectMode}>
        <SelectIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="搜索" onClick={onSearch}>
        <SearchIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="排序" onClick={onSort}>
        <SortIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="上传" onClick={onUpload}>
        <UploadIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="打包所选" onClick={onPack}>
        <PackIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="粘贴到此处" onClick={onPaste} disabled={!canPaste} badge={clipboardCount}>
        <PasteIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="压缩所选" onClick={onCompress} disabled={!canCompress}>
        <CompressIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="更多操作" onClick={onMore}>
        <MoreIcon className="h-5 w-5" />
      </TaskButton>
    </div>
  );
}
