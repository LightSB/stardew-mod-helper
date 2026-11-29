/**
 * 库清单默认导出格式（v40）：设置页写入偏好，导出菜单仍可本次临时选择。
 * 非法持久化值一律回退 md，避免脏数据把菜单格式带到未定义分支。
 */
import { useCallback } from 'react';
import { APP_CONFIG } from '../config';
import type { ExportFormat } from '../services/exportService';
import { useLocalStorage } from './useLocalStorage';

const VALID_FORMATS: readonly ExportFormat[] = ['md', 'json', 'csv'];

export type LibraryExportFormatSetter = (format: ExportFormat) => void;

/** 返回 [当前默认格式, 写入默认格式]；写入只影响下次打开模组库时的菜单初值。 */
export function useLibraryExportFormat(): [ExportFormat, LibraryExportFormatSetter] {
  const [stored, setStored] = useLocalStorage<ExportFormat>(
    APP_CONFIG.storageKeys.libraryExportFormat,
    'md',
  );
  const format: ExportFormat = VALID_FORMATS.includes(stored) ? stored : 'md';
  const setFormat = useCallback<LibraryExportFormatSetter>(
    (next) => setStored(next),
    [setStored],
  );
  return [format, setFormat];
}
