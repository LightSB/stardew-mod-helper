/**
 * 【v61/T01】sourcePath 实体化迁移：把不可变元数据里的父链一次性变成真实 FSTreeNode。
 *
 * 纪律（数据完整性最高优先级）：
 * 1) 纯函数：不改入参、不发请求、不读 Blob 字节；
 * 2) 原原子节点 nodeId 与 data Blob 引用原样保留（只在外层包 dir）；
 * 3) 幂等：已标记或结构上已有完整父链则跳过；
 * 4) 失败可回退：任何校验不通过抛错，调用方保留原 mod，不落库，下次启动重试；
 * 5) 只动结构，不过滤任何条目（系统垃圾过滤口径在导入层，与此无关）。
 *
 * 【v61 紧急修复 / P0 读取链路】
 * - 旧哨兵 nodeId=null 经 normalizeLocalMod 变成 ''，旧版 containsNodeId('') 恒 false
 *   导致「实体化校验失败」抛错 → 该条永远无法打幂等标记 → 每次启动重复全量遍历。
 *   本版对空/非法 nodeId 跳过可达性校验（这些节点仍原样留在树中，数据零丢失）。
 * - 校验从旧版「每个根节点一次全树 DFS findNode」O(节点数 × 根数) 改为
 *   一次迭代式遍历同时收集 nodeId / Blob 集合 O(节点数)；wrapSegments 复用原数组引用，
 *   父链包覆后原节点必然可达。消除 iOS WKWebView 上大库启动冻结的主因。
 * - 遍历改为显式栈，避免异常深树触发 RangeError 冒泡 abort 游标事务。
 */
import type { FSTreeNode, LocalMod } from '../types/workspace';

/** 散文件桶 token：拆段时丢弃，等价于空前缀。 */
const ROOT_TOKEN = '__root__';
/** 防御性上限：脏字符串不参与迁移；超限按「无父链」处理，原数据照常保留。 */
const MAX_SOURCE_PATH_LENGTH = 4096;

/**
 * 拆段：去 './'、空段、'.'、'..'、'__root__'；**保留重复段**（前置/前置 是真实层级）。
 */
export function splitSourceSegments(path: unknown): string[] {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_SOURCE_PATH_LENGTH) {
    return [];
  }
  return path
    .replace(/\0/g, '')
    .replace(/^\.\//, '')
    .split('/')
    .filter(
      (segment) => segment.length > 0
        && segment !== '.'
        && segment !== '..'
        && segment !== ROOT_TOKEN,
    );
}

/**
 * 推导待实体化的父链（无首尾 '/' 的完整 zip 相对路径）。
 * 有合法 sourcePath 时原样归一（含 '__root__' → 空）；缺字段的老记录走
 * groupPath + rootFolder 兜底（与 v51 deriveSourcePath 同口径）。
 * 纯函数，不依赖 archiveTree，避免迁移层与将被下线的归档投影互相牵连。
 */
export function deriveMaterializePath(mod: LocalMod | null | undefined): string {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return '';
  }
  if (typeof mod.sourcePath === 'string' && mod.sourcePath.length > 0) {
    return splitSourceSegments(mod.sourcePath).join('/');
  }
  return [
    ...splitSourceSegments(mod.groupPath),
    ...splitSourceSegments(mod.rootFolder),
  ].join('/');
}

/**
 * 幂等判定：显式标记优先；结构上已有完整父链同样跳过（防止历史脏标记重复包裹）。
 */
export function isMaterialized(mod: LocalMod | null | undefined): boolean {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return true;
  }
  if (mod.sourcePathMaterialized === true) {
    return true;
  }
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  if (segments.length === 0) {
    return false;
  }
  let level: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  for (const segment of segments) {
    const node = level.find((item) => item && item.kind === 'dir' && item.name === segment);
    if (!node) {
      return false;
    }
    level = Array.isArray(node.children) ? node.children : [];
  }
  return true;
}

/**
 * 从内向外包父链：最内层 children 原样复用入参数组引用。
 * 【v61/T01】nodeId 由 modId + 路径段派生，稳定且可重放：重复迁移/回退后 id 不变，
 * 既满足"稳定 nodeId"，又让两次独立读取得到完全一致的数据快照。
 */
