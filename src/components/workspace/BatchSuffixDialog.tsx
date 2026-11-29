/** 【v12/R4b / v13 / v14】批量追加名称后缀弹窗：N/M 预览、空值校验、二次确认、实时改名预览。
 * v13：Portal 到 body 保证 viewport 正中可见；文案明确改的是 manifest.json 里的 Name。
 * v14：说明改大白话并按 scope 措辞，新增实时预览示例区（输入框下方、统计上方）。
 */
import { useState, type ReactElement } from 'react';
import type { BatchSuffixSummary, LocalMod } from '../../types/workspace';
import Portal from '../ui/Portal';

export interface BatchSuffixDialogProps {
  mods: LocalMod[];
  total: number;
  onCancel: () => void;
  onConfirm: (suffix: string) => Promise<BatchSuffixSummary>;
  /** 【v14】作用范围：all=全部模组，selected=已勾选模组。旧调用方缺省按 all 处理。 */
  scope: 'all' | 'selected';
  /** 【v14】作用范围内第一个模组的当前名称，仅用于实时预览示例。 */
  sampleName?: string;
}

/** 无可用模组名时的固定示例，保证预览区始终有可读性。 */
const FALLBACK_SAMPLE = '[AT] Junimo Sprinklers';

export default function BatchSuffixDialog({
  mods,
  total,
  onCancel,
  onConfirm,
  scope = 'all',
  sampleName,
}: BatchSuffixDialogProps): ReactElement {
  const [suffix, setSuffix] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const trimmed = suffix.trim();
  const skipped = trimmed.length === 0
    ? 0
    : mods.filter((mod) => String(mod.name ?? '').trim().endsWith(trimmed)).length;

  const scopeShort = scope === 'selected' ? `已勾选的 ${total} 个` : `全部 ${total} 个`;
  const previewSource = String(sampleName ?? '').trim() || FALLBACK_SAMPLE;

  const handleConfirm = async (): Promise<void> => {
    if (busy) {
      return;
    }
    if (trimmed.length === 0) {
      setError('请输入后缀文本');
      return;
    }
    const message = `确定要给${scopeShort}模组加上后缀「${trimmed}」吗？只会改模组显示名称（manifest.json 中的名称），预计跳过 ${skipped} 个；不会动模组里的其他内容。`;
    if (!window.confirm(message)) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm(trimmed);
      onCancel();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '批量追加失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Portal>
      <div className="modal-mask" role="dialog" aria-modal="true" aria-label="批量追加名称后缀">
        <div className="app-card w-full max-w-md p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--app-text)]">
              批量追加名称后缀
            </h3>
            <button
              type="button"
              className="secondary-btn text-xs"
              onClick={onCancel}
              aria-label="取消批量追加后缀"
            >
              取消
            </button>
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
            在{scopeShort}模组名字后面加上一段文字。比如输入「汉化版」，模组「{previewSource}」就会变成「{previewSource} 汉化版」。只会改模组显示名称（manifest.json 中的 Name），不会动模组里的其他内容。输入的首尾空白会自动去除。
          </p>

          <input
            type="text"
            className="mt-3 w-full rounded-xl border px-3 py-2 text-xs text-[var(--app-text)]"
            style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)', userSelect: 'text' }}
            placeholder="例如：汉化版"
            value={suffix}
            disabled={busy}
            onChange={(event) => {
              setSuffix(event.target.value);
              setError('');
            }}
            aria-label="后缀文本"
            data-testid="batch-suffix-input"
          />

          {/* 【v14】实时预览：输入为空给占位提示，输入后原名 → 新名对比。 */}
          <div
            className="mt-2 rounded-xl px-3 py-2"
            style={{ backgroundColor: 'var(--app-surface)' }}
            data-testid="batch-suffix-preview"
          >
            {trimmed.length === 0 ? (
              <span className="text-[11px] text-[var(--app-muted)]">
                输入文字后，这里会显示改名后的效果
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <span className="text-[var(--app-muted)]">{previewSource}</span>
                <span aria-hidden="true" className="font-semibold text-brand-500">→</span>
                <span className="font-semibold text-brand-600">{previewSource} {trimmed}</span>
              </div>
            )}
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]" role="status">
            {trimmed.length === 0
              ? `${scopeShort}模组`
              : `${scopeShort}：预计更新 ${total - skipped} 个，预计跳过 ${skipped} 个`}
          </p>

          {error.length > 0 && (
            <p className="mt-2 text-[11px] text-[var(--app-error, #dc2626)]" role="alert">{error}</p>
          )}

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="primary-btn tap-target min-w-0 flex-1 text-xs"
              disabled={busy}
              onClick={() => void handleConfirm()}
              aria-label="确认批量追加后缀"
            >
              {busy ? '处理中…' : '确认'}
            </button>
            <button
              type="button"
              className="secondary-btn tap-target min-w-0 flex-1 text-xs"
              disabled={busy}
              onClick={onCancel}
            >
              取消
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
