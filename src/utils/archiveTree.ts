/**
 * 【v51/T02】归档原始文件树：从 LocalMod.sourcePath + fileTree 无损还原 zip 原始层级。
 *
 * 唯一公式：原始路径 = normalize(sourcePath) + '/' + 该文件在 fileTree 中的相对路径。
 * sourcePath === '__root__/' 时前缀为空（散文件直达归档根）。
 * 一律不剥层（不做 stripGeneric），按段防御性调用 isSystemEntry 过滤垃圾。
 * 全部为纯函数：只读 LocalMod / FSTreeNode，不改入参、不读 Blob 字节。
 */
import type { FlatFileItem, FSTreeNode, LocalMod, NodeRef } from '../types/workspace';
import { isSystemEntry } from './systemEntry';

/** 唯一哨兵：合成归档目录的 modId；真实节点一律用真实 modId / nodeId。 */
export const ARCHIVE_MOD_ID = '__archive__';
/** 归档根散文件桶标记，还原时前缀为空。 */
const ROOT_TOKEN = '__root__';

export interface ArchiveNode {
  /** 当前层显示名：真实节点=node.name；合成目录=路径段。 */
  name: string;
  /** 从归档根起的完整路径，'/' 分隔。 */
  archivePath: string;
  kind: 'dir' | 'file';
  /** true=sourcePath 投影出的父目录，没有对应 FSTreeNode（归档投影；v58 起可删可移：展开为子树真实节点操作）。 */
  isSynthetic: boolean;
  /** 勾选 / 编辑目标：真实节点={modId,nodeId}；合成目录={__archive__, archivePath}。 */
  ref: NodeRef;
  /** 下钻目标：恒为归档段 {__archive__, archivePath}。 */
  navRef: NodeRef;
  source?: FSTreeNode;
  /** 直接子节点；归档文件的 children 恒为空数组。 */
  children: ArchiveNode[];
  /** 【v52】直接子项数 = children.length；buildArchiveIndex 返回前统一回填。 */
  childCount?: number;
  size: number;
  mime?: string;
}

export interface ArchiveIndex {
  roots: ArchiveNode[];
  byPath: Map<string, ArchiveNode>;
  /** 取该归档路径（含后代）下的全部文件；传 '' 返回整包文件。 */
  filesByPrefix(path: string): FlatFileItem[];
}

