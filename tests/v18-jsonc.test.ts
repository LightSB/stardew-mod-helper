/** v18/T1：manifestJsonc 纯函数底座——词法安全、三种容错、定位与中文兜底。 */
import { describe, expect, it } from 'vitest';
import {
  ISSUE_HINTS,
  ManifestParseIssueError,
  diagnoseStructure,
  locateIssue,
  parseJsoncManifest,
  parseManifestObject,
  scanJsonc,
} from '../src/utils/manifestJsonc';

/** 严格 JSON 基线，字段归一化口径与 v12 完全一致。 */
const STRICT = JSON.stringify({
  Name: 'Strict Mod',
  author: 'Author',
  version: '2.3.4',
  description: 'desc',
  UpdateKeys: ['Nexus:520'],
  UniqueID: 'strict.mod',
  CustomKey: 'keep-me',
});

describe('v18/T1 · 严格分支零变化（R1-d）', () => {
  it('严格 JSON 走严格分支：normalizedText=原文，字段逐项一致', () => {
    const result = parseJsoncManifest(STRICT);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.normalizedText).toBe(STRICT);
    expect(result.manifest).toEqual({
      Name: 'Strict Mod',
      Author: 'Author',
      Version: '2.3.4',
      Description: 'desc',
      UpdateKeys: ['Nexus:520'],
      UniqueID: 'strict.mod',
    });
    expect(scanJsonc(STRICT).sanitized).toBe(STRICT);
  });

  it('parseManifestObject 保持小写键匹配与 UpdateKeys 单值/数组兼容', () => {
    const single = parseManifestObject({ name: 'Single', updatekeys: 'Nexus:1' });
    expect(single).toMatchObject({ Name: 'Single', UpdateKeys: ['Nexus:1'] });
    const array = parseManifestObject({ NAME: 'Array', UPDATEKEYS: ['Nexus:1', 2, 'Nexus:3'] });
    expect(array).toMatchObject({ Name: 'Array', UpdateKeys: ['Nexus:1', 'Nexus:3'] });
    expect(parseManifestObject(null).Name).toBe('');
  });
});

describe('v18/T1 · 三种容错扩展（R1-a/c）', () => {
  it('行注释 + 跨行块注释 + 对象/数组尾逗号全部剥离后解析成功', () => {
    const text = [
      '{',
      '  // 首行注释 https://not-a-real-token',
      '  "Name": "Commented Mod", /* 单行块 */',
      '  /* 跨行块注释',
      '     第二行',
      '     第三行 */',
      '  "UpdateKeys": ["Nexus:520",],',
      '  "UniqueID": "commented.mod",',
      '}',
    ].join('\n');
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.manifest).toMatchObject({
      Name: 'Commented Mod',
      UpdateKeys: ['Nexus:520'],
      UniqueID: 'commented.mod',
    });
    expect(() => JSON.parse(result.normalizedText)).not.toThrow();
    expect(result.normalizedText).not.toContain('跨行块注释');
    // 等长占位：跨行剥离后仍保持同样的行数与行号。
    expect(result.normalizedText.split('\n')).toHaveLength(text.split('\n').length);
  });

  it('字符串内 URL 的 // 原样保留', () => {
    const text = '{"UpdateKeys":["https://nexus.com/mods/520"]}';
    const scan = scanJsonc(text);
    expect(scan.sanitized).toBe(text);
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.UpdateKeys).toEqual(['https://nexus.com/mods/520']);
    }
  });

  it('转义引号后紧接 // 不误判字符串结束', () => {
    const text = '{"Description":"a\\"//b","Name":"X"}';
    expect(scanJsonc(text).sanitized).toBe(text);
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.Description).toBe('a"//b');
      expect(result.manifest.Name).toBe('X');
    }
  });

  it('连续反斜杠 + 引号正确闭合：\\\\" 后再出现注释符属于字符串外', () => {
    const text = '{"Description":"a\\\\",// 真注释\n"Name":"X"}';
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.Description).toBe('a\\');
      expect(result.manifest.Name).toBe('X');
    }
  });

  it('字符串内 /* */ 原样保留，不被当块注释剥离', () => {
    const text = '{"Description":"见 /* 说明 */ 文字"}';
    expect(scanJsonc(text).sanitized).toBe(text);
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.Description).toBe('见 /* 说明 */ 文字');
    }
  });

  it('尾逗号覆盖对象与数组，且逗号后有空白也能剥离', () => {
    for (const text of [
      '{"Name":"x",}',
      '{"Name":"x",   }',
      '["Nexus:520",]',
      '[\n  "Nexus:520",\n  "Nexus:521",\n]',
    ]) {
      const scan = scanJsonc(text);
      expect(scan.sanitized, text).not.toContain(',}');
      expect(scan.sanitized, text).not.toContain(',]');
      expect(scan.sanitized, text).toHaveLength(text.length);
      expect(() => JSON.parse(scan.sanitized), text).not.toThrow();
    }
  });
});

