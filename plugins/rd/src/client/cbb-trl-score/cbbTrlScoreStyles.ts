import type React from 'react';
import type { BomPartReuseCategory, BomReuseGrade, TrlRiskFlag } from '../../shared/cbb-trl-score/index';

export const CTS_TOKENS = {
  bgPage: 'var(--cs-subtle)',
  bgCard: 'var(--cs-surface)',
  bgSubtle: 'var(--cs-subtle)',
  border: 'var(--cs-border-subtle)',
  borderStrong: 'var(--cs-border)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-text)',
  textMuted: 'var(--cs-muted)',
  brand: 'var(--cs-info-fg)',
  brandSoft: 'var(--cs-info-bg)',
  brandBorder: 'var(--cs-border)',
  success: 'var(--cs-success-fg)',
  successSoft: 'var(--cs-success-bg)',
  successBorder: 'var(--cs-border)',
  warning: 'var(--cs-warning-fg)',
  warningSoft: 'var(--cs-warning-bg)',
  warningBorder: 'var(--cs-border)',
  danger: 'var(--cs-danger-fg)',
  dangerSoft: 'var(--cs-danger-bg)',
  dangerBorder: 'var(--cs-border)',
  radiusCard: '12px',
  radiusControl: '8px',
  radiusPill: '999px',
} as const;

export const panelRootStyle: React.CSSProperties = {
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
  color: CTS_TOKENS.textPrimary,
  backgroundColor: CTS_TOKENS.bgPage,
  padding: '20px',
  borderRadius: CTS_TOKENS.radiusCard,
  border: `1px solid ${CTS_TOKENS.border}`,
  display: 'flex',
  flexDirection: 'column',
  gap: '16px',
};

export const cardStyle: React.CSSProperties = {
  backgroundColor: CTS_TOKENS.bgCard,
  border: `1px solid ${CTS_TOKENS.border}`,
  borderRadius: CTS_TOKENS.radiusCard,
  padding: '16px',
};

export const segmentedBarStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  padding: '4px',
  borderRadius: '10px',
  backgroundColor: CTS_TOKENS.bgSubtle,
  border: `1px solid ${CTS_TOKENS.border}`,
};

export function segmentBtnStyle(active: boolean): React.CSSProperties {
  return {
    padding: '7px 14px',
    borderRadius: '7px',
    border: 'none',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: active ? 600 : 500,
    backgroundColor: active ? CTS_TOKENS.bgCard : 'transparent',
    color: active ? CTS_TOKENS.textPrimary : CTS_TOKENS.textSecondary,
    boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
  };
}

export const primaryBtnStyle: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: CTS_TOKENS.radiusControl,
  border: `1px solid ${CTS_TOKENS.brand}`,
  backgroundColor: CTS_TOKENS.brand,
  color: 'var(--cs-on-brand)',
  fontSize: '13px',
  fontWeight: 600,
  cursor: 'pointer',
};

export const secondaryBtnStyle: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: CTS_TOKENS.radiusControl,
  border: `1px solid ${CTS_TOKENS.borderStrong}`,
  backgroundColor: CTS_TOKENS.bgCard,
  color: CTS_TOKENS.textPrimary,
  fontSize: '13px',
  fontWeight: 500,
  cursor: 'pointer',
};

export const inputStyle: React.CSSProperties = {
  padding: '7px 11px',
  borderRadius: CTS_TOKENS.radiusControl,
  border: `1px solid ${CTS_TOKENS.borderStrong}`,
  backgroundColor: CTS_TOKENS.bgCard,
  color: CTS_TOKENS.textPrimary,
  fontSize: '13px',
  outline: 'none',
};

export const thStyle: React.CSSProperties = {
  textAlign: 'left',
  padding: '9px 10px',
  fontSize: '12px',
  fontWeight: 600,
  color: CTS_TOKENS.textSecondary,
  backgroundColor: CTS_TOKENS.bgSubtle,
  borderBottom: `1px solid ${CTS_TOKENS.border}`,
  whiteSpace: 'nowrap',
};

export const tdStyle: React.CSSProperties = {
  padding: '9px 10px',
  fontSize: '13px',
  color: CTS_TOKENS.textPrimary,
  borderBottom: `1px solid ${CTS_TOKENS.border}`,
  verticalAlign: 'middle',
};

