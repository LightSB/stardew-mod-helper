/**
 * 【v46】长按 / ⓘ 共用的节点操作菜单。按节点类型过滤，7 项文案逐字不变：
 * 复制/剪切/移动/压缩/改名/下载/删除；另加「选择」（进入多选，主理人拍板 #3）。
 * 只做事件转发，动作回调由 FileManagerPage 提供，全部只写第五套勾选。
 */
import type { ReactElement } from 'react';
import type { VirtualNode } from '../../types/workspace';
import Portal from '../ui/Portal';

export interface FMNodeMenuProps {
  node: VirtualNode;
  onClose: () => void;
  onSelect?: () => void;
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
}

export default function FMNodeMenu({
  node,
  onClose,
  onSelect,
  onCopy,
  onCut,
  onMove,
  onCompress,
  onRename,
  onDownload,
  onDelete,
}: FMNodeMenuProps): ReactElement {
  const items: MenuItem[] = [
    { label: '选择', run: onSelect },
    { label: '复制', run: onCopy },
    { label: '剪切', run: onCut },
    { label: '移动', run: onMove },
    { label: '压缩', run: onCompress },
    { label: '改名', run: onRename },
    { label: '下载', run: onDownload },
    { label: '删除', run: onDelete, danger: true },
  ].filter((item) => typeof item.run === 'function');

  return (
    <Portal>
      <div className="fixed inset-0 z-50" role="presentation" onClick={onClose}>
        <div className="absolute inset-0" style={{ backgroundColor: 'rgba(15, 23, 42, 0.32)' }} />
        <div
          className="app-card absolute left-1/2 top-1/2 w-[min(20rem,calc(100vw-3rem))] -translate-x-1/2 -translate-y-1/2 p-2"
          role="dialog"
          aria-modal="true"
          aria-label={`操作 ${node.name}`}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <h3 className="min-w-0 truncate text-xs font-semibold text-[var(--app-text)]">{node.name}</h3>
            <button
              type="button"
              className="tap-target rounded-lg px-2 text-[11px] text-[var(--app-muted)]"
              onClick={onClose}
              aria-label="关闭操作菜单"
            >
              关闭
            </button>
          </div>
          <ul role="menu" aria-label={`${node.name} 操作`}>
            {items.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  role="menuitem"
                  className={`tap-target flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] ${
                    item.danger
                      ? 'text-[var(--app-error, #dc2626)]'
                      : 'text-[var(--app-text)]'
                  }`}
                  onClick={() => {
                    onClose();
                    item.run?.();
                  }}
                  aria-label={`${item.label} ${node.name}`}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Portal>
  );
}
