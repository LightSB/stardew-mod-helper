/**
 * 【v18】manifest.json 容错解析底座（唯一判定源）。
 *
 * 设计约束（DESIGN-v18 §3.3 / §6）：
 * 1. 先严格 JSON.parse，成功即原路径零行为变化；失败才启用词法扫描。
 * 2. scanJsonc 只剥离三种扩展：// 行注释、块注释（斜杠星开闭）、数组/对象尾逗号。
 * 3. 等长空格占位，块注释内 \n 原样保留，字符串内裸换行等长转空格；sanitized 与原文同行同列。
 * 4. 字符串状态机区分字符串内外，字符串内 //、块注释符、转义引号原样保留。
 * 5. 行列只由 index + lineStarts 二分计算；全链路不读 String(error) / error.message。
 * 6. 零依赖、零网络、纯函数。
 */
import type { Manifest, ManifestIssueDetail } from '../types/workspace';

/** 错误类别；决定中文 hint 文案，与原生异常文本完全解耦。 */
export type IssueCategory =
  | 'empty'
  | 'not-object'
  | 'unterminated-string'
  | 'unterminated-block-comment'
  | 'single-quote-not-supported'
  | 'invalid-key'
  | 'bracket-mismatch'
  | 'missing-separator'
  | 'extra-comma'
  | 'syntax-error';

/** IssueCategory → 中文 hint（DESIGN-v18 §3.6，统一以 "manifest.json " 开头）。 */
export const ISSUE_HINTS: Readonly<Record<IssueCategory, string>> = Object.freeze({
  empty: 'manifest.json 文件为空，请确认已写入 JSON 内容',
  'not-object': 'manifest.json 顶层必须是 JSON 对象（请用 { } 包裹）',
  'unterminated-string': 'manifest.json 字符串缺少结束双引号，请检查引号是否成对',
  'unterminated-block-comment': 'manifest.json 的块注释 /* 没有结束符 */',
  'single-quote-not-supported': 'manifest.json 使用了单引号；请改为标准 JSON 的双引号',
  'invalid-key': 'manifest.json 的键名必须使用双引号，裸键或单引号键不受支持',
  'bracket-mismatch': 'manifest.json 的括号 / 花括号不匹配，请检查配对',
  'missing-separator': 'manifest.json 缺少逗号或冒号等分隔符',
  'extra-comma': 'manifest.json 出现了多余的分隔符（逗号 / 冒号）',
  'syntax-error': 'manifest.json 语法错误，请检查括号 / 引号 / 逗号',
});

/** 扫描期首个可疑点；index 为原文 0-based 下标，唯一坐标基准。 */
export interface RawIssue {
  index: number;
  category: IssueCategory;
}

/** 词法扫描产出：等长占位文本 + 恒等位置映射 + 行首表 + 首个可疑点。 */
export interface JsoncScanResult {
  /** 等长空格占位后的文本，与原文逐字符对齐、换行保留 */
  sanitized: string;
  /** sanitized[i] ↔ 原文下标的映射；等长策略下为恒等映射，保留字段以备后续非等长策略 */
  positions: number[];
  /** 原文每行首字符的 0-based 下标，供二分计算行列 */
  lineStarts: number[];
  /** 扫描期首个可疑点（原文下标 + 类别） */
  firstIssue: RawIssue | null;
}

/** 成功：normalizedText 保证为严格合法 JSON（严格输入=原文；容错输入=剥离后文本）。 */
export type JsoncParseOk = {
  ok: true;
  manifest: Manifest;
  normalizedText: string;
};

/** 失败：error 即 SkippedItem.issueDetail 的载体，reason 对接 ManifestTextParse。 */
export type JsoncParseFail = {
  ok: false;
  reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT';
  error: ManifestIssueDetail;
};

export type JsoncParseResult = JsoncParseOk | JsoncParseFail;

/** 供 catch 无损取用 detail / reason；message 已是中文概述，绝不拼接原生 error。 */
export class ManifestParseIssueError extends Error {
  readonly detail: ManifestIssueDetail;
  readonly reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT';

