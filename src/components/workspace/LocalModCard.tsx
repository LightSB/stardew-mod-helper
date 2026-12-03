import { useState, type CSSProperties } from 'react';
import { apiPath } from '../../config';
import { useApp } from '../../hooks/useAppState';
import { useToast } from '../../hooks/useToast';
import { findManifestPath, patchManifestName } from '../../services/zipService';
import { translateText, translationErrorMessage } from '../../services/translationService';
import { FS_ROOT_ID } from '../../config';
import type { LocalMod } from '../../types/workspace';
import { folderBackground } from '../../utils/folderBackground';
import { formatFileSize, formatModFullPath } from '../../utils/format';
import { findNode, findPathByNodeId, readBlobText } from '../../utils/fsTree';

/** 【R69/Q9】两态 chip：首检前由 lastCheckedAt===null 派生中性文本，不引入第三态枚举。 */
const statusMeta = {
  latest: { label: '已是最新版', className: 'chip chip--main' },
  outdated: { label: '有新版本', className: 'chip chip--version' },
} as const;

interface LocalModCardProps {
  mod: LocalMod;
  /** 【v29】树内卡片所处层级；不传时保持原 app-card 外观，兼容树外调用。 */
  depth?: number;
}

/**
 * 【v10.2 · 仅布局】名称+翻译按钮 → 原文件夹名 → 文件数/大小 → 状态行(状态/版本/ID) → 操作行。
 * R64/Q8：名称译文仅本会话局部 state，不 dispatch、不 saveMod、不写 manifest。
 * 勾选 / 翻译 / 检测 / 跳转 / 移除 handler 一律原样绑定；statusMeta 不白屏兜底保留。
 */
