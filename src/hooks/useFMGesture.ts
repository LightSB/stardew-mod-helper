/**
 * 【v47/T04】Filza 手势：原生 touch + useRef，零新增依赖，兼容 iOS 15.4。
 *  - 左滑返回：屏幕左边缘起手 clientX≤30、ΔX≥60、|ΔY|<40、≤500ms、单指、列表区内、非编辑态；
 *    passive 监听，判定在 touchend，不 preventDefault，避免与纵向滚动 / 行内滑动冲突。
 *  - 长按：500ms 定时器，位移 >10px 取消，触发后置 suppressClick，吞掉随后的 click 一次；
 *    ⓘ touch 起手由 FMNodeRow stopPropagation，杜绝双触发。
 *  - enabled 切换（进入多选 / 搜索 / 菜单）时清理定时器与 suppressClick，避免下一次点击被吞。
 * 纯函数阈值判定单独导出，便于单测；左上角返回按钮为手势失败的兜底双通道。
 */
import { useEffect, useRef, type TouchEvent as ReactTouchEvent } from 'react';
import type { VirtualNode } from '../types/workspace';
// 【v54/T02】放宽档独立纯函数；FM_GESTURE 7 键与旧 isSwipeBack 逐字不动。
import { isSwipeBackRelaxed } from '../utils/fmGestureRelaxed';

export const FM_GESTURE = {
  edgeStartX: 30,
  minDeltaX: 60,
  maxDeltaY: 40,
  maxDurationMs: 500,
  longPressMs: 500,
  longPressMoveTolerance: 10,
  /** 【v53/T03】行内左滑移除阈值；旧 6 键逐字冻结。 */
  rowRemoveMinDeltaX: 64,
} as const;

export interface TouchPoint {
  x: number;
  y: number;
  t: number;
}

/** 左滑返回阈值判定（纯函数，单测锚点）。 */
export function isSwipeBack(start: TouchPoint, end: TouchPoint): boolean {
  const deltaX = end.x - start.x;
  const deltaY = Math.abs(end.y - start.y);
  const duration = end.t - start.t;
  return (
    start.x <= FM_GESTURE.edgeStartX &&
    deltaX >= FM_GESTURE.minDeltaX &&
    deltaY < FM_GESTURE.maxDeltaY &&
    duration >= 0 &&
    duration <= FM_GESTURE.maxDurationMs
  );
}

/**
 * 【v53/T03】行内左滑移除判定（纯函数，单测锚点）。
 * 与 isSwipeBack 天然符号互斥：本判定 ΔX ≤ -64 且起手 x>30；返回手势 ΔX ≥ +60 且起手 x≤30。
 */
export function isRowRemoveSwipe(start: TouchPoint, end: TouchPoint): boolean {
  const deltaX = end.x - start.x;
  const deltaY = Math.abs(end.y - start.y);
  const duration = end.t - start.t;
  return (
    start.x > FM_GESTURE.edgeStartX &&
    deltaX <= -FM_GESTURE.rowRemoveMinDeltaX &&
    deltaY < FM_GESTURE.maxDeltaY &&
    duration >= 0 &&
    duration <= FM_GESTURE.maxDurationMs
  );
}

/** 长按位移判定：位移超过容差即取消（纯函数，单测锚点）。 */
export function isLongPressMoveWithinTolerance(start: TouchPoint, current: TouchPoint): boolean {
  return (
    Math.abs(current.x - start.x) <= FM_GESTURE.longPressMoveTolerance &&
    Math.abs(current.y - start.y) <= FM_GESTURE.longPressMoveTolerance
  );
}

export interface FMGestureOptions {
  /** 非编辑态 / 非搜索展开 / path.length>0 / 菜单关闭 时为 true。 */
  enabled: boolean;
  onSwipeBack: () => void;
  onLongPress: (node: VirtualNode) => void;
  /** 由 key（data-fm-key）反查节点，长按回调据此拿到确切 VirtualNode。 */
  nodeByKey: (key: string) => VirtualNode | undefined;
  /** 【v53/T03】可选：行内左滑命中后由页面决定露出 / 过滤；未传时旧行为逐字不变。 */
  onRowRemoveSwipe?: (node: VirtualNode) => void;
}

export interface FMGestureHandlers {
  onTouchStart: (event: ReactTouchEvent<HTMLElement>) => void;
  onTouchMove: (event: ReactTouchEvent<HTMLElement>) => void;
  onTouchEnd: (event: ReactTouchEvent<HTMLElement>) => void;
  onTouchCancel: (event: ReactTouchEvent<HTMLElement>) => void;
}

export interface FMGestureValue {
  listHandlers: FMGestureHandlers;
  /** FMNodeRow.onOpen 调用：长按触发后首次 click 被吞掉并复位，杜绝误打开。 */
  shouldSuppressClick: () => boolean;
  /** 菜单关闭 / 菜单项操作后调用：复位长按残留的抑制，避免下一次主动点击被吞。 */
  resetSuppressClick: () => void;
}

