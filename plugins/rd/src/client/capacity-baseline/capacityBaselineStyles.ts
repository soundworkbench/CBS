import type React from 'react';
import type {
  ScheduleVarianceStatus,
  UtilizationBand,
} from '../../shared/capacity-baseline/index';

export const CB_TOKENS = {
  brand: 'var(--cs-brand)',
  brandSoft: 'var(--cs-selected)',
  border: 'var(--cs-border-subtle)',
  borderStrong: 'var(--cs-border)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  danger: 'var(--cs-danger-fg)',
  dangerSoft: 'var(--cs-danger-bg)',
  dangerBorder: 'var(--cs-border)',
  warning: 'var(--cs-warning-fg)',
  warningSoft: 'var(--cs-warning-bg)',
  warningBorder: 'var(--cs-border)',
  success: 'var(--cs-success-fg)',
  successSoft: 'var(--cs-success-bg)',
  successBorder: 'var(--cs-border)',
  info: 'var(--cs-info-fg)',
  infoSoft: 'var(--cs-info-bg)',
  infoBorder: 'var(--cs-border)',
} as const;

export const CB_BORDER = `1px solid ${CB_TOKENS.border}`;

export interface HeatmapBandPalette {
  bg: string;
  border: string;
  text: string;
  dot: string;
  label: string;
}

export const HEATMAP_BAND_PALETTES: Readonly<Record<UtilizationBand, HeatmapBandPalette>> = {
  under_70: {
    bg: 'var(--cs-subtle)',
    border: 'var(--cs-border-subtle)',
    text: 'var(--cs-text)',
    dot: 'var(--cs-muted)',
    label: '< 70% 充裕',
  },
  optimal_70_95: {
    bg: 'var(--cs-success-bg)',
    border: 'var(--cs-border)',
    text: 'var(--cs-success-fg)',
    dot: 'var(--cs-success-fg)',
    label: '70–95% 健康',
  },
  tight_95_105: {
    bg: 'var(--cs-warning-bg)',
    border: 'var(--cs-border)',
    text: 'var(--cs-warning-fg)',
    dot: 'var(--cs-warning-fg)',
    label: '95–105% 紧平衡',
  },
  overloaded_gt105: {
    bg: 'var(--cs-danger-bg)',
    border: 'var(--cs-border)',
    text: 'var(--cs-danger-fg)',
    dot: 'var(--cs-danger-fg)',
    label: '> 105% 超载',
  },
};

export function varianceBadgePalette(status: ScheduleVarianceStatus): {
  bg: string;
  border: string;
  text: string;
  label: string;
} {
  switch (status) {
    case 'hidden_slip':
      return {
        bg: CB_TOKENS.dangerSoft,
        border: CB_TOKENS.dangerBorder,
        text: CB_TOKENS.danger,
        label: '隐藏滑坡',
      };
    case 'delayed':
      return {
        bg: CB_TOKENS.dangerSoft,
        border: CB_TOKENS.dangerBorder,
        text: CB_TOKENS.danger,
        label: '相对基线延期',
      };
    case 'ahead':
      return {
        bg: CB_TOKENS.successSoft,
        border: CB_TOKENS.successBorder,
        text: CB_TOKENS.success,
        label: '提前达成',
      };
    case 'on_time':
      return {
        bg: CB_TOKENS.infoSoft,
        border: CB_TOKENS.infoBorder,
        text: CB_TOKENS.info,
        label: '按期受控',
      };
    default:
      return {
        bg: CB_TOKENS.surfaceMuted,
        border: CB_TOKENS.border,
        text: CB_TOKENS.textSecondary,
        label: '待排期',
      };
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
  boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.06)' : 'none',
});

export const primaryBtnStyle = (disabled = false): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  height: 32,
  padding: '0 13px',
  borderRadius: 7,
  border: disabled ? CB_BORDER : `1px solid ${CB_TOKENS.brand}`,
  background: disabled ? CB_TOKENS.surfaceMuted : CB_TOKENS.brand,
  color: disabled ? CB_TOKENS.textSecondary : 'var(--cs-on-brand)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer',
});

export const secondaryBtnStyle = (disabled = false): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 5,
  height: 30,
  padding: '0 10px',
  borderRadius: 7,
  border: CB_BORDER,
  background: CB_TOKENS.surface,
  color: disabled ? CB_TOKENS.textSecondary : CB_TOKENS.textPrimary,
  fontSize: 12,
  fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer',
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
};

export const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,

  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'rgba(15, 23, 42, 0.38)',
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
  boxShadow: '0 16px 40px rgba(15, 23, 42, 0.16)',
};
