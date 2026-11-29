import JSZip from 'jszip';
import { APP_CONFIG } from '../config';
import type {
  FlatFileItem,
  FSTreeNode,
  LocalMod,
  Manifest,
  ManifestIssueDetail,
  ManifestLocation,
  ManifestLookup,
  ManifestParseResult,
  ModParseOutcome,
  ModSource,
  ManifestTextParse,
  ProgressCallback,
} from '../types/workspace';
import {
  ManifestParseIssueError,
  parseJsoncManifest,
  parseManifestObject as parseManifestObjectFromJsonc,
} from '../utils/manifestJsonc';
import { blobToBytes, buildTreeFromPaths, computeStats, guessMime, readBlobText } from '../utils/fsTree';
import { extractNexusModIds } from './updateService';

// v18：判定源下沉到 utils/manifestJsonc 后保持旧导入路径兼容。
export { parseManifestObject } from '../utils/manifestJsonc';

export type ZipMode = 'folder-zip' | 'single-zip';

const SYSTEM_SEGMENTS = new Set(['__MACOSX', '.DS_Store', 'Thumbs.db']);
const MANIFEST_NAME = /^manifest\.json$/i;
/** 逐 slice catch：仅放行已知中文常量，其他一律中文兜底，绝不直取原生 error.message。 */
const KNOWN_CHINESE_REASONS = new Set(['未找到 manifest.json']);
const MANIFEST_FALLBACK_REASON = 'manifest.json 解析失败，请检查文件内容';

/**
 * 【R70 / v34/R2】manifest 文本预读缓存：parseModsZip 阶段把每个 manifest blob 解析好放进 WeakMap，
 * 使同步的 findAllManifestLocations 能拿到真实 Manifest；独立调用时回落为空 Manifest 占位。
 * 【v34/R2】buildModFromLocation 命中缓存时直接复用，避免同一 manifest 二次 blob→text→parse
 * （大包多模组时这段重复解析会产生可观的临时字符串峰值）；未命中仍按原路径解析并抛错，失败隔离不变。
 */
const manifestCache = new WeakMap<Blob, Manifest>();

function normalizeEntryName(name: string): string {
  return name.replace(/^\.\//, '').replace(/^\/+/, '');
}

function isSystemEntry(name: string): boolean {
  const normalized = normalizeEntryName(name);
  const segments = normalized.split('/').filter((segment) => segment.length > 0);
  return segments.some(
    (segment) => SYSTEM_SEGMENTS.has(segment) || segment.startsWith('._'),
  );
}

function createLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** v18：字段解析口径已迁入 utils/manifestJsonc，本文件仅保留别名供内部调用。 */
const parseManifestObject = parseManifestObjectFromJsonc;

/**
 * 【v12/R2a】manifest 文本解析二态契约（形状不变）。
 * 【v18】委托 parseJsoncManifest：严格 JSON 零变化，带注释 / 尾逗号也可通过；
 * reason 枚举保持 INVALID_JSON / NOT_JSON_OBJECT，旧调用方（writeManifest）零改动。
 */
export function parseManifestText(text: string): ManifestTextParse {
  const result = parseJsoncManifest(text);
  return result.ok
    ? { ok: true, manifest: result.manifest }
    : { ok: false, reason: result.reason };
}

/**
 * 【v12/R4a,R4b + v18/Q4】只改大小写不敏感的 name 键（无则补 Name），未知键完整保留。
 * 复用同一容错判定源：带注释 / 尾逗号 manifest 也能改名；
 * normalizedText 已被底座验证为严格合法 JSON，此处仅为保留未知键做对象还原，
 * 输出 JSON.stringify 后必为严格合法 JSON（注释 / 尾逗号被净化，属 Q4 预期副作用）。
 * 失败抛 ManifestParseIssueError（中文 message），由调用方 try/catch 就地提示。
 */
export function patchManifestName(text: string, name: string): string {
  const result = parseJsoncManifest(text);
  if (!result.ok) {
    throw new ManifestParseIssueError(result.error, result.reason);
  }
  const parsed: unknown = JSON.parse(result.normalizedText);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ManifestParseIssueError(
      { hint: 'manifest.json 顶层必须是 JSON 对象（请用 { } 包裹）' },
      'NOT_JSON_OBJECT',
    );
  }
  const next: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
  const nameKey = Object.keys(next).find((key) => key.toLowerCase() === 'name');
  if (nameKey !== undefined) {
    next[nameKey] = name;
  } else {
    next.Name = name;
  }
  return JSON.stringify(next, null, 2);
}