  constructor(detail: ManifestIssueDetail, reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT') {
    super(buildErrorMessage(detail, reason));
    this.name = 'ManifestParseIssueError';
    this.detail = detail;
    this.reason = reason;
    // ES2020 target 下也应保证跨构造器 instanceof 稳定（打包器降级时有用）。
    Object.setPrototypeOf(this, ManifestParseIssueError.prototype);
  }
}

/** 中文概述：可定位时带行列，不可定位时给固定兜底文案。 */
function buildErrorMessage(
  detail: ManifestIssueDetail,
  reason: 'INVALID_JSON' | 'NOT_JSON_OBJECT',
): string {
  if (detail.line !== undefined && detail.column !== undefined) {
    return `manifest.json 语法错误（第 ${detail.line} 行第 ${detail.column} 列）`;
  }
  if (reason === 'NOT_JSON_OBJECT') {
    return ISSUE_HINTS['not-object'];
  }
  return ISSUE_HINTS['syntax-error'];
}

/** 原文行首表（0-based）；CRLF 下 \r 不计为换行（DESIGN-v18 A6）。 */
function computeLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      starts.push(index + 1);
    }
  }
  return starts;
}

/** 在 lineStarts 上二分找到 index 所属行下标 r（0-based）。 */
function findLineIndex(lineStarts: number[], index: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lineStarts[mid] <= index) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

/** 取出错行整行（去末尾 \r）；> 240 字符时以出错列为中心 ±120 截断并加省略号。 */
function buildExcerpt(text: string, lineStarts: number[], index: number): string {
  const lineIndex = findLineIndex(lineStarts, index);
  const lineStart = lineStarts[lineIndex];
  const nextStart = lineStarts[lineIndex + 1] ?? text.length;
  let line = text.slice(lineStart, nextStart);
  // 行首表按 \n 切分，CRLF 下整行末尾带 \r\n；两者都要去掉，避免片段尾部出现控制字符。
  line = line.replace(/\r?\n$/, '').replace(/\r$/, '');
  if (line.length <= 240) {
    return line;
  }
  const columnIndex = Math.max(0, Math.min(line.length - 1, index - lineStart));
  const start = Math.max(0, columnIndex - 120);
  const end = Math.min(line.length, columnIndex + 121);
  let excerpt = line.slice(start, end);
  if (start > 0) {
    excerpt = `…${excerpt}`;
  }
  if (end < line.length) {
    excerpt = `${excerpt}…`;
  }
  return excerpt;
}

/** index + lineStarts 二分 → 1-based 行列 / excerpt / 中文 hint。 */
export function locateIssue(
  text: string,
  index: number,
  category: IssueCategory,
): ManifestIssueDetail {
  const lineStarts = computeLineStarts(text);
  const safeIndex = Math.max(0, Math.min(text.length, index));
  const lineIndex = findLineIndex(lineStarts, safeIndex);
  return {
    line: lineIndex + 1,
    column: safeIndex - lineStarts[lineIndex] + 1,
    excerpt: buildExcerpt(text, lineStarts, safeIndex),
    hint: ISSUE_HINTS[category],
  };
}

/**
 * 词法状态扫描：等长空格占位保留行列，字符串内 / 外状态区分。
 * 仅识别字符串外的 // 行注释、块注释（斜杠星开闭）、紧跟 } / ] 的尾逗号。
 */
