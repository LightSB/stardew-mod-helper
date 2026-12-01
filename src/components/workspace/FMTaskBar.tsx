/**
 * 【v47】Filza 式底部图标任务栏：工作区页面内 sticky，位于全局 TabBar 之上（z-30 < z-40）。
 * 常态承载：选择 / 搜索 / 排序 / 上传 / 打包所选 / 粘贴 / 压缩（7 格均分）；
 * 多选态承载：全选 / 反选 / 复制 / 剪切 / 移动 / 压缩 / 清空勾选 / 完成（8 格不变）。
 * 【v48/T03】「更多操作」统一收口到 FMNavBar 右上角 ⋯；onMore 仅保留为可选弃用 prop。
 * 「打包所选」textContent 逐字不变；disabled 改为「可点 + 明确 toast」，杜绝静默点不动。
 * 【v50/T01】两副栏共用 BAR_CLASS：sticky → fixed，bottom 由 .fm-task-bar 统一声明，z-30 不变。
 * 【v52/T02】底部「搜索」格移除（与顶部 FMSearchBar 重复）；onSearch 保留为可选弃用壳。
 */
import type { ReactElement } from 'react';
import {
  CompressIcon,
  MoreIcon,
  PackIcon,
  PasteIcon,
  SearchIcon,
  SelectIcon,
  SortIcon,
  UploadIcon,
} from './FMIcons';

// 【v52/T02】底部搜索格已移除；SearchIcon 保留为弃用兼容 import（工程开启 noUnusedLocals）。
void SearchIcon;

/** 【v50/T01】常态 7 格与多选 8 格共用，杜绝两处定位漂移。 */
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
  onPaste: () => void;
  onCompress: () => void;
  /** 【v47/T02】多选态 8 项；未传时对应按钮不渲染。 */
  onSelectAll?: () => void;
  onInvert?: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onMove?: () => void;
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
  clipboardCount,
  multiSelectMode,
  canPaste,
  canCompress,
  onSelect,
  onSort,
  onUpload,
  onPack,
  onPaste,
  onCompress,
  onSelectAll = () => undefined,
  onInvert = () => undefined,
  onCopy = () => undefined,
  onCut = () => undefined,
  onMove = () => undefined,
  onClear = () => undefined,
  onDone = () => undefined,
  canCopy = false,
  canMove = false,
  onDisabledHint,
}: FMTaskBarProps): ReactElement {
  if (multiSelectMode) {
    return (
      <div className={BAR_CLASS} aria-label="文件管理多选任务栏">
        <TaskButton label="全选" onClick={onSelectAll} onDisabledHint={onDisabledHint}>
          <SelectIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="反选" onClick={onInvert} onDisabledHint={onDisabledHint}>
          <SortIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="复制" onClick={onCopy} disabled={!canCopy} onDisabledHint={onDisabledHint}>
          <PasteIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="剪切" onClick={onCut} disabled={!canCopy} onDisabledHint={onDisabledHint}>
          <PasteIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="移动" onClick={onMove} disabled={!canMove} onDisabledHint={onDisabledHint}>
          <MoreIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="压缩" onClick={onCompress} disabled={!canCompress} onDisabledHint={onDisabledHint}>
          <CompressIcon className="h-5 w-5" />
        </TaskButton>
        <TaskButton label="清空勾选" onClick={onClear} onDisabledHint={onDisabledHint}>
          <SelectIcon className="h-5 w-5" />
        </TaskButton>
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
        label="粘贴到此处"
        onClick={onPaste}
        disabled={!canPaste}
        badge={clipboardCount}
        onDisabledHint={onDisabledHint}
      >
        <PasteIcon className="h-5 w-5" />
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