/** 严格后代：child 位于 parent 之下且不等于 parent；根层 parent='' 时任何非空目录均为后代。 */
function isStrictDescendant(child: string, parent: string): boolean {
  if (parent.length === 0) {
    return child.length > 0;
  }
  return child.startsWith(`${parent}/`);
}

/** 归属判断：folder（可为''）是否位于 root 之内（含 root 自身）。 */
function isWithin(root: string, folder: string): boolean {
  if (root.length === 0) {
    return true;
  }
  return folder === root || folder.startsWith(`${root}/`);
}

/** 取父文件夹路径：'Mods/CP' → 'Mods'；'CP' → ''；'' → ''。 */
function parentFolderPath(path: string): string {
  const parts = path.split('/').filter((segment) => segment.length > 0);
  return parts.slice(0, -1).join('/');
}

/**
 * 【新增 R70】全局递归定位：对 zip 内所有非系统条目，找 basename 匹配 manifest.json 的文件。
 * 大小写不敏感；跳过 __MACOSX/.DS_Store/Thumbs.db/._*。纯定位，不重复读 Blob 内容。
 * 返回按 folderPath 深度升序、路径字典序排列；groupPath = 所在文件夹完整路径（供上层分组）。
 */
export function findAllManifestLocations(items: FlatFileItem[]): ManifestLocation[] {
  const locations: ManifestLocation[] = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item.path !== 'string' || item.path.length === 0 || !item.blob) {
      continue;
    }
    const path = normalizeEntryName(item.path);
    if (path.length === 0 || isSystemEntry(path)) {
      continue;
    }
    const segments = path.split('/').filter((segment) => segment.length > 0);
    const fileName = segments[segments.length - 1] ?? '';
    if (!MANIFEST_NAME.test(fileName)) {
      continue;
    }
    const folderSegments = segments.slice(0, -1);
    const folderPath = folderSegments.join('/');
    const rootFolder = folderSegments[folderSegments.length - 1] ?? '';
    locations.push({
      manifestPath: path,
      folderPath,
      rootFolder,
      groupPath: folderPath,
      manifest: manifestCache.get(item.blob) ?? parseManifestObject({}),
    });
  }
  return locations.sort(
    (a, b) =>
      a.folderPath.split('/').length - b.folderPath.split('/').length ||
      a.folderPath.localeCompare(b.folderPath),
  );
}

/**
 * 【新增 R70/Q11】父子归属：按 folderPath 深度升序处理；对每个模组 F，认领位于 F.folderPath
 * 之内（含直接散文件）且不属于任何严格更深 manifest 文件夹的条目；G 子树整棵从 F 剔除。
 * 返回的 items 路径已 strip 到模组根。
 */
export function splitTreeByManifests(
  items: FlatFileItem[],
  locations: ManifestLocation[],
): Array<{ location: ManifestLocation; items: FlatFileItem[] }> {
  const all = Array.isArray(items) ? items : [];
  return (Array.isArray(locations) ? locations : []).map((location) => {
    const excludedFolders = locations
      .filter((other) => other !== location && isStrictDescendant(other.folderPath, location.folderPath))
      .map((other) => other.folderPath);
    const prefix = location.folderPath.length > 0 ? `${location.folderPath}/` : '';
    const claimed: FlatFileItem[] = [];
    for (const item of all) {
      const path = normalizeEntryName(item.path);
      const segments = path.split('/').filter((segment) => segment.length > 0);
      const folder = segments.slice(0, -1).join('/');
      if (!isWithin(location.folderPath, folder)) {
        continue;
      }
      if (excludedFolders.some((excluded) => isWithin(excluded, folder))) {
        continue;
      }
      claimed.push({
        ...item,
        path: prefix.length > 0 && path.startsWith(prefix) ? path.slice(prefix.length) : path,
      });
    }
    return { location, items: claimed };
  });
}

