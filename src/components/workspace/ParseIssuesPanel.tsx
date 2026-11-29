import { useState } from 'react';
import type { SkippedItem } from '../../types/workspace';

interface ParseIssuesPanelProps {
  issues: SkippedItem[];
  onClose: () => void;
}

/**
 * 【v16/R2-c】上传区内的持久解析失败明细面板（非 toast）。
 * 默认展开（Q2）；折叠仅收起视觉、不清数据；关闭调 onClose 清 lastParseIssues。
 * 逐条列「模组文件夹路径 / 文件路径 / 失败原因」；不设上限、面板内滚动（Q3）。
 */
export default function ParseIssuesPanel({
  issues,
  onClose,
}: ParseIssuesPanelProps): JSX.Element | null {
  const [open, setOpen] = useState<boolean>(true);

  if (!Array.isArray(issues) || issues.length === 0) {
    return null;
  }

  return (
    <div
      className="mt-3 rounded-xl border p-3"
      style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
      aria-label="解析失败明细"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="tap-target text-left text-xs font-semibold text-[var(--app-text)]"
          aria-label={open ? '折叠解析失败明细' : '展开解析失败明细'}
          onClick={() => setOpen((previous) => !previous)}
        >
          {open ? '▾' : '▸'} {issues.length} 个文件无法解析（点击查看）
        </button>
        <button
          type="button"
          className="secondary-btn text-xs"
          aria-label="关闭解析失败明细"
          onClick={onClose}
        >
          关闭
        </button>
      </div>

      {open && (
        <ul
          className="mt-2 max-h-56 space-y-2 overflow-y-auto pr-1"
          aria-label="解析失败列表"
        >
          {issues.map((issue, index) => {
            // 【v18/R2-c】详情可选：无 issueDetail 时下面三行完全不渲染，旧数据 DOM 零变化。
            const detail = issue.issueDetail;
            return (
              <li
                key={`${issue.name}:${index}`}
                className="rounded-lg px-2 py-2 text-[11px] leading-relaxed"
                style={{ backgroundColor: 'var(--app-surface-raised)' }}
              >
                <p className="break-all text-[var(--app-muted)]">
                  模组文件夹路径：{issue.folderPath || '—'}
                </p>
                <p className="mt-1 break-all text-[var(--app-muted)]">
                  文件路径：{issue.path || issue.name}
                </p>
                <p className="mt-1 break-all text-[var(--app-text)]">
                  失败原因：{issue.reason}
                </p>
                {detail?.line !== undefined && detail.column !== undefined && (
                  <p className="mt-1 break-all font-mono text-[var(--app-muted)]">
                    第 {detail.line} 行 第 {detail.column} 列
                  </p>
                )}
                {detail?.excerpt !== undefined && (
                  <p className="mt-1 break-all font-mono text-[var(--app-muted)]">
                    出错片段：{detail.excerpt}
                  </p>
                )}
                {detail !== undefined && (
                  <p className="mt-1 break-all text-[var(--app-text)]">
                    问题：{detail.hint}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
