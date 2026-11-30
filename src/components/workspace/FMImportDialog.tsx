/**
 * 【v47/T03】Filza 式导入模态：Portal 承载 UploadZone（showReports=false），
 * 解析失败 / 重复报告由 FileManagerPage 顶层常驻渲染，关窗后仍可见且无双份。
 * UploadZone 组件本体、data-testid 与文案逐字不动（v31/v6 契约）。
 */
import type { ReactElement } from 'react';
import Portal from '../ui/Portal';
import UploadZone from './UploadZone';

export interface FMImportDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function FMImportDialog({ open, onClose }: FMImportDialogProps): ReactElement | null {
  if (!open) {
    return null;
  }
  return (
    <Portal>
      <div
        className="modal-mask fm-import-modal fixed inset-0 z-50"
        role="dialog"
        aria-modal="true"
        aria-label="导入模组压缩包"
        data-testid="fm-import-dialog"
        onClick={onClose}
      >
        <div
          className="app-card modal-scroll w-full max-w-lg p-4"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--app-text)]">导入模组压缩包</h2>
            <button
              type="button"
              className="secondary-btn tap-target text-xs"
              onClick={onClose}
              aria-label="关闭导入"
            >
              关闭
            </button>
          </div>
          <div className="mt-3">
            <UploadZone showReports={false} />
          </div>
        </div>
      </div>
    </Portal>
  );
}