export function scanJsonc(text: string): JsoncScanResult {
  const length = text.length;
  const output: string[] = new Array<string>(length);
  const positions: number[] = new Array<number>(length);
  for (let index = 0; index < length; index += 1) {
    output[index] = text[index];
    positions[index] = index;
  }
  const lineStarts = computeLineStarts(text);
  let firstIssue: RawIssue | null = null;
  const markIssue = (index: number, category: IssueCategory): void => {
    if (firstIssue === null) {
      firstIssue = { index, category };
    }
  };

  let inString = false;
  let escaped = false;
  let stringStart = -1;
  let lastSignificant = '';
  let lastSignificantIndex = -1;

  for (let index = 0; index < length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
        stringStart = -1;
        lastSignificant = '"';
        lastSignificantIndex = index;
      } else if (char === '\n' || char === '\r') {
        // 字符串内裸换行（SMAPI 宽松解析器容忍）：等长替换为空格。
        // 1) 保持 sanitized 与原文逐字符对齐，positions 恒等映射与 lineStarts 行列口径不变；
        // 2) 让 diagnoseStructure 的 readStringEnd 不再把跨行字符串误判为未闭合。
        // escaped=true 时走首分支原样保留，避免破坏合法转义；块注释分支在字符串外，不受影响。
        output[index] = ' ';
      }
      continue;
    }

    // 行注释：从 // 到换行前全部置空格；换行本身留给下一轮，行号不变。
    if (char === '/' && text[index + 1] === '/') {
      output[index] = ' ';
      output[index + 1] = ' ';
      index += 2;
      while (index < length && text[index] !== '\n') {
        output[index] = ' ';
        index += 1;
      }
      index -= 1;
      continue;
    }

    // 块注释：整段置空格，内部 \n 必须原样保留；到 EOF 未闭合记为 firstIssue。
    if (char === '/' && text[index + 1] === '*') {
      const commentStart = index;
      output[index] = ' ';
      output[index + 1] = ' ';
      index += 2;
      let closed = false;
      while (index < length) {
        if (text[index] === '*' && text[index + 1] === '/') {
          output[index] = ' ';
          output[index + 1] = ' ';
          index += 1;
          closed = true;
          break;
        }
        if (text[index] !== '\n') {
          output[index] = ' ';
        }
        index += 1;
      }
      if (!closed) {
        markIssue(commentStart, 'unterminated-block-comment');
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      escaped = false;
      stringStart = index;
      lastSignificant = '"';
      lastSignificantIndex = index;
      continue;
    }

    if (char === "'") {
      markIssue(index, 'single-quote-not-supported');
      lastSignificant = "'";
      lastSignificantIndex = index;
      continue;
    }

    if (char === '}' || char === ']') {
      // 尾逗号：最近有效字符是逗号时把该逗号等长置空格（逗号后可有空白 / 注释）。
      if (lastSignificant === ',' && lastSignificantIndex >= 0) {
        output[lastSignificantIndex] = ' ';
      }
      lastSignificant = char;
      lastSignificantIndex = index;
      continue;
    }

    if (/\s/.test(char)) {
      continue;
    }

    lastSignificant = char;
    lastSignificantIndex = index;
  }

  if (inString && stringStart >= 0) {
    markIssue(stringStart, 'unterminated-string');
  }

  return { sanitized: output.join(''), positions, lineStarts, firstIssue };
}

/** 结构诊断中间结果：新游标位置 + 首个结构错误（可空）。 */
interface CursorResult {
  next: number;
  issue: RawIssue | null;
}

