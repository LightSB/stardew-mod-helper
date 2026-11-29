import { useEffect, useMemo, useRef, useState } from 'react';
import { APP_CONFIG, apiPath, resolveGameId } from '../config';
import { PREREQUISITE_DB } from '../data/prerequisites';
import { useApp } from '../hooks/useAppState';
import { useToast } from '../hooks/useToast';
import { fetchChineseTranslations } from '../services/nexusApi';
import { translateText, translationErrorMessage } from '../services/translationService';
import type { ParsedMod, TranslationMode } from '../types/domain';
import type { GraphqlSearchModNode, ModImage } from '../types/nexus';
import {
  extractCoreModName,
  isChineseTranslation,
  pickBestTranslation,
  sortTranslationsByRelevance,
} from '../utils/chineseTranslation';
import { formatModAuthor } from '../utils/format';
import { extractPrecisePrerequisites } from '../utils/precisePrerequisites';
import { modKey } from '../utils/selectionKeys';
import { checkVersionNote } from '../utils/version';
import ChineseTranslationPicker from './ChineseTranslationPicker';
import DownloadActions from './DownloadActions';
import FileList from './FileList';
import ModImageGallery from './ModImageGallery';
import PrerequisiteList from './PrerequisiteList';

interface ModCardProps {
  mod: ParsedMod;
  error?: string;
}

