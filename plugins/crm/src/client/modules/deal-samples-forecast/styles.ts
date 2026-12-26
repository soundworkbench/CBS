export const dealSamplesForecastStyles = `
.sw-crm-dsf-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
  padding: 12px;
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

.sw-crm-dsf-title-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sw-crm-dsf-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground, var(--sw-text));
}

.sw-crm-dsf-actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.sw-crm-dsf-num {
  font-variant-numeric: tabular-nums;
}

.sw-crm-dsf-muted {
  color: var(--muted-foreground, var(--sw-muted-text));
  font-size: 13px;
}

.sw-crm-dsf-summary-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--muted-foreground, var(--sw-muted-text));
}

.sw-crm-dsf-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sw-crm-dsf-item {
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.sw-crm-dsf-item-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.sw-crm-dsf-item-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: var(--muted-foreground, var(--sw-muted-text));
}

.sw-crm-dsf-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-top: 1px solid var(--sw-border, var(--border));
  padding-top: 10px;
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

.sw-crm-dsf-hidden-file {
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

.sw-crm-dsf-inline-action {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--sw-border, var(--border));
}

.sw-crm-dsf-forecast-drawer {
  width: min(720px, 100vw);
  max-width: 100vw;
}

.sw-crm-dsf-forecast-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-size: 13px;
  line-height: 1.5;
  min-width: 0;
}

.sw-crm-dsf-panel {
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.sw-crm-dsf-funnel-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sw-crm-dsf-funnel-btn {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: transparent;
  color: var(--foreground, var(--sw-text));
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.sw-crm-dsf-funnel-btn:hover {
  background: var(--sw-muted-surface, var(--muted));
}

.sw-crm-dsf-funnel-btn[aria-pressed="true"] {
  border-color: var(--sw-accent, var(--primary));
  background: var(--sw-accent-soft, var(--sw-muted-surface, var(--muted)));
}

.sw-crm-dsf-funnel-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sw-crm-dsf-funnel-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--sw-muted-surface, var(--muted));
  overflow: hidden;
}

.sw-crm-dsf-funnel-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--chart-1, var(--sw-accent, var(--primary)));
}

.sw-crm-dsf-period-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sw-crm-dsf-period-btn {
  display: grid;
  grid-template-columns: minmax(90px, 1fr) auto auto auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: transparent;
  color: var(--foreground, var(--sw-text));
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.sw-crm-dsf-period-btn:hover {
  background: var(--sw-muted-surface, var(--muted));
}

.sw-crm-dsf-period-btn[aria-pressed="true"] {
  border-color: var(--sw-accent, var(--primary));
  background: var(--sw-accent-soft, var(--sw-muted-surface, var(--muted)));
}

.sw-crm-dsf-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted-foreground, var(--sw-muted-text));
}

.sw-crm-dsf-legend > li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}

.sw-crm-dsf-swatch {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.sw-crm-dsf-swatch-weighted {
  background: var(--chart-1, var(--sw-accent, var(--primary)));
}

.sw-crm-dsf-swatch-remainder {
  background: var(--chart-2, var(--sw-muted-text, var(--muted-foreground)));
}
`;
