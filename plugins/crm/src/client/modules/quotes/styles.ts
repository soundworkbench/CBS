export const quotesStyles = `
.sw-crm-quotes {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.sw-crm-quotes-header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.sw-crm-quotes-num {
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
}

.sw-crm-quotes-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-surface {
  border: 1px solid var(--sw-border);
  border-radius: 8px;
  background: var(--sw-surface);
  min-width: 0;
}

.sw-crm-quotes-table-wrap [data-slot="table-cell"] {
  padding-top: 14px;
  padding-bottom: 14px;
}

.sw-crm-quotes-version-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.sw-crm-quotes-editor {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.sw-crm-quotes-editor-layout {
  display: grid;
  grid-template-columns: minmax(220px, 260px) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

@media (max-width: 960px) {
  .sw-crm-quotes-editor-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sw-crm-quotes-tree-box {
  border: 1px solid var(--sw-border);
  border-radius: 8px;
  background: var(--sw-surface);
  overflow: hidden;
  min-width: 0;
}

.sw-crm-quotes-tree-products {
  border-top: 1px solid var(--sw-border);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sw-crm-quotes-product-pick {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--sw-border);
  border-radius: 6px;
  background: var(--sw-surface);
  color: var(--sw-text);
  font-size: var(--sw-text-body, 13px);
  text-align: left;
  cursor: pointer;
}

.sw-crm-quotes-product-pick:hover:not(:disabled) {
  background: var(--sw-muted-surface);
}

.sw-crm-quotes-product-pick:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.sw-crm-quotes-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
}

.sw-crm-quotes-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.sw-crm-quotes-field-error {
  color: var(--sw-danger, var(--destructive));
  font-size: 12px;
}

.sw-crm-quotes-muted {
  color: var(--sw-muted-text);
  font-size: 12px;
}

.sw-crm-quotes-lines-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.sw-crm-quotes-sticky-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border: 1px solid var(--sw-border);
  border-radius: 8px;
  background: var(--sw-surface);
}

.sw-crm-quotes-totals {
  display: flex;
  align-items: baseline;
  gap: 16px;
  flex-wrap: wrap;
}

.sw-crm-quotes-total-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: var(--sw-text-body, 13px);
}

.sw-crm-quotes-total-value {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-actions-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sw-crm-quotes-details-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sw-crm-quotes-calc-box {
  border: 1px solid var(--sw-border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--sw-muted-surface);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.sw-crm-quotes-inline-input {
  width: 100%;
  min-width: 72px;
}

.sw-crm-quotes-banner-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sw-crm-quotes-channel-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sw-crm-quotes-channel-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
`;
