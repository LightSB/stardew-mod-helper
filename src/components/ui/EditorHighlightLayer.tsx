/**
 * 【v55/T03】编辑器搜索关键词只读高亮叠加层。
 * 位于 textarea 下层（absolute inset-0 / pointer-events-none / aria-hidden），
 * 与 textarea 使用完全相同的字体、字号、行高、padding、white-space、overflow-wrap，
 * 用与正文一致的 CSS 变量驱动，保证 mark 背景与字符位置逐字对齐。
 * 仅用 React 节点切片输出，禁止 dangerouslySetInnerHTML；
 * 文字色透明（只留背景），正文仍由 textarea 绘制，杜绝双份文字与字重漂移。
 */
import { useMemo, type ReactElement, type RefObject } from 'react';
import type { TextMatch } from '../../hooks/useTextSearch';

export interface EditorHighlightLayerProps {
  text: string;
  matches: readonly TextMatch[];
  activeIndex: number;
  /** 供 textarea 滚动时同步 scrollTop（软换行后 scrollLeft 恒 0）。 */
  layerRef?: RefObject<HTMLDivElement>;
}

/** 把 text 按 [start,end) 切片，输出文本片段 + <mark>；无匹配时只输出纯文本。 */
export default function EditorHighlightLayer({
  text,
  matches,
  activeIndex,
  layerRef,
}: EditorHighlightLayerProps): ReactElement {
  const nodes = useMemo<ReactElement[]>(() => {
    const result: ReactElement[] = [];
    let cursor = 0;
    matches.forEach((match, index) => {
      const start = Math.max(cursor, Math.min(match.start, text.length));
      const end = Math.max(start, Math.min(match.end, text.length));
      if (start > cursor) {
        result.push(<span key={`t-${index}`}>{text.slice(cursor, start)}</span>);
      }
      if (end > start) {
        result.push(
          <mark
            key={`m-${index}`}
            className={index === activeIndex ? 'editor-match editor-match--active' : 'editor-match'}
          >
            {text.slice(start, end)}
          </mark>,
        );
      }
      cursor = end;
    });
    if (cursor < text.length) {
      result.push(<span key="tail">{text.slice(cursor)}</span>);
    }
    // 末尾补一个换行保证末行高度与 textarea 一致（textarea 常以换行结尾）。
    result.push(<span key="eol">{'\n'}</span>);
    return result;
  }, [text, matches, activeIndex]);

  return (
    <div ref={layerRef} className="editor-highlight-layer" aria-hidden="true">
      {nodes}
    </div>
  );
}
