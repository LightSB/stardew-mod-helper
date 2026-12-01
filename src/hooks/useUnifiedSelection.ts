/**
 * 【v48/T01】统一勾选门面：用户视角只有一套勾选，底层仍是四个既有字段。
 *
 * 硬约束：
 * - 只经 useApp 已有 action 写入，零新增 reducer action、零改持久化；
 * - 五个命名空间 local/nexus/update/folder/node 互不串台；
 * - clear('all') 在同一事件批次内路由四个清 action，不 await；
 * - useFMSelection 作为 node 作用域适配器复用本门面，对外签名与 v47 行为逐字不变。
 */
import { useCallback, useMemo, useState } from 'react';
import { useApp } from './useAppState';
import { useToast } from './useToast';
import {
  decodeSelectionKey,
  modKey,
  splitSelection,
  toLegacyKey,
  type UnifiedKey,
  type UnifiedScope,
} from '../utils/selectionKeys';

/** 统一多选状态机：只存组件内 useState，不进 WorkspaceState。 */
export type UnifiedPhase = 'idle' | 'selecting';

/** clear 的作用域：五命名空间之一，或一次清空全部。 */
export type UnifiedClearScope = UnifiedScope | 'all';

/** 门面公开 API；签名与设计文档 §3 一致。 */
export interface UnifiedSelectionApi {
  phase: UnifiedPhase;
  activeScope: UnifiedScope;
  count(scope?: UnifiedClearScope): number;
  isSelected(key: UnifiedKey): boolean;
  toggle(key: UnifiedKey, on?: boolean): void;
  set(keys: UnifiedKey[], on: boolean): void;
  selectAll(keys: UnifiedKey[]): void;
  invert(keys: UnifiedKey[]): void;
  clear(scope?: UnifiedClearScope): void;
  enter(scope?: UnifiedScope): void;
  exit(scope?: UnifiedScope): void;
}

/** 批量写第五套勾选；旧 mock 未提供 setFMSelection 时退化为逐项 fmToggleSelect。 */
type BatchSelectionAction = (keys: string[], selected: boolean) => void;

/** 跨作用域写入的统一提示；既有文案逐字不动，这里只新增这一条新语义提示。 */
const SCOPE_REJECT_MESSAGE = '只能在当前勾选范围内操作，请先退出多选或切换页面';

