// Scoped layout and component rules. The kit supplies both palettes.
const baseOverrides = `
.cry-rd-root .rd-review { width:100%; justify-content:center; }
.cry-rd-root .rd-project-list { min-width:0; }
.cry-rd-root .rd-project-list :is(th,td):not(.sw-table-empty) { white-space:nowrap; overflow-wrap:normal; }
.cry-rd-root .rd-project-list :is(th,td):not(.sw-table-empty):not(.rd-col-check) { padding-inline:10px; }
.cry-rd-root .rd-project-list :is(th,td):has(.rd-product-line) { min-width:112px; }
.cry-rd-root .rd-project-list th > [data-slot="button"][data-variant="ghost"] { justify-content:flex-start; text-align:left; }
.cry-rd-root .rd-project-list .rd-row-link { display:inline-flex; align-items:center; gap:4px; white-space:nowrap; }
.cry-rd-root .rd-project-list [data-open-proj]:is(:hover,:focus-visible) { color:var(--primary); text-decoration:underline; }
.cry-rd-root .rd-project-list [data-open-proj] svg:last-child, .cry-rd-root .rd-inline-pencil { opacity:0; }
.cry-rd-root .rd-project-list [data-open-proj]:is(:hover,:focus-visible) svg:last-child,
.cry-rd-root .rd-project-name:is(:hover,:focus-within) .rd-inline-pencil { opacity:1; }
.cry-rd-root :is(.rd-inline-pencil,.rd-inline-choice), .cry-rd-root .rd-inline-manager button[role="combobox"] { display:inline-flex; align-items:center; padding:0; font:inherit; color:inherit; border:0; background:transparent; box-shadow:none; cursor:pointer; }
.cry-rd-root .rd-inline-manager button[role="combobox"] { width:auto; min-width:0; }
.cry-rd-root .rd-inline-manager button[role="combobox"] svg { display:none; }
.cry-rd-root .rd-project-list .rd-inline-pencil { padding:4px; color:var(--primary); }
.cry-rd-root .rd-project-list .rd-inline-choice:hover { outline:1px solid var(--border); outline-offset:3px; border-radius:var(--radius); }
@media (hover:none) { .cry-rd-root .rd-inline-pencil { opacity:1; } }
.cry-rd-root .rd-ai-alert { color:var(--destructive); }
.cry-rd-root .rd-weekly-actions { display:inline-flex; align-items:center; gap:8px; flex-wrap:wrap; }
.cry-rd-root .rd-weekly-filter { flex:0 0 132px; }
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
  height: 30px;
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

.sw-rd-root .ops-content.rd-content-header { padding: 0; }
.cry-rd-root .cs-btn--danger {
  background: var(--destructive);
  color: var(--primary-foreground);
  border-color: transparent;
}
.cry-rd-root .cs-btn--danger:hover {
  filter: brightness(0.92);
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
  font-size: 12px;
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
@media (max-width: 760px) {
}

.sw-rd-root .rd-overlay-host { display: contents; }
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
