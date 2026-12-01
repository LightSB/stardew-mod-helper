/**
 * 【v53/T02】缓存清理对话框：先扫描预览、再确认、单事务清理。
 * iOS 15.4 安全：Portal + fixed inset-0 z-[60] + transform/transition，
 * 不用 <dialog> / Popover API / :has()；清理结果纯会话态，绝不持久化。
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useToast } from '../../hooks/useToast';
import { formatError } from '../../utils/errors';
import { formatFileSize } from '../../utils/format';
import type { CacheCleanResult, CacheScanResult } from '../../types/cacheCleanup';
import Portal from '../ui/Portal';

type CacheCleanupPhase = 'scanning' | 'preview' | 'cleaning' | 'done' | 'error';

export interface CacheCleanupDialogProps {
  onScanCache: () => Promise<CacheScanResult>;
  onCleanCache: () => Promise<CacheCleanResult>;
  onClose: () => void;
}

/** 仅当 estimate 给出正向差值时承诺 MB；否则统一口径「以系统显示为准」。 */
function releaseText(result: CacheCleanResult): string {
  return typeof result.reclaimedBytes === 'number' && result.reclaimedBytes > 0
    ? `约 ${formatFileSize(result.reclaimedBytes / 1024)}`
    : '以系统显示为准';
}

export default function CacheCleanupDialog({
  onScanCache,
  onCleanCache,
  onClose,
}: CacheCleanupDialogProps): ReactElement {
  const { pushToast } = useToast();
  const [phase, setPhase] = useState<CacheCleanupPhase>('scanning');
  const [scan, setScan] = useState<CacheScanResult | null>(null);
  const [result, setResult] = useState<CacheCleanResult | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const scannedRef = useRef(false);

  const runScan = useCallback(async (): Promise<void> => {
    setPhase('scanning');
    setErrorMessage('');
    try {
      const next = await onScanCache();
      setScan(next);
      setPhase('preview');
    } catch (error) {
      setErrorMessage(formatError(error));
      setPhase('error');
    }
  }, [onScanCache]);

  // 首次挂载自动扫描；ref 防止 StrictMode / 重渲染造成重复扫描。
  useEffect(() => {
    if (scannedRef.current) {
      return;
    }
    scannedRef.current = true;
    void runScan();
  }, [runScan]);

  const handleConfirm = useCallback(async (): Promise<void> => {
    setPhase('cleaning');
    setErrorMessage('');
    try {
      const next = await onCleanCache();
      if (!next.ok) {
        setErrorMessage('清理未完成，本地模组库未做任何更改，请重试。');
        setPhase('error');
        return;
      }
      setResult(next);
      setPhase('done');
      pushToast(`回收 ${next.dropped} 条残留，重建 ${next.kept} 个模组`, 'success');
    } catch (error) {
      setErrorMessage(formatError(error));
      setPhase('error');
    }
  }, [onCleanCache, pushToast]);

  return (
    <Portal>
      <div
        className="modal-mask fixed inset-0 z-[60] flex items-center justify-center px-4 py-6"
        role="dialog"
        aria-modal="true"
        aria-label="清理缓存"
        data-testid="cache-cleanup-dialog"
      >
        <div className="app-card w-full max-w-md p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--app-text)]">清理缓存</h3>
            <button
              type="button"
              className="secondary-btn text-xs"
              aria-label="关闭清理缓存"
              onClick={onClose}
            >
              关闭
            </button>
          </div>

          {phase === 'scanning' && (
            <p className="mt-3 text-xs leading-relaxed text-[var(--app-muted)]" role="status">
              正在扫描本地缓存…
            </p>
          )}

          {phase === 'preview' && scan && (
            <>
              <p className="mt-3 text-xs leading-relaxed text-[var(--app-text)]" role="status">
                残留 {scan.orphanIds.length} 条 · 当前库 {scan.stateCount} 个模组 · 当前占用{' '}
                {typeof scan.usageBytes === 'number' ? formatFileSize(scan.usageBytes / 1024) : '以系统显示为准'}
              </p>
              {!scan.canProceed && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--app-error, #dc2626)]" role="alert">
                  {scan.blockReason ?? '当前无法清理，请刷新后重试'}
                </p>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
                清理期间会读取全部模组，内存占用约翻倍。请保持 App 在前台，不要切换应用。当前库内的模组不会删除。
              </p>
              <div className="mt-4 flex gap-2">
                <button type="button" className="secondary-btn flex-1 text-xs" aria-label="取消" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="primary-btn flex-1 text-xs"
                  aria-label="开始清理"
                  disabled={!scan.canProceed || scan.missingIds.length > 0}
                  onClick={() => void handleConfirm()}
                >
                  开始清理
                </button>
              </div>
            </>
          )}

          {phase === 'cleaning' && (
            <p className="mt-3 text-xs leading-relaxed text-[var(--app-muted)]" role="status">
              正在清理缓存，请保持 App 在前台，不要切换应用…
            </p>
          )}

          {phase === 'done' && result && (
            <>
              <p className="mt-3 text-xs leading-relaxed text-[var(--app-text)]" role="status">
                回收 {result.dropped} 条残留，重建 {result.kept} 个模组
              </p>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
                释放空间：{releaseText(result)}。空闲空间已可供后续写入复用，系统显示以实际回收为准。
              </p>
              <div className="mt-4 flex gap-2">
                <button type="button" className="primary-btn flex-1 text-xs" onClick={onClose}>
                  完成
                </button>
              </div>
            </>
          )}

          {phase === 'error' && (
            <>
              <p className="mt-3 text-xs leading-relaxed text-[var(--app-error, #dc2626)]" role="alert">
                {errorMessage || '清理失败，请稍后重试'}
              </p>
              <div className="mt-4 flex gap-2">
                <button type="button" className="secondary-btn flex-1 text-xs" onClick={onClose}>
                  关闭
                </button>
                <button type="button" className="primary-btn flex-1 text-xs" aria-label="重试" onClick={() => void handleConfirm()}>
                  重试
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Portal>
  );
}
