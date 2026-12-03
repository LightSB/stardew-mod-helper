import { APP_CONFIG } from '../config';
import {
  readBlob,
  withZipReader,
  writeZip,
  ZipBudgetError,
  type ZipEntryHandle,
  type ZipWriteItem,
} from './zipBackend';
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
import { isRealMod } from '../types/workspace';
import {
  ZipEntryBudget,
  buildPlainFolderMod,
  collectOrphanEntries,
} from '../utils/zipEntryClassifier';
import {
  ManifestParseIssueError,
  parseJsoncManifest,
  parseManifestObject as parseManifestObjectFromJsonc,
} from '../utils/manifestJsonc';
import { buildTreeFromPaths, computeStats, guessMime, readBlobText } from '../utils/fsTree';
import { isSystemEntry } from '../utils/systemEntry';
import {
  buildFsRoot,
  buildIndexRecord,
  makeImportKey,
  mergeByPath,
} from '../utils/unifiedTreeMigration';
import { isImportPersistable } from '../utils/unifiedTreeSelfHeal';
import { extractNexusModIds } from './updateService';

// v18：判定源下沉到 utils/manifestJsonc 后保持旧导入路径兼容。
export { parseManifestObject } from '../utils/manifestJsonc';

// 【v51/T01】唯一判定源下沉到共享 util；Thumbs.db 已移出过滤集合（非 macOS 垃圾）。
export { isSystemEntry } from '../utils/systemEntry';

export type ZipMode = 'folder-zip' | 'single-zip';

const MANIFEST_NAME = /^manifest\.json$/i;
/** 逐 slice catch：仅放行已知中文常量，其他一律中文兜底，绝不直取原生 error.message。 */
const KNOWN_CHINESE_REASONS = new Set(['未找到 manifest.json']);
const MANIFEST_FALLBACK_REASON = 'manifest.json 解析失败，请检查文件内容';
const ZIP_BUDGET_REASON = '压缩包超出限制：条目数或解压后总量过大';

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
 * 【v62根治/T03】父子归属：按 folderPath 深度升序处理；对每个模组 F，认领位于 F.folderPath
 * 之内（含直接散文件）且不属于任何严格更深 manifest 文件夹的条目；G 子树整棵从 F 剔除。
 *
 * 【关键变更】返回的 items 路径**保留 zip 完整相对路径，不再 strip 到模组根**。
 * fileTree 由 buildTreeFromPaths(items) 直接建成压缩包里的原始目录层级——压缩前啥样、解压后啥样；
 * 读取期与导入期都不再叠加 sourcePath 父链（根治重复包父链）。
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
      claimed.push({ ...item, path });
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
  // 【v62根治/T03】items 的 path 已是 zip 完整相对路径（splitTreeByManifests 不再 strip），
  // 因此 manifest 用完整路径定位；relativeManifest 仅为 manifestFoundPath 展示/去重兼容而保留。
  const relativeManifest = location.folderPath.length > 0
    ? location.manifestPath.slice(location.folderPath.length + 1)
    : location.manifestPath;
  let manifestItem = items.find(
    (item) => normalizeEntryName(item.path) === location.manifestPath,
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
  // 【v62根治/T03】单一物化点：buildTreeFromPaths 以 zip 完整相对路径建树，
  // 得到的就是压缩包里的原始目录层级；不包 sourcePath、不叠 ::mat::、不重复包父链。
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
    // 【v44】真实模组同样写增量字段，便于搜索与日志统一读取；isPlainFolder 保持缺省 false。
    displayName: manifest.Name || rootFolder || '未命名模组',
    sourcePath: location.folderPath.length > 0 ? `${location.folderPath}/` : '__root__/',
    // 新导入的 fileTree 已是完整 zip 路径的单一真实树：打稳定契约标记，读取/收敛期零迁移。
    sourcePathMaterialized: true,
  };
}

/**
 * 上传入口（R70 重写 / v38 OOM 修复 / v40 native 后端）：File → withZipReader → **只遍历目录**识别 manifest 分组
 * → 仅预读极小的 manifest.json → **逐组按需解压** → 逐模组组装 → 立即释放该组 Blob 引用 → 计算分组。
 *
 * 【v38 峰值内存修复】旧流程「先全量解压成 items → 再 splitTreeByManifests 出 slices」会让
 * items 与 slices 两层扁平清单同时持有全包 Blob（PNG/音频解压后常远大于压缩体积），是 iOS OOM 主因。
 * 新流程用极小的占位 Blob 构造 skeleton，完整复用 findAllManifestLocations / splitTreeByManifests
 * 的分组与父子归属口径（纯路径计算，零内容解压）；真实内容只在处理某一组时解压，峰值从
 * 「整包解压 Blob + items + slices」降为「Blob 存储中的压缩数据 + 当前组 Blob」。
 *
 * 坏 manifest / 加密包进 skipped，已成功模组照常返回（失败隔离）；只读不改用户文件。
 * 进度阶段与文案、recognizedFolders / groups / duplicateNames 口径与旧版完全一致。
 */