/**
 * 【新增 R70/Q10】从单个 manifest 定位 + 条目切片组装 LocalMod；字段全部来自该 manifest。
 * 坏 manifest JSON 直接抛出，由 parseModsZip 的逐模组 try/catch 失败隔离。
 * groupPath 取 manifest 所在文件夹的父路径：同一父文件夹下多子模组才能聚合展开（Q12）。
 */
export async function buildModFromLocation(
  location: ManifestLocation,
  items: FlatFileItem[],
  source: ModSource,
): Promise<LocalMod> {
  const relativeManifest = location.folderPath.length > 0
    ? location.manifestPath.slice(location.folderPath.length + 1)
    : location.manifestPath;
  let manifestItem = items.find(
    (item) => normalizeEntryName(item.path) === relativeManifest,
  );
  if (!manifestItem) {
    manifestItem = items.find((item) =>
      MANIFEST_NAME.test(normalizeEntryName(item.path).split('/').pop() ?? ''),
    );
  }
  if (!manifestItem) {
    throw new Error('未找到 manifest.json');
  }
  // 【v34/R2】优先复用预读阶段已解析的 manifest，避免重复读取 Blob 与重复解析。
  // 缓存只由 parseModsZip 在成功解析后写入；坏 manifest 不入库，仍在此处解析并抛错进 skipped。
  const cachedManifest = manifestCache.get(manifestItem.blob);
  let manifest: Manifest;
  if (cachedManifest !== undefined) {
    manifest = cachedManifest;
  } else {
    const text = await readBlobText(manifestItem.blob);
    const result = parseJsoncManifest(text);
    if (!result.ok) {
      // detail 与中文 reason 随自定义错误无损传给 parseModsZip；绝不拼接原生 error。
      throw new ManifestParseIssueError(result.error, result.reason);
    }
    manifest = result.manifest;
    manifestCache.set(manifestItem.blob, manifest);
  }
  const fileTree = buildTreeFromPaths(items);
  const stats = computeStats(fileTree);
  const updateKeys = manifest.UpdateKeys;
  const addedAt = new Date().toISOString();
  const id = createLocalId();
  const rootFolder = location.rootFolder;
  return {
    id,
    name: manifest.Name || rootFolder || location.folderPath || '未命名模组',
    author: manifest.Author,
    version: manifest.Version,
    description: manifest.Description,
    manifest,
    updateKeys,
    nexusModIds: extractNexusModIds(updateKeys),
    fileTree,
    fileCount: stats.fileCount,
    totalSize: stats.totalSize,
    rootFolder,
    source,
    uniqueId: manifest.UniqueID,
    updateStatus: 'latest',
    updateInfo: null,
    checkError: '',
    note: '',
    degraded: false,
    lastCheckedAt: null,
    addedAt,
    manifestFoundPath: relativeManifest,
    manifestDepth: 0,
    groupPath: parentFolderPath(location.folderPath),
  };
}

/**
 * 上传入口（R70 重写）：File → JSZip.loadAsync → 一次性读 FlatFileItem[]（过滤系统项）
 * → 全局找所有 manifest → 按 manifest 文件夹切子树 → 逐模组组装 → 计算分组。
 * 坏 manifest / 加密包进 skipped，已成功模组照常返回（失败隔离）；只读不改用户文件。
 */
