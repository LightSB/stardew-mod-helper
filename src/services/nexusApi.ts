import { APP_CONFIG, apiPath } from '../config';
import type { KeyValidationResult, PremiumTier } from '../types/domain';
import type {
  DownloadLink,
  GraphqlModPayload,
  GraphqlModsPayload,
  GraphqlSearchModNode,
  Mod,
  ModFile,
  ModImage,
  ValidateResponse,
} from '../types/nexus';
import { NexusApiError } from '../utils/errors';

/** 【v23】解析 Retry-After：秒数或 HTTP 日期；失败返回 undefined 并退回指数退避。 */
function parseRetryAfterMs(headers: Headers | undefined): number | undefined {
  if (!headers || typeof headers.get !== 'function') {
    return undefined;
  }
  const raw = headers.get('Retry-After');
  if (!raw) {
    return undefined;
  }
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const date = Date.parse(raw);
  if (Number.isFinite(date)) {
    return Math.max(0, date - Date.now());
  }
  return undefined;
}

/**
 * 统一 fetch 封装：拼 URL、注入 apikey / Application-* 头、错误归一化。
 * path 必须以 '/' 开头且由 apiPath() 生成；endpoint 中不含密钥。
 */
export async function request<T>(
  path: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<T> {
  if (typeof path !== 'string' || !path.startsWith('/')) {
    throw new NexusApiError('内部错误：API 路径格式不正确', 0, String(path));
  }

  const url = `${APP_CONFIG.apiBaseUrl}${path.slice(1)}`;
  // 【v37/A2】内置超时 + 外部 signal 合并：任一触发即中止。
  const timeoutMs =
    Number.isFinite(APP_CONFIG.requestTimeoutMs) && APP_CONFIG.requestTimeoutMs > 0
      ? APP_CONFIG.requestTimeoutMs
      : 20000;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = (): void => {
    controller.abort();
  };
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', forwardAbort, { once: true });
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: apiKey,
        'Application-Name': APP_CONFIG.applicationName,
        'Application-Version': APP_CONFIG.applicationVersion,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (timedOut) {
      // 超时是可读的业务错误；外部主动取消仍保留原生 AbortError 语义。
      throw new NexusApiError('请求超时，请稍后重试', 0, path);
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new NexusApiError('网络异常，请检查连接', 0, path);
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', forwardAbort);
    }
  }

  if (!response.ok) {
    throw new NexusApiError(
      `请求失败（HTTP ${response.status}）`,
      response.status,
      path,
      parseRetryAfterMs(response.headers),
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new NexusApiError('服务器返回了无法解析的内容', response.status, path);
  }
}

/** 校验 Key：无效 Key 返回 valid:false 而非抛错；网络异常抛 NexusApiError。 */
export async function validateKey(apiKey: string): Promise<KeyValidationResult> {
  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    return {
      valid: false,
      tier: 'standard',
      userName: null,
      message: '请先填写 API Key',
    };
  }

  try {
    const data = await request<ValidateResponse>(apiPath.validate(), apiKey.trim());
    const tier: PremiumTier = Boolean(data.is_premium) ? 'premium' : 'standard';
    const userName = typeof data.name === 'string' && data.name.trim().length > 0 ? data.name.trim() : null;
    return {
      valid: true,
      tier,
      userName,
      message:
        tier === 'premium'
          ? '密钥有效 · Premium 用户，可一键直下'
          : '密钥有效 · 标准用户，下载将降级为手动方式',
    };
  } catch (error) {
    if (error instanceof NexusApiError && error.status === 401) {
      return {
        valid: false,
        tier: 'standard',
        userName: null,
        message: 'API Key 无效或已过期，请检查后重试',
      };
    }
    throw error;
  }
}

/** 获取模组元数据。 */
export async function fetchModInfo(modId: number, apiKey: string): Promise<Mod> {
  return request<Mod>(apiPath.modInfo(modId), apiKey);
}

/** 获取文件列表；异常返回结构时回退为空数组。 */
export async function fetchFiles(modId: number, apiKey: string): Promise<ModFile[]> {
  const files = await request<ModFile[]>(apiPath.files(modId), apiKey);
  return Array.isArray(files) ? files : [];
}

/** 【v8 B/E】Mod 详情 query：ID 标量变量，值由调用方用 String() 序列化。 */
const MOD_DETAILS_QUERY = `query ModDetails($modId: ID!, $gameId: ID!) {
  mod(modId: $modId, gameId: $gameId) {
    modId
    name
    version
    summary
    pictureUrl
    thumbnailUrl
    thumbnailLargeUrl
    tags { name }
    modRequirements {
      nexusRequirements {
        totalCount
        nodesCount
        nodes { modId modName notes url externalRequirement }
      }
    }
  }
}`;

