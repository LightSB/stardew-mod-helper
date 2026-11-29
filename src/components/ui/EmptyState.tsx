import type { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  /** @deprecated 像素插画已彻底下线；保留 prop 仅为兼容既有调用方，传入任何值都不会渲染 SVG。 */
  illustration?: boolean;
}

/** 统一的空状态：仅主文案 + 可选操作区，不再渲染任何插画。 */
export default function EmptyState({
  title,
  description = '',
  action,
}: EmptyStateProps) {
  return (
    <div className="app-card flex flex-col items-center px-6 py-12 text-center">
      <h2 className="text-base font-semibold text-[var(--app-text)]">{title}</h2>
      {description.length > 0 && (
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-[var(--app-muted)]">{description}</p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
