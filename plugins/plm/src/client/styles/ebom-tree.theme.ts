import { injectScopedStyle } from "./injectStyles";

export const EBOM_TREE_CSS = `
/* Shared SAP and draft tree tables */
.cry-rd-root :is(.rd-ebom-bar, .rd-ebom-actions, .rd-ebom-tools) {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.cry-rd-root .rd-ebom-bar {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}
.cry-rd-root .rd-ebom-heading {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 180px;
  flex: 1 1 240px;
}
.cry-rd-root .rd-ebom-title {
  min-width: 180px;
  font-size: var(--sw-text-card-title, 0.875rem);
  font-weight: 600;
  line-height: 1.3;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .rd-ebom-meta-inline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  font-size: 12px;
  line-height: 1.35;
  color: var(--muted-foreground);
}
.cry-rd-root .rd-ebom-bar .plm-bom-picker { min-width: 150px; flex: 1; }
.cry-rd-root .rd-ebom-actions { flex-wrap: wrap; }
.cry-rd-root .rd-ebom-actions > * { flex-shrink: 0; }
.cry-rd-root .rd-ebom-tools { padding-block: 0; white-space: nowrap; }
.cry-rd-root .rd-ebom-tools input { width: clamp(132px, 14vw, 200px); height: 30px; }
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
@media (max-width: 1360px) {
  .cry-rd-root .rd-ebom-tree .sw-rc-tree .sw-table-frame .sw-tree-td { min-width: 13.5rem; width: 28%; }
}

`;

export function injectEbomTreeStyles(): void {
  injectScopedStyle("swb-rd-ebom-tree-styles", EBOM_TREE_CSS);
}
