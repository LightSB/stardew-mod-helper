/**
 * 分段②：模组库本地搜索 → 按命中模组构建真实多层文件夹树 → 打包勾选 / 点击模组浏览。
 * 【v26/B】由 v15 的扁平 folder unit 升级为与本地库同口径的层级树：
 * 模组节点显示文件夹名，无「浏览」按钮、无目录路径文字；整棵子树的勾选三态按实际模组覆盖实时计算。
 * 纯本地实时过滤，零网络；关键词与多 ID 自动选中逻辑保持原样。
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useApp } from '../../hooks/useAppState';
import { useRestoreScroll } from '../../hooks/useRestoreScroll';
import type { LocalMod, SortMode } from '../../types/workspace';
import { folderBackground } from '../../utils/folderBackground';
import { formatFileSize } from '../../utils/format';
import {
  buildFolderTree,
  getFolderCheckStateByModIds,
  modFolderLabel,
  UNGROUPED_FOLDER_KEY,
  type FolderTreeNode,
} from '../../utils/folderTree';
import {
  parseIdListQuery,
  searchLibrary,
  searchLibraryByIds,
  type LibraryHit,
} from '../../utils/librarySearch';
import { compareModsBySort, compareNodesBySort } from '../../utils/librarySort';
import EmptyState from '../ui/EmptyState';
import FileTreeExplorer from './FileTreeExplorer';

interface LibrarySearchProps {
  onGoPack: () => void;
  /** 【v45】嵌入 FileManagerPage 时隐藏自身标题/搜索框/浏览切换，只保留搜索树与既有文案。 */
  embedded?: boolean;
  /** 【v45】嵌入时由 FM 接管「浏览模组」，实现关闭浏览回原位；不传则沿用 openFolder。 */
  onOpenMod?: (id: string) => void;
  /** 【v52/T03】命中树排序模式；缺省 'name' 与旧 localeCompare 顺序逐字一致。 */
  sort?: SortMode;
}

interface SearchTreeRowProps {
  node: FolderTreeNode;
  /** 【v52/T03】命中树排序模式，递归透传。 */
  sort: SortMode;
  /** 【v29】与本地库共用 6 档层级配色；根调用传 0。 */
  depth?: number;
  checkedModIds: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
  onToggleExpand: (key: string) => void;
  onToggleFolder: (node: FolderTreeNode) => void;
  onToggleMod: (id: string) => void;
  onOpenMod: (id: string) => void;
}

/** 统计子树文件数/大小；subtreeMods 已按 id 去重，重复计数不会虚高。 */
function subtreeStats(node: FolderTreeNode): { fileCount: number; totalSize: number } {
  let fileCount = 0;
  let totalSize = 0;
  for (const mod of node.subtreeMods) {
    fileCount += Number(mod.fileCount) || 0;
    totalSize += Number(mod.totalSize) || 0;
  }
  return { fileCount, totalSize };
}

interface SearchModRowProps {
  mod: LocalMod;
  depth?: number;
  checked: boolean;
  onToggle: () => void;
  onOpen: () => void;
}

/** 模组节点：标题就是文件夹名，整行点击直接进浏览；打包勾选读写 selectedPackIds。 */
function SearchModRow({ mod, depth, checked, onToggle, onOpen }: SearchModRowProps): ReactElement {
  const label = modFolderLabel(mod);
  const isPlain = mod.isPlainFolder === true;
  return (
    <li
      className="flex items-start gap-2 rounded-xl px-2 py-1"
      aria-label={`${isPlain ? '文件夹' : '模组'} ${label}`}
      style={depth === undefined ? undefined : {
        background: folderBackground(depth), color: 'var(--app-text)',
      }}
    >
      <label
        className={`tap-target flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1 text-xs ${
          mod.fileCount > 0 ? 'text-[var(--app-muted)]' : 'opacity-50'
        }`}
      >
        <input
          type="checkbox"
          className="h-4 w-4 accent-brand-600"
          checked={checked}
          disabled={mod.fileCount <= 0}
          onChange={onToggle}
          aria-label={`勾选 ${label}`}
        />
        打包
      </label>
      <button
        type="button"
        className="tap-target flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-2 gap-y-0.5 text-left"
        aria-label={`浏览 ${label}`}
        onClick={onOpen}
      >
        <span
          data-testid="mod-folder-label"
          className="min-w-0 flex-auto break-words leading-snug text-xs font-semibold text-[var(--app-text)]"
        >
          {label}
        </span>
        {isPlain && (
          <span data-testid="entry-kind" className="chip chip--muted shrink-0 text-[10px]">
            文件夹
          </span>
        )}
        <span
          data-testid="mod-meta"
          className="ml-auto shrink-0 text-[11px] leading-snug text-[var(--app-muted)]"
        >
          {mod.author || '未知作者'} · {formatFileSize((Number(mod.totalSize) || 0) / 1024)}
        </span>
      </button>
    </li>
  );
}

