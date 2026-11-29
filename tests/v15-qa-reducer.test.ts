/** QA 独立审计（Yan）· v15 不可枚举滚动字段存活与 reducer 边界。 */
import { describe, expect, it } from 'vitest';
import { createWorkspaceInitialState, workspaceReducer } from '../src/hooks/workspaceReducer';
import type { AppState } from '../src/types/domain';
import type { WorkspaceState } from '../src/types/workspace';

/** 模拟 useAppState.createInitialState()：先展开工作区初始态，再显式补两个 0。 */
function appLikeState(): AppState {
  return {
    apiKey: '',
    ...createWorkspaceInitialState(),
    libraryScrollY: 0,
    librarySearchScrollY: 0,
  } as unknown as AppState;
}

const R = workspaceReducer;
const explorerOpen = { modId: 'a', path: [] };

describe('QA · 不可枚举滚动字段：初值与读写语义', () => {
  it('createWorkspaceInitialState 两字段为 0、可写，且以普通可枚举字段契约存在（15 字段）', () => {
    const initial = createWorkspaceInitialState();
    expect(initial.libraryScrollY).toBe(0);
    expect(initial.librarySearchScrollY).toBe(0);
    expect(Object.keys(initial)).toHaveLength(12);
    expect(Object.prototype.propertyIsEnumerable.call(initial, 'libraryScrollY')).toBe(true);
    expect(Object.prototype.propertyIsEnumerable.call(initial, 'librarySearchScrollY')).toBe(true);
    initial.libraryScrollY = 77;
    initial.librarySearchScrollY = 88;
    expect(initial.libraryScrollY).toBe(77);
    expect(initial.librarySearchScrollY).toBe(88);
  });

  it('createInitialState 等价路径显式补 0，字段为可枚举自有属性', () => {
    const app = appLikeState();
    expect(app.libraryScrollY).toBe(0);
    expect(app.librarySearchScrollY).toBe(0);
    expect(Object.prototype.propertyIsEnumerable.call(app, 'libraryScrollY')).toBe(true);
    expect(Object.prototype.propertyIsEnumerable.call(app, 'librarySearchScrollY')).toBe(true);
  });
});

describe('QA · 不可枚举滚动字段：连续 dispatch 存活', () => {
  it('app 初始态：SET_LIBRARY_SCROLL_Y → SET_EXPLORER → 其他 action 后库位置不丢', () => {
    let state = appLikeState();
    state = R(state, { type: 'SET_LIBRARY_SCROLL_Y', y: 320 });
    state = R(state, { type: 'SET_EXPLORER', explorer: explorerOpen });
    state = R(state, { type: 'SET_LIBRARY_QUERY', query: '关键词' });
    expect(state.libraryScrollY).toBe(320);
  });

  it('app 初始态：先搜索位置 S1、再库位置 S2、再其他 action，两字段互不覆盖', () => {
    let state = appLikeState();
    state = R(state, { type: 'SET_SEARCH_SCROLL_Y', y: 222 });
    state = R(state, { type: 'SET_LIBRARY_SCROLL_Y', y: 320 });
    state = R(state, { type: 'SET_EXPLORER', explorer: explorerOpen });
    state = R(state, { type: 'SET_UPLOAD_PROGRESS', progress: null });
    expect(state.libraryScrollY).toBe(320);
    expect(state.librarySearchScrollY).toBe(222);
  });

  it('app 初始态：任意其他 action 先于滚动写入也不影响两字段初值', () => {
    let state = appLikeState();
    state = R(state, { type: 'SET_EXPLORER', explorer: explorerOpen });
    expect(state.libraryScrollY).toBe(0);
    expect(state.librarySearchScrollY).toBe(0);
    state = R(state, { type: 'SET_LIBRARY_SCROLL_Y', y: 320 });
    expect(state.libraryScrollY).toBe(320);
    expect(state.librarySearchScrollY).toBe(0);
  });

  it('【根因实测】工作区初始态经对象展开后两字段应仍可用（当前不可枚举实现会丢失）', () => {
    // 还原工程师实现的核心路径：createWorkspaceInitialState() 被 {...state} 展开。
    const raw = createWorkspaceInitialState();
    const spread = { ...raw } as unknown as WorkspaceState;
    // 期望：字段作为 0 存活；实际：不可枚举属性不被展开复制，变成 undefined。
    expect(spread.libraryScrollY).toBe(0);
    expect(spread.librarySearchScrollY).toBe(0);
    let state = spread as unknown as AppState;
    state = R(state, { type: 'SET_EXPLORER', explorer: explorerOpen });
    expect(state.libraryScrollY).toBe(0);
    expect(state.librarySearchScrollY).toBe(0);
  });
});

describe('QA · HYDRATE_LIBRARY 重置两字段', () => {
  it('HYDRATE_LIBRARY 把库位置与搜索位置都归零', () => {
    let state = appLikeState();
    state = R(state, { type: 'SET_LIBRARY_SCROLL_Y', y: 320 });
    state = R(state, { type: 'SET_SEARCH_SCROLL_Y', y: 222 });
    state = R(state, { type: 'HYDRATE_LIBRARY', mods: [], meta: {} });
    expect(state.libraryScrollY).toBe(0);
    expect(state.librarySearchScrollY).toBe(0);
  });
});
