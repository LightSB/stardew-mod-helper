/**
 * 模组库列表过滤（v40 合并页复用）：纯本地命中计算 + 多 ID 粘贴自动选中。
 *
 * 普通关键词只产出展示命中集，绝不调用任何写入勾选的 action；仅多 ID 粘贴在
 * 停止输入 250ms 后调用同一 selectByIds（只写 selectedPackIds），与旧搜索段完全一致。
 */
import { useEffect, useMemo, useRef } from 'react';
import type { LocalMod } from '../types/workspace';
import {
  parseIdListQuery,
  searchLibrary,
  searchLibraryByIds,
  type LibraryHit,
} from '../utils/librarySearch';
import { useApp } from './useAppState';

export interface LibrarySearchFilter {
  query: string;
  isFiltering: boolean;
  hits: LibraryHit[];
  hitMods: LocalMod[];
}

/** 与旧 LibrarySearch 同源的命中口径；LocalModLibrary 与独立兼容页共用，避免两套实现漂移。 */
export function useLibrarySearchFilter(): LibrarySearchFilter {
  const { state, actions } = useApp();
  const query = state.librarySearch?.query ?? '';

  const idQueryIds = useMemo(() => parseIdListQuery(query), [query]);
  const hits = useMemo<LibraryHit[]>(
    () =>
      idQueryIds
        ? searchLibraryByIds(state.localMods, idQueryIds)
        : searchLibrary(state.localMods, { query }),
    [state.localMods, query, idQueryIds],
  );
  const hitMods = useMemo<LocalMod[]>(() => {
    const byId = new Map(state.localMods.map((mod) => [mod.id, mod]));
    return hits
      .map((hit) => byId.get(hit.id))
      .filter((mod): mod is LocalMod => Boolean(mod));
  }, [hits, state.localMods]);

  const lastAutoSelectRef = useRef<string>('');
  const selectByIds = actions.selectByIds;
  useEffect(() => {
    const signature = idQueryIds ? idQueryIds.join(',') : '';
    if (signature.length === 0) {
      lastAutoSelectRef.current = '';
      return;
    }
    if (signature === lastAutoSelectRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      lastAutoSelectRef.current = signature;
      selectByIds(query);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [idQueryIds, query, selectByIds]);

  return { query, isFiltering: query.length > 0, hits, hitMods };
}
