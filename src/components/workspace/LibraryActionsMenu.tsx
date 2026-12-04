/**
 * 本地库次要操作合并菜单（受控）。
 * 仅保留导出清单 / 格式选择 / 清空本地库；外部点击、Esc 关闭、外锚受控模式保持原样。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ComponentType,
  KeyboardEvent as ReactKeyboardEvent,
  ReactElement,
  ReactNode,
  RefObject,
} from 'react';
import type { ExportFormat } from '../../services/exportService';
import Portal from '../ui/Portal';

/** 导出格式固定顺序；替代 iOS Safari 上不可靠的原生 select。 */
const EXPORT_FORMATS: readonly ExportFormat[] = ['md', 'json', 'csv'];

/** 【v14/P0】安全区：避开 iOS 顶部状态栏/标题与底部 tab bar。 */
const SAFE_TOP = 56;
const SAFE_BOTTOM = 76;

export interface LibraryActionsMenuProps {
  exportFormat: ExportFormat;
  onExportFormatChange: (format: ExportFormat) => void;
  onExport: (format: ExportFormat) => void;
  onClear: () => void;

  /* ===== 【v48/T02】外锚受控模式：全部可选，默认 self，既有 DOM / 行为零变化 ===== */
  /** self：渲染自身触发按钮；external：不渲染，由父级锚点控制。 */
  triggerMode?: 'self' | 'external';
  /** external 模式的唯一真值；internal open state 在 external 下完全不写。 */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** 外部锚点：定位取它，外部点击判定排除它，避免「开了又关」。 */
  anchorRef?: RefObject<HTMLElement>;
  /** 插入同一 Portal 面板顶部的附加内容（FM 文件操作组）。 */
  headerContent?: ReactNode;
}

/** 格式说明：竖排每行的副标题，点选仅切换、不导出。 */
const FORMAT_DESCRIPTIONS: Record<ExportFormat, string> = {
  md: 'Markdown · 便于阅读与分享',
  json: '结构化数据，便于二次处理',
  csv: '表格数据，便于 Excel 打开',
};

/** 同文件内联图标统一属性：零新增依赖、零新文件。 */
interface IconProps {
  className?: string;
}

function ExportIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <path d="M12 3v12" strokeLinecap="round" />
      <path d="m8 11 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 19h14" strokeLinecap="round" />
    </svg>
  );
}

function TrashIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <path d="M4 7h16" strokeLinecap="round" />
      <path d="M9 7V5h6v2" strokeLinecap="round" />
      <path d="M6 7l1 13h10l1-13" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 11v5M14 11v5" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface MenuRowProps {
  icon: ComponentType<IconProps>;
  title: string;
  subtitle: string;
  checked?: boolean;
  onClick: () => void;
  pressed?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  /** 可选无障碍标签：给需要稳定 aria-label 契约的菜单项使用。 */
  ariaLabel?: string;
}

/** 单行菜单项：左图标 + flex-col 标题/副标题（whitespace-nowrap）+ 右侧 ✓。 */
function MenuRow({
  icon: Icon,
  title,
  subtitle,
  checked = false,
  onClick,
  pressed,
  expanded,
  disabled = false,
  ariaLabel,
}: MenuRowProps): ReactElement {
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onClick();
    }
  };
  return (
    <div className="flex w-full items-center gap-2">
      <button
        type="button"
        role="menuitem"
        aria-label={ariaLabel}
        aria-pressed={pressed}
        aria-expanded={expanded}
        disabled={disabled}
        onClick={onClick}
        onKeyDown={handleKeyDown}
        className="tap-target flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--app-text)]"
      >
        <Icon className="h-4 w-4 shrink-0 text-[var(--app-muted)]" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate whitespace-nowrap text-[12px]">{title}</span>
          <span className="truncate text-[11px] leading-tight text-[var(--app-muted)]">{subtitle}</span>
        </span>
        {checked && <CheckIcon className="h-4 w-4 shrink-0 text-brand-500" />}
      </button>
    </div>
  );
}

/** 组间分隔线：只在两组之间出现，末项后不加。 */
function Separator(): ReactElement {
  return (
    <div role="separator" className="my-0.5 h-px" style={{ background: 'var(--app-border)' }} />
  );
}

