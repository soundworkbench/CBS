import type { ShellPendingItem, ShellPendingSummary, WorkbenchDomain } from './registration';

export const PENDING_TTL_MS = 30_000;

export function pendingScopeKey(userId: string, roles: readonly string[], domains: readonly WorkbenchDomain[]) {
  return JSON.stringify([userId, [...roles].sort(), domains.map(({ id, basePath }) => [id, basePath])]);
}

export interface PendingLikeItem {
  id: string;
  label: string;
  path: string;
  count: number;
  dedupeKey?: string;
  round?: number;
  actionableByUserId?: string;
}

export interface DedupePendingOptions {
  userId?: string;
}

const DELEGATED_MARKER = /(?:delegat|代理|转签|代审|代办)/i;

function isDelegatedEntry(item: PendingLikeItem): boolean {
  return (
    DELEGATED_MARKER.test(item.id) ||
    DELEGATED_MARKER.test(item.label) ||
    DELEGATED_MARKER.test(item.path)
  );
}

function isSingleRoundEntry(item: PendingLikeItem): boolean {
  const key = item.dedupeKey?.trim() ?? '';
  return (
    item.round !== undefined ||
    /:r\d+$/i.test(key) ||
    /(?:^|:)approval:/i.test(key)
  );
}

function canonicalDedupeKey(item: PendingLikeItem): string {
  const explicit = item.dedupeKey?.trim();
  if (explicit) {
    if (item.round !== undefined) {
      const suffix = `:r${item.round}`;
      return explicit.toLowerCase().endsWith(suffix)
        ? `key:${explicit}`
        : `key:${explicit}${suffix}`;
    }
    return `key:${explicit}`;
  }
  const roundPart = item.round !== undefined ? `|r:${item.round}` : '';
  return `id:${item.id}|path:${item.path}${roundPart}`;
}

function entryPriority(item: PendingLikeItem, userId?: string): number {
  let score = 0;
  if (!isDelegatedEntry(item)) score += 4;
  if (userId && item.actionableByUserId === userId) score += 2;
  else if (item.actionableByUserId) score += 1;
  return score;
}

function normalizeItem<T extends PendingLikeItem>(item: T): T {
  const count = isSingleRoundEntry(item) ? 1 : item.count;
  return count === item.count ? item : { ...item, count };
}

/**
 * Deterministic Unified Inbox deduplication:
 * - Rule A: Entries sharing the same approval-round dedupeKey collapse to a single
 *   entry with count 1, preferring direct self-assigned entries over delegated duplicates.
 * - Rule B: Entries with distinct dedupeKey or distinct round (e.g. r2 vs r1) stay
 *   separate and are summed independently.
 * - Rule C: Non-actionable entries (count <= 0, or scoped to a different userId) are omitted.
 */
export function dedupePendingItems<T extends PendingLikeItem>(
  items: readonly T[],
  options: DedupePendingOptions = {},
): T[] {
  const { userId } = options;
  const order: string[] = [];
  const winners = new Map<string, { item: T; priority: number }>();

  for (const raw of items) {
    if (!Number.isSafeInteger(raw.count) || raw.count <= 0) continue;
    if (userId && raw.actionableByUserId && raw.actionableByUserId !== userId) continue;

    const item = normalizeItem(raw);
    const key = canonicalDedupeKey(item);
    const priority = entryPriority(item, userId);
    const existing = winners.get(key);
    if (!existing) {
      order.push(key);
      winners.set(key, { item, priority });
    } else if (priority > existing.priority) {
      winners.set(key, { item, priority });
    }
  }

  return order.map((key) => winners.get(key)!.item);
}

export function summarizePendingItems(
  items: readonly PendingLikeItem[],
  options: DedupePendingOptions = {},
): ShellPendingSummary {
  const deduped = dedupePendingItems(items, options);
  const normalized: ShellPendingItem[] = deduped.map((item) => ({
    id: item.id,
    label: item.label,
    path: item.path,
    count: item.count,
    ...(item.dedupeKey !== undefined ? { dedupeKey: item.dedupeKey } : {}),
    ...(item.round !== undefined ? { round: item.round } : {}),
    ...(item.actionableByUserId !== undefined ? { actionableByUserId: item.actionableByUserId } : {}),
  }));
  return {
    count: normalized.reduce((sum, item) => sum + item.count, 0),
    items: normalized,
  };
}
