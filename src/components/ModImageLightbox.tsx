import { buildImageFilename, downloadImageByUrl } from '../utils/download';

interface ModImageLightboxProps {
  imageUrl: string;
  alt: string;
  onClose: () => void;
  /** 可选：保存使用的文件名；缺省时由 alt 派生。 */
  filename?: string;
}

/** 【v7 需求5】全屏预览：点遮罩/关闭按钮退出，底部保存到相册（仅存图语义提示）。 */
export default function ModImageLightbox({
  imageUrl,
  alt,
  onClose,
  filename,
}: ModImageLightboxProps) {
  const handleSave = (): void => {
    void downloadImageByUrl(imageUrl, filename ?? buildImageFilename(alt, 1));
  };

  return (
    <div
      className="modal-mask flex-col gap-3"
      role="dialog"
      aria-modal="true"
      aria-label={`全屏预览 ${alt}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <button
        type="button"
        className="tap-target absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-lg text-white"
        onClick={onClose}
        aria-label="关闭图片预览"
      >
        x
      </button>
      <img
        src={imageUrl}
        alt={alt}
        className="max-h-[80vh] max-w-full rounded-xl object-contain"
      />
      <div className="flex w-full max-w-md flex-col items-center gap-2">
        <button
          type="button"
          className="primary-btn w-full text-xs"
          onClick={handleSave}
          aria-label="保存图片到相册或下载"
        >
          保存到相册 / 下载
        </button>
        <p className="text-center text-[11px] leading-relaxed text-white/85">
          iPhone 上可长按图片选「存储到照片」
        </p>
      </div>
    </div>
  );
}
