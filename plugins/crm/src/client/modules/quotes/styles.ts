export const quotesStyles = `
.sw-crm-quotes-shell {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.sw-crm-quotes-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-num {
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-card {
  border: 1px solid var(--sw-border);
  border-radius: 10px;
  background: var(--sw-surface);
  padding: 16px;
  min-width: 0;
}

.sw-crm-quotes-table-wrap [data-slot="table-cell"],
.sw-crm-quotes-table-wrap [data-slot="table-head"] {
  padding-top: 14px;
  padding-bottom: 14px;
}

.sw-crm-quotes-editor-layout {
  display: grid;
  grid-template-columns: minmax(240px, 280px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
  min-width: 0;
}

@media (max-width: 1080px) {
  .sw-crm-quotes-editor-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sw-crm-quotes-tree-pane {
  border: 1px solid var(--sw-border);
  border-radius: 10px;
  background: var(--sw-surface);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.sw-crm-quotes-tree-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sw-crm-quotes-tree-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 10px;
  border-left: 1px solid var(--sw-border);
}

.sw-crm-quotes-tree-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--sw-text);
  text-align: left;
  cursor: pointer;
  width: 100%;
  font-size: 13px;
}

.sw-crm-quotes-tree-item:hover {
  background: var(--sw-muted-surface);
  border-color: var(--sw-border);
}

.sw-crm-quotes-editor-main {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.sw-crm-quotes-editor-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  border: 1px solid var(--sw-border);
  border-radius: 10px;
  background: var(--sw-surface);
  padding: 14px 16px;
}

.sw-crm-quotes-meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
}

.sw-crm-quotes-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.sw-crm-quotes-field-error {
  font-size: 12px;
  color: var(--sw-danger, var(--sw-text));
}

.sw-crm-quotes-sticky-bar {
  position: sticky;
  bottom: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  border: 1px solid var(--sw-border);
  border-radius: 10px;
  background: var(--sw-surface);
  padding: 14px 16px;
}

.sw-crm-quotes-totals {
  display: flex;
  align-items: baseline;
  gap: 20px;
  flex-wrap: wrap;
}

.sw-crm-quotes-total-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.sw-crm-quotes-total-value {
  font-size: 18px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sw-crm-quotes-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.sw-crm-quotes-kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.sw-crm-quotes-kv-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sw-crm-quotes-kv-label {
  font-size: 12px;
  color: var(--sw-muted-text);
}

.sw-crm-quotes-versions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sw-crm-quotes-no-select {
  user-select: none;
}

.sw-crm-quotes-channel-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}

.sw-crm-quotes-muted {
  font-size: 12px;
  color: var(--sw-muted-text);
}
`;
