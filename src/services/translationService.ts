/**
 * R59/R64/R71 共用在线翻译服务（原生 fetch，零新增依赖）。
 * 隐私边界：translateText(text: string) 只接收文本；请求 GET + query only，
 * 不携带任何 Key/token，不打印原文到 console。
 * R71：翻译前占位保护 Wiki 通名 → 只外发纯文本 → 翻译后本地还原 + 误译替换。
 */
import { APP_CONFIG } from '../config';
import { SDV_GLOSSARY } from '../data/sdvGlossary';
import {
  TranslationError,
  type TranslationErrorCode,
  type TranslationResult,
} from '../types/domain';

/** 段级内存缓存：key = targetLang + '\u0000' + segment；刷新即失，失败不缓存。 */
const segmentCache = new Map<string, string>();

interface MyMemoryResponse {
  responseData?: { translatedText?: unknown } | null;
  responseStatus?: number;
  responseDetails?: string;
  quotaFinished?: boolean;
}

/** 【新增 R71】术语占位符契约：token 为稳定纯文本占位，不携带任何术语表内容。 */
export interface GlossaryToken {
  token: string;
  zh: string;
}

/** 【新增 R71】已知机翻误译后处理表：只收已确认误译，不猜测、不编造。 */
const KNOWN_MISTRANSLATIONS: ReadonlyArray<{ pattern: RegExp; zh: string }> = [
  { pattern: /朱尼[摩莫]/g, zh: '祝尼魔' },
];

/** 正则元字符转义。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 【新增 R71/Q13/Q14】纯函数：翻译前把命中的 Wiki 通名替换为稳定占位符。
 * 长词优先 + 词边界，避免 Seasonal/Season 类子串误替换；结果仍是纯文本，可外发。
 */
export function protectSdvTerms(text: string): { protected: string; tokens: GlossaryToken[] } {
  let protectedText = typeof text === 'string' ? text : '';
  const tokens: GlossaryToken[] = [];
  const entries = [...SDV_GLOSSARY].sort((a, b) => b.en.length - a.en.length);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const pattern = new RegExp(`\\b${escapeRegExp(entry.en)}\\b`, 'gi');
    const token = `\u0000GLOSS${index}\u0000`;
    const replaced = protectedText.replace(pattern, token);
    if (replaced !== protectedText) {
      protectedText = replaced;
      tokens.push({ token, zh: entry.zh });
    }
  }
  return { protected: protectedText, tokens };
}

/**
 * 【新增 R71】纯函数：翻译后校正——还原占位符为 Wiki 译名 + 已知误译后处理替换。
 * tokens 省略时只做误译替换（便于单测 applySdvGlossary('朱尼摩…') === '祝尼魔…'）。
 */
export function applySdvGlossary(text: string, tokens?: readonly GlossaryToken[]): string {
  let result = typeof text === 'string' ? text : '';
  if (tokens) {
    for (const entry of tokens) {
      if (entry && typeof entry.token === 'string' && entry.token.length > 0) {
        result = result.split(entry.token).join(entry.zh);
      }
    }
  }
  for (const rule of KNOWN_MISTRANSLATIONS) {
    result = result.replace(rule.pattern, rule.zh);
  }
  return result;
}

/** UTF-8 字节数（MyMemory 限制按字节计，不能按字符数）。 */
function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** 单句超限时按码点硬切，避免切断代理对；每段字节数不超过 limit。 */
function hardSplitByBytes(text: string, limit: number): string[] {
  const result: string[] = [];
  let current = '';
  let bytes = 0;
  for (const character of text) {
    const size = utf8Bytes(character);
    if (current.length > 0 && bytes + size > limit) {
      result.push(current);
      current = character;
      bytes = size;
    } else {
      current += character;
      bytes += size;
    }
  }
  if (current.length > 0) {
    result.push(current);
  }
  return result;
}

/**
 * 纯函数：UTF-8 字节感知的按段/按句切分 + 贪心装箱，单句超限时按字符硬切。
 * 归一化 CRLF → LF；按空行分段落；用替换式断句避免 lookbehind 兼容问题。
 */
export function splitSegments(
  text: string,
  maxBytes: number = APP_CONFIG.translation.maxSegmentBytes,
): string[] {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0
    ? maxBytes
    : APP_CONFIG.translation.maxSegmentBytes;

  const normalized = text.replace(/\r\n/g, '\n');
  const units: string[] = [];
  for (const paragraph of normalized.split(/\n{2,}/)) {
    const sentences = paragraph
      .replace(/([.!?。！？])(\s+)/g, '$1\n')
      .split('\n');
    for (const sentence of sentences) {
      const trimmed = sentence.trim();
      if (trimmed.length > 0) {
        units.push(trimmed);
      }
    }
  }

  const segments: string[] = [];
  let current = '';
  for (const unit of units) {
    const pieces = utf8Bytes(unit) <= limit ? [unit] : hardSplitByBytes(unit, limit);
    for (const piece of pieces) {
      if (current.length === 0) {
        current = piece;
        segments.push(piece);
        continue;
      }
      const candidate = `${current}\n${piece}`;
      if (utf8Bytes(candidate) <= limit) {
        current = candidate;
        segments[segments.length - 1] = candidate;
      } else {
        current = piece;
        segments.push(piece);
      }
    }
  }
  return segments;
}

/**
 * 单段请求：GET + query only；独立 AbortController + 超时；错误按 code 分级抛出。
 * 错误对象只含固定 code 与内部短标记，不含原文片段。
 */
