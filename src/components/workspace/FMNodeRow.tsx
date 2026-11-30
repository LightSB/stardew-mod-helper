import type { VirtualNode } from '../../types/workspace';
import { formatFileSize } from '../../utils/format';

interface FMNodeRowProps {
  node: VirtualNode;
  selected: boolean;
  onToggleSelect: (selected: boolean) => void;
  onOpen: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onDownload?: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onMove?: () => void;
  onCompress?: () => void;
}

/**
 * 【v45】文件管理器单行：第五套勾选框 + 类型图标 + 点击行为分派 + 行内操作。
 * 勾选只回调父级写 fmSelectedNodeKeys，绝不触碰 selectedPackIds / mod: / selectedUpdateIds / folderTreeUi。
 */
export default function FMNodeRow({
  node,
  selected,
  onToggleSelect,
  onOpen,
  onRename,
  onDelete,
  onDownload,
  onCopy,
  onCut,
  onMove,
  onCompress,
}: FMNodeRowProps) {
  const isDir = node.kind === 'dir';
  const actions = [
    { label: '复制', run: onCopy },
    { label: '剪切', run: onCut },
    { label: '移动', run: onMove },
    { label: '压缩', run: onCompress },
    { label: '改名', run: onRename },
    { label: '下载', run: onDownload },
    { label: '删除', run: onDelete },
  ].filter((item) => typeof item.run === 'function');

  return (
    <li className="tree-row">
      <label className="tap-target flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1 text-xs text-[var(--app-muted)]">
        <input
          type="checkbox"
          className="h-4 w-4 accent-brand-600"
          checked={selected}
          onChange={(event) => onToggleSelect(event.target.checked)}
          aria-label={`勾选 ${node.name}`}
        />
      </label>
      <button
        type="button"
        className="tap-target flex min-w-0 flex-1 items-center gap-2 px-2 text-left"
        onClick={onOpen}
        aria-label={isDir ? `进入文件夹 ${node.name}` : `查看文件 ${node.name}`}
      >
        <span aria-hidden="true" className="shrink-0 text-brand-500">
          {isDir ? '📁' : '📄'}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--app-text)]">{node.name}</span>
        {node.isMountPoint && (
          <span className="chip chip--muted shrink-0 text-[10px]">模组</span>
        )}
        <span className="shrink-0 text-[11px] text-[var(--app-muted)]">
          {isDir ? (node.isMountPoint ? '' : '文件夹') : formatFileSize(node.size / 1024)}
        </span>
      </button>
      {actions.map((item) => (
        <button
          key={item.label}
          type="button"
          className="tap-target shrink-0 px-2 text-[11px] text-[var(--app-muted)]"
          onClick={item.run}
          aria-label={`${item.label} ${node.name}`}
        >
          {item.label}
        </button>
      ))}
    </li>
  );
}
