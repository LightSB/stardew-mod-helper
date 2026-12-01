import { useState } from 'react';
import { DUPE_KIND_LABELS, type DedupeLogEntry } from '../../types/dedupeLog';

interface DedupeReportPanelProps {
  entries: DedupeLogEntry[];
  onClose: () => void;
  /** 【v52/T04】传值时「展开重复报告」改为打开全屏新页；未传（UploadZone）旧行为逐字不变。 */
  onOpenReport?: () => void;
}

/**
 * 【v44】上传区下方的重复报告面板：复用 ParseIssuesPanel 展开/收起风格，默认收起。
 * 只展示「在哪里重复 + 两侧路径」，绝不提供跳转 / 删除 / 归并入口。
 */
export default function DedupeReportPanel({
  entries,
  onClose,
  onOpenReport,
}: DedupeReportPanelProps): JSX.Element | null {
  const [open, setOpen] = useState<boolean>(false);

  if (!Array.isArray(entries) || entries.length === 0) {
    return null;
  }

  return (
    <div
      className="mt-3 rounded-xl border p-3"
      style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
      aria-label="重复报告"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="tap-target text-left text-xs font-semibold text-[var(--app-text)]"
          aria-label={open ? '折叠重复报告' : '展开重复报告'}
          aria-expanded={open}
          onClick={() => {
            if (onOpenReport !== undefined) {
              onOpenReport();
              return;
            }
            setOpen((previous) => !previous);
          }}
        >
          {open ? '▾' : '▸'} {entries.length} 处重复（查看详情）
        </button>
        <button
          type="button"
          className="secondary-btn text-xs"
          aria-label="关闭重复报告"
          onClick={onClose}
        >
          关闭
        </button>
      </div>

      {open && (
        <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto pr-1" aria-label="重复列表">
          {entries.map((entry, index) => (
            <li
              key={`${entry.batchId}:${index}`}
              className="rounded-lg px-2 py-2 text-[11px] leading-relaxed"
              style={{ backgroundColor: 'var(--app-surface-raised)' }}
            >
              <p className="break-all text-[var(--app-text)]">
                {DUPE_KIND_LABELS[entry.kind] ?? entry.kind}：{entry.hint}
              </p>
              <p className="mt-1 break-all text-[var(--app-muted)]">
                现有路径：{entry.existing.path}
              </p>
              <p className="mt-1 break-all text-[var(--app-muted)]">
                新导入路径：{entry.incoming.path}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
