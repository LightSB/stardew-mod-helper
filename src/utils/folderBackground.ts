/**
 * 文件夹树层级配色的唯一口径：6 档浅色渐变变量，浅色/暗色两套由 index.css 提供。
 * 本地库文件夹树、树内模组卡片与搜索页层级树共用，避免三处各自维护档位。
 */

/** 层级背景 CSS 变量（0 最浅层，5 最深档）。 */
export const FOLDER_BG_VARS: readonly string[] = [
  'var(--folder-bg-0)',
  'var(--folder-bg-1)',
  'var(--folder-bg-2)',
  'var(--folder-bg-3)',
  'var(--folder-bg-4)',
  'var(--folder-bg-5)',
];

/**
 * depth → 层级背景 CSS 变量值。
 * 非法值回退第 0 档；超过最高档取最后一档（保持逐级单调递进，不再循环回到浅色）。
 */
export function folderBackground(depth: number): string {
  const level = Number.isFinite(depth) ? Math.max(0, Math.floor(depth)) : 0;
  const index = Math.min(level, FOLDER_BG_VARS.length - 1);
  return FOLDER_BG_VARS[index] ?? FOLDER_BG_VARS[0];
}
