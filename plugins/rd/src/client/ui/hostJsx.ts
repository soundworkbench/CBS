// 共享组件由自动 JSX 转换生成。用 AMD 宿主的 React 创建元素，避免打入另一版运行时。
import { createElement, type ElementType, type Key } from 'react';
export { Fragment } from 'react';

export function jsx(type: ElementType, props: Record<string, unknown>, key?: Key) {
  return createElement(type, key === undefined ? props : { ...props, key });
}

export { jsx as jsxs };
