/**
 * 【v47 / v55 / v56 · v58/T03】Filza 式底部图标任务栏：工作区页面内 fixed，位于全局 TabBar 之上（z-30 < z-40）。
 * 【v58/Q2】底部「删除 / 移动」仅多选态恢复两格（常态栏保持 5 格不变，避免 iOS 窄屏拥挤）；
 * 图标复用 FMIcons.DeleteIcon / MoveIcon，不新建图标；不恢复复制/剪切/粘贴。
 * 【v66】多选态「重命名」格：onRename 可选，传入才渲染（旧调用点契约零破坏）；
 * canRename=false 时仍可点走 onDisabledHint('重命名')，与删除/移动一致；图标用纯文字「Aa」，不新增图标文件。
 * 常态承载：选择 / 排序 / 上传 / 打包所选 / 压缩所选（5 格，逐字不动）；
 * 多选态承载：全选⇄清空勾选（toggle 单按钮）/ 反选 / 压缩 / 删除 / 移动 / 重命名 / 完成（6+N 格）；
 *   未提供 onToggleSelectAll 时回退旧「全选 + 清空勾选」兼容格（7+N 格）。
 * 【v55/T02】全选 + 清空勾选合并为 toggle 单按钮，作用域镜像；
 * clear('all') 仍只在右上角 ⋯ 菜单，本栏 toggle 绝不接 clear('all')。
 * 【v48/T03】「更多操作」统一收口到 FMNavBar 右上角 ⋯；onMore 仅保留为可选弃用 prop。
 * 「打包所选」textContent 逐字不变；disabled 改为「可点 + 明确 toast」，杜绝静默点不动。
 * 【v50/T01】两副栏共用 BAR_CLASS：sticky → fixed，bottom 由 .fm-task-bar 统一声明，z-30 不变。
 * 【v52/T02】底部「搜索」格移除（与顶部 FMSearchBar 重复）；onSearch 保留为可选弃用壳。
 */
import type { ReactElement } from 'react';
import {
  CompressIcon,
  DeleteIcon,
  MoveIcon,
  PackIcon,
  SelectIcon,
  SortIcon,
  UploadIcon,
} from './FMIcons';

/** 【v50/T01】常态 5 格与多选 6~7 格共用，杜绝两处定位漂移。 */
const BAR_CLASS = 'fm-task-bar fixed z-30';

export interface FMTaskBarProps {
  clipboardCount: number;
  multiSelectMode: boolean;
  canPaste: boolean;
  canCompress: boolean;
  onSelect: () => void;
  onSort: () => void;
  /** 【v52/T02】已弃用：底部搜索格不再渲染，保留 prop 兼容旧调用点。 */
  onSearch?: () => void;
  onUpload: () => void;
  /** 【v48/T03】已弃用：FM 页面不再渲染底部「更多操作」，统一由 ⋯ 打开；保留可选避免外部调用编译失败。 */
  onMore?: () => void;
  onPack: () => void;
  /** 【v56/BugFix】已弃用：底部粘贴格不再渲染，保留 prop 兼容旧调用点；长按菜单入口不变。 */
  onPaste: () => void;
  onCompress: () => void;
  /** 【v58/T03】多选态删除格：canDelete=false 时仍可点，走 onDisabledHint('删除')。 */
  canDelete?: boolean;
  onDelete?: () => void;
  /** 【v55/T02】多选栏全选⇄清空 toggle；未提供时回退旧 onSelectAll/onClear 渲染。 */
  allSelected?: boolean;
  /** 【v55/T02】空集合时 toggle 仍可点，走 onDisabledHint('全选') 提示。 */
  canToggleSelectAll?: boolean;
  onToggleSelectAll?: () => void;
  /** 【v47/T02】多选态旧项；未传时对应按钮不渲染。 */
  onSelectAll?: () => void;
  onInvert?: () => void;
  /** 【v56/BugFix】已弃用：底部复制/剪切格不再渲染，保留 prop 兼容旧调用点。 */
  onCopy?: () => void;
  onCut?: () => void;
  /** 【v58/T03】多选态移动格：canMove=false 时仍可点，走 onDisabledHint('移动')。 */
  onMove?: () => void;
  /** 【v66】多选态重命名格：仅传入 onRename 时渲染；canRename=false 时仍可点走 onDisabledHint('重命名')。 */
  onRename?: () => void;
  canRename?: boolean;
  onClear?: () => void;
  onDone?: () => void;
  canCopy?: boolean;
  canMove?: boolean;
  /** 【v47/T04】不可用态点击时给出明确提示，而不是 disabled 静默吞点击。 */
  onDisabledHint?: (label: string) => void;
}

