/**
 * 【v46 / v55】长按 / ⓘ 共用的节点操作菜单。8 项文案逐字不变：
 * 选择/复制/剪切/移动/压缩/改名/下载/删除；【v55/T02】新增可选「粘贴到此处」。
 * 只做事件转发，动作回调由 FileManagerPage 提供，全部只写第五套勾选。
 *
 * 【v55/T02】排版：头部（类型图标 + 名称 + 徽标 + 关闭）→「操作」2 列图标宫格
 * → border-t 分隔的「危险操作」删除整行置底，避免与普通操作误触。
 * 容器仍为 Portal + fixed inset-0 z-50，role/aria-label/遮罩关闭/item.run 前 onClose 全部不变。
 */
import type { ReactElement } from 'react';
import type { VirtualNode } from '../../types/workspace';
import Portal from '../ui/Portal';
import {
  CompressIcon,
  CopyIcon,
  CutIcon,
  DeleteIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  MoveIcon,
  PasteToIcon,
  RenameIcon,
  SelectIcon,
} from './FMIcons';

export interface FMNodeMenuProps {
  node: VirtualNode;
  onClose: () => void;
  onSelect?: () => void;
  /** 【v55/T02】可选：剪贴板非空且当前目录可写才传入，渲染「粘贴到此处」。 */
  onPaste?: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onMove?: () => void;
  onCompress?: () => void;
  onRename?: () => void;
  onDownload?: () => void;
  onDelete?: () => void;
}

interface MenuItem {
  label: string;
  run?: () => void;
  danger?: boolean;
  icon: ReactElement;
}

/** 单项图标（零 emoji，全部 aria-hidden，由 MenuItem 的 aria-label 承担语义）。 */
function iconFor(label: string): ReactElement {
  switch (label) {
    case '选择': return <SelectIcon className="h-5 w-5" />;
    case '粘贴到此处': return <PasteToIcon className="h-5 w-5" />;
    case '复制': return <CopyIcon className="h-5 w-5" />;
    case '剪切': return <CutIcon className="h-5 w-5" />;
    case '移动': return <MoveIcon className="h-5 w-5" />;
    case '压缩': return <CompressIcon className="h-5 w-5" />;
    case '改名': return <RenameIcon className="h-5 w-5" />;
    case '下载': return <DownloadIcon className="h-5 w-5" />;
    case '删除': return <DeleteIcon className="h-5 w-5" />;
    default: return <FolderIcon className="h-5 w-5" />;
  }
}

/** 头部类型徽标：模组 / 文件夹 / 文件。 */
function typeBadge(node: VirtualNode): string {
  if (node.isMountPoint) {
    return '模组';
  }
  return node.kind === 'file' ? '文件' : '文件夹';
}

export default function FMNodeMenu({
  node,
  onClose,
  onSelect,
  onPaste,
  onCopy,
  onCut,
  onMove,
  onCompress,
  onRename,
  onDownload,
  onDelete,
}: FMNodeMenuProps): ReactElement {
  // 文案冻结：8 项原文案逐字不变；新增「粘贴到此处」沿用底栏同文案。
  const actions: MenuItem[] = [
    { label: '选择', run: onSelect, icon: iconFor('选择') },
    { label: '粘贴到此处', run: onPaste, icon: iconFor('粘贴到此处') },
    { label: '复制', run: onCopy, icon: iconFor('复制') },
    { label: '剪切', run: onCut, icon: iconFor('剪切') },
    { label: '移动', run: onMove, icon: iconFor('移动') },
    { label: '压缩', run: onCompress, icon: iconFor('压缩') },
    { label: '改名', run: onRename, icon: iconFor('改名') },
    { label: '下载', run: onDownload, icon: iconFor('下载') },
  ].filter((item) => typeof item.run === 'function');
  const danger: MenuItem[] = [{ label: '删除', run: onDelete, danger: true, icon: iconFor('删除') }]
    .filter((item) => typeof item.run === 'function');

  const renderItem = (item: MenuItem, dangerStyle = false): ReactElement => (
    <button
      key={item.label}
      type="button"
      role="menuitem"
      className={dangerStyle
        ? 'tap-target flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--app-error, #dc2626)]'
        : 'tap-target flex min-w-0 items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[12px] text-[var(--app-text)]'}
      style={dangerStyle ? { background: 'var(--chip-error-bg, rgba(244, 63, 94, 0.1))' } : undefined}
      onClick={() => {
        onClose();
        item.run?.();
      }}
      aria-label={`${item.label} ${node.name}`}
    >
      <span className="shrink-0" aria-hidden="true">{item.icon}</span>
      <span className="min-w-0 truncate">{item.label}</span>
    </button>
  );

  return (
    <Portal>
      <div className="fixed inset-0 z-50" role="presentation" onClick={onClose}>
        <div className="absolute inset-0" style={{ backgroundColor: 'rgba(15, 23, 42, 0.32)' }} />
        <div
          className="app-card fm-node-menu absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          role="dialog"
          aria-modal="true"
          aria-label={`操作 ${node.name}`}
          onClick={(event) => event.stopPropagation()}
        >
          {/* 头部：类型图标 + 名称 + 徽标 + 关闭 */}
          <div className="flex items-center gap-2 border-b px-3 py-2.5" style={{ borderColor: 'var(--app-border)' }}>
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${node.kind === 'file' ? 'text-[var(--app-muted)]' : 'text-[#2f7bf6]'}`}
              aria-hidden="true"
            >
              {node.kind === 'file' ? <FileIcon className="h-6 w-6" /> : <FolderIcon className="h-6 w-6" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-[var(--app-text)]">{node.name}</p>
              <span className="chip chip--muted mt-0.5">{typeBadge(node)}</span>
            </div>
            <button
              type="button"
              className="tap-target shrink-0 rounded-lg px-2 text-[11px] text-[var(--app-muted)]"
              onClick={onClose}
              aria-label="关闭操作菜单"
            >
              关闭
            </button>
          </div>

          {/* 操作区：2 列图标宫格 */}
          <div role="group" aria-label="操作" className="fm-node-menu-grid">
            {actions.map((item) => renderItem(item))}
          </div>

          {/* 危险操作：分隔置底，删除独占整行 */}
          {danger.length > 0 && (
            <div className="fm-node-menu-danger" role="group" aria-label="危险操作">
              {danger.map((item) => renderItem(item, true))}
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}
