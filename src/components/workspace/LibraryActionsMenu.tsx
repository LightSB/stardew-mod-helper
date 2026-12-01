/**
 * 【v10 需求D / v11 需求B】本地库次要操作合并菜单（受控）。
 * 主按钮「更多操作 ▾」+ 5 类菜单项；iOS 文件 App 风格：图标 + 上下结构标题/副标题 + ✓ 回显，
 * 分隔线分 3 组（操作 / 排序 / 数据），面板可滚动。
 * 外部点击 / Esc 关闭，aria-expanded + 状态回显；所有 action 仅通过 props 回调透传，零改动父组件业务逻辑。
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
import type { CacheCleanResult, CacheScanResult } from '../../types/cacheCleanup';
import type { SortMode } from '../../types/workspace';
import { SORT_LABELS } from '../../utils/librarySort';
import Portal from '../ui/Portal';
import CacheCleanupDialog from './CacheCleanupDialog';

/** 【v21】排序模式下移到 types/workspace；此处再导出兼容旧 import。 */
export type { SortMode };

/** 导出格式固定顺序；替代 iOS Safari 上不可靠的原生 select。 */
const EXPORT_FORMATS: readonly ExportFormat[] = ['md', 'json', 'csv'];

/** 【v14/P0】安全区：避开 iOS 顶部状态栏/标题与底部 tab bar。 */
const SAFE_TOP = 56;
const SAFE_BOTTOM = 76;

export interface LibraryActionsMenuProps {
  sort: SortMode;
  exportFormat: ExportFormat;
  /** 【v52/T02】弃用壳：按 ID 勾选行已移除，保留可选 prop 兼容旧调用点。 */
  showIds?: boolean;
  onToggleSort: () => void;
  /** 【v52/T02】弃用壳：不再读取、不再触发。 */
  onToggleIds?: () => void;
  onExportFormatChange: (format: ExportFormat) => void;
  onExport: (format: ExportFormat) => void;
  onClear: () => void;
  /** 【v12/R4b】新增项均为可选：未传时不渲染批量行，旧调用点 DOM 契约零改动。 */
  onBatchAppendSuffix?: () => void;
  batchSuffixDisabled?: boolean;
  /** 【v14】只改勾选模组入口：未传回调时不渲染，旧 DOM 契约不变。 */
  onBatchAppendSuffixSelected?: () => void;
  selectedCount?: number;
  selectedSuffixDisabled?: boolean;
  /** 【UI 调整】复制待更新 ID：未传回调时不渲染该行，旧 DOM 契约不变。 */
  onCopyOutdatedIds?: () => void;
  outdatedCount?: number;
  /** 【v23】文件夹树全部展开/折叠；未传回调时不渲染，旧 DOM 契约不变。 */
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  /** 【v45】重复报告入口；未传回调时不渲染，旧 DOM 契约不变。 */
  onShowDedupe?: () => void;
  dedupeCount?: number;
  /** 【v45】检测范围入口（全部 / 所选文件夹）；未传回调时不渲染，旧 DOM 契约不变。 */
  onCheckAll?: () => void;
  onCheckSelected?: () => void;
  checkedFolderCount?: number;

  /* ===== 【v48/T02】外锚受控模式：全部可选，默认 self，既有 DOM / 行为零变化 ===== */
  /** self：渲染自身触发按钮（v10~v24 直接挂载契约）；external：不渲染，由父级锚点控制。 */
  triggerMode?: 'self' | 'external';
  /** external 模式的唯一真值；internal open state 在 external 下完全不写。 */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** 外部锚点：定位取它，外部点击判定排除它，避免「开了又关」。 */
  anchorRef?: RefObject<HTMLElement>;
  /** 插入同一 Portal 面板顶部的附加内容（FM 文件操作组）。 */
  headerContent?: ReactNode;
  /** 「检测全部」行副标题改用检测进度；未传时逐字沿用旧副标题。 */
  checkAllBusy?: boolean;
  checkAllSubtitle?: string;
  /** 【v53/T02】两者同时传入才渲染「清理缓存」行；未传时旧 DOM 逐字不变。 */
  onScanCache?: () => Promise<CacheScanResult>;
  onCleanCache?: () => Promise<CacheCleanResult>;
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

function SortIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <path d="M4 7h16M7 12h10M10 17h4" strokeLinecap="round" />
    </svg>
  );
}