export async function parseModsZip(
  file: File,
  mode: ZipMode,
  onProgress?: ProgressCallback,
): Promise<ModParseOutcome> {
  const outcome: ModParseOutcome = {
    mods: [],
    fsRoot: null,
    indexMods: [],
    skipped: [],
    duplicateNames: [],
    recognizedFolders: [],
    groups: [],
  };
  const zipName = file.name || 'archive.zip';
  onProgress?.({ phase: 'reading', current: 0, total: file.size, message: '正在读取 zip 文件' });

  try {
    // 【v40】唯一 zip I/O 出口：native 后端惰性读中央目录，预算超限在解压前拦截。
    await       withZipReader(file, async (zip) => {
      // withZipReader 返回回调时中央目录已枚举完毕，reading 进度一次置满（文案不变）。
      onProgress?.({ phase: 'reading', current: file.size, total: file.size, message: '读取完成' });

      // 【v64/T02】唯一真实树：逐桶把「zip 完整相对路径树」归并进同一棵 FsRoot，
      // 原解析视图（outcome.mods）仍逐字产出，落库一律用 fsRoot + indexMods。
      const importKey = makeImportKey();
      let fsTree: FSTreeNode[] = [];
      const absorb = (tree: FSTreeNode[]): void => {
        fsTree = mergeByPath(fsTree, [Array.isArray(tree) ? tree : []]).tree;
      };

      // ① 只消费元数据句柄，不解压任何文件内容；建立「归一化路径 → handle」映射供后续按组解压。
      const entryByName = new Map<string, ZipEntryHandle>();
      for await (const entry of zip.listEntries()) {
        if (entry.directory) {
          continue;
        }
        const path = normalizeEntryName(entry.name);
        if (path.length === 0 || isSystemEntry(path)) {
          continue;
        }
        entryByName.set(path, entry);
      }
      if (entryByName.size === 0) {
        outcome.skipped.push({ name: file.name, reason: '压缩包内没有可识别的 manifest.json' });
        return;
      }

      // ② 用极小的占位 Blob 构造 skeleton，完整复用既有分组/归属逻辑（纯路径计算，零内容解压）。
      const placeholderBlob = new Blob([]);
      const skeleton: FlatFileItem[] = Array.from(entryByName.keys()).map((path) => ({
        path,
        blob: placeholderBlob,
        mime: guessMime(path),
      }));
      const locations = findAllManifestLocations(skeleton);
      // 【v44】无 manifest 不再整包判失败：所有条目走阶段二，作为普通文件夹原样可见。
      if (locations.length === 0) {
        skeleton.length = 0;
        const budget = new ZipEntryBudget();
        const orphans = collectOrphanEntries(entryByName, new Set<string>());
        let budgetExhausted = false;
        for (const [folderPath, entries] of orphans) {
          const plain = await buildPlainFolderMod(folderPath, entries, budget, zipName, {
            source: mode,
            read: (entry) => zip.readBlob(entry),
            onBudgetExhausted: () => { budgetExhausted = true; },
            onSkip: (entry, reason) => {
              outcome.skipped.push({
                name: entry.name.split('/').filter(Boolean).pop() || folderPath,
                reason,
                folderPath,
                path: entry.name,
              });
            },
          });
          if (plain) {
            outcome.mods.push(plain);
            absorb(plain.fileTree);
            const indexed = buildIndexRecord(plain, fsTree, importKey);
            if (indexed) {
              outcome.indexMods!.push(indexed);
            }
          }
          // 【P1】真实字节预算一旦耗尽，后续桶只会重复「解压→抛错→记日志」，立即止损。
          if (budgetExhausted) {
            break;
          }
        }
        if (fsTree.length > 0) {
          outcome.fsRoot = buildFsRoot(fsTree, importKey);
        }
        onProgress?.({ phase: 'unzip', current: entryByName.size, total: entryByName.size, message: '解压完成' });
        return;
      }
      outcome.recognizedFolders = Array.from(
        new Set(locations.map((location) => location.rootFolder).filter((name) => name.length > 0)),
      );

      // ③ 仅预读 manifest.json（体积极小）：每个只 parse 一次写入 manifestCache；
      // 暂存其 Blob，组装该组时复用同一 Blob 引用——否则二次解压会产生新 Blob，WeakMap 缓存未命中
      // 会导致 manifest 被 parse 两次。parse 失败静默，仍由 buildModFromLocation 解析并抛错进 skipped。
      const manifestBlobByPath = new Map<string, Blob>();
      for (const location of locations) {
        const entry = entryByName.get(location.manifestPath);
        if (!entry) {
          continue;
        }
        const blob = await readBlob(entry);
        manifestBlobByPath.set(location.manifestPath, blob);
        try {
          const result = parseJsoncManifest(await readBlobText(blob));
          if (result.ok) {
            manifestCache.set(blob, result.manifest);
          }
        } catch {
          // 坏 manifest 不写缓存，仍由 buildModFromLocation 解析并抛错，逐模组进 skipped
        }
      }

      const slices = splitTreeByManifests(skeleton, locations);
      // skeleton 仅为分组用的占位清单，用完立即清空；真实 Blob 只在下方逐组按需解压。
      skeleton.length = 0;
      const totalEntries = entryByName.size;
      const claimed = new Set<string>();
      let unzipCount = 0;
      onProgress?.({ phase: 'manifest', current: 0, total: slices.length, message: '正在解析 manifest' });
      for (let index = 0; index < slices.length; index += 1) {
        const slice = slices[index];
        const location = slice.location;
        const items: FlatFileItem[] = [];
        // ③-a 只解压本组认领的条目；manifest 复用预读 Blob（缓存命中、只 parse 一次）。
        // 解压异常冒泡到最外层 catch → 整包「无法解压」，与旧「全量解压」口径一致。
        // 【v62根治/T03】slice.items.path 已是 zip 完整相对路径，不再二次拼 prefix。
        for (const skeletonItem of slice.items) {
          const originalPath = normalizeEntryName(skeletonItem.path);
          claimed.add(originalPath);
          const entry = entryByName.get(originalPath);
          if (!entry) {
            continue;
          }
          const prefetchedBlob = manifestBlobByPath.get(originalPath);
          const blob: Blob = prefetchedBlob ?? (await readBlob(entry));
          items.push({ path: originalPath, blob, mime: guessMime(originalPath) });
          unzipCount += 1;
          if (unzipCount % 20 === 0) {
            onProgress?.({ phase: 'unzip', current: unzipCount, total: totalEntries, message: '正在解压' });
          }
        }
        // 阶段一组整组认领：坏 manifest 的条目留在 skipped，不重复计入普通文件夹。
        claimed.add(location.manifestPath);
        onProgress?.({ phase: 'unzip', current: unzipCount, total: totalEntries, message: '正在解压' });
        // ③-b 逐模组组装；失败隔离到 skipped（保留 issueDetail / 中文 reason）。
        try {
          const parsed = await buildModFromLocation(location, items, mode);
          outcome.mods.push(parsed);
          // 【v64/T02】归并进唯一真实树，再产指向该树的索引记录（fileTree 恒空）。
          absorb(parsed.fileTree);
          const indexed = buildIndexRecord(parsed, fsTree, importKey);
          if (indexed) {
            outcome.indexMods!.push(indexed);
          } else {
            outcome.skipped.push({
              name: location.rootFolder || file.name,
              reason: '无法定位模组在统一文件树中的目录',
              folderPath: location.folderPath,
              path: location.manifestPath,
            });
          }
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
        // ③-c 立即释放该组 Blob 引用：fileTree 已持有最终需要的 Blob，中间清单与
        // manifestBlobByPath 都不再持有该组引用（坏 manifest 未进 fileTree，同样在此释放）。
        items.length = 0;
        manifestBlobByPath.delete(location.manifestPath);
        onProgress?.({
          phase: 'manifest',
          current: index + 1,
          total: slices.length,
          message: '正在解析 manifest',
        });
      }
      manifestBlobByPath.clear();

      // ④【v44 阶段二】孤儿条目：同一文件夹归一个普通文件夹，根层散文件归入 __root__。
      // manifest 模组已在阶段一优先落库；孤儿预算耗尽只记日志，绝不阻断已认领模组。
      const budget = new ZipEntryBudget();
      const orphans = collectOrphanEntries(entryByName, claimed);
      let budgetExhausted = false;
      for (const [folderPath, entries] of orphans) {
        const plain = await buildPlainFolderMod(folderPath, entries, budget, zipName, {
          source: mode,
          read: (entry) => zip.readBlob(entry),
          onBudgetExhausted: () => { budgetExhausted = true; },
          onSkip: (entry, reason) => {
            outcome.skipped.push({
              name: entry.name.split('/').filter(Boolean).pop() || folderPath,
              reason,
              folderPath,
              path: entry.name,
            });
          },
        });
        if (plain) {
          outcome.mods.push(plain);
          absorb(plain.fileTree);
          const indexed = buildIndexRecord(plain, fsTree, importKey);
          if (indexed) {
            outcome.indexMods!.push(indexed);
          }
        }
        // 【P1】真实字节预算一旦耗尽，后续桶只会重复「解压→抛错→记日志」，立即止损。
        if (budgetExhausted) {
          break;
        }
      }
      if (fsTree.length > 0) {
        outcome.fsRoot = buildFsRoot(fsTree, importKey);
      }
      onProgress?.({ phase: 'unzip', current: totalEntries, total: totalEntries, message: '解压完成' });

      // groups：按 LocalMod.groupPath（父文件夹）聚合 childIds；普通文件夹不参与分组。
      const grouped = new Map<string, string[]>();
      for (const mod of outcome.mods) {
        if (!isRealMod(mod)) {
          continue;
        }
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
        if (!isRealMod(mod)) {
          continue;
        }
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
    });
  } catch (error) {
    // 【v40/共享约定】原生错误一律不外泄：预算错误单独分类，其余走既有中文兜底。
    outcome.skipped.push({
      name: file.name,
      reason: error instanceof ZipBudgetError ? ZIP_BUDGET_REASON : '无法解压：文件可能已加密或损坏',
    });
  }
  // 【v67/T03】落库不变量：indexMods 非空 ⇒ FsRoot 存在且 fileTree 非空。
  // 违反时整批索引不产出（记 skipped），绝不制造「空壳 FsRoot + 孤儿索引」。
  if (!isImportPersistable(outcome.fsRoot, outcome.indexMods)) {
    outcome.skipped.push({
      name: zipName,
      reason: '文件树为空，未生成索引记录；请重新上传原 zip',
    });
    outcome.fsRoot = null;
    outcome.indexMods = [];
  }
  // 【v62根治/T03】导入产出不再二次实体化：建树时已是完整 zip 路径的单一真实树。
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

/**
 * 递归打包 FSTreeNode；重名 -2 后缀去重不变。
 * 【v45/P2】wrapRootFolder 默认 true（packSelected 等既有调用逐字不变）；
 * 传 false 时不再额外套一层 rootFolder，而是以每个伪 mod 的顶层节点自身为根：
 * 目录 → `Docs/a.txt`，单文件 → `a.txt`；顶层同名仍走 -2 去重。
 * 【P3】可选 modWrapFlags 按伪 mod 逐项指定是否包裹 rootFolder，用于同一次压缩混合勾选
 * 挂载点与子目录的场景；未传或某项非 boolean 时回落到 wrapRootFolder，既有调用零变化。
 * 【v52/T05】新增可选第 5 参 pathResolver：仅 packSelected 传入完整父链前缀；
 * 前 4 参与默认值全部冻结，缺省时逐字旧产物（fmCompress / Mods.zip 零改）。
 * 【v61/T02】新增可选第 6 参 wysiwyg：true 时 zip 内路径 = 真实树所见路径
 * （以 fileTree 顶层为 zip 顶层，不叠加 sourcePath/rootFolder 前缀）。
 * 【Round2/Kou】wysiwyg 下不再按顶层分类名做 -2 去重（同分类多模组落到同一分类目录）；
 * -2 仅在完整文件路径真正冲突时加到最后一段文件名（保留父链），避免静默覆盖。
 * 前 5 参默认值与产物逐字不变（非 wysiwyg 旧路径零回归）。
 */
export async function packTreeToZip(
  mods: LocalMod[],
  onProgress?: ProgressCallback,
  wrapRootFolder = true,
  modWrapFlags?: boolean[],
  pathResolver?: (mod: LocalMod) => string,
  wysiwyg = false,
): Promise<Blob> {
  /** -2 后缀只加到最后一段，保留「前置/SomeMod-2」而非「前置-2/SomeMod」。 */
  const withSuffix = (path: string, suffix: number): string => {
    const parts = path.split('/');
    const last = parts[parts.length - 1] ?? path;
    parts[parts.length - 1] = `${last}-${suffix}`;
    return parts.join('/');
  };

  const used = new Map<string, number>();
  /** wysiwyg 专用：按完整 zip 路径去重，绝不改写分类层；仅真正同路径才加 -2。 */
  const wysiwygUsed = new Set<string>();
  const items: ZipWriteItem[] = [];
  const list = Array.isArray(mods) ? mods : [];
  const totalFiles = list.reduce(
    (sum, mod) => sum + computeStats(mod.fileTree).fileCount,
    0,
  );
  let done = 0;

  for (let modIndex = 0; modIndex < list.length; modIndex += 1) {
    const mod = list[modIndex];
    // 逐 mod 标志优先；缺省项沿用原有整批布尔，保持旧签名与旧行为。
    const shouldWrap = wysiwyg
      ? false
      : (Array.isArray(modWrapFlags) && typeof modWrapFlags[modIndex] === 'boolean'
        ? modWrapFlags[modIndex]
        : wrapRootFolder);
    // 第 5 参未提供时逐字沿用旧口径；提供时取完整父链前缀（逐段净化由 resolver 保证）。
    // 【v61/T02】wysiwyg 时以真实 fileTree 顶层名为基准，绝不叠加 sourcePath / rootFolder。
    const resolved = typeof pathResolver === 'function' ? pathResolver(mod) : '';
    const topNodeName = wysiwyg && Array.isArray(mod.fileTree) && mod.fileTree.length > 0
      && typeof mod.fileTree[0]?.name === 'string'
      ? mod.fileTree[0].name
      : '';
    const baseFolder = wysiwyg
      ? (topNodeName.length > 0 ? topNodeName : resolveModFolderName(mod))
      : (typeof resolved === 'string' && resolved.length > 0 ? resolved : resolveModFolderName(mod));
    let folder = baseFolder;
    let suffix = used.get(baseFolder) ?? 1;
    while (used.has(folder)) {
      suffix += 1;
      folder = withSuffix(baseFolder, suffix);
    }
    used.set(baseFolder, suffix);
    used.set(folder, suffix);
    // 不套 rootFolder 时仅用最后一段做顶层节点名，避免把 '/' 写进文件名。
    const topName = folder.includes('/') ? (folder.split('/').pop() ?? folder) : folder;

    const walk = (nodes: FSTreeNode[], prefix: string, topOverride?: string): void => {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index];
        // 不套 rootFolder 时，用去重后的 folder 名替换首个顶层节点名，保留 -2 语义。
        const name = index === 0 && topOverride !== undefined ? topOverride : node.name;
        const relative = prefix.length > 0 ? `${prefix}/${name}` : name;
        if (node.kind === 'dir') {
          walk(node.children, relative);
          continue;
        }
        if (!node.data) {
          continue;
        }
        // 【v40】只传 Blob 引用给 native 后端，不再 blobToBytes 造整文件 Uint8Array 副本。
        let entryPath = shouldWrap ? `${folder}/${relative}` : relative;
        if (wysiwyg) {
          // 所见即所得：节点路径即所见路径，顶层用真实名；仅完整路径冲突时加 -2 到最后一段。
          let pathSuffix = 1;
          while (wysiwygUsed.has(entryPath)) {
            pathSuffix += 1;
            entryPath = withSuffix(relative, pathSuffix);
          }
          wysiwygUsed.add(entryPath);
        }
        items.push({ path: entryPath, data: node.data });
        done += 1;
        onProgress?.({
          phase: 'packing',
          current: done,
          total: totalFiles,
          message: `正在打包 ${mod.name}`,
        });
      }
    };
    // wysiwyg 不传 topOverride：顶层保留 node.name 真实名，绝不因分类同名被改写成「前置-2」。
    walk(mod.fileTree, '', shouldWrap || wysiwyg ? undefined : topName);
  }

  const blob = await writeZip(items);
  items.length = 0;
  onProgress?.({
    phase: 'packing',
    current: 100,
    total: 100,
    message: '正在生成 zip',
  });
  return blob;
}

/** 向后兼容别名（v3 测试与既有调用）：内部直接 return packTreeToZip(...)。 */
export function buildModsZip(mods: LocalMod[], onProgress?: ProgressCallback): Promise<Blob> {
  return packTreeToZip(mods, onProgress);
}
