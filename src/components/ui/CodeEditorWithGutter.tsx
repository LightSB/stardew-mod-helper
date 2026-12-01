/** 【v50/T02】行号 + 正文：一个元素承载全部行号（单文本节点），textarea wrap="off" 保证 1:1，滚动同步。
 * 等宽字体加在父容器 .editor-code，textarea 仍保留 text-[11px] 与 fontFamily:'inherit'（v32 字体契约）。 */
import { useRef, type ReactElement, type RefObject } from 'react';

export interface CodeEditorWithGutterProps {
  text: string;
  lineNumbers: string;
  textareaRef: RefObject<HTMLTextAreaElement>;
  textareaTestId: string;
  ariaLabel: string;
  onChange: (value: string) => void;
}

export default function CodeEditorWithGutter({
  text,
  lineNumbers,
  textareaRef,
  textareaTestId,
  ariaLabel,
  onChange,
}: CodeEditorWithGutterProps): ReactElement {
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const syncScroll = (): void => {
    const textarea = textareaRef.current;
    const gutter = gutterRef.current;
    if (textarea && gutter) {
      gutter.scrollTop = textarea.scrollTop;
    }
  };

  return (
    <div
      className="editor-code mt-3 flex min-h-0 flex-1 overflow-hidden rounded-xl border"
      style={{
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        borderColor: 'var(--app-border)',
        backgroundColor: 'var(--app-surface)',
      }}
    >
      {/* 单个文本节点 + whitespace-pre：与 pre 等价的行号列，但不占用 <pre> 语义（v12/v17 用它区分只读预览）。 */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="editor-gutter m-0 shrink-0 select-none overflow-hidden whitespace-pre border-r px-2 py-2 text-right text-[11px] leading-relaxed text-[var(--app-muted)]"
        style={{ borderColor: 'var(--app-border)' }}
      >
        {lineNumbers}
      </div>
      <textarea
        ref={textareaRef}
        className="modal-scroll max-h-none min-h-0 w-full flex-1 resize-none overflow-y-auto overflow-x-auto bg-transparent px-3 py-2 text-[11px] leading-relaxed text-[var(--app-text)]"
        style={{
          userSelect: 'text',
          fontFamily: 'inherit',
        }}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onScroll={syncScroll}
        wrap="off"
        spellCheck={false}
        aria-label={ariaLabel}
        data-testid={textareaTestId}
      />
    </div>
  );
}