export async function parseModsZip(
  file: File,
  mode: ZipMode,
  onProgress?: ProgressCallback,
): Promise<ModParseOutcome> {
  const outcome: ModParseOutcome = {
    mods: [],
    skipped: [],
    duplicateNames: [],
    recognizedFolders: [],
    groups: [],
  };
  onProgress?.({ phase: 'reading', current: 0, total: file.size, message: '正在读取 zip 文件' });

  try {
    // 【v34/R2】直接把 File/Blob 交给 JSZip：不再先 arrayBuffer() 造一份整包副本长期持有。
    // JSZip 内部仍会读取整包字节（库必需），但源码不再同时持有 buffer + zip 两份全量数据，
    // 峰值从约 2×文件大小降为约 1×，这是 >300MB 包在 iOS 上 OOM 的主因修复。
    const zip = await JSZip.loadAsync(file);
    onProgress?.({ phase: 'reading', current: file.size, total: file.size, message: '读取完成' });
    const entries = Object.values(zip.files).filter(
      (entry) => !entry.dir && normalizeEntryName(entry.name).length > 0 && !isSystemEntry(entry.name),
    );
    if (entries.length === 0) {
      outcome.skipped.push({ name: file.name, reason: '压缩包内没有可识别的 manifest.json' });
      return outcome;
    }

    const items: FlatFileItem[] = [];
    let readCount = 0;
    for (const entry of entries) {
      const path = normalizeEntryName(entry.name);
      const blob = await entry.async('blob');
      const item: FlatFileItem = { path, blob, mime: guessMime(path) };
      items.push(item);
      readCount += 1;
      if (MANIFEST_NAME.test(path.split('/').pop() ?? '')) {
        try {
          // 与 buildModFromLocation 共用同一判定源，口径统一；失败仍静默（失败隔离不变）。
          const result = parseJsoncManifest(await readBlobText(blob));
          if (result.ok) {
            manifestCache.set(blob, result.manifest);
          }
        } catch {
          // 坏 manifest 不写缓存，仍由 buildModFromLocation 解析并抛错，逐模组进 skipped
        }
      }
      if (readCount % 20 === 0) {
        onProgress?.({ phase: 'unzip', current: readCount, total: entries.length, message: '正在解压' });
      }
    }
    onProgress?.({
      phase: 'unzip',
      current: entries.length,
      total: entries.length,
      message: '解压完成',
    });

    const locations = findAllManifestLocations(items);
    if (locations.length === 0) {
      outcome.skipped.push({ name: file.name, reason: '压缩包内没有可识别的 manifest.json' });
      return outcome;
    }
    outcome.recognizedFolders = Array.from(
      new Set(locations.map((location) => location.rootFolder).filter((name) => name.length > 0)),
    );

    const slices = splitTreeByManifests(items, locations);
    // 【v34/R2】切片已复制出独立的 item 对象（Blob 共享引用），及时释放全量中间数组，
    // 避免解压期间同时持有 items + slices 两层扁平清单。
    items.length = 0;
    onProgress?.({ phase: 'manifest', current: 0, total: slices.length, message: '正在解析 manifest' });
    for (let index = 0; index < slices.length; index += 1) {
      const slice = slices[index];
      try {
        outcome.mods.push(await buildModFromLocation(slice.location, slice.items, mode));
      } catch (error) {
        // 【v16/R2-a】仅单 slice 失败有 location：补文件夹路径与失败文件路径；整包级失败仍留空。
        // 【v18/R2-a/d】instanceof 取结构化 detail + 中文 reason；禁止直取原生 error.message。
        let reason = MANIFEST_FALLBACK_REASON;
        let issueDetail: ManifestIssueDetail | undefined;
        if (error instanceof ManifestParseIssueError) {
          reason = error.message;
          issueDetail = error.detail;
        } else if (error instanceof Error && KNOWN_CHINESE_REASONS.has(error.message)) {
          reason = error.message;
        }
        outcome.skipped.push({
          name: slice.location.rootFolder || file.name,
          reason,
          folderPath: slice.location.folderPath,
          path: slice.location.manifestPath,
          ...(issueDetail !== undefined ? { issueDetail } : {}),
        });
      }
      onProgress?.({
        phase: 'manifest',
        current: index + 1,
        total: slices.length,
        message: '正在解析 manifest',
      });
    }

    // groups：按 LocalMod.groupPath（父文件夹）聚合 childIds
    const grouped = new Map<string, string[]>();
    for (const mod of outcome.mods) {
      const groupPath = mod.groupPath ?? '';
      if (groupPath.length === 0) {
        continue;
      }
      const childIds = grouped.get(groupPath) ?? [];
      childIds.push(mod.id);
      grouped.set(groupPath, childIds);
    }
    outcome.groups = Array.from(grouped, ([parentPath, childIds]) => ({
      parentPath,
      parentName: parentPath.split('/').filter((segment) => segment.length > 0).pop() ?? parentPath,
      childIds,
    }));

    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    for (const mod of outcome.mods) {
      const duplicateById = mod.uniqueId.length > 0 && seenIds.has(mod.uniqueId);
      const duplicateByName = seenNames.has(mod.name);
      if (duplicateById || duplicateByName) {
        outcome.duplicateNames.push(mod.name);
      }
      if (mod.uniqueId.length > 0) {
        seenIds.add(mod.uniqueId);
      }
      seenNames.add(mod.name);
    }
  } catch {
    outcome.skipped.push({ name: file.name, reason: '无法解压：文件可能已加密或损坏' });
  }
  return outcome;
}

