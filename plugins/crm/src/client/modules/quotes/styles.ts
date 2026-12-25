export const QUOTES_STYLES = `
.sw-crm-quotes-root {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  font-size: var(--sw-text-body, 13px);
}
.sw-crm-quotes-root table td,
.sw-crm-quotes-root table th {
  padding-top: 14px;
  padding-bottom: 14px;
}
.sw-crm-quotes-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.sw-crm-quotes-num {
  font-variant-numeric: tabular-nums;
}
.sw-crm-quotes-card {
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--sw-surface, var(--background));
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.sw-crm-quotes-editor-layout {
  display: grid;
  grid-template-columns: minmax(220px, 260px) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
}
@media (max-width: 1080px) {
  .sw-crm-quotes-editor-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
.sw-crm-quotes-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
  align-items: end;
}
.sw-crm-quotes-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.sw-crm-quotes-field-error {
  font-size: 12px;
  color: var(--destructive);
}
.sw-crm-quotes-sticky-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--sw-surface, var(--background));
}
.sw-crm-quotes-totals {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 16px;
}
.sw-crm-quotes-total-item {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.sw-crm-quotes-total-label {
  font-size: 12px;
  color: var(--sw-muted-text, var(--muted-foreground));
}
.sw-crm-quotes-total-value {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.sw-crm-quotes-actions-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.sw-crm-quotes-version-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sw-crm-quotes-detail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 8px 12px;
}
.sw-crm-quotes-kv {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sw-crm-quotes-kv-label {
  font-size: 12px;
  color: var(--sw-muted-text, var(--muted-foreground));
}
.sw-crm-quotes-kv-value {
  font-weight: 500;
}
.sw-crm-quotes-breakdown {
  border-top: 1px solid var(--sw-border, var(--border));
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
`;
