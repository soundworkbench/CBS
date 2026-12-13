import type React from 'react';
import type {
  FeishuApprovalCardStatus,
  UnifiedDefectSeverity,
  UnifiedDefectStatus,
} from '../../shared/defect-feishu/index';

export const SEVERITY_DOT_COLOR: Record<UnifiedDefectSeverity, string> = {
  S0: 'var(--cs-danger-fg)',
  S1: 'var(--cs-warning-fg)',
  S2: 'var(--primary)',
  S3: 'var(--muted-foreground)',
};

export const DEFECT_STATUS_BADGE: Record<
  UnifiedDefectStatus,
  { bg: string; color: string; border: string }
> = {
  open: { bg: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)', border: 'var(--border)' },
  analyzing: { bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)', border: 'var(--border)' },
  fixing: { bg: 'var(--accent)', color: 'var(--primary)', border: 'var(--border)' },
  verifying: { bg: 'var(--accent)', color: 'var(--primary)', border: 'var(--border)' },
  closed: { bg: 'var(--cs-success-bg)', color: 'var(--cs-success-fg)', border: 'var(--border)' },
};

export const CARD_STATUS_BADGE: Record<
  FeishuApprovalCardStatus,
  { bg: string; color: string; border: string }
> = {
  pending: { bg: 'var(--accent)', color: 'var(--primary)', border: 'var(--border)' },
  approved: { bg: 'var(--cs-success-bg)', color: 'var(--cs-success-fg)', border: 'var(--border)' },
  rejected: { bg: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)', border: 'var(--border)' },
  expired: { bg: 'var(--muted)', color: 'var(--muted-foreground)', border: 'var(--border)' },
  cancelled: { bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)', border: 'var(--border)' },
};

export const CARD_BOX: React.CSSProperties = {
  background: 'var(--card)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: 16,
};

export const KPI_BOX: React.CSSProperties = {
  background: 'var(--muted)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: '10px 12px',
};

export const INPUT_STYLE: React.CSSProperties = {
  height: 32,
  borderRadius: 6,
  border: '1px solid var(--border)',
  padding: '0 10px',
  fontSize: 13,
  color: 'var(--foreground)',
  background: 'var(--card)',
};

export const BTN_SECONDARY: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 28,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--border)',
  background: 'var(--card)',
  color: 'var(--foreground)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_PRIMARY: React.CSSProperties = {
  ...BTN_SECONDARY,
  border: '1px solid var(--primary)',
  background: 'var(--primary)',
  color: 'var(--primary-foreground)',
};

export const TH_CELL: React.CSSProperties = {
  padding: '10px 12px',
  fontWeight: 600,
  color: 'var(--foreground)',
};

export const TD_CELL: React.CSSProperties = {
  padding: '10px 12px',
  verticalAlign: 'top',
};

export const ERROR_BANNER: React.CSSProperties = {
  padding: '10px 14px',
  borderRadius: 8,
  background: 'var(--cs-danger-bg)',
  border: '1px solid var(--border)',
  color: 'var(--cs-danger-fg)',
  fontSize: 13,
};

export const SUCCESS_BANNER: React.CSSProperties = {
  padding: '10px 14px',
  borderRadius: 8,
  background: 'var(--cs-success-bg)',
  border: '1px solid var(--border)',
  color: 'var(--cs-success-fg)',
  fontSize: 13,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
};