/** 轻量 JSON 语法诊断：在 sanitized 上找第一个结构错误，坐标仍用原文 index。 */
export function diagnoseStructure(text: string, lineStarts: number[]): RawIssue | null {
  const eofIndex = (): number => lineStarts[lineStarts.length - 1] ?? 0;

  const skipWhitespace = (from: number): number => {
    let index = from;
    while (index < text.length && /\s/.test(text[index])) {
      index += 1;
    }
    return index;
  };

  // 返回结束后的下标；sanitized 中字符串内裸换行已由 scanJsonc 等长转空格，
  // 此处遇换行仅作防御性中止（若调用方直接传原文）；未闭合返回 null。
  // 真正未闭合的字符串由 scanJsonc 的 firstIssue 捕获，不依赖本函数。
  const readStringEnd = (start: number): number | null => {
    let index = start + 1;
    let isEscaped = false;
    while (index < text.length) {
      const char = text[index];
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === '"') {
        return index + 1;
      } else if (char === '\n' || char === '\r') {
        return null;
      }
      index += 1;
    }
    return null;
  };

  const parseValue = (from: number, depth: number): CursorResult => {
    const index = skipWhitespace(from);
    if (index >= text.length) {
      return { next: index, issue: { index: eofIndex(), category: 'missing-separator' } };
    }
    if (depth > 200) {
      return { next: index, issue: { index, category: 'bracket-mismatch' } };
    }
    const char = text[index];
    if (char === '{') {
      return parseObject(index, depth + 1);
    }
    if (char === '[') {
      return parseArray(index, depth + 1);
    }
    if (char === '"') {
      const end = readStringEnd(index);
      if (end === null) {
        return { next: index + 1, issue: { index, category: 'unterminated-string' } };
      }
      return { next: end, issue: null };
    }
    if (char === "'") {
      return { next: index + 1, issue: { index, category: 'single-quote-not-supported' } };
    }
    if (char === '-' || (char >= '0' && char <= '9')) {
      let end = index + 1;
      while (end < text.length && /[0-9eE+.\-]/.test(text[end])) {
        end += 1;
      }
      return { next: end, issue: null };
    }
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, index)) {
        return { next: index + literal.length, issue: null };
      }
    }
    if (char === '}' || char === ']') {
      return { next: index + 1, issue: { index, category: 'bracket-mismatch' } };
    }
    return { next: index + 1, issue: { index, category: 'syntax-error' } };
  };

  const parseObject = (openIndex: number, depth: number): CursorResult => {
    let cursor = skipWhitespace(openIndex + 1);
    if (cursor < text.length && text[cursor] === '}') {
      return { next: cursor + 1, issue: null };
    }
    while (cursor < text.length) {
      cursor = skipWhitespace(cursor);
      if (cursor >= text.length) {
        return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
      }
      if (text[cursor] !== '"') {
        return { next: cursor + 1, issue: { index: cursor, category: 'invalid-key' } };
      }
      const keyEnd = readStringEnd(cursor);
      if (keyEnd === null) {
        return { next: cursor + 1, issue: { index: cursor, category: 'unterminated-string' } };
      }
      cursor = skipWhitespace(keyEnd);
      if (cursor >= text.length || text[cursor] !== ':') {
        return { next: cursor, issue: { index: cursor, category: 'missing-separator' } };
      }
      cursor = skipWhitespace(cursor + 1);
      const value = parseValue(cursor, depth);
      if (value.issue !== null) {
        return value;
      }
      cursor = skipWhitespace(value.next);
      if (cursor >= text.length) {
        return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
      }
      const separator = text[cursor];
      if (separator === '}') {
        return { next: cursor + 1, issue: null };
      }
      if (separator !== ',') {
        return { next: cursor + 1, issue: { index: cursor, category: 'missing-separator' } };
      }
      cursor = skipWhitespace(cursor + 1);
      if (cursor >= text.length) {
        return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
      }
      if (text[cursor] === '}') {
        return { next: cursor + 1, issue: { index: cursor, category: 'extra-comma' } };
      }
    }
    return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
  };

  const parseArray = (openIndex: number, depth: number): CursorResult => {
    let cursor = skipWhitespace(openIndex + 1);
    if (cursor < text.length && text[cursor] === ']') {
      return { next: cursor + 1, issue: null };
    }
    while (cursor < text.length) {
      const value = parseValue(cursor, depth);
      if (value.issue !== null) {
        return value;
      }
      cursor = skipWhitespace(value.next);
      if (cursor >= text.length) {
        return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
      }
      const separator = text[cursor];
      if (separator === ']') {
        return { next: cursor + 1, issue: null };
      }
      if (separator !== ',') {
        return { next: cursor + 1, issue: { index: cursor, category: 'missing-separator' } };
      }
      cursor = skipWhitespace(cursor + 1);
      if (cursor >= text.length) {
        return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
      }
      if (text[cursor] === ']') {
        return { next: cursor + 1, issue: { index: cursor, category: 'extra-comma' } };
      }
    }
    return { next: cursor, issue: { index: eofIndex(), category: 'bracket-mismatch' } };
  };

  const first = skipWhitespace(0);
  if (first >= text.length) {
    return { index: 0, category: 'empty' };
  }
  if (text[first] !== '{') {
    return { index: first, category: 'not-object' };
  }
  const root = parseObject(first, 0);
  if (root.issue !== null) {
    return root.issue;
  }
  const trailing = skipWhitespace(root.next);
  if (trailing < text.length) {
    const char = text[trailing];
    const category: IssueCategory =
      char === ',' ? 'extra-comma'
        : char === '}' || char === ']' ? 'bracket-mismatch'
          : 'missing-separator';
    return { index: trailing, category };
  }
  return null;
}

