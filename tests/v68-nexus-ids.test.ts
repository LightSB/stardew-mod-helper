/**
 * v68 删减回归：extractNexusModIds 从已删除的 services/updateService.ts
 * 迁移到 utils/nexusIds.ts 后，仍被 zipService / useAppState 导入链路使用，
 * 行为必须逐字保持。原 v3.test.ts 的 A1 组测试在删除 updateService 时
 * 被一并删掉且未迁移，此处补回覆盖（不弱化断言）。
 */
import { describe, expect, it } from 'vitest';
import { extractNexusModIds } from '../src/utils/nexusIds';

describe('v68 · extractNexusModIds（导入链路 Nexus ID 解析）', () => {
  it('仅 Nexus 前缀、去 @ 子键、数字校验、去重保序', () => {
    expect(
      extractNexusModIds([
        'Nexus:1915',
        'Nexus:1915@optional',
        'nexus:42',
        'Steam:123',
        'Nexus:abc',
        'Nexus:7',
      ]),
    ).toEqual([1915, 42, 7]);
  });

  it('非法数字一律跳过（0 / 负数 / 小数 / 空 / 非安全整数）', () => {
    expect(
      extractNexusModIds([
        'Nexus:0',
        'Nexus:-3',
        'Nexus:',
        'Nexus:1.5',
        'Nexus:9007199254740993',
      ]),
    ).toEqual([]);
  });

  it('非数组返回空；前缀大小写不敏感；ID 段空白被 trim', () => {
    expect(extractNexusModIds(undefined as unknown as string[])).toEqual([]);
    expect(extractNexusModIds(['Nexus: 100 ', 'nExUs:200@x'])).toEqual([100, 200]);
  });
});
