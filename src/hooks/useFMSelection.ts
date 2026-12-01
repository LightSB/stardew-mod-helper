/**
 * 【v47 → v48/T04】文件管理器多选会话态适配器。
 * v48 起唯一勾选写入口是 useUnifiedSelection；本 Hook 只做 node 作用域适配，
 * 对外签名与行为逐字不变（exit / clear 只调 clearFMSelection，零触碰其余四套），
 * 保证 v47 直接挂载本 Hook 的测试继续全绿。
 */
import { useCallback } from 'react';
import { fromLegacyKey } from '../utils/selectionKeys';
import useUnifiedSelection, { type UnifiedPhase } from './useUnifiedSelection';

export type FMSelectPhase = UnifiedPhase;

export interface FMSelectionApi {
  phase: FMSelectPhase;
  isSelected(key: string): boolean;
  selectedCount: number;
  enter(): void;
  exit(): void;
  toggle(key: string, on: boolean): void;
  selectAll(keys: string[]): void;
  invert(keys: string[]): void;
  clear(): void;
}

/** 第五套旧裸键（refToKey）→ 统一 node 键。 */
const nodeKey = (key: string) => fromLegacyKey('node', key);

export default function useFMSelection(): FMSelectionApi {
  const unified = useUnifiedSelection();

  const isSelected = useCallback((key: string): boolean => unified.isSelected(nodeKey(key)), [unified.isSelected]);

  const enter = useCallback((): void => {
    unified.enter('node');
  }, [unified.enter]);

  const exit = useCallback((): void => {
    unified.exit('node');
  }, [unified.exit]);

  const toggle = useCallback((key: string, on: boolean): void => {
    unified.toggle(nodeKey(key), on);
  }, [unified.toggle]);

  const selectAll = useCallback((keys: string[]): void => {
    unified.selectAll((Array.isArray(keys) ? keys : []).map(nodeKey));
  }, [unified.selectAll]);

  /** 旧契约：invert 逐项 fmToggleSelect（不走批量 action）。 */
  const invert = useCallback((keys: string[]): void => {
    for (const key of Array.isArray(keys) ? keys : []) {
      const unifiedKey = nodeKey(key);
      unified.toggle(unifiedKey, !unified.isSelected(unifiedKey));
    }
  }, [unified.isSelected, unified.toggle]);

  const clear = useCallback((): void => {
    unified.clear('node');
  }, [unified.clear]);

  return {
    phase: unified.phase,
    isSelected,
    selectedCount: unified.count('node'),
    enter,
    exit,
    toggle,
    selectAll,
    invert,
    clear,
  };
}
