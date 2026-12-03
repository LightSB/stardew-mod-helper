/**
 * 全局配置：game domain 的唯一配置点（D5）。
 * 所有 API 路径必须由 apiPath 派生，禁止在别处硬编码域名或 URL。
 */

/** 【v64/T01】唯一真实树实体的固定 id；UUID 形态，避免与用户随机 id 冲突。 */
export const FS_ROOT_ID = '7f3c1a90-5d24-4e8b-9a61-f5d0c2e7b641';
export const APP_CONFIG = {
  appName: '星露谷模组下载助手',
  applicationName: 'stardew-mod-helper',
  applicationVersion: '1.0.0',
  gameDomain: 'stardewvalley',
  /** 星露谷 N 网 gameId；仅当 v1 meta.game_id 缺失/非法时兜底，动态值优先 */
  gameId: 1303,
  /** 【v10 需求B / v11 需求A】按核心名搜索汉化候选的上限，唯一配置来源 */
  chineseTranslations: { count: 100 },
  apiBaseUrl: 'https://api.nexusmods.com/v1/',
  webBaseUrl: 'https://www.nexusmods.com',
  /** 【v37/A2】v1 REST 请求超时（毫秒）；网络挂起时避免永久 pending。 */
  requestTimeoutMs: 20000,
  /** SMAPI 版本兼容基线，内置可配置，不引入用户输入 */
  gameVersionBaseline: '1.6',
  /** 导出文件名前缀，最终形如 stardew-mods-2026-06-01.md */
  exportFileNamePrefix: 'stardew-mods',
  /** 【v23】更新检测：缓存有效期不变；worker 6 + 网络槽 12；429 统一退避参数 */
  update: {
    cacheTtlMs: 10 * 60 * 1000,
    concurrency: 6,
    retry: {
      maxAttempts: 3,
      baseDelayMs: 50,
      maxDelayMs: 400,
      jitterRatio: 0.15,
      cooldownMs: 1000,
    },
  },
  /** 上传大小阈值（字节）：100MB 提示 / 300MB 二次确认（不变） */
  upload: {
    softLimitBytes: 100 * 1024 * 1024,
    hardLimitBytes: 300 * 1024 * 1024,
  },
  /** 【v15/R3】打包文件名前缀：最终固定 Mods.zip（无日期） */
  pack: { fileNamePrefix: 'Mods' },
  /** 【v40/v41】native zip 后端预算：条目数只拦极端炸弹，解压总量按真实字节判定；maxWorkers 限制 iOS 堆/线程峰值。 */
  zip: {
    maxEntries: 200000,
    maxTotalUncompressed: 8 * 1024 * 1024 * 1024,
    maxEntryUncompressed: 512 * 1024 * 1024,
    maxWorkers: 2,
    level: 6,
  },
  /** 【v15/Q1】搜索分组通用容器段（大小写不敏感、多级剥离）唯一来源 */
  libraryGrouping: { genericContainerSegments: ['Mods'] },
  /** 【新增 Q10/R57】API Key 自动校验防抖（ms），组件禁止硬编码时长 */
  keyValidate: { debounceMs: 700 },
  /** 【新增 Q7/R60】manifest 递归查找最大深度（根层=0） */
  manifest: { maxDepth: 3 },
  /** 【新增 R59/R64/Q9】翻译配置：端点可审计、限频数值唯一来源 */
  translation: {
    sourceLang: 'en',
    targetLang: 'zh-CN',
    /** 主端点 MyMemory；扩展端点必须先实测并评审后再追加，不接未实测端点 */
    endpoints: [
      { id: 'mymemory', url: 'https://api.mymemory.translated.net/get', langPairSep: '|' },
    ],
    /** 单次请求分段上限（UTF-8 字节），MyMemory 约 500 字节上限，留安全余量 */
    maxSegmentBytes: 450,
    /** 单次 translateText 总量上限（UTF-8 字节），超限直接 too-long 降级 */
    maxTotalBytes: 20000,
    /** 单段请求超时（ms），AbortController 实现 */
    timeoutMs: 10000,
    /** 分段译文拼接分隔符 */
    joinSeparator: '\n',
  },
  /** 【v7 需求6】预览图：默认启用 v2 GraphQL 多图；enabled 仅作紧急熔断开关 */
  images: {
    enabled: true,
    maxImages: 12,
    swipeThresholdPx: 40,
    v2BaseUrl: 'https://api.nexusmods.com/v2/graphql',
  },
  /** 【新增 Q9】本地库软阈值：>500MB 提示，不硬限制 */
  librarySoftLimitBytes: 500 * 1024 * 1024,
  /** 【新增 R53】库清单文件名前缀 → stardew-mod-library-YYYY-MM-DD.{md|json|csv} */
  libraryExportFileNamePrefix: 'stardew-mod-library',
  /**
   * 【新增 R49 / v62根治】IndexedDB 库约定。
   * - name/version：物理库名与 IDB 版本号，保持不变（旧版本仍可读）。
   * - schemaVersion：逻辑 schema，v61=5（读取期实体化），v62根治=6（读取期零迁移 + 一次性收敛），
   *   v64=7（单一真实树 + 逐模组索引）；唯一来源在此。
   * - convergenceSchemaVersion：schema6 收敛迁移自身的版本，固定 6，使 schema7 之后不再重跑/覆盖其快照。
   * - unifiedTreeMetaKey / unifiedTreeSnapshotMetaKey：schema7 状态与写前快照（键见 meta store）。
   */
  db: {
    name: 'stardew-mod-helper',
    version: 1,
    schemaVersion: 7,
    convergenceSchemaVersion: 6,
    convergenceMetaKey: 'treeConvergence',
    convergenceSnapshotMetaKey: 'treeConvergenceSnapshot',
    unifiedTreeMetaKey: 'unifiedTree',
    unifiedTreeSnapshotMetaKey: 'unifiedTreeSnapshot',
    /**
     * 【v67】自愈独立元键：schema 保持 7、IDB version 保持 1，绝不 bump。
     * unifiedTreeHeal* 与 unifiedTree/unifiedTreeSnapshot/treeConvergence* 完全隔离；
     * 原迁移 done 标记不动，坏库靠健康守卫突破幂等后写这两个新键。
     */
    unifiedTreeHealMetaKey: 'unifiedTreeHeal',
    unifiedTreeHealSnapshotMetaKey: 'unifiedTreeHealSnapshot',
    fsRootId: FS_ROOT_ID,
  },
  /** 不变 */
  storageKeys: {
    apiKey: 'sdmh.apiKey',
    history: 'sdmh.history',
    theme: 'sdmh.theme',
    lastIds: 'sdmh.lastIds',
    /** 【v24】按 ID 勾选面板展开态 */
    showIds: 'sdmh.showIds',
    /** 【v24】本地库排序模式 */
    librarySort: 'sdmh.librarySort',
    /** 【v35】本地库文件夹树展开态（只存 expandMode + expandedOverrides，不存勾选） */
    folderExpandUi: 'sdmh.folderExpandUi',
    /** 【v24】全局字体模式 */
    fontMode: 'sdmh.fontMode',
    /** 【v40】当前主导航页；非法值回退 download */
    tab: 'sdmh.tab',
    /** 【v40】设置页保存的库清单默认导出格式 */
    libraryExportFormat: 'sdmh.libraryExportFormat',
  },
} as const;

