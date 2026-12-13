import { controlMetrics } from '../ui/WorkbenchDensity';
import React from 'react';

export const WB_TOKENS = {
  brand: 'var(--cs-brand)',
  canvas: 'var(--background)',
  surface: 'var(--card)',
  surfaceSubtle: 'var(--muted)',
  border: 'var(--border)',
  textPrimary: 'var(--foreground)',
  textSecondary: 'var(--muted-foreground)',
  danger: 'var(--cs-danger-fg)',
  warning: 'var(--cs-warning-fg)',
  success: 'var(--cs-success-fg)',
  info: 'var(--primary)',
  neutral: 'var(--muted-foreground)',
} as const;

export const WB_BORDER = `1px solid ${WB_TOKENS.border}`;

export type WbTone = 'danger' | 'warning' | 'success' | 'info' | 'neutral';

export const WB_DOT_COLOR: Record<WbTone, string> = {
  danger: WB_TOKENS.danger,
  warning: WB_TOKENS.warning,
  success: WB_TOKENS.success,
  info: WB_TOKENS.info,
  neutral: WB_TOKENS.neutral,
};

export const WB_CARD_STYLE: React.CSSProperties = {
  background: WB_TOKENS.surface,
  border: WB_BORDER,
  borderRadius: 10,
};

export const WB_PRIMARY_BTN_STYLE: React.CSSProperties = {
  ...controlMetrics,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,

  padding: '0 14px',
  border: `1px solid ${WB_TOKENS.brand}`,

  background: WB_TOKENS.brand,
  color: 'var(--primary-foreground)',
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const WB_SECONDARY_BTN_STYLE: React.CSSProperties = {
  ...controlMetrics,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,

  padding: '0 12px',
  border: WB_BORDER,

  background: WB_TOKENS.surface,
  color: WB_TOKENS.textPrimary,
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export const WB_INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  height: 34,
  padding: '0 10px',
  border: WB_BORDER,
  borderRadius: 7,
  background: WB_TOKENS.surface,
  color: WB_TOKENS.textPrimary,
  fontSize: 13,
  boxSizing: 'border-box',
  outline: 'none',
};

export const WB_TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: WB_BORDER,
  borderRadius: 7,
  background: WB_TOKENS.surface,
  color: WB_TOKENS.textPrimary,
  fontSize: 13,
  lineHeight: 1.5,
  resize: 'vertical',
  boxSizing: 'border-box',
  outline: 'none',
};

export function SemanticDotPill({
  label,
  tone = 'neutral',
  testId,
}: {
  label: string;
  tone?: WbTone;
  testId?: string;
}) {
  return (
    <span
      data-wb-pill={tone}
      data-testid={testId}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '2px 8px',
        border: WB_BORDER,
        borderRadius: 999,
        background: WB_TOKENS.surface,
        color: WB_TOKENS.textPrimary,
        fontSize: 12,
        fontWeight: 500,
        whiteSpace: 'nowrap',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          background: WB_DOT_COLOR[tone],
          flexShrink: 0,
        }}
      />
      <span>{label}</span>
    </span>
  );
}

export function KpiCard({
  label,
  value,
  subLabel,
  tone,
  testId,
}: {
  label: string;
  value: number;
  subLabel?: string;
  tone: WbTone;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      style={{
        ...WB_CARD_STYLE,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 12,
          color: WB_TOKENS.textSecondary,
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            background: WB_DOT_COLOR[tone],
            flexShrink: 0,
          }}
        />
        <span>{label}</span>
      </div>
      <div
        style={{
          fontSize: 22,
          fontWeight: 600,
          fontVariantNumeric: 'tabular-nums',
          color: WB_TOKENS.textPrimary,
          lineHeight: 1.2,
        }}
      >
        {value}
      </div>
      {subLabel ? (
        <div style={{ fontSize: 11, color: WB_TOKENS.textSecondary }}>{subLabel}</div>
      ) : null}
    </div>
  );
}
