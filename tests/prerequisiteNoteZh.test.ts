/**
 * 前置类型标注中文化纯函数测试：本地固定映射优先、同步零请求。
 * 覆盖 N 网 Requirements Notes 常见写法、大小写/空白变体、分隔符组合、中文原样、空串。
 */
import { describe, expect, it } from 'vitest';
import {
  mapPrerequisiteNote,
  needsPrerequisiteNoteOnline,
  translatePrerequisiteNote,
} from '../src/utils/prerequisiteNoteZh';

describe('translatePrerequisiteNote · 本地固定映射（同步、零请求）', () => {
  it('T1 用户截图核心场景：Required → 必需，Optional | Recommended → 可选 | 推荐', () => {
    expect(translatePrerequisiteNote('Required')).toBe('必需');
    expect(translatePrerequisiteNote('Optional | Recommended')).toBe('可选 | 推荐');
  });

  it('T2 常见单值与别名', () => {
    expect(translatePrerequisiteNote('Optional')).toBe('可选');
    expect(translatePrerequisiteNote('Recommended')).toBe('推荐');
    expect(translatePrerequisiteNote('Mandatory')).toBe('必需');
    expect(translatePrerequisiteNote('Essential')).toBe('必需');
    expect(translatePrerequisiteNote('Must have')).toBe('必需');
    expect(translatePrerequisiteNote('Suggested')).toBe('建议');
    expect(translatePrerequisiteNote('Highly Recommended')).toBe('强烈推荐');
  });

  it('T3 大小写与多余空白变体（大小写不敏感、去空白）', () => {
    expect(translatePrerequisiteNote('  required  ')).toBe('必需');
    expect(translatePrerequisiteNote('OPTIONAL')).toBe('可选');
    expect(translatePrerequisiteNote('ReCoMmEnDeD')).toBe('推荐');
    expect(translatePrerequisiteNote('  Optional   |   Recommended  ')).toBe('可选   |   推荐');
  });

  it('T4 分隔符组合逐段翻译并保持原分隔符', () => {
    expect(translatePrerequisiteNote('Optional/Recommended')).toBe('可选/推荐');
    expect(translatePrerequisiteNote('Required, Optional')).toBe('必需, 可选');
    expect(translatePrerequisiteNote('Required、Recommended')).toBe('必需、推荐');
    expect(translatePrerequisiteNote('Required; Optional; Recommended')).toBe('必需; 可选; 推荐');
  });

  it('T5 括号补充说明按词替换', () => {
    // 整体命中映射表的走精确匹配。
    expect(translatePrerequisiteNote('Required (must have)')).toBe('必需');
    expect(translatePrerequisiteNote('Recommended (optional)')).toBe('推荐（可选）');
    // 未整体命中时拆解括号：头词与括号内容分别按词映射。
    expect(translatePrerequisiteNote('Recommended (must have)')).toBe('推荐（必需）');
  });

  it('T6 含中文原样返回，不翻译', () => {
    expect(translatePrerequisiteNote('大型扩展模组，常作为其他模组的前置'))
      .toBe('大型扩展模组，常作为其他模组的前置');
    expect(translatePrerequisiteNote('必需 CP 1.6')).toBe('必需 CP 1.6');
  });

  it('T7 空串 / 非字符串返回空串', () => {
    expect(translatePrerequisiteNote('')).toBe('');
    expect(translatePrerequisiteNote('   ')).toBe('');
    expect(translatePrerequisiteNote(null as unknown as string)).toBe('');
    expect(translatePrerequisiteNote(undefined as unknown as string)).toBe('');
  });

  it('T8 未命中的英文原文保持不变', () => {
    expect(translatePrerequisiteNote('Only for CP 1.6')).toBe('Only for CP 1.6');
    expect(translatePrerequisiteNote('Custom label from author')).toBe('Custom label from author');
  });
});

describe('mapPrerequisiteNote · 命中标记', () => {
  it('M1 命中与含中文标记 fullyMapped=true', () => {
    expect(mapPrerequisiteNote('Required')).toEqual({ display: '必需', fullyMapped: true });
    expect(mapPrerequisiteNote('Optional | Recommended').fullyMapped).toBe(true);
    expect(mapPrerequisiteNote('已是中文').fullyMapped).toBe(true);
  });

  it('M2 部分命中：fullyMapped=false 但 display 已翻译命中段', () => {
    const result = mapPrerequisiteNote('Required | Mystery Flag');
    expect(result.display).toBe('必需 | Mystery Flag');
    expect(result.fullyMapped).toBe(false);
  });
});

describe('needsPrerequisiteNoteOnline · 在线兜底门槛', () => {
  it('O1 本地命中 / 含中文 / 空串不发请求', () => {
    expect(needsPrerequisiteNoteOnline('Required')).toBe(false);
    expect(needsPrerequisiteNoteOnline('Optional | Recommended')).toBe(false);
    expect(needsPrerequisiteNoteOnline('大型扩展模组')).toBe(false);
    expect(needsPrerequisiteNoteOnline('')).toBe(false);
  });

  it('O2 未知的类型标注样式才走在线兜底', () => {
    expect(needsPrerequisiteNoteOnline('Undetermined Requirement')).toBe(true);
    expect(needsPrerequisiteNoteOnline('Optional-ish recommendation')).toBe(true);
  });

  it('O3 不含前置关键词的普通英文说明不走在线兜底（含数字/句点/长句）', () => {
    expect(needsPrerequisiteNoteOnline('Only for CP 1.6')).toBe(false);
    expect(needsPrerequisiteNoteOnline('Works with Content Patcher 2.0 and above')).toBe(false);
    expect(needsPrerequisiteNoteOnline('This content pack adds seasonal decorations to the forest and beach areas in the valley')).toBe(false);
  });

  it('O4 用户报告的三条真实标注（带版本号/描述）均可走在线兜底', () => {
    expect(needsPrerequisiteNoteOnline('Required for version 3.0+')).toBe(true);
    expect(needsPrerequisiteNoteOnline('Required for versions 1.10.0 +')).toBe(true);
    expect(needsPrerequisiteNoteOnline('Required for Happy Birthday Content Packs written for Content Patcher')).toBe(true);
  });

  it('O5 超长文本仍被长度上限挡住，避免把段落送去翻译', () => {
    const tooLong = `Required for ${'Happy Birthday Content Packs '.repeat(12)}`;
    expect(tooLong.length).toBeGreaterThan(200);
    expect(needsPrerequisiteNoteOnline(tooLong)).toBe(false);
  });
});
