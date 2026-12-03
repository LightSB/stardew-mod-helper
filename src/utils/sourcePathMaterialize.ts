/**
 * 【v61 实体化 → v62 根治】sourcePath / fileTree 树形态契约（签名判定 + 收敛剥离 + 读取期零迁移）。
 *
 * 背景与根因：
 * - v61 把不可变元数据 sourcePath 的父链"实体化"进可写 fileTree，幂等判定靠目录名匹配；
 *   读取层每次启动重做、不落盘标记。v62 放宽空 nodeId 校验后，历史记录第一次真正被包父链，
 *   出现重复包覆（前置/ModA/ModA/…），并让搜索路径前缀命中噪声爆发。
 * - v62 根治：新导入按 zip 完整相对路径一次性建树；读取层零迁移；老数据只在一次性收敛迁移中
 *   按「::mat:: 结构签名」剥离本工具造成的冗余父链，用户压缩前就存在的真实分类目录原样保留。
 *
 * 纪律（数据完整性最高优先级）：
 * 1) 纯函数：不改入参、不发请求、不读 Blob 字节；
 * 2) 原子节点（非 ::mat:: 层）nodeId 与 data Blob 引用按引用原样保留；
 * 3) 幂等：无冗余签名时原样返回（最多补契约标记），重复运行零结构变化；
 * 4) 只剥离「本工具 ::mat:: 造出来的冗余层」或「sourcePath 整链被完整复制两遍」的强证据场景，
 *    单段同名（如用户真实创建的 前置/前置）一律不碰；
 * 5) 任何校验不通过抛错，调用方保留原 mod、不落库、下次启动重试；
 * 6) materializeSourcePath 仅作为历史测试夹具的兼容出口保留，生产链路（导入/读取）不再调用。
 */
import type { FSTreeNode, LocalMod } from '../types/workspace';

/** 工具造出来的父链层 nodeId 标记；UUID 与其它业务 nodeId 均不含该字面量。 */
export const MAT_MARKER = '::mat::';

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
 * 推导父链签名路径（无首尾 '/' 的完整 zip 相对路径）。
 * 有合法 sourcePath 时原样归一（含 '__root__' → 空）；缺字段的老记录走 groupPath + rootFolder 兜底。
 * 纯函数、不依赖 archiveTree；仅用于收敛签名判定，绝不作为视图/写入地址。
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

/** 是否本工具造出来的父链层：必须是 dir 且 nodeId 含稳定 ::mat:: 标记。 */
export function isMatLayer(node: FSTreeNode | null | undefined): boolean {
  return !!node
    && node.kind === 'dir'
    && typeof node.nodeId === 'string'
    && node.nodeId.includes(MAT_MARKER);
}

/** 从 nodeId 取 ::mat:: 之后的路径键（如 'v61:m::mat::前置/ModA' → '前置/ModA'）；非 mat 返回 ''。 */
export function matPathKey(node: FSTreeNode | null | undefined): string {
  if (!isMatLayer(node)) {
    return '';
  }
  const id = (node as FSTreeNode).nodeId as string;
  const at = id.indexOf(MAT_MARKER);
  return at < 0 ? '' : id.slice(at + MAT_MARKER.length);
}

/** 单子节点 dir 链：从当前层起连续下行，返回节点与名称；遇到分叉/文件即停。 */
function leadingDirChain(tree: FSTreeNode[]): FSTreeNode[] {
  const chain: FSTreeNode[] = [];
  let level = Array.isArray(tree) ? tree : [];
  while (level.length === 1 && level[0] && level[0].kind === 'dir' && level[0].name.length > 0) {
    chain.push(level[0]);
    level = Array.isArray(level[0].children) ? level[0].children : [];
  }
  return chain;
}

function startsWith(full: string[], prefix: string[]): boolean {
  return prefix.length <= full.length && prefix.every((segment, index) => full[index] === segment);
}

/** 冗余方案：full=整条 sourcePath 链被复制两遍（剥掉最外层一轮）；matSelf=本工具 mat 层紧贴同名真实层。 */
interface Redundancy {
  kind: 'full' | 'matSelf';
  depth: number;
}