/** 【v8 C】图片 query：N 网无 mod 级图片数组，仅取真实存在的单图字段。 */
const MOD_IMAGES_QUERY = `query ModImages($modId: ID!, $gameId: ID!) {
  mod(modId: $modId, gameId: $gameId) {
    modId
    pictureUrl
    thumbnailLargeUrl
    thumbnailUrl
  }
}`;

/**
 * 【v10 需求B】mods 搜索 query：变量化 $filter / $count，服务端已实测接受。
 * ID 标量一律 String() 序列化；不传 sort（枚举未定）。
 */
export const SEARCH_MODS_QUERY = `query SearchChineseTranslations($filter: ModsFilter, $count: Int) {
  mods(filter: $filter, count: $count) {
    nodes { modId name summary version createdAt updatedAt author uploader { name } }
    totalCount
  }
}`;

/** GraphQL 单请求统一超时（与 v7 images 口径一致，毫秒）。 */
const GRAPHQL_TIMEOUT_MS = 10000;

/**
 * 【v8 新增 / v11 需求A】通用 v2 GraphQL 请求：POST、apikey 仅走 header、AbortController 超时；
 * 任何异常（含 HTTP 非 2xx、非法 JSON、网络失败、超时）一律回 null，绝不抛到主流程。
 * 第 4 参 requireKey 默认 true：三参调用行为完全不变；为 false 时允许空 key 且不加 apikey header。
 * 密钥仅走 header，不拼进 URL、不写日志。
 */
