/**
 * 【v20/B2-B4】待更新模组 ID 的统一提取口径。
 * B2 自动勾选、B3 复制 ID、B4 跳转下载页共用此函数，避免三处各写一套。
 */
import type { LocalMod } from '../types/workspace';
import { isRealMod } from '../types/workspace';

/**
 * 收集所有 outdated 模组的主 N 网 ID（nexusModIds[0]，与 LocalModCard 的 primaryModId 一致）。
 * 去重、保序、过滤非法值；非数组 / 空输入返回 []。
 */
export function collectOutdatedModIds(localMods: LocalMod[]): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const mod of Array.isArray(localMods) ? localMods : []) {
    // 【v44】检测范围口径：只有真实模组参与；普通文件夹永不进入待更新 ID 集合。
    if (!isRealMod(mod) || mod.updateStatus !== 'outdated') {
      continue;
    }
    const primary = Array.isArray(mod.nexusModIds) ? mod.nexusModIds[0] : undefined;
    const id = typeof primary === 'number' ? primary : Number(primary);
    if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * 【v21】收集所有 outdated 模组的 LocalMod.id（UUID），去重保序。
 * 与数字 N 网 ID 口径严格分开：待更新勾选用它，复制/跳转 ID 用 collectOutdatedModIds。
 */
export function collectOutdatedLocalIds(localMods: LocalMod[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const mod of Array.isArray(localMods) ? localMods : []) {
    // 【v44】同上：普通文件夹不参与待更新勾选集合。
    if (!isRealMod(mod) || mod.updateStatus !== 'outdated') {
      continue;
    }
    if (typeof mod.id === 'string' && mod.id.length > 0 && !seen.has(mod.id)) {
      seen.add(mod.id);
      ids.push(mod.id);
    }
  }
  return ids;
}
