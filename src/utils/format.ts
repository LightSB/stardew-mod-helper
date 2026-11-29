import { APP_CONFIG } from '../config';
import type { NexusAuthor } from '../types/nexus';
import type { LocalMod } from '../types/workspace';

/** KB → 人可读文件大小。 */
export function formatFileSize(sizeKb: number): string {
  if (!Number.isFinite(sizeKb) || sizeKb < 0) {
    return '—';
  }
  if (sizeKb < 1024) {
    return `${sizeKb.toFixed(sizeKb < 10 ? 1 : 0)} KB`;
  }
  const megabytes = sizeKb / 1024;
  if (megabytes < 1024) {
    return `${megabytes.toFixed(1)} MB`;
  }
  return `${(megabytes / 1024).toFixed(2)} GB`;
}

/** ISO 8601 → 本地化短日期时间。 */
export function formatDate(iso: string): string {
  if (typeof iso !== 'string' || iso.length === 0) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * 【v23】模组路径归一的唯一来源：分组路径 + rootFolder，最大重叠去重。
 * 默认保留历史展示口径（如 `Mods/XXX`）；树通过 stripGeneric 选项剥前导通用容器段。
 */
export interface ModPathSegmentsOptions {
  stripGeneric?: boolean;
}

function splitPathSegments(value: string | undefined): string[] {
  return typeof value === 'string'
    ? value
      .split('/')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0)
    : [];
}

function stripLeadingGenericSegments(segments: string[]): string[] {
  const generic = new Set(
    APP_CONFIG.libraryGrouping.genericContainerSegments.map((segment) => segment.toLowerCase()),
  );
  const result = [...segments];
  while (result.length > 0 && generic.has(result[0].toLowerCase())) {
    result.shift();
  }
  return result;
}

export function modPathSegments(
  mod: Pick<LocalMod, 'groupPath' | 'rootFolder'>,
  options: ModPathSegmentsOptions = {},
): string[] {
  const stripGeneric = options.stripGeneric === true;
  const groupPartsRaw = splitPathSegments(mod?.groupPath);
  const rootParts = splitPathSegments(mod?.rootFolder);
  const groupParts = stripGeneric
    ? stripLeadingGenericSegments(groupPartsRaw)
    : groupPartsRaw;

  // groupPath 末段与 rootFolder 首段最大重叠去重（防 Mods/Mods/…）。
  let overlap = 0;
  while (
    overlap < groupParts.length &&
    overlap < rootParts.length &&
    groupParts[groupParts.length - 1 - overlap] === rootParts[overlap]
  ) {
    overlap += 1;
  }
  const parts = [...groupParts, ...rootParts.slice(overlap)];
  return stripGeneric ? stripLeadingGenericSegments(parts) : parts;
}

/** 【v12/R1 → v23】zip 内完整相对路径；复用统一口径，旧展示行为零变化。 */
export function formatModFullPath(
  mod: Pick<LocalMod, 'groupPath' | 'rootFolder'>,
): string {
  const parts = modPathSegments(mod);
  if (parts.length === 0) {
    return '模组根目录';
  }
  return parts.join('/');
}

/** 作者数组 → 展示文案（超过 2 位折叠为「等」）。 */
export function formatAuthors(authors: NexusAuthor[]): string {
  if (!Array.isArray(authors) || authors.length === 0) {
    return '未知作者';
  }
  const names = authors
    .map((author) => (typeof author?.name === 'string' ? author.name.trim() : ''))
    .filter((name) => name.length > 0);
  if (names.length === 0) {
    return '未知作者';
  }
  if (names.length <= 2) {
    return names.join(' · ');
  }
  return `${names.slice(0, 2).join(' · ')} 等 ${names.length} 人`;
}

/** 【v7 需求2】authors[].name → uploaded_by → '未知作者' 的兜底链；不修改 formatAuthors。 */
export function formatModAuthor(
  authors: NexusAuthor[] | null | undefined,
  uploadedBy?: string | null,
): string {
  const formatted = formatAuthors(Array.isArray(authors) ? authors : []);
  if (formatted !== '未知作者') {
    return formatted;
  }
  if (typeof uploadedBy === 'string' && uploadedBy.trim().length > 0) {
    return uploadedBy.trim();
  }
  return '未知作者';
}
