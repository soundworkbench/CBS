import type React from 'react';
import type {
  CadPilotStatus,
  SapWritebackStatus,
  SunsetCheckStatus,
} from '../../shared/wave4-readiness/index';

export const SURFACE_BASE = 'var(--cs-surface)';
export const SURFACE_MUTED = 'var(--cs-subtle)';
export const BORDER_SUBTLE = 'var(--cs-border-subtle)';
export const TEXT_PRIMARY = 'var(--cs-text-heading)';
export const TEXT_SECONDARY = 'var(--cs-text)';
export const TEXT_MUTED = 'var(--cs-muted)';
export const BRAND_BLUE = 'var(--cs-info-fg)';
export const BRAND_BLUE_BG = 'var(--cs-info-bg)';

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
  color: 'var(--cs-on-brand)',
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
  draft: 'var(--cs-muted)',
  validated: 'var(--cs-info-fg)',
  approved_for_dryrun: 'var(--cs-info-fg)',
  dryrun_passed: 'var(--cs-success-fg)',
  blocked: 'var(--cs-danger-fg)',
};

export const SUNSET_STATUS_DOT_COLOR: Record<SunsetCheckStatus, string> = {
  ready: 'var(--cs-success-fg)',
  in_progress: 'var(--cs-warning-fg)',
  not_started: 'var(--cs-muted)',
  unverified: 'var(--cs-danger-fg)',
};

export const CAD_STATUS_DOT_COLOR: Record<CadPilotStatus, string> = {
  registered: 'var(--cs-muted)',
  online: 'var(--cs-info-fg)',
  pilot_verified: 'var(--cs-success-fg)',
  offline: 'var(--cs-warning-fg)',
};

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16);
}
