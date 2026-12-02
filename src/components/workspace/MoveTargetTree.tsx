/**
 * 【v59/T03 · v61/T04】Filza 式移动目标选择器：单一真实树。
 *
 * 只渲染当前层真实目录（典型 10~50 行），根层为全部挂载点；
 * 归档根 / 合成目录 / 跨模组二次确认全部下线；终点即目标目录节点 ref，移动后必然可见。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import Portal from '../ui/Portal';
import type { LocalMod, NodeRef, SortMode } from '../../types/workspace';
import {
  cursorDisplayName,
  cursorNames,
  cursorTarget,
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

export interface MoveTargetTreeProps {
  sources: NodeRef[];
  mods: LocalMod[];
  sort: SortMode;
  /** 页面负责单源/多源分流、toast 与关闭；组件只管选层与防重入。 */
  onConfirm: (target: NodeRef, legacyIndex?: unknown) => Promise<void>;
  onCancel: () => void;
  /** 【v61】旧归档索引 getter 仅为旧调用签名兼容保留，生产逻辑完全不读取。 */
  defaultArchive?: boolean;
  getMoveArchiveIndex?: () => unknown;
}

interface MoveTargetRowProps {
  entry: MoveTargetEntry;
  isMoving: boolean;
  onOpen: (entry: MoveTargetEntry) => void;
}

/** 行组件 memo：避免每次点击重渲整层。 */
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
  sort,
  onConfirm,
  onCancel,
}: MoveTargetTreeProps): ReactElement {
  const [cursor, setCursor] = useState<MoveCursor>({ kind: 'root' });
  const [isMoving, setIsMoving] = useState(false);
  const movingRef = useRef(false);
  const mountedRef = useRef(true);

  // 关闭即卸载；卸载后不再 setState。
  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const entries = useMemo(
    () => listMoveChildren(mods, cursor, null, sources, sort),
    [mods, cursor, sources, sort],
  );
  const names = useMemo(() => cursorNames(cursor, mods), [cursor, mods]);
  const displayName = useMemo(() => cursorDisplayName(cursor, mods), [cursor, mods]);
  const target = useMemo(() => cursorTarget(cursor), [cursor]);
  const blocked = target !== null && sources.some((source) => isInSubtree(source, target, mods));

  const handleOpen = useCallback((entry: MoveTargetEntry): void => {
    if (movingRef.current) {
      return;
    }
    setCursor(pushMoveCursor(cursor, entry));
  }, [cursor]);

  const handleJump = useCallback((index: number): void => {
    if (movingRef.current) {
      return;
    }
    setCursor(jumpMoveCursor(cursor, index));
  }, [cursor]);

  const handleConfirm = useCallback(async (): Promise<void> => {
    if (movingRef.current || target === null || blocked) {
      return;
    }
    movingRef.current = true;
    setIsMoving(true);
    try {
      await onConfirm(target);
    } catch {
      // 失败提示由页面 action 层统一 toast，此处不重复。
    } finally {
      if (mountedRef.current) {
        movingRef.current = false;
        setIsMoving(false);
      }
    }
  }, [target, blocked, onConfirm]);

  const canConfirm = target !== null && !blocked && !isMoving;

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
              path={cursor.kind === 'mount' ? cursor.path : []}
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
                key={refToKey(entry.ref)}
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
        </div>
      </div>
    </Portal>
  );
}
