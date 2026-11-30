import { useState } from 'react';
import type { DedupeLogEntry } from '../../types/dedupeLog';
import Portal from '../ui/Portal';
import DedupeReportPanel from './DedupeReportPanel';
import LibraryActionsMenu, { type LibraryActionsMenuProps } from './LibraryActionsMenu';

interface FMMoreMenuProps extends LibraryActionsMenuProps {
  /** 重复报告条目来自既有会话态；缺省空数组时菜单不渲染该入口。 */
  dedupeEntries?: DedupeLogEntry[];
  onClearDedupe?: () => void;
}

/**
 * 【v45】「更多操作」菜单宿主：既有检测 / 去重 / 批量后缀 / 导出 / 复制过期 ID / 排序 /
 * 展开折叠 / 清空库入口全部透传 LibraryActionsMenu，按钮与结果文案逐字不改。
 */
export default function FMMoreMenu({
  dedupeEntries = [],
  onClearDedupe,
  ...menuProps
}: FMMoreMenuProps) {
  const [reportOpen, setReportOpen] = useState(false);
  const entries = Array.isArray(dedupeEntries) ? dedupeEntries : [];

  return (
    <>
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
