// @vitest-environment jsdom
/**
 * 【v54/T01+T02 · v58/T04】FM_GESTURE 冻结键 + 行内左滑防误开 + 长按位移容差。
 * 【v58/Q1】右滑返回整体下线：删 isSwipeBack / 放宽档，删历史冻结键 minDeltaX=60，
 * 常量由 7 键变 6 键；其余 6 键值与语义逐字不变。
 * 【v58/问题12】isRowRemoveSwipe 与 click suppress 的防误开逻辑仍在工作，用例必须保留。
 */
import { describe, expect, it } from 'vitest';
import {
  FM_GESTURE,
  isRowRemoveSwipe,
  isLongPressMoveWithinTolerance,
  type TouchPoint,
} from '../src/hooks/useFMGesture';

describe('v58/T04 · FM_GESTURE 6 键冻结', () => {
  it('历史冻结键调整：minDeltaX 随右滑删除，其余 6 键逐字冻结', () => {
    expect(FM_GESTURE.edgeStartX).toBe(30);
    expect(FM_GESTURE.maxDeltaY).toBe(40);
    expect(FM_GESTURE.maxDurationMs).toBe(500);
    expect(FM_GESTURE.longPressMs).toBe(500);
    expect(FM_GESTURE.longPressMoveTolerance).toBe(10);
    expect(FM_GESTURE.rowRemoveMinDeltaX).toBe(64);
    expect(Object.keys(FM_GESTURE)).toHaveLength(6);
  });
});

describe('v53/T03 · isRowRemoveSwipe 阈值边界（防误开仍在工作）', () => {
  const base: TouchPoint = { x: 45, y: 100, t: 1000 };
  const end = (x: number, y = 100, t = 1500): TouchPoint => ({ x, y, t });

  it('① 起手 x=30 false / x=31 true', () => {
    expect(isRowRemoveSwipe({ ...base, x: 30 }, end(-34))).toBe(false);
    expect(isRowRemoveSwipe({ ...base, x: 31 }, end(-33))).toBe(true);
  });

  it('② ΔX=-63 false / -64 true', () => {
    expect(isRowRemoveSwipe(base, end(-18))).toBe(false);
    expect(isRowRemoveSwipe(base, end(-19))).toBe(true);
  });

  it('③ |ΔY|=39 命中 / 40 不命中；501ms 不命中', () => {
    expect(isRowRemoveSwipe(base, end(-19, 139))).toBe(true);
    expect(isRowRemoveSwipe(base, end(-19, 140))).toBe(false);
    expect(isRowRemoveSwipe(base, end(-19, 100, 1501))).toBe(false);
  });

  it('④ 右滑（ΔX>0）永不命中行内左滑防误开通道', () => {
    expect(isRowRemoveSwipe(base, end(90))).toBe(false);
    expect(isRowRemoveSwipe({ ...base, x: 20 }, end(100))).toBe(false);
  });
});

describe('v54/T02 · 长按与左滑通道互斥', () => {
  it('长按位移（≤10px）与纵向滚动（|ΔY|≥40）均不落入防误开左滑通道', () => {
    const start: TouchPoint = { x: 45, y: 100, t: 1000 };
    const longPressEnd: TouchPoint = { x: 50, y: 105, t: 1600 };
    expect(isLongPressMoveWithinTolerance(start, longPressEnd)).toBe(true);
    expect(isRowRemoveSwipe(start, longPressEnd)).toBe(false); // ΔX=5 < 64
    // 纵向滚动位移大，既非长按也不落防误开左滑。
    expect(isRowRemoveSwipe(start, { x: 60, y: 150, t: 1100 })).toBe(false);
  });
});
