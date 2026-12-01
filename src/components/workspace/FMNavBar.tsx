/**
 * 【v46】Filza 式顶部导航栏：第二行 sticky，位于 StatusBar 之下。
 * 左：‹ 上级目录名（返回父目录，手势兜底双通道）；中：当前目录名；右：编辑 / 更多。
 * 只做事件转发，不含任何数据层逻辑；StatusBar 本体零改动。
 */
import type { ReactElement, RefObject } from 'react';
import { BackIcon, MoreIcon, SelectIcon } from './FMIcons';

export interface FMNavBarProps {
  /** pathDisplayNames(path, mods) 的结果；末项即当前目录名。 */
  crumbNames: string[];
  /** 当前目录名（虚拟根时给「全部文件」）。 */
  currentName: string;
  /** 父目录名；虚拟根时为空串（返回按钮禁用）。 */
  parentName: string;
  canGoUp: boolean;
  editActive: boolean;
  onBack: () => void;
  onToggleEdit: () => void;
  onMore: () => void;
  /** 【v48/T02】⋯ 是 FM 页面「更多操作」的唯一触发器；缺省 false 保持旧纯转发用法。 */
  moreOpen?: boolean;
  moreButtonRef?: RefObject<HTMLButtonElement>;
}

export default function FMNavBar({
  crumbNames,
  currentName,
  parentName,
  canGoUp,
  editActive,
  onBack,
  onToggleEdit,
  onMore,
  moreOpen = false,
  moreButtonRef,
}: FMNavBarProps): ReactElement {
  // crumbNames 仅用于无障碍文本，避免调用方漏传 currentName 时完全失去路径上下文。
  const depth = Array.isArray(crumbNames) ? crumbNames.length : 0;
  return (
    <nav className="fm-nav-bar sticky top-[calc(64px+env(safe-area-inset-top))] z-30" aria-label="文件浏览导航栏">
      <button
        type="button"
        className="fm-nav-back tap-target flex min-w-0 shrink-0 items-center gap-0.5 rounded-lg px-1.5 text-xs text-brand-600 disabled:opacity-40"
        onClick={onBack}
        disabled={!canGoUp}
        aria-label="返回上级目录"
        title={canGoUp ? `返回 ${parentName}` : '已在全部文件'}
      >
        <BackIcon className="h-4 w-4 shrink-0" />
        <span className="max-w-[8rem] truncate">{canGoUp ? parentName : '全部文件'}</span>
      </button>
      <span
        className="fm-nav-title min-w-0 flex-1 truncate px-1 text-center text-[13px] font-semibold text-[var(--app-text)]"
        aria-label={`当前目录 ${currentName}`}
        title={`当前目录：${currentName}（第 ${depth} 级）`}
      >
        {currentName}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          className={`fm-nav-edit tap-target flex h-10 w-10 items-center justify-center rounded-lg ${
            editActive ? 'bg-brand-500/15 text-brand-600' : 'text-[var(--app-muted)]'
          }`}
          onClick={onToggleEdit}
          aria-label={editActive ? '完成选择' : '选择'}
          aria-pressed={editActive}
        >
          <SelectIcon className="h-5 w-5" />
        </button>
        <button
          ref={moreButtonRef}
          type="button"
          className="fm-nav-more tap-target flex h-10 w-10 items-center justify-center rounded-lg text-[var(--app-muted)]"
          onClick={onMore}
          aria-label="更多操作"
          aria-expanded={moreOpen}
          aria-haspopup="menu"
          aria-controls="fm-more-panel"
        >
          <MoreIcon className="h-5 w-5" />
        </button>
      </div>
    </nav>
  );
}
