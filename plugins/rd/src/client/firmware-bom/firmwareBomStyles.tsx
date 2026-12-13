import React from 'react';
import type {
  FirmwareLifecycleState,
  HwFwCompatStatus,
} from '../../shared/firmware-bom/index';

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

export const BTN_DANGER_SUBTLE_STYLE: React.CSSProperties = {
  ...BTN_SECONDARY_STYLE,
  color: 'var(--cs-danger-fg)',
  borderColor: 'var(--cs-border)',
  backgroundColor: 'var(--cs-danger-bg)',
};

export const LIFECYCLE_DOT_COLOR: Record<FirmwareLifecycleState, string> = {
  draft: 'var(--cs-muted)',
  testing: 'var(--cs-info-fg)',
  released: 'var(--cs-success-fg)',
  obsolete: 'var(--cs-danger-fg)',
};

export const COMPAT_DOT_COLOR: Record<HwFwCompatStatus, string> = {
  default_ship: 'var(--cs-success-fg)',
  verified: 'var(--cs-info-fg)',
  blocked_incompatible: 'var(--cs-danger-fg)',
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

export function shortSha256(hash: string): string {
  if (!hash) return '—';
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