/**
 * 冗余父链签名：fileTree 顶层链以 sourcePath 分段开头，且在其后立刻出现
 * （a）整条 sourcePath 链再次重复（强证据），或（b）被 ::mat:: 标记的某层紧跟着同名真实目录。
 * 单段同名（用户真实创建的 前置/前置）不构成本工具造出来的冗余层，一律不收敛。
 */
export function hasRedundantMatChain(
  mod: LocalMod | null | undefined,
  tree: FSTreeNode[] | undefined = Array.isArray(mod?.fileTree) ? mod!.fileTree : [],
): boolean {
  return detectRedundancy(mod, tree) !== null;
}

/** 检测冗余；null 表示无冗余、不得剥离。 */
function detectRedundancy(
  mod: LocalMod | null | undefined,
  tree: FSTreeNode[] | undefined,
): Redundancy | null {
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  if (segments.length === 0) {
    return null;
  }
  const chain = leadingDirChain(Array.isArray(tree) ? tree : []);
  const names = chain.map((node) => node.name);
  if (!startsWith(names, segments)) {
    return null;
  }
  for (let depth = 0; depth < chain.length && depth < segments.length; depth += 1) {
    const node = chain[depth];
    const rest = names.slice(depth + 1);
    if (rest.length === 0) {
      continue;
    }
    // 强证据①：整条 sourcePath 链在其下原样再来一遍。
    // 无 mat 标记的历史双包覆需要更强门槛：分段数≥2 且整链至少两轮，
    // 单段同名（前置/前置）按「用户真实层级」处理，绝不剥离。
    if (
      startsWith(rest, segments)
      && (isMatLayer(node) || (segments.length >= 2 && chain.length >= segments.length * 2))
    ) {
      return { kind: 'full', depth: 0 };
    }
    // 强证据②：本工具造的 mat 层，其下一层同名（前置/ModA/ModA 形态）。
    if (isMatLayer(node) && rest[0] === node.name) {
      return { kind: 'matSelf', depth };
    }
  }
  return null;
}

/** 把 depth 层的子节点提升到父级（depth=0 即提升为新的 fileTree 根），不改动子树引用。 */
function stripAtDepth(tree: FSTreeNode[], depth: number): FSTreeNode[] {
  const nodes = Array.isArray(tree) ? tree : [];
  if (depth <= 0) {
    const first = nodes[0];
    return Array.isArray(first?.children) ? [...first.children] : [];
  }
  const first = nodes[0];
  if (!first || first.kind !== 'dir') {
    return nodes;
  }
  return [
    {
      ...first,
      children: stripAtDepth(Array.isArray(first.children) ? first.children : [], depth - 1),
    },
    ...nodes.slice(1),
  ];
}

/** 连续剥掉顶层 n 层（整链重复场景：丢掉最外层一轮，保留第二轮真实链）。 */
function stripFirstNLayers(tree: FSTreeNode[], count: number): FSTreeNode[] {
  let level = Array.isArray(tree) ? tree : [];
  for (let index = 0; index < count; index += 1) {
    const first = level[0];
    level = Array.isArray(first?.children) ? [...first.children] : [];
  }
  return level;
}

/**
 * 本轮将被剥离的冗余层 nodeId 集合。
 *
 * 这些层属于\"重复父链\"而非需要保留的真实数据，因此其 nodeId 允许在原子节点守恒校验中消失：
 * - full：最外层整段 sourcePath 链被复制两遍，剥掉最外层一轮（segments.length 层）；
 * - matSelf：本工具 ::mat:: 造出来的单层紧贴同名真实目录，剥掉该 mat 层。
 *
 * 计算范围严格复用 detectRedundancy 所依据的 leadingDirChain，保证\"被校验排除\"与\"实际剥离\"是同一批节点。
 */
