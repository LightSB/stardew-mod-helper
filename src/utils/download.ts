import { guessMime } from './fsTree';

/** 用临时 <a> 触发浏览器下载；跨域直链由浏览器按自身策略处理。 */
export function triggerBrowserDownload(url: string, filename?: string): void {
  if (typeof url !== 'string' || url.length === 0) {
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = typeof filename === 'string' ? filename : '';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** 【v7 需求5】按模组名 + 页码生成图片保存文件名，如 Northwoods-Buildings-1.jpg。 */
export function buildImageFilename(name: string, page: number): string {
  const cleaned = (typeof name === 'string' ? name : 'mod')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
  return `${cleaned.length > 0 ? cleaned : 'mod'}-${safePage}.jpg`;
}

/**
 * 【v7 需求5】优先 fetch → blob → objectURL 触发下载；失败回退原 URL。
 * 图片 CDN 为公开直链：fetch 不带 apikey、不写 URL query。
 */
export async function downloadImageByUrl(url: string, filename: string): Promise<void> {
  if (typeof url !== 'string' || url.length === 0) {
    return;
  }
  let objectUrl: string | null = null;
  try {
    const response = await fetch(url, { mode: 'cors' });
    const blob = await response.blob();
    objectUrl = URL.createObjectURL(blob);
    triggerBrowserDownload(objectUrl, filename);
  } catch {
    triggerBrowserDownload(url, filename);
  } finally {
    if (objectUrl !== null) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

/** 新窗口打开 N 网文件页；被弹窗拦截时降级为当前页跳转。 */
export function openFilePage(url: string): void {
  if (typeof url !== 'string' || url.length === 0) {
    return;
  }
  const opened = window.open(url, '_blank', 'noopener');
  if (!opened) {
    window.location.href = url;
  }
}

/** 复制文本：优先 Clipboard API，失败后用 textarea + execCommand 兜底。 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof text !== 'string' || text.length === 0) {
    return false;
  }

  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 继续走兜底路径
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}

/**
 * 【v13 / iOS 实测】解析可用于 Blob/File 的 MIME。
 * 优先采用节点上已推断的 image/* 值，其次按扩展名推断；
 * zip 解压的 Blob.type 常为空或 application/octet-stream，不能直接用于预览/下载。
 */
export function resolveBlobMime(name: string, mime?: string): string {
  const candidate = typeof mime === 'string' ? mime.toLowerCase().split(';')[0].trim() : '';
  if (candidate.startsWith('image/') && candidate !== 'image/bmp' && candidate !== 'image/svg+xml') {
    return candidate;
  }
  const guessed = guessMime(name);
  if (guessed.startsWith('image/')) {
    return guessed;
  }
  return candidate.length > 0 ? candidate : guessed;
}

/**
 * 【v13 / iOS 实测】MIME 已正确时复用原 Blob，否则按 MIME 重建。
 * iOS Safari 对 type 为空 / octet-stream 的 blob URL 在 <img> 中拒绝渲染。
 */
export function rebuildBlobWithMime(blob: Blob, mime: string): Blob {
  if (blob.type.toLowerCase() === mime.toLowerCase()) {
    return blob;
  }
  return new Blob([blob], { type: mime });
}

/**
 * 【v13 / iOS 实测】下载本地二进制文件。
 * iOS Safari 对 <a download> + blob URL 支持很差：能用 Web Share API 时优先
 * 把文件交给系统分享面板（可「存储到文件」），否则回退带正确 MIME 的 a.download。
 * 回退路径的 objectURL 在 30 秒后释放（1 秒对大文件太短，iOS 上下载尚未落地链接就失效）。
 */
export async function downloadBlobFile(blob: Blob, filename: string, mime: string): Promise<void> {
  const typedBlob = rebuildBlobWithMime(blob, mime);
  if (
    typeof navigator !== 'undefined'
    && typeof navigator.share === 'function'
    && typeof navigator.canShare === 'function'
  ) {
    try {
      const file = new File([typedBlob], filename, { type: mime });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch {
      // 用户取消或系统分享失败 → 回退浏览器下载，避免下载入口卡死。
    }
  }
  const objectUrl = URL.createObjectURL(typedBlob);
  triggerBrowserDownload(objectUrl, filename);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}
