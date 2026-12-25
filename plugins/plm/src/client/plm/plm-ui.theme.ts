import { injectScopedStyle } from "../styles/injectStyles";

export const PLM_UI_CSS = `
/* ==================== Scalable SAP PLM UI Extensions ==================== */
.cry-rd-root .plm-bom-picker {
  position: relative;
  min-width: 260px;
  max-width: 380px;
}
.cry-rd-root .plm-bom-picker-trigger {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: var(--t-body, 13.5px);
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  transition: border-color 120ms var(--ease-out, ease-out), box-shadow 120ms var(--ease-out, ease-out);
}
.cry-rd-root .plm-bom-picker-trigger:hover,
.cry-rd-root .plm-bom-picker-trigger[aria-expanded='true'] {
  border-color: var(--primary);
}
.cry-rd-root .plm-bom-picker-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}
.cry-rd-root .plm-bom-picker-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  width: 420px;
  max-width: calc(100vw - 40px);
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--card);
  box-shadow: var(--shadow-card);
  z-index: 60;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.cry-rd-root .plm-bom-picker-search {
  padding: 10px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 8px;
}
.cry-rd-root .plm-bom-picker-search input {
  width: 100%;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 12.5px;
  outline: none;
}
.cry-rd-root .plm-bom-picker-search input:focus {
  border-color: var(--primary);
  background: var(--card);
}
.cry-rd-root .plm-bom-picker-section {
  padding: 6px 10px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  background: var(--muted);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.cry-rd-root .plm-bom-picker-list {
  max-height: 290px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
.cry-rd-root .plm-bom-picker-item {
  width: 100%;
  padding: 8px 12px;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  transition: background-color 100ms ease-out;
}
.cry-rd-root .plm-bom-picker-item:last-child {
  border-bottom: 0;
}
.cry-rd-root .plm-bom-picker-item:hover {
  background: var(--accent);
}
.cry-rd-root .plm-bom-picker-item.is-active {
  background: var(--accent);
}
.cry-rd-root .plm-bom-picker-item-main {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cry-rd-root .plm-bom-picker-item-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .plm-bom-picker-item-sub {
  font-size: 12px;
  color: var(--muted-foreground);
  display: flex;
  align-items: center;
  gap: 6px;
}
.cry-rd-root .plm-bom-picker-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted-foreground);
}

/* SAP Material Type Badges (FERT / HALB / ROH / HAWA) */
.cry-rd-root .plm-sap-type {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--radius);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
  flex-shrink: 0;
}
.cry-rd-root .plm-sap-type--fert {
  background: var(--accent);
  color: var(--primary);
}
.cry-rd-root .plm-sap-type--halb {
  background: var(--accent);
  color: var(--primary);
}
.cry-rd-root .plm-sap-type--roh {
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}
.cry-rd-root .plm-sap-type--hawa {
  background: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}
.cry-rd-root .plm-sap-type--other {
  background: var(--muted);
  color: var(--muted-foreground);
}

/* Inline Parts Search Input inside Material Master Bar */
.cry-rd-root .plm-inline-search {
  width: 240px;
  max-width: 100%;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 120ms ease-out;
}
.cry-rd-root .plm-inline-search:focus {
  border-color: var(--primary);
}

/* Compact Pagination Footer */
.cry-rd-root .plm-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 22px;
  border-top: 1px solid var(--border);
  background: var(--muted);
  font-size: 12.5px;
  color: var(--muted-foreground);
  flex-wrap: wrap;
}
.cry-rd-root .plm-pagination-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.cry-rd-root .plm-pagination-page {
  font-variant-numeric: tabular-nums;
  color: var(--foreground);
  font-weight: 500;
  padding: 0 4px;
}

/* Compact Where-Used SAP Parents Table in Drawer */
.cry-rd-root .plm-wu-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  margin-top: 6px;
}
.cry-rd-root .plm-wu-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.cry-rd-root .plm-wu-table th {
  text-align: left;
  padding: 6px 8px;
  font-weight: 600;
  color: var(--muted-foreground);
  background: var(--muted);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.cry-rd-root .plm-wu-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.cry-rd-root .plm-wu-table tr:last-child td {
  border-bottom: 0;
}
.cry-rd-root .plm-wu-table tbody tr {
  cursor: pointer;
  transition: background-color 100ms ease-out;
}
.cry-rd-root .plm-wu-table tbody tr:hover {
  background: var(--accent);
}
.cry-rd-root .plm-wu-parent-name {
  display: block;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--foreground);
  font-weight: 500;
}
.cry-rd-root .plm-lvl-chip {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--muted);
  color: var(--foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
}

/* ==================== PLM P2 + P3 Scoped UI Tokens (Light & Dark) ==================== */
.cry-rd-root .plm-bar--subhead {
  background: var(--muted);
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .plm-facet-cnt {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 5px;
  padding: 0 5px;
  min-width: 18px;
  height: 16px;
  border-radius: 9999px;
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .plm-facet-cnt--danger {
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
}
.cry-rd-root .plm-facet-cnt--warn {
  background: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .plm-drawer-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cry-rd-root .plm-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.cry-rd-root .plm-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.cry-rd-root .plm-seg-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 3px;
  border-radius: var(--r-ctrl, 6px);
  background: var(--muted);
  border: 1px solid var(--border);
  gap: 3px;
}
.cry-rd-root .plm-seg-inline {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--r-ctrl, 6px);
  background: var(--muted);
  border: 1px solid var(--border);
  gap: 2px;
}
.cry-rd-root .plm-seg-btn {
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 5px 10px;
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 140ms var(--ease-out, ease-out), color 140ms ease-out, box-shadow 140ms ease-out;
}
.cry-rd-root .plm-seg-btn.is-active {
  background: var(--card);
  color: var(--foreground);
  font-weight: 600;
  box-shadow: var(--shadow-card);
}

.cry-rd-root .plm-chip-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.cry-rd-root .plm-choice-chip {
  padding: 4px 12px;
  border-radius: var(--r-pill, 99999px);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 120ms ease-out;
}
.cry-rd-root .plm-choice-chip.is-active {
  border-color: var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-compact-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
}
.cry-rd-root .plm-compact-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--r-ctrl, 6px);
  border: 1px solid var(--border);
  background: var(--background);
  color: inherit;
  font: inherit;
  text-align: left;
  transition: background-color 110ms ease-out, border-color 110ms ease-out;
}
.cry-rd-root .plm-compact-row.is-click {
  cursor: pointer;
}
.cry-rd-root .plm-compact-row.is-click:hover {
  background: var(--accent);
  border-color: var(--border);
}
.cry-rd-root .plm-compact-row.is-disabled {
  opacity: 0.58;
  cursor: not-allowed;
}
.cry-rd-root .plm-compact-main {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cry-rd-root .plm-compact-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--foreground);
  min-width: 0;
}
.cry-rd-root .plm-compact-sub {
  font-size: 12px;
  color: var(--muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .plm-compact-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.cry-rd-root .plm-diff-summary-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cry-rd-root .plm-inline-check {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--muted-foreground);
  cursor: pointer;
}

/* CCB 4-Department Signoff Matrix */
.cry-rd-root .plm-ccb-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 6px;
}
.cry-rd-root .plm-ccb-card {
  padding: 8px 10px;
  border-radius: var(--r-ctrl, 6px);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.cry-rd-root .plm-ccb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12.5px;
}
.cry-rd-root .plm-ccb-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

/* SoD Pilot Override Guardrail Box */
.cry-rd-root .plm-sod-box {
  padding: 10px 12px;
  border-radius: var(--r-ctrl, 6px);
  border: 1px solid color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
  background: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .plm-sod-title {
  font-size: 12.5px;
  font-weight: 600;
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

/* Compact Buttons & Row Actions */
.cry-rd-root .plm-btn-xs {
  height: 24px;
  padding: 0 8px;
  font-size: 12px;
}
.cry-rd-root .plm-row-actions {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  gap: 5px;
}
.cry-rd-root [data-plm-table]:is([data-plm-table="parts"], [data-plm-table="vault-files"]) :is(th, td) {
  padding: 7px 10px;
}
.cry-rd-root :is([data-plm-table="parts"], [data-plm-table="vault-files"]) td:last-child {
  width: 1%;
  white-space: nowrap;
}
.cry-rd-root [data-plm-table="parts"] td:nth-child(2) { min-width: 12rem; }
.cry-rd-root [data-plm-table="parts"] td:nth-child(2) small { display: block; }
.cry-rd-root [data-plm-table="vault-files"] .plm-file-cell { min-width: 14rem; }
.cry-rd-root [data-plm-table="vault-files"] :is(th:last-child, td:last-child) {
  min-width: 124px;
  white-space: nowrap;
  text-align: right;
  padding-right: 14px;
}
.cry-rd-root [data-plm-table="vault-files"] .plm-row-actions {
  justify-content: flex-end;
  flex-wrap: nowrap;
  white-space: nowrap;
  gap: 4px;
}
.cry-rd-root [data-plm-table="vault-files"] .plm-row-actions > button {
  flex: 0 0 auto;
  white-space: nowrap;
  padding: 0 7px;
}
.cry-rd-root .plm-select-compact {
  height: 26px;
  padding: 0 22px 0 8px;
  font-size: 12px;
}

/* Vault Preview & Watermark Banner */
.cry-rd-root .plm-vault-preview-frame {
  border-radius: var(--r-ctrl, 6px);
  border: 1px solid var(--border);
  background: var(--background);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
}
.cry-rd-root .plm-vault-preview-img {
  display: block;
  max-width: 100%;
  max-height: 440px;
  object-fit: contain;
}
.cry-rd-root .plm-vault-preview-pdf {
  width: 100%;
  height: 460px;
  border: 0;
  background: var(--card);
}
.cry-rd-root .plm-watermark-banner {
  padding: 8px 12px;
  border-radius: var(--r-ctrl, 6px);
  border: 1px solid var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-size: 12px;
  font-weight: 600;
  text-align: center;
  letter-spacing: 0.02em;
}

/* CAD Integration Bridge Grid */
.cry-rd-root .plm-bridge-wrap {
  display: flex;
  flex-direction: column;
}
.cry-rd-root .plm-bridge-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 16px 22px 20px;
}
.cry-rd-root .plm-bridge-card {
  padding: 14px 16px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cry-rd-root .plm-bridge-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13.5px;
  color: var(--foreground);
}

/* Tab 5: Crisp 1-Row Sync Freshness Bar */
.cry-rd-root .plm-sync-health-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 18px;
  padding: 10px 18px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--card);
  font-size: 12.5px;
}
.cry-rd-root .plm-sync-health-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.cry-rd-root .plm-sync-health-item--end {
  margin-left: auto;
}
.cry-rd-root .plm-sync-health-label {
  color: var(--muted-foreground);
}
.cry-rd-root .plm-sync-health-val {
  color: var(--foreground);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .plm-health-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  flex-shrink: 0;
}
.cry-rd-root .plm-health-dot--fresh {
  background: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}
.cry-rd-root .plm-health-dot--warn {
  background: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}
.cry-rd-root .plm-health-dot--alert {
  background: var(--destructive);
}

/* Responsive Breakpoints down to 700px / Mobile */
@media (max-width: 960px) {
  .cry-rd-root .plm-bridge-grid {
    grid-template-columns: 1fr;
    padding: 12px 14px 16px;
  }
  .cry-rd-root .plm-sync-health-item--end {
    margin-left: 0;
  }
}
@media (max-width: 700px) {
  .cry-rd-root .plm-grid-2,
  .cry-rd-root .plm-grid-3,
  .cry-rd-root .plm-ccb-grid {
    grid-template-columns: 1fr;
  }
  .cry-rd-root .plm-bar {
    flex-wrap: wrap;
    gap: 8px;
  }
}

/* SAP EBOM Grid Tree Extensions */
.cry-rd-root .rd-ebom-tree .rd-ebom-kind-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--muted-foreground);
}
.cry-rd-root .rd-ebom-tree .rd-ebom-kind-icon--assembly { color: var(--primary); }
.cry-rd-root .rd-ebom-tree .rd-ebom-kind-icon--subassembly { color: var(--chart-1); }
.cry-rd-root .rd-ebom-tree .rd-ebom-kind-icon--pcba { color: var(--chart-2); }
.cry-rd-root .rd-ebom-tree .rd-ebom-kind-icon--electronic { color: var(--chart-4); }
.cry-rd-root .rd-ebom-tree .rd-ebom-kind-icon--mechanical { color: var(--muted-foreground); }
.cry-rd-root .rd-part-link {
  background: transparent;
  border: 0;
  padding: 0;
  cursor: pointer;
  text-align: start;
  text-decoration: none;
  transition: color 120ms ease;
}
.cry-rd-root .rd-part-link:hover {
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.cry-rd-root .rd-ebom-tree .rd-ebom-qty-cell {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .rd-ebom-tree .rd-ebom-qty-num {
  font-weight: 500;
  color: var(--foreground);
}

/* ==================== Unified Material Catalog (Context Bar) ==================== */
.cry-rd-root .plm-catalog-context-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .plm-catalog-context-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--muted);
  font-size: 12.5px;
  color: var(--foreground);
}
.cry-rd-root .plm-catalog-context-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

/* Dynamic SI & Enum Parametric Filters */
.cry-rd-root .plm-param-filters {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--muted);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .plm-param-filters-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cry-rd-root .plm-param-filters-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .plm-param-filters-badge {
  font-size: 12px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: var(--radius);
  background: var(--accent);
  color: var(--primary);
}
.cry-rd-root .plm-param-clear-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: var(--radius);
}
.cry-rd-root .plm-param-clear-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}
.cry-rd-root .plm-param-filters-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px 16px;
}
.cry-rd-root .plm-param-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .plm-param-field-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--muted-foreground);
}
.cry-rd-root .plm-param-range-inputs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.cry-rd-root .plm-param-input {
  width: 72px;
  height: 26px;
  padding: 0 6px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.cry-rd-root .plm-param-input--text {
  width: 132px;
}
.cry-rd-root .plm-param-input:focus,
.cry-rd-root .plm-param-unit-select:focus {
  border-color: var(--primary);
}
.cry-rd-root .plm-param-range-sep {
  font-size: 12px;
  color: var(--muted-foreground);
}
.cry-rd-root .plm-param-unit-select {
  height: 26px;
  padding: 0 6px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.cry-rd-root .plm-param-unit-tag {
  font-size: 12px;
  color: var(--muted-foreground);
  padding: 0 4px;
}
.cry-rd-root .plm-param-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.cry-rd-root .plm-param-chip {
  height: 26px;
  padding: 0 8px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.cry-rd-root .plm-param-chip:hover {
  background: var(--accent);
}
.cry-rd-root .plm-param-chip.is-active {
  border-color: var(--primary);
  background: var(--primary);
  color: var(--primary-foreground);
}

/* ==================== BOM Catalog Sidebar & Parent List ==================== */
.cry-rd-root .plm-bom-split-layout {
  display: flex;
  align-items: stretch;
  gap: 0;
  min-width: 0;
}
.cry-rd-root .plm-bom-split-main {
  flex: 1 1 0;
  min-width: 0;
  padding-inline-start: 16px;
}
.cry-rd-root .plm-bom-catalog-pane {
  display: flex;
  flex-direction: column;
  border: 0;
  border-inline-end: 1px solid var(--sw-hairline, var(--border));
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow: clip;
}
.cry-rd-root .plm-bom-catalog-section {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 auto;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--sw-hairline, var(--border));
}
.cry-rd-root .plm-bom-catalog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 10px 6px 12px;
  border-bottom: 0;
  background: transparent;
  font-size: 12px;
  color: var(--muted-foreground);
}
.cry-rd-root .plm-bom-catalog-header-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--muted-foreground);
}
.cry-rd-root .plm-bom-catalog-header-count {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cry-rd-root .plm-bom-catalog-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 8px 6px 4px;
  flex: 1 1 auto;
  overflow-y: auto;
  max-height: 360px;
}
.cry-rd-root .plm-bom-catalog-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 10px;
  font-size: 12px;
  color: var(--muted-foreground);
}
.cry-rd-root .plm-bom-catalog-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  text-align: left;
  cursor: pointer;
  appearance: none;
  transition: background-color 120ms ease-out;
}
.cry-rd-root .plm-bom-catalog-item:hover {
  background: var(--sw-ct-hover, color-mix(in srgb, var(--foreground) 5%, transparent));
}
.cry-rd-root .plm-bom-catalog-item--active,
.cry-rd-root .plm-bom-catalog-item--active:hover {
  background: var(--sw-accent-soft, color-mix(in srgb, var(--primary) 10%, transparent));
}
.cry-rd-root .plm-bom-catalog-item:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}
.cry-rd-root .plm-bom-catalog-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  width: 100%;
}
.cry-rd-root .plm-bom-catalog-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--foreground);
}
.cry-rd-root .plm-bom-catalog-item--active .plm-bom-catalog-title {
  color: var(--primary);
  font-weight: 600;
}
.cry-rd-root .plm-bom-catalog-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
  font-size: 12px;
  line-height: 1.3;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .plm-bom-catalog-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
.cry-rd-root .plm-bom-catalog-item--active .plm-bom-catalog-code {
  color: var(--foreground);
}
.cry-rd-root .plm-bom-catalog-meta-item {
  white-space: nowrap;
}
.cry-rd-root .plm-bom-catalog-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px 4px 12px;
  border-top: 1px solid var(--sw-hairline, var(--border));
  background: transparent;
  font-size: 12px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .plm-bom-catalog-pager-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.cry-rd-root .rd-ebom-sub-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  height: 18px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.cry-rd-root .rd-ebom-sub-toggle:hover,
.cry-rd-root .rd-ebom-sub-toggle[aria-expanded="true"] {
  border-color: color-mix(in srgb, var(--primary) 40%, var(--border));
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  color: var(--primary);
}
.cry-rd-root .plm-bom-3d-split {
  display: flex;
  align-items: stretch;
  gap: 12px;
  min-width: 0;
}
.cry-rd-root .plm-bom-3d-split-main {
  flex: 1 1 auto;
  min-width: 0;
}
.cry-rd-root .plm-bom-3d-pane {
  width: 340px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  overflow: hidden;
}
.cry-rd-root .plm-bom-3d-pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--muted);
  font-size: 12px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .plm-bom-3d-pane-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 220px;
  padding: 16px;
  background: color-mix(in srgb, var(--muted) 45%, var(--card));
  text-align: center;
}
.cry-rd-root .plm-bom-3d-pane-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  border-top: 1px solid var(--border);
  font-size: 12px;
}

`;

export function injectPlmUiStyles(): void {
  injectScopedStyle("swb-rd-plm-ui-styles", PLM_UI_CSS);
}
