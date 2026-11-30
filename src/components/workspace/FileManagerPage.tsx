/**
 * 【v46】Filza 式应用内文件管理器主页面。
 * 布局：StatusBar（全局不动）→ FMNavBar（第二行 sticky）→ 文件列表（干净行 + 左滑返回 +
 * 长按/ⓘ 菜单）→ FMTaskBar（页面内 sticky，位于全局 TabBar 之上）。
 * 数据层零改动：虚拟根树、8 个 FM action、saveMods、packTreeToZip 全部复用；
 * 点击分派与 7 项操作文案逐字保留；五套勾选严格隔离——FM 只写 fmSelectedNodeKeys。
 */
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { APP_CONFIG } from '../../config';
import { useApp } from '../../hooks/useAppState';
import useFMGesture from '../../hooks/useFMGesture';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useRestoreScroll } from '../../hooks/useRestoreScroll';
import { useToast } from '../../hooks/useToast';
import type { ExportFormat } from '../../services/exportService';
import type {
  BatchSuffixSummary,
  DeepNodeHit,
  FMPath,
  FSTreeNode,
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
  isImageFile,
  isTextFile,
  readBlobText,
  textPreview,
  type TextPreview,
} from '../../utils/fsTree';
import {
  findDeepNodeHits,
  parseIdListQuery,
} from '../../utils/librarySearch';
import { compareNodesBySort, nextSortMode } from '../../utils/librarySort';
import { collectOutdatedModIds } from '../../utils/outdatedMods';
import {
  listVirtualChildren,
  mountPointName,
  parseRefKey,
  pathDisplayNames,
  refToKey,
} from '../../utils/virtualFS';
import EmptyState from '../ui/EmptyState';
import Portal from '../ui/Portal';
import BatchSuffixDialog from './BatchSuffixDialog';
import Breadcrumb from './Breadcrumb';
import FMClipboardBar from './FMClipboardBar';
import FMNavBar from './FMNavBar';
import FMNodeMenu from './FMNodeMenu';
import FMNodeRow from './FMNodeRow';
import FMSearchBar from './FMSearchBar';
import FMTaskBar from './FMTaskBar';
import FMMoreMenu from './FMMoreMenu';
import FolderTreeNodeRow from './FolderTreeNodeRow';
import IdAutoSelect from './IdAutoSelect';
import ImagePreviewDialog from './ImagePreviewDialog';
import JsonEditDialog from './JsonEditDialog';
import LibrarySearch from './LibrarySearch';
import ManifestEditDialog from './ManifestEditDialog';
import ProgressBar from './ProgressBar';
import UploadZone from './UploadZone';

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

const MANIFEST_BASENAME = /^manifest\.json$/i;
const JSON_BASENAME = (name: string): boolean => name.toLowerCase().endsWith('.json');
const READ_FAILURE = '文件内容读取失败，请稍后重试或重新上传该模组';
const DEFAULT_FOLDER_TREE_UI = {
  checkedFolderKeys: [] as string[],
  expandMode: 'default' as const,
  expandedOverrides: {} as Record<string, boolean>,
};

