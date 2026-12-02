/**
 * 【v59/T03/P0】Filza 式移动目标选择器。
 *
 * 只渲染当前层（典型 10~50 行），彻底替代 v58 的全库拍平 <ul>。
 * 根层「归档根 + 挂载点」并列（Q1）；归档索引惰性构建，挂载点浏览零构建；
 * 底部固定确认 + 自环禁用 + movingRef/isMoving 双重防重入（点多次不再叠乘事务）。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import Portal from '../ui/Portal';
import type { LocalMod, NodeRef, SortMode } from '../../types/workspace';
import { archiveRef, isArchiveRef, type ArchiveIndex } from '../../utils/archiveTree';
import {
  cursorDisplayName,
  cursorNames,
  cursorTarget,
  isArchiveRootRef,
  jumpMoveCursor,
  listMoveChildren,
  pushMoveCursor,
  type MoveCursor,
  type MoveTargetEntry,
} from '../../utils/moveTargetTree';
import { isInSubtree, refToKey } from '../../utils/virtualFS';
import Breadcrumb from './Breadcrumb';
import { ChevronIcon, FolderIcon } from './FMIcons';

const SELF_MESSAGE = '不能将文件夹移动到自身或其子目录中';
/** Q3：归档根可移动（v58 能力不回退），但需二次确认，避免误把内容散落到各模组根。 */
const ARCHIVE_ROOT_CONFIRM = '确定移动到归档根？系统会按各模组的原始目录写入对应文件夹。';

export interface MoveTargetTreeProps {
  /** 已展开的真实源 ref（合成目录由页面 resolveArchiveNodeRefs 展开）。 */
  sources: NodeRef[];
  mods: LocalMod[];
  /** Q1：默认入口跟随当前 view——归档视图先展开归档根，否则先看到挂载点。 */
  defaultArchive: boolean;
  sort: SortMode;
  /** 归档索引惰性获取：页面 useRef 缓存，挂载点浏览路径永不调用。 */
  getMoveArchiveIndex: () => ArchiveIndex | null;
  /** 页面负责单源/多源分流、toast 与关闭；组件只管选层与防重入。 */
  onConfirm: (target: NodeRef, archiveIndex: ArchiveIndex | null) => Promise<void>;
  onCancel: () => void;
}

interface MoveTargetRowProps {
  entry: MoveTargetEntry;
  isMoving: boolean;
  onOpen: (entry: MoveTargetEntry) => void;
}

/** 行组件 memo：避免每次点击重渲整层（v48/v58 memo 纪律延续）。 */
const MoveTargetRow = memo(function MoveTargetRow({
  entry,
  isMoving,
  onOpen,
}: MoveTargetRowProps): ReactElement {
  return (
    <li>
      <button
        type="button"
        className="tap-target fm-row tree-row flex w-full items-center gap-2 px-2 text-left text-xs text-[var(--app-text)]"
        aria-label={`进入 ${entry.name}`}
        aria-disabled={isMoving}
        onClick={() => {
          if (!isMoving) {
            onOpen(entry);
          }
        }}
      >
        <FolderIcon className="h-5 w-5 shrink-0 text-brand-500" />
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        <span className="shrink-0 text-[11px] text-[var(--app-muted)]">
          {entry.blocked ? '不可移入' : `${entry.count} 项`}
        </span>
        <ChevronIcon className="h-4 w-4 shrink-0 text-[var(--app-muted)]" />
      </button>
    </li>
  );
});