/** 只取坐标：React.Touch 与 DOM Touch 均满足此最小接口（前者缺 force/radius 等属性）。 */
interface TouchLike {
  clientX: number;
  clientY: number;
}

function pointOf(touch: TouchLike): TouchPoint {
  return { x: touch.clientX, y: touch.clientY, t: Date.now() };
}

/** 从事件目标向上找最近的 [data-fm-key] 行。 */
function keyFromEvent(event: ReactTouchEvent<HTMLElement>): string {
  const target = event.target as HTMLElement | null;
  const row = target?.closest?.('[data-fm-key]') as HTMLElement | null;
  return row?.dataset.fmKey ?? '';
}

/**
 * 手势 hook。所有 touch 监听挂在文件列表容器上（冒泡统一处理），
 * 通过 data-fm-key 区分行，避免逐行注册监听器造成 iOS 滚动性能下降。
 */
export default function useFMGesture(options: FMGestureOptions): FMGestureValue {
  const { enabled, onSwipeBack, onLongPress, nodeByKey, onRowRemoveSwipe } = options;
  const startRef = useRef<TouchPoint | null>(null);
  const longPressKeyRef = useRef<string>('');
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const callbacksRef = useRef({ onSwipeBack, onLongPress, nodeByKey, onRowRemoveSwipe });
  callbacksRef.current = { onSwipeBack, onLongPress, nodeByKey, onRowRemoveSwipe };

  const clearLongPress = (): void => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressKeyRef.current = '';
  };

  // 【v47/T04】切换手势态时清理定时器；仅重新进入手势态时清 suppressClick，
  // 菜单打开瞬间（enabled 变 false）必须保留抑制，否则长按后的首次 click 会误开文件。
  useEffect(() => {
    clearLongPress();
    startRef.current = null;
    if (enabled) {
      suppressClickRef.current = false;
    }
    return undefined;
  }, [enabled]);

  const listHandlers: FMGestureHandlers = {
    onTouchStart: (event) => {
      if (!enabledRef.current || event.touches.length !== 1) {
        // 多指 / 禁用态：不记录起点，避免误判。
        startRef.current = null;
        clearLongPress();
        return;
      }
      const touch = event.touches[0];
      const start = pointOf(touch);
      startRef.current = start;
      const key = keyFromEvent(event);
      if (key.length > 0) {
        longPressKeyRef.current = key;
        longPressTimerRef.current = setTimeout(() => {
          const node = callbacksRef.current.nodeByKey(longPressKeyRef.current);
          longPressTimerRef.current = null;
          longPressKeyRef.current = '';
          if (node) {
            suppressClickRef.current = true;
            // 【v54/T02】长按先清 iOS 已生成的蓝色选区/系统 callout，再弹自定义菜单。
            // 存在性守卫：SSR / 老 WebView 无 getSelection 时零影响。
            if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
              window.getSelection()?.removeAllRanges();
            }
            callbacksRef.current.onLongPress(node);
          }
        }, FM_GESTURE.longPressMs);
      }
    },
    onTouchMove: (event) => {
      const start = startRef.current;
      if (!start) {
        return;
      }
      const touch = event.touches[0];
      if (!touch) {
        return;
      }
      // 位移 >10px 立即取消长按，避免滚动误触。
      if (longPressTimerRef.current !== null && !isLongPressMoveWithinTolerance(start, pointOf(touch))) {
        clearLongPress();
      }
    },
    onTouchEnd: (event) => {
      clearLongPress();
      const start = startRef.current;
      startRef.current = null;
      if (!enabledRef.current || !start) {
        return;
      }
      const touch = event.changedTouches[0];
      if (!touch) {
        return;
      }
      const end = pointOf(touch);
      // 【v54/T02】旧档 || 放宽档：下钻后 Breadcrumb / ClipboardBar 区右滑也能返回。
      // 两档均为 ΔX>0，与行内左滑移除（ΔX≤−64）符号天然互斥。
      if (isSwipeBack(start, end) || isSwipeBackRelaxed(start, end)) {
        callbacksRef.current.onSwipeBack();
      } else if (callbacksRef.current.onRowRemoveSwipe !== undefined && isRowRemoveSwipe(start, end)) {
        // 行内左滑：先吞掉抬手 click，避免误打开文件夹；再交给页面判定是否露出。
        const key = keyFromEvent(event);
        const node = key.length > 0 ? callbacksRef.current.nodeByKey(key) : undefined;
        if (node) {
          suppressClickRef.current = true;
          callbacksRef.current.onRowRemoveSwipe?.(node);
        }
      }
    },
    onTouchCancel: () => {
      clearLongPress();
      startRef.current = null;
    },
  };

  const shouldSuppressClick = (): boolean => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return true;
    }
    return false;
  };

  /** 菜单关闭 / 菜单项操作后主动清零，避免 iOS 长按抬手无 click 时标志残留。 */
  const resetSuppressClick = (): void => {
    suppressClickRef.current = false;
  };

  return { listHandlers, shouldSuppressClick, resetSuppressClick };
}