/** 【签名保留】从扁平文件项层级建树（内部调用 fsTree.buildTreeFromPaths），过滤系统项。 */
export async function buildTreeFromEntries(
  items: FlatFileItem[],
  onProgress?: ProgressCallback,
): Promise<FSTreeNode[]> {
  const filtered = (Array.isArray(items) ? items : []).filter(
    (item) => item && typeof item.path === 'string' && item.path.length > 0 && !isSystemEntry(item.path),
  );
  const tree = buildTreeFromPaths(filtered);
  onProgress?.({ phase: 'unzip', current: filtered.length, total: filtered.length, message: '解压完成' });
  return tree;
}

/**
 * 【签名与行为保留】纯函数：BFS 层级查找，根优先，跳过系统目录，多候选取最浅+路径最短。
 * 不读 Blob；foundPath 相对模组根、'/' 分隔；根层深度 0，未找到为 -1。
 */
export function findManifestPath(
  fileTree: FSTreeNode[],
  maxDepth: number = APP_CONFIG.manifest.maxDepth,
): ManifestLookup {
  const missing: ManifestLookup = { node: null, foundPath: '', depth: -1 };
  if (!Array.isArray(fileTree) || fileTree.length === 0) {
    return missing;
  }
  const limit = Number.isFinite(maxDepth) && maxDepth >= 0
    ? maxDepth
    : APP_CONFIG.manifest.maxDepth;

  let level: Array<{ node: FSTreeNode; path: string }> = fileTree
    .filter((node) => node && !isSystemEntry(node.name))
    .map((node) => ({ node, path: node.name }));
  let depth = 0;

  while (level.length > 0 && depth <= limit) {
    const candidates = level.filter(
      ({ node }) =>
        node.kind === 'file' && MANIFEST_NAME.test(node.name) && node.data !== undefined,
    );
    if (candidates.length > 0) {
      candidates.sort(
        (a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path),
      );
      return { node: candidates[0].node, foundPath: candidates[0].path, depth };
    }
    if (depth >= limit) {
      break;
    }
    const next: Array<{ node: FSTreeNode; path: string }> = [];
    for (const entry of level) {
      if (entry.node.kind !== 'dir') {
        continue;
      }
      for (const child of entry.node.children) {
        if (!child || isSystemEntry(child.name)) {
          continue;
        }
        next.push({ node: child, path: `${entry.path}/${child.name}` });
      }
    }
    level = next;
    depth += 1;
  }
  return missing;
}

