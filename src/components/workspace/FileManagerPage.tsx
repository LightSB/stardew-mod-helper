/**
 * 【v47】Filza 式应用内文件管理器主页面。
 * 布局：StatusBar（全局不动）→ FMNavBar（第二行 sticky）→ 搜索/报告/文件列表 →
 * FMTaskBar（页面内 sticky，位于全局 TabBar 之上）。
 * 数据层零改动：虚拟根树、8 个 FM action、saveMods、packTreeToZip 全部复用；
 * 点击分派与 7 项操作文案逐字保留；五套勾选严格隔离——FM 只写 fmSelectedNodeKeys。
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useApp } from '../../hooks/useAppState';
import useFMGesture from '../../hooks/useFMGesture';
import useUnifiedSelection from '../../hooks/useUnifiedSelection';
import { useRestoreScroll } from '../../hooks/useRestoreScroll';
import { useToast } from '../../hooks/useToast';
import type { ExportFormat } from '../../services/exportService';
import type {
  BatchSuffixSummary,
  DeepNodeHit,
  FMPath,
  FSTreeNode,
  LibraryHealthReport,
  LocalMod,
  NodeRef,
  VirtualNode,
} from '../../types/workspace';
import { isRealMod } from '../../types/workspace';
import { downloadBlobFile, resolveBlobMime } from '../../utils/download';
import {
  buildFolderTree,
  collectDescendantKeys,
  getFolderCheckStateByModIds,
  resolveCheckModIds,
  resolveCheckedModIdSet,
  type FolderTreeNode,
} from '../../utils/folderTree';
import { formatFileSize } from '../../utils/format';
import {
  deleteNode as deleteFSTreeNode,
  findNode,
  findNodeIdPath,
  isImageFile,
  isTextFile,
  readBlobText,
  textPreview,
  type TextPreview,
} from '../../utils/fsTree';
import { fromLegacyKey } from '../../utils/selectionKeys';
import {
  findDeepNodeHits,
  parseIdListQuery,
  searchLibrary,
  searchLibraryByIds,
} from '../../utils/librarySearch';
import {
  compareNodesBySort,
  compareVirtualNodesBySort,
  decorateVirtualNodesForSort,
  nextSortMode,
  SORT_LABELS,
} from '../../utils/librarySort';
import { collectOutdatedModIds } from '../../utils/outdatedMods';
import { classifyDeleteTargets, type DeleteClassification } from '../../utils/fmDeleteTargets';
import { inspectLibrary, NEEDS_REIMPORT_NOTE } from '../../utils/unifiedTreeSelfHeal';
import {
  findNodeByPath,
  getFsRoot,
  hasNeedsReimportMarker,
  listVirtualChildren,
  parseRefKey,
  pathDisplayNames,
  refToKey,
} from '../../utils/virtualFS';
import { FS_ROOT_ID } from '../../config';
import EmptyState from '../ui/EmptyState';
import Portal from '../ui/Portal';
import BatchSuffixDialog from './BatchSuffixDialog';
import Breadcrumb from './Breadcrumb';
import DedupeReportPage from './DedupeReportPage';
import FMImportDialog from './FMImportDialog';
import FMNavBar from './FMNavBar';
import FMNodeRow from './FMNodeRow';
import FMSearchBar from './FMSearchBar';
import FMTaskBar from './FMTaskBar';
import FMMoreMenu from './FMMoreMenu';
import FolderTreeNodeRow from './FolderTreeNodeRow';
import ImagePreviewDialog from './ImagePreviewDialog';
import JsonEditDialog from './JsonEditDialog';
import LibrarySearch from './LibrarySearch';
import ManifestEditDialog from './ManifestEditDialog';
import MoveTargetTree from './MoveTargetTree';
import ParseIssuesPanel from './ParseIssuesPanel';
import ProgressBar from './ProgressBar';

interface FileManagerPageProps {
  /** 工具栏「打包所选」唤起独立浮层；浮层只读 selectedPackIds，与第五套零交叉。 */
  onGoPack: () => void;
}

interface EditState {
  modId: string;
  title: string;
  nodeId: string;
  initialText: string;
  readError?: string;
}

interface PreviewState {
  modId: string;
  title: string;
  isText: boolean;
  preview: string;
  truncated: boolean;
  node: FSTreeNode | null;
  message?: string;
}

/** 【v48/P2-2】FMNodeRow 四个行回调的引用集合；与 FMNodeRowProps 的回调签名保持一致。 */
interface FMNodeRowCallbacks {
  onToggleSelect: (selected: boolean) => void;
  onOpen: () => void;
  onLongPress: () => void;
  onInfo: () => void;
}

/**
 * 【v58/Q3 · v60/BugFix】合成目录已可删可移，旧「只读」提示不再触发；
 * skipped > 0（失效项被跳过）以本句作前缀并追加可读原因；`已删除 N 项` / `已移动 N 项`
 * 等结果类 toast 逐字不变。
 */
const PARTIAL_DELETE_SKIP_HINT = '部分项目已失效被跳过';

/** 【v61/T04】不再有归档投影告警；skipped 详情拼在既有提示后面，前缀逐字保留。 */
function formatSkipDetail(details: string[] | undefined): string {
  const suffix = details && details.length > 0 ? details.join('；') : '请重新勾选后再试';
  return `${PARTIAL_DELETE_SKIP_HINT}：${suffix}`;
}

/**
 * 【v60/BugFix 第2轮 / P1-1】当前不可见层的残留勾选必须在确认框显式列出，
 * 绝不让用户以为"没勾的东西也被操作了"。无残留时返回空串，既有确认文案逐字不变。
 */
function formatHiddenConfirm(hiddenKeys: string[]): string {
  if (hiddenKeys.length === 0) {
    return '';
  }
  return `\n\n注意：另有 ${hiddenKeys.length} 项勾选来自其它目录（${hiddenKeys.join('、')}），不属于当前可见层，已从本次操作中排除，不会被删除或移动；如需处理，请回到对应目录重新勾选。`;
}

/** 【v61/T04】真实树勾选自愈：不可见层残留 + 已不存在的节点，只写第五套。 */
function staleSelectionKeys(keys: string[], mods: LocalMod[], visibleKeys: ReadonlySet<string>): string[] {
  const byId = new Map<string, LocalMod>();
  for (const mod of Array.isArray(mods) ? mods : []) {
    if (mod && typeof mod.id === 'string') {
      byId.set(mod.id, mod);
    }
  }
  const stale: string[] = [];
  for (const key of Array.isArray(keys) ? keys : []) {
    const ref = parseRefKey(key);
    if (!ref) {
      stale.push(key);
      continue;
    }
    if (!visibleKeys.has(key)) {
      stale.push(key);
      continue;
    }
    const mod = byId.get(ref.modId);
    if (!mod) {
      stale.push(key);
      continue;
    }
    if (ref.nodeId !== null && !findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], ref.nodeId)) {
      stale.push(key);
    }
  }
  return stale;
}

const MANIFEST_BASENAME = /^manifest\.json$/i;
const JSON_BASENAME = (name: string): boolean => name.toLowerCase().endsWith('.json');
const READ_FAILURE = '文件内容读取失败，请稍后重试或重新上传该模组';
const DEFAULT_FOLDER_TREE_UI = {
  checkedFolderKeys: [] as string[],
  expandMode: 'default' as const,
  expandedOverrides: {} as Record<string, boolean>,
};

/** 【v67/T04】坏态下统一拦截的破坏性入口标签。 */
const DESTRUCTIVE_LABELS = new Set([
  '压缩', '压缩所选', '删除', '移动', '重命名', '粘贴到此处', '添加文件', '新建文件夹',
]);

/** 【v47/T04】不可用态的可点提示文案：杜绝 disabled 静默吞点击。 */
const DISABLED_HINTS: Record<string, string> = {
  '粘贴到此处': '请先复制或剪切文件夹，再进入目标目录',
  '压缩所选': '请先勾选要压缩的文件或文件夹',
  '压缩': '请先勾选要压缩的文件或文件夹',
  '复制': '请先勾选要复制的文件夹',
  '剪切': '请先勾选要剪切的文件夹',
  '移动': '请先勾选要移动的文件夹',
  // 【v55/T02/Q7】底栏删除可点但空勾选提示先勾选；搜索态第一套勾选绝不作为删除目标。
  '删除': '请先勾选要删除的文件或文件夹',
  // 【v66】底栏重命名可点但空勾选提示先勾选（canRename=false 的旧调用点走此口径）。
  '重命名': '请先勾选要重命名的文件或文件夹',
  // 【v55/T02 §2.3】空集合（空文件夹 / 无命中）toggle 仍可点，明确提示。
  '全选': '当前没有可勾选的项目',
};

