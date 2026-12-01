/** 【v50 / v55】行号 + 正文：单元素承载全部行号（单文本节点），软换行后按可视行生成行号。
 * 【v55/T03】textarea 下层叠加只读高亮层（mark），普通绿底/当前琥珀底；pointer-events:none、
 * 滚动同步、光标零影响，禁 dangerouslySetInnerHTML。三文本层同用 --editor-code-font-size / line-height。
 * 等宽字体加在父容器 .editor-code；软换行 wrap="soft" + white-space:pre-wrap + overflow-wrap:break-word，
 * 画面限制在手机屏内，不横向滑动。 */
import { useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import type { TextMatch } from '../../hooks/useTextSearch';
import { buildWrappedLineNumbers, charWidthFromFontSize, estimateColumns } from '../../utils/editorGutter';
import EditorHighlightLayer from './EditorHighlightLayer';

export interface CodeEditorWithGutterProps {
  text: string;
  /** 逻辑行号（单文本节点）；无宽度时用作回退，实测列数后按可视行重算。 */
  lineNumbers: string;
  matches: readonly TextMatch[];
  activeIndex: number;
  textareaRef: RefObject<HTMLTextAreaElement>;
  textareaTestId: string;
  ariaLabel: string;
  onChange: (value: string) => void;
}

export default function CodeEditorWithGutter({
  text,
  lineNumbers,
  matches,
  activeIndex,
  textareaRef,
  textareaTestId,
  ariaLabel,
  onChange,
}: CodeEditorWithGutterProps): ReactElement {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // 测量列数：jsdom / 首帧无宽度时 maxCols=NaN → 退化为逻辑行号（v50 断言继续成立）。
  const [maxCols, setMaxCols] = useState<number>(Number.NaN);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const textarea = textareaRef.current;
    if (!wrap || !textarea) {
      return undefined;
    }
    const measure = (): void => {
      const style = window.getComputedStyle(textarea);
      const fontSize = Number.parseFloat(style.fontSize);
      const padL = Number.parseFloat(style.paddingLeft) || 0;
      const padR = Number.parseFloat(style.paddingRight) || 0;
      const charWidth = charWidthFromFontSize(fontSize);
      const available = wrap.clientWidth - padL - padR;
      setMaxCols(estimateColumns(charWidth, available));
    };
    measure();
    // ResizeObserver 兼容守卫：老 WebView / jsdom 无该 API 时保留首帧（退化）值。
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer && wrap) {
      observer.observe(wrap);
    }
    return () => observer?.disconnect();
  }, [textareaRef]);

  /** 用实测列数生成可视行号；无宽度时回退上层传入的 wrappedLineNumbers 或逻辑行号。 */
  const effectiveLineNumbers = Number.isFinite(maxCols)
    ? buildWrappedLineNumbers(text, maxCols)
    : lineNumbers;

  const syncScroll = (): void => {
    const textarea = textareaRef.current;
    const gutter = gutterRef.current;
    const highlight = highlightRef.current;
    if (textarea && gutter) {
      gutter.scrollTop = textarea.scrollTop;
    }
    // 软换行后 scrollLeft 恒 0，只需同步纵向。
    if (textarea && highlight) {
      highlight.scrollTop = textarea.scrollTop;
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
        className="editor-gutter m-0 shrink-0 select-none overflow-hidden whitespace-pre border-r px-2 py-2 text-right text-[var(--app-muted)]"
        style={{
          borderColor: 'var(--app-border)',
          fontSize: 'var(--editor-code-font-size)',
          lineHeight: 'var(--editor-code-line-height)',
        }}
      >
        {effectiveLineNumbers}
      </div>
      {/* 输入区：高亮层在下、textarea 在上，同字体/字号/行高/padding/换行策略。 */}
      <div ref={wrapRef} className="editor-input-wrap relative flex min-w-0 flex-1 overflow-hidden">
        <EditorHighlightLayer
          text={text}
          matches={matches}
          activeIndex={activeIndex}
          layerRef={highlightRef}
        />
        <textarea
          ref={textareaRef}
          className="editor-code-textarea relative h-full w-full flex-1 resize-none overflow-y-auto overflow-x-hidden bg-transparent px-3 py-2 text-[var(--app-text)]"
          style={{
            userSelect: 'text',
            fontFamily: 'inherit',
            fontSize: 'var(--editor-code-font-size)',
            lineHeight: 'var(--editor-code-line-height)',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'break-word',
            wordBreak: 'break-word',
          }}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onScroll={syncScroll}
          wrap="soft"
          spellCheck={false}
          aria-label={ariaLabel}
          data-testid={textareaTestId}
        />
      </div>
    </div>
  );
}
