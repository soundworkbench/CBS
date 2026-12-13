import React from 'react';
import type { ParamValueSource } from '../../shared/parametric-lib/index';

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

export const SOURCE_DOT_COLOR: Record<ParamValueSource, string> = {
  manual: 'var(--cs-success-fg)',
  auto_parsed: 'var(--cs-info-fg)',
  external_catalog: 'var(--cs-brand)',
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

export function ReuseGradePill({ grade }: { grade: string }) {
  const normalized = grade || '专用件';
  let bg = 'var(--cs-subtle)';
  let color = 'var(--cs-text)';
  let dot = 'var(--cs-muted)';

  if (normalized.includes('CBB')) {
    bg = 'var(--cs-success-bg)';
    color = 'var(--cs-success-fg)';
    dot = 'var(--cs-success-fg)';
  } else if (normalized.includes('优选')) {
    bg = 'var(--cs-info-bg)';
    color = 'var(--cs-info-fg)';
    dot = 'var(--cs-info-fg)';
  }

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 500,
        backgroundColor: bg,
        color,
      }}
    >
      <StatusDot color={dot} />
      {normalized}
    </span>
  );
}
