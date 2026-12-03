import { useState } from 'react';
import { useApp } from '../../hooks/useAppState';
import type { LocalMod } from '../../types/workspace';
import { formatFileSize } from '../../utils/format';
import { buildPackPlan } from '../../utils/packSelection';
import Portal from '../ui/Portal';
import ProgressBar from './ProgressBar';

/** 【v64/BugFix】单条勾选的统计：模组 + 真实子树文件数/字节数。 */
export interface PackSelectionEntry {
  mod: LocalMod;
  fileCount: number;
  totalSize: number;
}

/**
 * 【v64/BugFix】弹窗统计薄封装：与 useAppState.packSelected 共用 buildPackPlan 单一口径。
 * - FsRoot 模式：按 treeRootId 从唯一真实树取「含父链」子树再 computeStats；
 * - 无 FsRoot 的旧库：回退 mod.fileTree，同样递归统计（文件在子目录也算可打包）。
 * 只返回 fileCount>0 的有效模组；totalSize 由子树现算，不依赖索引字段是否已同步。
 */
export function collectPackSelection(
  localMods: LocalMod[],
  selectedIds: Set<string>,
): PackSelectionEntry[] {
  return buildPackPlan(localMods, selectedIds).map(({ mod, fileCount, totalSize }) => ({
    mod,
    fileCount,
    totalSize,
  }));
}

interface PackPanelProps {
  onGoLocal: () => void;
  /** 【v45】浮层模式：只改变容器，不改变任何按钮 / 确认 / Toast 文案。 */
  overlay?: boolean;
  onClose?: () => void;
}

/** 分段③：只保留"打包所选"+二次确认+进度（R43/R44；待下载清单随 R48 删除）。 */
export default function PackPanel({ onGoLocal, overlay = false, onClose }: PackPanelProps) {
  const { state, actions } = useApp();
  const [confirming, setConfirming] = useState(false);
  // 【v64/BugFix】统计改走 FsRoot 口径，与 packSelected 同源；不再读空的索引 mod.fileTree。
  const selection = collectPackSelection(state.localMods, new Set(state.selectedPackIds));
  const selectedMods: LocalMod[] = selection.map((entry) => entry.mod);
  const totalFiles = selection.reduce((sum, entry) => sum + entry.fileCount, 0);
  const totalSize = selection.reduce((sum, entry) => sum + entry.totalSize, 0);
  const busy = state.packProgress !== null && state.packProgress.phase !== 'done';

  const confirmPack = (): void => {
    setConfirming(false);
    void actions.packSelected();
  };

  const panel = (
    <section className="app-card p-4" aria-label="打包所选">
      <h2 className="text-sm font-semibold text-[var(--app-text)]">打包所选</h2>
      <p className="mt-1 text-xs leading-relaxed text-[var(--app-muted)]">
        仅打包已勾选的本地模组，编辑后的文件树层级会原样保留。模组文件全程在本地处理，刷新后仍在本机浏览器中。
      </p>
      <p className="mt-2 text-[11px] text-[var(--app-muted)]">
        已选 {selectedMods.length} 个模组 · {totalFiles} 个文件 · {formatFileSize(totalSize / 1024)}
      </p>
      {selectedMods.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {selectedMods.map((mod) => (
            <li key={mod.id} className="chip chip--prereq">{mod.name}</li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="secondary-btn flex-1 text-xs" onClick={onGoLocal}>
          去勾选模组
        </button>
        <button
          type="button"
          className="primary-btn flex-1 text-xs"
          disabled={selectedMods.length === 0 || busy}
          onClick={() => setConfirming(true)}
        >
          打包所选
        </button>
      </div>

      {confirming && (
        <div className="mt-3 rounded-xl border p-3" style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)' }} role="dialog" aria-label="确认打包">
          <p className="text-xs font-semibold text-[var(--app-text)]">确认打包以下模组？</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--app-muted)]">
            {selectedMods.map((mod) => mod.name).join('、')} · 共 {selectedMods.length} 个模组 /{' '}
            {totalFiles} 个文件 / {formatFileSize(totalSize / 1024)}。解压后把文件夹放进游戏的 Mods 目录即可使用。
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="secondary-btn flex-1 text-xs" onClick={() => setConfirming(false)}>
              取消
            </button>
            <button type="button" className="primary-btn flex-1 text-xs" onClick={confirmPack}>
              确认打包
            </button>
          </div>
        </div>
      )}

      <ProgressBar progress={state.packProgress} />
      {overlay && (
        <button
          type="button"
          className="secondary-btn mt-3 w-full text-xs"
          onClick={onClose}
          aria-label="关闭打包浮层"
        >
          关闭浮层
        </button>
      )}
    </section>
  );

  if (!overlay) {
    return panel;
  }
  return (
    <Portal>
      <div className="modal-mask" role="dialog" aria-modal="true" aria-label="打包所选浮层">
        <div className="pack-overlay-scroll w-full max-w-md">{panel}</div>
      </div>
    </Portal>
  );
}
