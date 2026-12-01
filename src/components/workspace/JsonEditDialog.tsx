/** 【v17】通用 JSON 文件全文编辑弹窗：薄包装，编辑态与交互全部委托 TextFileEditor。
 * 写入口仍是 writeTextFile：不解析也不回写 manifest 专属字段，文本原样写回文件。
 * 【v50/T02】原 h-[100dvh] 全屏容器与 safe-area-inset 内边距契约由 TextFileEditor 承接，本文件只注入差异 props。 */
import type { ReactElement } from 'react';
import type { WriteTextFileResult } from '../../types/workspace';
import TextFileEditor from '../ui/TextFileEditor';

export interface JsonEditDialogProps {
  title: string;
  nodeId: string;
  initialText: string;
  /** 【v26/D】读取失败说明；弹窗照常打开，用户可看到原因并取消。 */
  readError?: string;
  onCancel: () => void;
  onSave: (nodeId: string, text: string) => Promise<WriteTextFileResult>;
}

export default function JsonEditDialog({
  title,
  nodeId,
  initialText,
  readError,
  onCancel,
  onSave,
}: JsonEditDialogProps): ReactElement {
  return (
    <TextFileEditor
      title={title}
      nodeId={nodeId}
      initialText={initialText}
      readError={readError}
      hintText="修改后仅保存合法 JSON，内容会完整写回文件并保存到本机浏览器。"
      cancelLabel="取消编辑文件"
      saveLabel="保存文件"
      textareaTestId="json-textarea"
      onCancel={onCancel}
      onSave={onSave}
    />
  );
}
