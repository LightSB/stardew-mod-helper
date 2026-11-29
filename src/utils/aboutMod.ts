/** 【v7 需求1】从 N 网 BBCode 全文中抽取「About this mod」正文（纯文本），失败回退整段 stripBBCode。 */
import { stripBBCode } from './bbcode';

/** 显式关于标题：英文 About this/the mod 与中文「关于模组 / 关于本模组 / 关于这个模组」。 */
const ABOUT_HEADING = /^\s*(?:about\s+(?:this|the)\s+mod|关于(?:本|这个)?模组)\s*[:：]?\s*(.*)$/i;

/** 章节边界词表：覆盖 N 网常见英文段落标题与中文对应。 */
const BOUNDARY_WORDS = [
  'requirements',
  'requirement',
  'requires',
  'require',
  'dependencies',
  'dependency',
  'notes',
  'note',
  'permissions and credits',
  'permissions',
  'permission',
  'credits',
  'credit',
  'installation',
  'install',
  'changelog',
  'change log',
  'compatibility',
  'known issues',
  'known issue',
  'license',
  'licence',
  '要求',
  '前置',
  '前置模组',
  '模组要求',
  '需要的模组',
  '依赖',
  '注意',
  '备注',
  '说明',
  '权限与致谢',
  '权限',
  '致谢',
  '安装',
  '更新日志',
  '兼容性',
  '已知问题',
  '许可',
  '授权',
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BOUNDARY_PATTERN = new RegExp(
  `^(?:${BOUNDARY_WORDS.map(escapeRegExp).join('|')})(?:\\s*[:：].*)?$`,
  'i',
);

/** 行是否为下一个章节标题（title 可带冒号与同行残余）。 */
function isBoundary(plain: string): boolean {
  const trimmed = plain.trim();
  if (trimmed.length === 0 || trimmed.length > 160) {
    return false;
  }
  if (/^(?:requirements?|requires?|dependencies)\s+(?:for|of)\s+\S+/i.test(trimmed)) {
    return true;
  }
  return BOUNDARY_PATTERN.test(trimmed);
}

/**
 * 纯函数：优先取显式 About 标题之后到下一章节的正文；无标题取开头至第一个章节边界。
 * 归一化 [h1-6]/[b]/[u]/[i] 包裹的标题为独立行；抽取失败回退整段 stripBBCode。
 */
export function extractAboutModDescription(description: string): string {
  if (typeof description !== 'string' || description.length === 0) {
    return '';
  }

  const normalized = description
    .replace(/\r\n/g, '\n')
    .replace(/\[(h[1-6]|b|u|i)\]([\s\S]*?)\[\/\1\]/gi, '\n$2\n');
  const lines = normalized.split('\n');
  const body: string[] = [];

  let headingIndex = -1;
  let residual = '';
  for (let index = 0; index < lines.length; index += 1) {
    const match = ABOUT_HEADING.exec(stripBBCode(lines[index]).trim());
    if (match !== null) {
      headingIndex = index;
      residual = (match[1] ?? '').trim();
      break;
    }
  }

  if (headingIndex >= 0) {
    if (residual.length > 0) {
      body.push(residual);
    }
    for (let index = headingIndex + 1; index < lines.length; index += 1) {
      if (isBoundary(stripBBCode(lines[index]).trim())) {
        break;
      }
      body.push(lines[index]);
    }
  } else {
    for (const line of lines) {
      if (isBoundary(stripBBCode(line).trim())) {
        break;
      }
      body.push(line);
    }
  }

  const extracted = stripBBCode(body.join('\n')).trim();
  return extracted.length > 0 ? extracted : stripBBCode(description);
}
