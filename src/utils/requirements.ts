/**
 * R58：从 N 网 Mod.description（BBCode）解析 Requirements / Notes 的纯函数。
 * 数据源唯一：Mod.description；不读 summary、不读 ModFile.description（Q5）。
 * 无副作用、不发请求、不改入参。
 */
import { apiPath } from '../config';
import type { RequirementItem, NotesItem, RequirementsInfo } from '../types/domain';
import { extractModIdsFromText, stripBBCode } from './bbcode';

/** Requirements 类标题（大小写不敏感，可带尾部冒号，捕获同行残余内容）。 */
const REQUIREMENTS_HEADING =
  /^\s*(?:requirements?|requires?|dependencies?|要求|前置(?:模组)?|需要的?模组)\s*[:：]?\s*(.*)$/i;

/** Notes 类标题（大小写不敏感，可带尾部冒号，捕获同行残余内容）。 */
const NOTES_HEADING =
  /^\s*(?:notes?|注意|备注|说明|已知问题|known issues?)\s*[:：]?\s*(.*)$/i;

/** 通用段落词：命中即视为下一个标题，避免把 Installation / Credits 吞进正文。 */
const GENERIC_HEADING =
  /^(?:installation|安装|credits|致谢|changelog|更新日志|compatibility|兼容|license|授权)/i;

/** 判定某行是否为段落边界：Requirements / Notes 标题、通用段落词、或以冒号结尾的短行。 */
function isSectionBoundary(line: string): boolean {
  if (REQUIREMENTS_HEADING.test(line) || NOTES_HEADING.test(line)) {
    return true;
  }
  const plain = stripBBCode(line).trim();
  if (plain.length === 0) {
    return false;
  }
  if (GENERIC_HEADING.test(plain)) {
    return true;
  }
  return plain.length <= 40 && /[:：]\s*$/.test(plain);
}

/**
 * 归一化标题包裹为独立行，然后抽取指定标题下的原始正文行（保留 BBCode）。
 * 标题同行残余内容若非空，作为第一条正文。
 */
function collectSectionBody(description: string, heading: RegExp): string[] {
  if (typeof description !== 'string' || description.length === 0) {
    return [];
  }
  const normalized = description
    .replace(/\r\n/g, '\n')
    // [h1]..[/h1] / [b] / [u] / [i] 包裹的标题 → 独立行；反向引用保持标签配对
    .replace(/\[(h[1-6]|b|u|i)\]([\s\S]*?)\[\/\1\]/gi, '\n$2\n');
  const lines = normalized.split('\n');
  const bodies: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const match = heading.exec(lines[index]);
    if (match === null) {
      continue;
    }
    const residual = (match[1] ?? '').trim();
    if (residual.length > 0) {
      bodies.push(residual);
    }
    let cursor = index + 1;
    while (cursor < lines.length && !isSectionBoundary(lines[cursor])) {
      bodies.push(lines[cursor]);
      cursor += 1;
    }
    index = cursor - 1;
  }
  return bodies;
}

/** 将正文行按行 / [*] / [list] / [/list] 拆成条目原文（保留 BBCode 供链接提取）。 */
function splitEntries(bodies: string[]): string[] {
  const entries: string[] = [];
  for (const body of bodies) {
    for (const piece of body.split(/\[\*\]|\[list\]|\[\/list\]/gi)) {
      const trimmed = piece.trim();
      if (trimmed.length > 0) {
        entries.push(trimmed);
      }
    }
  }
  return entries;
}

/** 纯文本条目：去 BBCode、去列表符号、过滤空串与纯标点行，按 text+modIds 去重保序。 */
function uniqueEntryTexts(entries: string[]): Array<{ text: string; modIds: number[] }> {
  const seen = new Set<string>();
  const result: Array<{ text: string; modIds: number[] }> = [];
  for (const raw of entries) {
    const modIds = extractModIdsFromText(raw);
    const text = stripBBCode(raw)
      .replace(/^\s*[-•]\s*/, '')
      .trim();
    if (text.length === 0 || !/[\p{L}\p{N}]/u.test(text)) {
      continue;
    }
    const key = `${text}|${modIds.join(',')}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({ text, modIds });
  }
  return result;
}

/** 从 N 网 Mod.description（BBCode）抽取 Requirements 条目；空/非字符串返回 []。 */
export function extractRequirements(description: string): RequirementItem[] {
  const entries = splitEntries(collectSectionBody(description, REQUIREMENTS_HEADING));
  return uniqueEntryTexts(entries).map(({ text, modIds }) => ({
    text,
    modIds,
    urls: modIds.map((id) => apiPath.modPage(id)),
  }));
}

/** 从 N 网 Mod.description（BBCode）抽取 Notes / 注意条目（Q4：modIds 可点击化）。 */
export function extractNotes(description: string): NotesItem[] {
  const entries = splitEntries(collectSectionBody(description, NOTES_HEADING));
  return uniqueEntryTexts(entries).map(({ text, modIds }) => ({ text, modIds }));
}

/** 一次解析产出 RequirementsInfo（buildParsedMod 唯一调用入口）。 */
export function parseRequirementsInfo(description: string): RequirementsInfo {
  return {
    requirements: extractRequirements(description),
    notes: extractNotes(description),
    source: 'nexus-description',
  };
}