interface TaskButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  badge?: number;
  children: ReactElement;
  onDisabledHint?: (label: string) => void;
}

function TaskButton({
  label,
  onClick,
  disabled = false,
  active = false,
  badge,
  children,
  onDisabledHint,
}: TaskButtonProps): ReactElement {
  return (
    <button
      type="button"
      className={`fm-task-btn tap-target relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] leading-none transition ${
        active ? 'bg-brand-500/15 text-brand-600' : 'text-[var(--app-muted)]'
      } ${disabled ? 'fm-tap-disabled opacity-40' : ''}`}
      aria-label={label}
      aria-disabled={disabled}
      onClick={() => {
        if (disabled) {
          onDisabledHint?.(label);
          return;
        }
        onClick();
      }}
    >
      {children}
      <span className="whitespace-nowrap">{label}</span>
      {typeof badge === 'number' && badge > 0 && (
        <span
          className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[9px] font-semibold text-white"
          aria-hidden="true"
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
}

export default function FMTaskBar({
  multiSelectMode,
  canCompress,
  onSelect,
  onSort,
  onUpload,
  onPack,
  onCompress,
  canDelete = false,
  onDelete,
  allSelected = false,
  canToggleSelectAll = true,
  onToggleSelectAll,
  onSelectAll = () => undefined,
  onInvert = () => undefined,
  onClear = () => undefined,
  onDone = () => undefined,
  canMove = false,
  onMove,
  canRename = false,
  onRename,
  onDisabledHint,
}: FMTaskBarProps): ReactElement {
  if (multiSelectMode) {
    return (
      <div className={BAR_CLASS} aria-label="文件管理多选任务栏">
        {typeof onToggleSelectAll === 'function' ? (
          <TaskButton
            label={allSelected ? '清空勾选' : '全选'}
            onClick={onToggleSelectAll}
            disabled={!canToggleSelectAll}
            onDisabledHint={onDisabledHint}
          >
            <SelectIcon className="h-5 w-5" />
          </TaskButton>
        ) : (
          <TaskButton label="全选" onClick={onSelectAll} onDisabledHint={onDisabledHint}>
            <SelectIcon className="h-5 w-5" />
          </TaskButton>
        )}
        <TaskButton label="反选" onClick={onInvert} onDisabledHint={onDisabledHint}>
          <SortIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="压缩" onClick={onCompress} disabled={!canCompress} onDisabledHint={onDisabledHint}>
          <CompressIcon className="h-5 w-5" />
        </TaskButton>
        {/* 【v58/T03】删除 / 移动仅多选态渲染；props 缺省时不渲染，旧 mock 挂载契约零破坏。 */}
        {typeof onDelete === 'function' && (
          <TaskButton
            label="删除"
            onClick={onDelete}
            disabled={!canDelete}
            onDisabledHint={onDisabledHint}
          >
            <DeleteIcon className="h-5 w-5" />
          </TaskButton>
        )}
        {typeof onMove === 'function' && (
          <TaskButton
            label="移动"
            onClick={onMove}
            disabled={!canMove}
            onDisabledHint={onDisabledHint}
          >
            <MoveIcon className="h-5 w-5" />
          </TaskButton>
        )}
        {/* 【v66】重命名：复用已有按钮契约，未传 onRename 的旧调用点不渲染；文字图标不新增图标文件。 */}
        {typeof onRename === 'function' && (
          <TaskButton
            label="重命名"
            onClick={onRename}
            disabled={!canRename}
            onDisabledHint={onDisabledHint}
          >
            <span className="text-base font-semibold leading-none" aria-hidden="true">Aa</span>
          </TaskButton>
        )}
        {typeof onToggleSelectAll !== 'function' && (
          <TaskButton label="清空勾选" onClick={onClear} onDisabledHint={onDisabledHint}>
            <SelectIcon className="h-5 w-5" />
          </TaskButton>
        )}
        <TaskButton label="完成" onClick={onDone} onDisabledHint={onDisabledHint}>
          <SelectIcon className="h-5 w-5" />
        </TaskButton>
      </div>
    );
  }

  return (
    <div className={BAR_CLASS} aria-label="文件管理任务栏">
      <TaskButton label="选择" onClick={onSelect}>
        <SelectIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="排序" onClick={onSort}>
        <SortIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="上传" onClick={onUpload}>
        <UploadIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton label="打包所选" onClick={onPack}>
        <PackIcon className="h-5 w-5" />
      </TaskButton>
      <TaskButton
        label="压缩所选"
        onClick={onCompress}
        disabled={!canCompress}
        onDisabledHint={onDisabledHint}
      >
        <CompressIcon className="h-5 w-5" />
      </TaskButton>
    </div>
  );
}