export default function LocalModCard({ mod, depth }: LocalModCardProps) {
  const { state, actions } = useApp();
  const { pushToast } = useToast();
  const selected = state.selectedPackIds.includes(mod.id);
  const updateSelected = Array.isArray(state.selectedUpdateIds) && state.selectedUpdateIds.includes(mod.id);
  const checking = state.checkingIds.includes(mod.id);
  const status = statusMeta[mod.updateStatus] ?? statusMeta.latest;
  /** 【v37/A3】降级结果绝不显示「已是最新版」，只显示「检测未完成」。 */
  const detectionIncomplete = mod.degraded === true && mod.updateStatus !== 'outdated';
  const primaryModId = Array.isArray(mod.nexusModIds) ? (mod.nexusModIds[0] ?? null) : null;
  const noteText = typeof mod.note === 'string' && mod.note.length > 0 ? mod.note : '';
  const versionText = typeof mod.version === 'string' && mod.version.trim().length > 0
    ? mod.version.trim()
    : '';

  const [nameTranslated, setNameTranslated] = useState('');
  const [translating, setTranslating] = useState(false);
  const [writing, setWriting] = useState(false);
  const displayingTranslated = nameTranslated.length > 0;
  // 【v64/T05】FsRoot 模式下目录路径由 treeRootId 在真实树上现算，移动后自动跟随。
  const fsRoot = (Array.isArray(state.localMods) ? state.localMods : []).find(
    (item) => item?.role === 'fs-root' || item?.id === FS_ROOT_ID,
  ) ?? null;
  const treePath = fsRoot && typeof mod.treeRootId === 'string'
    ? findPathByNodeId(fsRoot.fileTree, mod.treeRootId)
    : '';
  const fullPath = treePath.length > 0 ? treePath : formatModFullPath(mod);
  // 旧测试与旧数据的空目录文案为「—」；纯函数仍返回「模组根目录」兜底。
  const folderText = fullPath === '模组根目录' ? '—' : fullPath;
  const originalName = typeof mod.originalName === 'string' ? mod.originalName : '';
  // 树内卡片覆盖 app-card 的默认米白底；树外不传 depth 时完全维持原样。
  const cardStyle: CSSProperties | undefined =
    depth === undefined
      ? undefined
      : { background: folderBackground(depth), color: 'var(--app-text)' };

  const openModPage = (modId: number): void => {
    window.open(apiPath.modPage(modId), '_blank', 'noopener');
  };

  const handleTranslateName = (): void => {
    if (displayingTranslated) {
      setNameTranslated('');
      return;
    }
    const name = mod.name.trim();
    if (name.length === 0 || /[\u4e00-\u9fa5]/.test(name)) {
      pushToast('名称已是中文或为空，无需翻译', 'info');
      return;
    }
    if (translating) {
      return;
    }
    setTranslating(true);
    void translateText(name, 'zh-CN')
      .then((result) => {
        setNameTranslated(result.text);
      })
      .catch((err: unknown) => {
        // Q2：失败保留原文 + 轻量 Toast，不提供系统翻译引导
        pushToast(translationErrorMessage(err), 'error');
      })
      .finally(() => setTranslating(false));
  };

  /**
   * 【v12/R4a】译文写入 / 还原原名共用流程：只改 manifest 的 Name，
   * 原文由 writeManifest 按 O1–O3 存入 LocalMod.originalName，绝不写进文件内容。
   */
  const writeNameToManifest = async (targetName: string): Promise<void> => {
    // 【v64/T05】索引记录按 manifestNodeId 定位；老记录回退 fileTree 内查找。
    const manifestNode = fsRoot && typeof mod.manifestNodeId === 'string'
      ? findNode(fsRoot.fileTree, mod.manifestNodeId)
      : null;
    const subtree = fsRoot && typeof mod.treeRootId === 'string'
      ? findNode(fsRoot.fileTree, mod.treeRootId)
      : null;
    const lookup = manifestNode
      ? { node: manifestNode }
      : findManifestPath(subtree ? [subtree] : (Array.isArray(mod.fileTree) ? mod.fileTree : []));
    if (!lookup.node || !lookup.node.data) {
      pushToast('未找到 manifest.json 文件', 'error');
      return;
    }
    if (writing) {
      return;
    }
    setWriting(true);
    try {
      const originalText = await readBlobText(lookup.node.data);
      const patched = patchManifestName(originalText, targetName);
      const result = await actions.writeManifest(mod.id, lookup.node.nodeId, patched);
      if (result.ok) {
        // 成功即清空会话译文，显示值统一来自已落库的 mod.name。
        setNameTranslated('');
        pushToast('已写入本地', 'success');
      } else {
        // 失败不改字段，译文保留可重试。
        pushToast(result.message, 'error');
      }
    } catch {
      pushToast('JSON 格式无效，请检查后重试', 'error');
    } finally {
      setWriting(false);
    }
  };

  const handleWriteTranslation = (): void => {
    const target = nameTranslated.trim();
    if (target.length === 0 || writing) {
      return;
    }
    if (!window.confirm(`确定把名称「${target}」写入本地 manifest.json？`)) {
      return;
    }
    void writeNameToManifest(target);
  };

  const handleRestoreOriginal = (): void => {
    if (originalName.length === 0 || writing) {
      return;
    }
    if (!window.confirm(`确定将名称还原为「${originalName}」？`)) {
      return;
    }
    void writeNameToManifest(originalName);
  };

  return (
    <article className="app-card p-4" aria-label={`本地模组 ${mod.name}`} style={cardStyle}>
      {/* 顶行：打包勾选 + 名称（可 3 行）+ 翻译按钮；窄屏自动折行不重叠 */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="tap-target flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-1 text-xs text-[var(--app-muted)]">
          <input
            type="checkbox"
            className="h-4 w-4 accent-brand-600"
            checked={selected}
            disabled={mod.fileCount === 0}
            onChange={() => actions.togglePackSelect(mod.id)}
            aria-label={`勾选 ${mod.name} 用于打包`}
          />
        </label>
        <button
          type="button"
          className="tap-target min-w-0 flex-1 rounded-xl px-2 py-1 text-left"
          onClick={() => actions.openFolder(mod.id)}
          aria-label={`进入浏览 ${mod.name}`}
        >
          <span
            className={`line-clamp-3 block break-words text-[13px] font-semibold text-[var(--app-text)] ${
              updateSelected
                ? 'rounded border border-brand-500/40 bg-brand-500/5 px-1.5 py-0.5'
                : ''
            }`}
            style={{ userSelect: 'text' }}
          >
            {displayingTranslated ? nameTranslated : mod.name}
          </span>
          {displayingTranslated && (
            <span className="mt-0.5 block break-all text-[11px] text-[var(--app-muted)]">
              原名：{mod.name}
            </span>
          )}
        </button>
        {mod.isPlainFolder === true && (
          <span data-testid="entry-kind" className="chip chip--muted shrink-0 text-[10px]">
            文件夹
          </span>
        )}
        {mod.isPlainFolder !== true && (
        <button
          type="button"
          onClick={handleTranslateName}
          aria-label={displayingTranslated ? '切换回原始模组名称' : `翻译模组名称 ${mod.name}`}
          className={`chip tap-target shrink-0 ${
            displayingTranslated ? 'chip--main' : 'bg-brand-500/10 text-brand-500'
          }`}
        >
          {translating ? '翻译中…' : displayingTranslated ? '原文' : '翻译'}
        </button>
        )}
      </div>

      {/* 【v12/R4a】已落库的原名 + 写入/还原入口；失败时会话译文保留可重试。 */}
      {originalName.length > 0 && (
        <div className="mt-1 break-all text-[11px] leading-relaxed text-[var(--app-muted)]">
          原名：{originalName}
        </div>
      )}
      {(displayingTranslated || originalName.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {displayingTranslated && nameTranslated.trim().length > 0 && (
            <button
              type="button"
              className="secondary-btn tap-target min-w-0 text-xs"
              disabled={writing}
              onClick={handleWriteTranslation}
              aria-label={`写入本地 ${mod.name}`}
            >
              {writing ? '写入中…' : '写入本地'}
            </button>
          )}
          {originalName.length > 0 && (
            <button
              type="button"
              className="secondary-btn tap-target min-w-0 text-xs"
              disabled={writing}
              onClick={handleRestoreOriginal}
              aria-label={`还原原名 ${originalName}`}
            >
              还原原名
            </button>
          )}
        </div>
      )}

      {/* 【v12/R1】完整 zip 内路径统一由 formatModFullPath 生成，长名两行截断 */}
      <div className="mt-2 line-clamp-2 break-all text-[11px] leading-relaxed text-[var(--app-muted)]">
        所在文件夹：{folderText}
      </div>

      {/* 文件数 / 大小 */}
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-relaxed text-[var(--app-muted)]">
        <span>{mod.fileCount} 个文件 · {formatFileSize(mod.totalSize / 1024)}</span>
      </div>

      {/* 状态行三段式：状态 chip / 当前版本 / ID 始终同一行；前两者收缩截断，ID shrink-0 固定最右 */}
      <div className="mt-2 flex flex-nowrap items-center gap-1">
        {mod.lastCheckedAt !== null && (
          <span
            data-testid="update-status-chip"
            className={`min-w-0 truncate ${
              detectionIncomplete
                ? 'chip chip--muted'
                : (status?.className ?? statusMeta.latest.className)
            }`}
          >
            {detectionIncomplete ? '检测未完成' : (status?.label ?? statusMeta.latest.label)}
            {mod.updateStatus === 'outdated' && mod.updateInfo ? ` v${mod.updateInfo.version}` : ''}
          </span>
        )}
        {checking && (
          <span className="chip chip--muted shrink-0" role="status">
            <svg viewBox="0 0 24 24" className="h-3 w-3 animate-spin" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
            </svg>
            检测中
          </span>
        )}
        <span className="chip chip--muted min-w-0 truncate">
          {versionText ? `当前版本 v${versionText}` : '当前版本 —'}
        </span>
        {primaryModId !== null ? (
          <button
            type="button"
            className="chip tap-target ml-auto shrink-0 bg-brand-500/10 text-brand-500"
            onClick={() => openModPage(primaryModId)}
            aria-label={`在 N 网查看模组 ${primaryModId}`}
          >
            {primaryModId}
          </button>
        ) : (
          <span className="ml-auto shrink-0 text-[11px] text-[var(--app-muted)]">ID —</span>
        )}
      </div>

      {/* 温和降级注记：仅 note 非空时一行浅色小字 */}
      {noteText.length > 0 && (
        <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">{noteText}</p>
      )}

      {/* 操作行：3 个按钮等宽横排、文字不换行（handler 全部保持原样） */}
      <div className="mt-3 flex gap-2">
        {mod.isPlainFolder !== true && (
          <button
            type="button"
            className="secondary-btn min-w-0 flex-1 whitespace-nowrap text-xs"
            disabled={checking}
            onClick={() => void actions.checkOneUpdate(mod.id)}
          >
            更新检测
          </button>
        )}
        {primaryModId !== null && (
          <button
            type="button"
            className="secondary-btn min-w-0 flex-1 whitespace-nowrap text-xs"
            onClick={() => openModPage(primaryModId)}
          >
            {mod.updateStatus === 'outdated' ? '查看新版本' : '打开 N 网'}
          </button>
        )}
        <button
          type="button"
          className="secondary-btn min-w-0 flex-1 whitespace-nowrap text-xs"
          onClick={() => actions.removeLocalMod(mod.id)}
          aria-label={`移除 ${mod.name}`}
        >
          移除
        </button>
      </div>
    </article>
  );
}
