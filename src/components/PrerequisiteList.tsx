import { useEffect, useId, useMemo, useState } from 'react';
import { translateText } from '../services/translationService';
import type { PrecisePrerequisite } from '../types/domain';
import {
  needsPrerequisiteNoteOnline,
  translatePrerequisiteNote,
} from '../utils/prerequisiteNoteZh';

/**
 * 【R66 重写】精确前置清单：数据只来自 extractPrecisePrerequisites（Requirements 段落严格匹配），
 * 每条「名称 · ID n」可点开 N 网；无前置显示轻量提示。
 * Q3：Requirements/Notes 区块与来源 chip 已移除（数据层函数与字段保留，UI 不再消费）。
 */
export default function PrerequisiteList({ items }: { items: PrecisePrerequisite[] }) {
  const [expanded, setExpanded] = useState(false);
  /** 在线兜底结果：note 原文 → 中文；仅存未命中本地映射的短标注，失败不写入（静默保留原文）。 */
  const [onlineNotes, setOnlineNotes] = useState<Record<string, string>>({});
  const listId = useId();
  const list = Array.isArray(items) ? items : [];
  const count = list.length;

  /**
   * 展开后才对「未命中本地映射的类型标注」发起翻译；用去重后的 note 拼 key 作 effect 依赖，
   * 避免 items 引用抖动导致重复请求。未知英文说明（如 "Only for CP 1.6"）不满足标注样式，跳过。
   */
  const pendingNotes = useMemo<string[]>(() => {
    if (!expanded) {
      return [];
    }
    const seen = new Set<string>();
    for (const item of list) {
      const note = typeof item.note === 'string' ? item.note : '';
      if (note.trim().length > 0 && needsPrerequisiteNoteOnline(note)) {
        seen.add(note);
      }
    }
    return Array.from(seen);
  }, [expanded, list]);
  const pendingKey = pendingNotes.join('\u0000');

  useEffect(() => {
    if (pendingKey.length === 0) {
      return undefined;
    }
    const notes = pendingKey.split('\u0000');
    let canceled = false;
    void Promise.all(
      notes.map(async (note) => {
        try {
          const result = await translateText(note, 'zh-CN');
          const text = typeof result?.text === 'string' ? result.text.trim() : '';
          return [note, text.length > 0 ? text : note] as const;
        } catch {
          // 翻译失败静默保留原文：不发 toast、不打扰用户。
          return [note, note] as const;
        }
      }),
    ).then((entries) => {
      if (canceled) {
        return;
      }
      setOnlineNotes((previous) => {
        const next: Record<string, string> = { ...previous };
        for (const [note, text] of entries) {
          next[note] = text;
        }
        return next;
      });
    });
    return () => {
      canceled = true;
    };
  }, [pendingKey]);

  /** 本地映射命中即同步显示中文；未命中才用在线兜底结果，否则原文。 */
  const displayNote = (note: string): string => {
    const local = translatePrerequisiteNote(note);
    if (local !== note) {
      return local;
    }
    return onlineNotes[note] ?? note;
  };

  return (
    <div className="mt-3 overflow-hidden rounded-xl border" style={{ borderColor: 'var(--app-border)' }}>
      <button
        type="button"
        onClick={() => setExpanded((previous) => !previous)}
        aria-expanded={expanded}
        aria-controls={listId}
        aria-label={expanded ? '收起前置清单' : `展开 ${count} 项精确前置`}
        className="tap-target flex w-full items-center gap-2 bg-brand-500/5 px-3 py-2.5 text-left text-xs font-semibold text-brand-500"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M10 4h4v3h3a2 2 0 0 1 2 2v3h-3v4h3v3a2 2 0 0 1-2 2h-3v-3h-4v3H7a2 2 0 0 1-2-2v-3H2v-4h3V9a2 2 0 0 1 2-2h3V4Z" strokeLinejoin="round" />
        </svg>
        <span className="chip chip--prereq">所需前置 · {count} 项</span>
        <span className="flex-1" />
        <svg
          viewBox="0 0 24 24"
          className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {expanded && (
        <div id={listId} className="divide-y" style={{ borderColor: 'var(--app-border)' }}>
          {count === 0 ? (
            <p
              className="px-3 py-2.5 text-xs text-[var(--app-muted)]"
              style={{ backgroundColor: 'var(--app-surface-raised)' }}
            >
              该模组未标注明确前置
            </p>
          ) : (
            list.map((item) => (
              <div key={item.modId} className="px-3 py-2.5">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`在 N 网查看前置模组 ${item.name}`}
                  className="inline-flex min-h-[36px] items-center gap-1 text-sm font-medium text-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span className="break-words">{item.name} · ID {item.modId}</span>
                  <span aria-hidden="true">↗</span>
                </a>
                {item.note && (
                  <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--app-muted)]">
                    {displayNote(item.note)}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
