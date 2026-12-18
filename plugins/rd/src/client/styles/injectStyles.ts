import selectCss from './select.css?raw';
import { SCOPED_WORKBENCH_CSS } from './base.theme';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from './overrides.theme';

const STYLE_ELEMENT_ID = 'swb-rd-workbench-styles';
const SELECT_STYLE_ELEMENT_ID = 'swb-rd-select-styles';

export function injectScopedStyle(id: string, css: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(id);
  if (existing) {
    if (existing.textContent !== css) {
      existing.textContent = css;
    }
    return;
  }
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  const anchor = id === STYLE_ELEMENT_ID || id === SELECT_STYLE_ELEMENT_ID
    ? null
    : document.getElementById(SELECT_STYLE_ELEMENT_ID);
  if (anchor && anchor.parentNode === document.head) {
    document.head.insertBefore(style, anchor);
  } else {
    document.head.appendChild(style);
  }
}

export function injectWorkbenchStyles(): void {
  injectScopedStyle(STYLE_ELEMENT_ID, `${SCOPED_WORKBENCH_CSS}\n${SCOPED_PLUGIN_OVERRIDES_CSS}`);
  injectScopedStyle(SELECT_STYLE_ELEMENT_ID, selectCss);
}
