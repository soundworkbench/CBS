import React, { useLayoutEffect } from 'react';

const STYLE_ID = 'swb-rd-ipd-ops-wave2b-styles';

const IPD_WAVE2B_CSS = `
.sw-rd-root .rd-ipd-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 24px 28px;
  box-sizing: border-box;
  min-width: 0;
}
.sw-rd-root .rd-pd-subview-pad .rd-ipd-page {
  padding: 0;
}
.sw-rd-root .rd-seg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.sw-rd-root .rd-ledger-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 10px);
  box-shadow: var(--shadow-card);
  min-width: 0;
  overflow: hidden;
}
.sw-rd-root .rd-ledger-card .sw-table-toolbar-group {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  margin: 0;
}
.sw-rd-root .rd-ledger-table-wrap {
  width: 100%;
  overflow-x: auto;
}
.sw-rd-root .rd-ledger-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-ledger-table th,
.sw-rd-root .rd-ledger-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.sw-rd-root .rd-ledger-table th {
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.sw-rd-root .rd-ledger-table tbody tr {
  transition: background-color 130ms ease;
}
.sw-rd-root .rd-ledger-table tbody tr[data-clickable="true"] {
  cursor: pointer;
}
.sw-rd-root .rd-ledger-table tbody tr:hover {
  background: color-mix(in srgb, var(--muted) 65%, transparent);
}
.sw-rd-root .rd-ledger-table tbody tr:last-child td {
  border-bottom: 0;
}
.sw-rd-root .rd-ledger-table .rd-col-check {
  width: 40px;
  text-align: center;
  padding-inline: 8px;
}
.sw-rd-root .rd-ledger-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: var(--card);
  font-size: 12.5px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-ledger-footer-summary {
  margin-inline-end: auto;
  color: var(--muted-foreground);
  font-size: 12.5px;
}
.sw-rd-root .rd-ro-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.sw-rd-root .rd-subrow {
  background: color-mix(in srgb, var(--muted) 36%, var(--card));
}
.sw-rd-root .rd-sub-indent {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: 10px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}
.sw-rd-root .rd-expand-btn {
  width: 22px;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--card);
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}
.sw-rd-root .rd-expand-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}
.sw-rd-root .rd-mini-bar-wrap {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.sw-rd-root .rd-mini-bar {
  width: 56px;
  height: 5px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
  flex-shrink: 0;
}
.sw-rd-root .rd-mini-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--primary);
}
.sw-rd-root .rd-mini-bar-fill[data-tone="ok"] {
  background: var(--sw-success, var(--chart-2));
}
.sw-rd-root .rd-mini-bar-fill[data-tone="warn"] {
  background: var(--sw-warning, var(--chart-5));
}
.sw-rd-root .rd-mini-bar-fill[data-tone="danger"] {
  background: var(--destructive);
}
.sw-rd-root .rd-heat-cell {
  width: 100%;
  min-width: 96px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--radius-sm, 6px);
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
  font: inherit;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.sw-rd-root .rd-heat-cell[data-level="normal"] {
  background: color-mix(in srgb, var(--sw-success, var(--chart-2)) 12%, var(--card));
  border-color: color-mix(in srgb, var(--sw-success, var(--chart-2)) 28%, var(--border));
}
.sw-rd-root .rd-heat-cell[data-level="full"] {
  background: color-mix(in srgb, var(--sw-warning, var(--chart-5)) 14%, var(--card));
  border-color: color-mix(in srgb, var(--sw-warning, var(--chart-5)) 32%, var(--border));
}
.sw-rd-root .rd-heat-cell[data-level="overload"] {
  background: color-mix(in srgb, var(--destructive) 12%, var(--card));
  border-color: color-mix(in srgb, var(--destructive) 32%, var(--border));
}
.sw-rd-root .rd-heat-cell:hover {
  border-color: var(--primary);
}
.sw-rd-root .rd-heat-pct {
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-heat-sub {
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
.sw-rd-root .rd-cell-ellipsis {
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sw-rd-root .rd-empty-cell {
  text-align: center !important;
  padding: 36px 16px !important;
  color: var(--muted-foreground);
}
.sw-rd-root .rd-forbidden-card {
  max-width: 520px;
  margin: 40px auto;
  padding: 24px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 10px);
  background: var(--card);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
`;

export function ensureIpdWave2bStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(STYLE_ID);
  if (existing) {
    if (existing.textContent !== IPD_WAVE2B_CSS) existing.textContent = IPD_WAVE2B_CSS;
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = IPD_WAVE2B_CSS;
  document.head.appendChild(style);
}

export function useIpdWave2bStyles(): void {
  useLayoutEffect(() => {
    ensureIpdWave2bStyles();
  }, []);
}

export function LedgerFooter({
  summary,
  pagination,
}: {
  summary: React.ReactNode;
  pagination?: React.ReactNode;
}) {
  return (
    <div className="rd-ledger-footer" data-ledger-footer="true">
      <span className="rd-ledger-footer-summary">{summary}</span>
      {pagination}
    </div>
  );
}
