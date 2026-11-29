import type { KeyStatus, PremiumTier } from '../types/domain';

/** 密钥状态徽标的展示口径：文案、圆点色、badge 配色。 */
export interface KeyStatusBadgeMeta {
  label: string;
  dot: string;
  badge: string;
}

/** 各 keyStatus 的唯一文案/配色来源；Premium 覆盖逻辑同样只在这里维护。 */
const statusMeta: Record<KeyStatus, KeyStatusBadgeMeta> = {
  unset: {
    label: '未配置密钥',
    dot: 'bg-slate-400',
    badge: 'border-slate-500/30 text-[var(--app-muted)]',
  },
  checking: {
    label: '正在校验…',
    dot: 'bg-sky-400 animate-pulse',
    badge: 'border-sky-400/40 text-sky-400',
  },
  valid: {
    label: '密钥已验证',
    dot: 'bg-brand-500',
    badge: 'border-brand-500/40 text-brand-500',
  },
  invalid: {
    label: '密钥无效',
    dot: 'bg-rose-500',
    badge: 'border-rose-500/40 text-rose-500',
  },
  error: {
    label: '校验失败',
    dot: 'bg-rose-500',
    badge: 'border-rose-500/40 text-rose-500',
  },
};

/**
 * 取密钥状态徽标元数据：valid + premium 显示「Premium 已验证」并换金色配色，
 * 其余状态直接沿用 statusMeta。顶部状态栏与 API Key 卡片共用，避免两处漂移。
 */
export function getKeyStatusBadge(keyStatus: KeyStatus, tier: PremiumTier): KeyStatusBadgeMeta {
  if (keyStatus === 'valid' && tier === 'premium') {
    return {
      label: 'Premium 已验证',
      dot: 'bg-accent-400',
      badge: 'border-accent-400/50 text-accent-400',
    };
  }
  return statusMeta[keyStatus] ?? statusMeta.unset;
}
