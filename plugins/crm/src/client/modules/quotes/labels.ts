import type { ChannelStatus, QuoteStatus } from './api';

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: '草稿',
  pending: '审批中',
  approved: '已批准',
  expired: '已失效',
  void: '已作废',
};

export const QUOTE_STATUS_TONES: Record<QuoteStatus, 'neutral' | 'warn' | 'ok' | 'quiet' | 'danger'> = {
  draft: 'neutral',
  pending: 'warn',
  approved: 'ok',
  expired: 'quiet',
  void: 'danger',
};

export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  pending: '待审',
  approved: '已批准',
  rejected: '已驳回',
  expired: '已到期',
};

export const CHANNEL_STATUS_TONES: Record<ChannelStatus, 'warn' | 'ok' | 'danger' | 'quiet'> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
  expired: 'quiet',
};

export const CURRENCY_OPTIONS = [
  { value: 'CNY', label: '人民币 (CNY)' },
  { value: 'USD', label: '美元 (USD)' },
  { value: 'EUR', label: '欧元 (EUR)' },
] as const;

export function formatDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const match = String(iso).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : String(iso);
}

export function defaultExpiryDate(daysAhead = 30): string {
  const date = new Date(Date.now() + daysAhead * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export function toEndOfDayIso(dateInput: string): string {
  const trimmed = dateInput.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T23:59:59.000Z`;
  return trimmed;
}