/** 单个模组卡片：整宽图库横幅 + 整宽说明 + 自动翻译两态切换 + 前置与下载。 */
export default function ModCard({ mod, error }: ModCardProps) {
  const { state, actions } = useApp();
  const { pushToast } = useToast();
  const [showFiles, setShowFiles] = useState(mod.files.length > 1);
  // R59：翻译态仅组件局部，不进全局 state、不落库
  const [mode, setMode] = useState<TranslationMode>('original');
  const [translatedText, setTranslatedText] = useState('');
  const [loading, setLoading] = useState(false);
  // 【v10 需求B】汉化查询仅点击触发；候选与弹窗态均为组件局部，不进全局 state。
  const [translationLoading, setTranslationLoading] = useState(false);
  const [translationCandidates, setTranslationCandidates] = useState<GraphqlSearchModNode[]>([]);
  const [showTranslationPicker, setShowTranslationPicker] = useState(false);

  // 测试/外部 Provider 可能每次渲染重建 pushToast；用 ref 持有最新值，避免 effect 依赖抖动。
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;

  const selectedFileId = state.selectedFiles[mod.modId] ?? mod.mainFile?.file_id ?? 0;
  const includeChinese = state.includeChinese[mod.modId] ?? false;
  const modPageUrl = apiPath.modPage(mod.modId);
  const selectedFile = mod.files.find((file) => file.file_id === selectedFileId);
  const versionNote = checkVersionNote(selectedFile?.game_version) ?? mod.versionNote;
  // 【v8 需求B / v10 需求A】结构化前置为非空数组时作唯一源；空数组/缺省回退 description 解析。
  const precise = useMemo(
    () =>
      Array.isArray(mod.structuredPrerequisites) && mod.structuredPrerequisites.length > 0
        ? mod.structuredPrerequisites
        : extractPrecisePrerequisites(mod.meta.description ?? '', PREREQUISITE_DB),
    [mod.structuredPrerequisites, mod.meta.description],
  );

  // v7：新数据用 images，旧数据/缺字段用 v1 picture_url 合成单图。
  const images = useMemo<ModImage[]>(() => {
    if (Array.isArray(mod.images) && mod.images.length > 0) {
      return mod.images;
    }
    const pictureUrl = typeof mod.meta.picture_url === 'string' ? mod.meta.picture_url : '';
    return pictureUrl.length > 0 ? [{ url: pictureUrl }] : [];
  }, [mod.images, mod.meta.picture_url]);

  // 【v8 需求A / v9】翻译源与说明区统一三级优先：aboutText → aboutModDescription → fullDescription。
  const aboutSource = mod.aboutText || mod.aboutModDescription || mod.fullDescription || '';
  const aboutText = aboutSource || '该模组暂无简介。';
  const translationReady = translatedText.length > 0;

  // 【v9 需求1.3】识别模组后自动翻译简短说明；竞态保护：卸载或 aboutSource 变化时忽略过期结果。
  useEffect(() => {
    let cancelled = false;
    if (aboutSource.trim().length === 0) {
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }
    setLoading(true);
    void translateText(aboutSource, 'zh-CN')
      .then((result) => {
        if (cancelled) {
          return;
        }
        setTranslatedText(result.text);
        setMode('online');
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        // Q2：优雅降级为轻量 Toast + 保留原文，不引导系统翻译
        pushToastRef.current(translationErrorMessage(err), 'error');
        setMode('original');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [aboutSource]);

  /** 两态切换：译文就绪时「原文」/「查看译文」互切；未就绪按钮禁用。 */
  const handleToggleTranslation = (): void => {
    if (loading || !translationReady) {
      return;
    }
    setMode((previous) => (previous === 'online' ? 'original' : 'online'));
  };

  /** 【v10 需求B / v11 需求A】点击才查询：0 个提示 / 恰好 1 个直跳 / 多个按相关性排序后弹窗选择。 */
  const handleFindChineseTranslation = async (): Promise<void> => {
    if (translationLoading) {
      return;
    }
    const coreName = extractCoreModName(mod.meta.name ?? '');
    if (coreName.length === 0) {
      pushToast('未找到该模组的中文汉化', 'info');
      return;
    }
    setTranslationLoading(true);
    try {
      const nodes = await fetchChineseTranslations(
        coreName,
        state.apiKey,
        resolveGameId(mod.meta.game_id ?? APP_CONFIG.gameId),
      );
      const candidates = nodes.filter((node) => isChineseTranslation(node, mod.modId));
      if (candidates.length === 0) {
        pushToast('未找到该模组的中文汉化', 'info');
        return;
      }
      if (candidates.length === 1) {
        const only = pickBestTranslation(candidates, coreName, mod.modId);
        if (only !== null) {
          window.open(apiPath.modPage(Number(only.modId)), '_blank', 'noopener');
        }
        return;
      }
      setTranslationCandidates(sortTranslationsByRelevance(candidates, coreName, mod.modId));
      setShowTranslationPicker(true);
    } catch {
      pushToast('未找到该模组的中文汉化', 'info');
    } finally {
      setTranslationLoading(false);
    }
  };

  return (
    <article className="app-card p-4" aria-label={`模组 ${mod.meta.name}`}>
      {error && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-400"
        >
          加载失败：{error}
        </p>
      )}

      <ModImageGallery images={images} alt={`${mod.meta.name} 预览图`} />

      {/* 名称 + N 网入口 */}
      <div className="mt-3 flex items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold leading-snug">
          <button
            type="button"
            onClick={() => actions.toggleModSelect(mod.modId)}
            aria-pressed={state.selectedPackIds.includes(modKey(mod.modId))}
            aria-label={`选择模组 ${mod.modId} 以便复制链接`}
            className={`w-full rounded-lg px-1 text-left ${
              state.selectedPackIds.includes(modKey(mod.modId))
                ? 'bg-brand-500/10 text-brand-500 ring-1 ring-brand-500/40'
                : 'text-[var(--app-text)]'
            }`}
          >
            {state.selectedPackIds.includes(modKey(mod.modId)) && <span aria-hidden="true">✓ </span>}
            {mod.meta.name}
          </button>
        </h3>
        <a
          href={modPageUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="tap-target flex h-9 shrink-0 items-center rounded-lg px-1 text-[11px] font-medium text-brand-500"
          aria-label={`在 N 网查看 ${mod.meta.name}`}
        >
          N 网 ↗
        </a>
      </div>

      {/* 作者兜底：authors → uploaded_by → 未知作者 */}
      <p className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--app-muted)]">
        <svg
          viewBox="0 0 24 24"
          className="h-3.5 w-3.5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="3.2" />
          <path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6" strokeLinecap="round" />
        </svg>
        <span className="min-w-0 truncate">
          {formatModAuthor(mod.meta.authors, mod.meta.uploaded_by)}
        </span>
        <span aria-hidden="true">·</span>
        <span className="shrink-0">版本 {mod.meta.version || '—'}</span>
        <span aria-hidden="true">·</span>
        <span className="shrink-0">ID {mod.modId}</span>
      </p>

      {/* v9：说明标题行 + 自动翻译状态小字 + 译文/原文两态切换 + v10 汉化入口；窄屏 flex-wrap 折行 */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="mr-auto flex items-center gap-1.5 text-[11px] font-semibold text-[var(--app-muted)]">
          模组说明
          {loading && <span className="font-normal opacity-75">自动翻译中…</span>}
          {!loading && mode === 'online' && (
            <span className="font-normal opacity-75">已自动翻译</span>
          )}
        </span>
        <button
          type="button"
          onClick={handleToggleTranslation}
          aria-pressed={mode === 'online'}
          aria-busy={loading}
          disabled={loading || !translationReady}
          className={`chip tap-target bg-brand-500/15 text-brand-500 ${
            mode === 'online' ? 'translation-active' : ''
          }`}
        >
          {loading || !translationReady ? '翻译中…' : mode === 'online' ? '原文' : '查看译文'}
        </button>
        <button
          type="button"
          onClick={() => void handleFindChineseTranslation()}
          disabled={translationLoading}
          aria-busy={translationLoading}
          aria-label="查找该模组的中文汉化"
          className="chip tap-target bg-brand-500/15 text-brand-500"
        >
          {translationLoading ? '查找中…' : '中文汉化 ↗'}
        </button>
      </div>

      {/* 整宽、可上下滚动、可选中的 About this mod 正文 */}
      <div
        className="desc-scroll mt-2 w-full rounded-xl px-3 py-2 text-xs leading-relaxed text-[var(--app-muted)]"
        style={{ backgroundColor: 'var(--app-surface-raised)' }}
      >
        {mode === 'online' && translatedText ? translatedText : aboutText}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {mod.mainFile && (
          <span className="chip chip--main">主文件 · {mod.mainFile.version}</span>
        )}
        {mod.chineseFiles.length > 0 && (
          <span className="chip chip--chinese">汉化可用 · {mod.chineseFiles.length}</span>
        )}
        {precise.length > 0 && (
          <span className="chip chip--prereq">需前置 {precise.length} 项</span>
        )}
        {mod.isChineseTranslation && (
          <span className="chip chip--chinese">汉化模组</span>
        )}
        {versionNote && (
          <span
            role="status"
            className="chip chip--version flex w-full text-left leading-relaxed"
          >
            {versionNote}
          </span>
        )}
      </div>

      {mod.files.length > 0 && (
        <button
          type="button"
          onClick={() => setShowFiles((previous) => !previous)}
          aria-expanded={showFiles}
          aria-label={showFiles ? '收起文件列表' : `展开 ${mod.files.length} 个文件`}
          className="tap-target mt-3 flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold text-[var(--app-text)]"
          style={{ borderColor: 'var(--app-border)' }}
        >
          <span className="flex-1">
            文件列表 · {mod.files.length}
            <span className="ml-2 font-normal text-[var(--app-muted)]">
              {selectedFileId > 0 ? `已选 ${selectedFileId}` : '尚未选择'}
            </span>
          </span>
          <svg
            viewBox="0 0 24 24"
            className={`h-4 w-4 transition-transform ${showFiles ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      {showFiles && (
        <FileList
          mod={mod}
          selectedFileId={selectedFileId}
          includeChinese={includeChinese}
          onSelect={(fileId) => actions.selectFile(mod.modId, fileId)}
          onToggleChinese={() => actions.toggleChinese(mod.modId)}
        />
      )}

      <PrerequisiteList items={precise} />
      <DownloadActions modId={mod.modId} />

      {showTranslationPicker && (
        <ChineseTranslationPicker
          items={translationCandidates}
          onClose={() => setShowTranslationPicker(false)}
        />
      )}
    </article>
  );
}
