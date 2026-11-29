/**
 * 【v12/R2b / v13 iOS 实测修复】图片预览弹窗：图片在上、下载/删除在下。
 * v13：用推断 MIME 重建 Blob 后再 createObjectURL（iOS Safari 拒绝空 type 的 blob URL）；
 * 弹窗通过 Portal 渲染到 body，真正相对视口居中。关闭/卸载即释放 objectURL。
 * v26/D：大库/内存紧张时 createObjectURL 可能抛错，就地降级提示，绝不把刚打开的弹窗整棵卸载。
 */
import { useEffect, useState, type ReactElement } from 'react';
import type { FSTreeNode } from '../../types/workspace';
import { rebuildBlobWithMime, resolveBlobMime } from '../../utils/download';
import Portal from '../ui/Portal';

export interface ImagePreviewDialogProps {
  title: string;
  node: FSTreeNode;
  onClose: () => void;
  onDownload: (node: FSTreeNode) => void;
  onDelete: (node: FSTreeNode) => void;
}

/** objectURL 与节点绑定；effect cleanup 统一负责释放，下载另有 1s 延时释放，二者不混用。 */
export default function ImagePreviewDialog({
  title,
  node,
  onClose,
  onDownload,
  onDelete,
}: ImagePreviewDialogProps): ReactElement {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [previewError, setPreviewError] = useState<string>('');

  useEffect(() => {
    const blob = node.data;
    if (!blob) {
      setObjectUrl('');
      setPreviewError('文件数据不可用，请重新上传该模组后再试。');
      return () => undefined;
    }
    try {
      // v13：node.mime（或扩展名推断）才是可信 MIME，原始 blob.type 常为空。
      const mime = resolveBlobMime(node.name, node.mime ?? blob.type);
      const typedBlob = rebuildBlobWithMime(blob, mime);
      const url = URL.createObjectURL(typedBlob);
      setObjectUrl(url);
      setPreviewError('');
      return () => {
        // 只在 objectURL 真正创建成功时释放，避免误 revoke 其它预览的 URL。
        URL.revokeObjectURL(url);
      };
    } catch {
      setObjectUrl('');
      setPreviewError('图片预览不可用，可能是设备内存不足或文件已损坏；请使用下载后查看。');
      return () => undefined;
    }
  }, [node]);

  return (
    <Portal>
      <div className="modal-mask" role="dialog" aria-modal="true" aria-label={`预览图片 ${title}`}>
        <div className="app-card flex max-h-[90dvh] w-full max-w-2xl flex-col p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--app-text)]">{title}</h3>
            <button
              type="button"
              className="secondary-btn text-xs"
              onClick={onClose}
              aria-label="关闭图片预览"
            >
              关闭
            </button>
          </div>

          {/* 预览优先：图片区域在上，可滚动查看大图。 */}
          <div className="modal-scroll mt-3 flex min-h-[12rem] max-h-[55dvh] flex-1 items-center justify-center overflow-auto rounded-xl">
            {objectUrl.length > 0 ? (
              <img
                src={objectUrl}
                alt={title}
                className="max-h-[52dvh] max-w-full object-contain"
                style={{ objectFit: 'contain' }}
              />
            ) : (
              <p
                className="text-xs text-[var(--app-muted)]"
                role={previewError.length > 0 ? 'alert' : undefined}
              >
                {previewError.length > 0 ? previewError : '文件没有可预览的内容。'}
              </p>
            )}
          </div>

          {/* 操作置底：下载 / 删除 / 关闭，触控区不小于 44px。 */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button
              type="button"
              className="primary-btn tap-target min-w-0 text-xs"
              disabled={objectUrl.length === 0}
              onClick={() => onDownload(node)}
              aria-label="下载图片"
            >
              下载
            </button>
            <button
              type="button"
              className="secondary-btn tap-target min-w-0 text-xs"
              onClick={() => onDelete(node)}
              aria-label="删除图片"
            >
              删除
            </button>
            <button
              type="button"
              className="secondary-btn tap-target min-w-0 text-xs"
              onClick={onClose}
              aria-label="关闭预览"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
