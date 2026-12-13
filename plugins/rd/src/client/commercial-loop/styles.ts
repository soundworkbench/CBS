import type React from 'react';
import type {
  BusinessCaseScenario,
  BusinessCaseStatus,
  PlrReviewWindow,
  PlrVerdict,
  RoadmapDependencyType,
  RoadmapRiskLevel,
} from '../../shared/commercial-loop/index';

export const CL_TOKENS = {
  brand: 'var(--cs-brand)',
  brandSoft: 'var(--cs-selected)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  danger: 'var(--cs-danger-fg)',
  dangerSoft: 'var(--cs-danger-bg)',
  warning: 'var(--cs-warning-fg)',
  warningSoft: 'var(--cs-warning-bg)',
  success: 'var(--cs-success-fg)',
  successSoft: 'var(--cs-success-bg)',
  info: 'var(--cs-info-fg)',
  infoSoft: 'var(--cs-info-bg)',
  neutral: 'var(--cs-muted)',
} as const;

export const CL_BORDER = `1px solid ${CL_TOKENS.border}`;

export const cardStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: 16,
  background: CL_TOKENS.surface,
  border: CL_BORDER,
  borderRadius: 10,
  color: CL_TOKENS.textPrimary,
  fontSize: 13,
};

export const mutedBoxStyle: React.CSSProperties = {
  padding: 12,
  background: CL_TOKENS.surfaceMuted,
  border: CL_BORDER,
  borderRadius: 8,
};

export const primaryBtnStyle = (disabled = false): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  height: 32,
  padding: '0 14px',
  border: disabled ? CL_BORDER : `1px solid ${CL_TOKENS.brand}`,
  borderRadius: 7,
  background: disabled ? CL_TOKENS.surfaceMuted : CL_TOKENS.brand,
  color: disabled ? CL_TOKENS.textSecondary : 'var(--cs-on-brand)',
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
  padding: '0 11px',
  border: CL_BORDER,
  borderRadius: 7,
  background: CL_TOKENS.surface,
  color: disabled ? CL_TOKENS.textSecondary : CL_TOKENS.textPrimary,
  fontSize: 12,
  fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer',
});

export const inputStyle: React.CSSProperties = {
  height: 30,
  padding: '0 9px',
  border: CL_BORDER,
  borderRadius: 6,
  background: CL_TOKENS.surface,
  color: CL_TOKENS.textPrimary,
  fontSize: 12.5,
  boxSizing: 'border-box',
};

export const textareaStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: CL_BORDER,
  borderRadius: 7,
  background: CL_TOKENS.surface,
  color: CL_TOKENS.textPrimary,
  fontSize: 12.5,
  lineHeight: 1.5,
  boxSizing: 'border-box',
  resize: 'vertical',
};

export const badgeStyle = (tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'): React.CSSProperties => {
  const map = {
    neutral: { bg: CL_TOKENS.surfaceMuted, fg: CL_TOKENS.textSecondary, border: CL_TOKENS.border },
    info: { bg: CL_TOKENS.infoSoft, fg: CL_TOKENS.info, border: 'var(--cs-border)' },
    success: { bg: CL_TOKENS.successSoft, fg: CL_TOKENS.success, border: 'var(--cs-border)' },
    warning: { bg: CL_TOKENS.warningSoft, fg: CL_TOKENS.warning, border: 'var(--cs-border)' },
    danger: { bg: CL_TOKENS.dangerSoft, fg: CL_TOKENS.danger, border: 'var(--cs-border)' },
  }[tone];
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    padding: '2px 8px',
    borderRadius: 999,
    border: `1px solid ${map.border}`,
    background: map.bg,
    color: map.fg,
    fontSize: 11.5,
    fontWeight: 500,
    whiteSpace: 'nowrap',
  };
};

export const tableStyle: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: 12.5,
};

export const thStyle: React.CSSProperties = {
  textAlign: 'left',
  padding: '8px 10px',
  borderBottom: CL_BORDER,
  background: CL_TOKENS.surfaceMuted,
  color: CL_TOKENS.textSecondary,
  fontWeight: 600,
  fontSize: 11.5,
  whiteSpace: 'nowrap',
};

export const tdStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderBottom: CL_BORDER,
  color: CL_TOKENS.textPrimary,
  verticalAlign: 'middle',
};

export const SCENARIO_LABELS: Record<BusinessCaseScenario, string> = {
  base: '基准情景 (Base)',
  bull: '乐观情景 (Bull)',
  bear: '保守情景 (Bear)',
};

export const BIZ_STATUS_LABELS: Record<BusinessCaseStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' }> = {
  draft: { label: '草稿测算', tone: 'neutral' },
  under_review: { label: '评审中', tone: 'info' },
  baseline_frozen: { label: '基线已冻结', tone: 'success' },
  superseded: { label: '已被取代', tone: 'warning' },
};

export const DEP_TYPE_LABELS: Record<RoadmapDependencyType, string> = {
  finish_to_start: '完成-开始 (FS)',
  start_to_start: '开始-开始 (SS)',
  cbb_ready: 'CBB 货架就绪',
  cert_ready: '认证/安规就绪',
};

export const RISK_LABELS: Record<RoadmapRiskLevel, { label: string; tone: 'neutral' | 'info' | 'warning' | 'danger' }> = {
  low: { label: '低风险', tone: 'neutral' },
  medium: { label: '中风险', tone: 'info' },
  high: { label: '高风险', tone: 'warning' },
  critical: { label: '红线关键', tone: 'danger' },
};

export const PLR_WINDOW_LABELS: Record<PlrReviewWindow, string> = {
  day_90: '上市 90 天',
  day_180: '上市 180 天',
  day_365: '上市 365 天',
};

export const PLR_VERDICT_LABELS: Record<PlrVerdict, { label: string; tone: 'success' | 'info' | 'warning' | 'danger' }> = {
  exceeded: { label: '超额达成', tone: 'success' },
  on_track: { label: '符合预期', tone: 'info' },
  below_plan: { label: '低于预期', tone: 'warning' },
  pivot_needed: { label: '需商业纠偏', tone: 'danger' },
};

export function formatMoneyK(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  return `${sign}¥${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}k`;
}

export function formatPct(value: number | null | undefined, signed = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const prefix = signed && value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(1)}%`;
}
