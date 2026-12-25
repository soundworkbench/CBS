export const quotesStyles = `
.sw-crm-quotes {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
}

.sw-crm-quotes-card {
  box-sizing: border-box;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
  padding: 14px;
  min-width: 0;
}

.sw-crm-quotes-table td,
.sw-crm-quotes-table th {
  padding-block: 14px;
}

.sw-crm-quotes-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-num {
  font-variant-numeric: tabular-nums;
}

.sw-crm-quotes-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  min-width: 0;
}

.sw-crm-quotes-editor-split {
  display: grid;
  grid-template-columns: minmax(220px, 0.34fr) minmax(0, 0.66fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
}

@media (max-width: 1120px) {
  .sw-crm-quotes-editor-split,
  .sw-crm-quotes-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sw-crm-quotes-tree {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
  min-width: 0;
}

.sw-crm-quotes-tree-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sw-crm-quotes-tree-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 4px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.sw-crm-quotes-sticky {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
}

.sw-crm-quotes-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}

.sw-crm-quotes-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sw-crm-quotes-field-error {
  color: var(--destructive, var(--sw-danger, currentColor));
  font-size: 12px;
}
`;
