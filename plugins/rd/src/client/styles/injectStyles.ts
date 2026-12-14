import selectCss from './select.css?raw';
import timesheetCss from './timesheet.css?raw';
import projectDetailCss from './project-detail.css?raw';
import { SCOPED_WORKBENCH_CSS } from './base.theme';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from './overrides.theme';

const STYLE_ELEMENT_ID = 'swb-rd-workbench-styles';

export function injectWorkbenchStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const combined = `${SCOPED_WORKBENCH_CSS}\n${SCOPED_PLUGIN_OVERRIDES_CSS}\n${timesheetCss}\n${selectCss}\n${projectDetailCss}`;
  const existing = document.getElementById(STYLE_ELEMENT_ID);
  if (existing) {
    if (existing.textContent !== combined) {
      existing.textContent = combined;
    }
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = combined;
  document.head.appendChild(style);
}
