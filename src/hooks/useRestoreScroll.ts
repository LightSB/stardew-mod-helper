/**
 * 【v15/R1/R1-d】列表回到前台时恢复滚动位置。
 *
 * 组件在「浏览态」只是条件渲染切换为 FileTreeExplorer，并未卸载，
 * 因此 consumed 守卫不能永久为 true：每次进入浏览（enabled=false）时重置，
 * 回到列表（enabled=true）后可再次消费，支持连续多轮浏览。
 * 语义保持：同一次列表态内只消费一次，y<=0 不跳位。
 */
import { useLayoutEffect, useRef } from 'react';

export function useRestoreScroll(y: number, enabled: boolean, onConsumed: () => void): void {
  const consumed = useRef(false);
  const onConsumedRef = useRef(onConsumed);
  onConsumedRef.current = onConsumed;

  useLayoutEffect(() => {
    if (!enabled) {
      // 进入浏览态：重置一次性守卫，为下一轮关闭后的恢复做准备。
      consumed.current = false;
      return;
    }
    if (consumed.current || !Number.isFinite(y) || y <= 0) {
      return;
    }
    consumed.current = true;
    const documentHeight = typeof document === 'undefined' ? 0 : document.documentElement.scrollHeight;
    const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight;
    const maxScroll = Math.max(documentHeight - viewportHeight, 0);
    window.scrollTo(0, Math.min(y, maxScroll));
    onConsumedRef.current();
  }, [y, enabled]);
}
