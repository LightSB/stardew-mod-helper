/** 【v50/T02】JSON / manifest 共用的编辑器唯一真值：text / error / saving / replaceMode / replacement 只在此处。
 * 顶栏取消 + 搜索 + 存储；正文行号 1:1；底栏定位 / 计数 / 替换；替换先 blur 再开居中弹窗。
 * useTextSearch 零改动，两个业务弹窗退化为 props 注入。 */
import { useCallback, useMemo, useRef, useState, type ReactElement } from 'react';
import { useTextSearch } from '../../hooks/useTextSearch';
import { buildWrappedLineNumbers } from '../../utils/editorGutter';
import CodeEditorWithGutter from './CodeEditorWithGutter';
import EditorHeader from './EditorHeader';
import EditorToolBar from './EditorToolBar';
import Portal from './Portal';
import ReplaceInputDialog from './ReplaceInputDialog';

type SaveResult = { ok: boolean; message?: string };
type ReplaceMode = 'one' | 'all';

export interface TextFileEditorProps {
  title: string;
  nodeId: string;
  initialText: string;
  /** 【v26/D】读取失败说明；编辑器照常打开，用户可看到原因并取消。 */
  readError?: string;
  hintText: string;
  cancelLabel: string;
  saveLabel: string;
  textareaTestId: string;
  onCancel: () => void;
  onSave: (nodeId: string, text: string) => Promise<SaveResult>;
}

/** 编辑态只在编辑器内部：失败时文本保留、弹窗不关；统一入口负责校验与落库。 */
export default function TextFileEditor({
  title,
  nodeId,
  initialText,
  readError = '',
  hintText,
  cancelLabel,
  saveLabel,
  textareaTestId,
  onCancel,
  onSave,
}: TextFileEditorProps): ReactElement {
  const [text, setText] = useState<string>(initialText);
  const [error, setError] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [replaceMode, setReplaceMode] = useState<ReplaceMode | null>(null);
  const [replacement, setReplacement] = useState<string>('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const search = useTextSearch(text, textareaRef);

  // 单个文本节点承载所有行号；无宽度（jsdom / 首帧）时退化为逻辑行号（v50 断言），
  // 软换行可视行号由代码区按实测列数生成并覆盖。
  const lineNumbers = useMemo<string>(
    () => buildWrappedLineNumbers(text, Number.NaN),
    [text],
  );

  /** 替换结果由受控 textarea 接管；原文无变化时不触碰编辑态与错误提示。 */
  const applyReplacement = useCallback((nextText: string): void => {
    if (nextText === text) {
      return;
    }
    setText(nextText);
    setError('');
  }, [text]);

  /** 先收起当前 iOS 键盘，再打开垂直居中的替换输入窗。 */
  const openReplace = useCallback((mode: ReplaceMode): void => {
    const active = document.activeElement;
    if (active && typeof (active as HTMLElement).blur === 'function') {
      (active as HTMLElement).blur();
    }
    setReplaceMode(mode);
  }, []);

  const confirmReplace = (value: string): void => {
    const nextText = replaceMode === 'all' ? search.replaceAll(value) : search.replaceOne(value);
    applyReplacement(nextText);
    setReplaceMode(null);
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
      setError(result.message ?? '保存失败，请稍后重试');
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
        {/* 【v34/R3】全屏编辑：占满视口 + iOS safe-area；顶栏 / 底栏 shrink-0，正文 flex-1 min-h-0。 */}
        <div
          data-testid="edit-dialog-fullscreen"
          className="app-card fixed inset-0 z-10 flex h-[100dvh] max-h-none w-full max-w-[100vw] flex-col overflow-x-hidden rounded-none p-4"
          style={{
            paddingTop: 'calc(1rem + env(safe-area-inset-top))',
            paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))',
            paddingLeft: 'calc(1rem + env(safe-area-inset-left))',
            paddingRight: 'calc(1rem + env(safe-area-inset-right))',
          }}
        >
          <EditorHeader
            title={title}
            cancelLabel={cancelLabel}
            saveLabel={saveLabel}
            saving={saving}
            query={search.query}
            countLabel={search.countLabel}
            onQueryChange={search.setQuery}
            onCancel={onCancel}
            onSave={() => void handleSave()}
          />

          {/* 【v54/T03】工具条上移到顶栏之后、正文之前：dialog 已 fixed，顶栏与工具条均
              shrink-0，天然固定不随正文滚动、不被键盘挤走；testid/aria/回调零改。 */}
          <EditorToolBar
            countLabel={search.countLabel}
            hasQuery={search.query.length > 0}
            hasMatches={search.count > 0}
            onPrev={() => search.move(-1)}
            onNext={() => search.move(1)}
            onReplace={openReplace}
          />

          <p className="mt-2 text-[11px] leading-relaxed text-[var(--app-muted)]">
            {hintText}
          </p>

          <CodeEditorWithGutter
            text={text}
            lineNumbers={lineNumbers}
            matches={search.matches}
            activeIndex={search.activeIndex}
            textareaRef={textareaRef}
            textareaTestId={textareaTestId}
            ariaLabel={`${title} 全文`}
            onChange={(value) => {
              setText(value);
              setError('');
            }}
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

          <ReplaceInputDialog
            mode={replaceMode}
            value={replacement}
            onValueChange={setReplacement}
            onConfirm={confirmReplace}
            onCancel={() => setReplaceMode(null)}
          />
        </div>
      </div>
    </Portal>
  );
}
