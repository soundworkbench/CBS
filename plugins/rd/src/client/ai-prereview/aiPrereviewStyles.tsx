import React from 'react';
import type {
  AiPrereviewFindingSeverity,
  AiPrereviewVerdict,
} from '../../shared/ai-prereview/index';

export const BORDER_SUBTLE = '1px solid var(--border)';
export const SURFACE_BASE = 'var(--card)';
export const SURFACE_MUTED = 'var(--muted)';
export const TEXT_PRIMARY = 'var(--foreground)';
export const TEXT_SECONDARY = 'var(--foreground)';
export const TEXT_MUTED = 'var(--muted-foreground)';
export const BRAND_DEEP_PURPLE = 'var(--cs-brand)';

export const CARD_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 10,
  backgroundColor: SURFACE_BASE,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

export const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  padding: '7px 10px',
  fontSize: 13,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontFamily: 'inherit',
};

export const BTN_PRIMARY_PURPLE_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '8px 16px',
  borderRadius: 8,
  border: '1px solid var(--cs-brand)',
  backgroundColor: BRAND_DEEP_PURPLE,
  color: 'var(--primary-foreground)',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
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
  whiteSpace: 'nowrap',
};

const warningTheme = {
  dot: 'var(--cs-warning-fg)', bg: 'var(--cs-warning-bg)', border: 'var(--border)', text: 'var(--cs-warning-fg)',
};
const failureTheme = {
  dot: 'var(--cs-danger-fg)', bg: 'var(--cs-danger-bg)', border: 'var(--border)', text: 'var(--cs-danger-fg)',
};

export const VERDICT_THEME: Record<
  AiPrereviewVerdict,
  { dot: string; bg: string; border: string; text: string; shortLabel: string }
> = {
  pending: { ...warningTheme, shortLabel: '待补核验' },
  failed: { ...failureTheme, shortLabel: '评审不通过' },
  ready: {
    dot: 'var(--cs-success-fg)',
    bg: 'var(--cs-success-bg)',
    border: 'var(--border)',
    text: 'var(--cs-success-fg)',
    shortLabel: '绿灯 · 准予上会',
  },
  conditional_pass: { ...warningTheme, shortLabel: '黄灯 · 有条件推进' },
  veto_blocked: { ...failureTheme, shortLabel: '红灯 · 一票否决阻断' },
};

export const SEVERITY_THEME: Record<
  AiPrereviewFindingSeverity,
  { bg: string; border: string; text: string; label: string }
> = {
  veto: { bg: 'var(--cs-danger-bg)', border: 'var(--border)', text: 'var(--cs-danger-fg)', label: '一票否决' },
  critical: { bg: 'var(--cs-danger-bg)', border: 'var(--border)', text: 'var(--cs-danger-fg)', label: '严重阻断' },
  warning: { bg: 'var(--cs-warning-bg)', border: 'var(--border)', text: 'var(--cs-warning-fg)', label: '预警关注' },
  info: { bg: 'var(--muted)', border: 'var(--border)', text: 'var(--foreground)', label: '实库提示' },
};

export function TrafficLightDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      data-traffic-dot="true"
      style={{
        display: 'inline-block',
        width: 9,
        height: 9,
        borderRadius: '50%',
        backgroundColor: color,
        flexShrink: 0,
      }}
    />
  );
}

export function ProvenanceTag({
  sourceTable,
  sourceId,
  sourceRecordId,
  diagnosticFlag,
  isEmpty,
}: {
  sourceTable: string;
  sourceId: string;
  sourceRecordId?: string | null;
  diagnosticFlag?: string | null;
  isEmpty?: boolean;
}) {
  const hasRealRecord =
    sourceRecordId !== undefined
      ? Boolean(sourceRecordId && sourceRecordId.trim())
      : !isEmpty && !diagnosticFlag;
  const label = hasRealRecord
    ? `${sourceTable}#${(sourceRecordId ?? sourceId).trim()}`
    : `${sourceTable} [诊断:${diagnosticFlag ?? sourceId}]`;
  const isDiagnostic = !hasRealRecord;

  return (
    <code
      data-provenance-tag="true"
      data-provenance-kind={isDiagnostic ? 'diagnostic' : 'record'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 7px',
        borderRadius: 6,
        border: isDiagnostic ? '1px solid var(--border)' : BORDER_SUBTLE,
        backgroundColor: isDiagnostic ? 'var(--cs-warning-bg)' : SURFACE_MUTED,
        color: isDiagnostic ? 'var(--cs-warning-fg)' : TEXT_SECONDARY,
        fontSize: 11,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      }}
    >
      {label}
    </code>
  );
}

export function formatRunTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
