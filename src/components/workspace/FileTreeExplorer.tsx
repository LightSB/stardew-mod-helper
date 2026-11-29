/**
 * 【v26/C/D】标题改为「父文件夹名 + 模组显示名」两行；
 * 浏览弹窗不再因 Blob 读取/objectURL 异常静默消失：所有异步读异常就地降级为可见弹窗。
 */
import { useMemo, useRef, useState } from 'react';
import { useApp } from '../../hooks/useAppState';
import type { FSTreeNode } from '../../types/workspace';
import { formatError } from '../../utils/errors';
import { formatFileSize } from '../../utils/format';
import { downloadBlobFile, resolveBlobMime } from '../../utils/download';
import { modFolderLabel } from '../../utils/folderTree';
import {
  isImageFile,
  isTextFile,
  listChildren,
  readBlobText,
  textPreview,
  type TextPreview,
} from '../../utils/fsTree';
import EmptyState from '../ui/EmptyState';
import Breadcrumb from './Breadcrumb';
import Portal from '../ui/Portal';
import ImagePreviewDialog from './ImagePreviewDialog';
import JsonEditDialog from './JsonEditDialog';
import ManifestEditDialog from './ManifestEditDialog';

/** 【v12/R2a】basename 大小写不敏感：MANIFEST.JSON 同样进入编辑弹窗。 */
const MANIFEST_BASENAME = /^manifest\.json$/i;
/** 【v17】其余 .json 扩展名（大小写不敏感）一律走通用全文编辑，不再只读截断。 */
const JSON_BASENAME = (name: string): boolean => name.toLowerCase().endsWith('.json');

interface ManifestEditState {
  title: string;
  nodeId: string;
  initialText: string;
  /** 【v26/D】读取失败时仍打开编辑弹窗，并在弹窗内说明原因。 */
  readError?: string;
}

interface PreviewState {
  title: string;
  isText: boolean;
  preview: string;
  truncated: boolean;
  /** 二进制文件的下载/删除目标 */
  node: FSTreeNode | null;
  /** 【v26/D】数据缺失或读取失败时的可见提示，不再静默无弹窗。 */
  message?: string;
}

/** 【v26/D】把任意读取异常转成中文提示；复用 formatError 做密钥脱敏。 */
function readFailureMessage(error: unknown): string {
  const detail = formatError(error);
  return detail.length > 0 && detail !== '发生未知错误，请稍后重试'
    ? `文件内容读取失败：${detail}`
    : '文件内容读取失败，请稍后重试或重新上传该模组';
}

