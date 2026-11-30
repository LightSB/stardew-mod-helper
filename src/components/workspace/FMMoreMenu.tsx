import { useState } from 'react';
import type { DedupeLogEntry } from '../../types/dedupeLog';
import Portal from '../ui/Portal';
import DedupeReportPanel from './DedupeReportPanel';
import LibraryActionsMenu, { type LibraryActionsMenuProps } from './LibraryActionsMenu';

interface FMMoreMenuProps extends LibraryActionsMenuProps {
  /** 重复报告条目来自既有会话态；缺省空数组时菜单不渲染该入口。 */
  dedupeEntries?: DedupeLogEntry[];
  onClearDedupe?: () => void;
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
}

/**
 * 【v47】「更多操作」菜单宿主：既有检测 / 去重 / 批量后缀 / 导出 / 复制过期 ID / 排序 /
 * 展开折叠 / 清空库入口全部透传 LibraryActionsMenu，按钮与结果文案逐字不改；
 * 新增 Filza 文件入口与「检查更新」按条件渲染，未传回调时 DOM 契约零变化。
 */
export default function FMMoreMenu({
  dedupeEntries = [],
  onClearDedupe,
  onCheckUpdate,
  onCloseBrowse,
  canCloseBrowse = false,
  onAddFile,
  onAddFolder,
  canAddIntoNode = false,
  onClearSelection,
  canClearSelection = false,
  ...menuProps
}: FMMoreMenuProps) {
  const [reportOpen, setReportOpen] = useState(false);
  const entries = Array.isArray(dedupeEntries) ? dedupeEntries : [];
  const hasFileActions = onCheckUpdate !== undefined
    || (canCloseBrowse && onCloseBrowse !== undefined)
    || (canAddIntoNode && (onAddFile !== undefined || onAddFolder !== undefined))
    || (canClearSelection && onClearSelection !== undefined);

  return (
    <>
      {hasFileActions && (
        <div className="app-card p-2" role="group" aria-label="文件操作">
          {onCheckUpdate && (
            <button
              type="button"
              role="menuitem"
              className="tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-[var(--app-text)]"
              onClick={onCheckUpdate}
              aria-label="检查更新"
            >
              检查更新
            </button>
          )}
          {canCloseBrowse && onCloseBrowse && (
            <button
              type="button"
              role="menuitem"
              className="tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-[var(--app-text)]"
              onClick={onCloseBrowse}
              aria-label="关闭浏览"
            >
              关闭浏览
            </button>
          )}
          {canAddIntoNode && onAddFile && (
            <button
              type="button"
              role="menuitem"
              className="tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-[var(--app-text)]"
              onClick={onAddFile}
              aria-label="添加文件"
            >
              添加文件
            </button>
          )}
          {canAddIntoNode && onAddFolder && (
            <button
              type="button"
              role="menuitem"
              className="tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-[var(--app-text)]"
              onClick={onAddFolder}
              aria-label="新建文件夹"
            >
              新建文件夹
            </button>
          )}
          {canClearSelection && onClearSelection && (
            <button
              type="button"
              role="menuitem"
              className="tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-xs text-[var(--app-text)]"
              onClick={onClearSelection}
              aria-label="清空勾选"
            >
              清空勾选
            </button>
          )}
        </div>
      )}
      <LibraryActionsMenu
        {...menuProps}
        dedupeCount={entries.length}
        onShowDedupe={onClearDedupe ? () => setReportOpen(true) : undefined}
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
