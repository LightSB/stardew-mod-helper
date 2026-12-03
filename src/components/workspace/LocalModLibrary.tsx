import { useMemo, useState } from 'react';
import { APP_CONFIG } from '../../config';
import { useApp } from '../../hooks/useAppState';
import { useRestoreScroll } from '../../hooks/useRestoreScroll';
import type { ExportFormat } from '../../services/exportService';
import type { FolderTreeUiState } from '../../types/workspace';
import { formatFileSize } from '../../utils/format';
import {
  buildFolderTree,
  collectDescendantKeys,
  getFolderCheckStateByModIds,
  resolveCheckedModIdSet,
  type FolderTreeNode,
} from '../../utils/folderTree';
import { compareNodesBySort } from '../../utils/librarySort';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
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

/** 上传 + 固定 A–Z 真实层级文件夹树 + 模组卡片。 */
export default function LocalModLibrary({ onGoPack }: LocalModLibraryProps) {
  const { state, actions } = useApp();
  // 【v15/R1】关闭浏览后回到进入前的列表位置；浏览态下 enabled=false，不消费存档。
  useRestoreScroll(state.libraryScrollY, state.explorer.modId === null, () =>
    actions.setLibraryScrollY(0),
  );
  const [exportFormat, setExportFormat] = useState<ExportFormat>('md');

  const folderTreeUi: FolderTreeUiState = state.folderTreeUi ?? DEFAULT_FOLDER_TREE_UI;
  const tree = useMemo(() => buildFolderTree(state.localMods), [state.localMods]);
  const checkedKeys = useMemo(
    () => new Set(folderTreeUi.checkedFolderKeys),
    [folderTreeUi.checkedFolderKeys],
  );
  /** 【v26/A2】文件夹勾选框只认 checkedFolderKeys 解析出的实际模组。 */
  const folderCheckedModIds = useMemo(
    () => resolveCheckedModIdSet(tree, checkedKeys),
    [tree, checkedKeys],
  );
  /** 【v33】展示用集合 = 文件夹勾选解析集 ∪ 打包选中集。 */
  const checkedModIds = useMemo(
    () => new Set<string>([...folderCheckedModIds, ...state.selectedPackIds]),
    [folderCheckedModIds, state.selectedPackIds],
  );
  const rootNodes = useMemo(
    () => [...tree.roots].sort((a, b) => compareNodesBySort(a, b)),
    [tree.roots],
  );

  const handleToggleFolderCheck = (node: FolderTreeNode): void => {
    const fullyChecked = getFolderCheckStateByModIds(node, folderCheckedModIds) === 'checked';
    actions.setFolderCheck(collectDescendantKeys(node), !fullyChecked);
  };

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
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className="secondary-btn h-11 w-full truncate whitespace-nowrap px-2 text-[11px]"
                    disabled={state.selectedPackIds.length === 0}
                    onClick={onGoPack}
                  >
                    打包所选
                  </button>
                  <LibraryActionsMenu
                    exportFormat={exportFormat}
                    onExportFormatChange={(format) => setExportFormat(format)}
                    onExport={(format) => actions.exportLibrary(format)}
                    onClear={() => actions.clearLocalLibrary()}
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
                      checkedKeys={checkedKeys}
                      checkedModIds={checkedModIds}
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
                      checkedKeys={checkedKeys}
                      checkedModIds={checkedModIds}
                      expandMode={folderTreeUi.expandMode}
                      expandedOverrides={folderTreeUi.expandedOverrides}
                      onToggleCheck={handleToggleFolderCheck}
                      onToggleExpand={(key) => actions.toggleFolderExpand(key)}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
