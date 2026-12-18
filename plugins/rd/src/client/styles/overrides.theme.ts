// Scoped layout and component rules. The kit supplies both palettes.
const baseOverrides = `
.cry-rd-root .rd-project-tabs { min-width:0; width:100%; }
.cry-rd-root .rd-project-tabs > .sw-tabs { flex-wrap:nowrap; margin-bottom:12px; }
.cry-rd-root .rd-project-tabs .rd-flow-stages { display:flex; flex-wrap:nowrap; padding:8px; gap:8px; }
.cry-rd-root .rd-review { width:100%; justify-content:center; }
.cry-rd-root .rd-project-list { min-width:0; }
.cry-rd-root .rd-project-list :is(th,td):not(.sw-table-empty) { white-space:nowrap; overflow-wrap:normal; }
.cry-rd-root .rd-project-list :is(th,td):has(> .rd-product-line) { min-width:112px; }
.cry-rd-root .rd-project-list .rd-row-link { display:inline-flex; align-items:center; gap:4px; white-space:nowrap; }
.cry-rd-root .rd-ai-alert { color:var(--destructive); }
.cry-rd-root .rd-project-tabs [aria-pressed=true] { background:var(--muted); color:var(--primary); }
.cry-rd-root .rd-weekly-toolbar { display:flex; align-items:center; gap:8px; padding:8px 14px; white-space:nowrap; overflow-x:auto; }
.cry-rd-root .rd-weekly-toolbar > * { flex-shrink:0; }
.cry-rd-root .rd-weekly-filter { margin-inline-start:auto; flex:0 0 132px; }
.cry-rd-root .rd-weekly-sheet .sw-tabs { margin-block:20px 16px; }
.cry-rd-root .rd-weekly-sheet form label { display:grid; gap:6px; }
.cry-rd-root .rd-weekly-history { display:grid; gap:16px; }
.cry-rd-root .rd-weekly-history section { padding:16px; background:var(--card); border:1px solid var(--border); border-radius:var(--radius); }
.cry-rd-root .rd-weekly-history header { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:16px; }
.cry-rd-root .rd-weekly-columns { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(168px,100%),1fr)); gap:16px; line-height:1.6; }
.cry-rd-root .rd-weekly-columns strong { display:block; margin-bottom:6px; color:var(--muted-foreground); }
.cry-rd-root .rd-wbs-row { display:grid; grid-template-columns:240px 1fr; border-bottom:1px solid var(--border); }
.cry-rd-root .rd-wbs-name { display:flex; align-items:center; gap:4px; position:sticky; left:0; z-index:2; background:var(--card); border-right:1px solid var(--border); padding:5px; overflow-wrap:anywhere; }
.cry-rd-root .rd-wbs-name .rd-wbs-toggle { display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; width:24px; height:24px; min-width:24px; padding:0; padding-inline:0; }
.cry-rd-root .rd-wbs-name .rd-wbs-toggle svg { flex-shrink:0; width:14px; height:14px; }
.cry-rd-root .rd-wbs-track { position:relative; min-height:42px; display:flex; align-items:center; }
.cry-rd-root .rd-wbs-span { position:absolute; display:flex; align-items:center; gap:6px; white-space:nowrap; font-size:var(--t-sm); font-variant-numeric:tabular-nums; }
.cry-rd-root .rd-wbs-bar { height:16px; background:color-mix(in srgb,var(--primary) 25%,var(--card)); padding:0; border:0; border-radius:var(--radius); overflow:hidden; cursor:pointer; }
.cry-rd-root .rd-wbs-bar span { display:block; height:100%; background:var(--primary); }
.cry-rd-root [data-depth="2"] .rd-wbs-bar { height:12px; }
.cry-rd-root [data-depth="3"] .rd-wbs-bar { height:8px; }
.cry-rd-root .rd-wbs-gate { display:inline-flex; align-items:center; justify-content:center; color:var(--primary); border:0; background:transparent; padding:0; cursor:pointer; }
.cry-rd-root [data-slot="sheet-content"].sw-modal.sw-drawer.rd-project-sheet,
.cry-rd-root .rd-project-sheet.sw-modal { position:fixed; inset:0 0 0 auto; z-index:51; width:min(720px,100vw); max-width:100%; height:100dvh; max-height:none; margin:0 0 0 auto; overflow-y:auto; padding:24px; background:var(--card); color:var(--foreground); }
.cry-rd-root [data-slot="sheet-overlay"]:has(+ .rd-project-sheet) { position:fixed; inset:0; z-index:50; background:color-mix(in srgb,var(--foreground) 28%,transparent); }
.cry-rd-root .rd-project-sheet .sw-tabs { max-width:100%; overflow-x:auto; flex-wrap:nowrap; }

/* Both shell navigation and the fallback portal live outside this grid. */
.cry-rd-root .cs-app[data-shell-inset="true"] {
  grid-template-columns: minmax(0, 1fr);
  transition: none;
}
.cry-rd-root .cs-app[data-shell-inset="true"],
.cry-rd-root .cs-app[data-shell-inset="true"] > .ops-main,
.cry-rd-root .cs-app[data-shell-inset="true"] .ops-content,
.cry-rd-root .cs-app[data-shell-inset="true"] .rm-scroll {
  width: 100%;
  min-width: 0;
}

/* ==================== Live QA Fix 1: Sidebar Nav Vertical Grouping ==================== */
.cry-rd-root .ops-sidebar {
  display: flex;
  flex-direction: column;
}
.cry-rd-root .ops-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 auto;
  justify-content: flex-start;
  align-content: flex-start;
  align-items: stretch;
}
.cry-rd-root .ops-nav .ops-nav-btn,
.cry-rd-root .ops-nav .ops-nav-item {
  flex: 0 0 auto;
  height: 38px;
}
.cry-rd-root .ops-sidebar-foot {
  flex: 0 0 auto;
  margin-top: auto;
}

/* ==================== Auth Redirect / Loading Shell ==================== */
.cry-rd-root .rd-auth-shell {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--background);
}
.cry-rd-root .rd-auth-card {
  width: 100%;
  max-width: 400px;
  padding: 28px 24px;
  border-radius: var(--r-card, 10px);
  border: 1px solid var(--border);
  background: var(--card);
  box-shadow: var(--shadow-card);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.cry-rd-root .rd-auth-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .rd-auth-desc {
  margin: 0;
  font-size: 13px;
  color: var(--muted-foreground);
  line-height: 1.5;
}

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
  font-size: 11px;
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
  font-size: 11.5px;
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
  font-size: 11px;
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
  font-size: 11px;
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
  font-size: 10.5px;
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
  font-size: 11.5px;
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
  font-size: 11.5px;
}
.cry-rd-root .cs-btn--danger {
  background: var(--destructive);
  color: var(--primary-foreground);
  border-color: transparent;
}
.cry-rd-root .cs-btn--danger:hover {
  filter: brightness(0.92);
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
.cry-rd-root [data-plm-table="vault-files"] .plm-row-actions > button { flex: none; }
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

/* Cross-Module Flow TR Readiness Card */
.cry-rd-root .plm-tr-card {
  margin-top: 10px;
  padding: 12px 14px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .plm-tr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cry-rd-root .plm-tr-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .plm-tr-row {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius);
  background: var(--card);
  color: inherit;
  font: inherit;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  cursor: pointer;
  text-align: left;
  transition: border-color 110ms ease-out, background-color 110ms ease-out;
}
.cry-rd-root .plm-tr-row:hover {
  border-color: var(--border);
  background: var(--accent);
}
.cry-rd-root .plm-tr-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.cry-rd-root .plm-tr-row-left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
}
.cry-rd-root .plm-tr-label {
  font-weight: 500;
  color: var(--foreground);
  line-height: 1.35;
}
.cry-rd-root .plm-tr-arrow {
  color: var(--muted-foreground);
  font-size: 11.5px;
  flex-shrink: 0;
}
.cry-rd-root .plm-tr-detail {
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.45;
  padding-left: 14px;
  white-space: normal;
  word-break: break-word;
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

/* ==================== Browser-Native 3D CAD Viewer (SoundWorkbench 2.0 Light & Dark) ==================== */
.cry-rd-root.plm-3d-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1250;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: color-mix(in srgb, var(--foreground) 35%, transparent);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.cry-rd-root .plm-3d-shell {
  width: 100%;
  height: 100%;
  max-width: 1480px;
  max-height: 920px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.cry-rd-root .plm-3d-header {
  height: 52px;
  flex: 0 0 auto;
  padding: 0 14px 0 18px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.cry-rd-root .plm-3d-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.cry-rd-root .plm-3d-brand-icon {
  color: var(--primary);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-filename {
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cry-rd-root .plm-3d-meta-chip {
  font-size: 11.5px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--accent);
  color: var(--muted-foreground);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-dims {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
  padding-left: 6px;
  border-left: 1px solid var(--border);
  white-space: nowrap;
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-tool-btn {
  height: 30px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background-color 120ms ease-out, border-color 120ms ease-out, color 120ms ease-out;
}

.cry-rd-root .plm-3d-tool-btn:hover {
  background: var(--accent);
}

.cry-rd-root .plm-3d-tool-btn.is-active {
  border-color: var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-count-pill {
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 10.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-close-btn {
  width: 30px;
  height: 30px;
  margin-left: 4px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 120ms ease-out, color 120ms ease-out;
}

.cry-rd-root .plm-3d-close-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .plm-3d-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
  background: var(--background);
}

.cry-rd-root .plm-3d-stage {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  position: relative;
  overflow: hidden;
  background: var(--background);
}

.cry-rd-root .plm-3d-stage.is-picking .plm-3d-canvas {
  cursor: crosshair;
}

.cry-rd-root .plm-3d-canvas-host {
  position: absolute;
  inset: 0;
}

.cry-rd-root .plm-3d-canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
}

/* Floating Standard View Bar */
.cry-rd-root .plm-3d-viewbar {
  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 12;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--popover);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--shadow-card);
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.cry-rd-root .plm-3d-view-btn {
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease-out, color 110ms ease-out;
}

.cry-rd-root .plm-3d-view-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .plm-3d-view-btn.is-active {
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-view-sep {
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: var(--border);
}

/* Placement Hint Banner */
.cry-rd-root .plm-3d-pick-banner {
  position: absolute;
  top: 56px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 14;
  padding: 6px 12px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  box-shadow: var(--shadow-card);
}

.cry-rd-root .plm-3d-pick-banner .plm-3d-link-btn {
  color: inherit;
  text-decoration: underline;
}

/* Projected Pin & Measurement Overlay */
.cry-rd-root .plm-3d-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 10;
}

.cry-rd-root .plm-3d-pin {
  position: absolute;
  top: 0;
  left: 0;
  opacity: 0;
  width: 24px;
  height: 24px;
  border-radius: 9999px;
  border: 2px solid var(--card);
  background: var(--primary);
  color: var(--primary-foreground);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--shadow-card);
  transition: opacity 100ms ease-out, box-shadow 120ms ease-out;
  will-change: transform;
}

.cry-rd-root .plm-3d-pin.is-resolved {
  background: var(--chart-2);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-pin.is-selected {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  z-index: 2;
}

.cry-rd-root .plm-3d-pin--draft {
  background: var(--chart-5);
  color: var(--primary-foreground);
  pointer-events: none;
}

.cry-rd-root .plm-3d-measure-pill {
  position: absolute;
  top: 0;
  left: 0;
  opacity: 0;
  padding: 3px 9px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: var(--shadow-card);
  pointer-events: none;
  will-change: transform;
}

/* Bottom Floating Tool Dock (Explode / Section / Measure) */
.cry-rd-root .plm-3d-dock {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 12;
  min-width: 340px;
  max-width: calc(100% - 32px);
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--popover);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cry-rd-root .plm-3d-dock-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.cry-rd-root .plm-3d-dock-label {
  font-weight: 600;
  color: var(--foreground);
  white-space: nowrap;
  min-width: 52px;
}

.cry-rd-root .plm-3d-slider {
  flex: 1 1 auto;
  min-width: 140px;
  accent-color: var(--primary);
  cursor: pointer;
}

.cry-rd-root .plm-3d-dock-val {
  min-width: 56px;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-axis-group {
  display: inline-flex;
  padding: 2px;
  border-radius: 6px;
  background: var(--accent);
  gap: 2px;
}

.cry-rd-root .plm-3d-axis-btn {
  width: 26px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.cry-rd-root .plm-3d-axis-btn.is-active {
  background: var(--primary);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-measure-text {
  color: var(--foreground);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-mini-btn {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 11.5px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
}

.cry-rd-root .plm-3d-mini-btn:hover {
  background: var(--accent);
}

.cry-rd-root .plm-3d-mini-btn.is-active {
  border-color: var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-mini-btn--danger {
  border-color: var(--destructive);
  background: var(--destructive);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-link-btn {
  border: 0;
  background: transparent;
  color: var(--primary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  padding: 0;
}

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

/* ==================== Part Detail Drawer: Interactive 3D Preview Card & Upload Closure ==================== */
.cry-rd-root .plm-drawer-3d-card {
  margin-bottom: 12px;
  padding: 12px 13px;
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--primary) 24%, var(--border));
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--primary) 5%, var(--card)) 0%,
    var(--card) 100%
  );
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: border-color 140ms var(--ease-out, ease-out), box-shadow 140ms var(--ease-out, ease-out),
    transform 100ms ease-out;
}
.cry-rd-root .plm-drawer-3d-card:hover {
  border-color: var(--primary);
  box-shadow: var(--shadow-card);
}
.cry-rd-root .plm-drawer-3d-card:active {
  transform: scale(0.992);
}
.cry-rd-root .plm-drawer-3d-card-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.cry-rd-root .plm-drawer-3d-icon {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent);
  color: var(--primary);
  border: 1px solid color-mix(in srgb, var(--primary) 18%, transparent);
}
.cry-rd-root .plm-drawer-3d-info {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .plm-drawer-3d-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.cry-rd-root .plm-drawer-3d-format {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.cry-rd-root .plm-drawer-3d-filename {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .plm-drawer-3d-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11.5px;
}
.cry-rd-root .plm-drawer-3d-cta {
  flex-shrink: 0;
  white-space: nowrap;
}
.cry-rd-root .plm-drawer-3d-extra {
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  cursor: default;
}
.cry-rd-root .plm-drawer-3d-extra-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.cry-rd-root .plm-drawer-3d-extra-name {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--foreground);
}

.cry-rd-root .plm-drawer-3d-empty {
  margin-bottom: 12px;
  padding: 9px 12px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cry-rd-root .plm-drawer-3d-empty-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.cry-rd-root .plm-drawer-3d-empty-text {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted-foreground);
  min-width: 0;
  flex: 1 1 200px;
}
.cry-rd-root .plm-drawer-3d-upload-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.cry-rd-root .plm-drawer-3d-empty-err {
  font-size: 11.5px;
  color: var(--destructive);
}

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

/* Stage-Gate matrix */
.cry-rd-root .rd-flow { container-type: inline-size; min-width: 0; background: var(--card); }
.cry-rd-root .rd-flow-bar, .cry-rd-root .rd-flow-stages {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.cry-rd-root .rd-flow-bar { padding-block: 8px; gap: 8px; }
.cry-rd-root .rd-flow-bar input { width: clamp(120px, 15vw, 216px); }
.cry-rd-root .rd-flow-bar [role=combobox] { width: auto; }
.cry-rd-root .rd-flow-stages { flex: 1; overflow-x: auto; }
.cry-rd-root .rd-flow-stages > * { flex-shrink: 0; }
.cry-rd-root .rd-flow-stages > svg { color: var(--muted-foreground); }
.cry-rd-root .rd-flow-stages button { padding-inline: 6px; gap: 6px; }
.cry-rd-root .rd-flow-stages [aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--ring); }
.cry-rd-root .rd-flow [data-risk] {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--border);
}
.cry-rd-root .rd-flow [data-risk="延期"] { background: var(--destructive); }
.cry-rd-root .rd-flow [data-risk="待核验"] { background: var(--chart-4); }
.cry-rd-root .rd-flow [data-risk="正常"] { background: var(--chart-2); }
.cry-rd-root .ipd-matrix { table-layout: fixed; }
.cry-rd-root .ipd-matrix :is(th,td) { vertical-align: top; white-space: normal; }
.cry-rd-root .ipd-matrix :is(th,td):first-child {
  position: sticky;
  left: 0;
  width: 18%;
  z-index: 1;
  background: var(--card);
  box-shadow: 1px 0 var(--border);
}
.cry-rd-root .ipd-matrix thead th, .cry-rd-root .ipd-matrix thead th:first-child { background: var(--muted); }
.cry-rd-root .ipd-matrix tbody td:is(:first-child, [data-empty=false]) { cursor: pointer; }
.cry-rd-root .ipd-matrix td[data-current=true] { background: color-mix(in srgb, var(--primary) 5%, var(--card)); }
.cry-rd-root .ipd-matrix button {
  width: 100%;
  height: auto;
  white-space: normal;
  overflow-wrap: anywhere;
  padding: 4px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: start;
  gap: 4px;
}
.cry-rd-root .ipd-matrix [data-status] { white-space: normal; height: auto; max-width: 100%; padding-inline: 6px; }
.cry-rd-root .ipd-matrix [data-status="延期阻塞"] { background: var(--destructive); color: var(--destructive-foreground); }
.cry-rd-root .ipd-matrix [data-related=true] { outline: 1px solid var(--ring); }
.cry-rd-root .ipd-matrix [data-dim=true] { color: var(--muted-foreground); opacity: .65; }
.cry-rd-root .ipd-matrix [data-status="已通过"] { background: color-mix(in srgb, var(--chart-2) 16%, var(--card)); }
.cry-rd-root .ipd-matrix [data-status="评审中"] { background: color-mix(in srgb, var(--chart-4) 24%, var(--card)); }
.cry-rd-root .ipd-matrix [data-status="未开始"], .cry-rd-root .ipd-matrix summary { color: var(--muted-foreground); }
.cry-rd-root .ipd-matrix summary { font-size: 12px; cursor: pointer; padding: 4px; }
.cry-rd-root .ipd-l3-list { border-inline-start: 1px solid var(--border); padding-inline-start: 4px; }
@container (max-width: 840px) {
  .cry-rd-root .rd-flow-bar { overflow-x: auto; }
  .cry-rd-root .rd-flow-stages { flex: none; }
  .cry-rd-root .rd-flow-bar input { flex-shrink: 0; }
  .cry-rd-root .ipd-matrix thead { position: absolute; clip-path: inset(50%); }
  .cry-rd-root .ipd-matrix tbody tr {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr));
  }
  .cry-rd-root .ipd-matrix tbody td:first-child {
    position: static;
    width: auto;
    grid-column: 1 / -1;
    background: var(--muted);
  }
  .cry-rd-root .ipd-matrix [data-empty=true] { display: none; }
  .cry-rd-root .ipd-matrix td[data-phase-label]::before {
    content: attr(data-phase-label);
    font-size: 12px;
    color: var(--muted-foreground);
  }
}
`;