/**
 * 解析 gameId：仅合法正整数透传，缺失/非法一律回退 APP_CONFIG.gameId（星露谷 1303）。
 * 动态优先取 v1 meta.game_id；此函数只作兜底工具，纯函数零副作用。
 */
export function resolveGameId(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : APP_CONFIG.gameId;
}

/** Nexus API v1 与网页端路径生成器（search 已随 R48 删除）。 */
export const apiPath = {
  validate: () => '/users/validate.json',
  modInfo: (modId: number) => `/games/${APP_CONFIG.gameDomain}/mods/${modId}.json`,
  files: (modId: number) => `/games/${APP_CONFIG.gameDomain}/mods/${modId}/files.json`,
  /** v1 路径字符串保留备用；实际多图由 v2 GraphQL 获取（见 fetchModImages）。 */
  images: (modId: number) => `/games/${APP_CONFIG.gameDomain}/mods/${modId}/images.json`,
  v2Graphql: () => '/v2/graphql',
  downloadLink: (modId: number, fileId: number) =>
    `/games/${APP_CONFIG.gameDomain}/mods/${modId}/files/${fileId}/download_link.json`,
  filePage: (modId: number, fileId: number) =>
    `${APP_CONFIG.webBaseUrl}/${APP_CONFIG.gameDomain}/mods/${modId}?tab=files&file_id=${fileId}`,
  /** 模组主页（不带 file_id），与 filePage() 并存、互不覆盖 */
  modPage: (modId: number) =>
    `${APP_CONFIG.webBaseUrl}/${APP_CONFIG.gameDomain}/mods/${modId}`,
  /** 【v8 需求C】模组图片页（N 网 images tab），供图库「看全部图片」入口使用 */
  modImagesPage: (modId: number) =>
    `${APP_CONFIG.webBaseUrl}/${APP_CONFIG.gameDomain}/mods/${modId}?tab=images`,
} as const;
