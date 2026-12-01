/**
 * 【v53/T01】缓存清理的运行时契约：纯会话数据，绝不进 IndexedDB / localStorage / meta。
 * 三个接口与 docs/system_design-v53.md §3 一一对应。
 */

/** 扫描预览结果：白名单以 useAppState 的 state.localMods 为唯一来源。 */
export interface CacheScanResult {
  /** mods store 中的全部记录 id（getAllKeys，不读 Blob）。 */
  dbKeys: string[];
  /** DB 有、state 无：重建时不会写回，随压缩一并清除。 */
  orphanIds: string[];
  /** state 有、DB 无：一致性风险，命中即拒绝清理，零写。 */
  missingIds: string[];
  /** 当前库模组数（白名单长度）。 */
  stateCount: number;
  /** navigator.storage.estimate() 可用时的 usage 字节数。 */
  usageBytes?: number;
  /** missingIds 为空、非忙、已水合时为 true。 */
  canProceed: boolean;
  /** 不可清理时的中文原因（UI 直接展示）。 */
  blockReason?: string;
}

/** 清理结果：kept/dropped 由 compactMods 的单事务给出。 */
export interface CacheCleanResult {
  ok: boolean;
  kept: number;
  dropped: number;
  usageBefore?: number;
  usageAfter?: number;
  /** 仅当差值 > 0 时由 UI 显示「约 X MB」；否则 UI 写「以系统显示为准」。 */
  reclaimedBytes?: number;
}

/** dbService.compactMods 的原子重建结果。 */
export interface CompactOutcome {
  ok: boolean;
  kept: number;
  dropped: number;
}
