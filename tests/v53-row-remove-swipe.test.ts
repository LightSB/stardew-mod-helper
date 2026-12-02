/**
 * v53/T03 · 行移除手势与 eligibility 纯函数边界（§9）。
 * 【v58/Q1】minDeltaX 随右滑删除，常量由 7 键变 6 键；其余逐字冻结。
 * 【v58/问题12】isRowRemoveSwipe 防误开逻辑仍在工作，全部用例保留。
 */
import { describe, expect, it } from 'vitest';
import { FM_GESTURE, isRowRemoveSwipe, type TouchPoint } from '../src/hooks/useFMGesture';
import { canRemoveModByRow } from '../src/utils/fmRowRemove';
import type { VirtualNode } from '../src/types/workspace';

const start: TouchPoint = { x: 100, y: 200, t: 1000 };
const end = (x: number, y = 200, t = 1400): TouchPoint => ({ x, y, t });

function dir(overrides: Partial<VirtualNode> = {}): VirtualNode {
  return {
    ref: { modId: 'm1', nodeId: 'd1' },
    name: 'Docs',
    kind: 'dir',
    isMountPoint: false,
    size: 0,
    ...overrides,
  };
}

describe('v53/T03 · isRowRemoveSwipe 阈值边界', () => {
  it('① 起手 x=30 false / x=31 true', () => {
    expect(isRowRemoveSwipe({ ...start, x: 30 }, end(30 - 64))).toBe(false);
    expect(isRowRemoveSwipe({ ...start, x: 31 }, end(31 - 64))).toBe(true);
  });

  it('② ΔX=-63 false / -64 true', () => {
    expect(isRowRemoveSwipe(start, end(37))).toBe(false);
    expect(isRowRemoveSwipe(start, end(36))).toBe(true);
  });

  it('③ 右滑与边缘右滑均不命中（右滑返回通道已下线）', () => {
    expect(isRowRemoveSwipe(start, end(180))).toBe(false);
    expect(isRowRemoveSwipe({ ...start, x: 20 }, end(100))).toBe(false);
    // 符号互斥：左滑通道只接 ΔX≤-64。
    expect(isRowRemoveSwipe({ x: 20, y: 100, t: 0 }, end(100, 100, 0))).toBe(false);
    // ΔX=-63 不命中；-64 才命中（阈值边界见用例②），右滑方向永不命中。
    expect(isRowRemoveSwipe({ x: 100, y: 100, t: 0 }, end(37, 100, 0))).toBe(false);
  });

  it('④ |ΔY|=40 false / 39 true', () => {
    expect(isRowRemoveSwipe(start, end(36, 240))).toBe(false);
    expect(isRowRemoveSwipe(start, end(36, 239))).toBe(true);
  });

  it('⑤ 501ms false / 500ms true', () => {
    expect(isRowRemoveSwipe(start, end(36, 200, 1501))).toBe(false);
    expect(isRowRemoveSwipe(start, end(36, 200, 1500))).toBe(true);
  });

  it('旧 6 键逐字冻结，历史冻结键 minDeltaX 已删，长度 6', () => {
    expect(FM_GESTURE.edgeStartX).toBe(30);
    expect(FM_GESTURE.maxDeltaY).toBe(40);
    expect(FM_GESTURE.maxDurationMs).toBe(500);
    expect(FM_GESTURE.longPressMs).toBe(500);
    expect(FM_GESTURE.longPressMoveTolerance).toBe(10);
    expect(FM_GESTURE.rowRemoveMinDeltaX).toBe(64);
    expect(Object.keys(FM_GESTURE)).toHaveLength(6);
  });
});

describe('v53/T03 · canRemoveModByRow 白名单', () => {
  it('⑥ 真实目录与挂载点 true；文件 / 合成 / __archive__ / 空 modId false', () => {
    expect(canRemoveModByRow(dir())).toBe(true);
    expect(canRemoveModByRow(dir({ isMountPoint: true }))).toBe(true);
    expect(canRemoveModByRow(dir({ kind: 'file' }))).toBe(false);
    expect(canRemoveModByRow(dir({ isSynthetic: true }))).toBe(false);
    expect(canRemoveModByRow(dir({ ref: { modId: '__archive__', nodeId: 'a/b' } }))).toBe(false);
    expect(canRemoveModByRow(dir({ ref: { modId: '', nodeId: null } }))).toBe(false);
  });
});
