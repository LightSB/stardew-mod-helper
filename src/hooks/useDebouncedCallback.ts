/**
 * R57：泛型防抖回调。callback 通过 ref 同步，避免闭包过期；
 * invoke 重排计时器；cancel 供清空 Key / 卸载时即时取消。
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';

export interface DebouncedCallback<A extends unknown[]> {
  /** 每次调用清除旧计时器并重排；到点执行最新 callback */
  invoke: (...args: A) => void;
  /** 立即取消未到点的计时（清空 Key / 卸载时用） */
  cancel: () => void;
}

export function useDebouncedCallback<A extends unknown[]>(
  callback: (...args: A) => void,
  delayMs: number,
): DebouncedCallback<A> {
  const callbackRef = useRef(callback);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 每次渲染同步最新 callback，避免防抖到点时执行过期闭包
  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  const cancel = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const invoke = useCallback(
    (...args: A): void => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        callbackRef.current(...args);
      }, delayMs);
    },
    [delayMs],
  );

  // 卸载清理：零计时器泄漏；对象保持引用稳定，便于调用方放进 effect 依赖
  useEffect(() => () => cancel(), [cancel]);

  return useMemo<DebouncedCallback<A>>(() => ({ invoke, cancel }), [invoke, cancel]);
}
