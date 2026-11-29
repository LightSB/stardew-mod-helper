/**
 * 【v21/图二】下载页右侧悬浮操作入口：全选 / 取消全选 / 复制已选链接。
 *
 * 复用项目既有 Portal 模式渲染到 document.body，规避 .app-card 的 backdrop-filter
 * 造成 iOS position:fixed containing block 错位；固定右侧垂直居中并做安全区/边界 clamp。
 * 仅在下载页且已有已加载模组时显示；外部点击与 Esc 关闭；层级高于内容/TabBar、低于 Toast。
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useApp } from '../hooks/useAppState';
import { splitSelection } from '../utils/selectionKeys';
import Portal from './ui/Portal';

/** 避开顶部 StatusBar 与底部 TabBar 的安全边距。 */
const SAFE_TOP = 56;
const SAFE_BOTTOM = 76;
/** 菜单最大高度的估算值，用于纵向 clamp。 */
const MENU_HEIGHT = 184;

export default function FloatingSelectionMenu(): ReactElement | null {
  const { state, actions } = useApp();
  const [open, setOpen] = useState<boolean>(false);
  const [top, setTop] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const { modIds } = splitSelection(state.selectedPackIds);
  const loadedIds = state.mods.map((mod) => mod.modId);
  const selectedLoaded = loadedIds.filter((id) => modIds.includes(id));
  const allSelected = loadedIds.length > 0 && selectedLoaded.length === loadedIds.length;

  const updatePosition = useCallback((): void => {
    const viewportHeight: number = typeof window === 'undefined' ? 800 : window.innerHeight;
    const minTop = SAFE_TOP;
    const maxTop = Math.max(minTop, viewportHeight - SAFE_BOTTOM - MENU_HEIGHT);
    const anchor = viewportHeight / 2 - MENU_HEIGHT / 2;
    setTop(Math.min(maxTop, Math.max(minTop, anchor)));
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    updatePosition();
    const handleOutside = (event: MouseEvent): void => {
      const container = containerRef.current;
      if (container !== null && !container.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('resize', updatePosition);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('resize', updatePosition);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, updatePosition]);

  if (state.tab !== 'download' || state.mods.length === 0) {
    return null;
  }

  return (
    <Portal>
      <div
        ref={containerRef}
        className="fixed z-[45] flex flex-col items-end gap-2"
        style={{ top, right: 'calc(12px + env(safe-area-inset-right, 0px))' }}
      >
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="已选模组操作"
          onClick={() => {
            if (!open) {
              updatePosition();
            }
            setOpen((previous) => !previous);
          }}
          className="tap-target rounded-full border border-brand-500/40 bg-[var(--app-surface)] px-3 py-2 text-[11px] font-semibold text-brand-500 shadow-lg"
        >
          ☰ 已选 {selectedLoaded.length}
        </button>

        {open && (
          <div
            role="menu"
            aria-label="已选模组操作菜单"
            className="app-card w-44 p-1.5 shadow-xl"
          >
            <p className="px-2 py-1 text-[11px] text-[var(--app-muted)]" role="status">
              已选 {selectedLoaded.length} 个
            </p>
            <button
              type="button"
              role="menuitem"
              aria-label="全选当前已加载模组"
              disabled={allSelected}
              className="tap-target w-full rounded-lg px-2 py-2 text-left text-xs text-[var(--app-text)] disabled:opacity-40"
              onClick={() => {
                actions.setModSelect(loadedIds, true);
                setOpen(false);
              }}
            >
              全选
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="取消全选当前已加载模组"
              disabled={selectedLoaded.length === 0}
              className="tap-target w-full rounded-lg px-2 py-2 text-left text-xs text-[var(--app-text)] disabled:opacity-40"
              onClick={() => {
                actions.setModSelect(loadedIds, false);
                setOpen(false);
              }}
            >
              取消全选
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="复制已选链接"
              disabled={selectedLoaded.length === 0}
              className="tap-target w-full rounded-lg px-2 py-2 text-left text-xs text-[var(--app-text)] disabled:opacity-40"
              onClick={() => {
                void actions.copySelectedModLinks();
                setOpen(false);
              }}
            >
              复制已选链接
            </button>
          </div>
        )}
      </div>
    </Portal>
  );
}