export function wrapSegments(segments: string[], inner: FSTreeNode[], idBase = 'v61'): FSTreeNode[] {
  const safeSegments = Array.isArray(segments) ? segments.filter((s) => typeof s === 'string' && s.length > 0) : [];
  let children: FSTreeNode[] = Array.isArray(inner) ? inner : [];
  for (let index = safeSegments.length - 1; index >= 0; index -= 1) {
    const pathKey = safeSegments.slice(0, index + 1).join('/');
    const dir: FSTreeNode = {
      nodeId: `${idBase}::mat::${pathKey}`,
      name: safeSegments[index],
      kind: 'dir',
      children,
      size: 0,
    };
    children = [dir];
  }
  return children;
}

/** 一次迭代式遍历的事实摘要：nodeId 集合 + Blob 引用集合 + 节点数。 */
interface TreeFacts {
  nodeIds: Set<string>;
  blobs: Set<object>;
  count: number;
}

/**
 * 迭代式收集整棵树事实（不递归、不读 Blob 字节、按引用身份去重、WeakSet 防环）。
 * 替代旧版 collectBlobRefs + 每个 root 一次 containsNodeId 全树 DFS 的 O(N×根数) 复杂度。
 */
function collectTreeFacts(tree: FSTreeNode[]): TreeFacts {
  const nodeIds = new Set<string>();
  const blobs = new Set<object>();
  const visited = new WeakSet<object>();
  let count = 0;
  const stack: FSTreeNode[] = Array.isArray(tree) ? [...tree] : [];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || visited.has(node)) {
      continue;
    }
    visited.add(node);
    count += 1;
    if (typeof node.nodeId === 'string') {
      nodeIds.add(node.nodeId);
    }
    if (node.data !== undefined && node.data !== null && typeof node.data === 'object') {
      blobs.add(node.data as object);
    }
    if (node.kind === 'dir' && Array.isArray(node.children)) {
      for (let index = 0; index < node.children.length; index += 1) {
        stack.push(node.children[index]);
      }
    }
  }
  return { nodeIds, blobs, count };
}

/**
 * 单模组实体化。成功返回新 LocalMod；任何校验失败抛错，调用方必须保留原对象。
 * 入参 fileTree 的每个根节点都必须在结果中按 nodeId 可达，且 Blob 引用集合完全一致。
 * 【修复】nodeId 为空/非字符串的旧哨兵根节点跳过可达性校验：它们原样留在 children 中，
 * 不构成数据丢失；不应让整条记录永远迁移失败、永远重复全量遍历。
 */
export function materializeSourcePath(mod: LocalMod): LocalMod {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return mod;
  }
  if (isMaterialized(mod)) {
    // 无父链的老记录也写标记：避免每次启动重复判定，字段本身不影响任何旧能力。
    return mod.sourcePathMaterialized === true
      ? mod
      : { ...mod, sourcePathMaterialized: true };
  }
  const originalTree: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  if (segments.length === 0) {
    return { ...mod, sourcePathMaterialized: true };
  }

  const before = collectTreeFacts(originalTree);
  const wrapped = wrapSegments(segments, originalTree, `v61:${mod.id}`);
  const after = collectTreeFacts(wrapped);

  // 父链只是包覆，原节点全部复用引用：节点数只增加父链 dir 数。
  if (after.count !== before.count + segments.length) {
    throw new Error('实体化校验失败：原节点不可达，已保留原数据');
  }
  // 旧哨兵 nodeId=null→'' 或非字符串：跳过校验（节点仍原样保留，零丢失）。
  for (const root of originalTree) {
    const nodeId = root?.nodeId;
    if (typeof nodeId === 'string' && nodeId.length > 0 && !after.nodeIds.has(nodeId)) {
      throw new Error('实体化校验失败：原节点不可达，已保留原数据');
    }
  }
  if (
    after.blobs.size !== before.blobs.size
    || Array.from(before.blobs).some((blob) => !after.blobs.has(blob))
  ) {
    throw new Error('实体化校验失败：Blob 引用不一致，已保留原数据');
  }

  return {
    ...mod,
    fileTree: wrapped,
    sourcePathMaterialized: true,
  };
}
