/**
 * 【v44】重复报告（会话态）类型契约。
 * 仅用于「告知哪里重复 / 两侧文件路径在哪」，不写 IndexedDB、不改库、不提供删除或跳转。
 */

/** 重复来源分类：唯一 ID 命中 / 文件夹 key 命中 / 同名 / 导入版本更高。 */
export type DedupeKind = 'uid' | 'folderKey' | 'sameName' | 'newerVersion';

/** 重复一侧的可读引用；path 口径 `${zipName}!${rootFolder}/${relativePath}`。 */
export interface ModRef {
  name: string;
  version: string;
  path: string;
  uniqueId?: string;
}

/** 单处重复记录：同一批导入共用一个 batchId。 */
export interface DedupeLogEntry {
  kind: DedupeKind;
  /** 每次导入生成一个，供面板按批次分组 */
  batchId: string;
  /** ISO 8601 UTC */
  timestamp: string;
  /** 本次新导入的一侧 */
  incoming: ModRef;
  /** 库内已有的一侧（含本批次内先导入的项） */
  existing: ModRef;
  /** 全中文说明，直接展示，不含原生错误消息 */
  hint: string;
}

/** 面板分类标签：唯一来源，UI 不得另写一套。 */
export const DUPE_KIND_LABELS: Record<DedupeKind, string> = {
  uid: 'UniqueID 重复',
  folderKey: '文件夹重复',
  sameName: '名称重复',
  newerVersion: '发现新版本',
};
