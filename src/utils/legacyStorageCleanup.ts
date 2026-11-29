/**
 * 已下线云端同步功能的 localStorage 遗留数据一次性清理。
 *
 * 铁律：
 * 1. 只删除 localStorage 键，绝不写任何新键；
 * 2. 不访问 IndexedDB / 网络 / 业务 state，本地库数据零影响；
 * 3. 匹配范围保守：仅命中下列明确遗留键及 `sdmh.github*` 前缀，
 *    `sdmh.apiKey` / `sdmh.history` / `sdmh.theme` / `sdmh.lastIds` 等本地能力键一律保留。
 */

/** 明确的遗留键；大小写不敏感匹配，覆盖历史版本可能的命名差异。 */
const EXACT_LEGACY_KEYS: readonly string[] = [
  'sdmh.githubToken',
  'sdmh.githubConfig',
  'sdmh.githubSettings',
  'sdmh.github',
  'githubToken',
  'githubConfig',
  'githubSettings',
];

/** 需要删除操作的最小存储接口，便于注入测试替身。 */
export interface KeyedStorage {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

/** 判断单个键是否属于已下线同步功能的遗留数据。 */
function isLegacyKey(key: string): boolean {
  const normalized: string = key.toLowerCase();
  if (EXACT_LEGACY_KEYS.some((legacy: string) => legacy.toLowerCase() === normalized)) {
    return true;
  }
  return normalized.startsWith('sdmh.github');
}

/** 只做收集、不产生副作用，供调用方审计将被删除的键。 */
export function collectLegacyStorageKeys(storage: KeyedStorage): string[] {
  const found: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key: string | null = storage.key(index);
    if (key !== null && isLegacyKey(key)) {
      found.push(key);
    }
  }
  return found;
}

/**
 * 删除全部遗留键，返回真正被删除的键名。
 * 重复调用无副作用（第二次返回空数组），因此应用启动调用一次即可。
 */
export function clearLegacyStorage(storage?: KeyedStorage): string[] {
  // 【v37/A1】隐私/受限 WebView 中访问 window.localStorage 本身就会抛 SecurityError。
  // 默认取值也放进 try 内，失败时静默返回空数组，绝不让启动流程白屏。
  try {
    const target: KeyedStorage = storage ?? window.localStorage;
    const removed: string[] = [];
    for (const key of collectLegacyStorageKeys(target)) {
      target.removeItem(key);
      removed.push(key);
    }
    return removed;
  } catch {
    return [];
  }
}
