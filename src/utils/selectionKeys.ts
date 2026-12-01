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

/* ======================== 【v48/T01】统一勾选命名空间 ========================
 * 仅追加纯函数，上方 v20 既有导出一字不改。
 * 五个前缀彼此隔离；磁盘格式零变化：local:* ↔ 裸 UUID，nexus:* ↔ mod:<n>。
 */

/** 统一勾选作用域（五命名空间）。 */
export type UnifiedScope = 'local' | 'nexus' | 'update' | 'folder' | 'node';

/** 统一勾选键：作用域前缀 + 底层字段原值。 */
export type UnifiedKey =
  | `local:${string}`
  | `nexus:${string}`
  | `update:${string}`
  | `folder:${string}`
  | `node:${string}`;

/** decodeSelectionKey 的返回值。 */
export interface DecodedSelectionKey {
  scope: UnifiedScope;
  raw: string;
}

/** 作用域白名单；非法前缀一律拒绝。 */
const UNIFIED_SCOPES: readonly UnifiedScope[] = ['local', 'nexus', 'update', 'folder', 'node'];

/** 文件夹旧键自带的前缀；编解码时只保留一份，避免 folder:folder:xxx。 */
const FOLDER_KEY_PREFIX = 'folder:';

/** 统一键 → 底层字段旧键。node:* 去掉前缀即 refToKey；local/update 原样。 */
export function toLegacyKey(key: UnifiedKey): string {
  const decoded = decodeSelectionKey(key);
  if (!decoded) {
    return '';
  }
  switch (decoded.scope) {
    case 'nexus': {
      const id = modIdFromKey(modKey(Number(decoded.raw)));
      return id !== null ? modKey(id) : `${MOD_KEY_PREFIX}${decoded.raw}`;
    }
    case 'folder':
      return decoded.raw.startsWith(FOLDER_KEY_PREFIX)
        ? decoded.raw
        : `${FOLDER_KEY_PREFIX}${decoded.raw}`;
    default:
      return decoded.raw;
  }
}

/** 底层字段旧键 → 统一键；已带 mod:/folder: 前缀的旧键先归一化。 */
export function fromLegacyKey(scope: UnifiedScope, raw: string): UnifiedKey {
  const value = typeof raw === 'string' ? raw : '';
  if (scope === 'nexus' && value.startsWith(MOD_KEY_PREFIX)) {
    return encodeSelectionKey(scope, value.slice(MOD_KEY_PREFIX.length));
  }
  if (scope === 'folder' && value.startsWith(FOLDER_KEY_PREFIX)) {
    return encodeSelectionKey(scope, value.slice(FOLDER_KEY_PREFIX.length));
  }
  return encodeSelectionKey(scope, value);
}

/** 作用域 + 原值 → 统一键；第一个冒号之后的内容（含 ::）原样保留。 */
export function encodeSelectionKey(scope: UnifiedScope, raw: string): UnifiedKey {
  if (!UNIFIED_SCOPES.includes(scope)) {
    return 'node:' as UnifiedKey;
  }
  return `${scope}:${typeof raw === 'string' ? raw : ''}` as UnifiedKey;
}

/** 统一键 → 作用域 + 原值；非法前缀或空键返回 null。 */
export function decodeSelectionKey(key: UnifiedKey): DecodedSelectionKey | null {
  if (typeof key !== 'string') {
    return null;
  }
  const separator = key.indexOf(':');
  if (separator <= 0) {
    return null;
  }
  const scope = key.slice(0, separator) as UnifiedScope;
  if (!UNIFIED_SCOPES.includes(scope)) {
    return null;
  }
  return { scope, raw: key.slice(separator + 1) };
}