function removedLayerIds(
  tree: FSTreeNode[],
  redundancy: Redundancy,
  segmentCount: number,
): Set<string> {
  const chain = leadingDirChain(tree);
  const removed = new Set<string>();
  const targets: number[] = redundancy.kind === 'full'
    ? Array.from({ length: segmentCount }, (_, index) => index)
    : [redundancy.depth];
  for (const index of targets) {
    const node = chain[index];
    if (node && typeof node.nodeId === 'string' && node.nodeId.length > 0) {
      removed.add(node.nodeId);
    }
  }
  return removed;
}

/** 一次迭代式遍历的事实摘要：nodeId 集合 + 原子节点集合 + Blob 引用集合 + 节点数。 */
interface TreeFacts {
  nodeIds: Set<string>;
  atomicIds: Set<string>;
  blobs: Set<object>;
  count: number;
}

/** 迭代式收集整棵树事实（不递归、不读 Blob 字节、按引用身份去重、WeakSet 防环）。 */
function collectTreeFacts(tree: FSTreeNode[]): TreeFacts {
  const nodeIds = new Set<string>();
  const atomicIds = new Set<string>();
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
    if (typeof node.nodeId === 'string' && node.nodeId.length > 0) {
      nodeIds.add(node.nodeId);
      if (!isMatLayer(node)) {
        atomicIds.add(node.nodeId);
      }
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
  return { nodeIds, atomicIds, blobs, count };
}

/**
 * 【显式标记 && 结构签名一致】双条件判定。
 * 单一 sourcePathMaterialized 标记不再足以跳过：只有标记为真且不存在冗余 ::mat:: 父链时才算收敛完成。
 * 这同时去掉了旧版脆弱的 `level.find(name === segment)` 纯名字匹配（会误判真实分类目录）。
 */
export function isMaterialized(mod: LocalMod | null | undefined): boolean {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return true;
  }
  if (mod.sourcePathMaterialized !== true) {
    return false;
  }
  return !hasRedundantMatChain(mod);
}

/**
 * 单模组收敛（根治重复包父链）。
 *
 * - 无 sourcePath 分段 / 无冗余签名：原样返回（最多补 sourcePathMaterialized 标记），
 *   读取/迁移重复运行零结构变化；
 * - 有冗余签名：**循环剥离至稳定**——反复按 detectRedundancy 的结果剥掉一层冗余父链，
 *   直到不再命中任何冗余签名。两轮 mat 包覆、无 mat 整链双包覆都能一次收敛到位；
 * - 每轮的守恒校验只针对\"真正要保留的原子节点\"：被剥离冗余层的 nodeId 允许消失，
 *   Blob 引用按引用身份零丢失；
 * - 校验失败抛错，调用方必须保留原对象（不落库、下次启动重试）；
 * - 防御性上限为初始节点数，杜绝脏结构造成的死循环。
 */
