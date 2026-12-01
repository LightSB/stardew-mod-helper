/**
 * 【v55/T03】编辑器软换行行号与可视行计数纯函数。
 *
 * - 行号按「可视行」生成：一个逻辑行软换行成 N 行时，首行写行号、续行留白（''），
 *   仍以单个文本节点 join('\\n') 输出，满足「行号单文本节点」冻结断言。
 * - 等宽估算：ASCII/拉丁按 1 单位、CJK 全角按 2 单位；实际列宽由容器宽度 / 单字符宽推导。
 * - maxCols 非有限或 <1（jsdom 首帧 / 无宽度）时退化为「一逻辑行一行」，
 *   v50 断言 gutter.textContent === '1\\n2\\n3\\n4' 继续成立。
 * 全部为无副作用纯函数；不读 Blob、不改 DOM。
 */

/** 等宽字体单字符宽相对字号的经验比例（Menlo / SFMono 约 0.6）。 */
export const MONO_CHAR_WIDTH_RATIO = 0.6;

/** CJK / 全角码点判定：按 2 个西文字符宽度估算（避开正则字符类区间告警）。 */
function isWideChar(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return (
    (code >= 0x1100 && code <= 0x115F)
    || (code >= 0x2E80 && code <= 0xA4CF)
    || (code >= 0xAC00 && code <= 0xD7A3)
    || (code >= 0xF900 && code <= 0xFAFF)
    || (code >= 0xFE10 && code <= 0xFE19)
    || (code >= 0xFE30 && code <= 0xFE6F)
    || (code >= 0xFF00 && code <= 0xFF60)
    || (code >= 0xFFE0 && code <= 0xFFE6)
  );
}

/** 字号(px) → 单字符宽(px)；非法输入返回 NaN（触发退化）。 */
export function charWidthFromFontSize(fontSizePx: number): number {
  return Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx * MONO_CHAR_WIDTH_RATIO : Number.NaN;
}

/** 单字符宽 + 可用宽度 → 最大列数；任一输入非法（含 0，jsdom 无宽度）返回 NaN。 */
export function estimateColumns(charWidthPx: number, availableWidthPx: number): number {
  if (!Number.isFinite(charWidthPx) || charWidthPx <= 0
    || !Number.isFinite(availableWidthPx) || availableWidthPx <= 0) {
    return Number.NaN;
  }
  return Math.max(1, Math.floor(availableWidthPx / charWidthPx));
}

/** 单个逻辑行的等宽显示单位数。 */
function visualUnits(line: string): number {
  let units = 0;
  for (const ch of line) {
    units += isWideChar(ch) ? 2 : 1;
  }
  return units;
}

/** 单个逻辑行在 maxCols 下占用的可视行数（至少 1）。 */
function rowsForLine(line: string, maxCols: number): number {
  if (!Number.isFinite(maxCols) || maxCols < 1) {
    return 1;
  }
  return Math.max(1, Math.ceil(visualUnits(line) / maxCols));
}

/**
 * 生成可视行号文本：每行首行写行号，软换行续行留白；单文本节点 join('\\n')。
 * maxCols 退化时返回「1\\n2\\n3…」（逻辑行 1:1）。
 */
export function buildWrappedLineNumbers(text: string, maxCols: number): string {
  const lines = String(text ?? '').split('\n');
  const out: string[] = [];
  lines.forEach((line, index) => {
    const rows = rowsForLine(line, maxCols);
    out.push(String(index + 1));
    for (let row = 1; row < rows; row += 1) {
      out.push('');
    }
  });
  return out.join('\n');
}

/**
 * 统计可视行总数；传 endOffset 时只统计 [0, endOffset) 范围（供 revealMatch 定位目标行）。
 * maxCols 退化时等价逻辑行数。
 */
export function countVisualRows(text: string, maxCols: number, endOffset?: number): number {
  const raw = String(text ?? '');
  const bounded = typeof endOffset === 'number' && Number.isFinite(endOffset)
    ? raw.slice(0, Math.max(0, Math.min(endOffset, raw.length)))
    : raw;
  const lines = bounded.split('\n');
  if (!Number.isFinite(maxCols) || maxCols < 1) {
    return lines.length;
  }
  let rows = 0;
  for (const line of lines) {
    rows += rowsForLine(line, maxCols);
  }
  return rows;
}