/** 文件夹树浏览主体：逐级浏览 + 增删改名 + manifest/json 全文编辑 + 其他文本只读预览。 */
export default function FileTreeExplorer() {
  const { state, actions } = useApp();
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [manifestEdit, setManifestEdit] = useState<ManifestEditState | null>(null);
  const [jsonEdit, setJsonEdit] = useState<ManifestEditState | null>(null);
  const [imageNode, setImageNode] = useState<FSTreeNode | null>(null);
  const { modId, path } = state.explorer;
  const mod = state.localMods.find((item) => item.id === modId);
  const children = useMemo<FSTreeNode[]>(
    () => (mod && Array.isArray(mod.fileTree) ? listChildren(mod.fileTree, path) : []),
    [mod, path],
  );
  const parentId: string | null = path.length > 0 ? path[path.length - 1] : null;

  if (!mod) {
    return null;
  }

  const openNode = async (node: FSTreeNode): Promise<void> => {
    if (node.kind === 'dir') {
      actions.navigateInto(node.nodeId);
      return;
    }
    // 【v26/D】原始数据缺失也给出可见弹窗，绝不静默 return 让用户以为点击失效。
    const blob = node.data;
    if (!blob) {
      setPreview({
        title: node.name,
        isText: false,
        preview: '',
        truncated: false,
        node,
        message: '文件数据不可用，请重新上传该模组后再试。',
      });
      return;
    }
    try {
      // R2a：manifest.json 走全文编辑，不受 2000 字预览截断影响。
      if (MANIFEST_BASENAME.test(node.name)) {
        let initialText = '';
        let readError = '';
        try {
          initialText = await readBlobText(blob);
        } catch (error) {
          readError = readFailureMessage(error);
        }
        setManifestEdit({ title: node.name, nodeId: node.nodeId, initialText, readError });
        return;
      }
      // v17：其余 .json（content.json / 任意大小写）走通用全文编辑，不经过 2000 字只读预览。
      if (JSON_BASENAME(node.name)) {
        let initialText = '';
        let readError = '';
        try {
          initialText = await readBlobText(blob);
        } catch (error) {
          readError = readFailureMessage(error);
        }
        setJsonEdit({ title: node.name, nodeId: node.nodeId, initialText, readError });
        return;
      }
      // R2b：扩展名 + mime 双判为图片时弹预览；此分支不读 Blob，不受文本读取失败影响。
      if (isImageFile(node.name, node.mime ?? blob.type)) {
        setImageNode(node);
        return;
      }
      if (!isTextFile(node.name, node.mime ?? blob.type)) {
        setPreview({ title: node.name, isText: false, preview: '', truncated: false, node });
        return;
      }
      let result: TextPreview;
      try {
        result = await textPreview(blob, node.name, node.mime ?? blob.type);
      } catch (error) {
        setPreview({
          title: node.name,
          isText: true,
          preview: '',
          truncated: false,
          node,
          message: readFailureMessage(error),
        });
        return;
      }
      setPreview({
        title: node.name,
        isText: result.isText,
        preview: result.preview,
        truncated: result.truncated,
        node,
      });
    } catch (error) {
      // 【v26/D】兜底：任何意外异常也必须弹窗，杜绝 async 异常被吞导致「点不动」。
      setPreview({
        title: node.name,
        isText: false,
        preview: '',
        truncated: false,
        node,
        message: readFailureMessage(error),
      });
    }
  };

  const addFolder = (): void => {
    const name = window.prompt('新文件夹名称');
    if (name && name.trim().length > 0) {
      actions.addFolderIntoNode(mod.id, parentId, name.trim());
    }
  };

  const rename = (node: FSTreeNode): void => {
    const name = window.prompt(`重命名 ${node.name}`, node.name);
    if (name && name.trim().length > 0 && name.trim() !== node.name) {
      actions.renameNode(mod.id, node.nodeId, name.trim());
    }
  };

  const remove = (node: FSTreeNode): void => {
    const hint = node.kind === 'dir' ? '（包含其中所有内容）' : '';
    if (window.confirm(`确定删除 ${node.name} ${hint}？此操作不可撤销。`)) {
      actions.deleteNode(mod.id, node.nodeId);
      setPreview(null);
      setImageNode(null);
    }
  };

  const downloadBinary = (node: FSTreeNode): void => {
    if (!node.data) {
      return;
    }
    void downloadBlobFile(
      node.data,
      node.name,
      resolveBlobMime(node.name, node.mime ?? node.data.type),
    );
  };

  return (
    <section className="app-card p-4" aria-label={`浏览模组 ${mod.name}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h2
            className="min-w-0 break-words text-sm font-semibold text-[var(--app-text)]"
            data-testid="explorer-folder-title"
          >
            {modFolderLabel(mod)}
          </h2>
          <p
            className="mt-0.5 min-w-0 break-words text-[11px] text-[var(--app-muted)]"
            data-testid="explorer-mod-name"
          >
            {mod.name}
          </p>
        </div>
        <button
          type="button"
          className="secondary-btn shrink-0 text-xs"
          onClick={actions.closeFolder}
        >
          关闭浏览
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="secondary-btn text-xs"
          onClick={actions.navigateUp}
          disabled={path.length === 0}
          aria-label="返回上级目录"
        >
          ← 返回上级
        </button>
        <button
          type="button"
          className="secondary-btn text-xs"
          onClick={() => fileInput.current?.click()}
          aria-label="添加文件到当前目录"
        >
          + 文件
        </button>
        <button type="button" className="secondary-btn text-xs" onClick={addFolder} aria-label="新建文件夹">
          + 文件夹
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length > 0) {
              // 【v37/A8】action 内部已捕获并 toast；此处再兜一层，杜绝 unhandled rejection。
              void actions.pickFilesIntoNode(mod.id, parentId, files).catch(() => undefined);
            }
            event.target.value = '';
          }}
        />
      </div>

      <Breadcrumb />

      {children.length === 0 ? (
        <div className="mt-3">
          <EmptyState
            title="此文件夹为空"
            description="用上方按钮添加文件或新建文件夹。"
            illustration={false}
          />
        </div>
      ) : (
        <ul className="mt-3 space-y-1" style={{ borderLeft: '2px solid var(--app-border)' }}>
          {children.map((node) => {
            const count = node.kind === 'dir' ? node.children.length : 0;
            return (
              <li key={node.nodeId} className="tree-row">
                <button
                  type="button"
                  className="tap-target flex min-w-0 flex-1 items-center gap-2 px-2 text-left"
                  onClick={() => void openNode(node)}
                  aria-label={node.kind === 'dir' ? `进入文件夹 ${node.name}` : `查看文件 ${node.name}`}
                >
                  <span aria-hidden="true" className="shrink-0 text-brand-500">
                    {node.kind === 'dir' ? '📁' : '📄'}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-[var(--app-text)]">{node.name}</span>
                  <span className="shrink-0 text-[11px] text-[var(--app-muted)]">
                    {node.kind === 'dir' ? `${count} 项` : formatFileSize(node.size / 1024)}
                  </span>
                </button>
                <button
                  type="button"
                  className="tap-target shrink-0 px-2 text-[11px] text-[var(--app-muted)]"
                  onClick={() => rename(node)}
                  aria-label={`重命名 ${node.name}`}
                >
                  改名
                </button>
                <button
                  type="button"
                  className="tap-target shrink-0 px-2 text-[11px] text-[var(--app-muted)]"
                  onClick={() => remove(node)}
                  aria-label={`删除 ${node.name}`}
                >
                  删除
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-3 text-[11px] leading-relaxed text-[var(--app-muted)]">
        此处的增删改名即打包源，所见即所得；修改会自动保存到本机浏览器。
      </p>

      {manifestEdit && (
        <ManifestEditDialog
          title={manifestEdit.title}
          nodeId={manifestEdit.nodeId}
          initialText={manifestEdit.initialText}
          readError={manifestEdit.readError}
          onCancel={() => setManifestEdit(null)}
          onSave={(nodeId, text) => actions.writeManifest(mod.id, nodeId, text)}
        />
      )}

      {jsonEdit && (
        <JsonEditDialog
          title={jsonEdit.title}
          nodeId={jsonEdit.nodeId}
          initialText={jsonEdit.initialText}
          readError={jsonEdit.readError}
          onCancel={() => setJsonEdit(null)}
          onSave={(nodeId, text) => actions.writeTextFile(mod.id, nodeId, text)}
        />
      )}

      {imageNode && (
        <ImagePreviewDialog
          title={imageNode.name}
          node={imageNode}
          onClose={() => setImageNode(null)}
          onDownload={downloadBinary}
          onDelete={remove}
        />
      )}

      {preview && (
        <Portal>
        <div className="modal-mask" role="dialog" aria-modal="true" aria-label={`预览 ${preview.title}`}>
          <div className="app-card w-full max-w-md p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="min-w-0 truncate text-sm font-semibold text-[var(--app-text)]">{preview.title}</h3>
              <button type="button" className="secondary-btn text-xs" onClick={() => setPreview(null)}>
                关闭
              </button>
            </div>
            {preview.message && (
              <p className="mt-2 break-words text-[11px] text-[var(--app-error, #dc2626)]" role="alert">
                {preview.message}
              </p>
            )}
            {preview.isText ? (
              <>
                <pre className="modal-scroll mt-3 whitespace-pre-wrap break-all rounded-xl px-3 py-2 text-[11px] leading-relaxed text-[var(--app-text)]">
                  {preview.preview}
                </pre>
                {preview.truncated && (
                  <p className="mt-2 text-[11px] text-[var(--app-muted)]">内容较长，仅显示前 2000 字符（只读预览）。</p>
                )}
              </>
            ) : (
              <>
                <p className="mt-3 text-xs leading-relaxed text-[var(--app-muted)]">
                  二进制文件，不提供在线编辑。可下载到本地或删除。
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    className="primary-btn flex-1 text-xs"
                    onClick={() => preview.node && downloadBinary(preview.node)}
                  >
                    下载
                  </button>
                  <button
                    type="button"
                    className="secondary-btn flex-1 text-xs"
                    onClick={() => preview.node && remove(preview.node)}
                  >
                    删除
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        </Portal>
      )}
    </section>
  );
}