/**
 * 【v52/T03】命中树排序：'name' 沿用旧 modFolderLabel / 节点名 localeCompare 保证零回归；
 * 其余三态复用既有比较器，末级仍以展示名打破平局。
 */
function compareSearchMods(a: LocalMod, b: LocalMod, sort: SortMode): number {
  const byLabel = modFolderLabel(a).localeCompare(modFolderLabel(b), 'zh-CN');
  return sort === 'name' ? byLabel : compareModsBySort(a, b, sort) || byLabel;
}

function compareSearchNodes(a: FolderTreeNode, b: FolderTreeNode, sort: SortMode): number {
  const byLabel = a.name.localeCompare(b.name, 'zh-CN');
  return sort === 'name' ? byLabel : compareNodesBySort(a, b, sort) || byLabel;
}

/**
 * 树节点行：叶子「模组文件夹」本身即模组节点（标题=rootFolder，点击进浏览）；
 * 非叶文件夹可折叠 + 子树三态打包勾选，其内部直属模组另起模组行。
 */
function SearchTreeRow({
  node,
  sort,
  depth = 0,
  checkedModIds,
  expanded,
  onToggleExpand,
  onToggleFolder,
  onToggleMod,
  onOpenMod,
}: SearchTreeRowProps): ReactElement {
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const checkState = getFolderCheckStateByModIds(node, checkedModIds);
  const isOpen = expanded.has(node.key);
  const stats = subtreeStats(node);
  const children = [...node.children].sort((a, b) => compareSearchNodes(a, b, sort));
  const mods = [...node.mods].sort((a, b) => compareSearchMods(a, b, sort));
  const isLeafModFolder =
    node.key !== UNGROUPED_FOLDER_KEY && node.children.length === 0 && mods.length === 1;

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = checkState === 'indeterminate';
    }
  }, [checkState]);

  // 叶子模组文件夹：不再重复渲染一层同名文件夹 + 子模组，直接作为模组节点。
  if (isLeafModFolder) {
    return (
      <SearchModRow
        mod={mods[0]}
        depth={depth}
        checked={checkedModIds.has(mods[0].id)}
        onToggle={() => onToggleMod(mods[0].id)}
        onOpen={() => onOpenMod(mods[0].id)}
      />
    );
  }

  return (
    <li
      className="app-card p-2"
      aria-label={`文件夹单元 ${node.name}`}
      style={{ background: folderBackground(depth), color: 'var(--app-text)' }}
    >
      <div className="flex items-center gap-2">
        <label className="tap-target flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1 text-xs text-[var(--app-muted)]">
          <input
            ref={checkboxRef}
            type="checkbox"
            className="h-4 w-4 accent-brand-600"
            checked={checkState === 'checked'}
            data-check-state={checkState}
            onChange={() => onToggleFolder(node)}
            aria-label={`整体勾选 ${node.name}`}
          />
          打包
        </label>
        <button
          type="button"
          className="tap-target flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-left"
          aria-label={`${isOpen ? '收起' : '展开'} ${node.name}`}
          aria-expanded={isOpen}
          onClick={() => onToggleExpand(node.key)}
        >
          <span
            data-testid="folder-title"
            className="min-w-0 flex-auto break-words leading-snug text-xs font-semibold text-[var(--app-text)]"
          >
            {node.name}
          </span>
          <span
            data-testid="folder-stats"
            className="ml-auto shrink-0 text-right text-[11px] leading-snug text-[var(--app-muted)]"
          >
            {node.subtreeModIds.length} 个子模组 · {stats.fileCount} 个文件 ·{' '}
            {formatFileSize(stats.totalSize / 1024)}
          </span>
          <span className="shrink-0 text-[11px] text-[var(--app-muted)]" aria-hidden="true">
            {isOpen ? '▾' : '▸'}
          </span>
        </button>
      </div>
      {checkState === 'indeterminate' && (
        <p className="px-1 pt-1 text-[11px] text-[var(--app-muted)]" aria-label={`${node.name} 半选`}>
          部分子文件夹已勾选
        </p>
      )}
      {isOpen && (
        <ul className="mt-2 space-y-1" style={{ borderLeft: '2px solid var(--app-border)' }}>
          {children.map((child) => (
            <SearchTreeRow
              key={child.key}
              node={child}
              sort={sort}
              depth={depth + 1}
              checkedModIds={checkedModIds}
              expanded={expanded}
              onToggleExpand={onToggleExpand}
              onToggleFolder={onToggleFolder}
              onToggleMod={onToggleMod}
              onOpenMod={onOpenMod}
            />
          ))}
          {mods.map((mod) => (
            <SearchModRow
              key={mod.id}
              mod={mod}
              depth={depth + 1}
              checked={checkedModIds.has(mod.id)}
              onToggle={() => onToggleMod(mod.id)}
              onOpen={() => onOpenMod(mod.id)}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 分段②：模组库本地搜索 → 文件夹单元 → 勾选 / 浏览；纯本地实时过滤，零网络。 */
export default function LibrarySearch({
  onGoPack,
  embedded = false,
  onOpenMod,
  sort = 'name',
}: LibrarySearchProps) {
  const { state, actions } = useApp();

  // 【v15/R1-d】搜索页位置独立存档；嵌入 FM 时由父页面统一控制滚动恢复。
  useRestoreScroll(state.librarySearchScrollY, !embedded && state.explorer.modId === null, () =>
    actions.setSearchScrollY(0),
  );

  // 【v25】粘贴 ID 列表（空格/逗号/换行/N 网链接）识别；普通关键词返回 null 走原逻辑。
  const idQueryIds = useMemo(
    () => parseIdListQuery(state.librarySearch.query),
    [state.librarySearch.query],
  );
  const hits = useMemo<LibraryHit[]>(
    // 【v16/R1】普通关键词仍走 searchLibrary 唯一入口；ID 列表改用命中集展示，
    // 避免把 "1915,2400" 当作普通子串匹配导致命中模组不显示。匹配口径只在 utils/librarySearch.ts。
    () =>
      idQueryIds
        ? searchLibraryByIds(state.localMods, idQueryIds)
        : searchLibrary(state.localMods, { query: state.librarySearch.query }),
    [state.localMods, state.librarySearch.query, idQueryIds],
  );

  /**
   * 【v44】ID 搜索时模组照旧命中并勾选；普通文件夹仅显示不勾选。
   * 仅当「一个模组都没命中、但命中了文件夹」时展示新增空态文案，既有文案逐字不动。
   */
  const folderOnlyHint = useMemo(() => {
    if (!idQueryIds || hits.length === 0) {
      return '';
    }
    const folderCount = hits.filter((hit) => hit.isPlainFolder === true).length;
    const modCount = hits.length - folderCount;
    return modCount === 0 && folderCount > 0
      ? `未找到匹配模组，找到 ${folderCount} 个文件夹`
      : '';
  }, [hits, idQueryIds]);

  /** 【v26/B】树只由命中模组构建：未命中的兄弟模组不进树，勾选也只作用于命中范围。 */
  const tree = useMemo(() => {
    const byId = new Map(state.localMods.map((mod) => [mod.id, mod]));
    const hitMods = hits
      .map((hit) => byId.get(hit.id))
      .filter((mod): mod is (typeof state.localMods)[number] => Boolean(mod));
    return buildFolderTree(hitMods);
  }, [hits, state.localMods]);

  // 【v52/T03】命中树顶层也要响应 sort；'name' 保持旧插入序（hits 顺序）逐字不变。
  const rootNodes = useMemo(
    () => (sort === 'name'
      ? tree.roots
      : [...tree.roots].sort((a, b) => compareSearchNodes(a, b, sort))),
    [tree.roots, sort],
  );

  const checkedModIds = useMemo(
    () => new Set<string>(state.selectedPackIds),
    [state.selectedPackIds],
  );
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set<string>());

  // 【v52/T02】250ms 自动勾选 effect 已移除：粘贴 ID 只命中显示，不再写 selectedPackIds。
  // selectByIds action / parseIdListQuery / searchLibraryByIds 命中链路全部保留为兼容壳。

  const toggleExpanded = (key: string): void => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const toggleFolder = (node: FolderTreeNode): void => {
    // 与本地库 A2 同口径：覆盖完整时点击清空整棵子树，否则全选整棵子树。
    const fullyChecked = getFolderCheckStateByModIds(node, checkedModIds) === 'checked';
    actions.setPackSelect(node.subtreeModIds, !fullyChecked);
  };

  if (!embedded && state.explorer.modId !== null) {
    return <FileTreeExplorer />;
  }

  const hasUngrouped = tree.ungrouped.subtreeModIds.length > 0;
  const totalCount = rootNodes.length + (hasUngrouped ? 1 : 0);

  return (
    <div className="space-y-4">
      <section className="app-card p-4" aria-label="模组库搜索">
        {!embedded && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--app-text)]">模组库搜索</h2>
              <p className="text-[11px] text-[var(--app-muted)]">
                零网络请求 · {totalCount} 个文件夹 · 共 {hits.length} 个命中模组
              </p>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--app-muted)]">
              从已上传模组中按名称、作者、UniqueID、文件夹名、UpdateKeys、Nexus ID 与模组内文件名/路径模糊匹配；点击文件夹可展开，点击模组直接进入浏览编辑；粘贴多个模组 ID 将自动勾选命中的本地模组。
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={state.librarySearch.query}
                onChange={(event) => actions.setLibraryQuery(event.target.value)}
                placeholder="输入关键词，或粘贴多个模组 ID（空格/逗号分隔）"
                aria-label="搜索模组库"
                className="tap-target min-w-0 flex-1 rounded-xl border px-3 text-xs text-[var(--app-text)]"
                style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }}
              />
            </div>
          </>
        )}

        {folderOnlyHint.length > 0 && (
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]" role="status">
            {folderOnlyHint}
          </p>
        )}

        {hits.length === 0 ? (
          <div className="mt-3">
            <EmptyState
              title="没有匹配的模组，换个关键词试试"
              description={state.librarySearch.query.length === 0 ? '先上传模组。' : undefined}
              illustration={false}
            />
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {rootNodes.map((node) => (
              <SearchTreeRow
                key={node.key}
                node={node}
                sort={sort}
                depth={0}
                checkedModIds={checkedModIds}
                expanded={expanded}
                onToggleExpand={toggleExpanded}
                onToggleFolder={toggleFolder}
                onToggleMod={(id) => actions.togglePackSelect(id)}
                onOpenMod={(id) => (onOpenMod ? onOpenMod(id) : actions.openFolder(id, 'search'))}
              />
            ))}
            {hasUngrouped && (
              <SearchTreeRow
                node={tree.ungrouped}
                sort={sort}
                depth={0}
                checkedModIds={checkedModIds}
                expanded={expanded}
                onToggleExpand={toggleExpanded}
                onToggleFolder={toggleFolder}
                onToggleMod={(id) => actions.togglePackSelect(id)}
                onOpenMod={(id) => (onOpenMod ? onOpenMod(id) : actions.openFolder(id, 'search'))}
              />
            )}
          </ul>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="secondary-btn flex-1 text-xs"
            disabled={state.selectedPackIds.length === 0}
            onClick={onGoPack}
          >
            去打包（已选 {state.selectedPackIds.length}）
          </button>
        </div>
      </section>
    </div>
  );
}
