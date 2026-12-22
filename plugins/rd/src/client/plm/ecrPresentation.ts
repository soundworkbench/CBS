import type React from 'react';
import type { StatusPillProps } from '@soundworkbench/workbench-kit';
import type { PlmEcrStatus } from '../../shared/plm/index.js';

export const ECR_STATUS_META: Record<
  PlmEcrStatus,
  { label: string; badgeClass: string; tone: StatusPillProps['tone'] }
> = {
  draft: { label: '草稿', badgeClass: 'cs-badge', tone: 'neutral' },
  in_review: { label: '会签评审中', badgeClass: 'cs-badge cs-badge--warning', tone: 'warn' },
  approved_pending_notify: { label: '评审通过待通告', badgeClass: 'cs-badge cs-badge--info', tone: 'info' },
  notified_archived: { label: '已通告归档', badgeClass: 'cs-badge cs-badge--success', tone: 'ok' },
  evaluating: { label: '影响评估中', badgeClass: 'cs-badge cs-badge--warning', tone: 'warn' },
  approved: { label: '评估通过', badgeClass: 'cs-badge cs-badge--info', tone: 'info' },
  converted: { label: '已转 ECN', badgeClass: 'cs-badge cs-badge--success', tone: 'ok' },
  rejected: { label: '不予变更', badgeClass: 'cs-badge cs-badge--danger', tone: 'danger' },
};

export const CARD_BOX_STYLE: React.CSSProperties = {
  border: '1px solid var(--sw-border)',
  borderRadius: 10,
  background: 'var(--sw-surface)',
  padding: 16,
};
