/**
 * 【v23】文件夹树递归节点行：勾选框与折叠箭头是两个独立控件；
 * 同节点既有子节点又有直属模组时，子节点在前、卡片在后。
 * 【v25/v29】按 depth 施加 6 档浅色系层级渐变背景（暗色主题由 CSS 变量覆盖），去掉名称前的 emoji；
 * 树内模组卡片比所在文件夹深一级，使用同一套层级配色。
 * 【v26/A】标题计数改方括号且单模组不显示；三态改为按实际模组覆盖实时计算。
 */
import { memo, useEffect, useRef, type CSSProperties, type ReactElement } from 'react';
import type { FolderExpandMode } from '../../types/workspace';
import {
  getFolderCheckStateByModIds,
  isFolderExpanded,
  sortedChildNodes,
  sortedNodeMods,
  type FolderTreeNode,
} from '../../utils/folderTree';
import { folderBackground } from '../../utils/folderBackground';
import {
  compareModsBySort,
  compareNodesBySort,
  sortNodesWithSelectedFirst,
  sortSelectedModsFirst,
} from '../../utils/librarySort';
import LocalModCard from './LocalModCard';

export interface FolderTreeNodeRowProps {
  node: FolderTreeNode;
  depth: number;
  sort: 'name' | 'status' | 'folder' | 'modId';
  checkedKeys: ReadonlySet<string>;
  /** 【v26/A2】解析后的已选模组 id 集合；不传时退回 checkedKeys（独立渲染兼容）。 */
  checkedModIds?: ReadonlySet<string>;
  /** 【v33】需置顶的打包选中模组 id；不传时不做分区。 */
  pinnedModIds?: ReadonlySet<string>;
  expandMode: FolderExpandMode;
  expandedOverrides: Record<string, boolean>;
  onToggleCheck: (node: FolderTreeNode) => void;
  onToggleExpand: (key: string) => void;
  /** 【v40】浏览来源透传给模组卡片；过滤态用 search，未传时沿用 library。 */
  browseOrigin?: 'library' | 'search';
}

/** Safari 支持时启用内容可见性优化，不支持时自动降级为普通渲染。 */
const perfStyle = {
  contentVisibility: 'auto',
  containIntrinsicSize: '720px',
} as CSSProperties;

/** 未传置顶集合时的稳定空集，避免每次渲染创建新引用。 */
const EMPTY_PINNED_IDS: ReadonlySet<string> = new Set<string>();

function FolderTreeNodeRowComponent({
  node,
  depth,
  sort,
  checkedKeys,
  checkedModIds,
  pinnedModIds = EMPTY_PINNED_IDS,
  expandMode,
  expandedOverrides,
  onToggleCheck,
  onToggleExpand,
  browseOrigin = 'library',
}: FolderTreeNodeRowProps): ReactElement {
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const checkState = getFolderCheckStateByModIds(node, checkedModIds ?? checkedKeys);
  const expanded = isFolderExpanded(node, expandMode, expandedOverrides);

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = checkState === 'indeterminate';
    }
  }, [checkState]);

  // 【v34/R1】父节点展开看到的是 children 子文件夹，置顶必须在这里生效；
  // 直属 mods 的分区保留，兼容模组不独占叶子文件夹的历史树。
  const children = sortNodesWithSelectedFirst(
    sortedChildNodes(node, (a, b) => compareNodesBySort(a, b, sort)),
    pinnedModIds,
  );
  const mods = sortSelectedModsFirst(
    sortedNodeMods(node, (a, b) => compareModsBySort(a, b, sort)),
    pinnedModIds,
  );

  return (
    <section
      data-folder-depth={depth}
      style={{
        ...perfStyle,
        borderColor: 'var(--app-border)',
        background: folderBackground(depth),
        color: 'var(--app-text)',
      }}
      className="rounded-xl border p-2"
      aria-label={`文件夹 ${node.name}`}
    >
      <div className="flex items-center gap-2">
        <input
          ref={checkboxRef}
          type="checkbox"
          className="tap-target h-5 w-5 shrink-0 accent-brand-500"
          aria-label={`勾选文件夹 ${node.name}`}
          data-check-state={checkState}
          checked={checkState === 'checked'}
          onChange={() => onToggleCheck(node)}
        />
        <button
          type="button"
          className="tap-target flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-left"
          aria-label={`${expanded ? '折叠' : '展开'} ${node.name}`}
          aria-expanded={expanded}
          onClick={() => onToggleExpand(node.key)}
        >
          <span
            data-testid="folder-name"
            className="min-w-0 break-words leading-snug flex-auto text-xs font-semibold text-[var(--app-text)]"
          >
            {node.name}
          </span>
          {node.subtreeModIds.length > 1 && (
            <span
              data-testid="folder-mod-count"
              className="ml-auto shrink-0 text-[11px] text-[var(--app-muted)]"
            >
              [{node.subtreeModIds.length} 个模组]
            </span>
          )}
          <span className="shrink-0 text-[11px] text-[var(--app-muted)]" aria-hidden="true">
            {expanded ? '▾' : '▸'}
          </span>
        </button>
      </div>
      {checkState === 'indeterminate' && (
        <p className="px-1 pt-1 text-[11px] text-[var(--app-muted)]" aria-label={`${node.name} 半选`}>
          部分子文件夹已勾选
        </p>
      )}
      {expanded && (
        <div className="mt-2 space-y-2">
          {children.map((child) => (
            <FolderTreeNodeRowComponent
              key={child.key}
              node={child}
              depth={depth + 1}
              sort={sort}
              checkedKeys={checkedKeys}
              checkedModIds={checkedModIds}
              pinnedModIds={pinnedModIds}
              expandMode={expandMode}
              expandedOverrides={expandedOverrides}
              onToggleCheck={onToggleCheck}
              onToggleExpand={onToggleExpand}
              browseOrigin={browseOrigin}
            />
          ))}
          {mods.map((mod) => (
            <LocalModCard
              key={mod.id}
              mod={mod}
              depth={depth + 1}
              browseOrigin={browseOrigin}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** memo 化：排序/勾选/折叠未变的兄弟节点不重复渲染。 */
const FolderTreeNodeRow = memo(FolderTreeNodeRowComponent);
export default FolderTreeNodeRow;
