import type React from 'react';
import type { StatusPillProps } from '@soundworkbench/workbench-kit/patterns';
import type { InsightRecPriority, InsightRecStatus } from '../../shared/insight-actions/index';

export const BORDER_SUBTLE = '1px solid var(--border)';
export const SURFACE_BASE = 'var(--card)';
export const SURFACE_MUTED = 'var(--muted)';
export const BRAND_PRIMARY = 'var(--primary)';
export const TEXT_PRIMARY = 'var(--foreground)';
export const TEXT_SECONDARY = 'var(--foreground)';
export const TEXT_MUTED = 'var(--muted-foreground)';

export const INPUT_COMPACT_STYLE: React.CSSProperties = {
  boxSizing: 'border-box',
  borderRadius: 6,
  border: BORDER_SUBTLE,
  padding: '5px 10px',
  fontSize: 12.5,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontFamily: 'inherit',
};

export const REC_CARD_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 8,
  backgroundColor: SURFACE_BASE,
  padding: '14px 16px',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

export function getPriorityPillTone(
  priority: InsightRecPriority,
): NonNullable<StatusPillProps['tone']> {
  if (priority === 'P0') return 'danger';
  if (priority === 'P1') return 'warn';
  return 'neutral';
}

export function getStatusPillTone(
  status: InsightRecStatus,
): NonNullable<StatusPillProps['tone']> {
  switch (status) {
    case 'adopted':
      return 'ok';
    case 'snoozed':
      return 'warn';
    case 'dismissed':
      return 'neutral';
    default:
      return 'info';
  }
}
