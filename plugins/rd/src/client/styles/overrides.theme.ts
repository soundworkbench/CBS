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
