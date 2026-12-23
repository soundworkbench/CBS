import React from 'react';
import type {
  DocTemplateStatus,
  PilotBatchStatus,
  RmaSeverity,
  RmaStatus,
} from '../../shared/doc-rma-pilot/index';

export const BORDER_SUBTLE = '1px solid var(--border)';
export const SURFACE_BASE = 'var(--card)';
export const SURFACE_MUTED = 'var(--muted)';
export const TEXT_PRIMARY = 'var(--foreground)';
export const TEXT_SECONDARY = 'var(--foreground)';
export const TEXT_MUTED = 'var(--muted-foreground)';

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
  fontSize: 13,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontFamily: 'inherit',
};

export const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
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
  color: 'var(--primary-foreground)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const TH_STYLE: React.CSSProperties = {
  textAlign: 'left',
  padding: '8px 10px',
  fontSize: 12,
  fontWeight: 600,
  color: TEXT_SECONDARY,
  borderBottom: BORDER_SUBTLE,
  whiteSpace: 'nowrap',
};

export const TD_STYLE: React.CSSProperties = {
  padding: '9px 10px',
  fontSize: 12,
  color: TEXT_PRIMARY,
  borderBottom: BORDER_SUBTLE,
  verticalAlign: 'top',
};

export const DOC_STATUS_DOT_COLOR: Record<DocTemplateStatus, string> = {
  active: 'var(--cs-success-fg)',
  deprecated: 'var(--muted-foreground)',
};

export const RMA_SEVERITY_DOT_COLOR: Record<RmaSeverity, string> = {
  minor: 'var(--muted-foreground)',
  major: 'var(--cs-warning-fg)',
  critical: 'var(--cs-danger-fg)',
  safety: 'var(--cs-danger-fg)',
};

export const RMA_STATUS_DOT_COLOR: Record<RmaStatus, string> = {
  open: 'var(--cs-warning-fg)',
  analyzing: 'var(--primary)',
  action_assigned: 'var(--cs-brand)',
  verified: 'var(--cs-success-fg)',
  closed: 'var(--cs-success-fg)',
};

export const PILOT_STATUS_DOT_COLOR: Record<PilotBatchStatus, string> = {
  planned: 'var(--muted-foreground)',
  building: 'var(--primary)',
  testing: 'var(--cs-warning-fg)',
  passed: 'var(--cs-success-fg)',
  hold: 'var(--cs-danger-fg)',
};

export function StatusDot({ color, title }: { color: string; title?: string }) {
  return (
    <span
      aria-hidden="true"
      data-status-dot="true"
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

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
