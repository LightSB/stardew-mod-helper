/** 【v7 需求3】从 BBCode 的 [table] 中解析「名称 | Notes」数据行的纯函数，零网络、不改入参。 */
import { extractModIdsFromText, stripBBCode } from './bbcode';

export interface RequirementTableRow {
  /** 名称单元格 stripBBCode 后的文本 */
  name: string;
  /** Notes 单元格 stripBBCode 后的文本（无第二列时为 ''） */
  note: string;
  /** 从整行（含 [url]）抽出的 N 网 modId，去重保序 */
  modIds: number[];
}

const HEADER_NAME = /^(?:mod\s+requirements?|requirements?|mods?\s+required|前置模组?|模组要求)$/i;
const HEADER_NOTE = /^(?:notes?|备注|说明)$/i;

/**
 * 解析所有表格块的数据行；跳过表头，丢弃无字母数字名称的行，按 name+modIds 去重保序。
 */
export function parseRequirementsTable(description: string): RequirementTableRow[] {
  if (typeof description !== 'string' || description.length === 0) {
    return [];
  }
  const normalized = description.replace(/\r\n/g, '\n');
  const rows: RequirementTableRow[] = [];
  const seen = new Set<string>();
  const tablePattern = /\[table\][\s\S]*?\[\/table\]/gi;
  let tableMatch: RegExpExecArray | null = tablePattern.exec(normalized);

  while (tableMatch !== null) {
    const block = tableMatch[0];
    const rowPattern = /\[tr\][\s\S]*?\[\/tr\]/gi;
    const cellPattern = /\[t[dh](?:=[^\]]*)?\][\s\S]*?\[\/t[dh]\]/gi;
    let rowMatch: RegExpExecArray | null = rowPattern.exec(block);
    let rowIndex = 0;

    while (rowMatch !== null) {
      const rawRow = rowMatch[0];
      const cells: string[] = [];
      let cellMatch: RegExpExecArray | null = cellPattern.exec(rawRow);
      while (cellMatch !== null) {
        cells.push(cellMatch[0]);
        cellMatch = cellPattern.exec(rawRow);
      }

      const name = stripBBCode(cells[0] ?? '').trim();
      const note = stripBBCode(cells[1] ?? '').trim();
      if (rowIndex === 0 && HEADER_NAME.test(name) && HEADER_NOTE.test(note)) {
        rowIndex += 1;
        rowMatch = rowPattern.exec(block);
        continue;
      }
      if (!/[\p{L}\p{N}]/u.test(name)) {
        rowIndex += 1;
        rowMatch = rowPattern.exec(block);
        continue;
      }

      const modIds = extractModIdsFromText(rawRow);
      const key = `${name}|${modIds.join(',')}`;
      if (!seen.has(key)) {
        seen.add(key);
        rows.push({ name, note, modIds });
      }
      rowIndex += 1;
      rowMatch = rowPattern.exec(block);
    }
    tableMatch = tablePattern.exec(normalized);
  }
  return rows;
}
