const PRE_RESEARCH_STYLE_ID = 'sw-rd-pre-research-styles';

const PRE_RESEARCH_CSS = `
.cry-rd-root .pr-page {
  background: #f9f9f9;
  min-height: calc(100vh - 56px);
  padding: 20px 24px 36px;
  color: #111827;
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
  color: #111827;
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
  border: 1px solid #d4d4e8;
  background: #ffffff;
  color: #170057;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.cry-rd-root .pr-badge-confidential:hover {
  background: #f5f3ff;
  border-color: #170057;
}
.cry-rd-root .pr-isolation-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 40;
  width: 360px;
  max-width: calc(100vw - 32px);
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.12);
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
  color: #170057;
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
  color: #374151;
}
.cry-rd-root .pr-isolation-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #170057;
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
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #1f2937;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  text-decoration: none;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.cry-rd-root .pr-btn:hover:not(:disabled) {
  background: #f3f4f6;
  border-color: #d1d5db;
}
.cry-rd-root .pr-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.cry-rd-root .pr-btn--primary {
  background: #170057;
  border-color: #170057;
  color: #ffffff;
}
.cry-rd-root .pr-btn--primary:hover:not(:disabled) {
  background: #24007a;
  border-color: #24007a;
  color: #ffffff;
}
.cry-rd-root .pr-btn--ghost {
  border-color: transparent;
  background: transparent;
  color: #4b5563;
  padding: 6px 8px;
}
.cry-rd-root .pr-btn--ghost:hover:not(:disabled) {
  background: #f3f4f6;
  color: #111827;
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
  background: #eef0f4;
  border: 1px solid #e5e7eb;
}
.cry-rd-root .pr-tab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 14px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: #4b5563;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.cry-rd-root .pr-tab-btn[data-state="active"],
.cry-rd-root .pr-tab-btn[aria-selected="true"] {
  background: #ffffff;
  color: #170057;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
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
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #4b5563;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.cry-rd-root .pr-pill:hover {
  border-color: #cbd5e1;
  color: #111827;
}
.cry-rd-root .pr-pill--active {
  background: #170057;
  border-color: #170057;
  color: #ffffff;
}
.cry-rd-root .pr-pill--active:hover {
  background: #170057;
  border-color: #170057;
  color: #ffffff;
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
  color: #9ca3af;
  pointer-events: none;
}
.cry-rd-root .pr-search-input {
  height: 34px;
  width: 240px;
  max-width: 100%;
  padding: 0 12px 0 32px;
  border-radius: 8px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #111827;
  font-size: 13px;
  outline: none;
}
.cry-rd-root .pr-search-input:focus {
  border-color: #170057;
}
.cry-rd-root .pr-view-toggle {
  display: inline-flex;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #ffffff;
  overflow: hidden;
}
.cry-rd-root .pr-view-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border: none;
  background: transparent;
  color: #4b5563;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.cry-rd-root .pr-view-btn--active {
  background: #f3f0ff;
  color: #170057;
}
.cry-rd-root .pr-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 16px;
}
.cry-rd-root .pr-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.cry-rd-root .pr-card:hover {
  border-color: #cbd5e1;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.05);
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
  color: #111827;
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
  border: 1px solid #e5e7eb;
  background: #f9fafb;
  color: #374151;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}
.cry-rd-root .pr-tag--brand {
  border-color: #d4d4e8;
  background: #f5f3ff;
  color: #170057;
}
.cry-rd-root .pr-tag--ok {
  border-color: #bbf7d0;
  background: #f0fdf4;
  color: #15803d;
}
.cry-rd-root .pr-tag--warn {
  border-color: #fde68a;
  background: #fffbeb;
  color: #b45309;
}
.cry-rd-root .pr-tag--info {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
}
.cry-rd-root .pr-status-dot-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #4b5563;
  white-space: nowrap;
}
.cry-rd-root .pr-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #16a34a;
  flex-shrink: 0;
}
.cry-rd-root .pr-status-dot--warn {
  background: #d97706;
}
.cry-rd-root .pr-status-dot--muted {
  background: #6b7280;
}
.cry-rd-root .pr-positioning {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: #4b5563;
}
.cry-rd-root .pr-metrics-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: #f9fafb;
  border: 1px solid #f0f1f3;
}
.cry-rd-root .pr-metric-mini {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.cry-rd-root .pr-metric-mini-label {
  font-size: 11px;
  color: #6b7280;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cry-rd-root .pr-metric-mini-val {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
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
  color: #6b7280;
}
.cry-rd-root .pr-card-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid #f3f4f6;
}
.cry-rd-root .pr-grid-table {
  background: #ffffff;
  border: 1px solid #e5e7eb;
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
  background: #f9fafb;
  border-bottom: 1px solid #e5e7eb;
  font-size: 12px;
  font-weight: 600;
  color: #6b7280;
}
.cry-rd-root .pr-grid-row {
  border-bottom: 1px solid #f3f4f6;
  font-size: 13px;
  color: #1f2937;
}
.cry-rd-root .pr-grid-row:last-child {
  border-bottom: none;
}
.cry-rd-root .pr-grid-row:hover {
  background: #fafafa;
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
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 12px;
}
.cry-rd-root .pr-tree-title {
  font-size: 12px;
  font-weight: 600;
  color: #6b7280;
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
  color: #374151;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.cry-rd-root .pr-tree-btn:hover {
  background: #f3f4f6;
}
.cry-rd-root .pr-tree-btn--active {
  background: #f5f3ff;
  color: #170057;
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
  font-size: 11px;
  color: #6b7280;
  padding: 1px 6px;
  border-radius: 999px;
  background: #f3f4f6;
}
.cry-rd-root .pr-tree-btn--active .pr-tree-count {
  background: #ede9fe;
  color: #170057;
}
.cry-rd-root .pr-section-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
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
  color: #111827;
}
.cry-rd-root .pr-patent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 14px;
}
.cry-rd-root .pr-patent-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .pr-locked-shell {
  min-height: calc(100vh - 96px);
  background: #f9f9f9;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.cry-rd-root .pr-locked-card {
  max-width: 440px;
  width: 100%;
  background: #ffffff;
  border: 1px solid #e5e7eb;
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
  background: #f5f3ff;
  border: 1px solid #e5e0ff;
  color: #170057;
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
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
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
  color: #9ca3af;
  font-size: 13px;
}
.cry-rd-root .pr-crumb-text {
  font-size: 13px;
  color: #6b7280;
}
.cry-rd-root .pr-crumb-current {
  font-size: 14px;
  font-weight: 600;
  color: #111827;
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
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 12px;
  background: #f9fafb;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .pr-step-card--done {
  background: #f0fdf4;
  border-color: #bbf7d0;
}
.cry-rd-root .pr-step-card--current {
  background: #f5f3ff;
  border-color: #170057;
}
.cry-rd-root .pr-step-num {
  font-size: 11px;
  font-weight: 600;
  color: #6b7280;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .pr-step-card--current .pr-step-num {
  color: #170057;
}
.cry-rd-root .pr-step-label {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}
.cry-rd-root .pr-step-note {
  font-size: 12px;
  color: #4b5563;
  line-height: 1.4;
}
.cry-rd-root .pr-reader-shell {
  background: #f9f9f9;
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
  background: #ffffff;
}
.cry-rd-root .pr-iframe {
  width: 100%;
  height: calc(100vh - 132px);
  border: none;
  display: block;
  background: #ffffff;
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
  background: #ffffff;
  border: 1px solid #e5e7eb;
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
  color: #111827;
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
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #111827;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.cry-rd-root .pr-report-iframe-host {
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  overflow: hidden;
  background: #ffffff;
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
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 14px;
  max-height: calc(100vh - 110px);
  overflow-y: auto;
}
.cry-rd-root .pr-md-toc-title {
  font-size: 12px;
  font-weight: 600;
  color: #6b7280;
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
  color: #374151;
  cursor: pointer;
}
.cry-rd-root .pr-md-toc-btn:hover {
  background: #f5f3ff;
  color: #170057;
}
.cry-rd-root .pr-md-article {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 28px 34px;
  color: #1f2937;
  line-height: 1.75;
  font-size: 14px;
}
.cry-rd-root .pr-md-article h1 {
  margin: 0 0 14px;
  font-size: 22px;
  font-weight: 600;
  color: #111827;
  padding-bottom: 10px;
  border-bottom: 1px solid #e5e7eb;
}
.cry-rd-root .pr-md-article h2 {
  margin: 24px 0 10px;
  font-size: 17px;
  font-weight: 600;
  color: #111827;
}
.cry-rd-root .pr-md-article h3 {
  margin: 18px 0 8px;
  font-size: 15px;
  font-weight: 600;
  color: #1f2937;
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
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.6;
}
.cry-rd-root .pr-md-inline-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: #f3f4f6;
  border: 1px solid #e5e7eb;
  color: #170057;
  font-size: 0.9em;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.cry-rd-root .pr-md-article blockquote {
  margin: 12px 0;
  padding: 10px 14px;
  background: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  color: #4b5563;
}
.cry-rd-root .pr-md-table {
  margin: 14px 0;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  overflow-x: auto;
}
.cry-rd-root .pr-md-table-row {
  display: grid;
  border-bottom: 1px solid #f3f4f6;
}
.cry-rd-root .pr-md-table-row:last-child {
  border-bottom: none;
}
.cry-rd-root .pr-md-table-row--head {
  background: #f9fafb;
  font-weight: 600;
  color: #374151;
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
  background: #ffffff;
  border: 1px solid #e5e7eb;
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
  background: #f9fafb;
  border: 1px solid #f0f1f3;
  border-radius: 8px;
  padding: 10px 12px;
}
.cry-rd-root .pr-kv-label {
  font-size: 11px;
  color: #6b7280;
  margin-bottom: 4px;
}
.cry-rd-root .pr-kv-val {
  font-size: 13px;
  font-weight: 500;
  color: #111827;
  word-break: break-all;
  font-variant-numeric: tabular-nums;
}
.cry-rd-root .pr-drawer-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.28);
  z-index: 60;
  display: flex;
  justify-content: flex-end;
}
.cry-rd-root .pr-drawer-panel {
  height: 100%;
  max-width: 100vw;
  background: #ffffff;
  border-left: 1px solid #e5e7eb;
  box-shadow: -8px 0 28px rgba(15, 23, 42, 0.12);
  display: flex;
  flex-direction: column;
}
.cry-rd-root .pr-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  border-bottom: 1px solid #e5e7eb;
}
.cry-rd-root .pr-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 18px 20px 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.cry-rd-root .pr-empty-box {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 36px 24px;
  text-align: center;
  color: #6b7280;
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
