/** 【v17】通用 JSON 文件全文编辑弹窗：不截断、就地报错、保存成功才关闭。
 * 交互结构沿用 v12/v13 的 ManifestEditDialog（Portal 到 body、视口居中、userSelect、aria 语义），
 * 但不解析也不回写任何 manifest 专属字段：文本只经 writeTextFile 原样写回文件。 */
import { useRef, useState, type ReactElement } from 'react';
import { useTextSearch } from '../../hooks/useTextSearch';
import type { WriteTextFileResult } from '../../types/workspace';
import EditorSearchBar from '../ui/EditorSearchBar';
import Portal from '../ui/Portal';

export interface JsonEditDialogProps {
  title: string;
  nodeId: string;
  initialText: string;
  /** 【v26/D】读取失败说明；弹窗照常打开，用户可看到原因并取消。 */
  readError?: string;
  onCancel: () => void;
  onSave: (nodeId: string, text: string) => Promise<WriteTextFileResult>;
}

/** 编辑态只在弹窗内部：失败时文本保留、弹窗不关；统一入口负责校验与落库。 */
export default function JsonEditDialog({
  title,
  nodeId,
  initialText,
  readError = '',
  onCancel,
  onSave,
}: JsonEditDialogProps): ReactElement {
  const [text, setText] = useState<string>(initialText);
  const [error, setError] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const search = useTextSearch(text, textareaRef);

  /** 替换结果由受控 textarea 接管；原文无变化时不触碰编辑态与错误提示。 */
  const applyReplacement = (nextText: string): void => {
    if (nextText === text) {
      return;
    }
    setText(nextText);
    setError('');
  };

  const handleSave = async (): Promise<void> => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await onSave(nodeId, text);
      if (result.ok) {
        onCancel();
        return;
      }
      setError(result.message);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Portal>
      <div
        className="modal-mask"
        role="dialog"
        aria-modal="true"
        aria-label={`编辑 ${title}`}
      >
        {/* 【v34/R3】全屏编辑：占满视口 + iOS safe-area；长文件名换行不挤掉取消按钮。 */}
        <div
          data-testid="edit-dialog-fullscreen"
          className="app-card fixed inset-0 z-10 flex h-[100dvh] max-h-none w-full max-w-none flex-col rounded-none p-4"
          style={{
            paddingTop: 'calc(1rem + env(safe-area-inset-top))',
            paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))',
            paddingLeft: 'calc(1rem + env(safe-area-inset-left))',
            paddingRight: 'calc(1rem + env(safe-area-inset-right))',
          }}
        >
          <div className="flex shrink-0 items-start justify-between gap-2">
            <h3 className="min-w-0 flex-1 break-words leading-snug text-sm font-semibold text-[var(--app-text)]">
              编辑 {title}
            </h3>
            <button
              type="button"
              className="secondary-btn shrink-0 text-xs"
              onClick={onCancel}
              aria-label="取消编辑文件"
            >
              取消
            </button>
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
            修改后仅保存合法 JSON，内容会完整写回文件并保存到本机浏览器。
          </p>

          <EditorSearchBar
            query={search.query}
            countLabel={search.countLabel}
            hasQuery={search.query.length > 0}
            hasMatches={search.count > 0}
            onQueryChange={search.setQuery}
            onPrev={() => search.move(-1)}
            onNext={() => search.move(1)}
            onReplaceOne={(value) => applyReplacement(search.replaceOne(value))}
            onReplaceAll={(value) => applyReplacement(search.replaceAll(value))}
          />

          <textarea
            ref={textareaRef}
            className="modal-scroll mt-3 max-h-none min-h-0 w-full flex-1 resize-none overflow-y-auto rounded-xl border px-3 py-2 text-[11px] leading-relaxed text-[var(--app-text)]"
            style={{
              borderColor: 'var(--app-border)',
              backgroundColor: 'var(--app-surface)',
              userSelect: 'text',
              fontFamily: 'inherit',
            }}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError('');
            }}
            spellCheck={false}
            aria-label={`${title} 全文`}
            data-testid="json-textarea"
          />

          {readError.length > 0 && (
            <p className="mt-2 break-words text-[11px] text-[var(--app-error, #dc2626)]" role="alert">
              {readError}
            </p>
          )}

          {error.length > 0 && (
            <p className="mt-2 break-words text-[11px] text-[var(--app-error, #dc2626)]" role="alert">
              {error}
            </p>
          )}

          <div className="mt-3 flex shrink-0 gap-2">
            <button
              type="button"
              className="primary-btn min-w-0 flex-1 text-xs"
              disabled={saving}
              onClick={() => void handleSave()}
              aria-label="保存文件"
            >
              {saving ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              className="secondary-btn min-w-0 flex-1 text-xs"
              disabled={saving}
              onClick={onCancel}
            >
              取消
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