export default function MoveTargetTree({
  sources,
  mods,
  defaultArchive,
  sort,
  getMoveArchiveIndex,
  onConfirm,
  onCancel,
}: MoveTargetTreeProps): ReactElement {
  const [cursor, setCursor] = useState<MoveCursor>(() => (defaultArchive
    ? { kind: 'archive', path: '', targetRef: archiveRef('') }
    : { kind: 'root' }));
  const [archiveIndex, setArchiveIndex] = useState<ArchiveIndex | null>(
    () => (defaultArchive ? getMoveArchiveIndex() : null),
  );
  const [isMoving, setIsMoving] = useState(false);
  const movingRef = useRef(false);
  const mountedRef = useRef(true);

  // 关闭即卸载；卸载后不再 setState，归档索引引用由页面 closeMovePicker 一并清空。
  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const entries = useMemo(
    () => listMoveChildren(mods, cursor, archiveIndex, sources, sort),
    [mods, cursor, archiveIndex, sources, sort],
  );
  const names = useMemo(() => cursorNames(cursor, mods), [cursor, mods]);
  const displayName = useMemo(() => cursorDisplayName(cursor, mods), [cursor, mods]);
  const target = useMemo(() => cursorTarget(cursor), [cursor]);
  const blocked = target !== null && sources.some((source) => isInSubtree(source, target, mods));

  const handleOpen = useCallback((entry: MoveTargetEntry): void => {
    if (movingRef.current) {
      return;
    }
    const next = pushMoveCursor(cursor, entry);
    if (next.kind === 'archive' && archiveIndex === null) {
      // 首次进入归档根才构建；挂载点路径永不触发。
      setArchiveIndex(getMoveArchiveIndex());
    }
    setCursor(next);
  }, [cursor, archiveIndex, getMoveArchiveIndex]);

  const handleJump = useCallback((index: number): void => {
    if (movingRef.current) {
      return;
    }
    setCursor(jumpMoveCursor(cursor, index, archiveIndex));
  }, [cursor, archiveIndex]);

  const handleConfirm = useCallback(async (): Promise<void> => {
    if (movingRef.current || target === null || blocked) {
      return;
    }
    if (isArchiveRootRef(target) && !window.confirm(ARCHIVE_ROOT_CONFIRM)) {
      return;
    }
    movingRef.current = true;
    setIsMoving(true);
    try {
      await onConfirm(target, archiveIndex);
    } catch {
      // 失败提示由页面 action 层统一 toast，此处不重复。
    } finally {
      if (mountedRef.current) {
        movingRef.current = false;
        setIsMoving(false);
      }
    }
  }, [target, blocked, onConfirm, archiveIndex]);

  const canConfirm = target !== null && !blocked && !isMoving;
  const breadcrumbPath = cursor.kind === 'mount' ? cursor.path : [];

  return (
    <Portal>
      <div className="modal-mask" role="dialog" aria-modal="true" aria-label="移动目标">
        <div className="app-card modal-scroll w-full max-w-md p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--app-text)]">移动到文件夹</h3>
            <button
              type="button"
              className="secondary-btn text-xs"
              aria-disabled={isMoving}
              onClick={onCancel}
            >
              取消
            </button>
          </div>
          <div className="mt-2">
            <Breadcrumb
              path={breadcrumbPath}
              names={names}
              rootLabel="全部文件"
              onJump={handleJump}
            />
          </div>
          {isMoving && (
            <p className="mt-1 text-xs text-[var(--app-muted)]" role="status">正在移动，请稍候…</p>
          )}
          <ul className="fm-node-list mt-3" aria-label="当前文件夹的子文件夹">
            {entries.map((entry) => (
              <MoveTargetRow
                key={refToKey(entry.navRef)}
                entry={entry}
                isMoving={isMoving}
                onOpen={handleOpen}
              />
            ))}
          </ul>
          {entries.length === 0 && (
            <p className="mt-3 text-xs text-[var(--app-muted)]">当前文件夹没有可进入的子文件夹</p>
          )}
          <div className="move-target-footer mt-3 flex items-center gap-2">
            <button
              type="button"
              className="primary-btn flex-1 text-xs"
              disabled={!canConfirm}
              aria-label={displayName ? `移动到当前文件夹：${displayName}` : '移动到当前文件夹'}
              onClick={() => {
                void handleConfirm();
              }}
            >
              {displayName ? `移动到当前文件夹：${displayName}` : '移动到当前文件夹'}
            </button>
          </div>
          {target === null && (
            <p className="mt-1 text-xs text-[var(--app-muted)]">请先进入一个文件夹</p>
          )}
          {blocked && (
            <p className="mt-1 text-xs text-red-500" role="alert">{SELF_MESSAGE}</p>
          )}
          {target !== null && isArchiveRef(target) && isArchiveRootRef(target) && (
            <p className="mt-1 text-[11px] text-[var(--app-muted)]">归档根将按各模组原始目录写入</p>
          )}
        </div>
      </div>
    </Portal>
  );
}
