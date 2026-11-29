/**
 * 【v10 需求B】多结果中文汉化候选弹窗。
 * 复用 .modal-mask / .app-card 浅色田园风；tap-target ≥44px；点遮罩或 Esc 关闭。
 */
import { useEffect } from 'react';
import { apiPath } from '../config';
import type { GraphqlSearchModNode } from '../types/nexus';

interface ChineseTranslationPickerProps {
  items: GraphqlSearchModNode[];
  onClose: () => void;
}

/** 日期兜底：取 ISO 前 10 位；非法值显示破折号，不引入任何日期依赖。 */
function formatUpdatedAt(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length < 10) {
    return '—';
  }
  const datePart = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : '—';
}

export default function ChineseTranslationPicker({
  items,
  onClose,
}: ChineseTranslationPickerProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const safeItems = Array.isArray(items) ? items : [];

  return (
    <div
      className="modal-mask"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="中文汉化模组"
        className="app-card w-full max-w-md p-4"
      >
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 text-sm font-semibold text-[var(--app-text)]">
            中文汉化模组 · {safeItems.length} 个结果
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭汉化选择"
            className="tap-target shrink-0 rounded-lg px-2 text-[11px] text-[var(--app-muted)]"
          >
            关闭
          </button>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-[var(--app-muted)]">
          选择一项将在 N 网新标签页打开对应模组页面。
        </p>
        <ul className="modal-scroll mt-3 space-y-2 rounded-xl px-1 py-1">
          {safeItems.map((item) => {
            const modId = Number(item?.modId);
            return (
              <li key={String(item?.modId)}>
                <button
                  type="button"
                  className="tap-target flex w-full flex-col items-start gap-1 rounded-xl border px-3 py-2 text-left"
                  style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
                  onClick={() => {
                    window.open(apiPath.modPage(modId), '_blank', 'noopener');
                    onClose();
                  }}
                >
                  <span className="min-w-0 w-full break-all text-xs font-semibold text-[var(--app-text)]">
                    {item?.name}
                  </span>
                  <span className="text-[11px] leading-relaxed text-[var(--app-muted)]">
                    ID {item?.modId} · 更新于 {formatUpdatedAt(item?.updatedAt || item?.createdAt)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
