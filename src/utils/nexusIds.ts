/**
 * UpdateKeys → Nexus modId 的纯函数解析。
 * 本函数原位于 services/updateService.ts；因检测更新功能整体下线，
 * 但导入链路（zipService / useAppState 构建 LocalMod.nexusModIds）仍需使用，
 * 故迁移到本独立工具模块，保持行为逐字不变。
 */

/** 【纯函数 Q3】UpdateKeys → Nexus modId：仅 'Nexus:' 前缀、去 @子键、数字校验、去重保序。 */
export function extractNexusModIds(updateKeys: string[]): number[] {
  if (!Array.isArray(updateKeys)) {
    return [];
  }
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const key of updateKeys) {
    if (typeof key !== 'string' || !/^Nexus:/i.test(key)) {
      continue;
    }
    const raw = key.slice(6).split('@')[0].trim();
    if (!/^\d+$/.test(raw)) {
      continue;
    }
    const modId = Number(raw);
    if (!Number.isSafeInteger(modId) || modId <= 0 || seen.has(modId)) {
      continue;
    }
    seen.add(modId);
    ids.push(modId);
  }
  return ids;
}
