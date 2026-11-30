import { useRef, type ChangeEvent, type DragEvent } from 'react';
import { useApp } from '../../hooks/useAppState';
import ProgressBar from './ProgressBar';
import ParseIssuesPanel from './ParseIssuesPanel';
import DedupeReportPanel from './DedupeReportPanel';

export interface UploadZoneProps {
  /** 【v47/T03】父级顶层已常驻报告面板时传 false，避免模态内外双份渲染。默认 true 保持 v31/v6 契约。 */
  showReports?: boolean;
}

/** 统一上传入口：多选取/拖 zip，1 个按 folder-zip、多个按 single-zip 解析；进度与失败明细保持原样。 */
export default function UploadZone({ showReports = true }: UploadZoneProps) {
  const { state, actions } = useApp();
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = state.uploadProgress !== null && state.uploadProgress.phase !== 'done';

  /**
   * zipService.parseModsZip 的两种 mode 只影响 LocalMod.source：
   * 'folder-zip' 适用于一个包含完整 Mods 目录结构的包（groupPath 按包内父目录保留）；
   * 'single-zip' 适用于每个 zip 单独分发一个模组。
   * 因此单个文件走 folder-zip（兼容整包导入），多个文件逐个走 single-zip。
   */
  const uploadFiles = (files: File[]): void => {
    if (busy || files.length === 0) {
      return;
    }
    if (files.length === 1) {
      void actions.uploadFolderZip(files[0]);
      return;
    }
    void actions.uploadSingleZips(files);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    uploadFiles(Array.from(event.dataTransfer.files));
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    uploadFiles(Array.from(event.target.files ?? []));
    event.target.value = '';
  };

  return (
    <section className="app-card p-4" aria-label="上传本地模组">
      <h2 className="text-sm font-semibold text-[var(--app-text)]">上传本地模组</h2>

      <div
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
        className="mt-3 flex flex-col gap-2 rounded-xl border border-dashed p-3"
        style={{ borderColor: 'var(--app-border)' }}
      >
        <button
          type="button"
          className="primary-btn w-full"
          disabled={busy}
          data-testid="upload-primary-btn"
          onClick={() => fileInput.current?.click()}
        >
          导入模组压缩包（可多选）
        </button>
        <p className="text-center text-[11px] leading-snug text-[var(--app-muted)]">
          按 zip 内的 manifest.json 自动识别每个模组；也可把 zip 拖到这里
        </p>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".zip,application/zip"
          className="hidden"
          data-testid="upload-files-input"
          onChange={onChange}
        />
      </div>

      <ProgressBar progress={state.uploadProgress} />
      {/* 【v16/R2-c】失败明细面板：ProgressBar 下方、仅在有失败项时渲染；顶层常驻时由父级统一渲染。 */}
      {showReports && Array.isArray(state.lastParseIssues) && state.lastParseIssues.length > 0 && (
        <ParseIssuesPanel
          issues={state.lastParseIssues}
          onClose={actions.clearParseIssues}
        />
      )}
      {/* 【v44】重复报告：上传区下方、失败面板之后；默认收起，只展示路径不改动库。 */}
      {showReports && Array.isArray(state.dedupeLog) && state.dedupeLog.length > 0 && (
        <DedupeReportPanel
          entries={state.dedupeLog}
          onClose={actions.clearDedupeLog}
        />
      )}
    </section>
  );
}
