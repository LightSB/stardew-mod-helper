import { useApp } from '../../hooks/useAppState';
import type { FMPath, FSTreeNode } from '../../types/workspace';

/** nodeId 路径 → 可读名称；任一级找不到即停止。 */
function resolveNames(tree: FSTreeNode[], path: string[]): string[] {
  const names: string[] = [];
  if (!Array.isArray(tree) || !Array.isArray(path)) {
    return names;
  }
  let level = tree;
  for (const id of path) {
    const node = level.find((item) => item?.nodeId === id && item.kind === 'dir');
    if (!node) {
      break;
    }
    names.push(node.name ?? '');
    level = Array.isArray(node.children) ? node.children : [];
  }
  return names;
}

export interface BreadcrumbProps {
  /** 【v45】传入 FM 虚拟路径时切换到 FM 导航语义；不传则完全保留 v50 的 explorer 行为。 */
  path?: FMPath;
  /** 【v45】与 path 对应的展示名，由 pathDisplayNames 计算。 */
  names?: string[];
  /** 【v45】首级标签，默认「全部文件」。 */
  rootLabel?: string;
  /** 【v45】index=-1 回虚拟根，index>=0 跳到第 index 级目录。 */
  onJump?: (index: number) => void;
}

/** 面包屑导航：点任一级返回；左侧"返回上级"由操作栏提供（R50）。 */
export default function Breadcrumb(props: BreadcrumbProps = {}) {
  const { state, actions } = useApp();

  // 【v45】FM 虚拟路径模式：名称由调用方给出，避免组件重复解析整棵树。
  if (props.path !== undefined) {
    const labels = Array.isArray(props.names) ? props.names : [];
    return (
      <nav className="breadcrumb" aria-label="文件浏览路径">
        <button
          type="button"
          className="tap-target shrink-0 rounded-lg px-2 text-xs font-semibold text-brand-500"
          onClick={() => props.onJump?.(-1)}
        >
          {props.rootLabel ?? '全部文件'}
        </button>
        {labels.map((name, index) => (
          <span key={`${index}:${name}`} className="flex min-w-0 items-center gap-1">
            <span aria-hidden="true" className="text-[var(--app-muted)]">/</span>
            <button
              type="button"
              className="tap-target min-w-0 truncate rounded-lg px-2 text-xs text-[var(--app-text)]"
              onClick={() => props.onJump?.(index)}
              aria-label={`返回到 ${name || '上一级'}`}
            >
              {name || '上一级'}
            </button>
          </span>
        ))}
      </nav>
    );
  }

  const { modId, path } = state.explorer;
  const safePath = Array.isArray(path) ? path : [];
  const mod = state.localMods.find((item) => item.id === modId);
  if (!mod) {
    return null;
  }
  const names = resolveNames(Array.isArray(mod.fileTree) ? mod.fileTree : [], safePath);

  return (
    <nav className="breadcrumb" aria-label="文件浏览路径">
      <button
        type="button"
        className="tap-target shrink-0 rounded-lg px-2 text-xs font-semibold text-brand-500"
        onClick={() => actions.openFolder(mod.id)}
      >
        模组根
      </button>
      {safePath.map((nodeId, index) => (
        <span key={nodeId} className="flex min-w-0 items-center gap-1">
          <span aria-hidden="true" className="text-[var(--app-muted)]">/</span>
          <button
            type="button"
            className="tap-target min-w-0 truncate rounded-lg px-2 text-xs text-[var(--app-text)]"
            onClick={() => actions.navigateInto(nodeId)}
            aria-label={`返回到 ${names[index] ?? '上一级'}`}
          >
            {names[index] ?? '上一级'}
          </button>
        </span>
      ))}
    </nav>
  );
}
