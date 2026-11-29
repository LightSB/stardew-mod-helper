import { useRef, useState, type TouchEvent } from 'react';
import { APP_CONFIG } from '../config';
import type { ModImage } from '../types/nexus';

interface ModImageGalleryProps {
  images: ModImage[];
  alt: string;
  /** 【v9】保留可选字段以兼容旧调用方；点击图片全屏预览能力已移除，不再使用。 */
  onOpen?: (url: string) => void;
  /** 【v9】保留可选字段以兼容旧调用方；「在 N 网看全部图片」入口已移除，不再使用。 */
  modId?: number;
}

/** 田园风幼苗占位（横幅尺寸），沿用 ModCard 的浅色视觉。 */
function GalleryPlaceholder(): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="flex aspect-[16/9] max-h-52 w-full flex-col items-center justify-center gap-1 rounded-2xl bg-brand-500/10 text-brand-500"
    >
      <svg
        viewBox="0 0 48 48"
        className="h-9 w-9 opacity-60"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M24 40V22" strokeLinecap="round" />
        <path d="M24 26c-8 0-13-5-13-13 8 0 13 5 13 13Z" strokeLinejoin="round" />
        <path d="M24 30c8 0 13-5 13-13-8 0-13 5-13 13Z" strokeLinejoin="round" />
      </svg>
      <span className="text-[10px] opacity-70">暂无预览图</span>
    </span>
  );
}

/** 【v7 需求4/5/6 / v9 减法】整宽图库横幅：0/1/多图、加载失败、触摸翻页、环形切换；图片只读展示。 */
export default function ModImageGallery({ images, alt }: ModImageGalleryProps) {
  const list: ModImage[] = Array.isArray(images) ? images : [];
  const [index, setIndex] = useState(0);
  const [currentFailedUrl, setCurrentFailedUrl] = useState<string | null>(null);
  const touchStartX = useRef<number | null>(null);

  const safeIndex = list.length > 0 ? Math.min(Math.max(index, 0), list.length - 1) : 0;
  const url = typeof list[safeIndex]?.url === 'string' ? list[safeIndex].url : '';
  const showImage = url.length > 0 && currentFailedUrl !== url;
  const multiple = list.length > 1;

  /** 箭头与手势共用；环形取模，单图/空图直接忽略。 */
  const go = (delta: number): void => {
    if (!multiple) {
      return;
    }
    setIndex((previous) => ((previous + delta) % list.length + list.length) % list.length);
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>): void => {
    touchStartX.current = typeof event.touches[0]?.clientX === 'number' ? event.touches[0].clientX : null;
  };

  const onTouchEnd = (event: TouchEvent<HTMLDivElement>): void => {
    const start = touchStartX.current;
    touchStartX.current = null;
    const end = event.changedTouches[0]?.clientX;
    if (start === null || typeof end !== 'number') {
      return;
    }
    const deltaX = end - start;
    if (Math.abs(deltaX) >= APP_CONFIG.images.swipeThresholdPx) {
      go(deltaX < 0 ? 1 : -1);
    }
  };

  return (
    <div className="relative" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {showImage ? (
        <div className="block w-full">
          <img
            src={url}
            alt={alt}
            loading="lazy"
            onError={() => setCurrentFailedUrl(url)}
            className="aspect-[16/9] max-h-52 w-full rounded-2xl object-cover"
          />
        </div>
      ) : (
        <GalleryPlaceholder />
      )}

      {multiple && (
        <>
          <button
            type="button"
            className="tap-target absolute left-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-xl text-white"
            onClick={() => go(-1)}
            aria-label="上一张预览图"
          >
            &#8249;
          </button>
          <button
            type="button"
            className="tap-target absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-xl text-white"
            onClick={() => go(1)}
            aria-label="下一张预览图"
          >
            &#8250;
          </button>
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-lg bg-black/45 px-2 py-0.5 text-[11px] text-white">
            {safeIndex + 1} / {list.length}
          </span>
        </>
      )}
    </div>
  );
}