/** 【签名与行为保留】根优先 + 限深递归定位 manifest，命中后读取解析并回填路径/深度。 */
export async function extractManifest(fileTree: FSTreeNode[]): Promise<ManifestParseResult> {
  const lookup = findManifestPath(fileTree);
  if (lookup.node === null || lookup.node.data === undefined) {
    return { manifest: null, reason: '未找到有效的 manifest.json', foundPath: '', depth: -1 };
  }
  try {
    // 【v18/A1】顺带统一到唯一判定源：严格 JSON 行为零变化，
    // ManifestParseResult 契约与 reason 文案（未找到有效的 manifest.json）保持不变。
    const parsed = parseManifestText(await readBlobText(lookup.node.data));
    if (!parsed.ok) {
      return {
        manifest: null,
        reason: '未找到有效的 manifest.json',
        foundPath: lookup.foundPath,
        depth: lookup.depth,
      };
    }
    return {
      manifest: parsed.manifest,
      foundPath: lookup.foundPath,
      depth: lookup.depth,
    };
  } catch {
    return {
      manifest: null,
      reason: '未找到有效的 manifest.json',
      foundPath: lookup.foundPath,
      depth: lookup.depth,
    };
  }
}

/** 【新增 Q4】rootFolder → sanitize(name) → mod-{id}，打包共用此函数。 */
export function resolveModFolderName(mod: LocalMod): string {
  const raw = mod.rootFolder || (mod.name ? sanitizeFileName(mod.name, '') : '') || `mod-${mod.id}`;
  return sanitizeFileName(raw, `mod-${mod.id}`);
}

/** v3 兼容别名：语义已与 resolveModFolderName 一致（rootFolder 优先）。 */
export function resolvePackFolderName(mod: LocalMod): string {
  return resolveModFolderName(mod);
}

/** 去非法字符 `<>:"/\|?*` 与控制字符、压缩空白、去首尾空格与结尾点；空串返回 fallback。 */
export function sanitizeFileName(name: string, fallback: string): string {
  if (typeof name !== 'string') {
    return fallback;
  }
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/** 【v15/R3】打包文件名固定 Mods.zip；保留可选 now 参数并忽略，兼容旧调用/测试签名。 */
export function buildPackFileName(_now: Date = new Date()): string {
  return `${APP_CONFIG.pack.fileNamePrefix}.zip`;
}

/** 【签名与行为保留】递归打包 FSTreeNode；重名 -2 后缀去重不变。 */
export async function packTreeToZip(
  mods: LocalMod[],
  onProgress?: ProgressCallback,
): Promise<Blob> {
  const zip = new JSZip();
  const used = new Map<string, number>();
  const totalFiles = (Array.isArray(mods) ? mods : []).reduce(
    (sum, mod) => sum + computeStats(mod.fileTree).fileCount,
    0,
  );
  let done = 0;

  for (const mod of Array.isArray(mods) ? mods : []) {
    const baseFolder = resolveModFolderName(mod);
    let folder = baseFolder;
    let suffix = used.get(baseFolder) ?? 1;
    while (used.has(folder)) {
      suffix += 1;
      folder = `${baseFolder}-${suffix}`;
    }
    used.set(baseFolder, suffix);
    used.set(folder, suffix);

    const walk = async (nodes: FSTreeNode[], prefix: string): Promise<void> => {
      for (const node of nodes) {
        const relative = prefix.length > 0 ? `${prefix}/${node.name}` : node.name;
        if (node.kind === 'dir') {
          await walk(node.children, relative);
          continue;
        }
        if (!node.data) {
          continue;
        }
        const bytes = await blobToBytes(node.data);
        zip.file(`${folder}/${relative}`, bytes);
        done += 1;
        onProgress?.({
          phase: 'packing',
          current: done,
          total: totalFiles,
          message: `正在打包 ${mod.name}`,
        });
      }
    };
    await walk(mod.fileTree, '');
  }

  return zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) =>
      onProgress?.({
        phase: 'packing',
        current: Math.round(metadata.percent),
        total: 100,
        message: '正在生成 zip',
      }),
  );
}

/** 向后兼容别名（v3 测试与既有调用）：内部直接 return packTreeToZip(...)。 */
export function buildModsZip(mods: LocalMod[], onProgress?: ProgressCallback): Promise<Blob> {
  return packTreeToZip(mods, onProgress);
}
