/**
 * 【v13 / iOS 实机修复】把菜单、弹窗统一渲染到 document.body。
 * .app-card 的 backdrop-filter 会创建 fixed containing block，
 * 使内部 position:fixed 元素相对卡片而非视口定位（菜单错位、弹窗看不见）。
 * SSR / jsdom 无 document 时降级为原位渲染，不调用 createPortal。
 */
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getPortalRoot } from '../../utils/portal';

export interface PortalProps {
  children: ReactNode;
}

export default function Portal({ children }: PortalProps): ReactElement {
  const root = getPortalRoot();
  if (root === null) {
    return <Fragment>{children}</Fragment>;
  }
  return createPortal(children, root);
}
