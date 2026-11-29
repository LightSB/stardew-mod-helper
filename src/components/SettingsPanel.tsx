/**
 * v40 设置页：外观 / 账户与密钥 / 数据管理 / 关于。
 * 只做行为编排：字体、主题、密钥、清空历史、清空本地库全部复用既有 actions，
 * 确认文案与清理范围由 clearLocalLibrary 原样保留，不在本页另写一套。
 */
import type { ReactElement, ReactNode } from 'react';
import { APP_CONFIG } from '../config';
import { useLibraryExportFormat } from '../hooks/useLibraryExportFormat';
import { useApp } from '../hooks/useAppState';
import type { ExportFormat } from '../services/exportService';
import ApiKeyPanel from './ApiKeyPanel';

const EXPORT_FORMAT_OPTIONS: ReadonlyArray<{ value: ExportFormat; label: string; hint: string }> = [
  { value: 'md', label: 'MD', hint: '便于阅读与分享' },
  { value: 'json', label: 'JSON', hint: '结构化数据' },
  { value: 'csv', label: 'CSV', hint: '便于 Excel 打开' },
];

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="app-card p-4" aria-label={title}>
      <h2 className="text-sm font-semibold text-[var(--app-text)]">{title}</h2>
      {description && (
        <p className="mt-1 text-xs leading-relaxed text-[var(--app-muted)]">{description}</p>
      )}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** 设置页：单页分组，所有切换即时生效并沿用原有 toast / localStorage / IndexedDB 流程。 */
export default function SettingsPanel(): ReactElement {
  const { state, actions } = useApp();
  const [defaultFormat, setDefaultFormat] = useLibraryExportFormat();

  const fontButtons: ReadonlyArray<{ label: string; value: 'custom' | 'system'; ariaLabel: string }> = [
    { label: '犬神志', value: 'custom', ariaLabel: '切换到犬神志字体' },
    { label: '系统', value: 'system', ariaLabel: '切换到系统字体' },
  ];
  const themeButtons: ReadonlyArray<{ label: string; value: 'dark' | 'light'; ariaLabel: string }> = [
    { label: '深色', value: 'dark', ariaLabel: '切换到深色主题' },
    { label: '浅色', value: 'light', ariaLabel: '切换到浅色主题' },
  ];

  return (
    <div className="space-y-4">
      <Section title="外观" description="点击即切换，偏好只保存在本机。">
        <div className="space-y-3">
          <div>
            <p className="mb-2 text-xs text-[var(--app-muted)]">字体</p>
            <div className="grid grid-cols-2 gap-2">
              {fontButtons.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-label={item.ariaLabel}
                  aria-pressed={state.fontMode === item.value}
                  className={`secondary-btn h-11 w-full text-xs ${
                    state.fontMode === item.value ? 'text-brand-500' : ''
                  }`}
                  onClick={() => actions.setFontMode(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs text-[var(--app-muted)]">主题</p>
            <div className="grid grid-cols-2 gap-2">
              {themeButtons.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-label={item.ariaLabel}
                  aria-pressed={state.theme === item.value}
                  className={`secondary-btn h-11 w-full text-xs ${
                    state.theme === item.value ? 'text-brand-500' : ''
                  }`}
                  onClick={() => actions.setTheme(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Section>

      <Section title="账户与密钥" description="密钥仅保存在此设备；配置、校验与重新校验入口保持原样。">
        <ApiKeyPanel />
      </Section>

      <Section title="数据管理" description="默认格式只影响下次打开模组库时的菜单初值；导出时仍可在菜单内临时改。">
        <div className="space-y-3">
          <div>
            <p className="mb-2 text-xs text-[var(--app-muted)]">默认导出格式</p>
            <div className="grid grid-cols-3 gap-2">
              {EXPORT_FORMAT_OPTIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-label={`默认导出格式 ${item.label}`}
                  aria-pressed={defaultFormat === item.value}
                  className={`secondary-btn flex h-12 flex-col items-center justify-center text-xs ${
                    defaultFormat === item.value ? 'text-brand-500' : ''
                  }`}
                  onClick={() => setDefaultFormat(item.value)}
                >
                  <span className="font-semibold">{item.label}</span>
                  <span className="text-[10px] text-[var(--app-muted)]">{item.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="secondary-btn h-11 w-full text-xs"
              aria-label="清空下载历史"
              onClick={actions.clearHistory}
            >
              清空下载历史
            </button>
            <button
              type="button"
              className="secondary-btn h-11 w-full text-xs text-rose-400"
              aria-label="清空本地库"
              onClick={actions.clearLocalLibrary}
            >
              清空本地库
            </button>
          </div>
        </div>
      </Section>

      <Section title="关于" description={`版本 ${APP_CONFIG.applicationVersion}`}>
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-[var(--app-muted)]">
          <li>下载页粘贴数字 ID 或 N 网链接，查看文件、汉化与前置。</li>
          <li>工作区上传 Mods 文件夹 zip，按文件夹树管理、检测更新并打包所选。</li>
          <li>密钥、模组文件与偏好只存本机浏览器，不会上传到任何服务器。</li>
        </ul>
      </Section>
    </div>
  );
}