/** 深度命中 → 可下钻的虚拟路径；文件命中定位到其父目录，不改任何勾选。 */
function hitToPath(hit: DeepNodeHit, mods: LocalMod[]): FMPath | null {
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

/** 全部可移动目标（挂载点 + 各级目录），供移动目标选择器使用。 */
function collectMoveTargets(mods: LocalMod[]): Array<{ ref: NodeRef; label: string }> {
  const targets: Array<{ ref: NodeRef; label: string }> = [];
  for (const mod of mods) {
    targets.push({ ref: { modId: mod.id, nodeId: null }, label: mountPointName(mod) });
    const walk = (nodes: FSTreeNode[], prefix: string): void => {
      for (const node of nodes) {
        if (!node || node.kind !== 'dir') {
          continue;
        }
        const label = prefix.length > 0 ? `${prefix}/${node.name}` : node.name;
        targets.push({ ref: { modId: mod.id, nodeId: node.nodeId }, label });
        walk(Array.isArray(node.children) ? node.children : [], label);
      }
    };
    walk(Array.isArray(mod.fileTree) ? mod.fileTree : [], '');
  }
  return targets;
}

/**
 * 工作区唯一页面：浏览 / 搜索 / 操作共用一处任务栏与第五套勾选。
 */
export default function FileManagerPage({ onGoPack }: FileManagerPageProps) {
  const { state, actions } = useApp();
  const { pushToast } = useToast();
  const mods: LocalMod[] = Array.isArray(state.localMods) ? state.localMods : [];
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
  const children = useMemo(() => listVirtualChildren(path, mods), [path, mods]);
  const crumbNames = useMemo(() => pathDisplayNames(path, mods), [path, mods]);
  const currentModId = path.length > 0 ? path[0].modId : '';
  const parentId: string | null = path.length > 0 ? path[path.length - 1].nodeId : null;
  const moveTargets = useMemo(() => collectMoveTargets(mods), [mods]);

  // 【v46】UI 会话态：刷新即失，不进 WorkspaceState，不碰五套勾选。
  const [menuNode, setMenuNode] = useState<VirtualNode | null>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);

  // 【v45】浏览位置与搜索位置各自独立；关闭浏览 / 退出搜索时各自恢复。
  useRestoreScroll(typeof nav.scrollY === 'number' ? nav.scrollY : 0, !browsing && !searchMode, () => undefined);
  useRestoreScroll(
    typeof state.librarySearchScrollY === 'number' ? state.librarySearchScrollY : 0,
    searchMode && !browsing,
    () => actions.setSearchScrollY(0),
  );

  const fileInput = useRef<HTMLInputElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const checkingTotalRef = useRef(0);
  const [manifestEdit, setManifestEdit] = useState<EditState | null>(null);
  const [jsonEdit, setJsonEdit] = useState<EditState | null>(null);
  const [imageNode, setImageNode] = useState<FSTreeNode | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [moveSource, setMoveSource] = useState<NodeRef | null>(null);
  const [movePickerOpen, setMovePickerOpen] = useState(false);
  // 【v45兼容】上传区默认展开：解析失败面板须在上传后立即可见（v16 契约）；
  // 任务栏「上传」按钮仍可切换折叠，Filza 入口不丢。
  const [uploadOpen, setUploadOpen] = useState(true);
  const [folderCheckOpen, setFolderCheckOpen] = useState(false);
  const [showIds, setShowIds] = useLocalStorage<boolean>(APP_CONFIG.storageKeys.showIds, false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('md');
  const [batchSuffixOpen, setBatchSuffixOpen] = useState(false);
  const [batchScope, setBatchScope] = useState<'all' | 'selected'>('all');

  /* ===== 既有功能入口所需派生数据（与 LocalModLibrary 同口径） ===== */
  const sort = state.librarySort ?? 'name';
  const folderTreeUi = state.folderTreeUi ?? DEFAULT_FOLDER_TREE_UI;
  const tree = useMemo(() => buildFolderTree(mods), [mods]);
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
  const realModCount = mods.filter(isRealMod).length;
  const checking = state.checkingIds.length > 0;
  const checkingTotal = checkingTotalRef.current > 0 ? checkingTotalRef.current : Math.max(1, state.checkingIds.length);
  const checkingDone = Math.min(checkingTotal, Math.max(0, checkingTotal - state.checkingIds.length));
  const batchMods = useMemo<LocalMod[]>(
    () => (batchScope === 'selected'
      ? mods.filter((mod) => isRealMod(mod) && state.selectedPackIds.includes(mod.id))
      : mods.filter(isRealMod)),
    [batchScope, mods, state.selectedPackIds],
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

  /* ===== 第五套勾选与 FM 操作 ===== */
  const isSelected = (ref: NodeRef): boolean => selectedKeys.includes(refToKey(ref));
  const selectedRefs = selectedKeys
    .map((key) => parseRefKey(key))
    .filter((ref): ref is NodeRef => ref !== null && mods.some((mod) => mod.id === ref.modId));
  const copyableItems = selectedRefs
    .filter((ref) => ref.nodeId !== null)
    .map((ref) => ({ modId: ref.modId, nodeId: ref.nodeId as string }));

  const handleOpen = async (node: VirtualNode): Promise<void> => {
    if (node.kind === 'dir') {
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

  const handleRename = (node: VirtualNode): void => {
    const name = window.prompt(`重命名 ${node.name}`, node.name);
    if (name && name.trim().length > 0 && name.trim() !== node.name && node.ref.nodeId !== null) {
      actions.renameNode(node.ref.modId, node.ref.nodeId, name.trim());
    }
  };

  const handleDelete = (node: VirtualNode): void => {
    const hint = node.kind === 'dir' ? '（包含其中所有内容）' : '';
    if (
      node.ref.nodeId !== null &&
      window.confirm(`确定删除 ${node.name} ${hint}？此操作不可撤销。`)
    ) {
      actions.deleteNode(node.ref.modId, node.ref.nodeId);
      setPreview(null);
      setImageNode(null);
    }
  };

  const handleDownload = (node: VirtualNode): void => {
    const blob = node.source?.data;
    if (!blob) {
      return;
    }
    void downloadBlobFile(blob, node.name, resolveBlobMime(node.name, node.source?.mime ?? blob.type));
  };

  const openMovePicker = (ref: NodeRef | null): void => {
    const source = ref ?? selectedRefs[0] ?? null;
    if (!source || source.nodeId === null) {
      pushToast('请先勾选要移动的文件夹', 'error');
      return;
    }
    setMoveSource(source);
    setMovePickerOpen(true);
  };

  const handlePaste = (): void => {
    if (!currentModId) {
      pushToast('请先进入一个模组文件夹', 'error');
      return;
    }
    void actions.fmPaste({ modId: currentModId, nodeId: parentId });
  };

  const handleCompress = (): void => {
    if (selectedRefs.length === 0) {
      pushToast('请先勾选要压缩的文件或文件夹', 'error');
      return;
    }
    void actions.fmCompress(selectedRefs);
  };

  const handleCloseBrowse = (): void => {
    const back = Array.isArray(nav.returnPath) ? nav.returnPath : [];
    actions.fmNavigate(back);
  };

  const handleJump = (index: number): void => {
    actions.fmNavigate(index < 0 ? [] : path.slice(0, index + 1));
  };

  const handleDeepHit = (hit: DeepNodeHit): void => {
    const target = hitToPath(hit, mods);
    if (target) {
      actions.fmNavigate(target);
    }
  };

  /* ===== v46：导航 / 手势 / 菜单 / 多选会话态 ===== */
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

  const gestureEnabled = browsing && !multiSelectMode && !searchMode && menuNode === null;
  const { listHandlers, shouldSuppressClick, resetSuppressClick } = useFMGesture({
    enabled: gestureEnabled,
    onSwipeBack: navigateUp,
    onLongPress: (node) => setMenuNode(node),
    nodeByKey: (key) => childByKey.get(key),
  });

  const openMoreMenu = (): void => {
    moreMenuRef.current?.querySelector<HTMLButtonElement>('[aria-label="更多操作"]')?.click();
  };

  /** 节点操作回调：菜单 7 项与旧行内按钮共用同一口径，全部只写第五套勾选。 */
  const menuHandlersFor = (node: VirtualNode) => ({
    onSelect: () => {
      actions.fmToggleSelect(refToKey(node.ref), true);
      setMultiSelectMode(true);
    },
    onCopy: node.ref.nodeId !== null && node.kind === 'dir'
      ? () => actions.fmCopy([{ modId: node.ref.modId, nodeId: node.ref.nodeId as string }])
      : undefined,
    onCut: node.ref.nodeId !== null && node.kind === 'dir'
      ? () => actions.fmCut([{ modId: node.ref.modId, nodeId: node.ref.nodeId as string }])
      : undefined,
    onMove: node.kind === 'dir' && !node.isMountPoint ? () => openMovePicker(node.ref) : undefined,
    onCompress: () => actions.fmCompress([node.ref]),
    onRename: !node.isMountPoint ? () => handleRename(node) : undefined,
    onDelete: !node.isMountPoint ? () => handleDelete(node) : undefined,
    onDownload: node.kind === 'file' ? () => handleDownload(node) : undefined,
  });

  const renderNode = (node: VirtualNode): ReactElement => (
    <FMNodeRow
      key={refToKey(node.ref)}
      node={node}
      selected={isSelected(node.ref)}
      multiSelectMode={multiSelectMode}
      onToggleSelect={(selected) => actions.fmToggleSelect(refToKey(node.ref), selected)}
      onOpen={() => {
        if (shouldSuppressClick()) {
          return;
        }
        void handleOpen(node);
      }}
      onLongPress={() => setMenuNode(node)}
      onInfo={() => setMenuNode(node)}
    />
  );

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
        onToggleEdit={() => setMultiSelectMode((value) => !value)}
        onMore={openMoreMenu}
      />

      <div className="fm-body">
        {/* 文案逐字保留：「收起上传 / 上传模组 zip」toggle；任务栏「上传」图标为 Filza 新增入口。 */}
        <div className="flex justify-end px-1">
          <button
            type="button"
            className="secondary-btn h-9 text-xs"
            onClick={() => setUploadOpen((value) => !value)}
            aria-expanded={uploadOpen}
            aria-label={uploadOpen ? '收起上传' : '上传模组 zip'}
          >
            {uploadOpen ? '收起上传' : '上传模组 zip'}
          </button>
        </div>
        <FMSearchBar
          value={query}
          onChange={(value) => actions.setLibraryQuery(value)}
          expanded={searchExpanded}
          onToggle={() => setSearchExpanded((value) => !value)}
        />

        {/* 上传入口：任务栏「上传」与上方 toggle 均可切换；收起时不占 Filza 列表空间。 */}
        {uploadOpen && (
          <div className="mt-2" aria-label="上传本地模组区">
            <UploadZone />
          </div>
        )}
        {showIds && (
          <div className="mt-2">
            <IdAutoSelect />
          </div>
        )}
        <ProgressBar progress={state.packProgress} />

        {/* 搜索模式：多 ID 自动勾选与关键词深度命中并存，两个滚动位置独立 */}
        {searchMode && !browsing && (
          <>
            <LibrarySearch
              embedded
              onGoPack={onGoPack}
              onOpenMod={(id) => actions.fmNavigate([{ modId: id, nodeId: null }])}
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

        {/* 浏览模式：虚拟根 / 逐级下钻 */}
        {!searchMode || browsing ? (
          <section className="fm-list-section" aria-label="文件列表">
            <div className="fm-list-actions flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {browsing && (
                  <button type="button" className="secondary-btn text-xs" onClick={handleCloseBrowse}>
                    关闭浏览
                  </button>
                )}
              </div>
              {browsing && (
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="secondary-btn text-xs" onClick={() => fileInput.current?.click()} disabled={!currentModId} aria-label="添加文件到当前目录">+ 文件</button>
                  <button
                    type="button"
                    className="secondary-btn text-xs"
                    disabled={!currentModId}
                    aria-label="新建文件夹"
                    onClick={() => {
                      const name = window.prompt('新文件夹名称');
                      if (name && name.trim().length > 0) {
                        actions.addFolderIntoNode(currentModId, parentId, name.trim());
                      }
                    }}
                  >
                    + 文件夹
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      if (files.length > 0 && currentModId) {
                        void actions.pickFilesIntoNode(currentModId, parentId, files).catch(() => undefined);
                      }
                      event.target.value = '';
                    }}
                  />
                </div>
              )}
            </div>

            {browsing && <Breadcrumb path={path} names={crumbNames} onJump={handleJump} />}

            {selectedRefs.length > 0 && (
              <div className="fm-selection-bar mt-2 flex flex-wrap gap-2 rounded-xl px-3 py-2" style={{ backgroundColor: 'var(--app-surface)' }}>
                <span className="min-w-0 flex-1 text-[11px] text-[var(--app-muted)]">已选 {selectedRefs.length} 项</span>
                <button type="button" className="secondary-btn text-xs" onClick={() => actions.fmCopy(copyableItems)} disabled={copyableItems.length === 0}>复制</button>
                <button type="button" className="secondary-btn text-xs" onClick={() => actions.fmCut(copyableItems)} disabled={copyableItems.length === 0}>剪切</button>
                <button type="button" className="secondary-btn text-xs" onClick={() => openMovePicker(null)}>移动</button>
                <button type="button" className="secondary-btn text-xs" onClick={handleCompress}>压缩</button>
                <button type="button" className="secondary-btn text-xs" onClick={() => actions.clearFMSelection()} aria-label="清空文件勾选">清空勾选</button>
              </div>
            )}

            {browsing && (
              <FMClipboardBar
                clipboard={clipboard}
                onPaste={handlePaste}
                onClear={actions.fmClearClipboard}
                disabled={!currentModId}
              />
            )}

            {children.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  title={browsing ? '此文件夹为空' : '本地模组库还是空的'}
                  description={browsing ? '用上方按钮添加文件或新建文件夹。' : '上传 Mods 文件夹打包的 zip 开始管理。模组文件已保存在本机浏览器（IndexedDB），刷新后仍在。'}
                  illustration={false}
                />
              </div>
            ) : (
              <ul className="fm-node-list mt-2" {...listHandlers}>
                {children.map(renderNode)}
              </ul>
            )}

            <p className="fm-list-hint mt-3 text-[11px] leading-relaxed text-[var(--app-muted)]">
              此处的增删改名即打包源，所见即所得；修改会自动保存到本机浏览器。
            </p>
          </section>
        ) : null}

        {/* 精简操作条：检测全部 / 更多（FMMoreMenu 宿主，文案逐字不变，入口全部可达）。 */}
        <div className="fm-more-anchor mt-3" ref={moreMenuRef}>
          <button
            type="button"
            className="secondary-btn h-10 text-xs"
            disabled={checking}
            onClick={doCheckAll}
            aria-label="检测全部"
          >
            {checking ? `检测中 ${checkingDone}/${checkingTotal}` : '检测全部'}
          </button>
          <FMMoreMenu
            sort={sort}
            exportFormat={exportFormat}
            showIds={showIds}
            onToggleSort={() => actions.setLibrarySort(nextSortMode(sort))}
            onToggleIds={() => setShowIds((value) => !value)}
            onExportFormatChange={setExportFormat}
            onExport={(format) => actions.exportLibrary(format)}
            onClear={() => actions.clearLocalLibrary()}
            onBatchAppendSuffix={() => { setBatchScope('all'); setBatchSuffixOpen(true); }}
            batchSuffixDisabled={mods.length === 0}
            onBatchAppendSuffixSelected={() => { setBatchScope('selected'); setBatchSuffixOpen(true); }}
            selectedCount={state.selectedPackIds.length}
            selectedSuffixDisabled={mods.length === 0 || state.selectedPackIds.length === 0}
            onCopyOutdatedIds={() => void actions.copyOutdatedIds()}
            outdatedCount={collectOutdatedModIds(mods).length}
            onExpandAll={() => actions.setFolderExpandMode('all')}
            onCollapseAll={() => actions.setFolderExpandMode('none')}
            dedupeEntries={state.dedupeLog ?? []}
            onClearDedupe={actions.clearDedupeLog}
            onCheckAll={doCheckAll}
            onCheckSelected={doCheckSelected}
            checkedFolderCount={checkedKeys.size}
          />
        </div>

        {/* 模组库统计（原文件管理标题信息，文案保留）。 */}
        <p className="fm-summary mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
          共 {mods.length} 个模组与文件夹 · {formatFileSize(mods.reduce((sum, mod) => sum + (Number(mod.totalSize) || 0), 0) / 1024)}
          {selectedRefs.length > 0 ? ` · 已选 ${selectedRefs.length} 项` : ''}
        </p>
      </div>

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

      {/* 移动目标选择器 */}
      {movePickerOpen && moveSource && (
        <Portal>
          <div className="modal-mask" role="dialog" aria-modal="true" aria-label="移动目标">
            <div className="app-card modal-scroll w-full max-w-md p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--app-text)]">移动到文件夹</h3>
                <button type="button" className="secondary-btn text-xs" onClick={() => setMovePickerOpen(false)}>取消</button>
              </div>
              <ul className="mt-3 space-y-1">
                {moveTargets.map((target) => (
                  <li key={`${target.ref.modId}::${target.ref.nodeId ?? '@root'}`}>
                    <button
                      type="button"
                      className="tap-target w-full truncate rounded-lg px-2 py-2 text-left text-xs text-[var(--app-text)]"
                      onClick={() => {
                        void actions.fmMove(moveSource, target.ref).then((result) => {
                          if (result.ok) {
                            setMovePickerOpen(false);
                            setMoveSource(null);
                          } else {
                            pushToast(result.message, 'error');
                          }
                        });
                      }}
                      aria-label={`移动到 ${target.label}`}
                    >
                      {target.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Portal>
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

      {/* 长按 / ⓘ 共用的节点操作菜单。 */}
      {menuNode && (
        <FMNodeMenu
          node={menuNode}
          onClose={() => {
            resetSuppressClick();
            setMenuNode(null);
          }}
          {...menuHandlersFor(menuNode)}
        />
      )}

      {/* Filza 图标任务栏：sticky 于全局 TabBar 之上，仅工作区渲染。 */}
      <FMTaskBar
        clipboardCount={clipboardCount}
        multiSelectMode={multiSelectMode}
        canPaste={browsing && clipboardCount > 0}
        canCompress={selectedRefs.length > 0}
        onSelect={() => setMultiSelectMode((value) => !value)}
        onSort={() => actions.setLibrarySort(nextSortMode(sort))}
        onSearch={() => setSearchExpanded(true)}
        onUpload={() => setUploadOpen((value) => !value)}
        onMore={openMoreMenu}
        onPack={onGoPack}
        onPaste={handlePaste}
        onCompress={handleCompress}
      />
    </div>
  );
}