/**
 * 深度命中 → 可下钻的虚拟路径；文件命中定位到其父目录，不改任何勾选。
 * 【v64/T04】FsRoot 模式下每一段都是真实树节点（首段即分类目录），不再合成挂载点段；
 * 旧库仍走原挂载点口径，零迁移可读。
 */
function hitToPath(hit: DeepNodeHit, mods: LocalMod[]): FMPath | null {
  const fsRoot = getFsRoot(mods);
  if (fsRoot) {
    const path: FMPath = [];
    let level: FSTreeNode[] = Array.isArray(fsRoot.fileTree) ? fsRoot.fileTree : [];
    for (const segment of hit.path.split('/').filter((part) => part.length > 0)) {
      const node = level.find((item) => item && item.name === segment);
      if (!node) {
        return null;
      }
      if (node.kind !== 'dir') {
        break;
      }
      path.push({ modId: FS_ROOT_ID, nodeId: node.nodeId });
      level = Array.isArray(node.children) ? node.children : [];
    }
    return path;
  }
  const mod = mods.find((item) => item.id === hit.modId);
  if (!mod) {
    return null;
  }
  const path: FMPath = [{ modId: mod.id, nodeId: null }];
  let level: FSTreeNode[] = Array.isArray(mod.fileTree) ? mod.fileTree : [];
  for (const segment of hit.path.split('/').filter((part) => part.length > 0)) {
    const node = level.find((item) => item.name === segment);
    if (!node) {
      return null;
    }
    if (node.kind !== 'dir') {
      break;
    }
    path.push({ modId: mod.id, nodeId: node.nodeId });
    level = Array.isArray(node.children) ? node.children : [];
  }
  return path;
}

/**
 * 【v59/T03/P0-3】v58 的 MoveTarget / collectMoveTargets / moveTargets memo 已整体删除。
 * 全库拍平在首屏遍历一次 fileTree、再渲染上千按钮，是「移动慢 + 启动慢」的共同放大器；
 * 现由 MoveTargetTree + moveTargetTree.ts 按当前层惰性展开替代。
 */

/**
 * 工作区唯一页面：浏览 / 搜索 / 操作共用一处任务栏与第五套勾选。
 */
