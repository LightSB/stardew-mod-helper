/** 【v4 R48/Q8 / v15 R2】模组库本地搜索：本地模组模糊匹配，纯函数、零网络。 */
import { APP_CONFIG, FS_ROOT_ID } from '../config';
import { parseModIds } from '../services/modParser';
import type { DeepNodeHit, FSTreeNode, LibrarySearchState, LocalMod } from '../types/workspace';
import { isPlainFolderEntry } from '../types/workspace';
import { formatModFullPath } from './format';
import { findNode } from './fsTree';
import { matchModsByInputIds } from './idSelect';

/**
 * 与 virtualFS.getFsRoot 判定同源，但在此处内联，避免 virtualFS → librarySearch → virtualFS
 * 形成循环依赖；FsRoot 判定保持稳定：role='fs-root' 或固定 id 均视为唯一真实树。
 */
function findFsRoot(mods: LocalMod[]): LocalMod | null {
  const list = Array.isArray(mods) ? mods : [];
  return list.find((mod) => mod && (mod.role === 'fs-root' || mod.id === FS_ROOT_ID)) ?? null;
}

export interface LibraryHit {
  /** 本地 mod.id */
  key: string;
  kind: 'local';
  /** 本地 mod.id */
  id: string;
  name: string;
  author: string;
  folderName: string;
  updateStatus: string;
  fileCount: number;
  totalSize: number;
  selectable: boolean;
  /** 【v15/R2 新增】原始父文件夹路径 */
  groupPath: string;
  /** 【v15/R2 新增】模组根文件夹名，self 单元标题兜底 */
  rootFolder: string;
  /** 【v44】普通文件夹 / 散文件虚拟文件夹标记；UI 借此标注「文件夹」。 */
  isPlainFolder?: boolean;
}

/** 【v15/R2】文件夹单元形态。 */
export type LibraryFolderKind = 'folder' | 'self';

/** 【v15/R2】按 Q1 规则聚合后的文件夹单元；UI 只消费此结构，不自行拼字段。 */
export interface LibraryFolderHit {
  /** 'folder:'+unitKey | 'self:'+id */
  key: string;
  /** Q1 剥离后的分组键；'' 表示自身即单元 */
  unitKey: string;
  kind: LibraryFolderKind;
  /** folder=unitKey 末段；self=rootFolder||name */
  title: string;
  /** formatModFullPath(代表模组) 口径，与本地库卡片一致 */
  directoryPath: string;
  /**
   * 单元内子项。v16/R1：空 query=该 unitKey 全部子模组；非空=命中项；
   * 父名退化=整组全部（见 searchLibrary 的退化分支）。self 恒为单条。
   */
  children: LibraryHit[];
  /** children.length */
  childCount: number;
  /** Σ children.fileCount */
  fileCount: number;
  /** Σ children.totalSize */
  totalSize: number;
  /** children.some(c => c.selectable) */
  selectable: boolean;
}

type SearchField = string | number | Array<string | number>;

function matches(query: string, fields: SearchField[]): boolean {
  if (query.length === 0) {
    return true;
  }
  return fields.some((field) => {
    if (Array.isArray(field)) {
      return field.some((item) => String(item ?? '').toLowerCase().includes(query));
    }
    return String(field ?? '').toLowerCase().includes(query);
  });
}

/**
 * 【v15/R2】递归收集 fileTree 的节点名与「从模组根起」的完整路径。
 * 大小写归一交由 matches 完成；系统/空名节点跳过；纯函数不修改入参。
 */
export function collectFileTreeStrings(nodes: FSTreeNode[]): string[] {
  const result: string[] = [];
  const walk = (list: FSTreeNode[] | undefined, prefix: string): void => {
    if (!Array.isArray(list)) {
      return;
    }
    for (const node of list) {
      if (!node || typeof node.name !== 'string' || node.name.length === 0) {
        continue;
      }
      const path = prefix.length > 0 ? `${prefix}/${node.name}` : node.name;
      result.push(node.name, path);
      if (node.kind === 'dir' && Array.isArray(node.children)) {
        walk(node.children, path);
      }
    }
  };
  walk(nodes, '');
  return result;
}