/** 拆段：去 './'、空段、'.'、'..'；保留重复段（前置/前置、Mods/Mods 是真实层级）。 */
function splitSegments(path: string | undefined | null): string[] {
  if (typeof path !== 'string' || path.length === 0) {
    return [];
  }
  return path
    .replace(/^\.\//, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

/** 归档路径归一：'/' 分隔、无首尾斜杠、无 './'；重复段原样保留。 */
function normalizeArchivePath(path: string): string {
  return splitSegments(path).join('/');
}

/** 生成归档段 ref（所有导航共用一个哨兵，parseRefKey 可原样往返）。 */
export function archiveRef(archivePath: string): NodeRef {
  return { modId: ARCHIVE_MOD_ID, nodeId: normalizeArchivePath(archivePath) };
}

/** 是否为合成归档目录引用。 */
export function isArchiveRef(ref: NodeRef | null | undefined): boolean {
  return ref !== null && ref !== undefined && ref.modId === ARCHIVE_MOD_ID;
}

/**
 * 推导模组的归档前缀（无首尾 '/' 的完整 zip 相对路径，'' 表示归档根）。
 *
 * 有 sourcePath 时原样归一（__root__ 前缀等价于空）；缺字段的老记录走兜底：
 * 【G1】groupPath + '/' + rootFolder 原样拼接，不做相邻同名段去重、不剥 Mods，
 * 保住 zip 里真实存在的 前置/前置/ 与 Mods/Mods/ 层级。
 */
export function deriveSourcePath(mod: LocalMod | null | undefined): string {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return '';
  }
  if (typeof mod.sourcePath === 'string' && mod.sourcePath.length > 0) {
    const segments = splitSegments(mod.sourcePath);
    if (segments.length > 0 && segments[0] === ROOT_TOKEN) {
      segments.shift();
    }
    return segments.join('/');
  }
  const groupSegments = splitSegments(mod.groupPath);
  const rootSegments = splitSegments(mod.rootFolder);
  return [...groupSegments, ...rootSegments].join('/');
}

/** 路径段是否全部干净（任一 macOS 垃圾段即整条跳过）。 */
function isCleanSegments(segments: string[]): boolean {
  return !segments.some((segment) => isSystemEntry(segment));
}

/**
 * 真实 FSTreeNode 在归档树中的完整路径；找不到返回 null。
 * 用于深度命中 / 编辑跳转的归档适配。
 */
export function archivePathOfNode(mod: LocalMod, nodeId: string): string | null {
  if (!mod || typeof nodeId !== 'string' || nodeId.length === 0) {
    return null;
  }
  const prefix = splitSegments(deriveSourcePath(mod));
  if (!isCleanSegments(prefix)) {
    return null;
  }
  let found: string | null = null;
  const walk = (nodes: FSTreeNode[], relative: string[]): boolean => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node.name !== 'string' || isSystemEntry(node.name)) {
        continue;
      }
      const segments = [...relative, node.name];
      if (node.nodeId === nodeId) {
        found = [...prefix, ...segments].join('/');
        return true;
      }
      if (node.kind === 'dir' && walk(node.children, segments)) {
        return true;
      }
    }
    return false;
  };
  walk(Array.isArray(mod.fileTree) ? mod.fileTree : [], []);
  return found;
}

/** 归档根 → 显示名：每段取末级段名；mods 参数保留供未来扩展，当前不参与计算。 */
export function archivePathDisplayNames(segments: string[], mods: LocalMod[]): string[] {
  void mods;
  return (Array.isArray(segments) ? segments : [])
    .map((segment) => {
      const parts = splitSegments(typeof segment === 'string' ? segment : '');
      return parts.length > 0 ? parts[parts.length - 1] : '';
    })
    .filter((name) => name.length > 0);
}

/**
 * 【G2】祖先路径前缀抑制：paths 中若 P1 是 P2 的严格前缀则丢弃 P2，
 * 只保留最外层；完全重复的路径只保留一份；空串（归档根）吸收全部后代。
 * 与输入顺序无关：用户勾选顺序可能是 [后代, 祖先] 的反序，祖先仍需抑制后代。
 * 纯函数，不排序、不改入参。
 */
export function suppressAncestorPaths(paths: string[]): string[] {
  // 先归一再去重：完全相同的 q 与 p 若不去重，q !== p 判断会让二者互相误吞。
  const candidates = (Array.isArray(paths) ? paths : [])
    .map((path) => normalizeArchivePath(typeof path === 'string' ? path : ''))
    .filter((path, index, all) => all.indexOf(path) === index);
  if (candidates.length === 0) {
    return [];
  }
  // 空串=归档根，吸收全部后代（与顺序无关）。
  if (candidates.includes('')) {
    return [''];
  }
  // 与顺序无关：任一 p 若被另一 q 严格包含（p 以 q + '/' 开头）即丢弃。
  return candidates.filter(
    (p) => !candidates.some((q) => q !== p && p.startsWith(`${q}/`)),
  );
}

