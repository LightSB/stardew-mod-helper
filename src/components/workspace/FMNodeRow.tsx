/**
 * 【v47 / v50-T03】Filza 干净文件行（memo）：蓝色文件夹 SVG + 完整名称 + 真实右侧信息 + ›。
 * 【v57/BugFix】长按菜单整体移除：onLongPress 仅保留 prop 兼容（父级传 no-op），
 * 桌面右键同样不再弹任何面板；onInfo 仅保留可选 prop 不渲染。
 * 勾选框的 touch/click 仍 stopPropagation，杜绝长按与打开双触发；
 * 勾选只回调父级写 fmSelectedNodeKeys，绝不触碰其余四套勾选。
 */
import { memo, type ReactElement } from 'react';
import type { VirtualNode } from '../../types/workspace';
import { formatDate, formatFileSize } from '../../utils/format';
import { refToKey } from '../../utils/virtualFS';
import { ChevronIcon, FileIcon, FolderIcon } from './FMIcons';

export interface FMNodeRowProps {
  node: VirtualNode;
  selected: boolean;
  multiSelectMode: boolean;
  onToggleSelect: (selected: boolean) => void;
  onOpen: () => void;
  onLongPress: () => void;
  /** 【v50/T03】保留兼容：不再渲染按钮，菜单统一走 onLongPress / onContextMenu。 */
  onInfo?: () => void;
  /* ===== 【v55/T01】左滑抽屉 4 个 props 已移除：data-fm-key / checkbox / 右键菜单逐字保留 ===== */
}

/** 右侧真实可得信息：文件=大小，文件夹=项数，挂载点=addedAt 日期或「模组」。 */
function nodeMeta(node: VirtualNode): string {
  if (node.kind === 'file') {
    return formatFileSize(node.size / 1024);
  }
  if (node.isMountPoint) {
    const addedAt = node.mod?.addedAt;
    if (typeof addedAt === 'string' && addedAt.length > 0) {
      return formatDate(addedAt);
    }
    return '模组';
  }
  // 【v52/T03】归档合成目录优先读回填的 childCount（直接子项数）；
  // compat 视图无该键，回退 source.children.length，旧「0 项」断言逐字不变。
  const count = typeof node.childCount === 'number'
    ? node.childCount
    : (Array.isArray(node.source?.children) ? node.source.children.length : 0);
  return `${count} 项`;
}

function FMNodeRowImpl({
  node,
  selected,
  multiSelectMode,
  onToggleSelect,
  onOpen,
  onLongPress,
}: FMNodeRowProps): ReactElement {
  const isDir = node.kind === 'dir';
  // 与第五套勾选 / 手势共用同一 key 编码，杜绝两套实现漂移。
  const key = refToKey(node.ref);
  const rowClass = `fm-row tree-row ${selected ? 'fm-row--selected' : ''}`;

  return (
    <li
      className={rowClass}
      data-fm-key={key}
      aria-label={isDir ? `文件夹行 ${node.name}` : `文件行 ${node.name}`}
      onContextMenu={(event) => {
        // 【v57/BugFix】右键不弹操作面板；preventDefault 仅抑制浏览器原生菜单，回调由父级 no-op 提供。
        event.preventDefault();
        onLongPress();
      }}
    >
      {multiSelectMode && (
        <label
          className="tap-target flex shrink-0 cursor-pointer items-center rounded-lg px-1"
          onTouchStart={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <input
            type="checkbox"
            className="h-4 w-4 accent-brand-600"
            checked={selected}
            onChange={(event) => onToggleSelect(event.target.checked)}
            aria-label={`勾选 ${node.name}`}
          />
        </label>
      )}
      <button
        type="button"
        className="fm-row-main tap-target flex min-w-0 flex-1 items-center gap-2.5 px-2 text-left"
        onClick={onOpen}
        aria-label={isDir ? `进入文件夹 ${node.name}` : `查看文件 ${node.name}`}
      >
        <span aria-hidden="true" className={`fm-folder-icon shrink-0 ${isDir ? 'text-[#2f7bf6]' : 'text-[var(--app-muted)]'}`}>
          {isDir ? <FolderIcon className="h-6 w-6" /> : <FileIcon className="h-6 w-6" />}
        </span>
        <span className="fm-row-name min-w-0 flex-1 break-all text-[13px] text-[var(--app-text)]">
          {node.name}
        </span>
        <span className="fm-row-meta shrink-0 whitespace-nowrap text-[11px] text-[var(--app-muted)]">
          {nodeMeta(node)}
        </span>
      </button>
      <span aria-hidden="true" className="fm-row-chevron flex h-10 w-5 shrink-0 items-center justify-center text-[var(--app-muted)]">
        <ChevronIcon className="h-4 w-4" />
      </span>
    </li>
  );
}

const FMNodeRow = memo(FMNodeRowImpl);
export default FMNodeRow;