/** 【v23】文件夹展开/折叠行图标：上下箭头，零新增依赖。 */
function ExpandIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <path d="M12 4v16m0-16-4 4m4-4 4 4M12 20l-4-4m4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IdCheckIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="m8 12 3 3 5-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// 【v52/T02】「按 ID 勾选」菜单行已移除；图标函数保留为弃用兼容壳（工程开启 noUnusedLocals）。
void IdCheckIcon;

/** 【UI 调整】复制待更新 ID 行图标：两张叠放的文档，零新增依赖。 */
function CopyOutdatedIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <rect x="8" y="8" width="12" height="12" rx="2.5" />
      <path d="M16 8V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7.5A2.5 2.5 0 0 0 6 16h2" strokeLinecap="round" />
    </svg>
  );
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

/** 【v12/R4b】批量后缀行图标。 */
function SuffixIcon({ className }: IconProps): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={className}>
      <path d="M4 7h11M4 12h8M4 17h5" strokeLinecap="round" />
      <path d="M17 10v7m-3.5-3.5h7" strokeLinecap="round" />
    </svg>
  );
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
        className="tap-target flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left text-[var(--app-text)]"
      >
        <Icon className="h-5 w-5 shrink-0 text-[var(--app-muted)]" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="whitespace-nowrap text-[13px]">{title}</span>
          <span className="text-[11px] text-[var(--app-muted)]">{subtitle}</span>
        </span>
        {checked && <CheckIcon className="h-4 w-4 shrink-0 text-brand-500" />}
      </button>
    </div>
  );
}

/** 组间分隔线：只在两组之间出现，末项后不加。 */
function Separator(): ReactElement {
  return (
    <div role="separator" className="my-1 h-px" style={{ background: 'var(--app-border)' }} />
  );
}