export function convergeSourcePath(mod: LocalMod): LocalMod {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return mod;
  }
  const originalTree: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  // 没有任何可判定的父链签名：绝不改动结构，只补契约标记。
  if (segments.length === 0) {
    return mod.sourcePathMaterialized === true ? mod : { ...mod, sourcePathMaterialized: true };
  }

  let currentTree: FSTreeNode[] = originalTree;
  const maxRounds = Math.max(1, collectTreeFacts(originalTree).count);
  let rounds = 0;

  // 循环剥离：每轮只处理 detectRedundancy 报告的那一处冗余，直到签名完全消失。
  for (;;) {
    const redundancy = detectRedundancy(mod, currentTree);
    if (redundancy === null) {
      break;
    }
    if (rounds >= maxRounds) {
      throw new Error('收敛校验失败：剥离轮次超限，已保留原数据');
    }

    const before = collectTreeFacts(currentTree);
    const removedIds = removedLayerIds(currentTree, redundancy, segments.length);
    const nextTree = redundancy.kind === 'full'
      ? stripFirstNLayers(currentTree, segments.length)
      : stripAtDepth(currentTree, redundancy.depth);
    const after = collectTreeFacts(nextTree);

    // 守恒①：要保留的原子节点（真实文件 / 用户压缩前就存在的分类目录）一个不少、nodeId 不变。
    // 被剥离的冗余父链层 nodeId 不在此列——无 mat 标记的历史双包覆层也是真实 nodeId，
    // 但它们属于\"整链被复制两遍\"的外层，允许随冗余层一起消失。
    for (const id of before.atomicIds) {
      if (!removedIds.has(id) && !after.atomicIds.has(id)) {
        throw new Error('收敛校验失败：原子节点丢失，已保留原数据');
      }
    }
    // 守恒②：Blob 引用集合完全一致（按引用身份，不读字节）。
    if (
      after.blobs.size !== before.blobs.size
      || Array.from(before.blobs).some((blob) => !after.blobs.has(blob))
    ) {
      throw new Error('收敛校验失败：Blob 引用不一致，已保留原数据');
    }
    // 守恒③：只应少掉已识别的冗余层数（防御性：异常结构一律拒绝收敛）。
    const expectedRemoved = redundancy.kind === 'full' ? segments.length : 1;
    if (after.count !== before.count - expectedRemoved) {
      throw new Error('收敛校验失败：剥离层数异常，已保留原数据');
    }

    currentTree = nextTree;
    rounds += 1;
  }

  const candidate: LocalMod = { ...mod, fileTree: currentTree, sourcePathMaterialized: true };
  // 最终防御：确认收敛后不再命中冗余签名（正常循环退出已保证，二次确认 fail-safe）。
  if (hasRedundantMatChain(candidate)) {
    throw new Error('收敛校验失败：仍存在冗余父链，已保留原数据');
  }
  return candidate;
}

/**
 * 【已弃用 · 仅历史测试夹具兼容】从内向外包父链，最内层 children 原样复用入参数组引用。
 * 生产链路（zipService 导入 / dbService 读取）自 v62 根治起不再调用本函数；
 * 保留仅为存量测试构造 "::mat::" 结构，勿在新代码中引用。
 */
export function wrapSegments(segments: string[], inner: FSTreeNode[], idBase = 'v61'): FSTreeNode[] {
  const safeSegments = Array.isArray(segments)
    ? segments.filter((segment) => typeof segment === 'string' && segment.length > 0)
    : [];
  let children: FSTreeNode[] = Array.isArray(inner) ? inner : [];
  for (let index = safeSegments.length - 1; index >= 0; index -= 1) {
    const pathKey = safeSegments.slice(0, index + 1).join('/');
    const dir: FSTreeNode = {
      nodeId: `${idBase}${MAT_MARKER}${pathKey}`,
      name: safeSegments[index],
      kind: 'dir',
      children,
      size: 0,
    };
    children = [dir];
  }
  return children;
}

/**
 * 【已弃用 · 仅历史测试夹具兼容】旧版实体化：把 sourcePath 父链包成 ::mat:: 层。
 * 生产链路零调用；新导入请直接以 zip 完整相对路径建树（见 zipService.buildModFromLocation）。
 */
export function materializeSourcePath(mod: LocalMod): LocalMod {
  if (mod === null || mod === undefined || typeof mod !== 'object') {
    return mod;
  }
  if (isMaterialized(mod)) {
    return mod.sourcePathMaterialized === true ? mod : { ...mod, sourcePathMaterialized: true };
  }
  const originalTree: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  const segments = splitSourceSegments(deriveMaterializePath(mod));
  if (segments.length === 0) {
    return { ...mod, sourcePathMaterialized: true };
  }
  const before = collectTreeFacts(originalTree);
  const wrapped = wrapSegments(segments, originalTree, `v61:${mod.id}`);
  const after = collectTreeFacts(wrapped);
  if (
    after.count !== before.count + segments.length
    || Array.from(before.atomicIds).some((id) => !after.nodeIds.has(id))
    || after.blobs.size !== before.blobs.size
    || Array.from(before.blobs).some((blob) => !after.blobs.has(blob))
  ) {
    throw new Error('实体化校验失败：原节点不可达，已保留原数据');
  }
  return { ...mod, fileTree: wrapped, sourcePathMaterialized: true };
}