export function gradePalette(grade: BomReuseGrade): {
  bg: string;
  border: string;
  fg: string;
} {
  switch (grade) {
    case 'A_excellent':
      return {
        bg: CTS_TOKENS.successSoft,
        border: CTS_TOKENS.successBorder,
        fg: CTS_TOKENS.success,
      };
    case 'B_good':
      return {
        bg: CTS_TOKENS.brandSoft,
        border: CTS_TOKENS.brandBorder,
        fg: CTS_TOKENS.brand,
      };
    case 'C_needs_review':
      return {
        bg: CTS_TOKENS.warningSoft,
        border: CTS_TOKENS.warningBorder,
        fg: CTS_TOKENS.warning,
      };
    case 'D_high_bloat':
    default:
      return {
        bg: CTS_TOKENS.dangerSoft,
        border: CTS_TOKENS.dangerBorder,
        fg: CTS_TOKENS.danger,
      };
  }
}

export function trlRiskPalette(flag: TrlRiskFlag): {
  bg: string;
  border: string;
  fg: string;
} {
  switch (flag) {
    case 'ready_for_npi':
      return {
        bg: CTS_TOKENS.successSoft,
        border: CTS_TOKENS.successBorder,
        fg: CTS_TOKENS.success,
      };
    case 'needs_pre_research':
      return {
        bg: CTS_TOKENS.warningSoft,
        border: CTS_TOKENS.warningBorder,
        fg: CTS_TOKENS.warning,
      };
    case 'blocked_low_trl':
    default:
      return {
        bg: CTS_TOKENS.dangerSoft,
        border: CTS_TOKENS.dangerBorder,
        fg: CTS_TOKENS.danger,
      };
  }
}

export function partCategoryBadge(category: BomPartReuseCategory): {
  label: string;
  style: React.CSSProperties;
} {
  const base: React.CSSProperties = {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: CTS_TOKENS.radiusPill,
    fontSize: '11px',
    fontWeight: 600,
    whiteSpace: 'nowrap',
  };
  switch (category) {
    case 'cbb_and_preferred':
      return {
        label: '优选 + CBB 复用',
        style: {
          ...base,
          backgroundColor: CTS_TOKENS.successSoft,
          color: CTS_TOKENS.success,
          border: `1px solid ${CTS_TOKENS.successBorder}`,
        },
      };
    case 'cbb_reused':
      return {
        label: 'CBB / 跨机型复用',
        style: {
          ...base,
          backgroundColor: CTS_TOKENS.brandSoft,
          color: CTS_TOKENS.brand,
          border: `1px solid ${CTS_TOKENS.brandBorder}`,
        },
      };
    case 'preferred_standard':
      return {
        label: '优选标准件',
        style: {
          ...base,
          backgroundColor: CTS_TOKENS.successSoft,
          color: CTS_TOKENS.success,
          border: `1px solid ${CTS_TOKENS.successBorder}`,
        },
      };
    case 'new_custom':
    default:
      return {
        label: '单机型专用新料',
        style: {
          ...base,
          backgroundColor: CTS_TOKENS.dangerSoft,
          color: CTS_TOKENS.danger,
          border: `1px solid ${CTS_TOKENS.dangerBorder}`,
        },
      };
  }
}

export function bannerStyle(kind: 'error' | 'success' | 'warning'): React.CSSProperties {
  const palette =
    kind === 'error'
      ? { bg: CTS_TOKENS.dangerSoft, border: CTS_TOKENS.dangerBorder, fg: CTS_TOKENS.danger }
      : kind === 'warning'
        ? { bg: CTS_TOKENS.warningSoft, border: CTS_TOKENS.warningBorder, fg: CTS_TOKENS.warning }
        : { bg: CTS_TOKENS.successSoft, border: CTS_TOKENS.successBorder, fg: CTS_TOKENS.success };
  return {
    padding: '10px 14px',
    borderRadius: CTS_TOKENS.radiusControl,
    backgroundColor: palette.bg,
    border: `1px solid ${palette.border}`,
    color: palette.fg,
    fontSize: '13px',
    fontWeight: 500,
  };
}
