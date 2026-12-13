// Scoped CSS overrides & scalable SAP PLM UI styles for @soundworkbench/plugin-rd.
// Injected immediately after SCOPED_WORKBENCH_CSS so rebuilds of scopedCss.generated.ts
// never overwrite these plugin-specific live QA fixes and SAP PLM styles.
// Every selector is strictly scoped under .cry-rd-root and uses --cs-* design tokens
// for full Light & Dark mode compatibility.

const baseOverrides = `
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

/* ==================== Live QA Fix 2: Roadmap Card Ellipsis & Zero Overlap ==================== */
.cry-rd-root .rm-item {
  overflow: hidden;
}
.cry-rd-root .rm-item-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
}
.cry-rd-root .rm-item-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.cry-rd-root .rm-item-name {
  display: block;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .rm-item-sub {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .rm-item-date,
.cry-rd-root .rm-item-tag {
  flex-shrink: 0;
  white-space: nowrap;
}
.cry-rd-root .rm-m-card {
  overflow: hidden;
}
.cry-rd-root .rm-m-card > div:first-child {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
}
.cry-rd-root .rm-m-name,
.cry-rd-root .rm-m-sub {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .rm-m-right {
  flex-shrink: 0;
  white-space: nowrap;
}

/* ==================== Auth Redirect / Loading Shell ==================== */
.cry-rd-root .rd-auth-shell {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--cs-bg, #f9f9f9);
}
.cry-rd-root .rd-auth-card {
  width: 100%;
  max-width: 400px;
  padding: 28px 24px;
  border-radius: var(--r-card, 10px);
  border: 1px solid var(--cs-border-subtle, hsla(0, 0%, 8%, 0.09));
  background: var(--cs-surface, #ffffff);
  box-shadow: var(--sh-sm);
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
  color: var(--cs-text-heading, #0f172a);
}
.cry-rd-root .rd-auth-desc {
  margin: 0;
  font-size: 13px;
  color: var(--cs-muted, #64748b);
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
  border-radius: var(--r-ctrl, 4px);
  border: 1px solid var(--cs-border, #d6d6d6);
  background: var(--cs-surface, #ffffff);
  color: var(--cs-text-heading, #0f172a);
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
  border-color: var(--cs-brand, #170057);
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
  border-radius: var(--r-card, 8px);
  border: 1px solid var(--cs-border-subtle, hsla(0, 0%, 8%, 0.12));
  background: var(--cs-surface, #ffffff);
  box-shadow: 0 12px 32px -4px rgb(0 0 0 / 0.16), 0 4px 10px -2px rgb(0 0 0 / 0.08);
  z-index: 60;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.cry-rd-root .plm-bom-picker-search {
  padding: 10px;
  border-bottom: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.06));
  display: flex;
  align-items: center;
  gap: 8px;
}
.cry-rd-root .plm-bom-picker-search input {
  width: 100%;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--r-ctrl, 4px);
  border: 1px solid var(--cs-border, #d6d6d6);
  background: var(--cs-bg, #f9f9f9);
  color: var(--cs-text-heading, #0f172a);
  font: inherit;
  font-size: 12.5px;
  outline: none;
}
.cry-rd-root .plm-bom-picker-search input:focus {
  border-color: var(--cs-brand, #170057);
  background: var(--cs-surface, #ffffff);
}
.cry-rd-root .plm-bom-picker-section {
  padding: 6px 10px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--cs-muted, #64748b);
  background: var(--cs-table-header, #fafafa);
  border-bottom: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.06));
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
  border-bottom: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.05));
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
  background: var(--cs-hover, rgba(15, 23, 42, 0.04));
}
.cry-rd-root .plm-bom-picker-item.is-active {
  background: var(--cs-selected, rgba(23, 0, 87, 0.07));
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
  color: var(--cs-text-heading, #0f172a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .plm-bom-picker-item-sub {
  font-size: 11.5px;
  color: var(--cs-muted, #64748b);
  display: flex;
  align-items: center;
  gap: 6px;
}
.cry-rd-root .plm-bom-picker-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--cs-muted, #64748b);
}

/* SAP Material Type Badges (FERT / HALB / ROH / HAWA) */
.cry-rd-root .plm-sap-type {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--r-ctrl, 4px);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
  flex-shrink: 0;
}
.cry-rd-root .plm-sap-type--fert {
  background: var(--cs-selected, rgba(23, 0, 87, 0.09));
  color: var(--cs-brand, #170057);
}
.cry-rd-root .plm-sap-type--halb {
  background: var(--cs-info-bg, #f2fdff);
  color: var(--cs-info-fg, #0047b8);
}
.cry-rd-root .plm-sap-type--roh {
  background: var(--cs-success-bg, #e9f6ed);
  color: var(--cs-success-fg, #176541);
}
.cry-rd-root .plm-sap-type--hawa {
  background: var(--cs-warning-bg, #fff3dd);
  color: var(--cs-warning-fg, #9a3412);
}
.cry-rd-root .plm-sap-type--other {
  background: var(--cs-subtle, #f4f4f5);
  color: var(--cs-muted, #64748b);
}

/* Clickable Has-BOM Pill */
.cry-rd-root .plm-bom-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--r-pill, 99999px);
  border: 1px solid color-mix(in srgb, var(--cs-brand, #170057) 26%, transparent);
  background: var(--cs-selected, rgba(23, 0, 87, 0.07));
  color: var(--cs-brand, #170057);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease-out, border-color 110ms ease-out, transform 90ms ease-out;
}
.cry-rd-root .plm-bom-jump-btn:hover {
  border-color: var(--cs-brand, #170057);
  background: color-mix(in srgb, var(--cs-brand, #170057) 13%, transparent);
}
.cry-rd-root .plm-bom-jump-btn:active {
  transform: scale(0.97);
}

/* Inline Parts Search Input inside Material Master Bar */
.cry-rd-root .plm-inline-search {
  width: 240px;
  max-width: 100%;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--r-ctrl, 4px);
  border: 1px solid var(--cs-border, #d6d6d6);
  background: var(--cs-surface, #ffffff);
  color: var(--cs-text-heading, #0f172a);
  font: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 120ms ease-out;
}
.cry-rd-root .plm-inline-search:focus {
  border-color: var(--cs-brand, #170057);
}

/* Compact Pagination Footer */
.cry-rd-root .plm-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 22px;
  border-top: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.06));
  background: var(--cs-table-header, #fafafa);
  font-size: 12.5px;
  color: var(--cs-muted, #64748b);
  flex-wrap: wrap;
}
.cry-rd-root .plm-pagination-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.cry-rd-root .plm-pagination-page {
  font-variant-numeric: tabular-nums;
  color: var(--cs-text-heading, #0f172a);
  font-weight: 500;
  padding: 0 4px;
}

/* Compact Where-Used SAP Parents Table in Drawer */
.cry-rd-root .plm-wu-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.08));
  border-radius: var(--r-ctrl, 4px);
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
  color: var(--cs-muted, #64748b);
  background: var(--cs-table-header, #fafafa);
  border-bottom: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.08));
  white-space: nowrap;
}
.cry-rd-root .plm-wu-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.05));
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
  background: var(--cs-hover, rgba(15, 23, 42, 0.04));
}
.cry-rd-root .plm-wu-parent-name {
  display: block;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--cs-text-heading, #0f172a);
  font-weight: 500;
}
.cry-rd-root .plm-lvl-chip {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--cs-subtle, #f4f4f5);
  color: var(--cs-text-heading, #0f172a);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

/* ==================== PLM P2 + P3 Scoped UI Tokens (Light & Dark) ==================== */
.cry-rd-root .plm-bar--subhead {
  background: var(--cs-table-header, #fafafa);
  border-bottom: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.06));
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
  background: var(--cs-subtle, rgba(15, 23, 42, 0.06));
  color: var(--cs-muted, #64748b);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .plm-facet-cnt--danger {
  background: var(--cs-danger-bg, #fef2f2);
  color: var(--cs-danger-fg, #b91c1c);
}
.cry-rd-root .plm-facet-cnt--warn {
  background: var(--cs-warning-bg, #fff3dd);
  color: var(--cs-warning-fg, #9a3412);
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
  background: var(--cs-subtle, #f4f4f5);
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.08));
  gap: 3px;
}
.cry-rd-root .plm-seg-inline {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--r-ctrl, 6px);
  background: var(--cs-subtle, #f4f4f5);
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.08));
  gap: 2px;
}
.cry-rd-root .plm-seg-btn {
  border: 0;
  background: transparent;
  color: var(--cs-muted, #64748b);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 5px 10px;
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 140ms var(--ease-out, ease-out), color 140ms ease-out, box-shadow 140ms ease-out;
}
.cry-rd-root .plm-seg-btn.is-active {
  background: var(--cs-surface, #ffffff);
  color: var(--cs-text-heading, #0f172a);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.cry-rd-root .plm-chip-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.cry-rd-root .plm-choice-chip {
  padding: 4px 12px;
  border-radius: var(--r-pill, 99999px);
  border: 1px solid var(--cs-border, #d6d6d6);
  background: var(--cs-surface, #ffffff);
  color: var(--cs-text-heading, #0f172a);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 120ms ease-out;
}
.cry-rd-root .plm-choice-chip.is-active {
  border-color: var(--cs-brand, #170057);
  background: var(--cs-selected, rgba(23, 0, 87, 0.09));
  color: var(--cs-brand, #170057);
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
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.09));
  background: var(--cs-bg, #f9f9f9);
  color: inherit;
  font: inherit;
  text-align: left;
  transition: background-color 110ms ease-out, border-color 110ms ease-out;
}
.cry-rd-root .plm-compact-row.is-click {
  cursor: pointer;
}
.cry-rd-root .plm-compact-row.is-click:hover {
  background: var(--cs-hover, rgba(15, 23, 42, 0.04));
  border-color: var(--cs-border, #d6d6d6);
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
  color: var(--cs-text-heading, #0f172a);
  min-width: 0;
}
.cry-rd-root .plm-compact-sub {
  font-size: 11.5px;
  color: var(--cs-muted, #64748b);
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
  color: var(--cs-muted, #64748b);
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
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.09));
  background: var(--cs-bg, #f9f9f9);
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
  border: 1px solid var(--cs-warning-fg, #b45309);
  background: var(--cs-warning-bg, #fff7ed);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .plm-sod-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--cs-warning-fg, #9a3412);
}

/* Compact Buttons & Row Actions */
.cry-rd-root .plm-btn-xs {
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
}
.cry-rd-root .cs-btn--danger {
  background: var(--cs-danger-fg, #dc2626);
  color: #ffffff;
  border-color: transparent;
}
.cry-rd-root .cs-btn--danger:hover {
  filter: brightness(0.92);
}
.cry-rd-root .plm-row-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.cry-rd-root .plm-select-compact {
  height: 26px;
  padding: 0 22px 0 8px;
  font-size: 12px;
}

/* Vault Preview & Watermark Banner */
.cry-rd-root .plm-vault-preview-frame {
  border-radius: var(--r-ctrl, 6px);
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.1));
  background: var(--cs-bg, #f9f9f9);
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
  background: #ffffff;
}
.cry-rd-root .plm-watermark-banner {
  padding: 8px 12px;
  border-radius: var(--r-ctrl, 6px);
  border: 1px dashed var(--cs-brand, #170057);
  background: var(--cs-selected, rgba(23, 0, 87, 0.05));
  color: var(--cs-brand, #170057);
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
  border-radius: var(--r-card, 8px);
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.09));
  background: var(--cs-bg, #f9f9f9);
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
  color: var(--cs-text-heading, #0f172a);
}

/* Tab 5: Crisp 1-Row Sync Freshness Bar */
.cry-rd-root .plm-sync-health-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 18px;
  padding: 10px 18px;
  border-radius: var(--r-card, 8px);
  border: 1px solid var(--cs-border-subtle, hsla(0, 0%, 8%, 0.09));
  background: var(--cs-surface, #ffffff);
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
  color: var(--cs-muted, #64748b);
}
.cry-rd-root .plm-sync-health-val {
  color: var(--cs-text-heading, #0f172a);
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
  background: var(--cs-success-fg, #15803d);
}
.cry-rd-root .plm-health-dot--warn {
  background: var(--cs-warning-fg, #d97706);
}
.cry-rd-root .plm-health-dot--alert {
  background: var(--cs-danger-fg, #dc2626);
}

/* Cross-Module Flow TR Readiness Card */
.cry-rd-root .plm-tr-card {
  margin-top: 10px;
  padding: 12px 14px;
  border-radius: var(--r-card, 8px);
  border: 1px solid var(--cs-divider, hsla(0, 0%, 8%, 0.1));
  background: var(--cs-bg, #f9f9f9);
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
  border-radius: var(--r-ctrl, 4px);
  background: var(--cs-surface, #ffffff);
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
  border-color: var(--cs-border, #d6d6d6);
  background: var(--cs-hover, rgba(15, 23, 42, 0.03));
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
  color: var(--cs-text-heading, #0f172a);
  line-height: 1.35;
}
.cry-rd-root .plm-tr-arrow {
  color: var(--cs-muted, #64748b);
  font-size: 11.5px;
  flex-shrink: 0;
}
.cry-rd-root .plm-tr-detail {
  color: var(--cs-muted, #64748b);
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
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  --v3d-canvas: #f9f9f9;
  --v3d-surface: #ffffff;
  --v3d-surface-elevated: rgba(255, 255, 255, 0.94);
  --v3d-border: rgba(15, 23, 42, 0.1);
  --v3d-divider: rgba(15, 23, 42, 0.06);
  --v3d-text: #0f172a;
  --v3d-muted: #64748b;
  --v3d-hover: rgba(15, 23, 42, 0.05);
  --v3d-accent: #170057;
  --v3d-accent-soft: rgba(23, 0, 87, 0.09);
  --v3d-accent-fg: #ffffff;
  --v3d-shadow: 0 24px 64px -12px rgba(15, 23, 42, 0.28), 0 4px 16px -4px rgba(15, 23, 42, 0.1);
  --v3d-ctrl-shadow: 0 8px 24px -6px rgba(15, 23, 42, 0.14), 0 1px 3px rgba(15, 23, 42, 0.08);
}

.cry-rd-root.plm-3d-backdrop[data-theme='dark'] {
  background: rgba(2, 6, 23, 0.68);
  --cs-bg: #111216;
  --cs-surface: #181a20;
  --cs-subtle: #232630;
  --cs-border: rgba(255, 255, 255, 0.12);
  --cs-border-subtle: rgba(255, 255, 255, 0.08);
  --cs-divider: rgba(255, 255, 255, 0.07);
  --cs-text: #e2e8f0;
  --cs-text-heading: #f8fafc;
  --cs-muted: #94a3b8;
  --cs-hover: rgba(255, 255, 255, 0.07);
  --cs-brand: #c4b5fd;
  --cs-selected: rgba(196, 181, 253, 0.16);
  --v3d-canvas: #111216;
  --v3d-surface: #181a20;
  --v3d-surface-elevated: rgba(24, 26, 32, 0.94);
  --v3d-border: rgba(255, 255, 255, 0.1);
  --v3d-divider: rgba(255, 255, 255, 0.07);
  --v3d-text: #f1f5f9;
  --v3d-muted: #94a3b8;
  --v3d-hover: rgba(255, 255, 255, 0.07);
  --v3d-accent: #c4b5fd;
  --v3d-accent-soft: rgba(196, 181, 253, 0.16);
  --v3d-accent-fg: #111216;
  --v3d-shadow: 0 28px 72px -12px rgba(0, 0, 0, 0.72), 0 4px 18px -4px rgba(0, 0, 0, 0.45);
  --v3d-ctrl-shadow: 0 10px 28px -6px rgba(0, 0, 0, 0.55), 0 1px 3px rgba(0, 0, 0, 0.35);
}

.cry-rd-root .plm-3d-shell {
  width: 100%;
  height: 100%;
  max-width: 1480px;
  max-height: 920px;
  border-radius: 12px;
  border: 1px solid var(--v3d-border);
  background: var(--v3d-surface);
  color: var(--v3d-text);
  box-shadow: var(--v3d-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.cry-rd-root .plm-3d-header {
  height: 52px;
  flex: 0 0 auto;
  padding: 0 14px 0 18px;
  border-bottom: 1px solid var(--v3d-divider);
  background: var(--v3d-surface);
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
  color: var(--v3d-accent);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-filename {
  font-size: 14px;
  font-weight: 600;
  color: var(--v3d-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cry-rd-root .plm-3d-meta-chip {
  font-size: 11.5px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--v3d-hover);
  color: var(--v3d-muted);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-dims {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--v3d-muted);
  padding-left: 6px;
  border-left: 1px solid var(--v3d-divider);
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
  border: 1px solid var(--v3d-border);
  background: var(--v3d-surface);
  color: var(--v3d-text);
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
  background: var(--v3d-hover);
}

.cry-rd-root .plm-3d-tool-btn.is-active {
  border-color: var(--v3d-accent);
  background: var(--v3d-accent-soft);
  color: var(--v3d-accent);
  font-weight: 600;
}

.cry-rd-root .plm-3d-count-pill {
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 9999px;
  background: var(--v3d-accent);
  color: var(--v3d-accent-fg);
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
  color: var(--v3d-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 120ms ease-out, color 120ms ease-out;
}

.cry-rd-root .plm-3d-close-btn:hover {
  background: var(--v3d-hover);
  color: var(--v3d-text);
}

.cry-rd-root .plm-3d-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
  background: var(--v3d-canvas);
}

.cry-rd-root .plm-3d-stage {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  position: relative;
  overflow: hidden;
  background: var(--v3d-canvas);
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
  border: 1px solid var(--v3d-border);
  background: var(--v3d-surface-elevated);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--v3d-ctrl-shadow);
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
  color: var(--v3d-muted);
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
  background: var(--v3d-hover);
  color: var(--v3d-text);
}

.cry-rd-root .plm-3d-view-btn.is-active {
  background: var(--v3d-accent-soft);
  color: var(--v3d-accent);
  font-weight: 600;
}

.cry-rd-root .plm-3d-view-sep {
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: var(--v3d-border);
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
  background: var(--v3d-accent);
  color: var(--v3d-accent-fg);
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  box-shadow: var(--v3d-ctrl-shadow);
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
  border: 2px solid #ffffff;
  background: #170057;
  color: #ffffff;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(15, 23, 42, 0.35);
  transition: opacity 100ms ease-out, box-shadow 120ms ease-out;
  will-change: transform;
}

.cry-rd-root.plm-3d-backdrop[data-theme='dark'] .plm-3d-pin {
  border-color: #181a20;
  background: #c4b5fd;
  color: #111216;
}

.cry-rd-root .plm-3d-pin.is-resolved {
  background: #15803d;
  color: #ffffff;
}

.cry-rd-root .plm-3d-pin.is-selected {
  box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.38), 0 4px 12px rgba(15, 23, 42, 0.4);
  z-index: 2;
}

.cry-rd-root .plm-3d-pin--draft {
  background: #d97706;
  color: #ffffff;
  pointer-events: none;
}

.cry-rd-root .plm-3d-measure-pill {
  position: absolute;
  top: 0;
  left: 0;
  opacity: 0;
  padding: 3px 9px;
  border-radius: 9999px;
  background: var(--v3d-accent);
  color: var(--v3d-accent-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: var(--v3d-ctrl-shadow);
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
  border: 1px solid var(--v3d-border);
  background: var(--v3d-surface-elevated);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--v3d-ctrl-shadow);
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
  color: var(--v3d-text);
  white-space: nowrap;
  min-width: 52px;
}

.cry-rd-root .plm-3d-slider {
  flex: 1 1 auto;
  min-width: 140px;
  accent-color: var(--v3d-accent);
  cursor: pointer;
}

.cry-rd-root .plm-3d-dock-val {
  min-width: 56px;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--v3d-text);
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-axis-group {
  display: inline-flex;
  padding: 2px;
  border-radius: 6px;
  background: var(--v3d-hover);
  gap: 2px;
}

.cry-rd-root .plm-3d-axis-btn {
  width: 26px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--v3d-muted);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.cry-rd-root .plm-3d-axis-btn.is-active {
  background: var(--v3d-accent);
  color: var(--v3d-accent-fg);
}

.cry-rd-root .plm-3d-measure-text {
  color: var(--v3d-text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-mini-btn {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--v3d-border);
  background: var(--v3d-surface);
  color: var(--v3d-text);
  font: inherit;
  font-size: 11.5px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
}

.cry-rd-root .plm-3d-mini-btn:hover {
  background: var(--v3d-hover);
}

.cry-rd-root .plm-3d-mini-btn.is-active {
  border-color: var(--v3d-accent);
  background: var(--v3d-accent-soft);
  color: var(--v3d-accent);
  font-weight: 600;
}

.cry-rd-root .plm-3d-mini-btn--danger {
  border-color: #dc2626;
  background: #dc2626;
  color: #ffffff;
}

.cry-rd-root .plm-3d-link-btn {
  border: 0;
  background: transparent;
  color: var(--v3d-accent);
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
  background: var(--v3d-surface);
  display: flex;
  flex-direction: column;
  min-height: 0;
  z-index: 14;
}

.cry-rd-root .plm-3d-side--left {
  border-right: 1px solid var(--v3d-divider);
}

.cry-rd-root .plm-3d-side--right {
  width: 320px;
  flex: 0 0 320px;
  border-left: 1px solid var(--v3d-divider);
}

.cry-rd-root .plm-3d-side-head {
  padding: 11px 14px;
  border-bottom: 1px solid var(--v3d-divider);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--v3d-text);
}

.cry-rd-root .plm-3d-side-empty {
  padding: 24px 14px;
  text-align: center;
  font-size: 12px;
  color: var(--v3d-muted);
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
  background: var(--v3d-hover);
}

.cry-rd-root .plm-3d-tree-row.is-selected {
  background: var(--v3d-accent-soft);
  border-color: var(--v3d-accent);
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
  color: var(--v3d-text);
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
  border: 1px solid rgba(15, 23, 42, 0.16);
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
  color: var(--v3d-muted);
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
  color: var(--v3d-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cry-rd-root .plm-3d-eye-btn:hover {
  background: var(--v3d-hover);
  color: var(--v3d-text);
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
  border: 1px solid var(--v3d-divider);
  background: transparent;
  color: var(--v3d-muted);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.cry-rd-root .plm-3d-filter-btn.is-active {
  border-color: var(--v3d-accent);
  background: var(--v3d-accent-soft);
  color: var(--v3d-accent);
  font-weight: 600;
}

.cry-rd-root .plm-3d-draft-card {
  margin: 8px 10px 2px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--v3d-accent);
  background: var(--v3d-accent-soft);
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
  border: 1px solid var(--v3d-divider);
  background: var(--v3d-canvas);
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 110ms ease-out;
}

.cry-rd-root .plm-3d-markup-card.is-selected {
  border-color: var(--v3d-accent);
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
  background: var(--v3d-accent);
  color: var(--v3d-accent-fg);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.cry-rd-root .plm-3d-markup-num.is-resolved {
  background: #15803d;
  color: #ffffff;
}

.cry-rd-root .plm-3d-markup-head-text {
  min-width: 0;
  flex: 1 1 auto;
}

.cry-rd-root .plm-3d-markup-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--v3d-text);
  line-height: 1.35;
}

.cry-rd-root .plm-3d-markup-meta {
  margin-top: 3px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--v3d-muted);
}

.cry-rd-root .plm-3d-cat-tag {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--v3d-accent-soft);
  color: var(--v3d-accent);
  font-weight: 500;
}

.cry-rd-root .plm-3d-markup-comment {
  margin: 0;
  font-size: 12px;
  color: var(--v3d-muted);
  line-height: 1.5;
  white-space: pre-wrap;
}

.cry-rd-root .plm-3d-markup-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--v3d-divider);
}

.cry-rd-root .plm-3d-issue-chip {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--v3d-accent);
  background: var(--v3d-accent-soft);
  color: var(--v3d-accent);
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
  color: var(--v3d-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cry-rd-root .plm-3d-icon-del:hover {
  background: rgba(220, 38, 38, 0.12);
  color: #dc2626;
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
  background: var(--v3d-canvas);
  padding: 24px;
  text-align: center;
}

.cry-rd-root .plm-3d-spinner {
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  border: 2.5px solid var(--v3d-border);
  border-top-color: var(--v3d-accent);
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
  color: var(--v3d-text);
}

.cry-rd-root .plm-3d-state-sub {
  font-size: 12px;
  color: var(--v3d-muted);
}

.cry-rd-root .plm-3d-error-card {
  max-width: 420px;
  padding: 20px 22px;
  border-radius: 10px;
  border: 1px solid var(--v3d-border);
  background: var(--v3d-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cry-rd-root .plm-3d-error-card p {
  margin: 0;
  font-size: 12.5px;
  color: var(--v3d-muted);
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
    box-shadow: var(--v3d-ctrl-shadow);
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
  border-radius: var(--r-card, 8px);
  border: 1px solid color-mix(in srgb, var(--cs-brand, #170057) 24%, var(--cs-border-subtle, rgba(15, 23, 42, 0.12)));
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--cs-brand, #170057) 5%, var(--cs-surface, #ffffff)) 0%,
    var(--cs-surface, #ffffff) 100%
  );
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: border-color 140ms var(--ease-out, ease-out), box-shadow 140ms var(--ease-out, ease-out),
    transform 100ms ease-out;
}
.cry-rd-root .plm-drawer-3d-card:hover {
  border-color: var(--cs-brand, #170057);
  box-shadow: 0 4px 14px -4px color-mix(in srgb, var(--cs-brand, #170057) 22%, transparent);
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
  background: var(--cs-selected, rgba(23, 0, 87, 0.08));
  color: var(--cs-brand, #170057);
  border: 1px solid color-mix(in srgb, var(--cs-brand, #170057) 18%, transparent);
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
  background: var(--cs-brand, #170057);
  color: var(--cs-on-brand, #ffffff);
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
  color: var(--cs-text-heading, #0f172a);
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
  border-top: 1px solid var(--cs-divider, rgba(15, 23, 42, 0.08));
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
  color: var(--cs-text, #334155);
}

.cry-rd-root .plm-drawer-3d-empty {
  margin-bottom: 12px;
  padding: 9px 12px;
  border-radius: var(--r-card, 8px);
  border: 1px dashed var(--cs-border, #d6d6d6);
  background: var(--cs-bg, #f9f9f9);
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
  color: var(--cs-muted, #64748b);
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
  color: var(--cs-danger-fg, #b91c1c);
}

/* ==================== Flow View Compactness Plan A (High-Density Swimlanes) ==================== */
.cry-rd-root .ipd-matrix {
  min-width: 908px;
  grid-template-columns: 88px repeat(var(--st-cnt, 6), minmax(0, 1fr));
}
.cry-rd-root .ipd-matrix.is-l3.is-pdp {
  min-width: 1188px;
  grid-template-columns: 88px minmax(146px, 0.78fr) minmax(146px, 0.78fr) minmax(194px, 1.05fr) minmax(190px, 1.02fr) minmax(204px, 1.1fr) minmax(190px, 1.02fr);
}
.cry-rd-root .ipd-matrix.is-l3.is-dyn {
  min-width: calc(88px + var(--st-cnt, 3) * 215px);
  grid-template-columns: 88px repeat(var(--st-cnt, 3), minmax(215px, 1fr));
}
.cry-rd-root .ipd-m-corner {
  padding: 6px 8px;
}
.cry-rd-root .ipd-m-sthead {
  padding: 8px 9px;
}
.cry-rd-root .ipd-m-lane {
  padding: 6px 8px;
  overflow: hidden;
}
.cry-rd-root .ipd-m-lane-name {
  display: block;
  max-width: 100%;
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .ipd-m-cell,
.cry-rd-root .ipd-m-cell.is-review {
  padding: 5px 6px;
  gap: 3px;
}
.cry-rd-root .ipd-matrix.is-l3 .ipd-m-cell:not(.is-review) {
  padding: 6px;
  gap: 4px;
}
.cry-rd-root .ipd-matrix.is-l3 .ipd-m-cell.is-review {
  padding: 5px 6px;
  gap: 3px;
}
.cry-rd-root .ipd-gate-btn {
  padding: 4px 7px;
  gap: 5px;
  font-size: 11.5px;
  line-height: 1.25;
  align-items: center;
}
.cry-rd-root .ipd-gate-btn.is-dim {
  opacity: 0.35;
}
.cry-rd-root .ipd-l2-card {
  padding: 4px 8px;
  gap: 3px;
  min-height: 28px;
  justify-content: center;
}
.cry-rd-root .ipd-matrix.is-l3 .ipd-l2-card {
  padding: 5px 7px;
  gap: 3px;
  min-height: 0;
  justify-content: flex-start;
}
.cry-rd-root .ipd-l2-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  width: 100%;
}
.cry-rd-root .ipd-l2-name {
  font-size: 12px;
  line-height: 1.3;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .ipd-matrix.is-l3 .ipd-l2-name {
  font-size: 12px;
  font-weight: 600;
}
.cry-rd-root .ipd-l2-tag {
  font-size: 11px;
  line-height: 1.2;
  flex-shrink: 0;
  white-space: nowrap;
}
.cry-rd-root .ipd-l2-tag.is-danger {
  color: var(--cs-danger-fg, #b91c1c);
  font-weight: 600;
}
.cry-rd-root .ipd-l2-bar {
  height: 2px;
  margin-top: 1px;
}
.cry-rd-root .ipd-l3-list {
  margin-top: 2px;
  padding-top: 4px;
  gap: 3px;
}
.cry-rd-root .ipd-l3-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  padding: 4px 7px;
  margin: 0 -2px;
  border-radius: var(--r-ctrl, 4px);
  font-size: 11.5px;
  line-height: 1.3;
}
.cry-rd-root .ipd-l3-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.cry-rd-root .ipd-l3-name {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  line-height: 1.3;
}
.cry-rd-root .ipd-l3-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.cry-rd-root .ipd-l3-meta {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  line-height: 1.25;
  color: var(--cs-muted, #64748b);
}
.cry-rd-root .ipd-l3-chip {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 10px;
  line-height: 1.2;
  padding: 1px 5px;
  border-radius: 3px;
  font-weight: 500;
}
.cry-rd-root .ipd-l3-chip.is-warn {
  background: var(--cs-warning-bg, #fff3dd);
  color: var(--cs-warning-fg, #9a3412);
}
.cry-rd-root .ipd-cell-toggle-btn {
  width: 100%;
  height: 24px;
  padding: 0 8px;
  margin-top: 1px;
  border-radius: var(--r-ctrl, 4px);
  border: 1px dashed var(--cs-border, #d6d6d6);
  background: transparent;
  color: var(--cs-muted, #64748b);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: border-color 120ms ease-out, color 120ms ease-out, background-color 120ms ease-out;
}
.cry-rd-root .ipd-cell-toggle-btn:hover {
  border-color: var(--cs-brand, #170057);
  color: var(--cs-brand, #170057);
  background: var(--cs-selected, rgba(23, 0, 87, 0.06));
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
  color: var(--sw-text, var(--cs-text));
  font-family: var(--cs-font);
  padding: var(--cs-space-1) var(--cs-space-0-5);
  gap: var(--cs-space-3);
  font-size: var(--cs-type-label-size);
  line-height: var(--cs-type-label-leading);
  font-weight: var(--cs-weight-medium);
  --rd-nav-selection: var(--cs-brand-50);
}
.sw-rd-root[data-theme="dark"] .rd-navigation,
.sw-rd-root.rd-navigation[data-theme="dark"] {
  --rd-nav-selection: color-mix(in srgb, var(--cs-brand-400) 24%, var(--cs-surface));
}
@media (prefers-color-scheme: dark) {
  .sw-rd-root .cs-app:not([data-theme]) .ops-logo-mark { color: var(--cs-brand-300); }
  .sw-rd-root .cs-app:not([data-theme]) .rd-navigation {
    --rd-nav-selection: color-mix(in srgb, var(--cs-brand-400) 24%, var(--cs-surface));
  }
}
.sw-rd-root .ops-sidebar > .rd-navigation { overflow-y: auto; }
.sw-rd-root.rd-navigation { min-height: 100%; background: transparent; }
.sw-rd-root .rd-nav-heading {
  padding: var(--cs-space-1-5) var(--cs-space-2);
  font-size: var(--cs-type-caption-size);
  line-height: var(--cs-type-caption-leading);
  color: var(--sw-muted-text, var(--cs-muted));
}
.sw-rd-root .rd-nav-list .rd-nav-item {
  box-sizing: border-box;
  display: flex;
  width: 100%;
  align-items: center;
  gap: var(--cs-space-2);
  height: var(--cs-space-8);
  min-height: var(--cs-space-8);
  padding: 0 var(--cs-space-2);
  border: 0;
  border-radius: var(--cs-radius-md);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.sw-rd-root .rd-nav-list .rd-nav-item:hover { background: var(--cs-item-hover-bg); }
.sw-rd-root .rd-nav-list .rd-nav-item:is([aria-current="page"], [data-active="true"]) {
  background: var(--rd-nav-selection);
  color: var(--cs-brand);
  font-weight: var(--cs-weight-semibold);
}
.sw-rd-root:is(.rd-navigation) .rd-nav-item svg,
.sw-rd-root .rd-navigation .rd-nav-item svg { color: currentColor; flex-shrink: 0; }
.sw-rd-root .rd-nav-item:focus-visible { outline: 2px solid var(--sw-accent, var(--cs-brand)); outline-offset: -2px; }
.sw-rd-root .rd-nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sw-rd-root .rd-nav-chevron { transition: transform 160ms ease; }
.sw-rd-root .rd-nav-toggle[aria-expanded="true"] .rd-nav-chevron { transform: rotate(90deg); }
.sw-rd-root .rd-nav-count {
  min-width: 20px;
  padding-inline: 5px;
  border-radius: 999px;
  background: var(--sw-accent, var(--cs-brand));
  color: var(--sw-surface, var(--cs-on-brand));
  border: 1px solid var(--sw-border, var(--cs-border));
  font-size: 11px;
  font-weight: 650;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-nav-sublist {
  margin: var(--cs-space-0-5) var(--cs-space-1) var(--cs-space-1) var(--cs-space-4);
  padding-inline-start: var(--cs-space-2);
  border-left: 1px solid var(--sw-border, var(--cs-border));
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
.sw-rd-root .rd-nav-list .rd-nav-flyout .rd-nav-item { padding: 0 var(--cs-space-2); }
.sw-rd-root .rd-nav-flyout {
  position: fixed;
  z-index: 5;
  width: 166px;
  max-height: calc(100dvh - 16px);
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--sw-border, var(--cs-border));
  border-radius: 8px;
  background: var(--sw-surface, var(--cs-surface));
  box-shadow: 0 6px 18px rgb(0 0 0 / .17);
}
.sw-rd-root .cs-tab-line-ink,
.sw-rd-root .cs-tab-pill-thumb {
  width: 100px;
  transform-origin: left center;
  transition-property: transform;
}
@media (prefers-reduced-transparency: reduce) {
  .sw-rd-root :is(.plm-3d-viewbar, .plm-3d-dock) {
    background: var(--v3d-surface);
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
  background: rgb(15 23 42 / .35);
}
.sw-rd-root [data-rd-overlay="dialog"] { animation: rd-overlay-fade 160ms ease-out; }
.sw-rd-root [data-rd-overlay="drawer"] > :first-child { animation: rd-drawer-enter 180ms ease-out; }
.sw-rd-root [data-rd-overlay="drawer"]:is(aside) { animation: rd-drawer-enter 180ms ease-out; }
@keyframes rd-overlay-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes rd-drawer-enter { from { transform: translateX(24px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .sw-rd-root .rd-nav-chevron,
  .sw-rd-root :is(.cs-tab-line-ink, .cs-tab-pill-thumb) { transition: none; }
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
  outline: 2px solid var(--cs-brand);
  outline-offset: -2px;
}
.sw-rd-root .rd-skeleton {
  display: block;
  max-width: 100%;
  border-radius: var(--r-ctrl, 4px);
  background: var(--cs-subtle);
  box-shadow: inset 0 0 0 1px var(--cs-divider);
}
`;

export const SCOPED_PLUGIN_OVERRIDES_CSS = baseOverrides + SCOPED_NAV_CSS;
