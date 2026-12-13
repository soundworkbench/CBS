import type React from 'react';

/**
 * SoundWorkbench neutral design tokens for PLM BOM Cost Rollup & Risk Heatmap.
 * Zero Ant Design, zero colored left-border stripes, uniform 1px neutral borders,
 * and theme brand accent reserved solely for primary buttons and active indicators.
 */
export const ROLLUP_TOKENS = {
  brand: 'var(--cs-brand)',
  brandMuted: 'var(--cs-selected)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  surfaceSubtle: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  // 4-dimension risk heatmap dot & pill palette
  eolRed: 'var(--cs-danger-fg)',
  eolRedBg: 'var(--cs-danger-bg)',
  eolRedBorder: 'var(--cs-border)',
  singleOrange: 'var(--cs-warning-fg)',
  singleOrangeBg: 'var(--cs-warning-bg)',
  singleOrangeBorder: 'var(--cs-border)',
  exPurple: 'var(--cs-brand)',
  exPurpleBg: 'var(--cs-selected)',
  exPurpleBorder: 'var(--cs-border)',
  missingGray: 'var(--cs-muted)',
  missingGrayBg: 'var(--cs-subtle)',
  missingGrayBorder: 'var(--cs-border)',
  healthyGreen: 'var(--cs-success-fg)',
  healthyGreenBg: 'var(--cs-success-bg)',
  healthyGreenBorder: 'var(--cs-border)',
  infoBlue: 'var(--cs-info-fg)',
  infoBlueBg: 'var(--cs-info-bg)',
  infoBlueBorder: 'var(--cs-border)',
} as const;

export const NEUTRAL_BORDER = `1px solid ${ROLLUP_TOKENS.border}`;

export const CARD_STYLE: React.CSSProperties = {
  background: ROLLUP_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 10,
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: ROLLUP_TOKENS.surface,
  color: ROLLUP_TOKENS.textPrimary,
  fontSize: 13,
  outline: 'none',
  boxSizing: 'border-box',
};

export const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: NEUTRAL_BORDER,
  borderRadius: 7,
  background: ROLLUP_TOKENS.surface,
  color: ROLLUP_TOKENS.textPrimary,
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
  border: `1px solid ${ROLLUP_TOKENS.brand}`,
  borderRadius: 7,
  background: ROLLUP_TOKENS.brand,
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
  background: ROLLUP_TOKENS.surface,
  color: ROLLUP_TOKENS.textPrimary,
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
  background: ROLLUP_TOKENS.surface,
  color: ROLLUP_TOKENS.textPrimary,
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
  color: ROLLUP_TOKENS.textSecondary,
  background: ROLLUP_TOKENS.surfaceMuted,
  borderBottom: NEUTRAL_BORDER,
  whiteSpace: 'nowrap',
};

export const TD_STYLE: React.CSSProperties = {
  padding: '9px 10px',
  borderBottom: NEUTRAL_BORDER,
  verticalAlign: 'middle',
  fontSize: 13,
  color: ROLLUP_TOKENS.textPrimary,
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
  maxWidth: 540,
  maxHeight: '88vh',
  display: 'flex',
  flexDirection: 'column',
  background: ROLLUP_TOKENS.surface,
  border: NEUTRAL_BORDER,
  borderRadius: 12,
  boxShadow: '0 20px 44px rgba(15, 23, 42, 0.16)',
  overflow: 'hidden',
};

export const MONO_CODE_STYLE: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: 12,
};

export function formatCny(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '待补估';
  return `¥${value.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}