export const SCOPED_NAV_CSS = `
.sw-rd-root.rd-navigation,
.sw-rd-root .rd-navigation {
  min-height: 0;
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  color: var(--foreground);
  font-family: var(--font-sans, system-ui, sans-serif);
  padding: 4px 2px;
  gap: 12px;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  --rd-nav-selection: var(--accent);
}
.sw-rd-root .ops-sidebar > .rd-navigation { overflow-y: auto; }
.sw-rd-root.rd-navigation { min-height: 100%; background: transparent; }
.sw-rd-root .rd-nav-heading {
  padding: 6px 8px;
  font-size: 12px;
  line-height: 18px;
  color: var(--muted-foreground);
}
.sw-rd-root .rd-nav-list .rd-nav-item {
  box-sizing: border-box;
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  height: 32px;
  min-height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.sw-rd-root .rd-nav-list .rd-nav-item:hover { background: var(--accent); }
.sw-rd-root .rd-nav-list .rd-nav-item:is([aria-current="page"], [data-active="true"]) {
  background: var(--rd-nav-selection);
  color: var(--primary);
  font-weight: 600;
}
.sw-rd-root:is(.rd-navigation) .rd-nav-item svg,
.sw-rd-root .rd-navigation .rd-nav-item svg { color: currentColor; flex-shrink: 0; }
.sw-rd-root .rd-nav-item:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
.sw-rd-root .rd-nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sw-rd-root .rd-nav-chevron { transition: transform 160ms ease; }
.sw-rd-root .rd-nav-toggle[aria-expanded="true"] .rd-nav-chevron { transform: rotate(90deg); }
.sw-rd-root .rd-nav-count {
  min-width: 20px;
  padding-inline: 5px;
  border-radius: 999px;
  background: var(--primary);
  color: var(--primary-foreground);
  border: 1px solid var(--border);
  font-size: 11px;
  font-weight: 650;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-nav-sublist {
  margin: 2px 4px 4px 16px;
  padding-inline-start: 8px;
  border-left: 1px solid var(--border);
}
:is(.sw-rd-root.rd-navigation, .sw-rd-root .rd-navigation)[data-narrow="true"]
  :is(.rd-nav-heading, .rd-nav-chevron, .rd-nav-count, .rd-nav-list > li > .rd-nav-item .rd-nav-label) {
  display: none;
}
:is(.sw-rd-root.rd-navigation, .sw-rd-root .rd-navigation)[data-narrow="true"] .rd-nav-list > li > .rd-nav-item {
  justify-content: center;
  padding: 0;
}
/* The legacy compact sidebar hides every button label, including flyout text. */
.sw-rd-root .rd-nav-flyout .ops-nav-btn span.rd-nav-label { display: block; }
.sw-rd-root .rd-nav-list .rd-nav-flyout .rd-nav-item { padding: 0 8px; }
.sw-rd-root .rd-nav-flyout {
  position: fixed;
  z-index: 5;
  width: 166px;
  max-height: calc(100dvh - 16px);
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  box-shadow: var(--shadow-card);
}
.sw-rd-root .cs-tab-pill-thumb {
  width: 100px;
  transform-origin: left center;
  transition-property: transform;
}
@media (prefers-reduced-transparency: reduce) {
  .sw-rd-root :is(.plm-3d-viewbar, .plm-3d-dock) {
    background: var(--card);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
@media (max-width: 760px) {
}

.sw-rd-root .rd-overlay-host { display: contents; }
.sw-rd-root .cs-sheet[data-open="true"] { visibility: visible; }
.sw-rd-root .rd-centered-overlay {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--foreground) 35%, transparent);
}
.sw-rd-root [data-rd-overlay="dialog"] { animation: rd-overlay-fade 160ms ease-out; }
.sw-rd-root [data-rd-overlay="drawer"] > :first-child { animation: rd-drawer-enter 180ms ease-out; }
.sw-rd-root [data-rd-overlay="drawer"]:is(aside) { animation: rd-drawer-enter 180ms ease-out; }
@keyframes rd-overlay-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes rd-drawer-enter { from { transform: translateX(24px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .sw-rd-root .rd-nav-chevron,
  .sw-rd-root .cs-tab-pill-thumb { transition: none; }
  .sw-rd-root [data-rd-overlay],
  .sw-rd-root [data-rd-overlay] > :first-child { animation: none; }
}

.sw-rd-root :is([data-testid="workbox-root"], [data-testid="access-control-panel"],
  [data-gtm-hub-root], [data-plm-active-tab="parts"], [data-ipd-ops-view], [data-rd-overlay])
  button:active:not(:disabled) {
  transform: translateY(1px);
  filter: brightness(.96);
}
.sw-rd-root :is([role="tab"], [role="region"][tabindex="0"]):focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}
.sw-rd-root .rd-skeleton {
  display: block;
  max-width: 100%;
  border-radius: var(--radius);
  background: var(--muted);
  box-shadow: inset 0 0 0 1px var(--border);
}
`;

export const SCOPED_PLUGIN_OVERRIDES_CSS = baseOverrides + SCOPED_NAV_CSS;
