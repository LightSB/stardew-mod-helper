/**
 * 【v46】Filza 式文件管理器内联 SVG 图标集：延续 TabBar 的 TabIcon 写法，
 * 零新增依赖、零 emoji。所有图标 aria-hidden，仅作装饰，语义由外层按钮的 aria-label 承担。
 */
import type { ReactElement } from 'react';

interface IconProps {
  className?: string;
}

/** 蓝色实心文件夹（Filza 标志色）。 */
export function FolderIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M2.5 6.6A2.6 2.6 0 0 1 5.1 4h4.1c.8 0 1.5.3 2 .9l1.2 1.4c.2.2.5.3.8.3H19a2.6 2.6 0 0 1 2.6 2.6v8.6a2.6 2.6 0 0 1-2.6 2.6H5.1A2.6 2.6 0 0 1 2.5 17.8V6.6Z" />
    </svg>
  );
}

/** 文件（描边）。 */
export function FileIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" strokeLinejoin="round" />
      <path d="M14 3.5V8h4" strokeLinejoin="round" />
    </svg>
  );
}

/** ⓘ 信息按钮。 */
export function InfoIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.2" strokeLinecap="round" />
      <circle cx="12" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** › 右箭头。 */
export function ChevronIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m9 5 7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** ‹ 左箭头（返回上级）。 */
export function BackIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m15 5-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 选择（方框勾选）。 */
export function SelectIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="m8 12 2.7 2.7L16 9.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 排序。 */
export function SortIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M4 7h16M7 12h10M10 17h4" strokeLinecap="round" />
    </svg>
  );
}

/** 搜索。 */
export function SearchIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" strokeLinecap="round" />
    </svg>
  );
}

/** 上传。 */
export function UploadIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 16V4m0 0L8 8m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" strokeLinecap="round" />
    </svg>
  );
}

/** 更多（横向三点）。 */
export function MoreIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

/** 打包所选（盒子）。 */
export function PackIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="m12 3 8 4.2v9.6L12 21l-8-4.2V7.2L12 3Z" strokeLinejoin="round" />
      <path d="M4 7.2 12 11l8-3.8M12 11v10" strokeLinejoin="round" />
    </svg>
  );
}

/** 粘贴（剪贴板）。 */
export function PasteIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="6" y="5" width="13" height="15" rx="2.5" />
      <path d="M9.5 5V3.5h5V5" strokeLinecap="round" />
      <path d="M9 11h7M9 15h5" strokeLinecap="round" />
    </svg>
  );
}

/** 压缩（拉链）。 */
export function CompressIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 4v16M9 8h3M9 12h3M9 16h3" strokeLinecap="round" />
    </svg>
  );
}

/** 添加文件到当前目录。 */
export function AddFileIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" strokeLinejoin="round" />
      <path d="M12 10v7m-3.5-3.5h7" strokeLinecap="round" />
    </svg>
  );
}

/** 新建文件夹。 */
export function NewFolderIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" strokeLinejoin="round" />
      <path d="M12 11v6m-3-3h6" strokeLinecap="round" />
    </svg>
  );
}
