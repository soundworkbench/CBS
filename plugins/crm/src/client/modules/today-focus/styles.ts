export const todayFocusStyles = `
.sw-crm-today {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  line-height: 1.5;
  min-width: 0;
}

.sw-crm-today-num {
  font-variant-numeric: tabular-nums;
}

.sw-crm-today-header-controls {
  display: inline-flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
}

.sw-crm-today-window {
  min-width: 112px;
}

.sw-crm-today-cards .sw-stat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.sw-crm-today-cards .sw-stat-value {
  font-variant-numeric: tabular-nums;
}

.sw-crm-today-split {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
}

@media (max-width: 1080px) {
  .sw-crm-today-cards .sw-stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sw-crm-today-split {
    grid-template-columns: minmax(0, 1fr);
  }
}

.sw-crm-today-panel {
  box-sizing: border-box;
  border: 1px solid var(--sw-border, var(--border));
  border-radius: 6px;
  background: var(--background, var(--sw-surface));
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.sw-crm-today-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.sw-crm-today-panel-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground, var(--sw-text));
}

.sw-crm-today-panel-meta {
  font-size: 13px;
  color: var(--muted-foreground, var(--sw-muted-text));
  white-space: nowrap;
}

.sw-crm-today-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.sw-crm-today-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 4px;
  border-top: 1px solid var(--sw-border, var(--border));
  min-width: 0;
}

.sw-crm-today-row:first-child {
  border-top: 0;
  padding-top: 2px;
}

.sw-crm-today-row-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 auto;
}

.sw-crm-today-row-line1 {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  color: var(--foreground, var(--sw-text));
}

.sw-crm-today-row-action {
  font-weight: 600;
  flex-shrink: 0;
}

.sw-crm-today-row-subject {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.sw-crm-today-row-line2 {
  font-size: 13px;
  color: var(--muted-foreground, var(--sw-muted-text));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sw-crm-today-row-aside {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.sw-crm-today-section-divider {
  border-top: 1px solid var(--sw-border, var(--border));
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sw-crm-today-funnel-rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sw-crm-today-drill-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--foreground, var(--sw-text));
  font-size: 13px;
  cursor: pointer;
  text-align: left;
}

.sw-crm-today-drill-btn:hover {
  background: var(--sw-muted-surface, var(--muted));
}

.sw-crm-today-drill-btn[aria-expanded="true"] {
  border-color: var(--sw-accent, var(--primary));
  background: var(--sw-accent-soft, var(--sw-muted-surface, var(--muted)));
}

.sw-crm-today-drill-metrics {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.sw-crm-today-muted {
  color: var(--muted-foreground, var(--sw-muted-text));
}

.sw-crm-today-subchannels {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 0 4px 12px;
}

.sw-crm-today-subchannel-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px;
  font-size: 13px;
}

.sw-crm-today-subchannel-links {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.sw-crm-today-link-btn {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--sw-accent, var(--primary));
  font-size: 13px;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}

.sw-crm-today-link-btn:hover {
  text-decoration: underline;
}

.sw-crm-today-skeleton-card {
  height: 88px;
  border-radius: 6px;
  background: var(--sw-muted-surface, var(--muted));
}

.sw-crm-today-skeleton-line {
  height: 36px;
  border-radius: 4px;
  background: var(--sw-muted-surface, var(--muted));
}
`;
