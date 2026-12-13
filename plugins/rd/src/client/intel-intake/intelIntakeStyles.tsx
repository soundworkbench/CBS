import React from 'react';
import type { IntelStatus } from '../../shared/intel-intake/index';

export const BORDER_SUBTLE = '1px solid var(--border)';
export const SURFACE_BASE = 'var(--card)';
export const SURFACE_MUTED = 'var(--background)';
export const BRAND_PRIMARY = 'var(--cs-brand)';
export const TEXT_PRIMARY = 'var(--foreground)';
export const TEXT_SECONDARY = 'var(--foreground)';
export const TEXT_MUTED = 'var(--muted-foreground)';

export const PANEL_CARD_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 10,
  backgroundColor: SURFACE_BASE,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
};

export const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  borderRadius: 6,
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

/**
 * Single deep-purple primary CTA per page (SoundWorkbench 2.0 brand token).
 */
export const BTN_PRIMARY_PURPLE_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '7px 14px',
  borderRadius: 6,
  border: '1px solid transparent',
  backgroundColor: BRAND_PRIMARY,
  color: 'var(--primary-foreground)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_SECONDARY_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 12px',
  borderRadius: 6,
  border: BORDER_SUBTLE,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
};

export const STATUS_DOT_COLORS: Record<IntelStatus, string> = {
  new: 'var(--muted-foreground)',
  triaging: 'var(--primary)',
  shortlisted: 'var(--cs-brand)',
  converted_req: 'var(--cs-success-fg)',
  converted_project: 'var(--primary)',
  parked: 'var(--cs-warning-fg)',
};

export function StatusDot({ status }: { status: IntelStatus }) {
  return (
    <span
      aria-hidden="true"
      data-status-dot="true"
      style={{
        display: 'inline-block',
        width: 7,
        height: 7,
        borderRadius: '50%',
        backgroundColor: STATUS_DOT_COLORS[status] ?? 'var(--muted-foreground)',
        flexShrink: 0,
      }}
    />
  );
}

export function getScoreBarColor(score: number): string {
  if (score >= 80) return 'var(--cs-brand)';
  if (score >= 60) return 'var(--primary)';
  return 'var(--muted-foreground)';
}