export default function FileManagerPage({ onGoPack }: FileManagerPageProps) {
  const { state, actions } = useApp();
  const { pushToast } = useToast();
  const mods: LocalMod[] = Array.isArray(state.localMods) ? state.localMods : [];
  // 【v67/T04】健康判定与自愈共用 inspectLibrary 唯一口径；坏态只展示占位与横幅，
  // 并禁用会污染安全快照的编辑/移动/删除/打包/重命名入口。
  const baseHealth = useMemo(() => inspectLibrary(mods), [mods]);
  const health: LibraryHealthReport = useMemo(() => {
    const stored = state.libraryHealth ?? null;
    const needsReimport = baseHealth.needsReimport
      || hasNeedsReimportMarker(mods)
      || (stored?.needsReimport === true && !baseHealth.treeOk);
    return {
      ...baseHealth,
      needsReimport,
      canRollback: baseHealth.canRollback || stored?.canRollback === true,
    };
  }, [baseHealth, mods, state.libraryHealth]);
  const destructiveBlocked = health.needsHeal || health.needsReimport;
  // 【v59/T05/P1】非紧急派生延后一帧：首帧只渲染当前层列表，folderTree / outdated / batch
  // 在浏览器空闲帧补齐。archiveIndex 与 children 仍走紧急 mods（归档视图零回退）。
  const deferredMods = useDeferredValue(mods);
  // 【v58/T05 序3】modById Map：selectedRefs / 搜索命中过滤从 O(n×m) 降为 O(1) 查表。
  const modById = useMemo(() => {
    const map = new Map<string, LocalMod>();
    for (const mod of mods) {
      if (mod && typeof mod.id === 'string') {
        map.set(mod.id, mod);
      }
    }
    return map;
  }, [mods]);
  const nav = state.fmNav ?? { path: [], returnPath: null, scrollY: 0 };
  const path: FMPath = Array.isArray(nav.path) ? nav.path : [];
  const selectedKeys: string[] = state.fmSelectedNodeKeys ?? [];
  const clipboard = state.fmClipboard ?? null;
  const query = typeof state.librarySearch?.query === 'string' ? state.librarySearch.query : '';
  const searchMode = query.trim().length > 0;
  const browsing = path.length > 0;
  const idModeIds = useMemo(() => parseIdListQuery(query), [query]);
  const deepHits = useMemo(
    () => (searchMode && !idModeIds ? findDeepNodeHits(mods, query) : []),
    [searchMode, idModeIds, mods, query],
  );
  /**
   * 【v54/T04】搜索态全选/反选口径：与 LibrarySearch:285-317 完全同源——
   * parseIdListQuery 命中走 searchLibraryByIds，否则 searchLibrary；再经 mods 的 byId
   * 过滤，只保留真实存在且 fileCount>0（可勾选）的本地模组 id（与 tree 的 byId.get(hit.id) 一致），
   * 避免"勾的不是看到的"。fileCount>0 与 setPackSelect 的写入口径（useAppState/workspaceReducer）一致，
   * 保证 toast 数量/前 3 名称、反选差集与实际写入全对齐；LibraryHit.selectable 同源。
   * 仅搜索态消费，浏览态 zero-touch（仍走第五套 selection）。
   */
  const searchHitIds = useMemo<string[]>(() => {
    if (!searchMode) {
      return [];
    }
    const hits = idModeIds
      ? searchLibraryByIds(mods, idModeIds)
      : searchLibrary(mods, { query });
    return hits
      .map((hit) => modById.get(hit.id))
      // 保持 Boolean(mod) 的存在性守卫（byId.get 可能 undefined），并排除不可勾选空模组；
      // mod !== undefined 收敛类型后 mod.fileCount 访问安全，类型守卫仍返回 LocalMod。
      .filter((mod): mod is LocalMod => mod !== undefined && mod.fileCount > 0)
      .map((mod) => mod.id);
  }, [searchMode, idModeIds, mods, query, modById]);
  const sort = state.librarySort ?? 'name';
  // 【v61/T04】单一真实树：不再有归档视图 / 投影索引 / view 翻转修正。
  const effectivePath: FMPath = path;
  const children = useMemo(() => {
    const list = listVirtualChildren(path, mods);
    // 【v52/T03】渲染派生排序键（浅拷贝，不写 state）；缺键/老夹具由比较器回退名称排序。
    const decorated = decorateVirtualNodesForSort(list, mods, null, false);
    return [...decorated].sort((a, b) => compareVirtualNodesBySort(a, b, sort));
  }, [path, mods, sort]);

  /**
   * 【v61/T04】操作作用域仍严格限定「当前可见层」（勾选语义零改）：
   * children 对应 key + 当前目录自身；其余残留勾选绝不卷入删除 / 移动 / 压缩。
   */
  const visibleOperationKeys = useMemo<Set<string>>(() => {
    const keys = new Set<string>(children.map((node) => refToKey(node.ref)));
    if (path.length > 0) {
      keys.add(refToKey(path[path.length - 1]));
    }
    return keys;
  }, [children, path]);
  const operationKeys = useMemo<string[]>(
    () => selectedKeys.filter((key) => visibleOperationKeys.has(key)),
    [selectedKeys, visibleOperationKeys],
  );
  const hiddenOperationKeys = useMemo<string[]>(
    () => selectedKeys.filter((key) => !visibleOperationKeys.has(key)),
    [selectedKeys, visibleOperationKeys],
  );
  /** 第五套勾选自愈：不可见层残留 + 已不存在的真实节点，只写第五套。 */
  useEffect(() => {
    if (selectedKeys.length === 0 || typeof actions.setFMSelection !== 'function') {
      return;
    }
    const stale = staleSelectionKeys(selectedKeys, mods, visibleOperationKeys);
    if (stale.length > 0) {
      actions.setFMSelection(stale, false);
    }
  }, [selectedKeys, mods, visibleOperationKeys, actions]);

  const crumbNames = useMemo(() => pathDisplayNames(path, mods), [path, mods]);
  const currentModId = path.length > 0 ? path[0].modId : '';
  const parentId: string | null = path.length > 0 ? path[path.length - 1].nodeId : null;
  // 【v61/T04】所有父目录都是真实节点，均可点 / 可移 / 可删 / 可新建子项。
  const canEditHere = true;
  const currentTargetRef: NodeRef = { modId: currentModId, nodeId: parentId };

  // 【v48/T01+T04】统一勾选门面：phase 不进 WorkspaceState；FM 只写 node 作用域。
  const selection = useUnifiedSelection();
  const multiSelectMode = selection.phase === 'selecting';
  const unifiedCount = selection.count('all');
  const updateCount = selection.count('update');

  // 【v46】UI 会话态：刷新即失，不进 WorkspaceState，不碰五套勾选。
  // 【v57/BugFix】长按节点菜单已整体移除，menuNode 会话态不再存在。
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // 【v45】浏览位置与搜索位置各自独立；关闭浏览 / 退出搜索时各自恢复。
  useRestoreScroll(typeof nav.scrollY === 'number' ? nav.scrollY : 0, !browsing && !searchMode, () => undefined);
  useRestoreScroll(
    typeof state.librarySearchScrollY === 'number' ? state.librarySearchScrollY : 0,
    searchMode && !browsing,
    () => actions.setSearchScrollY(0),
  );

  const fileInput = useRef<HTMLInputElement>(null);
  /** 【v48/T02】⋯ 菜单唯一受控真值：不进 WorkspaceState，锚点即导航栏 ⋯。 */
  const [moreOpen, setMoreOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const checkingTotalRef = useRef(0);
  const [manifestEdit, setManifestEdit] = useState<EditState | null>(null);
  const [jsonEdit, setJsonEdit] = useState<EditState | null>(null);
  const [imageNode, setImageNode] = useState<FSTreeNode | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [moveSource, setMoveSource] = useState<NodeRef | null>(null);
  /** 【v55/T02/Q4】多选移动目标集合；非空时逐个移动并汇总，空时走单选 moveSource。 */
  const [moveBatchRefs, setMoveBatchRefs] = useState<NodeRef[]>([]);
  const [movePickerOpen, setMovePickerOpen] = useState(false);
  /** 【v59/T03/P0-4】提交期防重入：多点几次不会叠乘第二轮事务。 */
  const moveSubmittingRef = useRef(false);
  const [folderCheckOpen, setFolderCheckOpen] = useState(false);
  // 【v52/T02】按 ID 勾选卡片与 showIds 局部态已移除；存储键常量保留兼容。
  // 【v52/T04】重复报告全屏页唯一真值（会话态，不持久化）。
  const [reportPageOpen, setReportPageOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('md');
  const [batchSuffixOpen, setBatchSuffixOpen] = useState(false);
  const [batchScope, setBatchScope] = useState<'all' | 'selected'>('all');

  // 【v47/T01】「检查更新」手动入口的结果提示；真实检查由 main.tsx 监听 DOM 事件执行。
  useEffect(() => {
    const onNotice = (): void => {
      pushToast('已检查更新；若界面未变化，请完全关闭应用后重开', 'info');
    };
    window.addEventListener('sdmh:update-notice', onNotice);
    return () => window.removeEventListener('sdmh:update-notice', onNotice);
  }, [pushToast]);

  /** 【v48/T03】切页 / 搜索态 / 多选态变化即关菜单，避免旧页面上下文里的条目被误点。 */
  useEffect(() => {
    setMoreOpen(false);
  }, [state.tab, query, path, multiSelectMode]);

  const handleCheckUpdate = (): void => {
    pushToast('正在检查更新…', 'info');
    window.dispatchEvent(new CustomEvent('sdmh:check-update'));
  };

  /**
   * 【v52/T03】底栏「排序」与 ⋯「排序切换」共用的唯一入口：
   * 一次 dispatch + 可见 toast；文案取 SORT_LABELS 唯一来源。
   */
  const handleToggleSort = (): void => {
    const next = nextSortMode(sort);
    actions.setLibrarySort(next);
    pushToast(`已切换排序：${SORT_LABELS[next]}`, 'info');
  };

  /** 【v52/T02】顶部「清空」仅在打包勾选非 0 时联动清空，避免空勾选噪音（Q8）。 */
  const handleSearchClear = (): void => {
    if (state.selectedPackIds.length > 0) {
      actions.clearPackSelection();
    }
  };

  /* ===== 既有功能入口所需派生数据（与 LocalModLibrary 同口径） ===== */
  const folderTreeUi = state.folderTreeUi ?? DEFAULT_FOLDER_TREE_UI;
  const tree = useMemo(() => buildFolderTree(deferredMods), [deferredMods]);
  const checkedKeys = useMemo(() => new Set(folderTreeUi.checkedFolderKeys ?? []), [folderTreeUi.checkedFolderKeys]);
  const targetLocalIds = useMemo(() => resolveCheckModIds(tree, checkedKeys), [tree, checkedKeys]);
  const folderCheckedModIds = useMemo(() => resolveCheckedModIdSet(tree, checkedKeys), [tree, checkedKeys]);
  const checkedModIds = useMemo(
    () => new Set<string>([...folderCheckedModIds, ...state.selectedPackIds]),
    [folderCheckedModIds, state.selectedPackIds],
  );
  const pinnedModIds = useMemo(() => new Set<string>(state.selectedPackIds), [state.selectedPackIds]);
  const rootNodes = useMemo(
    () => [...tree.roots].sort((a, b) => compareNodesBySort(a, b, sort)),
    [tree.roots, sort],
  );
  const realModCount = useMemo(() => mods.filter(isRealMod).length, [mods]);
  const outdatedCount = useMemo(() => collectOutdatedModIds(deferredMods).length, [deferredMods]);
  const totalSizeBytes = useMemo(
    () => mods.reduce((sum, mod) => sum + (Number(mod.totalSize) || 0), 0),
    [mods],
  );
  const checking = state.checkingIds.length > 0;
  const checkingTotal = checkingTotalRef.current > 0 ? checkingTotalRef.current : Math.max(1, state.checkingIds.length);
  const checkingDone = Math.min(checkingTotal, Math.max(0, checkingTotal - state.checkingIds.length));
  const batchMods = useMemo<LocalMod[]>(
    () => (batchScope === 'selected'
      ? deferredMods.filter((mod) => isRealMod(mod) && state.selectedPackIds.includes(mod.id))
      : deferredMods.filter(isRealMod)),
    [batchScope, deferredMods, state.selectedPackIds],
  );

  const handleBatchSuffix = async (suffix: string): Promise<BatchSuffixSummary> => {
    const summary = batchScope === 'selected'
      ? await actions.appendNameSuffixToSelected(suffix)
      : await actions.appendNameSuffixToAll(suffix);
    pushToast(
      `已更新 ${summary.updated} 个，跳过 ${summary.skipped + summary.failed} 个（其中失败 ${summary.failed} 个）`,
      summary.failed > 0 ? 'info' : 'success',
    );
    return summary;
  };

  const handleToggleFolderCheck = (node: FolderTreeNode): void => {
    const fullyChecked = getFolderCheckStateByModIds(node, folderCheckedModIds) === 'checked';
    actions.setFolderCheck(collectDescendantKeys(node), !fullyChecked);
  };

  const doCheckAll = (): void => {
    checkingTotalRef.current = realModCount;
    void actions.checkUpdates(false);
  };

  const doCheckSelected = (): void => {
    if (checkedKeys.size === 0) {
      setFolderCheckOpen(true);
      return;
    }
    checkingTotalRef.current = targetLocalIds.length;
    void actions.checkUpdates(false, targetLocalIds);
  };

  /* ===== 第五套勾选与 FM 操作（统一门面 node 作用域） ===== */
  const nodeKey = (ref: NodeRef) => fromLegacyKey('node', refToKey(ref));
  const isSelected = (ref: NodeRef): boolean => selection.isSelected(nodeKey(ref));
  // 【v60/BugFix 第2轮/P0-1b】只从「当前可见层」勾选解析操作 ref：
  // 跨导航残留的旧 ref 不进这里，handleMoveSelected 也就无从展开、卷入未勾选内容。
  const selectedRefs = useMemo<NodeRef[]>(
    () => operationKeys
      .map((key) => parseRefKey(key))
      .filter((ref): ref is NodeRef => ref !== null && modById.has(ref.modId)),
    [operationKeys, modById],
  );
  // 【v50/T04】勾选挂载点（nodeId===null）也可复制/剪切，整包语义由数据层处理。
  const copyableItems = selectedRefs
    .map((ref) => ({ modId: ref.modId, nodeId: ref.nodeId }));
  /** 全选 / 反选范围：当前可见列表（虚拟根允许 modId::@root 勾选）。 */
  const visibleKeys = useMemo(() => children.map((node) => fromLegacyKey('node', refToKey(node.ref))), [children]);

  /**
   * 【v54/T04】全选按场景分流，零串台：
   *  - 搜索态：只写第一套 selectedPackIds（actions.setPackSelect），绝不走 selection.*（第五套）；
   *    toast 带数量 + 前 3 个模组名称（Q1）。
   *  - 浏览态：维持原第五套 selection.selectAll(visibleKeys)，逐字不变。
   */
  const handleSelectAll = (): void => {
    if (searchMode) {
      actions.setPackSelect(searchHitIds, true);
      const byId = new Map(mods.map((mod) => [mod.id, mod]));
      const names = searchHitIds
        .map((id) => byId.get(id)?.name ?? '')
        .filter((name) => name.length > 0);
      const shown = names.slice(0, 3).join('、') + (names.length > 3 ? '…' : '');
      pushToast(`已勾选 ${searchHitIds.length} 个模组：${shown}`);
      return;
    }
    selection.selectAll(visibleKeys);
  };

  /**
   * 【v55/T02】全选/清空 toggle 的单一状态来源：搜索态取命中集与第一套的关系，
   * 浏览态取 visibleKeys 与第五套门面的关系（走 selection.isSelected，不手拼 legacy key）。
   */
  const allSelected = searchMode
    ? searchHitIds.length > 0 && searchHitIds.every((id) => state.selectedPackIds.includes(id))
    : visibleKeys.length > 0 && visibleKeys.every((key) => selection.isSelected(key));

  /** 【v55/T02】全选⇄清空镜像切换：清空路径与全选路径同作用域；绝不接 clear('all')。 */
  const handleToggleSelectAll = (): void => {
    if (allSelected) {
      if (searchMode) {
        // 只清搜索命中集，保留命中集外的历史第一套勾选（与 v54「只写命中集」严格对称）。
        actions.setPackSelect(searchHitIds, false);
      } else {
        selection.clear('node');
      }
      return;
    }
    handleSelectAll();
  };

  /**
   * 【v54/T04/Q10】反选同口径分流：搜索态对第一套命中集做差集，浏览态第五套零改。
   */
  const handleInvert = (): void => {
    if (searchMode) {
      const current = new Set(state.selectedPackIds);
      const toRemove = searchHitIds.filter((id) => current.has(id));
      const toAdd = searchHitIds.filter((id) => !current.has(id));
      if (toRemove.length > 0) {
        actions.setPackSelect(toRemove, false);
      }
      if (toAdd.length > 0) {
        actions.setPackSelect(toAdd, true);
      }
      return;
    }
    selection.invert(visibleKeys);
  };

  const handleOpen = async (node: VirtualNode): Promise<void> => {
    if (node.kind === 'dir') {
      // 【v61/T04】真实目录直接下钻，终点 ref 即目标目录 nodeId。
      actions.fmNavigate([...path, node.ref]);
      return;
    }
    const source = node.source;
    if (!source?.data) {
      setPreview({
        modId: node.ref.modId,
        title: node.name,
        isText: false,
        preview: '',
        truncated: false,
        node: source ?? null,
        message: '文件数据不可用，请重新上传该模组后再试。',
      });
      return;
    }
    const blob = source.data;
    try {
      if (MANIFEST_BASENAME.test(node.name)) {
        let initialText = '';
        let readError = '';
        try {
          initialText = await readBlobText(blob);
        } catch {
          readError = READ_FAILURE;
        }
        setManifestEdit({
          modId: node.ref.modId,
          title: node.name,
          nodeId: source.nodeId,
          initialText,
          readError,
        });
        return;
      }
      if (JSON_BASENAME(node.name)) {
        let initialText = '';
        let readError = '';
        try {
          initialText = await readBlobText(blob);
        } catch {
          readError = READ_FAILURE;
        }
        setJsonEdit({
          modId: node.ref.modId,
          title: node.name,
          nodeId: source.nodeId,
          initialText,
          readError,
        });
        return;
      }
      if (isImageFile(node.name, node.mime ?? blob.type)) {
        setImageNode(source);
        return;
      }
      if (!isTextFile(node.name, node.mime ?? blob.type)) {
        setPreview({
          modId: node.ref.modId,
          title: node.name,
          isText: false,
          preview: '',
          truncated: false,
          node: source,
        });
        return;
      }
      let result: TextPreview;
      try {
        result = await textPreview(blob, node.name, node.mime ?? blob.type);
      } catch {
        setPreview({
          modId: node.ref.modId,
          title: node.name,
          isText: true,
          preview: '',
          truncated: false,
          node: source,
          message: READ_FAILURE,
        });
        return;
      }
      setPreview({
        modId: node.ref.modId,
        title: node.name,
        isText: result.isText,
        preview: result.preview,
        truncated: result.truncated,
        node: source,
      });
    } catch {
      setPreview({
        modId: node.ref.modId,
        title: node.name,
        isText: false,
        preview: '',
        truncated: false,
        node: source,
        message: READ_FAILURE,
      });
    }
  };

  const handleDownload = (node: VirtualNode): void => {
    const blob = node.source?.data;
    if (!blob) {
      return;
    }
    void downloadBlobFile(blob, node.name, resolveBlobMime(node.name, node.source?.mime ?? blob.type));
  };

  const handleCompress = (): void => {
    if (destructiveBlocked) {
      handleDisabledHint('压缩');
      return;
    }
    if (selectedRefs.length === 0) {
      pushToast('请先勾选要压缩的文件或文件夹', 'error');
      return;
    }
    void actions.fmCompress(selectedRefs);
  };

  /**
   * 【v55/T02 · v61/T04】底栏批量删除：数据源唯一认第五套 fmSelectedNodeKeys，搜索态第一套不参与。
   * 挂载点整包删、真实节点删节点；二次确认后单事务落库。勾选清理由数据层按 targets.clearedKeys 精确执行
   * （skipped 项保留）；删除后当前真实路径消失则逐级回退。
   */
  const handleDeleteSelected = (): void => {
    if (destructiveBlocked) {
      handleDisabledHint('删除');
      return;
    }
    // 【Q7】搜索态 / 空勾选：可点但提示先勾选，绝不把第一套当删除目标。
    if (selectedKeys.length === 0) {
      pushToast('请先勾选要删除的文件或文件夹', 'info');
      return;
    }
    // 【v60/BugFix 第2轮/P0-1b】勾选全部来自其它目录：直接清理并提示，绝不误删当前不可见内容。
    if (operationKeys.length === 0 && hiddenOperationKeys.length > 0) {
      actions.setFMSelection(hiddenOperationKeys, false);
      pushToast('所选项目不在当前目录，已取消勾选；请回到对应目录重新勾选', 'info');
      return;
    }
    // 【v60/BugFix 第2轮/P0-2】第 4 参数传入可见层白名单，残留 ref 一律判 skipped。
    const targets: DeleteClassification = classifyDeleteTargets(
      operationKeys, mods, null, visibleOperationKeys,
    );
    const total = targets.nodeRefs.length + targets.wholeModIds.length;
    if (total === 0) {
      if (targets.skipped > 0) {
        pushToast(formatSkipDetail(targets.skippedDetails), 'info');
        const stale = staleSelectionKeys(selectedKeys, mods, visibleOperationKeys);
        if (stale.length > 0) {
          actions.setFMSelection(stale, false);
        }
      } else {
        pushToast('请先勾选要删除的文件或文件夹', 'info');
      }
      return;
    }
    const baseMessage = targets.wholeModIds.length > 0
      ? `确定删除选中的 ${total} 项？其中包含 ${targets.wholeModIds.length} 个模组（整个模组及其所有文件将被删除），此操作不可撤销。`
      : `确定删除选中的 ${total} 项？（文件夹将包含其中所有内容）此操作不可撤销。`;
    // 【v60/BugFix 第2轮/P1-1】不可见层残留勾选必须在确认框显式列出（勾选语义逐字保留）。
    if (!window.confirm(`${baseMessage}${formatHiddenConfirm(hiddenOperationKeys)}`)) {
      return;
    }

    /**
     * 【v61/T04】删除后真实路径自愈：模拟删除后的 fileTree，沿真实 nodeId 路径逐级回退
     * 到最近仍存在的祖先；没有归档投影，不再重建索引。
     */
    const healNavigationAfterDelete = (): void => {
      if (path.length === 0) {
        return;
      }
      const removed = new Map<string, Set<string>>();
      for (const ref of targets.nodeRefs) {
        if (ref.nodeId === null) {
          continue;
        }
        const ids = removed.get(ref.modId) ?? new Set<string>();
        ids.add(ref.nodeId);
        removed.set(ref.modId, ids);
      }
      const wholeRemoved = new Set(targets.wholeModIds);
      const nextMods = mods
        .filter((mod) => !wholeRemoved.has(mod.id))
        .map((mod) => {
          const ids = removed.get(mod.id);
          if (!ids || ids.size === 0) {
            return mod;
          }
          let tree = Array.isArray(mod.fileTree) ? mod.fileTree : [];
          for (const nodeId of ids) {
            tree = deleteFSTreeNode(tree, nodeId);
          }
          return { ...mod, fileTree: tree };
        });
      const nextPath = [...path];
      while (nextPath.length > 0 && !findNodeByPath(nextPath, nextMods)) {
        nextPath.pop();
      }
      actions.fmNavigate(nextPath);
    };

    void actions.fmDeleteSelected(targets).then((result) => {
      if (result.ok) {
        healNavigationAfterDelete();
        setPreview(null);
        setImageNode(null);
        if (targets.skipped > 0) {
          pushToast(formatSkipDetail(targets.skippedDetails), 'info');
        }
        pushToast(`已删除 ${result.count} 项`, 'success');
      } else {
        pushToast(result.message, 'error');
      }
    });
  };

  /** 关闭即卸载选择器；提交期防重入复位。 */
  const closeMovePicker = useCallback((): void => {
    setMovePickerOpen(false);
    setMoveSource(null);
    setMoveBatchRefs([]);
    moveSubmittingRef.current = false;
  }, []);

  /**
   * 【v59/T03 / v61/T04】单源走 fmMove，多源走 fmMoveBatch；文案逐字沿用 v58。
   * 目标恒为真实 nodeId，不再有任何归档索引参数。
   */
  const onMovePicked = useCallback(async (
    target: NodeRef,
  ): Promise<void> => {
    if (moveSubmittingRef.current) {
      return;
    }
    moveSubmittingRef.current = true;
    const sources: NodeRef[] = moveBatchRefs.length > 0
      ? moveBatchRefs
      : (moveSource ? [moveSource] : []);
    if (sources.length === 0) {
      closeMovePicker();
      return;
    }
    // Q4：不设硬上限，>50 仅一次提示引导分批，绝不截断。
    if (sources.length > 50) {
      pushToast('本次移动项目较多，建议分批处理', 'info');
    }
    try {
      if (sources.length === 1) {
        const result = await actions.fmMove(sources[0], target);
        if (result.ok) {
          closeMovePicker();
        } else {
          pushToast(result.message, 'error');
        }
        return;
      }
      const result = await actions.fmMoveBatch(sources, target);
      if (result.ok) {
        selection.clear('node');
        pushToast(`已移动 ${result.succeeded.length} 项`, 'success');
      } else {
        for (const failure of result.failed) {
          pushToast(failure.message, 'error');
        }
      }
      closeMovePicker();
    } finally {
      moveSubmittingRef.current = false;
    }
  }, [moveBatchRefs, moveSource, actions, pushToast, selection, closeMovePicker]);

  /**
   * 【v55/T02/Q4 · v58/T02/Q6 · v59/T03】多选移动：合成目录展开为子树真实 ref，真实节点/挂载点原样；
   * 去重后打开一次层级选择器；单选走 fmMove，多选走单事务 fmMoveBatch。
   */
  const handleMoveSelected = (): void => {
    if (destructiveBlocked) {
      handleDisabledHint('移动');
      return;
    }
    if (moveSubmittingRef.current || movePickerOpen) {
      return;
    }
    if (selectedRefs.length === 0) {
      // 【v60/BugFix 第2轮/P0-1b】残留项全在别的目录：清掉并引导，绝不卷入本次移动。
      if (hiddenOperationKeys.length > 0) {
        actions.setFMSelection(hiddenOperationKeys, false);
        pushToast('所选项目不在当前目录，已取消勾选；请回到对应目录重新勾选', 'info');
        return;
      }
      pushToast('请先勾选要移动的文件夹', 'error');
      return;
    }
    // 【v61/T04】真实节点原样进入选择器；只剔除已失效的真实 ref，无跨模组展开。
    const expanded: NodeRef[] = [];
    const seen = new Set<string>();
    for (const ref of selectedRefs) {
      const key = refToKey(ref);
      if (seen.has(key)) {
        continue;
      }
      const mod = modById.get(ref.modId);
      if (!mod || (ref.nodeId !== null && !findNode(Array.isArray(mod.fileTree) ? mod.fileTree : [], ref.nodeId))) {
        continue;
      }
      seen.add(key);
      expanded.push(ref);
    }
    if (expanded.length === 0) {
      const stale = staleSelectionKeys(selectedKeys, mods, visibleOperationKeys);
      pushToast(
        stale.length > 0
          ? '所选项目已失效（可能已被移动或删除），请重新勾选后重试'
          : PARTIAL_DELETE_SKIP_HINT,
        'info',
      );
      if (stale.length > 0) {
        actions.setFMSelection(stale, false);
      }
      return;
    }
    // 单源/多源分流：文案分别由 fmMove 与 onMovePicked 按既有口径产出。
    if (expanded.length === 1) {
      setMoveBatchRefs([]);
      setMoveSource(expanded[0]);
    } else {
      setMoveBatchRefs(expanded);
      setMoveSource(null);
    }
    setMovePickerOpen(true);
  };

  const handleCloseBrowse = (): void => {
    const back = Array.isArray(nav.returnPath) ? nav.returnPath : [];
    actions.fmNavigate(back);
  };

  const handleJump = (index: number): void => {
    // 【v61/T04】面包屑与导航同源，直接切真实路径。
    actions.fmNavigate(index < 0 ? [] : effectivePath.slice(0, index + 1));
  };

  const handleDeepHit = (hit: DeepNodeHit): void => {
    const target = hitToPath(hit, mods);
    if (target) {
      actions.fmNavigate(target);
      // 【v54/T04/Q3】导航即退出搜索态：清空 query，否则搜索态优先会遮住刚定位的目录。
      // returnPath / handleCloseBrowse 语义零改（清的是 query，不碰 path）。
      actions.setLibraryQuery('');
    }
  };

  /* ===== v47：导航 / 手势 / 菜单 / 多选会话态 ===== */
  const navigateUp = (): void => {
    if (browsing) {
      actions.fmNavigate(path.slice(0, -1));
    }
  };

  const childByKey = useMemo(() => {
    const map = new Map<string, VirtualNode>();
    for (const node of children) {
      map.set(refToKey(node.ref), node);
    }
    return map;
  }, [children]);

  // 【v57/BugFix】长按菜单已移除：gestureEnabled 只受浏览/多选/搜索/导入态约束。
  const gestureEnabled = browsing && !multiSelectMode && !searchMode && !importOpen;

  const { listHandlers, shouldSuppressClick } = useFMGesture({
    enabled: gestureEnabled,
    // 【v58/T04】右滑返回接线已删；返回只走 FMNavBar onBack(navigateUp) 与面包屑 onJump。
    // 长按 no-op / click suppress / isRowRemoveSwipe 防误开状态机逐字保留（仍在工作）。
    onLongPress: () => undefined,
    nodeByKey: (key) => childByKey.get(key),
  });

  /**
   * 【v48/P2-2】FMNodeRow 四个回调稳定化：按行 key 缓存一次，后续 render 复用同一引用，
   * 让 memo(FMNodeRow) 的浅比较真正命中（未变化的行不再重渲染，消除大列表卡顿）。
   * 依赖走 ref 转发，回调内读到的始终是最新 state/action，无闭包陷阱。
   */
  const rowCallbacksRef = useRef<Map<string, FMNodeRowCallbacks>>(new Map());
  // 【v58/T05 序4】children 变化时清理已离开列表的回调 key，杜绝 Map 只增不删；
  // 仍可见的 key 保留原引用，memo(FMNodeRow) 浅比较继续命中（v48 稳定性测试零改通过）。
  const rowChildrenRef = useRef<VirtualNode[]>(children);
  if (rowChildrenRef.current !== children) {
    rowChildrenRef.current = children;
    const visibleKeySet = new Set(children.map((node) => refToKey(node.ref)));
    for (const key of Array.from(rowCallbacksRef.current.keys())) {
      if (!visibleKeySet.has(key)) {
        rowCallbacksRef.current.delete(key);
      }
    }
  }
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const suppressClickRef = useRef(shouldSuppressClick);
  suppressClickRef.current = shouldSuppressClick;
  const handleOpenRef = useRef(handleOpen);
  handleOpenRef.current = handleOpen;
  const childByKeyRef = useRef(childByKey);
  childByKeyRef.current = childByKey;

  const getRowCallbacks = (node: VirtualNode): FMNodeRowCallbacks => {
    const key = refToKey(node.ref);
    const cached = rowCallbacksRef.current.get(key);
    if (cached) {
      return cached;
    }
    const callbacks: FMNodeRowCallbacks = {
      onToggleSelect: (selected: boolean): void => {
        selectionRef.current.toggle(fromLegacyKey('node', key), selected);
      },
      onOpen: (): void => {
        if (suppressClickRef.current()) {
          return;
        }
        // 用当前 key 反查最新节点，避免缓存回调捕获到过期的 node（重命名 / 数据刷新）。
        void handleOpenRef.current(childByKeyRef.current.get(key) ?? node);
      },
      // 【v57/BugFix】长按 / 右键不再弹菜单：保留 prop 兼容，派发 no-op。
      onLongPress: (): void => undefined,
      onInfo: (): void => undefined,
    };
    rowCallbacksRef.current.set(key, callbacks);
    return callbacks;
  };

  const handleDisabledHint = (label: string): void => {
    // 【v67/T04】坏态下破坏性操作统一提示恢复原因，绝不静默点不动。
    if (destructiveBlocked && DESTRUCTIVE_LABELS.has(label)) {
      pushToast('文件树待恢复，编辑/移动/删除/打包/重命名已暂停，避免污染安全快照', 'info');
      return;
    }
    pushToast(DISABLED_HINTS[label] ?? `${label} 暂不可用`, 'info');
  };

  const handleAddFile = (): void => {
    if (destructiveBlocked) {
      handleDisabledHint('添加文件');
      return;
    }
    fileInput.current?.click();
  };

  const handleAddFolder = (): void => {
    if (destructiveBlocked) {
      handleDisabledHint('新建文件夹');
      return;
    }
    const name = window.prompt('新文件夹名称');
    if (name && name.trim().length > 0) {
      actions.addFolderIntoNode(currentTargetRef.modId, currentTargetRef.nodeId, name.trim());
    }
  };

  /**
   * 【v66】多选底栏重命名：只改文件树节点 name，单节点操作。
   * 入口由 v58 删除的长按菜单 handleRename 恢复为多选底栏格；不动卡片名 / displayName /
   * manifest 的 Name/name 与 updateKeys / nexusModIds 等检测字段。
   */
  const handleRenameSelected = (): void => {
    if (destructiveBlocked) {
      handleDisabledHint('重命名');
      return;
    }
    if (selectedRefs.length === 0) {
      pushToast('请先勾选要重命名的文件或文件夹', 'info');
      return;
    }
    if (selectedRefs.length > 1) {
      pushToast('一次只能重命名一个文件或文件夹', 'info');
      return;
    }
    const ref = selectedRefs[0];
    // 挂载点哨兵 nodeId=null 对应整包模组，不是树节点，拒绝改名。
    if (typeof ref.nodeId !== 'string' || ref.nodeId.length === 0) {
      pushToast('该目录不可重命名', 'info');
      return;
    }
    // 【v64】真实树只在 FsRoot（索引 fileTree 恒空）：FsRoot 模式下 ref.modId 恒为 FS_ROOT_ID；
    // 历史 ref 若仍带旧索引 id，按 nodeId 在唯一真实树里回查并改用 FsRoot.id，避免写入空树静默失败。
    const fsRoot = getFsRoot(mods);
    const inFsRoot = fsRoot && Array.isArray(fsRoot.fileTree)
      ? findNode(fsRoot.fileTree, ref.nodeId)
      : null;
    const owner = inFsRoot ? fsRoot : modById.get(ref.modId);
    const tree = owner && Array.isArray(owner.fileTree) ? owner.fileTree : [];
    const node = findNode(tree, ref.nodeId);
    if (!owner || !node) {
      pushToast('所选项目已失效，请重新勾选后重试', 'info');
      return;
    }
    const input = window.prompt('重命名', node.name);
    if (input === null) {
      return;
    }
    const nextName = input.trim();
    if (nextName.length === 0) {
      pushToast('名称不能为空，已取消重命名', 'info');
      return;
    }
    // 显式拒绝 zip 路径分隔符：底层 safeNodeName 会静默剔除，用户应看到拒绝原因。
    if (/[\\/]/.test(nextName)) {
      pushToast('名称不能包含 / 或 \\ 字符', 'info');
      return;
    }
    if (nextName === node.name) {
      return;
    }
    // 同父目录下同名冲突校验；findNodeIdPath 倒数第二段即父 nodeId，[] 为树根层。
    const idPath = findNodeIdPath(tree, ref.nodeId);
    const parentId = idPath.length > 1 ? idPath[idPath.length - 2] : null;
    const siblings = parentId !== null ? (findNode(tree, parentId)?.children ?? []) : tree;
    // 与 virtualFS.uniqueName 同源：原样字符串精确比较（区分大小写），排除自身。
    if (siblings.some((sibling) => sibling.nodeId !== ref.nodeId && sibling.name === nextName)) {
      pushToast('该目录下已存在同名文件或文件夹', 'info');
      return;
    }
    actions.renameNode(owner.id, ref.nodeId, nextName);
    pushToast(`已重命名为「${nextName}」`, 'success');
  };

  // 【v58/T01 → v66】长按菜单连同只被它引用的 openMovePicker / handleDelete 已整体删除；
  // handleRename 已恢复为上面的多选底栏入口；actions.fmCopy/fmCut/fmPaste/deleteNode 数据层能力原样保留，
  // 预览弹窗的 handleDownload 仍在使用（逐字不动）。

  const renderNode = (node: VirtualNode): ReactElement => {
    // 【v48/P2-2】同一 key 恒定复用回调引用，memo(FMNodeRow) 浅比较才能命中。
    const callbacks = getRowCallbacks(node);
    return (
      <FMNodeRow
        key={refToKey(node.ref)}
        node={node}
        selected={isSelected(node.ref)}
        multiSelectMode={multiSelectMode}
        onToggleSelect={callbacks.onToggleSelect}
        onOpen={callbacks.onOpen}
        onLongPress={callbacks.onLongPress}
        onInfo={callbacks.onInfo}
      />
    );
  };

  const currentName = crumbNames.length > 0 ? crumbNames[crumbNames.length - 1] : '全部文件';
  const parentName = crumbNames.length > 1 ? crumbNames[crumbNames.length - 2] : '全部文件';
  const clipboardCount = Array.isArray(clipboard?.items) ? clipboard?.items.length ?? 0 : 0;

  return (
    <div className="fm-page" aria-label="文件管理器">
      <FMNavBar
        crumbNames={crumbNames}
        currentName={currentName}
        parentName={parentName}
        canGoUp={browsing}
        editActive={multiSelectMode}
        onBack={navigateUp}
        onToggleEdit={() => {
          if (multiSelectMode) {
            selection.exit('node');
          } else {
            selection.enter('node');
          }
        }}
        onMore={() => setMoreOpen((value) => !value)}
        moreOpen={moreOpen}
        moreButtonRef={moreBtnRef}
      />

      {/* 【v48/T02】唯一「更多操作」面板：文件操作组 + 旧菜单全部条目同处一个 Portal。 */}
      <FMMoreMenu
        triggerMode="external"
        open={moreOpen}
        onOpenChange={setMoreOpen}
        anchorRef={moreBtnRef}
        sort={sort}
        exportFormat={exportFormat}
        onToggleSort={handleToggleSort}
        onExportFormatChange={setExportFormat}
        onExport={(format) => actions.exportLibrary(format)}
        onClear={() => actions.clearLocalLibrary()}
        onBatchAppendSuffix={() => { setBatchScope('all'); setBatchSuffixOpen(true); }}
        batchSuffixDisabled={mods.length === 0 || destructiveBlocked}
        onBatchAppendSuffixSelected={() => { setBatchScope('selected'); setBatchSuffixOpen(true); }}
        selectedCount={state.selectedPackIds.length}
        selectedSuffixDisabled={mods.length === 0 || state.selectedPackIds.length === 0 || destructiveBlocked}
        onCopyOutdatedIds={() => void actions.copyOutdatedIds()}
        outdatedCount={outdatedCount}
        dedupeEntries={state.dedupeLog ?? []}
        onClearDedupe={actions.clearDedupeLog}
        onOpenReportPage={() => setReportPageOpen(true)}
        onCheckAll={doCheckAll}
        onCheckSelected={doCheckSelected}
        checkedFolderCount={checkedKeys.size}
        checkAllBusy={checking}
        checkAllSubtitle={checking ? `检测中 ${checkingDone}/${checkingTotal}` : undefined}
        onCheckUpdate={handleCheckUpdate}
        onCloseBrowse={handleCloseBrowse}
        canCloseBrowse={browsing}
        onAddFile={handleAddFile}
        onAddFolder={handleAddFolder}
        canAddIntoNode={browsing && currentModId.length > 0 && canEditHere && !destructiveBlocked}
        onClearSelection={() => selection.clear('node')}
        canClearSelection={selectedKeys.length > 0}
        onClearAllSelection={() => selection.clear('all')}
        canClearAllSelection={unifiedCount > 0}
        selectionCount={unifiedCount}
        updateCount={updateCount}
      />

      <div className="fm-body">
        <FMSearchBar
          value={query}
          onChange={(value) => actions.setLibraryQuery(value)}
          expanded={searchExpanded}
          onToggle={() => setSearchExpanded((value) => !value)}
          onClear={handleSearchClear}
        />

        {/* 【v67/T04】坏态恢复横幅：绝不谎报空库；重试 / 回退 / 重传入口常驻，成功后自动消失。 */}
        {destructiveBlocked && (
          <div className="app-card mt-2 p-3" role="alert" aria-label="文件树恢复提示">
            <p className="text-xs font-semibold text-[var(--app-text)]">
              {health.needsReimport ? '文件内容需重新上传原 zip' : '文件树待恢复'}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--app-muted)]">
              {health.needsReimport
                ? NEEDS_REIMPORT_NOTE
                : `检测到 ${health.dataRecordCount} 条本地记录（共 ${formatFileSize(totalSizeBytes / 1024)}），正在恢复文件树；期间编辑/移动/删除/打包/重命名已暂停以避免污染安全快照。`}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="tap-target rounded-lg border px-3 py-1 text-xs text-[var(--app-text)]"
                onClick={() => void actions.hydrateLibrary()}
              >
                重试恢复
              </button>
              {health.canRollback && (
                <button
                  type="button"
                  className="tap-target rounded-lg border px-3 py-1 text-xs text-[var(--app-text)]"
                  onClick={() => void actions.rollbackLibraryHeal()}
                >
                  从安全快照回退
                </button>
              )}
              <button
                type="button"
                className="tap-target rounded-lg border px-3 py-1 text-xs text-[var(--app-text)]"
                onClick={() => setImportOpen(true)}
              >
                重新上传原 zip
              </button>
            </div>
          </div>
        )}

        {/* 【v52/T02】按 ID 勾选卡片已停止渲染；IdAutoSelect 文件与 action 保留为兼容壳。 */}

        <ProgressBar progress={state.packProgress} />

        {/* 【v47/T03】解析失败报告顶层常驻：关导入模态后仍可见，且仅一份。 */}
        {Array.isArray(state.lastParseIssues) && state.lastParseIssues.length > 0 && (
          <div className="mt-2" aria-label="解析失败报告常驻区">
            <ParseIssuesPanel issues={state.lastParseIssues} onClose={actions.clearParseIssues} />
          </div>
        )}
        {/* 【v54/T04】重复报告常驻卡已移除；唯一入口为 ⋯ 菜单 onOpenReportPage。
            DedupeReportPanel.tsx 保留零改兼容壳，供旧测试直接挂载。 */}

        {/* 隐藏 file input：由「更多操作 → 添加文件」唤起，沿用既有 pickFilesIntoNode。 */}
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          aria-label="选择要添加的文件"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length > 0 && currentModId && canEditHere && !destructiveBlocked) {
              void actions.pickFilesIntoNode(currentTargetRef.modId, currentTargetRef.nodeId, files).catch(() => undefined);
            }
            event.target.value = '';
          }}
        />

        {/* 【v54/T04/Q2】搜索态优先：去 browsing 门控，任意层级输入关键词即出结果。 */}
        {searchMode && (
          <>
            <LibrarySearch
              embedded
              sort={sort}
              onGoPack={onGoPack}
              onOpenMod={(id) => {
                // 【v64/T04】索引记录按 treeRootId 直接落到真实分类树节点；无索引时兼容旧挂载点。
                const fsRoot = getFsRoot(mods);
                const target = mods.find((mod) => mod.id === id);
                const nodeId = fsRoot && target?.treeRootId ? target.treeRootId : null;
                actions.fmNavigate(
                  nodeId ? [{ modId: FS_ROOT_ID, nodeId }] : [{ modId: id, nodeId: null }],
                );
                actions.setLibraryQuery('');
              }}
            />
            {deepHits.length > 0 && (
              <section className="app-card p-4" aria-label="深度命中">
                <h3 className="text-sm font-semibold text-[var(--app-text)]">文件与文件夹命中</h3>
                <p className="mt-1 text-[11px] text-[var(--app-muted)]">
                  {deepHits.length > 30 ? '命中较多，仅显示前 30 条，请收窄关键词。' : `${deepHits.length} 处命中（仅定位，不参与打包勾选）`}
                </p>
                <ul className="mt-2 space-y-1">
                  {deepHits.slice(0, 30).map((hit) => (
                    <li key={`${hit.modId}:${hit.nodeId}`}>
                      <button
                        type="button"
                        className="tap-target flex w-full min-w-0 flex-col items-start rounded-lg px-2 py-1 text-left"
                        onClick={() => handleDeepHit(hit)}
                        aria-label={`定位到 ${hit.name}`}
                      >
                        <span className="w-full truncate text-xs text-[var(--app-text)]">{hit.name}</span>
                        <span className="w-full truncate text-[11px] text-[var(--app-muted)]">{hit.path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {/* 【v54/T04/Q2】搜索态隐藏浏览列表，结果独占；清空 query 即回原目录（path 不变）。 */}
        {!searchMode ? (
          // 【v54/T02】touch 监听从 ul 提升到 section；【v58/T04】右滑分支已删，
          // 长按/行内左滑防误开仍靠 [data-fm-key] 命中行内节点，不受影响。
          <section className="fm-list-section" aria-label="文件列表" {...listHandlers}>
            {browsing && <Breadcrumb path={path} names={crumbNames} onJump={handleJump} />}

            {children.length === 0 ? (
              health.hasRealData ? (
                // 【v67/T04】有真实记录却列不出节点时绝不显示「本地模组库还是空的」。
                <div className="mt-3 app-card p-3" role="status">
                  <p className="text-xs font-semibold text-[var(--app-text)]">
                    {browsing ? '此文件夹暂无可显示内容' : '检测到本地记录，文件树待恢复'}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--app-muted)]">
                    共 {health.dataRecordCount} 条记录、{formatFileSize(totalSizeBytes / 1024)}；当前为只读占位视图，恢复完成或重新上传原 zip 后自动解禁。
                  </p>
                </div>
              ) : (
                <div className="mt-3">
                  <EmptyState
                    title={browsing ? '此文件夹为空' : '本地模组库还是空的'}
                    description={browsing ? '用「更多操作」添加文件或新建文件夹。' : '上传 Mods 文件夹打包的 zip 开始管理。模组文件已保存在本机浏览器（IndexedDB），刷新后仍在。'}
                    illustration={false}
                  />
                </div>
              )
            ) : (
              <ul className="fm-node-list mt-2">
                {children.map(renderNode)}
              </ul>
            )}

            <p className="fm-list-hint mt-3 text-[11px] leading-relaxed text-[var(--app-muted)]">
              此处的增删改名即打包源，所见即所得；修改会自动保存到本机浏览器。
            </p>
          </section>
        ) : null}

        {/* 【v48/T03】旧 fm-more-anchor 横条整段删除；入口统一到右上角 ⋯。 */}

        {/* 模组库统计（原文件管理标题信息，文案保留）。 */}
        <p className="fm-summary mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
          共 {mods.length} 个模组与文件夹 · {formatFileSize(totalSizeBytes / 1024)}
          {selectedRefs.length > 0 ? ` · 已选 ${selectedRefs.length} 项` : ''}
          {unifiedCount > 0 ? ` · 全部勾选 ${unifiedCount} 项` : ''}
          {updateCount > 0 ? ` · 待更新 ${updateCount}` : ''}
        </p>
      </div>

      {/* 【v52/T04】唯一全屏记事本实例：常驻卡与 ⋯ 菜单两入口共用同一开关。 */}
      {reportPageOpen && (
        <DedupeReportPage
          entries={state.dedupeLog ?? []}
          onClose={() => setReportPageOpen(false)}
          onClearDedupe={actions.clearDedupeLog}
        />
      )}

      {/* ===== 复用既有弹窗：唯一写入口 writeManifest / writeTextFile ===== */}
      {manifestEdit && (
        <ManifestEditDialog
          title={manifestEdit.title}
          nodeId={manifestEdit.nodeId}
          initialText={manifestEdit.initialText}
          readError={manifestEdit.readError}
          onCancel={() => setManifestEdit(null)}
          onSave={(nodeId, text) => actions.writeManifest(manifestEdit.modId, nodeId, text)}
        />
      )}
      {jsonEdit && (
        <JsonEditDialog
          title={jsonEdit.title}
          nodeId={jsonEdit.nodeId}
          initialText={jsonEdit.initialText}
          readError={jsonEdit.readError}
          onCancel={() => setJsonEdit(null)}
          onSave={(nodeId, text) => actions.writeTextFile(jsonEdit.modId, nodeId, text)}
        />
      )}
      {imageNode && (
        <ImagePreviewDialog
          title={imageNode.name}
          node={imageNode}
          onClose={() => setImageNode(null)}
          onDownload={(node) => void downloadBlobFile(node.data ?? new Blob(), node.name, resolveBlobMime(node.name, node.mime))}
          onDelete={() => {
            const modId = preview?.modId ?? currentModId;
            if (window.confirm(`确定删除 ${imageNode.name} ？此操作不可撤销。`)) {
              actions.deleteNode(modId, imageNode.nodeId);
              setImageNode(null);
            }
          }}
        />
      )}
      {preview && (
        <Portal>
          <div className="modal-mask" role="dialog" aria-modal="true" aria-label={`预览 ${preview.title}`}>
            <div className="app-card w-full max-w-md p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--app-text)]">{preview.title}</h3>
                <button type="button" className="secondary-btn text-xs" onClick={() => setPreview(null)}>关闭</button>
              </div>
              {preview.message && (
                <p className="mt-2 break-words text-[11px] text-[var(--app-error, #dc2626)]" role="alert">{preview.message}</p>
              )}
              {preview.isText ? (
                <>
                  <pre className="modal-scroll mt-3 whitespace-pre-wrap break-all rounded-xl px-3 py-2 text-[11px] leading-relaxed text-[var(--app-text)]">{preview.preview}</pre>
                  {preview.truncated && (
                    <p className="mt-2 text-[11px] text-[var(--app-muted)]">内容较长，仅显示前 2000 字符（只读预览）。</p>
                  )}
                </>
              ) : (
                <>
                  <p className="mt-3 text-xs leading-relaxed text-[var(--app-muted)]">二进制文件，不提供在线编辑。可下载到本地或删除。</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" className="primary-btn flex-1 text-xs" onClick={() => preview.node && handleDownload({ ref: { modId: preview.modId, nodeId: preview.node.nodeId }, name: preview.title, kind: 'file', isMountPoint: false, size: preview.node.size, mime: preview.node.mime, source: preview.node })}>下载</button>
                    <button type="button" className="secondary-btn flex-1 text-xs" onClick={() => {
                      if (preview.node && window.confirm(`确定删除 ${preview.title} ？此操作不可撤销。`)) {
                        actions.deleteNode(preview.modId, preview.node.nodeId);
                        setPreview(null);
                      }
                    }}>删除</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </Portal>
      )}

      {/* 【v59/T03/P0】层级移动目标选择器：只列当前层；单源 fmMove / 多源 fmMoveBatch；防重入 */}
      {movePickerOpen && (moveSource || moveBatchRefs.length > 0) && (
        <MoveTargetTree
          sources={moveBatchRefs.length > 0 ? moveBatchRefs : (moveSource ? [moveSource] : [])}
          mods={mods}
          sort={sort}
          onConfirm={onMovePicked}
          onCancel={closeMovePicker}
        />
      )}

      {/* 文件夹勾选面板：检测范围口径与 LocalModLibrary 完全一致 */}
      {folderCheckOpen && (
        <section className="app-card p-4" aria-label="检测范围">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--app-text)]">选择检测范围</h3>
            <button type="button" className="secondary-btn text-xs" onClick={() => setFolderCheckOpen(false)}>关闭</button>
          </div>
          <ul className="mt-3 space-y-3">
            {rootNodes.map((node) => (
              <FolderTreeNodeRow
                key={node.key}
                node={node}
                depth={0}
                sort={sort}
                checkedKeys={checkedKeys}
                checkedModIds={checkedModIds}
                pinnedModIds={pinnedModIds}
                expandMode={folderTreeUi.expandMode}
                expandedOverrides={folderTreeUi.expandedOverrides}
                onToggleCheck={handleToggleFolderCheck}
                onToggleExpand={(key) => actions.toggleFolderExpand(key)}
              />
            ))}
            {tree.ungrouped.subtreeModIds.length > 0 && (
              <FolderTreeNodeRow
                node={tree.ungrouped}
                depth={0}
                sort={sort}
                checkedKeys={checkedKeys}
                checkedModIds={checkedModIds}
                pinnedModIds={pinnedModIds}
                expandMode={folderTreeUi.expandMode}
                expandedOverrides={folderTreeUi.expandedOverrides}
                onToggleCheck={handleToggleFolderCheck}
                onToggleExpand={(key) => actions.toggleFolderExpand(key)}
              />
            )}
          </ul>
          <button
            type="button"
            className="primary-btn mt-3 w-full text-xs"
            onClick={() => {
              if (targetLocalIds.length === 0) {
                pushToast('请先勾选文件夹', 'error');
                return;
              }
              checkingTotalRef.current = targetLocalIds.length;
              void actions.checkUpdates(false, targetLocalIds);
              setFolderCheckOpen(false);
            }}
          >
            检测所选（{checkedKeys.size}）
          </button>
        </section>
      )}

      {batchSuffixOpen && (
        <BatchSuffixDialog
          mods={batchMods}
          total={batchMods.length}
          scope={batchScope}
          sampleName={batchMods.length > 0 ? String(batchMods[0].name ?? '').trim() : ''}
          onCancel={() => setBatchSuffixOpen(false)}
          onConfirm={handleBatchSuffix}
        />
      )}

      {/* 导入模态：UploadZone 在模态内，报告面板在顶层常驻（无双份）。 */}
      <FMImportDialog open={importOpen} onClose={() => setImportOpen(false)} />

      {/* 【v57/BugFix】长按 / 右键节点操作菜单已整体移除，无浮层、无遮罩。 */}

      {/* Filza 图标任务栏：sticky 于全局 TabBar 之上，仅工作区渲染。 */}
      <FMTaskBar
        clipboardCount={clipboardCount}
        multiSelectMode={multiSelectMode}
        // 【v67/T04】坏态下粘贴/压缩/删除/移动/重命名统一禁用，走 onDisabledHint 提示。
        canPaste={browsing && clipboardCount > 0 && canEditHere && !destructiveBlocked}
        canCompress={!destructiveBlocked && selectedRefs.length > 0}
        // 【v55/T02】两栏删除入口：空勾选仍可点（点击提示先勾选），绝不读第一套。
        canDelete={!destructiveBlocked && selectedKeys.length > 0}
        onDelete={handleDeleteSelected}
        // 【v55/T02】全选⇄清空 toggle 单一状态来源；空集合仍可点走 disabledHint。
        allSelected={allSelected}
        canToggleSelectAll={searchMode ? searchHitIds.length > 0 : visibleKeys.length > 0}
        onToggleSelectAll={handleToggleSelectAll}
        onSelect={() => {
          if (multiSelectMode) {
            selection.exit('node');
          } else {
            selection.enter('node');
          }
        }}
        onSort={handleToggleSort}
        onSearch={() => setSearchExpanded(true)}
        onUpload={() => setImportOpen(true)}
        onPack={onGoPack}
        // 【v58/T01】handlePaste 随 FMClipboardBar 删除；onPaste 仅作为弃用壳保留兼容。
        onPaste={() => undefined}
        onCompress={handleCompress}
        onSelectAll={handleSelectAll}
        onInvert={handleInvert}
        onCopy={() => actions.fmCopy(copyableItems)}
        onCut={() => actions.fmCut(copyableItems)}
        // 【v55/T02/Q4】多选移动逐个执行并汇总；不再只取首个。
        onMove={handleMoveSelected}
        // 【v66】重命名格固定可点：校验与拒绝提示集中在 handleRenameSelected，0 项也走同一口径。
        onRename={handleRenameSelected}
        canRename={!destructiveBlocked}
        onClear={() => selection.clear('node')}
        onDone={() => selection.exit('node')}
        canCopy={selectedRefs.length > 0}
        canMove={!destructiveBlocked && selectedRefs.length > 0}
        onDisabledHint={handleDisabledHint}
      />
    </div>
  );
}
