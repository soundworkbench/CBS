import { injectScopedStyle } from "../../styles/injectStyles";
import { VIEWER3D_CORE_CSS } from "./viewer3d-core.theme";

const VIEWER3D_PANELS_CSS = `
/* Collapsible Side Panels (Assembly Tree & 3D Markups) */
.cry-rd-root .plm-3d-side {
  width: 280px;
  flex: 0 0 280px;
  background: var(--card);
  display: flex;
  flex-direction: column;
  min-height: 0;
  z-index: 14;
}

.cry-rd-root .plm-3d-side--left {
  border-right: 1px solid var(--border);
}

.cry-rd-root .plm-3d-side--right {
  width: 320px;
  flex: 0 0 320px;
  border-left: 1px solid var(--border);
}

.cry-rd-root .plm-3d-side-head {
  padding: 11px 14px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--foreground);
}

.cry-rd-root .plm-3d-side-empty {
  padding: 24px 14px;
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
  line-height: 1.55;
}

.cry-rd-root .plm-3d-tree-list,
.cry-rd-root .plm-3d-markup-list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cry-rd-root .plm-3d-tree-row {
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: 6px;
  border: 1px solid transparent;
  transition: background-color 100ms ease-out, border-color 100ms ease-out;
}

.cry-rd-root .plm-3d-tree-row:hover {
  background: var(--accent);
}

.cry-rd-root .plm-3d-tree-row.is-selected {
  background: var(--accent);
  border-color: var(--primary);
}

.cry-rd-root .plm-3d-tree-row.is-hidden {
  opacity: 0.48;
}

.cry-rd-root .plm-3d-tree-main {
  flex: 1 1 auto;
  min-width: 0;
  padding: 7px 8px;
  border: 0;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  text-align: left;
}

.cry-rd-root .plm-3d-swatch {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex-shrink: 0;
  border: 1px solid var(--border);
}

.cry-rd-root .plm-3d-tree-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.cry-rd-root .plm-3d-tree-tri {
  font-size: 10.5px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-eye-btn {
  width: 26px;
  height: 26px;
  margin-right: 4px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cry-rd-root .plm-3d-eye-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}

/* Markup Filter & Cards */
.cry-rd-root .plm-3d-filter-bar {
  padding: 8px 10px 4px;
  display: flex;
  gap: 4px;
}

.cry-rd-root .plm-3d-filter-btn {
  flex: 1 1 0;
  height: 26px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.cry-rd-root .plm-3d-filter-btn.is-active {
  border-color: var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-draft-card {
  margin: 8px 10px 2px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--primary);
  background: var(--accent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cry-rd-root .plm-3d-draft-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.cry-rd-root .plm-3d-draft-actions {
  display: flex;
  gap: 6px;
}

.cry-rd-root .plm-3d-markup-card {
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 110ms ease-out;
}

.cry-rd-root .plm-3d-markup-card.is-selected {
  border-color: var(--primary);
}

.cry-rd-root .plm-3d-markup-card.is-resolved {
  opacity: 0.78;
}

.cry-rd-root .plm-3d-markup-top {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
}

.cry-rd-root .plm-3d-markup-num {
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.cry-rd-root .plm-3d-markup-num.is-resolved {
  background: var(--chart-2);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-markup-head-text {
  min-width: 0;
  flex: 1 1 auto;
}

.cry-rd-root .plm-3d-markup-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--foreground);
  line-height: 1.35;
}

.cry-rd-root .plm-3d-markup-meta {
  margin-top: 3px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--muted-foreground);
}

.cry-rd-root .plm-3d-cat-tag {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--accent);
  color: var(--primary);
  font-weight: 500;
}

.cry-rd-root .plm-3d-markup-comment {
  margin: 0;
  font-size: 12px;
  color: var(--muted-foreground);
  line-height: 1.5;
  white-space: pre-wrap;
}

.cry-rd-root .plm-3d-markup-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}

.cry-rd-root .plm-3d-issue-chip {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.cry-rd-root .plm-3d-icon-del {
  margin-left: auto;
  width: 24px;
  height: 24px;
  border-radius: 5px;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cry-rd-root .plm-3d-icon-del:hover {
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
}

/* Loading & Error States */
.cry-rd-root .plm-3d-state-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: var(--background);
  padding: 24px;
  text-align: center;
}

.cry-rd-root .plm-3d-spinner {
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  border: 2.5px solid var(--border);
  border-top-color: var(--primary);
  animation: plm3dSpin 0.75s linear infinite;
}

@keyframes plm3dSpin {
  to {
    transform: rotate(360deg);
  }
}

.cry-rd-root .plm-3d-state-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .plm-3d-state-sub {
  font-size: 12px;
  color: var(--muted-foreground);
}

.cry-rd-root .plm-3d-error-card {
  max-width: 420px;
  padding: 20px 22px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--card);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cry-rd-root .plm-3d-error-card p {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted-foreground);
  line-height: 1.5;
}

.cry-rd-root .plm-3d-error-actions {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}

@media (max-width: 900px) {
  .cry-rd-root.plm-3d-backdrop {
    padding: 0;
  }
  .cry-rd-root .plm-3d-shell {
    border-radius: 0;
    max-width: none;
    max-height: none;
  }
  .cry-rd-root .plm-3d-dims {
    display: none;
  }
  .cry-rd-root .plm-3d-side--left,
  .cry-rd-root .plm-3d-side--right {
    position: absolute;
    top: 0;
    bottom: 0;
    box-shadow: var(--shadow-card);
  }
  .cry-rd-root .plm-3d-side--left {
    left: 0;
  }
  .cry-rd-root .plm-3d-side--right {
    right: 0;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .sw-rd-root :is(.plm-3d-viewbar, .plm-3d-dock) {
    background: var(--card);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
`;

export function injectViewer3dStyles(): void {
  injectScopedStyle("swb-rd-viewer3d-styles", VIEWER3D_CORE_CSS + "\n" + VIEWER3D_PANELS_CSS);
}
