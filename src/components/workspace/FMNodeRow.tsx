/**
 * 【v46】Filza 干净文件行：蓝色文件夹 SVG + 完整名称（不截断） + 真实右侧信息 + ⓘ + ›。
 * 移除行内 7 个文字按钮与常显勾选框：勾选框仅在 multiSelectMode 下出现；
 * 长按 / ⓘ 统一弹菜单（回调父级），点击走既有 handleOpen 分派（父级 onOpen 已含 click 抑制）。
 * 禁用 emoji，全部内联 SVG（FMIcons，沿用 TabIcon 写法）。
 * 勾选只回调父级写 fmSelectedNodeKeys，绝不触碰其余四套勾选。
 */
import type { ReactElement } from 'react';
import type { VirtualNode } from '../../types/workspace';
import { formatDate, formatFileSize } from '../../utils/format';
import { refToKey } from '../../utils/virtualFS';
import { ChevronIcon, FileIcon, FolderIcon, InfoIcon } from './FMIcons';

export interface FMNodeRowProps {
  node: VirtualNode;
  selected: boolean;
  multiSelectMode: boolean;
  onToggleSelect: (selected: boolean) => void;
  onOpen: () => void;
  onLongPress: () => void;
  onInfo: () => void;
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
  const children = Array.isArray(node.source?.children) ? node.source?.children : [];
  return `${children?.length ?? 0} 项`;
}

export default function FMNodeRow({
  node,
  selected,
  multiSelectMode,
  onToggleSelect,
  onOpen,
  onLongPress,
  onInfo,
}: FMNodeRowProps): ReactElement {
  const isDir = node.kind === 'dir';
  // 与第五套勾选 / 手势共用同一 key 编码，杜绝两套实现漂移。
  const key = refToKey(node.ref);

  return (
    <li
      className={`fm-row tree-row ${selected ? 'fm-row--selected' : ''}`}
      data-fm-key={key}
      aria-label={isDir ? `文件夹行 ${node.name}` : `文件行 ${node.name}`}
      onContextMenu={(event) => {
        // 桌面端右键 = 长按等价入口，便于非触屏回归。
        event.preventDefault();
        onLongPress();
      }}
    >
      {multiSelectMode && (
        <label className="tap-target flex shrink-0 cursor-pointer items-center rounded-lg px-1">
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
      <button
        type="button"
        className="fm-row-info tap-target flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--app-muted)]"
        onClick={onInfo}
        aria-label={`信息 ${node.name}`}
        title={`操作 ${node.name}`}
      >
        <InfoIcon className="h-5 w-5" />
      </button>
      <span aria-hidden="true" className="fm-row-chevron flex h-10 w-5 shrink-0 items-center justify-center text-[var(--app-muted)]">
        <ChevronIcon className="h-4 w-4" />
      </span>
    </li>
  );
}