describe('v18/T1 · 扫描器 firstIssue（R2-a）', () => {
  it('未闭合块注释：位置取 /* 起点，内部换行保留', () => {
    const text = '{\n  "Name":"x" /* 未闭合\n  下一行仍属注释';
    const scan = scanJsonc(text);
    expect(scan.firstIssue).toEqual({ index: text.indexOf('/*'), category: 'unterminated-block-comment' });
    expect(scan.sanitized.split('\n')).toHaveLength(text.split('\n').length);
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.line).toBe(2);
      expect(result.error.column).toBe(text.slice(0, text.indexOf('/*')).split('\n')[1].length + 1);
      expect(result.error.hint).toBe(ISSUE_HINTS['unterminated-block-comment']);
    }
  });

  it('未闭合字符串：位置取开引号起点', () => {
    const text = '{\n  "Name":"缺少结束引号\n}';
    const scan = scanJsonc(text);
    expect(scan.firstIssue).toEqual({ index: text.indexOf('"缺少'), category: 'unterminated-string' });
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.hint).toBe(ISSUE_HINTS['unterminated-string']);
      expect(result.error.line).toBe(2);
    }
  });

  it('字符串外的单引号记为 firstIssue，字符串内的单引号不记', () => {
    const bad = scanJsonc("{'Name':'x'}");
    expect(bad.firstIssue).toEqual({ index: 1, category: 'single-quote-not-supported' });
    const good = scanJsonc('{"Name":"it\'s ok"}');
    expect(good.firstIssue).toBeNull();
    const result = parseJsoncManifest("{'Name':'x'}");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.hint).toContain('双引号');
    }
  });

  it('positions 为等长恒等映射', () => {
    const text = '{"a":1,// c\n"b":[2,]}';
    const scan = scanJsonc(text);
    expect(scan.positions).toEqual(Array.from({ length: text.length }, (_, index) => index));
    expect(scan.sanitized).toHaveLength(text.length);
  });
});