async function requestSegment(segment: string, targetLang: string): Promise<string> {
  const endpoint = APP_CONFIG.translation.endpoints[0];
  const langPair = `${APP_CONFIG.translation.sourceLang}${endpoint.langPairSep}${targetLang}`;
  const url = `${endpoint.url}?q=${encodeURIComponent(segment)}&langpair=${encodeURIComponent(langPair)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APP_CONFIG.translation.timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    throw new TranslationError('network', name === 'AbortError' ? 'translation timeout' : 'translation network failure');
  } finally {
    clearTimeout(timer);
  }

  let body: MyMemoryResponse | null = null;
  let parsedBody = false;
  try {
    const raw: unknown = await response.json();
    parsedBody = true;
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      body = raw as MyMemoryResponse;
    }
  } catch {
    body = null;
  }

  const responseStatus =
    typeof body?.responseStatus === 'number' ? body.responseStatus : response.status;
  const details = typeof body?.responseDetails === 'string' ? body.responseDetails : '';
  const quotaFinished = body?.quotaFinished === true;
  const is429 = response.status === 429 || responseStatus === 429;

  // 判定顺序：429/quota（含明确 rate）→ 网络/5xx → 其他 4xx/parse
  if (is429 || quotaFinished || /QUOTA|ALL AVAILABLE FREE TRANSLATIONS/i.test(details)) {
    if (is429 && /RATE|TOO MANY/i.test(details)) {
      throw new TranslationError('rate-limited', 'translation rate limited');
    }
    throw new TranslationError('quota', 'translation quota exhausted');
  }
  if (response.status >= 500 || responseStatus >= 500) {
    throw new TranslationError('network', 'translation server error');
  }
  if (responseStatus !== 200) {
    throw new TranslationError('parse', 'translation http error');
  }
  if (!parsedBody || body === null) {
    throw new TranslationError('parse', 'translation invalid response');
  }
  const translated = body.responseData?.translatedText;
  if (typeof translated !== 'string') {
    throw new TranslationError('parse', 'translation missing text');
  }
  return translated;
}

/**
 * 目标语言固定 zh-CN；预留参数便于未来扩展，但当前只接受配置值。
 * 串行分段（并发=1）避免限流；命中段直接拼装、不发请求。
 * R71：先占位保护 → 仅外发 protected 文本 → 拼接后本地还原 + 误译校正。
 */
export async function translateText(
  text: string,
  targetLang: string = APP_CONFIG.translation.targetLang,
): Promise<TranslationResult> {
  const source = typeof text === 'string' ? text : '';
  const { protected: protectedSource, tokens } = protectSdvTerms(source);
  if (utf8Bytes(protectedSource) > APP_CONFIG.translation.maxTotalBytes) {
    throw new TranslationError('too-long', 'translation input too long');
  }

  const segments = splitSegments(protectedSource);
  if (segments.some((segment) => utf8Bytes(segment) > APP_CONFIG.translation.maxSegmentBytes)) {
    throw new TranslationError('too-long', 'translation segment too long');
  }

  const pieces: string[] = [];
  for (const segment of segments) {
    const key = `${targetLang}\u0000${segment}`;
    const cached = segmentCache.get(key);
    if (cached !== undefined) {
      pieces.push(cached);
      continue;
    }
    const translated = await requestSegment(segment, targetLang);
    segmentCache.set(key, translated);
    pieces.push(translated);
  }

  return {
    text: applySdvGlossary(pieces.join(APP_CONFIG.translation.joinSeparator), tokens),
    sourceLang: APP_CONFIG.translation.sourceLang,
    targetLang,
    engine: APP_CONFIG.translation.endpoints[0].id,
    segments: segments.length,
    translatedAt: new Date().toISOString(),
  };
}

/**
 * 批量翻译：先按文本去重，串行调用 translateText，返回与入参等长、同序的结果数组。
 * 空串不请求，产出 {text:'', segments:0, ...} 占位，保证调用方无需特判。
 */
export async function translateBatch(
  texts: string[],
  targetLang: string = APP_CONFIG.translation.targetLang,
): Promise<TranslationResult[]> {
  const results: TranslationResult[] = [];
  const deduped = new Map<string, TranslationResult>();
  for (const text of texts) {
    if (typeof text !== 'string' || text.length === 0) {
      results.push({
        text: '',
        sourceLang: APP_CONFIG.translation.sourceLang,
        targetLang,
        engine: APP_CONFIG.translation.endpoints[0].id,
        segments: 0,
        translatedAt: new Date().toISOString(),
      });
      continue;
    }
    const cached = deduped.get(text);
    if (cached !== undefined) {
      results.push(cached);
      continue;
    }
    const result = await translateText(text, targetLang);
    deduped.set(text, result);
    results.push(result);
  }
  return results;
}

/** 兜底推断：非 TranslationError 时按网络/解析两类映射，绝不使用原始 message。 */
function inferErrorCode(err: unknown): TranslationErrorCode {
  if (err instanceof TranslationError) {
    return err.code;
  }
  if (err instanceof Error && /abort|timeout|failed to fetch|network/i.test(err.name)) {
    return 'network';
  }
  return 'parse';
}

/** 【R71/Q2】错误 code → UI 降级文案：全部去掉 iOS 引导，保留原文 + 轻量提示。 */
export function translationErrorMessage(err: unknown): string {
  switch (inferErrorCode(err)) {
    case 'too-long':
      return '说明文本过长，已保留原文，可稍后再试';
    case 'quota':
      return '在线翻译暂不可用，请稍后重试（已保留原文）';
    case 'network':
      return '翻译服务连接失败，请稍后重试（已保留原文）';
    case 'rate-limited':
      return '请求过于频繁，请稍后再试（已保留原文）';
    case 'parse':
    default:
      return '翻译结果暂不可用，请稍后重试（已保留原文）';
  }
}

/** 清空段级内存缓存（测试用；正常业务流程不调用）。 */
export function clearTranslationCache(): void {
  segmentCache.clear();
}