/** 与 zipService.sanitizeFileName 同规则的顶层名净化（保持 archiveTree 纯依赖）。 */
function sanitizeTopName(name: string, fallback: string): string {
  const cleaned = (typeof name === 'string' ? name : '')
    .replace(/[<>:"/\\|?*\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/** 构造归档索引：逐模组还原路径、合并同名父目录、收集扁平文件清单。 */
export function buildArchiveIndex(mods: LocalMod[]): ArchiveIndex {
  const roots: ArchiveNode[] = [];
  const byPath = new Map<string, ArchiveNode>();
  const flatFiles: FlatFileItem[] = [];
  const rootMap = new Map<string, ArchiveNode>();
  const childMaps = new WeakMap<ArchiveNode, Map<string, ArchiveNode>>();

  const mapFor = (parent: ArchiveNode | null): Map<string, ArchiveNode> => {
    if (parent === null) {
      return rootMap;
    }
    let map = childMaps.get(parent);
    if (!map) {
      map = new Map<string, ArchiveNode>();
      for (const child of parent.children) {
        map.set(child.name, child);
      }
      childMaps.set(parent, map);
    }
    return map;
  };

  const ensureDir = (parent: ArchiveNode | null, name: string, path: string): ArchiveNode => {
    const map = mapFor(parent);
    const existing = map.get(name);
    if (existing && existing.kind === 'dir') {
      return existing;
    }
    const dir: ArchiveNode = {
      name,
      archivePath: path,
      kind: 'dir',
      isSynthetic: true,
      ref: archiveRef(path),
      navRef: archiveRef(path),
      children: [],
      size: 0,
    };
    map.set(name, dir);
    (parent === null ? roots : parent.children).push(dir);
    byPath.set(path, dir);
    return dir;
  };

  const addFile = (parent: ArchiveNode | null, node: FSTreeNode, path: string, modId: string): void => {
    const map = mapFor(parent);
    const file: ArchiveNode = {
      name: node.name,
      archivePath: path,
      kind: 'file',
      isSynthetic: false,
      ref: { modId, nodeId: node.nodeId },
      navRef: archiveRef(path),
      source: node,
      children: [],
      size: typeof node.size === 'number' ? node.size : 0,
      ...(typeof node.mime === 'string' ? { mime: node.mime } : {}),
    };
    const level = parent === null ? roots : parent.children;
    // 【v58/T05 序7】先用已有 childMap 做 O(1) 同名判定，再按索引替换数组位；
    // 保持"后出现的同名文件覆盖前者"的原有顺序语义零变化。
    const existingAt = map.has(node.name) ? level.findIndex((item) => item.name === node.name) : -1;
    if (existingAt >= 0) {
      level[existingAt] = file;
    } else {
      level.push(file);
    }
    map.set(node.name, file);
    byPath.set(path, file);
    flatFiles.push({
      path,
      blob: node.data ?? new Blob([]),
      ...(typeof node.mime === 'string' ? { mime: node.mime } : {}),
    });
  };

  for (const mod of Array.isArray(mods) ? mods : []) {
    if (!mod || typeof mod !== 'object') {
      continue;
    }
    const prefix = splitSegments(deriveSourcePath(mod));
    if (!isCleanSegments(prefix)) {
      continue;
    }
    let parent: ArchiveNode | null = null;
    const accumulated: string[] = [];
    for (const segment of prefix) {
      accumulated.push(segment);
      parent = ensureDir(parent, segment, accumulated.join('/'));
    }

    const walk = (nodes: FSTreeNode[], current: ArchiveNode | null, relative: string[]): void => {
      for (const node of Array.isArray(nodes) ? nodes : []) {
        if (!node || typeof node.name !== 'string' || node.name.length === 0 || isSystemEntry(node.name)) {
          continue;
        }
        const segments = [...relative, node.name];
        const path = segments.join('/');
        if (node.kind === 'dir') {
          const dir = ensureDir(current, node.name, path);
          // 真实目录节点覆盖投影段的哨兵 ref；合成目录仍保持只读哨兵。
          dir.isSynthetic = false;
          dir.ref = { modId: mod.id, nodeId: node.nodeId };
          dir.source = node;
          dir.size = typeof node.size === 'number' ? node.size : 0;
          if (typeof node.mime === 'string') {
            dir.mime = node.mime;
          }
          walk(node.children, dir, segments);
          continue;
        }
        addFile(current, node, path, mod.id);
      }
    };
    walk(Array.isArray(mod.fileTree) ? mod.fileTree : [], parent, accumulated);
  }

  // 【v52/T01】返回前一次性回填直接子项数：仅改刚构造的节点，绝不改入参 mods / fileTree。
  // 口径与 compat 视图 source.children.length 完全同义；不做递归文件计数。
  byPath.forEach((node) => {
    node.childCount = Array.isArray(node.children) ? node.children.length : 0;
  });

  return {
    roots,
    byPath,
    filesByPrefix(path: string): FlatFileItem[] {
      const normalized = normalizeArchivePath(typeof path === 'string' ? path : '');
      return flatFiles.filter(
        (item) => normalized.length === 0 || item.path === normalized || item.path.startsWith(`${normalized}/`),
      );
    },
  };
}

/** 列出归档路径下的直接子节点；[] 为归档根；路径不存在或指向文件返回 []。 */
export function listArchiveChildren(index: ArchiveIndex | null | undefined, segments: string[]): ArchiveNode[] {
  if (!index) {
    return [];
  }
  const parts = (Array.isArray(segments) ? segments : [])
    .flatMap((segment) => splitSegments(typeof segment === 'string' ? segment : ''));
  if (!isCleanSegments(parts)) {
    return [];
  }
  const path = parts.join('/');
  if (path.length === 0) {
    return [...index.roots];
  }
  const node = index.byPath.get(path);
  if (!node || node.kind !== 'dir') {
    return [];
  }
  return [...node.children];
}

/**
 * 收集所选归档目录下的全部文件，输出路径的顶层=所选目录 basename。
 *
 * 同时收集来源不同的 LocalMod（前置/SomeMod/ 的 manifest 模组与 前置/ 的孤儿桶）；
 * 同名顶层按 -2 规整；【G2】入口先做祖先路径抑制；拼回后每段再防御性过滤 macOS 垃圾。
 * 不复制 Blob 字节，仅共享引用。
 */
export function collectArchiveFiles(mods: LocalMod[], archivePaths: string[]): FlatFileItem[] {
  const paths = suppressAncestorPaths(archivePaths);
  if (paths.length === 0) {
    return [];
  }

  // 预先规整顶层名：两个不同路径同名时不依赖 packTreeToZip 的 latter-wins。
  const topByPath = new Map<string, string>();
  const usedTop = new Map<string, number>();
  for (const path of paths) {
    const parts = splitSegments(path);
    const base = sanitizeTopName(parts.length > 0 ? parts[parts.length - 1] : '', 'Mods');
    let top = base;
    let suffix = usedTop.get(base) ?? 1;
    while (usedTop.has(top)) {
      suffix += 1;
      top = `${base}-${suffix}`;
    }
    usedTop.set(base, suffix);
    usedTop.set(top, suffix);
    topByPath.set(path, top);
  }

  const result: FlatFileItem[] = [];
  const safeMods = Array.isArray(mods) ? mods : [];
  for (const path of paths) {
    const selectedSegments = splitSegments(path);
    if (!isCleanSegments(selectedSegments)) {
      continue;
    }
    const top = topByPath.get(path) ?? 'Mods';
    for (const mod of safeMods) {
      if (!mod || typeof mod !== 'object') {
        continue;
      }
      const prefix = splitSegments(deriveSourcePath(mod));
      if (!isCleanSegments(prefix)) {
        continue;
      }
      const walk = (nodes: FSTreeNode[], relative: string[]): void => {
        for (const node of Array.isArray(nodes) ? nodes : []) {
          if (!node || typeof node.name !== 'string' || node.name.length === 0) {
            continue;
          }
          const segments = [...relative, node.name];
          if (!isCleanSegments(segments)) {
            continue;
          }
          if (node.kind === 'dir') {
            walk(node.children, segments);
            continue;
          }
          const full = [...prefix, ...segments];
          if (!isCleanSegments(full)) {
            continue;
          }
          const fullPath = full.join('/');
          const matched = path.length === 0 || fullPath === path || fullPath.startsWith(`${path}/`);
          if (!matched) {
            continue;
          }
          const rest = full.slice(selectedSegments.length);
          result.push({
            path: rest.length > 0 ? `${top}/${rest.join('/')}` : top,
            blob: node.data ?? new Blob([]),
            ...(typeof node.mime === 'string' ? { mime: node.mime } : {}),
          });
        }
      };
      walk(Array.isArray(mod.fileTree) ? mod.fileTree : [], []);
    }
  }
  return result;
}

/**
 * 【v52/T01】收集归档节点子树内的真实模组 id（去重，返回顺序即 DFS 顺序）。
 * 合成目录自身 ref.modId === '__archive__' 不计入，但其下真实文件节点的 modId 照常收集；
 * index 用于取回规范化节点（虚拟视图传来的节点可能只有 archivePath）。
 * 纯函数：不读 Blob、不改入参、不改树。
 */
export function collectSubtreeModIds(
  index: ArchiveIndex | null | undefined,
  node: ArchiveNode | null | undefined,
): string[] {
  if (!node || typeof node !== 'object') {
    return [];
  }
  const canonical = index?.byPath?.get(node.archivePath) ?? node;
  const found = new Set<string>();
  const walk = (current: ArchiveNode): void => {
    if (!current || typeof current !== 'object') {
      return;
    }
    const modId = current.ref?.modId;
    if (typeof modId === 'string' && modId.length > 0 && modId !== ARCHIVE_MOD_ID) {
      found.add(modId);
    }
    for (const child of Array.isArray(current.children) ? current.children : []) {
      walk(child);
    }
  };
  walk(canonical);
  return Array.from(found);
}

/**
 * 【v52/T01】packSelected 的包内前缀：逐段净化的 deriveSourcePath(mod)（含「前置」父链）。
 *
 * 路径公式（唯一来源）：有 sourcePath 且归一后非空 → 用它；sourcePath 缺失或 '__root__'
 * → 回退 rootFolder（Q5/Q6），绝不尝试 groupPath 猜测，逐字保留老产物。
 * 每段单独调用与 zipService.sanitizeFileName 同规则的净化，中文段名逐字保留。
 * 纯函数：不读 Blob、不改入参。
 */
export function resolvePackRelativePath(mod: LocalMod | null | undefined): string {
  if (!mod || typeof mod !== 'object') {
    return 'mod';
  }
  const hasSourcePath = typeof mod.sourcePath === 'string' && mod.sourcePath.length > 0;
  const derived = hasSourcePath ? deriveSourcePath(mod) : '';
  const raw = derived.length > 0
    ? derived
    : splitSegments(mod.rootFolder).join('/')
      || sanitizeTopName(typeof mod.name === 'string' ? mod.name : '', '')
      || `mod-${mod.id}`;
  const segments = splitSegments(raw)
    .map((segment) => sanitizeTopName(segment, ''))
    .filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments.join('/') : `mod-${mod.id}`;
}

/* ===== 【v58/T02】合成目录可删可移：只解析、不写库的两个纯函数 ===== */

/**
 * 合成 ref 的 nodeId 归一为归档路径。
 * '@root' 是 refToKey 对空 nodeId 的 key 串（非 nodeId 实体），等价归档根 ''。
 */
function normalizeRefArchivePath(nodeId: string | null | undefined): string {
  if (typeof nodeId !== 'string' || nodeId === '@root') {
    return '';
  }
  return normalizeArchivePath(nodeId);
}

/** 合成子树节点的真实 ref + 其归档路径（祖先抑制用，key 带 modId 防跨包误吞）。 */
interface RealArchiveEntry {
  ref: NodeRef;
  archivePath: string;
}

/** 收集归档节点子树内全部真实节点（modId 非合成、nodeId 为字符串）。 */
function collectRealArchiveEntries(node: ArchiveNode): RealArchiveEntry[] {
  const entries: RealArchiveEntry[] = [];
  const walk = (current: ArchiveNode): void => {
    if (!current || typeof current !== 'object') {
      return;
    }
    if (current.ref
      && current.ref.modId !== ARCHIVE_MOD_ID
      && typeof current.ref.nodeId === 'string'
      && current.ref.nodeId.length > 0) {
      entries.push({ ref: { modId: current.ref.modId, nodeId: current.ref.nodeId }, archivePath: current.archivePath });
    }
    for (const child of Array.isArray(current.children) ? current.children : []) {
      walk(child);
    }
  };
  walk(node);
  return entries;
}

/**
 * 【v58/T02】合成目录 ref → 子树内真实可写 NodeRef[]。
 *
 * 合成目录是 sourcePath 投影出的"归档路径前缀下的真实节点集合"，可能横跨多个 LocalMod；
 * 因此删除/移动它 = 对该前缀下所有真实 FSTreeNode 逐个操作。
 * 算法：原样返回非合成 ref → 按归档路径定位 → DFS 收集真实 ref → 去重保序 →
 * 同 mod 内祖先抑制（A 的归档路径是 B 的严格前缀时删 B，保最外层）。
 * 空数组表示子树内没有可写实体。
 */
export function resolveArchiveNodeRefs(index: ArchiveIndex | null | undefined, ref: NodeRef): NodeRef[] {
  if (!isArchiveRef(ref)) {
    return [ref];
  }
  if (!index) {
    return [];
  }
  const path = normalizeRefArchivePath(ref.nodeId);
  const entries: RealArchiveEntry[] = [];
  if (path.length === 0) {
    // 归档根：投影根节点本身不是 byPath 的键，遍历全部 roots。
    for (const root of Array.isArray(index.roots) ? index.roots : []) {
      entries.push(...collectRealArchiveEntries(root));
    }
  } else {
    const node = index.byPath.get(path);
    if (!node) {
      return [];
    }
    entries.push(...collectRealArchiveEntries(node));
  }

  // 去重保序（同一真实节点可能由多个合成路径投影命中）。
  const deduped: RealArchiveEntry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.ref.modId}::${entry.ref.nodeId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(entry);
  }
  // 祖先抑制：同一 mod 内，只要存在另一条真实路径严格包含当前路径，就丢弃当前（后代）项。
  // 与输入顺序无关（用户勾选顺序可能是后代在前）。
  return deduped
    .filter(
      (entry) => !deduped.some(
        (other) => other !== entry
          && other.ref.modId === entry.ref.modId
          && other.archivePath !== entry.archivePath
          && entry.archivePath.startsWith(`${other.archivePath}/`),
      ),
    )
    .map((entry) => entry.ref);
}

/** 合成目录作为移动目标的解析结果。 */
export interface ArchiveWriteTarget {
  /** 承载 mod（真实 mod id，绝不写 '__archive__'）。 */
  modId: string;
  /** 写入目录的真实 nodeId；null 表示承载 mod 的 fileTree 根。 */
  nodeId: string | null;
  /** 需要在承载 mod 的 fileTree 上逐段补建的真实目录名；空数组表示 nodeId 已可直接写入。 */
  ensureDirs: string[];
}

/**
 * 【v58/T02】合成目录作移动目标 → 承载 mod + 真实可写目录。
 *
 * 1) 子树内第一个真实目录节点 → 直接锚定其真实 ref（最常见，ensureDirs 为空，写入逻辑零改）；
 * 2) 否则取子树内任一真实节点所属 mod 作承载，把归档路径去掉该 mod 的 sourcePath 基准后，
 *    逐段在 fileTree 上找已有目录链，剩余段通过 ensureDirs 交给写入侧补建；
 * 3) 纯合成空壳（子树无任何真实节点）→ 承载取首个真实 mod（无则首个 mod）走第 2 步；
 * 4) 找不到承载 mod → null，UI 提示"未找到目标文件夹"。
 *
 * 关键纪律：绝不改写任何 mod 的 sourcePath（整包属性，改了会误伤包外内容）。
 */
export function resolveArchiveWriteTarget(
  index: ArchiveIndex | null | undefined,
  mods: LocalMod[],
  archiveTarget: NodeRef,
): ArchiveWriteTarget | null {
  if (!isArchiveRef(archiveTarget) || !index) {
    return null;
  }
  const path = normalizeRefArchivePath(archiveTarget.nodeId);
  const safeMods = Array.isArray(mods) ? mods.filter((mod) => mod && typeof mod.id === 'string') : [];
  const targetNode = path.length > 0 ? index.byPath.get(path) : null;
  // 明确的非根路径查无此节点 → 目标不存在；不能退回整棵树（那会把"不存在的目标"写到别处）。
  if (path.length > 0 && !targetNode) {
    return null;
  }
  const subtreeNodes: ArchiveNode[] = targetNode
    ? [targetNode, ...collectArchiveSubtreeNodes(targetNode)]
    : [...(Array.isArray(index.roots) ? index.roots : [])].flatMap((root) => [root, ...collectArchiveSubtreeNodes(root)]);

  // ① 子树内第一个真实目录：直接锚定，写入侧完全复用既有路径。
  for (const node of subtreeNodes) {
    if (!node.isSynthetic && node.kind === 'dir'
      && node.ref.modId !== ARCHIVE_MOD_ID && typeof node.ref.nodeId === 'string') {
      return { modId: node.ref.modId, nodeId: node.ref.nodeId, ensureDirs: [] };
    }
  }

  // ② 找一个承载 mod：优先子树内真实节点所属 mod，否则取首个真实 mod（再退首个 mod）。
  const realModId = subtreeNodes.find(
    (node) => node.ref.modId !== ARCHIVE_MOD_ID && typeof node.ref.nodeId === 'string',
  )?.ref.modId;
  const carrier = (realModId ? safeMods.find((mod) => mod.id === realModId) : undefined)
    ?? safeMods.find((mod) => mod.isPlainFolder !== true)
    ?? safeMods[0];
  if (!carrier) {
    return null;
  }

  // 归档路径去掉承载 mod 的 sourcePath 基准，得到需要在 fileTree 上定位/补建的相对段。
  const base = splitSegments(deriveSourcePath(carrier));
  const full = splitSegments(path);
  const rest = base.length > 0
    && full.length >= base.length
    && base.every((segment, indexAt) => segment === full[indexAt])
    ? full.slice(base.length)
    : full;

  let level: FSTreeNode[] = Array.isArray(carrier.fileTree) ? carrier.fileTree : [];
  let parentId: string | null = null;
  const ensureDirs: string[] = [];
  for (let indexAt = 0; indexAt < rest.length; indexAt += 1) {
    const segment = rest[indexAt];
    const existing = level.find((node) => node && node.kind === 'dir' && node.name === segment);
    if (!existing) {
      ensureDirs.push(...rest.slice(indexAt));
      break;
    }
    parentId = existing.nodeId;
    level = Array.isArray(existing.children) ? existing.children : [];
  }
  return { modId: carrier.id, nodeId: parentId, ensureDirs };
}

/** 归档节点的全部后代（DFS 保序）；不改入参。 */
function collectArchiveSubtreeNodes(node: ArchiveNode): ArchiveNode[] {
  const result: ArchiveNode[] = [];
  const walk = (current: ArchiveNode): void => {
    for (const child of Array.isArray(current.children) ? current.children : []) {
      result.push(child);
      walk(child);
    }
  };
  walk(node);
  return result;
}
