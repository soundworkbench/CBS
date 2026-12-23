import type React from 'react';
import type {
  CadPilotStatus,
  SapWritebackStatus,
  SunsetCheckStatus,
} from '../../shared/wave4-readiness/index';

export const SURFACE_BASE = 'var(--card)';
export const SURFACE_MUTED = 'var(--muted)';
export const BORDER_SUBTLE = 'var(--border)';
export const TEXT_PRIMARY = 'var(--foreground)';
export const TEXT_SECONDARY = 'var(--foreground)';
export const TEXT_MUTED = 'var(--muted-foreground)';
export const BRAND_BLUE = 'var(--primary)';
export const BRAND_BLUE_BG = 'var(--accent)';

export const CARD_STYLE: React.CSSProperties = {
  background: SURFACE_BASE,
  border: `1px solid ${BORDER_SUBTLE}`,
  borderRadius: 10,
  padding: 16,
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 34,
  borderRadius: 6,
  border: `1px solid ${BORDER_SUBTLE}`,
  padding: '0 10px',
  fontSize: 13,
  color: TEXT_PRIMARY,
  background: SURFACE_BASE,
  outline: 'none',
};

export const TEXTAREA_STYLE: React.CSSProperties = {
  borderRadius: 6,
  border: `1px solid ${BORDER_SUBTLE}`,
  padding: '8px 10px',
  fontSize: 12,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  color: TEXT_PRIMARY,
  background: SURFACE_BASE,
  outline: 'none',
  width: '100%',
  boxSizing: 'border-box',
};

export const BTN_PRIMARY_STYLE: React.CSSProperties = {
  height: 34,
  padding: '0 14px',
  borderRadius: 6,
  border: '1px solid var(--cs-brand)',
  background: 'var(--cs-brand)',
  color: 'var(--primary-foreground)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
};

export const BTN_SECONDARY_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 12px',
  borderRadius: 6,
  border: `1px solid ${BORDER_SUBTLE}`,
  background: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
};

export const SAP_STATUS_DOT_COLOR: Record<SapWritebackStatus, string> = {
  draft: 'var(--muted-foreground)',
  validated: 'var(--primary)',
  approved_for_dryrun: 'var(--primary)',
  dryrun_passed: 'var(--cs-success-fg)',
  blocked: 'var(--cs-danger-fg)',
};

export const SUNSET_STATUS_DOT_COLOR: Record<SunsetCheckStatus, string> = {
  ready: 'var(--cs-success-fg)',
  in_progress: 'var(--cs-warning-fg)',
  not_started: 'var(--muted-foreground)',
  unverified: 'var(--cs-danger-fg)',
};

export const CAD_STATUS_DOT_COLOR: Record<CadPilotStatus, string> = {
  registered: 'var(--muted-foreground)',
  online: 'var(--primary)',
  pilot_verified: 'var(--cs-success-fg)',
  offline: 'var(--cs-warning-fg)',
};

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16);
}
