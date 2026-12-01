/**
 * 【v51/T01】macOS 解压垃圾判定的唯一来源。
 *
 * 过滤集合仅三件套：__MACOSX / ._* / .DS_Store。
 * Thumbs.db 是 Windows 缩略图缓存，按用户「其他文件都保留显示」的要求不再过滤。
 * 大小写敏感（Q4），与 v50 既有判定语义一致；路径任意层级命中即判为垃圾。
 */

const SYSTEM_SEGMENTS = new Set(['__MACOSX', '.DS_Store']);

/**
 * 判定路径中是否含 macOS 垃圾段。
 *
 * @param name 文件名或完整路径（'/' 分隔）；非法入参一律返回 false。
 * @returns 命中 __MACOSX / .DS_Store 段或以 '._' 开头的段时为 true。
 */
export function isSystemEntry(name: string): boolean {
  if (typeof name !== 'string' || name.length === 0) {
    return false;
  }
  const normalized = name.replace(/^\.\//, '').replace(/^\/+/, '');
  const segments = normalized.split('/').filter((segment) => segment.length > 0);
  return segments.some(
    (segment) => SYSTEM_SEGMENTS.has(segment) || segment.startsWith('._'),
  );
}
