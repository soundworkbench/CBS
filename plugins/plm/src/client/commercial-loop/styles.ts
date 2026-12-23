import type React from 'react';
import type { StatusPillProps } from '@soundworkbench/workbench-kit/patterns';
import type {
  BusinessCaseScenario,
  BusinessCaseStatus,
  PlrReviewWindow,
  PlrVerdict,
  RoadmapDependencyType,
  RoadmapRiskLevel,
} from '../../shared/commercial-loop/index';

export type CommercialPillTone = NonNullable<StatusPillProps['tone']>;

export const CL_TOKENS = {
  brand: 'var(--primary)',
  brandSoft: 'var(--accent)',
  border: 'var(--border)',
  surface: 'var(--card)',
  surfaceMuted: 'var(--muted)',
  textPrimary: 'var(--foreground)',
  textSecondary: 'var(--muted-foreground)',
  danger: 'var(--destructive)',
  dangerSoft: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
  warning: 'var(--sw-warning, var(--chart-5))',
  warningSoft: 'color-mix(in srgb, var(--sw-warning, var(--chart-5)) 10%, var(--card))',
  success: 'var(--sw-success, var(--chart-2))',
  successSoft: 'color-mix(in srgb, var(--sw-success, var(--chart-2)) 10%, var(--card))',
  info: 'var(--primary)',
  infoSoft: 'var(--accent)',
  neutral: 'var(--muted-foreground)',
} as const;

export const CL_BORDER = `1px solid ${CL_TOKENS.border}`;

export const mutedBoxStyle: React.CSSProperties = {
  padding: 12,
  background: CL_TOKENS.surfaceMuted,
  border: CL_BORDER,
  borderRadius: 8,
};

/** @deprecated Kept for out-of-scope PlanningCases compatibility; use Kit Button directly. */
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
  color: disabled ? CL_TOKENS.textSecondary : 'var(--primary-foreground)',
  fontSize: 12.5,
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

export const numericThStyle: React.CSSProperties = {
  ...thStyle,
  textAlign: 'right',
};

export const tdStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderBottom: CL_BORDER,
  color: CL_TOKENS.textPrimary,
  verticalAlign: 'middle',
};

export const numericTdStyle: React.CSSProperties = {
  ...tdStyle,
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
};

export const SCENARIO_LABELS: Record<BusinessCaseScenario, string> = {
  base: '基准情景 (Base)',
  bull: '乐观情景 (Bull)',
  bear: '保守情景 (Bear)',
};

export const BIZ_STATUS_LABELS: Record<BusinessCaseStatus, { label: string; tone: CommercialPillTone }> = {
  draft: { label: '草稿测算', tone: 'neutral' },
  under_review: { label: '评审中', tone: 'info' },
  baseline_frozen: { label: '基线已冻结', tone: 'ok' },
  superseded: { label: '已被取代', tone: 'warn' },
};

export const DEP_TYPE_LABELS: Record<RoadmapDependencyType, string> = {
  finish_to_start: '完成-开始 (FS)',
  start_to_start: '开始-开始 (SS)',
  cbb_ready: 'CBB 货架就绪',
  cert_ready: '认证/安规就绪',
};

export const RISK_LABELS: Record<RoadmapRiskLevel, { label: string; tone: CommercialPillTone }> = {
  low: { label: '低风险', tone: 'neutral' },
  medium: { label: '中风险', tone: 'info' },
  high: { label: '高风险', tone: 'warn' },
  critical: { label: '红线关键', tone: 'danger' },
};

export const PLR_WINDOW_LABELS: Record<PlrReviewWindow, string> = {
  day_90: '上市 90 天',
  day_180: '上市 180 天',
  day_365: '上市 365 天',
};

export const PLR_VERDICT_LABELS: Record<PlrVerdict, { label: string; tone: CommercialPillTone }> = {
  exceeded: { label: '超额达成', tone: 'ok' },
  on_track: { label: '符合预期', tone: 'info' },
  below_plan: { label: '低于预期', tone: 'warn' },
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
