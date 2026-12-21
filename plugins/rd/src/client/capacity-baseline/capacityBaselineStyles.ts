import type React from 'react';
import type { StatusPillProps } from '@soundworkbench/workbench-kit/patterns';
import type { ScheduleVarianceStatus } from '../../shared/capacity-baseline/index';
import { ensureIpdWave2bStyles } from '../ipd-ops/ipdWave2bStyles';

export const KIT_RECORDS_STYLE_ID = 'swb-rd-kit-records-styles';

export function ensureCapacityKitRecordsStyles(): void {
  ensureIpdWave2bStyles();
}

export const CB_TOKENS = {
  brand: 'var(--cs-brand)',
  brandSoft: 'var(--accent)',
  border: 'var(--border)',
  borderStrong: 'var(--border)',
  surface: 'var(--card)',
  surfaceMuted: 'var(--muted)',
  textPrimary: 'var(--foreground)',
  textSecondary: 'var(--muted-foreground)',
  danger: 'var(--cs-danger-fg)',
  dangerSoft: 'var(--cs-danger-bg)',
  dangerBorder: 'var(--border)',
  warning: 'var(--cs-warning-fg)',
  warningSoft: 'var(--cs-warning-bg)',
  warningBorder: 'var(--border)',
  success: 'var(--cs-success-fg)',
  successSoft: 'var(--cs-success-bg)',
  successBorder: 'var(--border)',
  info: 'var(--primary)',
  infoSoft: 'var(--accent)',
  infoBorder: 'var(--border)',
} as const;

export const CB_BORDER = `1px solid ${CB_TOKENS.border}`;

export function varianceBadgeMeta(status: ScheduleVarianceStatus): {
  tone: NonNullable<StatusPillProps['tone']>;
  label: string;
} {
  switch (status) {
    case 'hidden_slip':
      return { tone: 'danger', label: '隐藏滑坡' };
    case 'delayed':
      return { tone: 'danger', label: '相对基线延期' };
    case 'ahead':
      return { tone: 'ok', label: '提前达成' };
    case 'on_time':
      return { tone: 'info', label: '按期受控' };
    default:
      return { tone: 'neutral', label: '待排期' };
  }
}

export function formatSlipDaysLabel(slipDays: number | null): string {
  if (slipDays === null) return '—';
  if (slipDays > 0) return `+${slipDays}d`;
  if (slipDays < 0) return `${slipDays}d`;
  return '0d';
}

export function formatTimestampShort(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export const panelRootStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  padding: 16,
  background: CB_TOKENS.surface,
  border: CB_BORDER,
  borderRadius: 12,
  color: CB_TOKENS.textPrimary,
  fontSize: 13,
};

export const cardStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: 14,
  background: CB_TOKENS.surface,
  border: CB_BORDER,
  borderRadius: 10,
};

export const segmentedBarStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: 3,
  background: CB_TOKENS.surfaceMuted,
  border: CB_BORDER,
  borderRadius: 9,
};

export const segmentBtnStyle = (active: boolean): React.CSSProperties => ({
  height: 30,
  padding: '0 14px',
  borderRadius: 7,
  border: active ? CB_BORDER : '1px solid transparent',
  background: active ? CB_TOKENS.surface : 'transparent',
  color: active ? CB_TOKENS.brand : CB_TOKENS.textSecondary,
  fontWeight: active ? 600 : 500,
  fontSize: 12.5,
  cursor: 'pointer',
  boxShadow: active ? 'var(--shadow-card, 0 1px 2px color-mix(in srgb, var(--foreground) 6%, transparent))' : 'none',
});

export const inputControlStyle: React.CSSProperties = {
  height: 30,
  padding: '0 9px',
  borderRadius: 7,
  border: CB_BORDER,
  background: CB_TOKENS.surface,
  color: CB_TOKENS.textPrimary,
  fontSize: 12.5,
};

export const kpiTileStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: '10px 12px',
  borderRadius: 9,
  border: CB_BORDER,
  background: CB_TOKENS.surfaceMuted,
  minWidth: 130,
  flex: '1 1 140px',
  fontVariantNumeric: 'tabular-nums',
};

export const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'color-mix(in srgb, var(--foreground) 38%, transparent)',
  padding: 16,
};

export const modalCardStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 440,
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  padding: 18,
  borderRadius: 12,
  border: CB_BORDER,
  background: CB_TOKENS.surface,
  boxShadow: 'var(--shadow-card, 0 16px 40px color-mix(in srgb, var(--foreground) 16%, transparent))',
};
