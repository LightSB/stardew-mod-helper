/**
 * 【v20/A2-A4/B2】selectedPackIds 命名空间编解码的唯一入口。
 *
 * 同一字段承载两类语义：
 * - 本地库打包项：LocalMod.id（UUID），原样存放、持久化；
 * - 下载页模组项：`mod:${数字 modId}`，纯会话内存、绝不持久化。
 *
 * 任何读写下载页勾选的代码都必须经过本模块，禁止在别处拼接 'mod:'。
 */

/** 下载页勾选键前缀。 */
export const MOD_KEY_PREFIX = 'mod:';

/** 生成下载页勾选键。 */
export function modKey(modId: number): string {
  return `${MOD_KEY_PREFIX}${modId}`;
}

/** 判断一个勾选键是否属于下载页命名空间。 */
export function isModKey(key: string): boolean {
  return typeof key === 'string' && key.startsWith(MOD_KEY_PREFIX);
}

/** 从勾选键解析 modId；非法格式 / 非正整数一律返回 null。 */
export function modIdFromKey(key: string): number | null {
  if (!isModKey(key)) {
    return null;
  }
  const raw = key.slice(MOD_KEY_PREFIX.length);
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** splitSelection 的返回值：两类勾选互不混淆。 */
export interface SelectionSplit {
  localIds: string[];
  modIds: number[];
}

/** 把混合勾选列表拆成 UUID 打包项与下载页 modId；modId 去重保序。 */
export function splitSelection(ids: string[]): SelectionSplit {
  const localIds: string[] = [];
  const modIds: number[] = [];
  const seen = new Set<number>();
  for (const key of Array.isArray(ids) ? ids : []) {
    if (typeof key !== 'string') {
      continue;
    }
    if (isModKey(key)) {
      const id = modIdFromKey(key);
      if (id !== null && !seen.has(id)) {
        seen.add(id);
        modIds.push(id);
      }
      continue;
    }
    localIds.push(key);
  }
  return { localIds, modIds };
}