export default function LibraryActionsMenu({
  exportFormat,
  onExportFormatChange,
  onExport,
  onClear,
  triggerMode = 'self',
  open: controlledOpen,
  onOpenChange,
  anchorRef,
  headerContent,
}: LibraryActionsMenuProps): ReactElement {
  const [internalOpen, setInternalOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 8,
    left: 8,
    maxHeight: 480,
  });

  const isExternal = triggerMode === 'external';
  const open = isExternal ? (controlledOpen ?? false) : internalOpen;
  const openRef = useRef(open);
  openRef.current = open;

  const requestClose = useCallback((): void => {
    if (isExternal) {
      onOpenChange?.(false);
    } else {
      setInternalOpen(false);
    }
  }, [isExternal, onOpenChange]);

  const setOpen = useCallback((next: boolean | ((previous: boolean) => boolean)): void => {
    if (isExternal) {
      const value = typeof next === 'function' ? next(openRef.current) : next;
      onOpenChange?.(value);
      return;
    }
    setInternalOpen(next);
  }, [isExternal, onOpenChange]);

  const updatePosition = useCallback((): void => {
    const anchor = isExternal ? anchorRef?.current : buttonRef.current;
    const rect = anchor?.getBoundingClientRect();
    const viewportWidth = typeof window === 'undefined' ? 375 : window.innerWidth || 375;
    const viewportHeight = typeof window === 'undefined' ? 667 : window.innerHeight || 667;
    const widthPx = Math.min(224, Math.max(0, viewportWidth - 32));
    const left = Math.min(
      Math.max(8, Math.round(rect?.left ?? 8)),
      Math.max(8, Math.round(viewportWidth - widthPx - 8)),
    );
    const maxHeight = Math.max(
      160,
      Math.min(viewportHeight - SAFE_TOP - SAFE_BOTTOM - 16, viewportHeight * 0.62),
    );
    const minTop = SAFE_TOP;
    const maxTop = Math.max(minTop, viewportHeight - SAFE_BOTTOM - maxHeight);
    const below = Math.round(rect?.bottom ?? 0) + 8;
    const above = Math.round(rect?.top ?? 0) - 8;
    const spaceBelow = viewportHeight - SAFE_BOTTOM - below;
    const spaceAbove = above - SAFE_TOP;
    const preferredTop = spaceBelow < 200 && spaceAbove > spaceBelow
      ? above - maxHeight
      : below;
    const top = Math.min(Math.max(preferredTop, minTop), maxTop);
    setPosition({ top, left, maxHeight });
  }, [anchorRef, isExternal]);

  useEffect(() => {
    if (!open) {
      return () => undefined;
    }
    updatePosition();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      return () => undefined;
    }
    const handleOutside = (event: Event): void => {
      if (!(event.target instanceof Node)) {
        return;
      }
      const inContainer = containerRef.current?.contains(event.target) ?? false;
      const inMenu = menuRef.current?.contains(event.target) ?? false;
      const inAnchor = isExternal && (anchorRef?.current?.contains(event.target) ?? false);
      if (!inContainer && !inMenu && !inAnchor) {
        requestClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        requestClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('click', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('click', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [anchorRef, isExternal, open, requestClose]);

  const handleFormatKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    format: ExportFormat,
  ): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onExportFormatChange(format);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      {!isExternal && (
        <button
          ref={buttonRef}
          type="button"
          className="secondary-btn h-11 w-full min-w-0 truncate whitespace-nowrap px-2 text-[11px]"
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="更多操作"
          onClick={() => {
            if (!open) {
              updatePosition();
            }
            setOpen((previous) => !previous);
          }}
        >
          更多操作 <span aria-hidden="true">▾</span>
        </button>
      )}

      {open && (
        <Portal>
        <div
          ref={menuRef}
          role="menu"
          aria-label="更多操作菜单"
          id={isExternal ? 'fm-more-panel' : undefined}
          data-testid={isExternal ? 'fm-more-panel' : undefined}
          className={`app-card fixed left-0 ${isExternal ? 'fm-more-panel z-50' : 'z-40'} mt-2 w-56 max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto overscroll-contain p-1`}
          style={{
            position: 'fixed',
            top: position.top,
            left: position.left,
            maxHeight: position.maxHeight,
            width: 'min(14rem, calc(100dvw - 2rem))',
            maxWidth: 'calc(100dvw - 2rem)',
          }}
        >
          {headerContent !== undefined && (
            <div className="border-b pb-1" style={{ borderColor: 'var(--app-border)' }}>
              {headerContent}
            </div>
          )}
          <Separator />
          <MenuRow
            icon={ExportIcon}
            title="导出清单"
            subtitle={`格式 ${exportFormat.toUpperCase()}`}
            onClick={() => onExport(exportFormat)}
          />
          <div
            role="group"
            aria-label="导出清单格式"
            className="ml-1 mt-0.5 flex flex-col gap-0.5 px-2.5 pb-1"
          >
            {EXPORT_FORMATS.map((format) => {
              const active = exportFormat === format;
              return (
                <button
                  key={format}
                  type="button"
                  role="menuitem"
                  aria-pressed={active}
                  aria-label={`导出格式 ${format.toUpperCase()}`}
                  onClick={() => onExportFormatChange(format)}
                  onKeyDown={(event) => handleFormatKeyDown(event, format)}
                  className={`tap-target flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left ${
                    active
                      ? 'border-brand-500 bg-brand-500/10 text-brand-600'
                      : 'text-[var(--app-muted)]'
                  }`}
                  style={{ borderColor: active ? undefined : 'var(--app-border)' }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[12px] font-medium">{format.toUpperCase()}</span>
                    <span className="truncate text-[11px] leading-tight text-[var(--app-muted)]">
                      {FORMAT_DESCRIPTIONS[format]}
                    </span>
                  </span>
                  {active && <CheckIcon className="h-4 w-4 shrink-0 text-brand-500" />}
                </button>
              );
            })}
          </div>
          <MenuRow
            icon={TrashIcon}
            title="清空本地库"
            subtitle="不可恢复"
            onClick={onClear}
          />
        </div>
        </Portal>
      )}
    </div>
  );
}
