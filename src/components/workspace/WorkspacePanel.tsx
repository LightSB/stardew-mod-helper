import { useState } from 'react';
import { useApp } from '../../hooks/useAppState';
import FileManagerPage from './FileManagerPage';
import PackPanel from './PackPanel';

/**
 * 【v45】工作区从三分段（本地库 / 模组库搜索 / 打包所选）改为：
 * 统一文件管理器主页面 + 工具栏唤起的「打包所选」独立浮层。
 * 全局 Key 状态提示与全部既有文案保持不变；底部两 Tab 结构由 App / TabBar 负责。
 */
export default function WorkspacePanel() {
  const { state } = useApp();
  const [packOpen, setPackOpen] = useState(false);

  return (
    <div className="space-y-4">
      {state.keyStatus !== 'valid' && (
        <div
          role="status"
          className="app-card px-4 py-3 text-xs leading-relaxed text-[var(--app-muted)]"
        >
          更新检测需要已校验的 API Key；模组库搜索与打包无需 Key。
        </div>
      )}

      <FileManagerPage onGoPack={() => setPackOpen(true)} />

      {packOpen && (
        <PackPanel
          overlay
          onGoLocal={() => setPackOpen(false)}
          onClose={() => setPackOpen(false)}
        />
      )}
    </div>
  );
}
