import type React from 'react';

/**
 * SoundWorkbench minimal neutral design tokens for Draft EBOM & CBB Tagging.
 * Strictly zero Ant Design, zero colored left-border stripes, uniform 1px neutral borders,
 * semantic warning dot for unregistered SAP materials, and theme brand accent
 * reserved solely for primary buttons and active indicators.
 */
export const DRAFT_EBOM_TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  surfaceActive: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  amber: 'var(--cs-warning-fg)',
  amberBg: 'var(--cs-warning-bg)',
  danger: 'var(--cs-danger-fg)',
  dangerBg: 'var(--cs-danger-bg)',
  success: 'var(--cs-success-fg)',
  successBg: 'var(--cs-success-bg)',
  info: 'var(--cs-info-fg)',
  neutral: 'var(--cs-muted)',
} as const;

export const NEUTRAL_BORDER = `1px solid ${DRAFT_EBOM_TOKENS.border}`;

export const CARD_STYLE: React.CSSProperties = {
  background: DRAFT_EBOM_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 10,
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: DRAFT_EBOM_TOKENS.surface,
  color: DRAFT_EBOM_TOKENS.textPrimary,
  fontSize: 13,
  outline: 'none',
  boxSizing: 'border-box',
};

export const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: DRAFT_EBOM_TOKENS.surface,
  color: DRAFT_EBOM_TOKENS.textPrimary,
  fontSize: 12,
  lineHeight: 1.5,
  resize: 'vertical',
  boxSizing: 'border-box',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

export const PRIMARY_BTN_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  height: 32,
  padding: '0 14px',
  border: `1px solid ${DRAFT_EBOM_TOKENS.brand}`,
  borderRadius: 7,
  background: DRAFT_EBOM_TOKENS.brand,
  color: 'var(--cs-on-brand)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const SECONDARY_BTN_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  height: 32,
  padding: '0 12px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: DRAFT_EBOM_TOKENS.surface,
  color: DRAFT_EBOM_TOKENS.textPrimary,
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const ICON_BTN_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 26,
  height: 26,
  padding: 0,
  border: NEUTRAL_BORDER,
  borderRadius: 6,
  background: DRAFT_EBOM_TOKENS.surface,
  color: DRAFT_EBOM_TOKENS.textSecondary,
  cursor: 'pointer',
};

export const TH_STYLE: React.CSSProperties = {
  padding: '9px 10px',
  textAlign: 'left',
  fontSize: 12,
  fontWeight: 600,
  color: DRAFT_EBOM_TOKENS.textSecondary,
  background: DRAFT_EBOM_TOKENS.surfaceMuted,
  borderBottom: NEUTRAL_BORDER,
  whiteSpace: 'nowrap',
};

export const TD_STYLE: React.CSSProperties = {
  padding: '8px 10px',
  borderBottom: NEUTRAL_BORDER,
  verticalAlign: 'middle',
  fontSize: 13,
};

export const MODAL_OVERLAY_STYLE: React.CSSProperties = {
  position: 'fixed',
  inset: 0,

  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'rgba(15, 23, 42, 0.36)',
  padding: 20,
};

export const MODAL_BOX_STYLE: React.CSSProperties = {
  width: '100%',
  maxWidth: 820,
  maxHeight: '86vh',
  display: 'flex',
  flexDirection: 'column',
  background: DRAFT_EBOM_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 12,
  boxShadow: '0 20px 44px rgba(15, 23, 42, 0.16)',
  overflow: 'hidden',
};
