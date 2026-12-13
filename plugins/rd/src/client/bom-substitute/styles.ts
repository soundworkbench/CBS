import type React from 'react';

/**
 * SoundWorkbench neutral design tokens for BOM Substitute & Ex-Proof Guard Isolation.
 * Strictly zero Ant Design, zero colored left-border stripes, uniform 1px neutral borders,
 * and theme brand accent reserved solely for primary buttons and active indicators.
 */
export const BOM_SUB_TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  surfaceActive: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  localBlue: 'var(--cs-info-fg)',
  localBlueBg: 'var(--cs-info-bg)',
  localBlueBorder: 'var(--cs-border)',
  globalSlate: 'var(--cs-text)',
  globalSlateBg: 'var(--cs-subtle)',
  globalSlateBorder: 'var(--cs-border)',
  exRed: 'var(--cs-danger-fg)',
  exRedBg: 'var(--cs-danger-bg)',
  exRedBorder: 'var(--cs-border)',
  success: 'var(--cs-success-fg)',
  successBg: 'var(--cs-success-bg)',
  successBorder: 'var(--cs-border)',
  amber: 'var(--cs-warning-fg)',
  amberBg: 'var(--cs-warning-bg)',
  amberBorder: 'var(--cs-border)',
} as const;

export const NEUTRAL_BORDER = `1px solid ${BOM_SUB_TOKENS.border}`;

export const CARD_STYLE: React.CSSProperties = {
  background: BOM_SUB_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 10,
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: BOM_SUB_TOKENS.surface,
  color: BOM_SUB_TOKENS.textPrimary,
  fontSize: 13,
  outline: 'none',
  boxSizing: 'border-box',
};

export const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: BOM_SUB_TOKENS.surface,
  color: BOM_SUB_TOKENS.textPrimary,
  fontSize: 13,
  lineHeight: 1.5,
  resize: 'vertical',
  boxSizing: 'border-box',
};

export const PRIMARY_BTN_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  height: 32,
  padding: '0 14px',
  border: `1px solid ${BOM_SUB_TOKENS.brand}`,
  borderRadius: 7,
  background: BOM_SUB_TOKENS.brand,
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
  background: BOM_SUB_TOKENS.surface,
  color: BOM_SUB_TOKENS.textPrimary,
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const SMALL_BTN_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 4,
  height: 26,
  padding: '0 9px',
  border: NEUTRAL_BORDER,
  borderRadius: 6,
  background: BOM_SUB_TOKENS.surface,
  color: BOM_SUB_TOKENS.textPrimary,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const TH_STYLE: React.CSSProperties = {
  padding: '9px 10px',
  textAlign: 'left',
  fontSize: 12,
  fontWeight: 600,
  color: BOM_SUB_TOKENS.textSecondary,
  background: BOM_SUB_TOKENS.surfaceMuted,
  borderBottom: NEUTRAL_BORDER,
  whiteSpace: 'nowrap',
};

export const TD_STYLE: React.CSSProperties = {
  padding: '9px 10px',
  borderBottom: NEUTRAL_BORDER,
  verticalAlign: 'middle',
  fontSize: 13,
  color: BOM_SUB_TOKENS.textPrimary,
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
  maxWidth: 640,
  maxHeight: '88vh',
  display: 'flex',
  flexDirection: 'column',
  background: BOM_SUB_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 12,
  boxShadow: '0 20px 44px rgba(15, 23, 42, 0.16)',
  overflow: 'hidden',
};

export const MONO_CODE_STYLE: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: 12,
};
