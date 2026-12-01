/**
 * 【v52/T04】全屏记事本式重复报告浏览页。
 *
 * iOS 15.4 兼容：Portal + fixed inset-0 + z-[60]；不用 <dialog> / Popover API / :has()。
 * 只读 state.dedupeLog；按 batchId 分组、全局序号、路径分行 break-all；内容区 flex-1 独立滚动（v54 去 45vh 限高，真全屏）。
 * 语义三分：本页「返回」只关页；本页「清空报告」清日志并关页；常驻卡「关闭」仍清日志。
 */
import { useEffect, type ReactElement } from 'react';
import { DUPE_KIND_LABELS, type DedupeLogEntry } from '../../types/dedupeLog';
import { formatDate } from '../../utils/format';
import Portal from '../ui/Portal';

interface DedupeReportPageProps {
  entries: DedupeLogEntry[];
  /** 仅关闭页面，不清空日志。 */
  onClose: () => void;
  /** 清空日志并关闭页面；未传时不渲染「清空报告」。 */
  onClearDedupe?: () => void;
}

interface ReportGroup {
  batchId: string;
  items: DedupeLogEntry[];
}

/** 按 batchId 分组（保留首次出现顺序）；纯函数，不排序、不改入参。 */
function groupByBatch(entries: DedupeLogEntry[]): ReportGroup[] {
  const groups = new Map<string, DedupeLogEntry[]>();
  const order: string[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const batchId = typeof entry.batchId === 'string' && entry.batchId.length > 0
      ? entry.batchId
      : '';
    const existing = groups.get(batchId);
    if (existing) {
      existing.push(entry);
    } else {
      groups.set(batchId, [entry]);
      order.push(batchId);
    }
  }
  return order.map((batchId) => ({ batchId, items: groups.get(batchId) ?? [] }));
}

export default function DedupeReportPage({
  entries,
  onClose,
  onClearDedupe,
}: DedupeReportPageProps): ReactElement {
  const groups = groupByBatch(entries);
  const total = Array.isArray(entries) ? entries.length : 0;

  // 打开时锁背景滚动；Escape 与遮罩点击都只关页，绝不触碰 dedupeLog。
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  let serial = 0;

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[60] flex h-[100dvh] flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="重复报告浏览"
        style={{
          backgroundColor: 'var(--app-surface)',
          color: 'var(--app-text)',
          // 【v54/T04】真全屏 + iOS safe-area；与编辑器同款 inline 写法，不用 :has()/Popover。
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
          paddingLeft: 'env(safe-area-inset-left)',
          paddingRight: 'env(safe-area-inset-right)',
        }}
      >
        <header
          className="shrink-0 border-b px-4 py-3"
          style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface-raised)' }}
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
            <h1 className="text-sm font-semibold">重复报告</h1>
            <span className="text-[11px] text-[var(--app-muted)]" aria-label="重复报告总数">
              共 {total} 处
            </span>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                className="secondary-btn text-xs"
                aria-label="关闭重复报告页面"
                onClick={onClose}
              >
                返回
              </button>
              {onClearDedupe !== undefined && (
                <button
                  type="button"
                  className="secondary-btn text-xs"
                  aria-label="清空重复报告"
                  onClick={() => {
                    onClearDedupe();
                    onClose();
                  }}
                >
                  清空报告
                </button>
              )}
            </div>
          </div>
        </header>

        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
            }
          }}
        >
          <div className="mx-auto max-w-3xl space-y-5 leading-relaxed">
            {groups.length === 0 && (
              <p className="text-xs text-[var(--app-muted)]">暂无重复报告</p>
            )}
            {groups.map((group) => (
              <section key={group.batchId || '@empty'} className="space-y-2">
                <h2
                  className="text-xs font-semibold text-[var(--app-muted)]"
                  aria-label={`重复报告批次 ${group.batchId || '未分组'}`}
                >
                  批次 {group.batchId || '未分组'} · {group.items.length} 处
                </h2>
                <ol className="space-y-3">
                  {group.items.map((entry, index) => {
                    serial += 1;
                    const kindLabel = DUPE_KIND_LABELS[entry.kind] ?? entry.kind;
                    return (
                      <li
                        key={`${group.batchId}:${index}`}
                        className="rounded-xl border p-3"
                        style={{
                          borderColor: 'var(--app-border)',
                          backgroundColor: 'var(--app-surface-raised)',
                        }}
                      >
                        <p className="text-xs font-semibold">
                          {serial}. {kindLabel} · {formatDate(entry.timestamp)}
                        </p>
                        <p className="mt-1 break-all text-[11px] text-[var(--app-muted)]">
                          {entry.hint}
                        </p>
                        <p className="mt-2 break-all font-mono text-[11px] text-[var(--app-text)]">
                          现有路径：{entry.existing?.path}
                        </p>
                        <p className="mt-1 break-all font-mono text-[11px] text-[var(--app-text)]">
                          新导入路径：{entry.incoming?.path}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        </div>
      </div>
    </Portal>
  );
}
