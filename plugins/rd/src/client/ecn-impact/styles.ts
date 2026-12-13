import type React from 'react';

/**
 * SoundWorkbench neutral design tokens for ECN Impact Analysis, 4-Quadrant Dispositions & Mass Replace.
 * Strictly zero Ant Design, zero colored left-border stripes, uniform 1px neutral borders,
 * and theme brand accent reserved solely for primary buttons and active tab indicators.
 */
export const ECN_IMPACT_TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  surfaceActive: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  infoBlue: 'var(--cs-info-fg)',
  infoBlueBg: 'var(--cs-info-bg)',
  infoBlueBorder: 'var(--cs-border)',
  dangerRed: 'var(--cs-danger-fg)',
  dangerRedBg: 'var(--cs-danger-bg)',
  dangerRedBorder: 'var(--cs-border)',
  success: 'var(--cs-success-fg)',
  successBg: 'var(--cs-success-bg)',
  successBorder: 'var(--cs-border)',
  amber: 'var(--cs-warning-fg)',
  amberBg: 'var(--cs-warning-bg)',
  amberBorder: 'var(--cs-border)',
  slate: 'var(--cs-text)',
  slateBg: 'var(--cs-subtle)',
  slateBorder: 'var(--cs-border)',
} as const;

export const NEUTRAL_BORDER = `1px solid ${ECN_IMPACT_TOKENS.border}`;

export const CARD_STYLE: React.CSSProperties = {
  background: ECN_IMPACT_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 10,
};

export const SUB_CARD_STYLE: React.CSSProperties = {
  background: ECN_IMPACT_TOKENS.surfaceMuted,
  border: NEUTRAL_BORDER,
  borderRadius: 8,
  padding: 12,
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: ECN_IMPACT_TOKENS.surface,
  color: ECN_IMPACT_TOKENS.textPrimary,
  fontSize: 13,
  outline: 'none',
  boxSizing: 'border-box',
};

export const SELECT_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 8px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: ECN_IMPACT_TOKENS.surface,
  color: ECN_IMPACT_TOKENS.textPrimary,
  fontSize: 12,
  outline: 'none',
  boxSizing: 'border-box',
};

export const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: ECN_IMPACT_TOKENS.surface,
  color: ECN_IMPACT_TOKENS.textPrimary,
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
  border: `1px solid ${ECN_IMPACT_TOKENS.brand}`,
  borderRadius: 7,
  background: ECN_IMPACT_TOKENS.brand,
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
  background: ECN_IMPACT_TOKENS.surface,
  color: ECN_IMPACT_TOKENS.textPrimary,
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
  background: ECN_IMPACT_TOKENS.surface,
  color: ECN_IMPACT_TOKENS.textPrimary,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const TH_STYLE: React.CSSProperties = {
  padding: '8px 10px',
  textAlign: 'left',
  fontSize: 12,
  fontWeight: 600,
  color: ECN_IMPACT_TOKENS.textSecondary,
  background: ECN_IMPACT_TOKENS.surfaceMuted,
  borderBottom: NEUTRAL_BORDER,
  whiteSpace: 'nowrap',
};

export const TD_STYLE: React.CSSProperties = {
  padding: '8px 10px',
  borderBottom: NEUTRAL_BORDER,
  verticalAlign: 'middle',
  fontSize: 13,
  color: ECN_IMPACT_TOKENS.textPrimary,
};

export const MONO_CODE_STYLE: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: 12,
};

export function makePillStyle(
  tone: 'neutral' | 'info' | 'danger' | 'success' | 'amber',
): React.CSSProperties {
  const map = {
    neutral: {
      bg: ECN_IMPACT_TOKENS.slateBg,
      border: ECN_IMPACT_TOKENS.slateBorder,
      color: ECN_IMPACT_TOKENS.slate,
    },
    info: {
      bg: ECN_IMPACT_TOKENS.infoBlueBg,
      border: ECN_IMPACT_TOKENS.infoBlueBorder,
      color: ECN_IMPACT_TOKENS.infoBlue,
    },
    danger: {
      bg: ECN_IMPACT_TOKENS.dangerRedBg,
      border: ECN_IMPACT_TOKENS.dangerRedBorder,
      color: ECN_IMPACT_TOKENS.dangerRed,
    },
    success: {
      bg: ECN_IMPACT_TOKENS.successBg,
      border: ECN_IMPACT_TOKENS.successBorder,
      color: ECN_IMPACT_TOKENS.success,
    },
    amber: {
      bg: ECN_IMPACT_TOKENS.amberBg,
      border: ECN_IMPACT_TOKENS.amberBorder,
      color: ECN_IMPACT_TOKENS.amber,
    },
  } as const;
  const palette = map[tone];
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '2px 8px',
    borderRadius: 999,
    border: `1px solid ${palette.border}`,
    background: palette.bg,
    color: palette.color,
    fontSize: 11,
    fontWeight: 600,
    lineHeight: 1.4,
    whiteSpace: 'nowrap',
  };
}
