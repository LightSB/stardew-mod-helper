/**
 * 编辑器文本搜索/替换：大小写不敏感、纯 indexOf 逐段匹配（不构造正则，避免 `[`、`(` 等特殊字符报错）。
 * 两个全文编辑弹窗共用，保证计数、定位与替换口径一致。
 */
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { charWidthFromFontSize, countVisualRows, estimateColumns } from '../utils/editorGutter';

/** 一处匹配在全文中的半开区间 [start, end)。 */
export interface TextMatch {
  start: number;
  end: number;
}

export interface TextSearchResult {
  query: string;
  setQuery: (value: string) => void;
  matches: readonly TextMatch[];
  count: number;
  /** 当前匹配序号（0 起）；未定位为 -1。 */
  activeIndex: number;
  /** 空关键词时为空串；无匹配为「无匹配」；否则为「当前 / 总数」。 */
  countLabel: string;
  /** direction=1 下一个、-1 上一个；首尾循环并选中 textarea 中的对应片段，同时滚动到可视区。 */
  move: (direction: 1 | -1) => void;
  /** 替换当前匹配（未定位则替换第一个），返回新文本；无意义变更返回原文。 */
  replaceOne: (replacement: string) => string;
  /** 从后往前替换全部匹配，返回新文本；无意义变更返回原文。 */
  replaceAll: (replacement: string) => string;
}

/** 在 text 中找出 query 的所有非重叠匹配；空关键词返回空数组。 */
export function findTextMatches(text: string, query: string): TextMatch[] {
  if (query.length === 0 || text.length === 0) {
    return [];
  }
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const matches: TextMatch[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, from);
    if (found < 0) {
      break;
    }
    matches.push({ start: found, end: found + needle.length });
    from = found + needle.length;
  }
  return matches;
}

/**
 * 按「可视行号」估算目标滚动位置，保证 setSelectionRange 选中的片段进入 textarea 可视区。
 * 【v55/T03】软换行后一个逻辑行可能占多个可视行，滚动目标改用与行号一致的
 * countVisualRows 计数；setSelectionRange 的入参仍是原始 offset，零变化。
 * 实时读取 computed 样式：line-height 可能是 px（如 26px）或无单位倍数（如 1.5），后者需乘以字号。
 */
function revealMatch(textarea: HTMLTextAreaElement, start: number): void {
  const style = window.getComputedStyle(textarea);
  const rawLineHeight = style.lineHeight;
  const parsedLineHeight = Number.parseFloat(rawLineHeight);
  const fontSize = Number.parseFloat(style.fontSize) || 16;
  const safeLineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0
    ? (rawLineHeight.includes('px') ? parsedLineHeight : parsedLineHeight * fontSize)
    : fontSize * 1.5;
  // 软换行列数由 textarea 宽度 / 单字符宽推导；无宽度（jsdom）时退化，可视行数=逻辑行数。
  const padL = Number.parseFloat(style.paddingLeft) || 0;
  const padR = Number.parseFloat(style.paddingRight) || 0;
  const maxCols = estimateColumns(charWidthFromFontSize(fontSize), textarea.clientWidth - padL - padR);
  // 目标 offset 之前的可视行数（含起始行），与 buildWrappedLineNumbers 同一计数口径。
  const visualRows = Math.max(1, countVisualRows(textarea.value, maxCols, start));
  const target = (visualRows - 1) * safeLineHeight - textarea.clientHeight / 2 + safeLineHeight;
  textarea.scrollTop = Math.max(0, target);
}

/**
 * 文本搜索/替换状态。textareaRef 仅用于 focus / setSelectionRange / 滚动，不参与渲染状态。
 * 关键词变化时重置定位；文本变化后越界的旧序号自动视为未定位。
 */
export function useTextSearch(
  text: string,
  textareaRef: RefObject<HTMLTextAreaElement>,
): TextSearchResult {
  const [query, setQueryState] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const matches = useMemo<readonly TextMatch[]>(
    () => findTextMatches(text, query),
    [text, query],
  );
  const safeIndex = activeIndex >= 0 && activeIndex < matches.length ? activeIndex : -1;

  const setQuery = useCallback((value: string): void => {
    setQueryState(value);
    setActiveIndex(-1);
  }, []);

  const move = useCallback(
    (direction: 1 | -1): void => {
      if (matches.length === 0) {
        return;
      }
      const nextIndex = direction === 1
        ? (safeIndex + 1) % matches.length
        : (safeIndex <= 0 ? matches.length - 1 : safeIndex - 1);
      setActiveIndex(nextIndex);

      const match = matches[nextIndex];
      const textarea = textareaRef.current;
      if (match && textarea) {
        // 【v54/T03】去掉 focus()：不弹键盘、不触发 textarea:focus 的 16px 放大、
        // 行号与正文不错位。setSelectionRange / revealMatch 算法逐字保留。
        textarea.setSelectionRange(match.start, match.end);
        revealMatch(textarea, match.start);
      }
    },
    [matches, safeIndex, textareaRef],
  );

  const replaceOne = useCallback(
    (replacement: string): string => {
      if (query.length === 0 || matches.length === 0) {
        return text;
      }
      const index = safeIndex >= 0 ? safeIndex : 0;
      const match = matches[index];
      if (!match || text.slice(match.start, match.end) === replacement) {
        return text;
      }
      setActiveIndex(index);
      return text.slice(0, match.start) + replacement + text.slice(match.end);
    },
    [matches, query.length, safeIndex, text],
  );

  const replaceAll = useCallback(
    (replacement: string): string => {
      if (query.length === 0 || matches.length === 0) {
        return text;
      }
      if (matches.every((match) => text.slice(match.start, match.end) === replacement)) {
        return text;
      }
      let result = text;
      // 从后往前替换，已处理位置位于当前区间之后，不会让前面的 offset 失效。
      for (let index = matches.length - 1; index >= 0; index -= 1) {
        const match = matches[index];
        if (text.slice(match.start, match.end) === replacement) {
          continue;
        }
        result = result.slice(0, match.start) + replacement + result.slice(match.end);
      }
      setActiveIndex(-1);
      return result;
    },
    [matches, query.length, text],
  );

  const countLabel = query.length === 0
    ? ''
    : matches.length === 0
      ? '无匹配'
      : `${safeIndex + 1} / ${matches.length}`;

  return {
    query,
    setQuery,
    matches,
    count: matches.length,
    activeIndex: safeIndex,
    countLabel,
    move,
    replaceOne,
    replaceAll,
  };
}