export async function graphqlRequest<T>(
  query: string,
  variables: Record<string, unknown>,
  apiKey: string,
  requireKey: boolean = true,
  onRateLimited?: (retryAfterMs?: number) => void,
): Promise<unknown | null> {
  const key = typeof apiKey === 'string' ? apiKey : '';
  if (
    typeof query !== 'string' ||
    query.length === 0 ||
    (requireKey && key.length === 0)
  ) {
    return null;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), GRAPHQL_TIMEOUT_MS);
    const headers: Record<string, string> = {
      'Application-Name': APP_CONFIG.applicationName,
      'Application-Version': APP_CONFIG.applicationVersion,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (key.length > 0) {
      headers.apikey = key;
    }
    const response = await fetch(APP_CONFIG.images.v2BaseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!response.ok) {
      // 【v23】仅在 429 通知调用方降并发；返回语义仍是 null，旧调用零影响。
      if (response.status === 429 && typeof onRateLimited === 'function') {
        onRateLimited(parseRetryAfterMs(response.headers));
      }
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * 【v8 新增】拉取 Mod 详情裁剪载荷（summary / tags / requirements / version / 单图）。
 * 永不抛错：参数非法、GraphQL errors、缺 data.mod 一律回 null。
 * ID 标量用 String() 序列化，浏览器端大整数安全。
 */
export async function fetchGraphqlMod(
  modId: number,
  gameId: number,
  apiKey: string,
  onRateLimited?: (retryAfterMs?: number) => void,
): Promise<GraphqlModPayload | null> {
  if (
    !Number.isSafeInteger(modId) ||
    modId <= 0 ||
    !Number.isSafeInteger(gameId) ||
    gameId <= 0 ||
    typeof apiKey !== 'string' ||
    apiKey.length === 0
  ) {
    return null;
  }

  const payload = await graphqlRequest<unknown>(
    MOD_DETAILS_QUERY,
    { modId: String(modId), gameId: String(gameId) },
    apiKey,
    true,
    onRateLimited,
  );
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const envelope = payload as { data?: { mod?: unknown }; errors?: unknown };
  if (Array.isArray(envelope.errors) && envelope.errors.length > 0) {
    return null;
  }
  const mod = envelope.data?.mod;
  if (mod === null || typeof mod !== 'object' || Array.isArray(mod)) {
    return null;
  }
  return mod as GraphqlModPayload;
}

/**
 * 【v8 需求C】尽力获取预览图：改走合法 query + 真实存在的单图字段。
 * N 网 GraphQL 无 mod 级图片数组，数据源降级为 pictureUrl || thumbnailLargeUrl || thumbnailUrl，最多 1 张。
 * 任何失败一律回退 []，绝不抛到主流程；enabled 熔断开关与参数/URL 校验全部保留。
 */
export async function fetchModImages(
  modId: number,
  apiKey: string,
  gameId: number = APP_CONFIG.gameId,
): Promise<ModImage[]> {
  if (!APP_CONFIG.images.enabled) {
    return [];
  }
  if (
    !Number.isSafeInteger(modId) ||
    modId <= 0 ||
    !Number.isSafeInteger(gameId) ||
    gameId <= 0 ||
    typeof apiKey !== 'string' ||
    apiKey.length === 0
  ) {
    return [];
  }

  try {
    const payload = await graphqlRequest<unknown>(
      MOD_IMAGES_QUERY,
      { modId: String(modId), gameId: String(gameId) },
      apiKey,
    );
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return [];
    }
    const envelope = payload as { data?: { mod?: unknown }; errors?: unknown };
    if (Array.isArray(envelope.errors) && envelope.errors.length > 0) {
      return [];
    }
    const mod = envelope.data?.mod;
    if (mod === null || typeof mod !== 'object' || Array.isArray(mod)) {
      return [];
    }
    const candidate = mod as {
      pictureUrl?: unknown;
      thumbnailLargeUrl?: unknown;
      thumbnailUrl?: unknown;
    };
    const firstValid = (value: unknown): string =>
      typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';
    const url =
      firstValid(candidate.pictureUrl) ||
      firstValid(candidate.thumbnailLargeUrl) ||
      firstValid(candidate.thumbnailUrl);
    if (url.length === 0) {
      return [];
    }
    // 单图来源：去重无意义，仍保留 maxImages 截断语义（当前配置 12，恒为 1 张）。
    return [{ url }].slice(0, APP_CONFIG.images.maxImages);
  } catch {
    return [];
  }
}

/**
 * 【v10 需求B / v11 需求A】按搜索关键词查 mods 候选，供上层识别中文汉化模组。
 * modName 语义为「搜索关键词」：核心名提取由调用方（ModCard）负责，本函数原样使用 trim 值。
 * WILDCARD 的 value 直接写核心名（无星号、无转义）：服务端自行做词干/子串匹配，
 * 带字面星号会命中 0 条。E4 实测：mods 端点无需 key 且带无效 key 会失败，
 * 故本查询固定传空 key + requireKey=false，apiKey 参数保留仅为签名兼容，内部忽略。
 * 参数非法、errors 非空、节点非数组、网络异常一律回 []，永不抛。
 */
export async function fetchChineseTranslations(
  modName: string,
  apiKey: string,
  gameId: number = APP_CONFIG.gameId,
): Promise<GraphqlSearchModNode[]> {
  void apiKey;
  const keyword = typeof modName === 'string' ? modName.trim() : '';
  if (
    keyword.length === 0 ||
    !Number.isSafeInteger(gameId) ||
    gameId <= 0
  ) {
    return [];
  }

  try {
    const payload = await graphqlRequest<GraphqlModsPayload>(
      SEARCH_MODS_QUERY,
      {
        filter: {
          gameId: [{ value: String(gameId) }],
          // 【v11 P0 核心修复】value 直接写核心名：不加 * 包裹、不转义 * / ?。
          name: [{ value: keyword, op: 'WILDCARD' }],
        },
        count: APP_CONFIG.chineseTranslations.count,
      },
      '',
      false,
    );
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return [];
    }
    const envelope = payload as {
      data?: { mods?: { nodes?: unknown; totalCount?: unknown } };
      errors?: unknown;
    };
    if (Array.isArray(envelope.errors) && envelope.errors.length > 0) {
      return [];
    }
    const nodes = envelope.data?.mods?.nodes;
    if (!Array.isArray(nodes)) {
      return [];
    }
    // 非法节点直接剔除；保留原始对象形态，避免多余字段在透传中丢失。
    return nodes.filter((node): node is GraphqlSearchModNode => {
      if (node === null || typeof node !== 'object' || Array.isArray(node)) {
        return false;
      }
      const candidate = node as Partial<GraphqlSearchModNode>;
      // 【v10.2 P0】mods 查询的 modId 实际为 Int（JSON number），旧版只收 string 导致全部候选被剔除。
      const idOk =
        (typeof candidate.modId === 'string' && candidate.modId.trim().length > 0) ||
        (typeof candidate.modId === 'number' &&
          Number.isSafeInteger(candidate.modId) &&
          candidate.modId > 0);
      return (
        idOk &&
        typeof candidate.name === 'string' &&
        candidate.name.length > 0
      );
    });
  } catch {
    return [];
  }
}

/**
 * 生成下载直链。
 * 调用契约：仅当 tier === 'premium' 时由 DownloadService 调用；
 * 本函数不校验 tier，Premium 守卫由 buildDownloadPlan() 与 DownloadService 双重保证。
 * 非 Premium 路径绝不可触达此函数。
 */
export async function getDownloadLink(
  modId: number,
  fileId: number,
  apiKey: string,
): Promise<string> {
  const path = apiPath.downloadLink(modId, fileId);
  const links = await request<DownloadLink[]>(path, apiKey);
  if (!Array.isArray(links) || links.length === 0 || typeof links[0]?.URI !== 'string' || links[0].URI.length === 0) {
    throw new NexusApiError('未获取到可用的下载直链', 0, path);
  }
  return links[0].URI;
}
