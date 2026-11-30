/**
 * 【v47/T02】文件管理器多选会话态状态机：fmSelectedNodeKeys（第五套）的唯一 UI 写入口。
 * - phase 只存组件内 useState，不进 WorkspaceState、不持久化；
 * - enter/exit/clear 收口退出语义；exit 与 clear 只调 clearFMSelection，零触碰其余四套；
 * - 批量全选复用 reducer 既有 SET_FM_SELECTION（经 actions.setFMSelection），不新增 reducer action。
 */
import { useCallback, useMemo, useState } from 'react';
import { useApp } from './useAppState';

export type FMSelectPhase = 'idle' | 'selecting';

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

/** 批量写入口：旧调用点 / 测试 mock 未提供 setFMSelection 时退化为逐项复用已有时。 */
type BatchSelectionAction = (keys: string[], selected: boolean) => void;

export default function useFMSelection(): FMSelectionApi {
  const { state, actions } = useApp();
  const [phase, setPhase] = useState<FMSelectPhase>('idle');
  const selectedKeys: string[] = Array.isArray(state.fmSelectedNodeKeys) ? state.fmSelectedNodeKeys : [];
  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const batchAction = (actions as typeof actions & { setFMSelection?: BatchSelectionAction }).setFMSelection;
  const setSelection: BatchSelectionAction = useCallback((keys, selected) => {
    const safeKeys = (Array.isArray(keys) ? keys : []).filter(
      (key): key is string => typeof key === 'string' && key.length > 0,
    );
    if (typeof batchAction === 'function') {
      batchAction(safeKeys, selected);
      return;
    }
    for (const key of safeKeys) {
      actions.fmToggleSelect(key, selected);
    }
  }, [actions, batchAction]);

  const isSelected = useCallback((key: string): boolean => selectedSet.has(key), [selectedSet]);

  const enter = useCallback((): void => {
    setPhase('selecting');
  }, []);

  const exit = useCallback((): void => {
    actions.clearFMSelection();
    setPhase('idle');
  }, [actions]);

  const toggle = useCallback((key: string, on: boolean): void => {
    actions.fmToggleSelect(key, on);
  }, [actions]);

  const selectAll = useCallback((keys: string[]): void => {
    setSelection(keys, true);
  }, [setSelection]);

  const invert = useCallback((keys: string[]): void => {
    const safeKeys = (Array.isArray(keys) ? keys : []).filter(
      (key): key is string => typeof key === 'string' && key.length > 0,
    );
    for (const key of safeKeys) {
      actions.fmToggleSelect(key, !selectedSet.has(key));
    }
  }, [actions, selectedSet]);

  const clear = useCallback((): void => {
    actions.clearFMSelection();
    setPhase('idle');
  }, [actions]);

  return {
    phase,
    isSelected,
    selectedCount: selectedKeys.length,
    enter,
    exit,
    toggle,
    selectAll,
    invert,
    clear,
  };
}
