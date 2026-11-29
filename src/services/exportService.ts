import { APP_CONFIG } from '../config';
import { downloadBlobFile } from '../utils/download';
import type { LocalMod } from '../types/workspace';

export type ExportFormat = 'md' | 'json' | 'csv';

/* ============================ 【v4 R53】模组库清单导出（历史导出以上函数不动） ============================ */

/** 【新增】库清单行：模组名/文件夹名/作者/版本/Nexus ID/更新状态/文件数/大小/来源/加入时间。 */
export interface LibraryExportRow {
  name: string;
  folderName: string;
  author: string;
  version: string;
  nexusIds: string;
  updateStatus: string;
  fileCount: number;
  totalSize: number;
  source: string;
  addedAt: string;
}

const LIBRARY_COLUMNS: readonly string[] = [
  '模组名',
  '文件夹名',
  '作者',
  '版本',
  'Nexus ID',
  '更新状态',
  '文件数',
  '大小(B)',
  '来源',
  '加入时间',
];

function libraryRowToCells(row: LibraryExportRow): Array<string | number> {
  return [
    row.name,
    row.folderName,
    row.author,
    row.version,
    row.nexusIds,
    row.updateStatus,
    row.fileCount,
    row.totalSize,
    row.source,
    row.addedAt,
  ];
}

/** 本地模组去重（按 folderName），标注来源。 */
export function buildLibraryExportData(mods: LocalMod[]): LibraryExportRow[] {
  const rows: LibraryExportRow[] = [];
  const seen = new Set<string>();
  for (const mod of Array.isArray(mods) ? mods : []) {
    const folderName = mod.rootFolder || mod.name;
    seen.add(folderName);
    rows.push({
      name: mod.name,
      folderName,
      author: mod.author || '',
      version: mod.version || '',
      nexusIds: (Array.isArray(mod.nexusModIds) ? mod.nexusModIds : []).join(','),
      updateStatus: mod.updateStatus,
      fileCount: mod.fileCount,
      totalSize: mod.totalSize,
      source: mod.source,
      addedAt: mod.addedAt,
    });
  }
  return rows;
}

/** 渲染为 Markdown 表格（标题 / 导出时间 / 条数；转义 '|' 与换行）。 */
export function renderLibraryMd(rows: LibraryExportRow[]): string {
  const escapeCell = (value: string | number): string =>
    String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines: string[] = [
    '# 星露谷模组库清单',
    '',
    `> 导出时间：${new Date().toISOString()} · 共 ${rows.length} 条`,
    '',
    `| ${LIBRARY_COLUMNS.join(' | ')} |`,
    `| ${LIBRARY_COLUMNS.map(() => '---').join(' | ')} |`,
  ];
  for (const row of rows) {
    lines.push(`| ${libraryRowToCells(row).map(escapeCell).join(' | ')} |`);
  }
  return `${lines.join('\n')}\n`;
}

/** 渲染为稳定结构 JSON（不加 BOM / 注释）。 */
export function renderLibraryJson(rows: LibraryExportRow[]): string {
  return JSON.stringify(rows, null, 2);
}

/** 渲染为 CSV（UTF-8 BOM 前置，Excel 中文不乱码）。 */
export function renderLibraryCsv(rows: LibraryExportRow[]): string {
  const escapeCell = (value: string | number): string => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines: string[] = [LIBRARY_COLUMNS.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(libraryRowToCells(row).map(escapeCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 文件名：stardew-mod-library-YYYY-MM-DD.{md|json|csv}。 */
export function buildLibraryExportFileName(format: ExportFormat, now: Date = new Date()): string {
  const dateValue: Date =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  return `${APP_CONFIG.libraryExportFileNamePrefix}-${dateValue.toISOString().slice(0, 10)}.${format}`;
}

/** 触发库清单导出；本地库为空时返回 false，不产生文件。 */
export function exportLibrary(mods: LocalMod[], format: ExportFormat): boolean {
  const rows = buildLibraryExportData(mods);
  if (rows.length === 0) {
    return false;
  }
  let content: string;
  let mimeType: string;
  switch (format) {
    case 'json':
      content = renderLibraryJson(rows);
      mimeType = 'application/json;charset=utf-8';
      break;
    case 'csv':
      content = renderLibraryCsv(rows);
      mimeType = 'text/csv;charset=utf-8';
      break;
    case 'md':
    default:
      content = renderLibraryMd(rows);
      mimeType = 'text/markdown;charset=utf-8';
      break;
  }
  const blob = new Blob([content], { type: mimeType });
  // 【v37/A5】统一走 downloadBlobFile：iOS 优先 Web Share，桌面回退 a.download；
  // objectURL 生命周期由该通道统一管理（30 秒），不再 1 秒硬释放。
  void downloadBlobFile(blob, buildLibraryExportFileName(format), mimeType);
  return true;
}
