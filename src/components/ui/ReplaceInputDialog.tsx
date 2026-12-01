/** 【v50/T02】替换输入弹窗：fixed 垂直居中 z-[60]，不受 iOS 键盘顶起影响。
 * 输入框常驻 DOM（v34 的 replace-input 契约），关闭时 display:none 且不暴露 role=dialog；
 * 打开时按 visualViewport 的可视区高度定位，键盘弹出后仍停留在可视区中部。 */
import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';

export interface ReplaceInputDialogProps {
  mode: 'one' | 'all' | null;
  value: string;
  onValueChange: (value: string) => void;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

interface ViewportBox {
  top: number;
  height: number;
}

export default function ReplaceInputDialog({
  mode,
  value,
  onValueChange,
  onConfirm,
  onCancel,
}: ReplaceInputDialogProps): ReactElement {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [box, setBox] = useState<ViewportBox>({ top: 0, height: 0 });
  const open = mode !== null;

  // visualViewport 在 iOS Safari 上随键盘收缩；无该 API 时退回 100dvh 居中。
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return undefined;
    }
    const update = (): void => {
      setBox({ top: viewport.offsetTop, height: viewport.height });
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  const containerStyle: CSSProperties = open
    ? {
        top: box.top,
        height: box.height > 0 ? box.height : '100dvh',
      }
    : { display: 'none' };

  return (
    <div
      className={`fixed inset-x-0 z-[60] flex items-center justify-center px-4 ${open ? '' : 'hidden'}`}
      style={containerStyle}
      role={open ? 'dialog' : undefined}
      aria-modal={open ? true : undefined}
      aria-label={open ? '输入替换内容' : undefined}
    >
      <div
        className="app-card w-full max-w-sm rounded-2xl border p-4"
        style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
      >
        <label
          htmlFor="replace-input-field"
          className="block text-xs font-semibold text-[var(--app-text)]"
        >
          替换为
        </label>
        <input
          id="replace-input-field"
          ref={inputRef}
          type="text"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              onConfirm(value);
            }
            if (event.key === 'Escape') {
              onCancel();
            }
          }}
          placeholder="替换为"
          aria-label="替换为"
          data-testid="replace-input"
          className="tap-target mt-2 w-full rounded-xl border px-3 text-xs text-[var(--app-text)] placeholder:text-[var(--app-muted)]"
          style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
        />
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            className="secondary-btn min-w-0 flex-1 text-xs"
            onClick={onCancel}
            aria-label="取消替换"
          >
            取消
          </button>
          <button
            type="button"
            className="primary-btn min-w-0 flex-1 text-xs"
            onClick={() => onConfirm(value)}
            aria-label="确定替换"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}
