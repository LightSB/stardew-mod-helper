import { useMemo, useRef, useState } from 'react';
import { APP_CONFIG } from '../../config';
import { useApp } from '../../hooks/useAppState';
import { useRestoreScroll } from '../../hooks/useRestoreScroll';
import { useToast } from '../../hooks/useToast';
import type { ExportFormat } from '../../services/exportService';
import type { BatchSuffixSummary, FolderTreeUiState, LocalMod, SortMode } from '../../types/workspace';
import { isRealMod } from '../../types/workspace';
import { formatFileSize } from '../../utils/format';
import {
  buildFolderTree,
  collectDescendantKeys,
  getFolderCheckStateByModIds,
  resolveCheckModIds,
  resolveCheckedModIdSet,
  type FolderTreeNode,
} from '../../utils/folderTree';
import { compareNodesBySort, nextSortMode } from '../../utils/librarySort';
import { collectOutdatedModIds } from '../../utils/outdatedMods';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import BatchSuffixDialog from './BatchSuffixDialog';
import FileTreeExplorer from './FileTreeExplorer';
import FolderTreeNodeRow from './FolderTreeNodeRow';
import LibraryActionsMenu from './LibraryActionsMenu';
import UploadZone from './UploadZone';

interface LocalModLibraryProps {
  onGoPack: () => void;
}

const DEFAULT_FOLDER_TREE_UI: FolderTreeUiState = {
  checkedFolderKeys: [],
  expandMode: 'default',
  expandedOverrides: {},
};

