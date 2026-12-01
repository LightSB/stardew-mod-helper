/**
 * 【v54/T01】放宽的左边缘右滑返回阈值：独立于冻结的 FM_GESTURE（7 键逐字不动）。
 * 主因：文件夹下钻后 Breadcrumb / ClipboardBar 位于 ul 之外，起手点更靠内且 iOS 边缘手势抢占，
 * 旧阈值（x≤30 / ΔX≥60 / ≤500ms）过严。放宽为 x≤45 / ΔX≥45 / ≤800ms，并要求横向主导。
 * 与行内左滑移除（ΔX≤−64）符号互斥；与长按（位移≤10）、纵向滚动（|ΔY|≥40）零串台。
 */
import type { TouchPoint } from '../hooks/useFMGesture';

/** 放宽阈值常量：独立对象，禁止并入 FM_GESTURE（后者 length===7 被断言冻结）。 */
export const FM_GESTURE_RELAXED = {
  edgeStartX: 45,
  minDeltaX: 45,
  maxDeltaY: 40,
  maxDurationMs: 800,
} as const;

/**
 * 放宽档返回判定（纯函数，单测锚点）。
 * 条件：起手 x≤45、ΔX≥45、|ΔY|<40、时长 ≤800ms、且横向位移 > 纵向位移（横向主导）。
 * duration>=0 防御时间倒流；与 isSwipeBack 旧档为「或」关系，不替换旧档。
 */
export function isSwipeBackRelaxed(start: TouchPoint, end: TouchPoint): boolean {
  const deltaX = end.x - start.x;
  const deltaY = Math.abs(end.y - start.y);
  const duration = end.t - start.t;
  return (
    start.x <= FM_GESTURE_RELAXED.edgeStartX &&
    deltaX >= FM_GESTURE_RELAXED.minDeltaX &&
    deltaY < FM_GESTURE_RELAXED.maxDeltaY &&
    duration >= 0 &&
    duration <= FM_GESTURE_RELAXED.maxDurationMs &&
    deltaX > deltaY
  );
}
