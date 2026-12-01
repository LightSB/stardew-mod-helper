// @vitest-environment jsdom
/**
 * 【v54/T01+T02】放宽返回手势阈值 + 7 常量冻结 + 四通道互斥。
 * 冻结口径与 v46:222-226 / v53:55-63 逐字一致：FM_GESTURE 7 键不可增删。
 */
import { describe, expect, it } from 'vitest';
import {
  FM_GESTURE,
  isSwipeBack,
  isRowRemoveSwipe,
  isLongPressMoveWithinTolerance,
  type TouchPoint,
} from '../src/hooks/useFMGesture';
import { FM_GESTURE_RELAXED, isSwipeBackRelaxed } from '../src/utils/fmGestureRelaxed';

describe('v54/T01 · FM_GESTURE 7 键与长度冻结', () => {
  it('旧 7 键与 length===7 逐字冻结，放宽常量不并入', () => {
    expect(FM_GESTURE.edgeStartX).toBe(30);
    expect(FM_GESTURE.minDeltaX).toBe(60);
    expect(FM_GESTURE.maxDeltaY).toBe(40);
    expect(FM_GESTURE.maxDurationMs).toBe(500);
    expect(FM_GESTURE.longPressMs).toBe(500);
    expect(FM_GESTURE.longPressMoveTolerance).toBe(10);
    expect(FM_GESTURE.rowRemoveMinDeltaX).toBe(64);
    expect(Object.keys(FM_GESTURE)).toHaveLength(7);
    // 放宽档独立对象，字段名/值不与冻结档混写。
    expect(FM_GESTURE_RELAXED.edgeStartX).toBe(45);
    expect(FM_GESTURE_RELAXED.minDeltaX).toBe(45);
    expect(FM_GESTURE_RELAXED.maxDeltaY).toBe(40);
    expect(FM_GESTURE_RELAXED.maxDurationMs).toBe(800);
    expect(Object.keys(FM_GESTURE_RELAXED)).toHaveLength(4);
  });
});

describe('v54/T01 · isSwipeBackRelaxed 边界', () => {
  const base: TouchPoint = { x: 45, y: 100, t: 1000 };
  const end = (x: number, y = 100, t = 1500): TouchPoint => ({ x, y, t });

  it('① 起手 x=45 命中 / x=46 不命中', () => {
    expect(isSwipeBackRelaxed(base, end(90))).toBe(true);   // ΔX=45，命中
    expect(isSwipeBackRelaxed({ ...base, x: 46 }, end(91))).toBe(false); // x=46，超起手阈值
  });

  it('② ΔX=45 命中 / ΔX=44 不命中', () => {
    expect(isSwipeBackRelaxed(base, end(90))).toBe(true);
    expect(isSwipeBackRelaxed(base, end(89))).toBe(false);
  });

  it('③ |ΔY|=39 命中 / |ΔY|=40 不命中', () => {
    expect(isSwipeBackRelaxed(base, end(100, 139))).toBe(true);
    expect(isSwipeBackRelaxed(base, end(100, 140))).toBe(false);
  });

  it('④ 时长 800ms 命中 / 801ms 不命中', () => {
    expect(isSwipeBackRelaxed({ ...base, t: 1000 }, end(100, 100, 1800))).toBe(true);
    expect(isSwipeBackRelaxed({ ...base, t: 1000 }, end(100, 100, 1801))).toBe(false);
  });

  it('⑤ 横向主导：斜向/纵向位移占比过高不命中', () => {
    // ΔX=45、|ΔY|=39 → 横向主导且未越 |ΔY| 上限，命中。
    expect(isSwipeBackRelaxed(base, end(90, 139))).toBe(true);
    // |ΔY|≥40 后无论方向均不接（横向主导 + |ΔY| 双重门控，锁死斜向误吞）。
    expect(isSwipeBackRelaxed(base, end(90, 144))).toBe(false);
    expect(isSwipeBackRelaxed(base, end(90, 56))).toBe(false);
    expect(isSwipeBackRelaxed(base, end(90, 200))).toBe(false);
  });

  it('⑥ duration 为负（时间倒流）不命中', () => {
    expect(isSwipeBackRelaxed({ ...base, t: 2000 }, end(100, 100, 1000))).toBe(false);
  });
});

describe('v54/T02 · 四通道互斥（旧档逐字不变）', () => {
  it('放宽档命中时，行内左滑移除档必不命中（符号互斥）', () => {
    const start: TouchPoint = { x: 40, y: 200, t: 1000 };
    const relaxedEnd: TouchPoint = { x: 90, y: 200, t: 1600 };
    expect(isSwipeBackRelaxed(start, relaxedEnd)).toBe(true);
    expect(isRowRemoveSwipe(start, relaxedEnd)).toBe(false); // ΔX=+50 > 0，不可能 ≤−64

    const removeEnd: TouchPoint = { x: -30, y: 200, t: 1100 }; // ΔX=−70
    expect(isRowRemoveSwipe(start, removeEnd)).toBe(true);
    expect(isSwipeBackRelaxed(start, removeEnd)).toBe(false);
  });

  it('旧档 isSwipeBack 边界逐字不变（未被放宽改写）', () => {
    const start: TouchPoint = { x: 20, y: 100, t: 1000 };
    expect(isSwipeBack(start, { x: 90, y: 105, t: 1400 })).toBe(true);
    expect(isSwipeBack(start, { x: 79, y: 105, t: 1400 })).toBe(false);
    expect(isSwipeBack({ ...start, x: 31 }, { x: 110, y: 105, t: 1400 })).toBe(false);
    // 放宽档能覆盖旧档命中的同一点（或关系），但不改写旧档判定。
    expect(isSwipeBackRelaxed(start, { x: 90, y: 105, t: 1400 })).toBe(true);
  });

  it('长按位移（≤10px）与纵向滚动（|ΔY|≥40）均不落入放宽档', () => {
    const start: TouchPoint = { x: 45, y: 100, t: 1000 };
    const longPressEnd: TouchPoint = { x: 50, y: 105, t: 1600 };
    expect(isLongPressMoveWithinTolerance(start, longPressEnd)).toBe(true);
    expect(isSwipeBackRelaxed(start, longPressEnd)).toBe(false); // ΔX=5 < 45
    // 纵向滚动位移大，既非长按也不判返回。
    expect(isSwipeBackRelaxed(start, { x: 60, y: 150, t: 1100 })).toBe(false);
  });
});
