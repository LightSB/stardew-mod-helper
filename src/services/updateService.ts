import { APP_CONFIG } from '../config';
import type { ModFile } from '../types/nexus';
import type { LocalMod, UpdateDetectionResult, UpdateInfo } from '../types/workspace';
import { fetchGraphqlMod } from './nexusApi';
import { AdaptiveLimiter } from './requestRetry';
import {
  createSnapshotProvider,
  graphqlVersionOf,
  type SnapshotProvider,
} from './updateScheduler';

/** 【R69/Q9】温和降级文案（唯一映射点，组件禁止自行拼写禁用词）。 */
export const UPDATE_MESSAGES = {
  /** files.json 空 / 失败 / 无 modId 时的温和注记 */
  noFiles: '暂未获取到线上版本，稍后可重新检测',
  noManifest: '暂未获取到线上版本，稍后可重新检测',
  /** 【v37/A4】部分 modId 失败但有成功数据：与全部失败区分。 */
  partial: '部分模组检测未完成，稍后可重新检测',
  /** 【v37/A3】全部失败 / 429：明确「未完成」的安全文案，原始 error 绝不进 UI。 */
  incomplete: '检测未完成，网络繁忙请稍后重试',
} as const;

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

/** 【纯函数 Q2】版本号逐段比较：a>b → 1，a<b → -1，相等 → 0，任一不可解析 → null。 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const parse = (value: string): number[] | null => {
    if (typeof value !== 'string') {
      return null;
    }
    const matched = value.trim().match(/^v?(\d+(?:\.\d+)*)/);
    if (!matched) {
      return null;
    }
    return matched[1].split('.').map((segment) => Number(segment));
  };
  const left = parse(a);
  const right = parse(b);
  if (left === null || right === null) {
    return null;
  }
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = left[index] ?? 0;
    const rightPart = right[index] ?? 0;
    if (leftPart > rightPart) {
      return 1;
    }
    if (leftPart < rightPart) {
      return -1;
    }
  }
  return 0;
}

/** 【纯函数 R61】三级回退：primary → category(Main/Update)+时间 → 首项；空数组才 null。 */
export function pickLatestFile(files: ModFile[]): ModFile | null {
  if (!Array.isArray(files) || files.length === 0) {
    return null;
  }
  const valid = files.filter((file) => Boolean(file));
  if (valid.length === 0) {
    return null;
  }
  const uploadedTime = (file: ModFile): number => {
    const parsed = Date.parse(file.uploaded_at);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const newestByTime = (pool: ModFile[]): ModFile =>
    pool.reduce((best, current) => (uploadedTime(current) > uploadedTime(best) ? current : best), pool[0]);

  const primary = valid.filter((file) => file.is_primary === true);
  if (primary.length > 0) {
    return newestByTime(primary);
  }
  const categorized = valid.filter((file) =>
    /^(main|update)$/i.test(String(file.category_name ?? '').trim()),
  );
  if (categorized.length > 0) {
    return newestByTime(categorized);
  }
  return valid[0];
}

/** 【纯函数 R69/Q9】两态判定；无有效 latest 时返回 latest + degraded，绝不返回第三态。 */
export function decideUpdateStatus(
  local: Pick<LocalMod, 'version' | 'lastCheckedAt' | 'addedAt'>,
  latest: UpdateInfo[],
  failedIds: number[] = [],
): UpdateDetectionResult {
  const infos = Array.isArray(latest) ? latest : [];
  // 【v37/A4】部分失败与全部失败文案分流；失败信息绝不丢失。
  const note = failedIds.length > 0 ? UPDATE_MESSAGES.partial : UPDATE_MESSAGES.incomplete;
  if (infos.length === 0) {
    return {
      status: 'latest',
      updateInfo: null,
      checkError: note,
      note,
      degraded: true,
    };
  }

  const baselineRaw = local.lastCheckedAt ?? local.addedAt;
  const baseline = Date.parse(baselineRaw);
  const baselineTime = Number.isFinite(baseline) ? baseline : 0;
  let bestOutdated: UpdateInfo | null = null;

  for (const info of infos) {
    const comparison = compareVersions(local.version, info.version);
    let outdated = false;
    if (comparison === null) {
      const uploaded = Date.parse(info.uploadedAt);
      outdated = Number.isFinite(uploaded) && uploaded > baselineTime;
    } else if (comparison < 0) {
      outdated = true;
    }
    if (outdated) {
      if (bestOutdated === null) {
        bestOutdated = info;
      } else {
        const versionCompare = compareVersions(info.version, bestOutdated.version);
        const newerByVersion = versionCompare === 1;
        const newerByTime =
          versionCompare === null && Date.parse(info.uploadedAt) > Date.parse(bestOutdated.uploadedAt);
        if (newerByVersion || newerByTime) {
          bestOutdated = info;
        }
      }
    }
  }

  if (bestOutdated !== null) {
    return { status: 'outdated', updateInfo: bestOutdated, checkError: '', note: '', degraded: false };
  }
  // 相等 / 本地更高 / 不可比：状态仍是 latest，但部分失败必须带注记并标 degraded，
  // 【v37/A3】避免 UI 把「检测未完成」显示成「已是最新版」。
  const partialNote = failedIds.length > 0 ? UPDATE_MESSAGES.partial : '';
  return {
    status: 'latest',
    updateInfo: infos[0],
    checkError: partialNote,
    note: partialNote,
    degraded: failedIds.length > 0,
  };
}

/** 【v8 需求E】经 v2 GraphQL 读取 N 网最新版本号；任何异常/缺字段 → null，绝不抛到主流程。 */
export async function fetchLatestVersionViaGraphql(
  modId: number,
  gameId: number,
  apiKey: string,
  onRateLimited?: (retryAfterMs?: number) => void,
): Promise<string | null> {
  try {
    const payload = await fetchGraphqlMod(modId, gameId, apiKey, onRateLimited);
    return graphqlVersionOf(payload);
  } catch {
    return null;
  }
}

/** 【v8 需求E 纯函数】按去 v 前缀、trim 后版本号相等匹配文件，供 uploadedAt/fileId 回填。 */
export function findFileByVersion(files: ModFile[], version: string): ModFile | null {
  if (!Array.isArray(files) || typeof version !== 'string') {
    return null;
  }
  const target = version.trim().replace(/^v/i, '');
  if (target.length === 0) {
    return null;
  }
  for (const file of files) {
    if (!file || typeof file.version !== 'string') {
      continue;
    }
    if (file.version.trim().replace(/^v/i, '') === target) {
      return file;
    }
  }
  return null;
}

/**
 * 检测单个模组（R69 + v8 需求E）：manifest=null 或 nexusModIds 为空 → 不发请求，直接温和降级；
 * 否则对每个 modId 并发取 files.json 与 GraphQL version：
 * - GraphQL 命中 → version 用 N 网值，uploadedAt/fileId 由 findFileByVersion 回填（缺失用 ''/0）；
 * - GraphQL 失败 → 回退原 pickLatestFile 逻辑（主文件版本可能滞后，属已知边界）；
 * 全部失败 → latest + degraded 温和文案；全程只读公开 files.json 与 GraphQL（非 Premium 铁律）。
 */
export async function detectModUpdate(
  localMod: LocalMod,
  apiKey: string,
  gameId: number = APP_CONFIG.gameId,
  provider?: SnapshotProvider,
): Promise<UpdateDetectionResult> {
  if (localMod.manifest === null || localMod.nexusModIds.length === 0) {
    const note = UPDATE_MESSAGES.noManifest;
    return { status: 'latest', updateInfo: null, checkError: note, note, degraded: true };
  }

  // 旧 3 参调用自建 provider，行为等价；批量检测由调用方共享同一 provider 实现跨模组去重。
  const snapshotProvider = provider ?? createSnapshotProvider(
    apiKey,
    gameId,
    new AdaptiveLimiter(),
  );
  const successes: UpdateInfo[] = [];
  const failedIds: number[] = [];
  for (const modId of localMod.nexusModIds) {
    try {
      // 双源并发：files.json（补 uploadedAt/fileId）+ GraphQL（N 网最新版本，主源）。
      const { files, version: graphqlVersion } = await snapshotProvider(modId);

      if (graphqlVersion !== null) {
        const matched = findFileByVersion(files, graphqlVersion);
        successes.push({
          modId,
          version: graphqlVersion,
          uploadedAt: matched && typeof matched.uploaded_at === 'string' ? matched.uploaded_at : '',
          fileId: matched && typeof matched.file_id === 'number' ? matched.file_id : 0,
        });
        continue;
      }

      // GraphQL 失败 → 回退原 files.json 主文件逻辑（v7 行为零回归）。
      const latestFile = pickLatestFile(files);
      if (latestFile === null) {
        failedIds.push(modId);
        continue;
      }
      successes.push({
        modId,
        version: typeof latestFile.version === 'string' ? latestFile.version : '',
        uploadedAt: typeof latestFile.uploaded_at === 'string' ? latestFile.uploaded_at : '',
        fileId: latestFile.file_id,
      });
    } catch {
      // 隐私：原始 error 不进 UI / checkError，只记失败 id
      failedIds.push(modId);
    }
  }

  if (successes.length === 0) {
    // 【v37/A3/A4】全部失败（含 429）：明确「检测未完成」，绝不谎报已是最新版。
    const note = UPDATE_MESSAGES.incomplete;
    return { status: 'latest', updateInfo: null, checkError: note, note, degraded: true };
  }
  return decideUpdateStatus(localMod, successes, failedIds);
}

/**
 * 批量检测（R69）：并发 ≤ APP_CONFIG.update.concurrency 的 worker pool；
 * 缓存命中条件改为 lastCheckedAt 未过期且 !degraded（降级结果不缓存，下次可重试）。
 */
/** 【v23】批量检测可选配置；旧 4 参调用零改动。 */
export interface DetectAllOptions {
  /** 仅用于日志/诊断，不改变算法 */
  scopeCount?: number;
  /** 外部可注入共享 limiter；缺省内部新建 */
  limiter?: AdaptiveLimiter;
}

export async function detectAllUpdates(
  mods: LocalMod[],
  apiKey: string,
  onResult: (id: string, result: UpdateDetectionResult) => void,
  force = false,
  options: DetectAllOptions = {},
): Promise<Record<string, UpdateDetectionResult>> {
  void options.scopeCount;
  // 【v64/T05】唯一真实树实体不参与逐模组检测；索引记录 id/文案/TTL 口径零变化。
  const scope = (Array.isArray(mods) ? mods : []).filter((mod) => mod?.role !== 'fs-root');
  const limiter = options.limiter ?? new AdaptiveLimiter();
  const providers = new Map<number, SnapshotProvider>();
  const providerFor = (gameId: number): SnapshotProvider => {
    let provider = providers.get(gameId);
    if (!provider) {
      provider = createSnapshotProvider(apiKey, gameId, limiter);
      providers.set(gameId, provider);
    }
    return provider;
  };
  const results: Record<string, UpdateDetectionResult> = {};
  let cursor = 0;
  const size = Math.min(APP_CONFIG.update.concurrency, scope.length);
  const workers = Array.from({ length: size }, async () => {
    while (cursor < scope.length) {
      const mod = scope[cursor++];
      const cached =
        mod.lastCheckedAt !== null &&
        Date.now() - Date.parse(mod.lastCheckedAt) < APP_CONFIG.update.cacheTtlMs &&
        mod.degraded !== true;
      let result: UpdateDetectionResult;
      if (cached && !force) {
        result = {
          status: mod.updateStatus,
          updateInfo: mod.updateInfo,
          checkError: mod.checkError,
          note: mod.note,
          degraded: mod.degraded,
        };
      } else {
        try {
          const gameId = mod.gameId ?? APP_CONFIG.gameId;
          result = await detectModUpdate(mod, apiKey, gameId, providerFor(gameId));
        } catch {
          const note = UPDATE_MESSAGES.noFiles;
          result = { status: 'latest', updateInfo: null, checkError: note, note, degraded: true };
        }
      }
      results[mod.id] = result;
      onResult(mod.id, result);
    }
  });
  await Promise.all(workers);
  return results;
}
