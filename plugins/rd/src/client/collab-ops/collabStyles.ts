import type React from 'react';
import type { DeliveryMode, EscalationLevel } from '../../shared/collab-ops/index';

export const COLLAB_TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  danger: 'var(--cs-danger-fg)',
  warning: 'var(--cs-warning-fg)',
  success: 'var(--cs-success-fg)',
  info: 'var(--cs-info-fg)',
  neutral: 'var(--cs-muted)',
} as const;

export const COLLAB_BORDER = `1px solid ${COLLAB_TOKENS.border}`;

export function deliveryToneColor(mode: DeliveryMode): string {
  if (mode === 'live_sent') return COLLAB_TOKENS.success;
  if (mode === 'allowlist_sent') return COLLAB_TOKENS.info;
  if (mode === 'blocked_non_allowlist') return COLLAB_TOKENS.warning;
  return COLLAB_TOKENS.neutral;
}

export function levelToneColor(level: EscalationLevel): string {
  if (level === 'L3_manager') return COLLAB_TOKENS.danger;
  if (level === 'L2_overdue') return COLLAB_TOKENS.warning;
  return COLLAB_TOKENS.info;
}

export function formatCollabTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export const cardContainerStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: 14,
  background: COLLAB_TOKENS.surface,
  border: COLLAB_BORDER,
  borderRadius: 10,
  color: COLLAB_TOKENS.textPrimary,
  fontSize: 13,
};

export const pillStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '2px 8px',
  borderRadius: 999,
  border: COLLAB_BORDER,
  background: COLLAB_TOKENS.surfaceMuted,
  fontSize: 11.5,
  color: COLLAB_TOKENS.textPrimary,
};

export const statusDotStyle = (color: string): React.CSSProperties => ({
  width: 6,
  height: 6,
  borderRadius: 999,
  background: color,
  flexShrink: 0,
});

export const primaryBtnStyle = (disabled: boolean): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  height: 32,
  padding: '0 13px',
  border: disabled ? COLLAB_BORDER : `1px solid ${COLLAB_TOKENS.brand}`,
  borderRadius: 7,
  background: disabled ? COLLAB_TOKENS.surfaceMuted : COLLAB_TOKENS.brand,
  color: disabled ? COLLAB_TOKENS.textSecondary : 'var(--cs-on-brand)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer',
});

export const secondaryBtnStyle = (disabled = false): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 30,
  padding: '0 10px',
  border: COLLAB_BORDER,
  borderRadius: 7,
  background: COLLAB_TOKENS.surface,
  color: disabled ? COLLAB_TOKENS.textSecondary : COLLAB_TOKENS.textPrimary,
  fontSize: 12,
  fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer',
});

export const selectInputStyle: React.CSSProperties = {
  height: 28,
  padding: '0 8px',
  border: COLLAB_BORDER,
  borderRadius: 6,
  background: COLLAB_TOKENS.surface,
  color: COLLAB_TOKENS.textPrimary,
  fontSize: 12,
};

export const avatarCircleStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 22,
  height: 22,
  borderRadius: 999,
  background: COLLAB_TOKENS.surfaceMuted,
  border: COLLAB_BORDER,
  fontSize: 11,
  fontWeight: 600,
  color: COLLAB_TOKENS.brand,
};

export const mentionDropdownStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  padding: 6,
  border: COLLAB_BORDER,
  borderRadius: 8,
  background: COLLAB_TOKENS.surface,
  boxShadow: '0 6px 18px rgba(15, 23, 42, 0.08)',
  maxHeight: 180,
  overflowY: 'auto',
};

export const mentionOptionBtnStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '6px 9px',
  border: 'none',
  borderRadius: 6,
  background: 'transparent',
  textAlign: 'left',
  cursor: 'pointer',
  fontSize: 12.5,
  color: COLLAB_TOKENS.textPrimary,
};

export const commentTextareaStyle = (overLimit: boolean): React.CSSProperties => ({
  width: '100%',
  boxSizing: 'border-box',
  padding: '9px 11px',
  border: overLimit ? `1px solid ${COLLAB_TOKENS.danger}` : COLLAB_BORDER,
  borderRadius: 8,
  background: COLLAB_TOKENS.surface,
  color: COLLAB_TOKENS.textPrimary,
  fontSize: 13,
  lineHeight: 1.5,
  resize: 'vertical',
});
