import React from 'react';
import type { DfmeaStatus, LabOverallResult } from '../../shared/dfmea-lab/index';

export const BORDER_SUBTLE = '1px solid var(--cs-border-subtle)';
export const SURFACE_BASE = 'var(--cs-surface)';
export const SURFACE_MUTED = 'var(--cs-subtle)';
export const TEXT_PRIMARY = 'var(--cs-text-heading)';
export const TEXT_SECONDARY = 'var(--cs-text)';
export const TEXT_MUTED = 'var(--cs-muted)';

export const CARD_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 10,
  backgroundColor: SURFACE_BASE,
  padding: 14,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

export const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  padding: '6px 10px',
  fontSize: 12,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontFamily: 'inherit',
};

export const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  fontWeight: 500,
  color: TEXT_SECONDARY,
  marginBottom: 4,
};

export const BTN_SECONDARY_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 12px',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_PRIMARY_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 14px',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  backgroundColor: TEXT_PRIMARY,
  color: 'var(--cs-on-brand)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const DFMEA_STATUS_DOT_COLOR: Record<DfmeaStatus, string> = {
  open: 'var(--cs-danger-fg)',
  action_assigned: 'var(--cs-info-fg)',
  mitigated: 'var(--cs-success-fg)',
  accepted: 'var(--cs-muted)',
};

export const LAB_RESULT_DOT_COLOR: Record<LabOverallResult, string> = {
  pass: 'var(--cs-success-fg)',
  conditional: 'var(--cs-warning-fg)',
  fail: 'var(--cs-danger-fg)',
};

export function getRiskDotColor(rpn: number, severity: number): string {
  if (rpn >= 100 || severity >= 9) return 'var(--cs-danger-fg)';
  if (rpn >= 50) return 'var(--cs-warning-fg)';
  return 'var(--cs-success-fg)';
}

export function StatusDot({
  color,
  title,
  testId,
}: {
  color: string;
  title?: string;
  testId?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-status-dot="true"
      data-testid={testId}
      title={title}
      style={{
        display: 'inline-block',
        width: 7,
        height: 7,
        borderRadius: '50%',
        backgroundColor: color,
        flexShrink: 0,
      }}
    />
  );
}

export function MarginBadge({ margin, passed }: { margin: string; passed: boolean }) {
  return (
    <span
      data-metric-passed={passed ? 'true' : 'false'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 600,
        backgroundColor: passed ? 'var(--cs-success-bg)' : 'var(--cs-danger-bg)',
        color: passed ? 'var(--cs-success-fg)' : 'var(--cs-danger-fg)',
        border: '1px solid var(--cs-border)',
      }}
    >
      <StatusDot color={passed ? 'var(--cs-success-fg)' : 'var(--cs-danger-fg)'} />
      <span>{margin || (passed ? '合规' : '超标')}</span>
    </span>
  );
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