/** 从 zipService 迁入的字段归一化：口径不变（小写键匹配 + UpdateKeys 单值/数组兼容）。 */
export function parseManifestObject(raw: unknown): Manifest {
  const source: Record<string, unknown> =
    raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const lowered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    lowered[key.toLowerCase()] = value;
  }
  const asString = (value: unknown): string => (typeof value === 'string' ? value : '');
  let updateKeys: string[] = [];
  if (Array.isArray(lowered.updatekeys)) {
    updateKeys = lowered.updatekeys.filter((key): key is string => typeof key === 'string');
  } else if (typeof lowered.updatekeys === 'string') {
    updateKeys = [lowered.updatekeys];
  }
  return {
    Name: asString(lowered.name),
    Author: asString(lowered.author),
    Version: asString(lowered.version),
    Description: asString(lowered.description),
    UpdateKeys: updateKeys,
    UniqueID: asString(lowered.uniqueid),
  };
}

/** 第一个非空白字符下标；空文件返回 text.length。 */
function firstNonWhitespace(text: string): number {
  let index = 0;
  while (index < text.length && /\s/.test(text[index])) {
    index += 1;
  }
  return index;
}

/**
 * manifest 合法性与字段解析的唯一入口。
 * 严格 JSON 优先（零行为变化）；严格失败才扫描剥离三种扩展；
 * 仍失败时用扫描器坐标产出中文 detail，全程不读原生异常文本。
 */
export function parseJsoncManifest(text: string): JsoncParseResult {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, manifest: parseManifestObject(parsed), normalizedText: text };
    }
    const index = firstNonWhitespace(text);
    const category: IssueCategory =
      index >= text.length ? 'empty' : 'not-object';
    return { ok: false, reason: 'NOT_JSON_OBJECT', error: locateIssue(text, index, category) };
  } catch {
    // 原生异常只作为失败信号，其内容绝不进入定位逻辑。
  }

  const scan = scanJsonc(text);
  // 未闭合块注释 / 字符串是确定的损坏：即便剥离后恰好能 parse，也必须报错。
  const fatal = scan.firstIssue;
  if (fatal !== null && (fatal.category === 'unterminated-block-comment' || fatal.category === 'unterminated-string')) {
    return {
      ok: false,
      reason: 'INVALID_JSON',
      error: locateIssue(text, fatal.index, fatal.category),
    };
  }

  const structural = diagnoseStructure(scan.sanitized, scan.lineStarts);
  if (structural !== null) {
    return {
      ok: false,
      reason: 'INVALID_JSON',
      error: locateIssue(text, structural.index, structural.category),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(scan.sanitized);
  } catch {
    // 无 firstIssue 时省略行列 / 片段，只给固定中文兜底（R2-d）。
    if (scan.firstIssue !== null) {
      return {
        ok: false,
        reason: 'INVALID_JSON',
        error: locateIssue(text, scan.firstIssue.index, scan.firstIssue.category),
      };
    }
    return { ok: false, reason: 'INVALID_JSON', error: { hint: ISSUE_HINTS['syntax-error'] } };
  }
  return { ok: true, manifest: parseManifestObject(parsed), normalizedText: scan.sanitized };
}
