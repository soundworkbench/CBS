import type { CategoryTreeNode } from '@soundworkbench/workbench-kit';
import type { StatusPillProps } from '@soundworkbench/workbench-kit/patterns';
import type {
  ChannelStatus,
  QuoteProduct,
  QuoteRecord,
  QuoteStatus,
} from './types';

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: '草稿',
  pending: '审批中',
  approved: '已批准',
  expired: '已失效',
  void: '已作废',
};

export const QUOTE_STATUS_TONES: Record<QuoteStatus, NonNullable<StatusPillProps['tone']>> = {
  draft: 'neutral',
  pending: 'warn',
  approved: 'ok',
  expired: 'quiet',
  void: 'danger',
};

export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  expired: '已到期',
};

export const CHANNEL_STATUS_TONES: Record<ChannelStatus, NonNullable<StatusPillProps['tone']>> = {
  pending: 'warn',
  approved: 'ok',
  rejected: 'danger',
  expired: 'quiet',
};

export const CURRENCY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'CNY', label: '人民币 (CNY)' },
  { value: 'USD', label: '美元 (USD)' },
  { value: 'EUR', label: '欧元 (EUR)' },
  { value: 'JPY', label: '日元 (JPY)' },
];

export const TAX_MODE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'exclusive', label: '不含税单价' },
  { value: 'inclusive', label: '含税单价' },
];

export function formatShortDate(iso?: string | null): string {
  if (!iso) return '';
  const trimmed = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const parsed = new Date(trimmed);
  if (!Number.isFinite(parsed.getTime())) return trimmed;
  return parsed.toISOString().slice(0, 10);
}

export function defaultExpiryDate(daysAhead = 30): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

export function toIsoExpiry(dateText: string): string {
  const trimmed = dateText.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59.000Z`;
  }
  return trimmed;
}

export interface GroupedQuoteRow extends QuoteRecord {
  versionCount: number;
  isLatestVersion: boolean;
}

export function groupQuotesByNumber(rows: readonly QuoteRecord[]): GroupedQuoteRow[] {
  const buckets = new Map<string, QuoteRecord[]>();
  for (const row of rows) {
    const list = buckets.get(row.quoteNo) ?? [];
    list.push(row);
    buckets.set(row.quoteNo, list);
  }
  const result: GroupedQuoteRow[] = [];
  for (const group of buckets.values()) {
    const sorted = [...group].sort((a, b) => b.versionNo - a.versionNo);
    const total = sorted.length;
    sorted.forEach((item, index) => {
      result.push({
        ...item,
        versionCount: total,
        isLatestVersion: index === 0,
      });
    });
  }
  return result;
}

export function buildProductTree(products: readonly QuoteProduct[]): CategoryTreeNode[] {
  const byLine = new Map<string, Map<string, number>>();
  for (const item of products) {
    const categories = byLine.get(item.line) ?? new Map<string, number>();
    categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
    byLine.set(item.line, categories);
  }
  const nodes: CategoryTreeNode[] = [];
  for (const [line, categories] of byLine.entries()) {
    let lineCount = 0;
    const children: CategoryTreeNode[] = [];
    for (const [category, count] of categories.entries()) {
      lineCount += count;
      children.push({
        id: `cat:${line}:${category}`,
        label: category,
        count,
      });
    }
    nodes.push({
      id: `line:${line}`,
      label: line,
      count: lineCount,
      children,
    });
  }
  return nodes;
}

export function parseTreeSelection(selectedId: string | null): { line?: string; category?: string } {
  if (!selectedId || selectedId === 'all') return {};
  if (selectedId.startsWith('line:')) {
    return { line: selectedId.slice(5) };
  }
  if (selectedId.startsWith('cat:')) {
    const rest = selectedId.slice(4);
    const sep = rest.indexOf(':');
    if (sep > 0) {
      return { line: rest.slice(0, sep), category: rest.slice(sep + 1) };
    }
  }
  return {};
}
