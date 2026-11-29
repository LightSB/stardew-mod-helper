/**
 * 【v13 / iOS 实机修复】Portal 挂载点获取。
 * document.body 没有 backdrop-filter / transform / filter，
 * 不会成为 position:fixed 的 containing block，弹窗才能真正相对视口定位。
 * SSR / 无 DOM 环境返回 null，由调用方降级为原位渲染。
 */
export function getPortalRoot(): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  return document.body;
}
