const PRE_RESEARCH_STYLE_ID = 'sw-rd-pre-research-styles';

export const PRE_RESEARCH_CSS = `
.cry-rd-root .pr-page {
  background: var(--background);
  min-height: calc(100vh - 56px);
  padding: 20px 24px 36px;
  color: var(--foreground);
}
.cry-rd-root .pr-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.cry-rd-root .pr-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.cry-rd-root .pr-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--foreground);
  letter-spacing: -0.01em;
}
.cry-rd-root .pr-header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  position: relative;
}
.cry-rd-root .pr-badge-confidential {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--primary) 28%, var(--border));
  background: var(--card);
  color: var(--primary);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.cry-rd-root .pr-badge-confidential:hover {
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  border-color: var(--primary);
}
.cry-rd-root .pr-isolation-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 40;
  width: 360px;
  max-width: calc(100vw - 32px);
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--sw-shadow-popover);
  padding: 16px;
}
.cry-rd-root .pr-isolation-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.cry-rd-root .pr-isolation-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--primary);
}
.cry-rd-root .pr-isolation-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .pr-isolation-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: color-mix(in srgb, var(--foreground) 80%, var(--muted-foreground));
}
.cry-rd-root .pr-isolation-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--primary);
  margin-top: 6px;
  flex-shrink: 0;
}
.cry-rd-root .pr-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  text-decoration: none;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.cry-rd-root .pr-btn:hover:not(:disabled) {
  background: var(--muted);
  border-color: color-mix(in srgb, var(--foreground) 20%, var(--border));
}
.cry-rd-root .pr-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.cry-rd-root .pr-btn--primary {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--primary-foreground);
}
.cry-rd-root .pr-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--primary) 88%, var(--foreground));
  border-color: color-mix(in srgb, var(--primary) 88%, var(--foreground));
  color: var(--primary-foreground);
}
.cry-rd-root .pr-btn--ghost {
  border-color: transparent;
  background: transparent;
  color: var(--muted-foreground);
  padding: 6px 8px;
}
.cry-rd-root .pr-btn--ghost:hover:not(:disabled) {
  background: var(--muted);
  color: var(--foreground);
}
.cry-rd-root .pr-btn--sm {
  padding: 4px 10px;
  font-size: 12px;
  border-radius: 6px;
}
.cry-rd-root .pr-tabs-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
.cry-rd-root .pr-tabs-list {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: var(--muted);
  border: 1px solid var(--border);
}
.cry-rd-root .pr-tab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 14px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.cry-rd-root .pr-tab-btn[data-state="active"],
.cry-rd-root .pr-tab-btn[aria-selected="true"] {
  background: var(--card);
  color: var(--primary);
  font-weight: 600;
  box-shadow: var(--sw-shadow-xs);
}
.cry-rd-root .pr-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.cry-rd-root .pr-filter-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.cry-rd-root .pr-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.cry-rd-root .pr-pill:hover {
  border-color: color-mix(in srgb, var(--foreground) 22%, var(--border));
  color: var(--foreground);
}
.cry-rd-root .pr-pill--active {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--primary-foreground);
}
.cry-rd-root .pr-pill--active:hover {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--primary-foreground);
}
.cry-rd-root .pr-toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.cry-rd-root .pr-search-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.cry-rd-root .pr-search-icon {
  position: absolute;
  left: 10px;
  color: var(--muted-foreground);
  pointer-events: none;
}
.cry-rd-root .pr-search-input {
  height: 34px;
  width: 240px;
  max-width: 100%;
  padding: 0 12px 0 32px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font-size: 13px;
  outline: none;
}
.cry-rd-root .pr-search-input:focus {
  border-color: var(--primary);
}
.cry-rd-root .pr-view-toggle {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  overflow: hidden;
}
.cry-rd-root .pr-view-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.cry-rd-root .pr-view-btn--active {
  background: color-mix(in srgb, var(--primary) 12%, var(--card));
  color: var(--primary);
}
.cry-rd-root .pr-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 16px;
}
.cry-rd-root .pr-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.cry-rd-root .pr-card:hover {
  border-color: color-mix(in srgb, var(--foreground) 22%, var(--border));
  box-shadow: var(--sw-shadow-sm);
}
.cry-rd-root .pr-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.cry-rd-root .pr-card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--foreground);
  line-height: 1.35;
}
.cry-rd-root .pr-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.cry-rd-root .pr-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--muted);
  color: color-mix(in srgb, var(--foreground) 80%, var(--muted-foreground));
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}
.cry-rd-root .pr-tag--brand {
  border-color: color-mix(in srgb, var(--primary) 28%, var(--border));
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  color: var(--primary);
}
.cry-rd-root .pr-tag--ok {
  border-color: color-mix(in srgb, var(--chart-2) 32%, var(--border));
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-2) 65%, var(--foreground));
}
.cry-rd-root .pr-tag--warn {
  border-color: color-mix(in srgb, var(--chart-5) 35%, var(--border));
  background: color-mix(in srgb, var(--chart-5) 14%, var(--card));
  color: color-mix(in srgb, var(--chart-5) 65%, var(--foreground));
}
.cry-rd-root .pr-tag--info {
  border-color: color-mix(in srgb, var(--chart-1) 32%, var(--border));
  background: color-mix(in srgb, var(--chart-1) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-1) 65%, var(--foreground));
}
.cry-rd-root .pr-status-dot-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
.cry-rd-root .pr-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--chart-2);
  flex-shrink: 0;
}
.cry-rd-root .pr-status-dot--warn {
  background: var(--chart-5);
}
.cry-rd-root .pr-status-dot--muted {
  background: var(--muted-foreground);
}
.cry-rd-root .pr-positioning {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted-foreground);
}
.cry-rd-root .pr-metrics-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: var(--muted);
  border: 1px solid var(--border);
}
.cry-rd-root .pr-metric-mini {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.cry-rd-root .pr-metric-mini-label {
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cry-rd-root .pr-metric-mini-val {
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cry-rd-root .pr-card-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--muted-foreground);
}
.cry-rd-root .pr-card-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.cry-rd-root .pr-grid-table {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow-x: auto;
  overflow-y: hidden;
  max-width: 100%;
}
.cry-rd-root .pr-grid-head,
.cry-rd-root .pr-grid-row {
  display: grid;
  align-items: center;
  gap: 12px;
  padding: 11px 16px;
}
.cry-rd-root .pr-grid-head > div,
.cry-rd-root .pr-grid-row > div {
  min-width: 0;
}
.cry-rd-root .pr-grid-head {
  background: var(--muted);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
}
.cry-rd-root .pr-grid-row {
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  color: var(--foreground);
}
.cry-rd-root .pr-grid-row:last-child {
  border-bottom: none;
}
.cry-rd-root .pr-grid-row:hover {
  background: var(--accent);
}
.cry-rd-root .pr-grid-topics {
  grid-template-columns: minmax(160px, 1.4fr) minmax(120px, 0.9fr) minmax(180px, 1.6fr) minmax(120px, 1fr) minmax(176px, auto);
  min-width: 820px;
}
.cry-rd-root .pr-grid-docs {
  grid-template-columns: minmax(180px, 2fr) minmax(116px, 1.1fr) minmax(88px, 0.7fr) minmax(92px, 0.75fr) minmax(208px, auto);
  min-width: 756px;
}
.cry-rd-root .pr-grid-reviews {
  grid-template-columns: minmax(160px, 1.4fr) minmax(110px, 0.9fr) 104px minmax(180px, 1.8fr) 88px;
  min-width: 716px;
}
.cry-rd-root .pr-grid-metrics {
  grid-template-columns: minmax(140px, 1.2fr) minmax(100px, 0.9fr) minmax(100px, 0.9fr) 100px minmax(160px, 1.5fr);
  min-width: 676px;
}
.cry-rd-root .pr-docs-shell {
  container-type: inline-size;
  container-name: pr-docs-shell;
  min-width: 0;
}
.cry-rd-root .pr-docs-layout {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.cry-rd-root .pr-docs-main {
  min-width: 0;
}
.cry-rd-root .pr-tree-panel {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px;
}
.cry-rd-root .pr-tree-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  padding: 4px 8px 8px;
}
.cry-rd-root .pr-tree-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cry-rd-root .pr-tree-children {
  list-style: none;
  margin: 2px 0 4px;
  padding: 0 0 0 18px;
  border-left: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cry-rd-root .pr-tree-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: color-mix(in srgb, var(--foreground) 80%, var(--muted-foreground));
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.cry-rd-root .pr-tree-btn:hover {
  background: var(--muted);
}
.cry-rd-root .pr-tree-btn--active {
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  color: var(--primary);
  font-weight: 600;
}
.cry-rd-root .pr-tree-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cry-rd-root .pr-tree-count {
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--muted-foreground);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--muted);
}
.cry-rd-root .pr-tree-btn--active .pr-tree-count {
  background: color-mix(in srgb, var(--primary) 16%, var(--card));
  color: var(--primary);
}
.cry-rd-root .pr-section-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 18px 20px;
  margin-bottom: 16px;
}
.cry-rd-root .pr-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.cry-rd-root .pr-section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-patent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 14px;
}
.cry-rd-root .pr-patent-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .pr-locked-shell {
  min-height: calc(100vh - 96px);
  background: var(--background);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.cry-rd-root .pr-locked-card {
  max-width: 440px;
  width: 100%;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 32px 28px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.cry-rd-root .pr-locked-icon {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  border: 1px solid color-mix(in srgb, var(--primary) 26%, var(--border));
  color: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
}
.cry-rd-root .pr-breadcrumb-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 20px;
  background: var(--card);
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  z-index: 20;
}
.cry-rd-root .pr-breadcrumb-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.cry-rd-root .pr-crumb-sep {
  color: var(--muted-foreground);
  font-size: 13px;
}
.cry-rd-root .pr-crumb-text {
  font-size: 13px;
  color: var(--muted-foreground);
}
.cry-rd-root .pr-crumb-current {
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-detail-body {
  max-width: 1320px;
  margin: 0 auto;
  padding: 20px 24px 40px;
}
.cry-rd-root .pr-roadmap-steps {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.cry-rd-root .pr-step-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  background: var(--muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .pr-step-card--done {
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  border-color: color-mix(in srgb, var(--chart-2) 32%, var(--border));
}
.cry-rd-root .pr-step-card--current {
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  border-color: var(--primary);
}
.cry-rd-root .pr-step-num {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .pr-step-card--current .pr-step-num {
  color: var(--primary);
}
.cry-rd-root .pr-step-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-step-note {
  font-size: 12px;
  color: var(--muted-foreground);
  line-height: 1.4;
}
.cry-rd-root .pr-reader-shell {
  background: var(--background);
  min-height: calc(100vh - 56px);
  display: flex;
  flex-direction: column;
}
.cry-rd-root .pr-reader-viewport {
  flex: 1;
  min-height: calc(100vh - 124px);
  display: flex;
  flex-direction: column;
}
.cry-rd-root .pr-iframe-wrap {
  position: relative;
  flex: 1;
  min-height: calc(100vh - 132px);
  background: var(--card);
}
.cry-rd-root .pr-iframe {
  width: 100%;
  height: calc(100vh - 132px);
  border: none;
  display: block;
  background: var(--card);
}
.cry-rd-root .pr-drawer-body .pr-iframe-wrap,
.cry-rd-root .pr-drawer-body .pr-iframe {
  min-height: 320px;
  height: 50vh;
  flex: none;
}
.cry-rd-root .pr-report-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.cry-rd-root .pr-report-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
}
.cry-rd-root .pr-report-bar-left,
.cry-rd-root .pr-report-bar-actions,
.cry-rd-root .pr-report-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.cry-rd-root .pr-report-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-report-select {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: auto;
  min-width: 0;
  height: 32px;
  max-width: 420px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.cry-rd-root .pr-report-iframe-host {
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  background: var(--card);
}
.cry-rd-root .pr-report-iframe-host .pr-iframe-wrap,
.cry-rd-root .pr-report-iframe-host .pr-iframe {
  min-height: 78vh;
  height: 78vh;
}
.cry-rd-root .pr-report-md-host .pr-md-layout {
  padding: 4px 0 16px;
}
.cry-rd-root .pr-md-layout {
  max-width: 1320px;
  width: 100%;
  margin: 0 auto;
  padding: 20px 24px 48px;
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
.cry-rd-root .pr-md-toc {
  position: sticky;
  top: 72px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  max-height: calc(100vh - 110px);
  overflow-y: auto;
}
.cry-rd-root .pr-md-toc-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-bottom: 8px;
}
.cry-rd-root .pr-md-toc-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .pr-md-toc-btn {
  width: 100%;
  border: none;
  background: transparent;
  text-align: left;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.4;
  color: color-mix(in srgb, var(--foreground) 80%, var(--muted-foreground));
  cursor: pointer;
}
.cry-rd-root .pr-md-toc-btn:hover {
  background: color-mix(in srgb, var(--primary) 10%, var(--card));
  color: var(--primary);
}
.cry-rd-root .pr-md-article {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 28px 34px;
  color: var(--foreground);
  line-height: 1.75;
  font-size: 13px;
}
.cry-rd-root .pr-md-article h1 {
  margin: 0 0 14px;
  font-size: 22px;
  font-weight: 600;
  color: var(--foreground);
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
.cry-rd-root .pr-md-article h2 {
  margin: 24px 0 10px;
  font-size: 17px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-md-article h3 {
  margin: 18px 0 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-md-article p {
  margin: 0 0 12px;
}
.cry-rd-root .pr-md-article ul,
.cry-rd-root .pr-md-article ol {
  margin: 0 0 12px;
  padding-left: 22px;
}
.cry-rd-root .pr-md-article pre {
  margin: 12px 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--muted);
  border: 1px solid var(--border);
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.6;
}
.cry-rd-root .pr-md-inline-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--muted);
  border: 1px solid var(--border);
  color: var(--primary);
  font-size: 0.9em;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.cry-rd-root .pr-md-article blockquote {
  margin: 12px 0;
  padding: 10px 14px;
  background: var(--muted);
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--muted-foreground);
}
.cry-rd-root .pr-md-table {
  margin: 14px 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
}
.cry-rd-root .pr-md-table-row {
  display: grid;
  border-bottom: 1px solid var(--border);
}
.cry-rd-root .pr-md-table-row:last-child {
  border-bottom: none;
}
.cry-rd-root .pr-md-table-row--head {
  background: var(--muted);
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .pr-md-table-cell {
  padding: 8px 12px;
  font-size: 13px;
  min-width: 100px;
}
.cry-rd-root .pr-binary-wrap {
  max-width: 680px;
  width: 100%;
  margin: 36px auto;
  padding: 0 20px;
}
.cry-rd-root .pr-binary-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.cry-rd-root .pr-kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.cry-rd-root .pr-kv-item {
  background: var(--muted);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}
.cry-rd-root .pr-kv-label {
  font-size: 12px;
  color: var(--muted-foreground);
  margin-bottom: 4px;
}
.cry-rd-root .pr-kv-val {
  font-size: 13px;
  font-weight: 500;
  color: var(--foreground);
  word-break: break-all;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .pr-drawer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.cry-rd-root .pr-drawer-action-btns {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.cry-rd-root .pr-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.cry-rd-root .pr-empty-box {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 36px 24px;
  text-align: center;
  color: var(--muted-foreground);
  font-size: 13px;
}
@container pr-docs-shell (max-width: 1040px) {
  .cry-rd-root .pr-docs-layout {
    grid-template-columns: 1fr;
  }
  .cry-rd-root .pr-tree-panel {
    max-height: 240px;
    overflow-y: auto;
  }
}
@container pr-docs-shell (max-width: 640px) {
  .cry-rd-root .pr-grid-docs {
    grid-template-columns: 1fr;
    min-width: 0;
  }
}
@media (max-width: 1200px) {
  .cry-rd-root .pr-docs-layout {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 960px) {
  .cry-rd-root .pr-docs-layout,
  .cry-rd-root .pr-md-layout {
    grid-template-columns: 1fr;
  }
  .cry-rd-root .pr-roadmap-steps {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .cry-rd-root .pr-grid-topics,
  .cry-rd-root .pr-grid-docs,
  .cry-rd-root .pr-grid-reviews,
  .cry-rd-root .pr-grid-metrics {
    grid-template-columns: 1fr;
    min-width: 0;
  }
}
`;

export function injectPreResearchStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(PRE_RESEARCH_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = PRE_RESEARCH_STYLE_ID;
  style.textContent = PRE_RESEARCH_CSS;
  document.head.appendChild(style);
}
