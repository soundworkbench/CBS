import type React from 'react';
import type {
  DrawingMarkupSeverity,
  DrawingMarkupStatus,
  EcadDiffChangeType,
} from '../../shared/drawing-diff/index';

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
  padding: '6px 11px',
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
  padding: '6px 13px',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  backgroundColor: TEXT_PRIMARY,
  color: 'var(--cs-on-brand)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_ACTIVE_TAB_STYLE: React.CSSProperties = {
  ...BTN_PRIMARY_STYLE,
  backgroundColor: 'var(--cs-text-heading)',
  color: 'var(--cs-on-brand)',
};

export const SEVERITY_DOT_COLOR: Record<DrawingMarkupSeverity, string> = {
  info: 'var(--cs-muted)',
  minor: 'var(--cs-info-fg)',
  major: 'var(--cs-warning-fg)',
  critical: 'var(--cs-danger-fg)',
};

export const STATUS_BADGE_COLORS: Record<
  DrawingMarkupStatus,
  { bg: string; color: string; border: string }
> = {
  open: { bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)', border: 'var(--cs-border)' },
  resolved: { bg: 'var(--cs-success-bg)', color: 'var(--cs-success-fg)', border: 'var(--cs-border)' },
  converted_defect: { bg: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)', border: 'var(--cs-border)' },
  converted_ecr: { bg: 'var(--cs-info-bg)', color: 'var(--cs-info-fg)', border: 'var(--cs-border)' },
};

export const ECAD_CHANGE_COLORS: Record<
  EcadDiffChangeType,
  { bg: string; color: string; border: string }
> = {
  added: { bg: 'var(--cs-info-bg)', color: 'var(--cs-info-fg)', border: 'var(--cs-border)' },
  removed: { bg: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)', border: 'var(--cs-border)' },
  value_changed: { bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)', border: 'var(--cs-border)' },
  footprint_changed: { bg: 'var(--cs-selected)', color: 'var(--cs-brand)', border: 'var(--cs-border)' },
  net_changed: { bg: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)', border: 'var(--cs-border)' },
  placement_changed: { bg: 'var(--cs-info-bg)', color: 'var(--cs-info-fg)', border: 'var(--cs-border)' },
};

export function formatCoordPercent(ratio: number): string {
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return `${pct}%`;
}
