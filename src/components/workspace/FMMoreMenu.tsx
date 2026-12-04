import type { ReactElement, ReactNode } from 'react';
import LibraryActionsMenu, { type LibraryActionsMenuProps } from './LibraryActionsMenu';

interface FMMoreMenuProps extends LibraryActionsMenuProps {
  /** 【v47/T01】PWA 自身更新检查入口；与已下线的 N 网模组检测更新无关。 */
  onCheckUpdate?: () => void;
  /** 【v47/T03】关闭浏览 / 添加文件 / 新建文件夹 / 清空勾选。 */
  onCloseBrowse?: () => void;
  canCloseBrowse?: boolean;
  onAddFile?: () => void;
  onAddFolder?: () => void;
  canAddIntoNode?: boolean;
  onClearSelection?: () => void;
  canClearSelection?: boolean;
  /** 【v48/T04】一键全清：清勾选；旧 onClearSelection 保留为兼容回退。 */
  onClearAllSelection?: () => void;
  canClearAllSelection?: boolean;
  selectionCount?: number;
}

/**
 * 「更多操作」纯宿主：文件操作组作为 headerContent 塞进 LibraryActionsMenu 的同一个 Portal 面板；
 * ⋯ 是唯一触发器（external 受控）。
 */
export default function FMMoreMenu({
  onCheckUpdate,
  onCloseBrowse,
  canCloseBrowse = false,
  onAddFile,
  onAddFolder,
  canAddIntoNode = false,
  onClearSelection,
  canClearSelection = false,
  triggerMode = 'self',
  open,
  onOpenChange,
  anchorRef,
  headerContent,
  onClearAllSelection,
  canClearAllSelection = false,
  selectionCount = 0,
  ...menuProps
}: FMMoreMenuProps): ReactElement {
  const clearAllHandler = onClearAllSelection ?? onClearSelection;
  const showClearAll = clearAllHandler !== undefined && (canClearAllSelection || canClearSelection);
  const hasFileActions = onCheckUpdate !== undefined
    || (canCloseBrowse && onCloseBrowse !== undefined)
    || (canAddIntoNode && (onAddFile !== undefined || onAddFolder !== undefined))
    || showClearAll;

  const runFileAction = (handler: () => void): void => {
    onOpenChange?.(false);
    handler();
  };

  const fileButton = (label: string, handler: () => void): ReactElement => (
    <button
      type="button"
      role="menuitem"
      className="tap-target flex w-full items-center truncate rounded-xl px-1.5 py-1 text-left text-xs text-[var(--app-text)]"
      onClick={() => runFileAction(handler)}
      aria-label={label}
    >
      {label}
    </button>
  );

  const totalCount = typeof selectionCount === 'number' && Number.isFinite(selectionCount)
    ? Math.max(0, Math.floor(selectionCount))
    : 0;

  const fileActions: ReactNode = hasFileActions ? (
    <div role="group" aria-label="文件操作" className="pb-1">
      {onCheckUpdate && fileButton('检查更新', onCheckUpdate)}
      {canCloseBrowse && onCloseBrowse && fileButton('关闭浏览', onCloseBrowse)}
      {canAddIntoNode && onAddFile && fileButton('添加文件', onAddFile)}
      {canAddIntoNode && onAddFolder && fileButton('新建文件夹', onAddFolder)}
      {showClearAll && fileButton('清空全部勾选', clearAllHandler as () => void)}
      {totalCount > 0 && (
        <p className="truncate px-1.5 py-1 text-[11px] text-[var(--app-muted)]" aria-label="统一勾选计数">
          已选 {totalCount} 项
        </p>
      )}
    </div>
  ) : null;

  const mergedHeader: ReactNode = headerContent !== undefined || fileActions !== null
    ? <>{headerContent}{fileActions}</>
    : undefined;

  return (
    <LibraryActionsMenu
      {...menuProps}
      triggerMode={triggerMode}
      open={open}
      onOpenChange={onOpenChange}
      anchorRef={anchorRef}
      headerContent={mergedHeader}
    />
  );
}
