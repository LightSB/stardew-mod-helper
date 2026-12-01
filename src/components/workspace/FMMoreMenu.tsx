import { useState, type ReactElement, type ReactNode } from 'react';
import type { DedupeLogEntry } from '../../types/dedupeLog';
import Portal from '../ui/Portal';
import DedupeReportPanel from './DedupeReportPanel';
import LibraryActionsMenu, { type LibraryActionsMenuProps } from './LibraryActionsMenu';

interface FMMoreMenuProps extends LibraryActionsMenuProps {
  /** 重复报告条目来自既有会话态；缺省空数组时菜单不渲染该入口。 */
  dedupeEntries?: DedupeLogEntry[];
  onClearDedupe?: () => void;
  /** 【v52/T04】传值时委托 FM 全屏新页；未传时保留旧 Portal 小弹窗（独立使用场景）。 */
  onOpenReportPage?: () => void;
  /** 【v47/T01】检查更新兜底入口：父级派发真实检查事件并给出 toast。 */
  onCheckUpdate?: () => void;
  /** 【v47/T03】旧列表按钮归位：关闭浏览 / 添加文件 / 新建文件夹 / 清空勾选。 */
  onCloseBrowse?: () => void;
  canCloseBrowse?: boolean;
  onAddFile?: () => void;
  onAddFolder?: () => void;
  canAddIntoNode?: boolean;
  onClearSelection?: () => void;
  canClearSelection?: boolean;
  /** 【v48/T04】一键全清：清四字段；旧 onClearSelection 保留为兼容回退。 */
  onClearAllSelection?: () => void;
  canClearAllSelection?: boolean;
  /** 【v48/T04】统一计数与待更新单列，展示在面板副标题。 */
  selectionCount?: number;
  updateCount?: number;
}

/**
 * 【v48/T02】「更多操作」纯宿主：不再渲染常驻 app-card 文件操作横条，
 * 文件操作组作为 headerContent 塞进 LibraryActionsMenu 的同一个 Portal 面板；
 * ⋯ 是唯一触发器（external 受控），dedupe 详情仍为独立 Portal 弹窗。
 * 既有可选 props 全部保留，未传时 DOM 契约零变化。
 */
export default function FMMoreMenu({
  dedupeEntries = [],
  onClearDedupe,
  onOpenReportPage,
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
  checkAllBusy = false,
  checkAllSubtitle,
  onClearAllSelection,
  canClearAllSelection = false,
  selectionCount = 0,
  updateCount = 0,
  ...menuProps
}: FMMoreMenuProps): ReactElement {
  const [reportOpen, setReportOpen] = useState(false);
  const entries = Array.isArray(dedupeEntries) ? dedupeEntries : [];
  const clearAllHandler = onClearAllSelection ?? onClearSelection;
  const showClearAll = clearAllHandler !== undefined && (canClearAllSelection || canClearSelection);
  const hasFileActions = onCheckUpdate !== undefined
    || (canCloseBrowse && onCloseBrowse !== undefined)
    || (canAddIntoNode && (onAddFile !== undefined || onAddFolder !== undefined))
    || showClearAll;

  /** 面板内点击都先收口关闭，再执行父级回调；self 模式无外部控制时不写任何状态。 */
  const runFileAction = (handler: () => void): void => {
    onOpenChange?.(false);
    handler();
  };

  const fileButton = (label: string, handler: () => void): ReactElement => (
    <button
      type="button"
      role="menuitem"
      className="tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-[var(--app-text)]"
      onClick={() => runFileAction(handler)}
      aria-label={label}
    >
      {label}
    </button>
  );

  const totalCount = typeof selectionCount === 'number' && Number.isFinite(selectionCount)
    ? Math.max(0, Math.floor(selectionCount))
    : 0;
  const pendingCount = typeof updateCount === 'number' && Number.isFinite(updateCount)
    ? Math.max(0, Math.floor(updateCount))
    : 0;

  const fileActions: ReactNode = hasFileActions ? (
    <div role="group" aria-label="文件操作" className="pb-1">
      {onCheckUpdate && fileButton('检查更新', onCheckUpdate)}
      {canCloseBrowse && onCloseBrowse && fileButton('关闭浏览', onCloseBrowse)}
      {canAddIntoNode && onAddFile && fileButton('添加文件', onAddFile)}
      {canAddIntoNode && onAddFolder && fileButton('新建文件夹', onAddFolder)}
      {showClearAll && fileButton('清空全部勾选', clearAllHandler as () => void)}
      {(totalCount > 0 || pendingCount > 0) && (
        <p className="px-3 py-1 text-[11px] text-[var(--app-muted)]" aria-label="统一勾选计数">
          已选 {totalCount} 项{pendingCount > 0 ? ` · 待更新 ${pendingCount}` : ''}
        </p>
      )}
    </div>
  ) : null;

  const mergedHeader: ReactNode = headerContent !== undefined || fileActions !== null
    ? <>{headerContent}{fileActions}</>
    : undefined;

  return (
    <>
      <LibraryActionsMenu
        {...menuProps}
        triggerMode={triggerMode}
        open={open}
        onOpenChange={onOpenChange}
        anchorRef={anchorRef}
        headerContent={mergedHeader}
        checkAllBusy={checkAllBusy}
        checkAllSubtitle={checkAllSubtitle}
        dedupeCount={entries.length}
        onShowDedupe={onClearDedupe ? () => {
          if (onOpenReportPage !== undefined) {
            onOpenReportPage();
          } else {
            setReportOpen(true);
          }
        } : undefined}
      />
      {reportOpen && (
        <Portal>
          <div className="modal-mask" role="dialog" aria-modal="true" aria-label="重复报告详情">
            <div className="app-card w-full max-w-md p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--app-text)]">重复报告</h3>
                <button
                  type="button"
                  className="secondary-btn text-xs"
                  onClick={() => setReportOpen(false)}
                >
                  关闭
                </button>
              </div>
              <div className="modal-scroll mt-3">
                <DedupeReportPanel
                  entries={entries}
                  onClose={() => {
                    setReportOpen(false);
                    onClearDedupe?.();
                  }}
                />
              </div>
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
