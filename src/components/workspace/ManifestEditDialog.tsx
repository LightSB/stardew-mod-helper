/** 【v12/R2a / v13 iOS 实测修复】manifest.json 全文编辑弹窗：薄包装，Portal / 全屏 / 搜索 / 行号全部委托 TextFileEditor。
 * 写入口仍是 writeManifest，WriteManifestResult 契约不变。
 * 【v50/T02】原 h-[100dvh] 全屏容器与 safe-area-inset 内边距契约由 TextFileEditor 承接，本文件只注入差异 props。 */
import type { ReactElement } from 'react';
import type { WriteManifestResult } from '../../types/workspace';
import TextFileEditor from '../ui/TextFileEditor';

export interface ManifestEditDialogProps {
  title: string;
  nodeId: string;
  initialText: string;
  /** 【v26/D】读取失败说明；弹窗照常打开，用户可看到原因并取消。 */
  readError?: string;
  onCancel: () => void;
  onSave: (nodeId: string, text: string) => Promise<WriteManifestResult>;
}

export default function ManifestEditDialog({
  title,
  nodeId,
  initialText,
  readError,
  onCancel,
  onSave,
}: ManifestEditDialogProps): ReactElement {
  return (
    <TextFileEditor
      title={title}
      nodeId={nodeId}
      initialText={initialText}
      readError={readError}
      hintText="修改后仅保存合法 JSON 对象；未知字段会完整保留。"
      cancelLabel="取消编辑 manifest"
      saveLabel="保存 manifest"
      textareaTestId="manifest-textarea"
      onCancel={onCancel}
      onSave={onSave}
    />
  );
}
