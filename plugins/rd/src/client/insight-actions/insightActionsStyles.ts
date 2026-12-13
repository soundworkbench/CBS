import type React from 'react';
import type { InsightRecPriority, InsightRecStatus } from '../../shared/insight-actions/index';

export const BORDER_SUBTLE = '1px solid var(--cs-border-subtle)';
export const SURFACE_BASE = 'var(--cs-surface)';
export const SURFACE_MUTED = 'var(--cs-subtle)';
export const BRAND_PRIMARY = 'var(--cs-brand)';
export const TEXT_PRIMARY = 'var(--cs-text-heading)';
export const TEXT_SECONDARY = 'var(--cs-text)';
export const TEXT_MUTED = 'var(--cs-muted)';

export const PANEL_SHELL_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 10,
  backgroundColor: SURFACE_BASE,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
};

export const BTN_PRIMARY_PURPLE_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '7px 14px',
  borderRadius: 6,
  border: '1px solid transparent',
  backgroundColor: BRAND_PRIMARY,
  color: 'var(--cs-on-brand)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_SECONDARY_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 5,
  padding: '5px 11px',
  borderRadius: 6,
  border: BORDER_SUBTLE,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_GHOST_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 5,
  padding: '5px 10px',
  borderRadius: 6,
  border: BORDER_SUBTLE,
  backgroundColor: SURFACE_MUTED,
  color: TEXT_SECONDARY,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const INPUT_COMPACT_STYLE: React.CSSProperties = {
  boxSizing: 'border-box',
  borderRadius: 6,
  border: BORDER_SUBTLE,
  padding: '5px 10px',
  fontSize: 12.5,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontFamily: 'inherit',
};

export const REC_CARD_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 8,
  backgroundColor: SURFACE_BASE,
  padding: '14px 16px',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

export function getPriorityBadgeStyle(priority: InsightRecPriority): React.CSSProperties {
  if (priority === 'P0') {
    return {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 7px',
      borderRadius: 4,
      fontSize: 11,
      fontWeight: 600,
      backgroundColor: 'var(--cs-danger-bg)',
      color: 'var(--cs-danger-fg)',
      border: '1px solid var(--cs-border)',
    };
  }
  if (priority === 'P1') {
    return {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 7px',
      borderRadius: 4,
      fontSize: 11,
      fontWeight: 600,
      backgroundColor: 'var(--cs-warning-bg)',
      color: 'var(--cs-warning-fg)',
      border: '1px solid var(--cs-border)',
    };
  }
  return {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 7px',
    borderRadius: 4,
    fontSize: 11,
    fontWeight: 600,
    backgroundColor: 'var(--cs-subtle)',
    color: 'var(--cs-text)',
    border: '1px solid var(--cs-border)',
  };
}

export function getStatusPillStyle(status: InsightRecStatus): React.CSSProperties {
  const palette: Record<InsightRecStatus, { bg: string; fg: string; bd: string }> = {
    open: { bg: 'var(--cs-info-bg)', fg: 'var(--cs-info-fg)', bd: 'var(--cs-border)' },
    adopted: { bg: 'var(--cs-success-bg)', fg: 'var(--cs-success-fg)', bd: 'var(--cs-border)' },
    snoozed: { bg: 'var(--cs-warning-bg)', fg: 'var(--cs-warning-fg)', bd: 'var(--cs-border)' },
    dismissed: { bg: 'var(--cs-subtle)', fg: 'var(--cs-muted)', bd: 'var(--cs-border)' },
  };
  const c = palette[status] ?? palette.open;
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 500,
    backgroundColor: c.bg,
    color: c.fg,
    border: `1px solid ${c.bd}`,
  };
}

export function getFilterCapsuleStyle(active: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '5px 11px',
    borderRadius: 999,
    border: active ? '1px solid var(--cs-border)' : BORDER_SUBTLE,
    backgroundColor: active ? 'var(--cs-selected)' : SURFACE_BASE,
    color: active ? TEXT_PRIMARY : TEXT_SECONDARY,
    fontSize: 12,
    fontWeight: active ? 600 : 500,
    cursor: 'pointer',
  };
}
