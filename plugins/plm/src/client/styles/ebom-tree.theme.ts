import { injectScopedStyle } from "./injectStyles";

export const EBOM_TREE_CSS = `
/* Shared SAP and draft tree tables */
.cry-rd-root :is(.rd-ebom-bar, .rd-ebom-actions, .rd-ebom-tools) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  white-space: nowrap;
}
.cry-rd-root .rd-ebom-bar { padding-inline: 12px; }
.cry-rd-root .rd-ebom-bar .plm-bom-picker { min-width: 150px; flex: 1; }
.cry-rd-root .rd-ebom-actions, .cry-rd-root .rd-ebom-tools { overflow-x: auto; }
.cry-rd-root .rd-ebom-actions > * { flex-shrink: 0; }
.cry-rd-root .rd-ebom-tools { padding-block: 8px; }
.cry-rd-root .rd-ebom-tools input { width: clamp(140px, 16vw, 240px); height: 32px; }
.cry-rd-root .rd-ebom [data-size=icon-sm] { width: 32px; height: 32px; padding: 0; }
.cry-rd-root .rd-ebom th { background: var(--muted); }
.cry-rd-root .rd-ebom tbody tr { cursor: pointer; }
.cry-rd-root .rd-ebom tr[data-plm-bom-match=true] {
  background: color-mix(in srgb, var(--chart-4) 18%, var(--card));
}
.cry-rd-root .rd-ebom tr[data-selected=true] { background: color-mix(in srgb, var(--primary) 12%, var(--card)); }
.cry-rd-root .rd-ebom-level { display: flex; align-items: center; white-space: nowrap; font-size: 12px; }
.cry-rd-root .rd-ebom-indent {
  flex-shrink: 0;
  height: 32px;
  background: repeating-linear-gradient(to right, transparent 0 7px, var(--border) 7px 8px, transparent 8px 16px);
}
.cry-rd-root .rd-ebom-leaf { width: 32px; flex-shrink: 0; }
.cry-rd-root .rd-ebom-name { padding: 0; height: auto; text-align: start; white-space: normal; min-width: 6em; }
.cry-rd-root .rd-ebom-level-group { display: inline-flex; align-items: center; gap: 4px; }
.cry-rd-root .rd-ebom-tree .sw-rc-tree .sw-table-frame :is(th, td) { padding-inline: 8px; }
.cry-rd-root .rd-ebom-tree .sw-rc-tree .sw-table-frame .sw-tree-td { min-width: 15.5rem; width: 32%; }

`;

export function injectEbomTreeStyles(): void {
  injectScopedStyle("swb-rd-ebom-tree-styles", EBOM_TREE_CSS);
}