export default function useUnifiedSelection(): UnifiedSelectionApi {
  const { state, actions } = useApp();
  const { pushToast } = useToast();
  const [phase, setPhase] = useState<UnifiedPhase>('idle');
  /** 默认 node：FM 适配器只传 node；其他页面通过 enter(scope) 显式切换。 */
  const [activeScope, setActiveScope] = useState<UnifiedScope>('node');

  const packIds: string[] = Array.isArray(state.selectedPackIds) ? state.selectedPackIds : [];
  const updateIds: string[] = Array.isArray(state.selectedUpdateIds) ? state.selectedUpdateIds : [];
  const folderKeys: string[] = Array.isArray(state.folderTreeUi?.checkedFolderKeys)
    ? state.folderTreeUi.checkedFolderKeys
    : [];
  const nodeKeys: string[] = Array.isArray(state.fmSelectedNodeKeys) ? state.fmSelectedNodeKeys : [];

  const split = useMemo(() => splitSelection(packIds), [packIds]);
  const localSet = useMemo(() => new Set(split.localIds), [split.localIds]);
  const nexusSet = useMemo(() => new Set(split.modIds), [split.modIds]);
  const updateSet = useMemo(() => new Set(updateIds), [updateIds]);
  const folderSet = useMemo(() => new Set(folderKeys), [folderKeys]);
  const nodeSet = useMemo(() => new Set(nodeKeys), [nodeKeys]);

  const batchAction = (actions as typeof actions & { setFMSelection?: BatchSelectionAction }).setFMSelection;

  /** 四字段之和；每个字段先去重，避免旧数据重复项造成虚高。 */
  const count = useCallback((scope: UnifiedClearScope = 'all'): number => {
    switch (scope) {
      case 'local':
        return localSet.size;
      case 'nexus':
        return nexusSet.size;
      case 'update':
        return updateSet.size;
      case 'folder':
        return folderSet.size;
      case 'node':
        return nodeSet.size;
      case 'all':
        return localSet.size + nexusSet.size + updateSet.size + folderSet.size + nodeSet.size;
      default:
        return 0;
    }
  }, [folderSet, localSet, nexusSet, nodeSet, updateSet]);

  const isSelected = useCallback((key: UnifiedKey): boolean => {
    const decoded = decodeSelectionKey(key);
    if (!decoded) {
      return false;
    }
    switch (decoded.scope) {
      case 'local':
        return localSet.has(decoded.raw);
      case 'nexus': {
        const id = Number(decoded.raw);
        return Number.isSafeInteger(id) && id > 0 && packIds.includes(modKey(id));
      }
      case 'update':
        return updateSet.has(decoded.raw);
      case 'folder':
        return folderSet.has(toLegacyKey(key));
      case 'node':
        return nodeSet.has(decoded.raw);
      default:
        return false;
    }
  }, [folderSet, localSet, nodeSet, packIds, updateSet]);

  /**
   * 作用域守卫：phase 只由 enter/exit/clear 切换（v47 适配器契约），写入本身不改 phase。
   * 多选态只接受当前作用域，跨作用域拒绝并 toast；idle 态兼容旧调用点的直接写入。
   */
  const canOperate = useCallback((scope: UnifiedScope): boolean => {
    if (phase === 'selecting' && activeScope !== scope) {
      pushToast(SCOPE_REJECT_MESSAGE, 'info');
      return false;
    }
    return true;
  }, [activeScope, phase, pushToast]);

  /** 解析同作用域键组；混合作用域非法。 */
  const resolveKeys = useCallback((keys: UnifiedKey[]): {
    scope: UnifiedScope;
    items: Array<{ key: UnifiedKey; raw: string }>;
  } | null => {
    const items: Array<{ key: UnifiedKey; raw: string }> = [];
    let scope: UnifiedScope | null = null;
    for (const key of Array.isArray(keys) ? keys : []) {
      const decoded = decodeSelectionKey(key);
      if (!decoded) {
        continue;
      }
      if (scope !== null && scope !== decoded.scope) {
        pushToast(SCOPE_REJECT_MESSAGE, 'info');
        return null;
      }
      scope = decoded.scope;
      items.push({ key, raw: decoded.raw });
    }
    if (scope === null || items.length === 0) {
      return null;
    }
    return { scope, items };
  }, [pushToast]);

  /** 单项写入：显式 on 走 set 类 action（结果确定），省略 on 走 toggle 类 action。 */
  const toggle = useCallback((key: UnifiedKey, on?: boolean): void => {
    const decoded = decodeSelectionKey(key);
    if (!decoded || !canOperate(decoded.scope)) {
      return;
    }
    const { scope, raw } = decoded;
    const next = typeof on === 'boolean' ? on : !isSelected(key);
    switch (scope) {
      case 'local':
        if (typeof on === 'boolean') {
          actions.setPackSelect([raw], next);
        } else {
          actions.togglePackSelect(raw);
        }
        break;
      case 'nexus': {
        const id = Number(raw);
        if (!Number.isSafeInteger(id) || id <= 0) {
          return;
        }
        if (typeof on === 'boolean') {
          actions.setModSelect([id], next);
        } else {
          actions.toggleModSelect(id);
        }
        break;
      }
      case 'update':
        if (typeof on === 'boolean') {
          if (next) {
            actions.setUpdateSelect(Array.from(new Set([...updateIds, raw])), true);
          } else {
            actions.setUpdateSelect([raw], false);
          }
        } else {
          actions.toggleUpdateSelect(raw);
        }
        break;
      case 'folder':
        actions.setFolderCheck([toLegacyKey(key)], next);
        break;
      case 'node':
        actions.fmToggleSelect(raw, next);
        break;
      default:
        break;
    }
  }, [actions, canOperate, isSelected, updateIds]);

  /** 批量写入：全部复用既有 action；node 走批量 SET_FM_SELECTION。 */
  const set = useCallback((keys: UnifiedKey[], on: boolean): void => {
    const resolved = resolveKeys(keys);
    if (!resolved || !canOperate(resolved.scope)) {
      return;
    }
    const { scope, items } = resolved;
    const raws = items.map((item) => item.raw);
    switch (scope) {
      case 'local':
        actions.setPackSelect(raws, on);
        break;
      case 'nexus': {
        const ids = raws.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
        actions.setModSelect(ids, on);
        break;
      }
      case 'update': {
        // SET_UPDATE_SELECT(true) 是替换语义：合并当前项后再写，避免误清同页其它待更新勾选。
        const ids = on ? Array.from(new Set([...updateIds, ...raws])) : raws;
        actions.setUpdateSelect(ids, on);
        break;
      }
      case 'folder':
        actions.setFolderCheck(items.map((item) => toLegacyKey(item.key)), on);
        break;
      case 'node': {
        const safe = raws.filter((raw) => typeof raw === 'string' && raw.length > 0);
        if (typeof batchAction === 'function') {
          batchAction(safe, on);
        } else {
          for (const raw of safe) {
            actions.fmToggleSelect(raw, on);
          }
        }
        break;
      }
      default:
        break;
    }
  }, [actions, batchAction, canOperate, resolveKeys, updateIds]);

  const selectAll = useCallback((keys: UnifiedKey[]): void => {
    set(keys, true);
  }, [set]);

  const invert = useCallback((keys: UnifiedKey[]): void => {
    const resolved = resolveKeys(keys);
    if (!resolved || !canOperate(resolved.scope)) {
      return;
    }
    for (const item of resolved.items) {
      toggle(item.key, !isSelected(item.key));
    }
  }, [canOperate, isSelected, resolveKeys, toggle]);

  /** 单一清路由：local/nexus/update/folder/node 各自只清自己，不触碰其它字段。 */
  const clear = useCallback((scope: UnifiedClearScope = 'all'): void => {
    if (scope === 'all') {
      // 同批次四次 dispatch，中间不 await；clearPackSelection 同时清 local + nexus。
      actions.clearPackSelection();
      actions.setUpdateSelect([...updateIds], false);
      actions.clearFolderCheck();
      actions.clearFMSelection();
      setPhase('idle');
      return;
    }
    switch (scope) {
      case 'local':
        actions.setPackSelect([...split.localIds], false);
        break;
      case 'nexus':
        actions.setModSelect([...split.modIds], false);
        break;
      case 'update':
        actions.setUpdateSelect([...updateIds], false);
        break;
      case 'folder':
        actions.clearFolderCheck();
        break;
      case 'node':
        actions.clearFMSelection();
        break;
      default:
        return;
    }
    if (activeScope === scope) {
      setPhase('idle');
    }
  }, [actions, activeScope, split.localIds, split.modIds, updateIds]);

  const enter = useCallback((scope: UnifiedScope = 'node'): void => {
    setActiveScope(scope);
    setPhase('selecting');
  }, []);

  const exit = useCallback((scope: UnifiedScope = 'node'): void => {
    clear(scope);
  }, [clear]);

  return {
    phase,
    activeScope,
    count,
    isSelected,
    toggle,
    set,
    selectAll,
    invert,
    clear,
    enter,
    exit,
  };
}