describe('v18/T1 · 结构诊断与行列定位（R2-a/b）', () => {
  it('块注释占三行后第 5 行出错：line=5 不因剥离前移', () => {
    const text = [
      '{',
      '  /* 注释第一行',
      '     注释第二行',
      '     注释第三行 */',
      '  "Name" "Broken"',
      '}',
    ].join('\n');
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.line).toBe(5);
      expect(result.error.column).toBe(text.split('\n')[4].indexOf('"Broken"') + 1);
      expect(result.error.excerpt).toBe(text.split('\n')[4]);
      expect(result.error.hint).toBe(ISSUE_HINTS['missing-separator']);
    }
  });

  it('locateIssue 用二分算 1-based 行列，CRLF 下 excerpt 去尾 \\r', () => {
    const text = '{\r\n  "Name":"x",\r\n  bad\r\n}';
    const detail = locateIssue(text, text.indexOf('bad'), 'invalid-key');
    expect(detail.line).toBe(3);
    expect(detail.column).toBe(3);
    expect(detail.excerpt).toBe('  bad');
    expect(detail.hint).toBe(ISSUE_HINTS['invalid-key']);
  });

  it('超长出错行按 ±120 截断并首尾加省略号', () => {
    const line = `${'a'.repeat(200)} bad ${'a'.repeat(200)}`;
    const text = `{\n"Key":"${line}"\n}`;
    const detail = locateIssue(text, text.indexOf('bad'), 'missing-separator');
    expect(detail.line).toBe(2);
    expect(detail.excerpt?.startsWith('…')).toBe(true);
    expect(detail.excerpt?.endsWith('…')).toBe(true);
    expect(detail.excerpt!.length).toBeLessThanOrEqual(243);
    expect(detail.excerpt).toContain('bad');
  });

  it('各类真实语法错误给出正确类别与中文 hint', () => {
    const cases: Array<{ text: string; category: string; hint: string }> = [
      { text: '', category: 'empty', hint: ISSUE_HINTS.empty },
      { text: '   ', category: 'empty', hint: ISSUE_HINTS.empty },
      { text: '[]', category: 'not-object', hint: ISSUE_HINTS['not-object'] },
      { text: 'null', category: 'not-object', hint: ISSUE_HINTS['not-object'] },
      { text: '42', category: 'not-object', hint: ISSUE_HINTS['not-object'] },
      { text: '{Name:"x"}', category: 'invalid-key', hint: ISSUE_HINTS['invalid-key'] },
      { text: '{"Name" "x"}', category: 'missing-separator', hint: ISSUE_HINTS['missing-separator'] },
      { text: '{"Name":"x" "Author":"y"}', category: 'missing-separator', hint: ISSUE_HINTS['missing-separator'] },
      { text: '{"Name":"x",,}', category: 'extra-comma', hint: ISSUE_HINTS['extra-comma'] },
      { text: '{"Name":"x"', category: 'bracket-mismatch', hint: ISSUE_HINTS['bracket-mismatch'] },
      { text: '{"Name":"x"}}', category: 'bracket-mismatch', hint: ISSUE_HINTS['bracket-mismatch'] },
      { text: '["x",]', category: 'not-object', hint: ISSUE_HINTS['not-object'] },
    ];
    for (const item of cases) {
      const result = parseJsoncManifest(item.text);
      expect(result.ok, item.text).toBe(false);
      if (!result.ok) {
        expect(result.reason, item.text).toBeDefined();
        expect(result.error.hint, item.text).toBe(item.hint);
        expect(result.error.line, item.text).toBeGreaterThanOrEqual(1);
        expect(result.error.column, item.text).toBeGreaterThanOrEqual(1);
        expect(result.error.excerpt, item.text).toBeDefined();
        expect(result.error.hint, item.text).not.toMatch(/Unexpected|Unrecognized|JSON Parse error|position \d+/);
      }
    }
  });

  it('diagnoseStructure 输出的首个 RawIssue 坐标即原文下标', () => {
    const text = '{\n  Name: "x"\n}';
    const scan = scanJsonc(text);
    const issue = diagnoseStructure(scan.sanitized, scan.lineStarts);
    expect(issue).not.toBeNull();
    expect(text[issue!.index]).toBe('N');
    expect(issue!.category).toBe('invalid-key');
  });

  it('无法定位时省略行列与片段，只给固定中文兜底（R2-d / WebKit 场景）', () => {
    // 字符串引号成对、结构完整、扫描器无 firstIssue，但内容含非法 unicode 转义。
    const text = '{"Name":"\\uZZZZ"}';
    expect(scanJsonc(text).firstIssue).toBeNull();
    expect(diagnoseStructure(text, [0])).toBeNull();
    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual({ hint: ISSUE_HINTS['syntax-error'] });
      expect(result.error).not.toHaveProperty('line');
      expect(result.error).not.toHaveProperty('column');
      expect(result.error).not.toHaveProperty('excerpt');
    }
  });

  it('hint 映射全中文、统一指向 manifest.json，无原生错误文案', () => {
    for (const [category, hint] of Object.entries(ISSUE_HINTS)) {
      expect(hint, category).toContain('manifest.json');
      expect(hint, category).not.toMatch(/Unexpected|Unrecognized|JSON Parse error|position \d+/);
    }
  });
});