/** 分段①：上传 + 范围检测 + 四态排序 + 真实层级文件夹树 + 模组卡片。 */
export default function LocalModLibrary({ onGoPack }: LocalModLibraryProps) {
  const { state, actions } = useApp();
  // 【v15/R1】关闭浏览后回到进入前的列表位置；浏览态下 enabled=false，不消费存档。
  useRestoreScroll(state.libraryScrollY, state.explorer.modId === null, () =>
    actions.setLibraryScrollY(0),
  );
  const { pushToast } = useToast();
  // 【v52/T02】按 ID 勾选卡片与 showIds 局部态已移除；APP_CONFIG.storageKeys.showIds 常量保留兼容。
  const [exportFormat, setExportFormat] = useState<ExportFormat>('md');
  const [batchSuffixOpen, setBatchSuffixOpen] = useState(false);
  /** 【v14】两个入口共用同一弹窗，仅作用范围不同；全改入口保持原行为。 */
  const [batchScope, setBatchScope] = useState<'all' | 'selected'>('all');
  /** 【v23】检测开始瞬间记录分母；APPLY_UPDATE_RESULT 会逐条缩短 checkingIds。 */
  const checkingTotalRef = useRef(0);

  const handleBatchSuffix = async (suffix: string): Promise<BatchSuffixSummary> => {
    const summary = batchScope === 'selected'
      ? await actions.appendNameSuffixToSelected(suffix)
      : await actions.appendNameSuffixToAll(suffix);
    pushToast(
      `已更新 ${summary.updated} 个，跳过 ${summary.skipped + summary.failed} 个（其中失败 ${summary.failed} 个）`,
      summary.failed > 0 ? 'info' : 'success',
    );
    return summary;
  };

  const batchMods = useMemo<LocalMod[]>(
    () => (batchScope === 'selected'
      ? state.localMods.filter((mod) => isRealMod(mod) && state.selectedPackIds.includes(mod.id))
      : state.localMods.filter(isRealMod)),
    [batchScope, state.localMods, state.selectedPackIds],
  );
  const batchSampleName = batchMods.length > 0
    ? String(batchMods[0].name ?? '').trim()
    : '';

  const sort: SortMode = state.librarySort ?? 'name';
  const folderTreeUi: FolderTreeUiState = state.folderTreeUi ?? DEFAULT_FOLDER_TREE_UI;

  /** 【v23】树结构只随本地模组变化重建；排序/勾选/折叠仅改变展示与范围。 */
  const tree = useMemo(() => buildFolderTree(state.localMods), [state.localMods]);
  const checkedKeys = useMemo(
    () => new Set(folderTreeUi.checkedFolderKeys),
    [folderTreeUi.checkedFolderKeys],
  );
  const targetLocalIds = useMemo(
    () => resolveCheckModIds(tree, checkedKeys),
    [tree, checkedKeys],
  );
  /** 【v26/A2】检测与文件夹勾选框的点击语义只认 checkedFolderKeys 解析出的实际模组。 */
  const folderCheckedModIds = useMemo(
    () => resolveCheckedModIdSet(tree, checkedKeys),
    [tree, checkedKeys],
  );
  /**
   * 【v33】展示用三态集合 = 文件夹勾选解析集 ∪ 打包选中集。
   * 仅用于复选框显示，不参与检测范围，也不写回任何勾选状态。
   */
  const checkedModIds = useMemo(
    () => new Set<string>([...folderCheckedModIds, ...state.selectedPackIds]),
    [folderCheckedModIds, state.selectedPackIds],
  );
  /** 【v33】同一文件夹内置顶的模组集合，排序键仍由 FolderTreeNodeRow 内部处理。 */
  const pinnedModIds = useMemo(
    () => new Set<string>(state.selectedPackIds),
    [state.selectedPackIds],
  );
  const rootNodes = useMemo(
    () => [...tree.roots].sort((a, b) => compareNodesBySort(a, b, sort)),
    [tree.roots, sort],
  );

  const handleToggleFolderCheck = (node: FolderTreeNode): void => {
    // 已全选（覆盖完整）时点击 = 清空整棵子树；否则 = 全选整棵子树。
    const fullyChecked = getFolderCheckStateByModIds(node, folderCheckedModIds) === 'checked';
    actions.setFolderCheck(collectDescendantKeys(node), !fullyChecked);
  };

  const checking = state.checkingIds.length > 0;
  // 【v44】检测分母只算真实模组：普通文件夹虽在库中可见，但不参与版本检测。
  const realModCount = state.localMods.filter(isRealMod).length;
  const total = checkingTotalRef.current > 0
    ? checkingTotalRef.current
    : Math.max(1, state.checkingIds.length);
  const done = Math.min(total, Math.max(0, total - state.checkingIds.length));
  const totalSize = state.localMods.reduce((sum, mod) => sum + mod.totalSize, 0);
  const overSoftLimit = totalSize > APP_CONFIG.librarySoftLimitBytes;

  return (
    <div className="space-y-4">
      <UploadZone />

      {state.explorer.modId !== null ? (
        <FileTreeExplorer />
      ) : (
        <section className="app-card p-4" aria-label="本地模组库">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--app-text)]">本地模组库</h2>
            <p className="text-[11px] text-[var(--app-muted)]">
              共 {state.localMods.length} 个模组与文件夹 · {formatFileSize(totalSize / 1024)} · 已勾选{' '}
              {state.selectedPackIds.length} 个
              {checkedKeys.size > 0 ? ` · 已选 ${checkedKeys.size} 个文件夹` : ''}
            </p>
          </div>

          {state.libraryLoadFailed === true && (
            <div
              role="alert"
              className="mt-3 rounded-xl px-3 py-2 text-[11px] leading-relaxed text-[var(--app-text)]"
              style={{ backgroundColor: 'var(--app-surface)' }}
            >
              本地库读取失败，已保存的模组未被删除。请点击下方「重试加载」。
              <button
                type="button"
                className="secondary-btn ml-2 h-8 px-3 text-[11px]"
                onClick={() => void actions.hydrateLibrary()}
              >
                重试加载
              </button>
            </div>
          )}

          {overSoftLimit && (
            <div
              role="status"
              className="mt-3 rounded-xl px-3 py-2 text-[11px] leading-relaxed text-[var(--app-muted)]"
              style={{ backgroundColor: 'var(--app-surface)' }}
            >
              本地库已超过 500MB，可能占用较多设备存储。可导出清单后清空本地库。
            </div>
          )}

          {!state.libraryHydrated ? (
            <div className="mt-3">
              <Skeleton count={2} />
            </div>
          ) : (
            <>
              {state.localMods.length > 0 && (
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    className="primary-btn h-11 w-full truncate whitespace-nowrap px-2 text-[11px]"
                    disabled={checking}
                    aria-label={checking ? undefined : checkedKeys.size > 0 ? `检测所选（${checkedKeys.size}）` : '检测全部'}
                    onClick={() => {
                      checkingTotalRef.current = checkedKeys.size === 0
                        ? realModCount
                        : targetLocalIds.length;
                      if (checkedKeys.size === 0) {
                        void actions.checkUpdates(false);
                      } else {
                        void actions.checkUpdates(false, targetLocalIds);
                      }
                    }}
                  >
                    {checking ? `检测中 ${done}/${total}` : checkedKeys.size > 0 ? `检测所选（${checkedKeys.size}）` : '检测全部'}
                  </button>
                  <button
                    type="button"
                    className="secondary-btn h-11 w-full truncate whitespace-nowrap px-2 text-[11px]"
                    disabled={state.selectedPackIds.length === 0}
                    onClick={onGoPack}
                  >
                    打包所选
                  </button>
                  <LibraryActionsMenu
                    sort={sort}
                    exportFormat={exportFormat}
                    onToggleSort={() => actions.setLibrarySort(nextSortMode(sort))}
                    onExportFormatChange={(format) => setExportFormat(format)}
                    onExport={(format) => actions.exportLibrary(format)}
                    onClear={() => actions.clearLocalLibrary()}
                    onBatchAppendSuffix={() => {
                      setBatchScope('all');
                      setBatchSuffixOpen(true);
                    }}
                    batchSuffixDisabled={state.localMods.length === 0}
                    onBatchAppendSuffixSelected={() => {
                      setBatchScope('selected');
                      setBatchSuffixOpen(true);
                    }}
                    selectedCount={state.selectedPackIds.length}
                    selectedSuffixDisabled={
                      state.localMods.length === 0 || state.selectedPackIds.length === 0
                    }
                    onCopyOutdatedIds={() => void actions.copyOutdatedIds()}
                    outdatedCount={collectOutdatedModIds(state.localMods).length}
                  />
                </div>
              )}

              {state.localMods.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    title={state.libraryLoadFailed === true ? '本地库暂时无法读取' : '本地模组库还是空的'}
                    description={state.libraryLoadFailed === true
                      ? '已保存的模组仍在设备上，未被删除。请点上方「重试加载」，或刷新页面后重试。'
                      : '上传 Mods 文件夹打包的 zip 开始管理。模组文件已保存在本机浏览器（IndexedDB），刷新后仍在。'}
                    illustration={false}
                  />
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {rootNodes.map((node) => (
                    <FolderTreeNodeRow
                      key={node.key}
                      node={node}
                      depth={0}
                      sort={sort}
                      checkedKeys={checkedKeys}
                      checkedModIds={checkedModIds}
                      pinnedModIds={pinnedModIds}
                      expandMode={folderTreeUi.expandMode}
                      expandedOverrides={folderTreeUi.expandedOverrides}
                      onToggleCheck={handleToggleFolderCheck}
                      onToggleExpand={(key) => actions.toggleFolderExpand(key)}
                    />
                  ))}
                  {tree.ungrouped.subtreeModIds.length > 0 && (
                    <FolderTreeNodeRow
                      node={tree.ungrouped}
                      depth={0}
                      sort={sort}
                      checkedKeys={checkedKeys}
                      checkedModIds={checkedModIds}
                      pinnedModIds={pinnedModIds}
                      expandMode={folderTreeUi.expandMode}
                      expandedOverrides={folderTreeUi.expandedOverrides}
                      onToggleCheck={handleToggleFolderCheck}
                      onToggleExpand={(key) => actions.toggleFolderExpand(key)}
                    />
                  )}
                </div>
              )}

              {batchSuffixOpen && (
                <BatchSuffixDialog
                  mods={batchMods}
                  total={batchMods.length}
                  scope={batchScope}
                  sampleName={batchSampleName}
                  onCancel={() => setBatchSuffixOpen(false)}
                  onConfirm={handleBatchSuffix}
                />
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
