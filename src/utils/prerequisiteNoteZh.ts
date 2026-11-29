/**
 * 【前置类型标注中文化】展示层纯函数：本地固定映射优先，同步、零请求、零延迟。
 *
 * N 网 Requirements 表格的 Notes 列是高频固定枚举（Required / Optional / Recommended /
 * Optional | Recommended），必须在渲染当帧就显示中文，不能等网络。因此把这些词做成本地映射；
 * 未知英文且含前置关键词的标注（含版本号/描述变体）交给调用方走在线兜底。
 *
 * 只用于展示：不改写 PrecisePrerequisite.note，导出清单等其它消费点不受影响。
 */

/** 常见 N 网前置类型标注 → 中文；key 统一小写、合并空白后匹配。 */
const NOTE_MAP: Readonly<Record<string, string>> = {
  required: '必需',
  mandatory: '必需',
  essential: '必需',
  needed: '必需',
  'must have': '必需',
  'must-have': '必需',
  'required (must have)': '必需',
  optional: '可选',
  'optional file': '可选文件',
  'optional files': '可选文件',
  'not required': '非必需',
  'not mandatory': '非必需',
  recommended: '推荐',
  'highly recommended': '强烈推荐',
  'strongly recommended': '强烈推荐',
  suggested: '建议',
  'recommended (optional)': '推荐（可选）',
};

/** 组合标注的分隔符：保留原分隔符与两侧空白，逐段翻译后按原样拼回。 */
const SEPARATOR_RE = /(\s*[|/,，、;；]\s*)/;
/** 括号补充说明：`Required (must have)` → `必需（必须有）`。 */
const PARENTHETICAL_RE = /^([a-z][a-z\s'-]*?)\s*\(([^)]+)\)$/;
/** 中文判定。 */
const HAS_CHINESE = /[\u4e00-\u9fa5]/;
/**
 * 类型标注样式：允许字母、数字与前置标注常见符号（版本号的 `.` `+`、`#`、`&` 等）。
 * 是否翻译的决定权主要交给下面的关键词门槛，而不是靠字符类型把带版本号的合法标注挡掉。
 */
const LABEL_SHAPE = /^[A-Za-z0-9 |/,，、;；()'+#&.\s-]+$/;
/** 兜底关键词：仅这些词出现时才值得在线翻译，避免翻译无关英文说明。 */
const LABEL_KEYWORD = /(require|option|recommend|mandatory|must|suggest|essential|needed)/i;
/** 前置 note 通常是 Requirements 表格 Notes 列的短说明；设较宽上限但仍挡住超长段落。 */
const MAX_ONLINE_NOTE_LENGTH = 200;

/** 映射结果：display 为本地最优展示；fullyMapped 表示每一段都被本地映射命中。 */
export interface PrerequisiteNoteMapping {
  display: string;
  fullyMapped: boolean;
}

/** 归一化：转小写、合并空白。 */
function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 查词：先整体精确匹配，再拆解括号补充说明。 */
function lookup(raw: string): string | null {
  const key = normalize(raw);
  if (key.length === 0) {
    return null;
  }
  const direct = NOTE_MAP[key];
  if (direct !== undefined) {
    return direct;
  }
  const parenthetical = key.match(PARENTHETICAL_RE);
  if (parenthetical) {
    const head = NOTE_MAP[normalize(parenthetical[1])];
    if (head !== undefined) {
      const tail = NOTE_MAP[normalize(parenthetical[2])];
      return tail !== undefined ? `${head}（${tail}）` : `${head}（${parenthetical[2]}）`;
    }
  }
  return null;
}

/** 判断一段是否为分隔符（含两侧空白）。 */
function isSeparator(part: string): boolean {
  return part.length > 0 && /^[|/,，、;；]$/.test(part.trim());
}

/**
 * 本地映射主函数：含中文原样返回；空串/非字符串返回空串；
 * 分隔符组合（如 `Optional | Recommended`）逐段翻译后保持原分隔符拼回。
 */
export function mapPrerequisiteNote(note: string): PrerequisiteNoteMapping {
  if (typeof note !== 'string') {
    return { display: '', fullyMapped: true };
  }
  const trimmed = note.trim();
  if (trimmed.length === 0) {
    return { display: '', fullyMapped: true };
  }
  if (HAS_CHINESE.test(trimmed)) {
    // 已是中文（如知识库备注）：原样返回，不翻译、不发请求。
    return { display: note, fullyMapped: true };
  }

  const parts = trimmed.split(SEPARATOR_RE);
  let mappedCount = 0;
  let segmentCount = 0;
  const display = parts
    .map((part) => {
      if (isSeparator(part)) {
        return part;
      }
      segmentCount += 1;
      const zh = lookup(part);
      if (zh !== null) {
        mappedCount += 1;
        return zh;
      }
      return part;
    })
    .join('');

  if (mappedCount === 0) {
    // 一段都没命中：返回原文，交给调用方决定是否在线兜底。
    return { display: note, fullyMapped: false };
  }
  return { display, fullyMapped: mappedCount === segmentCount };
}

/**
 * 对外纯函数：返回可直接展示的中文（命中本地映射）或原文（未命中/含中文/空）。
 * 同步返回，无需 await；调用方无需处理 Promise。
 */
export function translatePrerequisiteNote(note: string): string {
  return mapPrerequisiteNote(note).display;
}

/**
 * 是否值得为未命中的英文标注发起在线翻译：
 * 含中文 / 本地已完全映射的一律跳过；其余英文标注只要含前置关键词且长度合理就走在线兜底，
 * 允许带版本号与描述（如 `Required for version 3.0+`）。不含关键词的普通说明（如
 * `Only for CP 1.6`）仍被跳过，避免无意义请求与文案改动。
 */
export function needsPrerequisiteNoteOnline(note: string): boolean {
  if (typeof note !== 'string') {
    return false;
  }
  const trimmed = note.trim();
  if (trimmed.length === 0 || HAS_CHINESE.test(trimmed)) {
    return false;
  }
  const mapping = mapPrerequisiteNote(trimmed);
  if (mapping.fullyMapped) {
    return false;
  }
  return (
    trimmed.length <= MAX_ONLINE_NOTE_LENGTH
    && LABEL_SHAPE.test(trimmed)
    && LABEL_KEYWORD.test(trimmed)
  );
}