export default function LibraryActionsMenu({
  sort,
  exportFormat,
  onToggleSort,
  onExportFormatChange,
  onExport,
  onClear,
  onBatchAppendSuffix,
  batchSuffixDisabled = false,
  onBatchAppendSuffixSelected,
  selectedCount = 0,
  selectedSuffixDisabled = false,
  onCopyOutdatedIds,
  outdatedCount = 0,
  onExpandAll,
  onCollapseAll,
  onShowDedupe,
  dedupeCount = 0,
  onCheckAll,
  onCheckSelected,
  checkedFolderCount = 0,
  triggerMode = 'self',
  open: controlledOpen,
  onOpenChange,
  anchorRef,
  headerContent,
  checkAllBusy = false,
  checkAllSubtitle,
  onScanCache,
  onCleanCache,
}: LibraryActionsMenuProps): ReactElement {
  const [internalOpen, setInternalOpen] = useState(false);
  /** 【v53/T02】清理对话框开关为会话态；关闭菜单不关对话框（扫描结果保留）。 */
  const [cacheCleanupOpen, setCacheCleanupOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  /** 【v13】菜单 Portal 到 body，需单独持有面板节点用于外部点击判定。 */
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 8,
    left: 8,
    maxHeight: 480,
  });

  /** 【v48/T02】external 时 open 完全由父级持有；self 时旧 state 逐字保留。 */
  const isExternal = triggerMode === 'external';
  const open = isExternal ? (controlledOpen ?? false) : internalOpen;
  const openRef = useRef(open);
  openRef.current = open;

  /** 所有内部关闭动作统一收口，禁止 external 模式写内部 open state。 */
  const requestClose = useCallback((): void => {
    if (isExternal) {
      onOpenChange?.(false);
    } else {
      setInternalOpen(false);
    }
  }, [isExternal, onOpenChange]);

  /** setOpen 保持原有调用点不变；external 时映射为 onOpenChange。 */
  const setOpen = useCallback((next: boolean | ((previous: boolean) => boolean)): void => {
    if (isExternal) {
      const value = typeof next === 'function' ? next(openRef.current) : next;
      onOpenChange?.(value);
      return;
    }
    setInternalOpen(next);
  }, [isExternal, onOpenChange]);

  /**
   * 【v12/R3a → v14】fixed 锚定按钮 rect，左右夹紧、下方不足向上翻；
   * 宽度由样式 min(16rem, calc(100dvw - 2rem)) 控制，不再依赖按钮父容器宽度。
   * v14：maxHeight 与 top 均按安全区 clamp；背景滚动已锁定，无需 scroll 重算。
   */
  const updatePosition = useCallback((): void => {
    // external 以父级 ⋯ 为锚点；self 仍取自身触发按钮 rect，逐字等价。
    const anchor = isExternal ? anchorRef?.current : buttonRef.current;
    const rect = anchor?.getBoundingClientRect();
    const viewportWidth = typeof window === 'undefined' ? 375 : window.innerWidth || 375;
    const viewportHeight = typeof window === 'undefined' ? 667 : window.innerHeight || 667;
    const widthPx = Math.min(256, Math.max(0, viewportWidth - 32));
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
    // 优先放按钮下方；下方空间不足 200 且上方更宽裕时上翻，再统一 clamp 到安全区。
    const preferredTop = spaceBelow < 200 && spaceAbove > spaceBelow
      ? above - maxHeight
      : below;
    const top = Math.min(Math.max(preferredTop, minTop), maxTop);
    setPosition({ top, left, maxHeight });
  }, [anchorRef, isExternal]);

  /**
   * 【v14/P0】打开时锁定背景滚动：fixed 位置一次算好即可；
   * 移除 capture=true 的 scroll 监听（会捕获面板内部滚动 → 重渲染 → 卡顿）。
   * 仅保留 resize 监听应对横竖屏切换；关闭时恢复原 overflow。
   */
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
      // 【v13】菜单 Portal 到 body 后不再位于 containerRef 内，
      // 必须同时排除菜单自身节点，否则点击菜单项会被外部点击判定误关。
      const inContainer = containerRef.current?.contains(event.target) ?? false;
      const inMenu = menuRef.current?.contains(event.target) ?? false;
      // 【v48】锚点 Portal 在 body 且不在 containerRef 内：必须显式排除，
      // 否则点 ⋯ 会被外部判定先关、再由锚点 onClick 打开，出现双翻转。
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
    // 同时监听 mousedown / click，兼容真实指针与测试环境的不同派发方式。
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('click', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('click', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [anchorRef, isExternal, open, requestClose]);

  /** 格式按钮键盘语义与 MenuRow 一致：Enter/Space 触发回调。 */
  const handleFormatKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    format: ExportFormat,
  ): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onExportFormatChange(format);
    }
  };

  const sortLabel = SORT_LABELS[sort] ?? SORT_LABELS.name;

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
          className={`app-card fixed left-0 ${isExternal ? 'fm-more-panel z-50' : 'z-40'} mt-2 w-64 max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto overscroll-contain p-1.5`}
          style={{
            position: 'fixed',
            top: position.top,
            left: position.left,
            maxHeight: position.maxHeight,
            width: 'min(16rem, calc(100dvw - 2rem))',
            maxWidth: 'calc(100dvw - 2rem)',
          }}
        >
          {/* 【v48/T02】同面板顶部宿主内容：文件操作组与统一勾选计数由 FMMoreMenu 注入。 */}
          {headerContent !== undefined && (
            <div className="border-b pb-1" style={{ borderColor: 'var(--app-border)' }}>
              {headerContent}
            </div>
          )}
          {/* 操作组 */}
          {/* 【v45】检测全部 / 检测所选：口径沿用 LocalModLibrary，未传回调时不渲染。 */}
          {onCheckAll !== undefined && (
            <MenuRow
              icon={ExpandIcon}
              title="检测全部"
              subtitle={checkAllBusy && checkAllSubtitle ? checkAllSubtitle : '检测所有真实模组'}
              ariaLabel="检测全部"
              disabled={isExternal && checkAllBusy}
              onClick={() => {
                setOpen(false);
                onCheckAll();
              }}
            />
          )}
          {onCheckSelected !== undefined && (
            <MenuRow
              icon={ExpandIcon}
              title="检测所选"
              subtitle={checkedFolderCount > 0 ? `已选 ${checkedFolderCount} 个文件夹` : '按文件夹勾选范围'}
              ariaLabel="检测所选"
              onClick={() => {
                setOpen(false);
                onCheckSelected();
              }}
            />
          )}
          {/* 【UI 调整】复制待更新 ID：操作组内；未传回调时不渲染，旧 DOM 契约不变。 */}
          {onCopyOutdatedIds !== undefined && (
            <MenuRow
              icon={CopyOutdatedIcon}
              title="复制待更新 ID"
              subtitle={outdatedCount > 0 ? `${outdatedCount} 个模组有新版本` : '暂无待更新模组'}
              checked={false}
              disabled={outdatedCount === 0}
              ariaLabel="复制待更新 ID"
              onClick={() => {
                setOpen(false);
                onCopyOutdatedIds();
              }}
            />
          )}
          {/* 【v45】重复报告入口：未传回调时不渲染，旧 DOM 契约不变。 */}
          {onShowDedupe !== undefined && (
            <MenuRow
              icon={CopyOutdatedIcon}
              title="重复报告"
              subtitle={dedupeCount > 0 ? `${dedupeCount} 处重复（查看详情）` : '暂无重复报告'}
              checked={false}
              disabled={dedupeCount === 0}
              ariaLabel="重复报告"
              onClick={() => {
                setOpen(false);
                onShowDedupe();
              }}
            />
          )}
          <Separator />
          {/* 排序组 */}
          <MenuRow
            icon={SortIcon}
            title="排序切换"
            subtitle={sortLabel}
            checked
            onClick={onToggleSort}
          />
          {/* 【v23】折叠态与勾选态分字段；这里只改 expandMode，不清空 checkedFolderKeys。 */}
          {onExpandAll !== undefined && (
            <MenuRow
              icon={ExpandIcon}
              title="全部展开"
              subtitle="展开所有文件夹层级"
              ariaLabel="全部展开"
              onClick={() => {
                setOpen(false);
                onExpandAll();
              }}
            />
          )}
          {onCollapseAll !== undefined && (
            <MenuRow
              icon={ExpandIcon}
              title="全部折叠"
              subtitle="仅保留顶层文件夹"
              ariaLabel="全部折叠"
              onClick={() => {
                setOpen(false);
                onCollapseAll();
              }}
            />
          )}
          <Separator />
          {/* 数据组 */}
          <MenuRow
            icon={ExportIcon}
            title="导出清单"
            subtitle={`格式 ${exportFormat.toUpperCase()}`}
            onClick={() => onExport(exportFormat)}
          />
          {/* 格式选择区：纯 button，规避 iOS Safari 原生 select 滚轮派发导致的外部点击误关菜单 */}
          <div
            role="group"
            aria-label="导出清单格式"
            className="ml-1 mt-0.5 flex flex-col gap-0.5 px-3 pb-1"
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
                  className={`tap-target flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left ${
                    active
                      ? 'border-brand-500 bg-brand-500/10 text-brand-600'
                      : 'text-[var(--app-muted)]'
                  }`}
                  style={{ borderColor: active ? undefined : 'var(--app-border)' }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[12px] font-medium">{format.toUpperCase()}</span>
                    <span className="text-[11px] leading-tight text-[var(--app-muted)]">
                      {FORMAT_DESCRIPTIONS[format]}
                    </span>
                  </span>
                  {active && <CheckIcon className="h-4 w-4 shrink-0 text-brand-500" />}
                </button>
              );
            })}
          </div>
          {/* 【v53/T02】非破坏性清理在数据组、紧邻「清空本地库」之前；两者都传才渲染。 */}
          {onScanCache !== undefined && onCleanCache !== undefined && (
            <MenuRow
              icon={ExpandIcon}
              title="清理缓存"
              subtitle="清除已删除模组残留并压缩本地库"
              ariaLabel="清理缓存"
              onClick={() => {
                setOpen(false);
                setCacheCleanupOpen(true);
              }}
            />
          )}
          <MenuRow
            icon={TrashIcon}
            title="清空本地库"
            subtitle="不可恢复"
            onClick={onClear}
          />
          {/* 【v12/R4b】仅在父组件提供回调时渲染；不新增分隔线，保证旧 DOM 契约不变。 */}
          {onBatchAppendSuffix !== undefined && (
            <MenuRow
              icon={SuffixIcon}
              title="批量追加名称后缀"
              subtitle={batchSuffixDisabled ? '本地库为空' : '追加到全部本地模组'}
              checked={false}
              disabled={batchSuffixDisabled}
              onClick={() => {
                setOpen(false);
                onBatchAppendSuffix();
              }}
            />
          )}
          {/* 【v14】只改勾选模组：不新增分隔线，未传回调时不渲染，旧 DOM 契约不变。 */}
          {onBatchAppendSuffixSelected !== undefined && (
            <MenuRow
              icon={SuffixIcon}
              title="只改勾选模组名称"
              subtitle={selectedCount > 0 ? `已勾选 ${selectedCount} 个` : '请先勾选模组'}
              checked={false}
              disabled={selectedSuffixDisabled}
              onClick={() => {
                setOpen(false);
                onBatchAppendSuffixSelected();
              }}
            />
          )}
        </div>
        </Portal>
      )}

      {cacheCleanupOpen && onScanCache !== undefined && onCleanCache !== undefined && (
        <CacheCleanupDialog
          onScanCache={onScanCache}
          onCleanCache={onCleanCache}
          onClose={() => setCacheCleanupOpen(false)}
        />
      )}
    </div>
  );
}