/**
 * 【v64/T05】只收集节点名、绝不收集路径串：与 findDeepNodeHits 同源，
 * 避免祖先前缀（前置/…）让无关卡片误命中。大小写归一交由 matches 完成。
 */
export function collectNodeNames(nodes: FSTreeNode[]): string[] {
  const result: string[] = [];
  const walk = (list: FSTreeNode[] | undefined): void => {
    for (const node of Array.isArray(list) ? list : []) {
      if (!node || typeof node.name !== 'string' || node.name.length === 0) {
        continue;
      }
      result.push(node.name);
      if (node.kind === 'dir') {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}

/**
 * 【v16/R1 → v64/T05】本地模组匹配口径的唯一来源：元数据 ∪ 真实树节点名。
 * FsRoot 模式下索引记录 fileTree 恒空，文件名从 FsRoot 中按 treeRootId 取其子树；
 * 旧库无 FsRoot 时逐字保留 collectFileTreeStrings 口径（含路径串），零退化。
 */
export function matchesLibraryMod(
  mod: LocalMod,
  normalizedQuery: string,
  fsRoot: LocalMod | null = null,
): boolean {
  if (mod?.role === 'fs-root') {
    return false;
  }
  const rootTree = Array.isArray(fsRoot?.fileTree) ? fsRoot!.fileTree : [];
  const subtree = fsRoot && typeof mod?.treeRootId === 'string'
    ? findNode(rootTree, mod.treeRootId)
    : null;
  const treeStrings = fsRoot
    ? collectNodeNames(subtree ? [subtree] : [])
    : collectFileTreeStrings(mod?.fileTree ?? []);
  return matches(normalizedQuery, [
    mod.name,
    // 【v44】displayName 纳入普通文件夹匹配；manifest 空值保持空串保护。
    mod.displayName ?? '',
    // 【v62根治/T05】sourcePath 是纯元数据、不是用户可见文件名，移除其命中口径。
    mod.manifest?.Name ?? '',
    mod.author,
    mod.uniqueId,
    mod.rootFolder,
    mod.updateKeys,
    mod.nexusModIds,
    ...treeStrings,
  ]);
}

/**
 * 【v16/R1/Q1】父名（分组键）匹配口径：unitKey 非空且子串命中归一化 query。
 * unitKey 已包含末段 title，无需另列字段；仅用于 searchLibrary 的父名退化分支。
 */
export function matchesLibraryUnit(unitKey: string, normalizedQuery: string): boolean {
  return unitKey.length > 0 && matches(normalizedQuery, [unitKey]);
}

/** 【v15/R2】LocalMod → LibraryHit 的唯一转换口，searchLibrary 与 groupLibraryHits 共用。 */
export function localModToHit(mod: LocalMod): LibraryHit {
  return {
    key: mod.id,
    kind: 'local',
    id: mod.id,
    name: mod.name,
    author: mod.author,
    folderName: mod.rootFolder || mod.name,
    updateStatus: mod.updateStatus,
    fileCount: mod.fileCount,
    totalSize: mod.totalSize,
    selectable: mod.fileCount > 0,
    groupPath: typeof mod.groupPath === 'string' ? mod.groupPath : '',
    rootFolder: typeof mod.rootFolder === 'string' ? mod.rootFolder : '',
    isPlainFolder: isPlainFolderEntry(mod),
  };
}

/**
 * 【v15/Q1】通用容器段剥离：大小写不敏感、支持多级、空路径退化为 ''。
 * 常量唯一来源为 APP_CONFIG.libraryGrouping.genericContainerSegments。
 */
export function stripGenericContainers(groupPath: string): string {
  const generic = new Set(
    APP_CONFIG.libraryGrouping.genericContainerSegments.map((segment) => segment.toLowerCase()),
  );
  const segments = String(groupPath ?? '')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  while (segments.length > 0 && generic.has(segments[0].toLowerCase())) {
    segments.shift();
  }
  return segments.join('/');
}

/** 【v15/Q1】取模组的分组键（剥离通用容器段后的 groupPath）。 */
export function unitKeyOf(mod: Pick<LocalMod, 'groupPath'>): string {
  return stripGenericContainers(mod?.groupPath ?? '');
}

/**
 * 【v15/R2 / v16/R1】把扁平命中按 Q1 规则聚合为文件夹单元。
 * unitKey 为空则自身即单元；否则 children 只取**命中集**中同 unitKey 的项
 * （v16/R1：不再 safeMods.filter 全部兄弟；空 query 的命中集本就是全部模组，v15 行为自动成立）。
 * Map 保证每键仅一个单元，顺序按首次命中顺序稳定输出。
 */
export function groupLibraryHits(hits: LibraryHit[], mods: LocalMod[]): LibraryFolderHit[] {
  const safeHits = Array.isArray(hits) ? hits : [];
  const safeMods = Array.isArray(mods) ? mods : [];
  const byId = new Map<string, LocalMod>();
  for (const mod of safeMods) {
    if (mod && typeof mod.id === 'string') {
      byId.set(mod.id, mod);
    }
  }
  const units: LibraryFolderHit[] = [];
  const seen = new Set<string>();

  const pushUnit = (
    key: string,
    unitKey: string,
    kind: LibraryFolderKind,
    children: LibraryHit[],
    title: string,
    directoryPath: string,
  ): void => {
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    units.push({
      key,
      unitKey,
      kind,
      title,
      directoryPath,
      children,
      childCount: children.length,
      fileCount: children.reduce((sum, child) => sum + (Number(child.fileCount) || 0), 0),
      totalSize: children.reduce((sum, child) => sum + (Number(child.totalSize) || 0), 0),
      selectable: children.some((child) => child.selectable),
    });
  };

  for (const hit of safeHits) {
    const mod = byId.get(hit.id);
    if (!mod) {
      // 旧调用/脏数据兜底：无对应 LocalMod 时退化为自身单元，不丢命中。
      pushUnit(`self:${hit.id}`, '', 'self', [hit], hit.rootFolder || hit.name, hit.folderName);
      continue;
    }
    const unitKey = unitKeyOf(mod);
    if (unitKey.length === 0) {
      pushUnit(
        `self:${mod.id}`,
        '',
        'self',
        [localModToHit(mod)],
        mod.rootFolder || mod.name,
        formatModFullPath(mod),
      );
      continue;
    }
    const key = `folder:${unitKey}`;
    if (seen.has(key)) {
      continue;
    }
    // 代表模组仍取 safeMods 中该 unitKey 首个，保持 v15 directoryPath 口径不变。
    const repMod = safeMods.find((item) => item && unitKeyOf(item) === unitKey) ?? mod;
    const title = unitKey.split('/').filter((segment) => segment.length > 0).pop() ?? unitKey;
    // v16/R1-a：children 只来自命中集（按 unitKey 过滤），不再纳入未命中的同组兄弟。
    let children = safeHits.filter(
      (candidate) =>
        candidate.kind === 'local' &&
        byId.has(candidate.id) &&
        unitKeyOf(byId.get(candidate.id)!) === unitKey,
    );
    // 极端兜底：单元由命中触发，正常情况下必非空；防御脏数据导致空 children。
    if (children.length === 0) {
      children = [localModToHit(repMod)];
    }
    pushUnit(key, unitKey, 'folder', children, title, formatModFullPath(repMod));
  }

  return units;
}

/**
 * 模糊匹配 name/manifest.Name/author/uniqueId/rootFolder/updateKeys/nexusModIds
 * ∪ fileTree 节点名/路径（v15/R2 扩围）；大小写不敏感；空 query 返回全部本地模组；全程零网络。
 *
 * v16/R1/Q1：非空 query 产出本地命中后，追加「父名退化」——某 unitKey 组无任何子模组命中
 * 且 matchesLibraryUnit(unitKey, query) 成立时，把该组整组补进 hits；正常命中优先，空 query 零退化。
 * 本地判定统一走 matchesLibraryMod，与 groupLibraryHits 的 children 口径同源。
 */
export function searchLibrary(mods: LocalMod[], state: LibrarySearchState): LibraryHit[] {
  const query = typeof state?.query === 'string' ? state.query.trim().toLowerCase() : '';
  // 【v64/T05】唯一真实树实体不是卡片，绝不进搜索结果。
  const localMods = (Array.isArray(mods) ? mods : []).filter((mod) => mod?.role !== 'fs-root');
  const fsRoot = findFsRoot(mods);

  const hits: LibraryHit[] = localMods
    .filter((mod) => matchesLibraryMod(mod, query, fsRoot))
    .map(localModToHit);

  // 【v16/R1/Q1】父名退化：仅在非空 query 下发生，且不覆盖已正常命中的组。
  if (query.length > 0) {
    const hitIds = new Set(hits.map((hit) => hit.id));
    const matchedUnitKeys = new Set<string>();
    const groups = new Map<string, LocalMod[]>();
    for (const mod of localMods) {
      const unitKey = unitKeyOf(mod);
      if (unitKey.length === 0) {
        continue;
      }
      if (hitIds.has(mod.id)) {
        matchedUnitKeys.add(unitKey);
      }
      const group = groups.get(unitKey) ?? [];
      group.push(mod);
      groups.set(unitKey, group);
    }
    for (const [unitKey, groupMods] of groups) {
      if (matchedUnitKeys.has(unitKey) || !matchesLibraryUnit(unitKey, query)) {
        continue;
      }
      for (const mod of groupMods) {
        if (!hitIds.has(mod.id)) {
          hits.push(localModToHit(mod));
          hitIds.add(mod.id);
        }
      }
    }
  }

  return hits;
}

/**
 * 【v45 · v58/T05 序2 → v62根治/T05】文件名 / 文件夹名深度命中：仅用于定位跳转，不带勾选框、不改 selectedPackIds。
 * 【v58】单次 DFS：遍历中同时判定命中并 push，已命中子树仍继续收集后代，结果顺序稳定。
 * 【v62根治/T05 · 用户明确授权收紧】判定口径从 `name.includes(q) || path.includes(q)` 改为
 * **仅 node.name.includes(q)**：路径前缀（如 前置/ModA/…）不再让所有后代因祖先名命中而
 * 出现在结果里——"输入关键词只出现跟关键词匹配的文件夹或文件"。
 * path 字段仍原样回填供命中后精确定位跳转，不参与判定。
 */
export function findDeepNodeHits(mods: LocalMod[], q: string): DeepNodeHit[] {
  const query = typeof q === 'string' ? q.trim().toLowerCase() : '';
  if (query.length === 0) {
    return [];
  }
  const hits: DeepNodeHit[] = [];
  const walk = (list: FSTreeNode[] | undefined, prefix: string, modId: string): void => {
    if (!Array.isArray(list)) {
      return;
    }
    for (const node of list) {
      if (!node || typeof node.name !== 'string' || node.name.length === 0) {
        continue;
      }
      const path = prefix.length > 0 ? `${prefix}/${node.name}` : node.name;
      // 【v62根治/T05】只按节点自身名字匹配；祖先路径前缀不再产生无关命中。口径逐字保留。
      if (node.name.toLowerCase().includes(query)) {
        hits.push({ modId, nodeId: node.nodeId, name: node.name, path });
      }
      if (node.kind === 'dir' && Array.isArray(node.children)) {
        walk(node.children, path, modId);
      }
    }
  };
  const fsRoot = findFsRoot(mods);
  if (fsRoot) {
    // 【v64/T05】只遍历唯一真实树：单份结果、path 以真实分类目录开头、可直接精确定位。
    walk(Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [], '', fsRoot.id);
    return hits;
  }
  for (const mod of Array.isArray(mods) ? mods : []) {
    if (!mod || typeof mod.id !== 'string' || mod.role === 'fs-root') {
      continue;
    }
    walk(Array.isArray(mod.fileTree) ? mod.fileTree : [], '', mod.id);
  }
  return hits;
}

/**
 * 【v25】判定搜索框输入是否为「ID 列表」：解析出 ≥1 个合法 ID，且输入除 ID、
 * 分隔符与 N 网链接外无其它内容（避免 "BusLocations" 等普通关键词被误判）。
 * 解析复用 modParser.parseModIds（空格/逗号/换行/N 网链接），返回升序去重数组；
 * 非 ID 列表返回 null，调用方继续走原有 searchLibrary 模糊匹配。
 */
export function parseIdListQuery(query: string): number[] | null {
  const text = typeof query === 'string' ? query.trim() : '';
  if (text.length === 0) {
    return null;
  }
  // 剥离 bbcode url 标签与带/不带协议、带 www 的 N 网链接，仅允许残留数字与常见分隔符。
  const residue = text
    .replace(/\[\/?url[^\]]*\]/gi, ' ')
    .replace(/(?:https?:\/\/)?(?:www\.)?nexusmods\.com\/\S+/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ');
  if (!/^[\d\s,，、;；]*$/.test(residue)) {
    return null;
  }
  const ids = parseModIds(text);
  if (ids.length === 0) {
    return null;
  }
  // 【v25 兼容】单个纯数字（如 "239"）继续走原有关键词搜索，避免回归 fileTree 数字命中；
  // 仅当出现 ≥2 个 ID，或存在显式分隔符 / N 网链接（用户确实在粘贴 ID 列表）时才进入 ID 搜索。
  const hasListMark = /[,，、;；\r\n]|https?:\/\/|nexusmods\.com/i.test(text);
  if (ids.length < 2 && !hasListMark) {
    return null;
  }
  return Array.from(new Set(ids)).sort((a, b) => a - b);
}

/**
 * 【v25】按 Nexus ID 命中集返回本地模组，复用 idSelect.matchModsByInputIds，
 * 顺序与 localMods 一致，供搜索结果展示「命中的模组」；纯本地零网络，不改动勾选状态。
 */
export function searchLibraryByIds(mods: LocalMod[], ids: number[]): LibraryHit[] {
  const safeMods = Array.isArray(mods) ? mods : [];
  const matched = new Set(matchModsByInputIds(safeMods, ids).matchedIds);
  // 【v44】ID 同时当关键词匹配普通文件夹名称：命中只显示、不勾选。
  // 末段路径一并纳入（'Mods/2400Bundle/' → '2400bundle'）。
  const folderKeywords = (Array.isArray(ids) ? ids : [])
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .map((id) => String(id));
  const matchedFolders = new Set<string>();
  for (const mod of safeMods) {
    if (!isPlainFolderEntry(mod)) {
      continue;
    }
    const folderText = [
      mod.displayName ?? '',
      mod.rootFolder ?? '',
      mod.sourcePath ?? '',
      (mod.sourcePath ?? '').split('/').filter(Boolean).pop() ?? '',
    ].join(' ').toLowerCase();
    if (folderKeywords.some((keyword) => folderText.includes(keyword))) {
      matchedFolders.add(mod.id);
    }
  }
  return safeMods
    .filter((mod) => matched.has(mod.id) || matchedFolders.has(mod.id))
    .map(localModToHit);
}