describe('v18/T1 · ManifestParseIssueError 中文契约', () => {
  it('message 已是中文概述且携带 detail / reason，不拼接原生错误', () => {
    const detail = locateIssue('{\n  bad\n}', 4, 'invalid-key');
    const error = new ManifestParseIssueError(detail, 'INVALID_JSON');
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ManifestParseIssueError);
    expect(error.detail).toEqual(detail);
    expect(error.reason).toBe('INVALID_JSON');
    expect(error.message).toBe('manifest.json 语法错误（第 2 行第 3 列）');
    expect(error.message).not.toMatch(/Unexpected|expected|position/i);
  });

  it('不可定位时用固定兜底中文 message', () => {
    const error = new ManifestParseIssueError({ hint: ISSUE_HINTS['syntax-error'] }, 'INVALID_JSON');
    expect(error.message).toBe('manifest.json 语法错误，请检查括号 / 引号 / 逗号');
  });
});

describe('v18/T1 · 字符串内裸换行容错（BugFix：Content Patcher manifest）', () => {
  it('裸 \\n + 闭合引号：解析成功、等长占位、字段正确', () => {
    const text = [
      '{',
      '  "Name": "Ranch Mod",',
      '  // 行注释换行不受影响',
      '  "Description": "Ranch essentials to match the French Country',
      'style buildings for your farm",',
      '  "UniqueID": "ranch.mod"',
      '}',
    ].join('\n');
    // 严格 JSON.parse 不接受字符串内裸换行，必须走容错路径。
    expect(() => JSON.parse(text)).toThrow();

    const scan = scanJsonc(text);
    // 等长对齐：positions 恒等、长度不变、无 firstIssue。
    expect(scan.sanitized).toHaveLength(text.length);
    expect(scan.positions).toEqual(Array.from({ length: text.length }, (_, index) => index));
    expect(scan.firstIssue).toBeNull();
    // 行首表仍按原文换行计算，字符串内换行位置保留为行首。
    expect(scan.lineStarts).toContain(text.indexOf('\nstyle buildings') + 1);
    // 仅字符串内那一处换行被替换为空格，其余换行原样保留。
    expect(scan.sanitized.split('\n')).toHaveLength(text.split('\n').length - 1);
    expect(scan.sanitized).toContain('French Country style buildings');

    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.manifest.Name).toBe('Ranch Mod');
    expect(result.manifest.UniqueID).toBe('ranch.mod');
    // 裸换行等长转空格，Description 保留跨行两段的完整内容。
    expect(result.manifest.Description).toBe(
      'Ranch essentials to match the French Country style buildings for your farm',
    );
    expect(() => JSON.parse(result.normalizedText)).not.toThrow();
  });

  it('字符串内 \\r\\n 也容忍：两个字符各转一个空格，解析成功', () => {
    const text = '{\r\n  "Description": "line one\r\nline two",\r\n  "Name": "X"\r\n}';
    expect(() => JSON.parse(text)).toThrow();
    const scan = scanJsonc(text);
    expect(scan.sanitized).toHaveLength(text.length);
    expect(scan.firstIssue).toBeNull();

    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    // \r 与 \n 各等长转为一个空格，故两段之间为两个空格。
    expect(result.manifest.Description).toBe('line one  line two');
    expect(result.manifest.Name).toBe('X');
  });

  it('裸换行但真正无闭合引号：仍报 unterminated-string 且行列正确', () => {
    const text = '{\n  "Name":"缺少结束引号\n}';
    const openQuote = text.indexOf('"缺少');
    const scan = scanJsonc(text);
    // 容忍换行不等于漏报：扫描器仍在开引号处标记未闭合。
    expect(scan.firstIssue).toEqual({ index: openQuote, category: 'unterminated-string' });

    const result = parseJsoncManifest(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.hint).toBe(ISSUE_HINTS['unterminated-string']);
      expect(result.error.line).toBe(2);
      expect(result.error.column).toBe(text.slice(0, openQuote).split('\n').pop()!.length + 1);
      expect(result.error.excerpt).toBe(text.split('\n')[1]);
    }
  });
});
