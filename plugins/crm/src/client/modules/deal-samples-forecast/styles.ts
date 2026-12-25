export const dealSamplesForecastStyles = `
.sw-crm-dsf-card {
  box-sizing: border-box;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
  line-height: 1.5;
  min-width: 0;
}

.sw-crm-dsf-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sw-crm-dsf-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground, var(--sw-text));
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.sw-crm-dsf-num {
  font-variant-numeric: tabular-nums;
}

.sw-crm-dsf-muted {
  font-size: 13px;
  color: var(--muted-foreground, var(--sw-muted-text));
}

.sw-crm-dsf-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.sw-crm-dsf-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 0;
  border-top: 1px solid var(--sw-border, var(--border));
}

.sw-crm-dsf-row:first-child {
  border-top: 0;
  padding-top: 0;
}

.sw-crm-dsf-row-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sw-crm-dsf-row-main {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sw-crm-dsf-row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.sw-crm-dsf-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--sw-border, var(--border));
}

.sw-crm-dsf-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 640px) {
  .sw-crm-dsf-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sw-crm-dsf-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.sw-crm-dsf-label {
  font-size: 13px;
  color: var(--muted-foreground, var(--sw-muted-text));
}

.sw-crm-dsf-inline-edit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 4px;
}

.sw-crm-dsf-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.sw-crm-dsf-drill-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sw-crm-dsf-drill-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
  color: var(--foreground, var(--sw-text));
  font-size: 13px;
  cursor: pointer;
  text-align: left;
}

.sw-crm-dsf-drill-btn:hover {
  background: var(--sw-muted-surface, var(--muted));
}

.sw-crm-dsf-drill-metrics {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-variant-numeric: tabular-nums;
}

.sw-crm-dsf-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid var(--sw-accent, var(--primary));
  background: var(--sw-accent-soft, var(--sw-muted-surface, var(--muted)));
  color: var(--foreground, var(--sw-text));
  font-size: 13px;
  cursor: pointer;
}
`;
