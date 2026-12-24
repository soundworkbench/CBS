import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { TableCell, TableRow } from '@soundworkbench/workbench-kit/patterns';
import { personName } from '../../shared/ipd-ops/person';
import { RdSelect } from './RdSelect';

export type ListGroupBy = 'none' | 'productLine' | 'project' | 'owner';
export type WeeklyGroupBy = 'none' | 'productLine' | 'owner';

export interface ListGroup<T> {
  key: string;
  label: string;
  items: T[];
}

export interface OwnerGroupInput {
  userId?: string | null;
  name?: string | null;
  fallbackUserId?: string | null;
  fallbackName?: string | null;
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;
const PAREN_SUFFIX_RE = /\s*(?:\([^)]*\)|\[[^\]]*\]|【[^】]*】)\s*/g;
const EMP_CODE_SUFFIX_RE = /\s*[-–—/]\s*(?:[A-Za-z]{0,4}\d{2,})\s*$/g;
const CJK_INNER_SPACE_RE = /([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu;

function normalizeOwnerUserId(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).normalize('NFKC').replace(ZERO_WIDTH_RE, '').trim();
}

export function cleanOwnerDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value
    .normalize('NFKC')
    .replace(ZERO_WIDTH_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of normalized.split(/[,，、;；]+/)) {
    const cleaned = part
      .replace(PAREN_SUFFIX_RE, ' ')
      .replace(EMP_CODE_SUFFIX_RE, '')
      .replace(/\s+/g, ' ')
      .replace(CJK_INNER_SPACE_RE, '$1')
      .trim();
    const valid = personName(cleaned);
    if (!valid) continue;
    const key = valid.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      names.push(valid);
    }
  }
  return names.join('、');
}

export function groupItemsByOwner<T>(
  items: readonly T[],
  getOwner: (item: T) => OwnerGroupInput,
  fallback = '待分配',
): ListGroup<T>[] {
  const resolved = items.map((item) => {
    const owner = getOwner(item);
    const rawUserId = normalizeOwnerUserId(owner.userId) || normalizeOwnerUserId(owner.fallbackUserId);
    const userIdKey = rawUserId.toLowerCase();
    const displayName = cleanOwnerDisplayName(owner.name) || cleanOwnerDisplayName(owner.fallbackName);
    const nameKey = displayName.toLowerCase();
    return { item, rawUserId, userIdKey, displayName, nameKey };
  });

  const userIdToName = new Map<string, string>();
  const nameToUserIds = new Map<string, Set<string>>();
  for (const entry of resolved) {
    if (entry.userIdKey && entry.displayName) {
      if (!userIdToName.has(entry.userIdKey)) {
        userIdToName.set(entry.userIdKey, entry.displayName);
      }
      let set = nameToUserIds.get(entry.nameKey);
      if (!set) {
        set = new Set<string>();
        nameToUserIds.set(entry.nameKey, set);
      }
      set.add(entry.userIdKey);
    }
  }

  const buckets = new Map<string, { id: string; label: string; items: T[] }>();
  const fallbackItems: T[] = [];

  for (const entry of resolved) {
    if (!entry.userIdKey && !entry.nameKey) {
      fallbackItems.push(entry.item);
      continue;
    }

    let bucketId: string;
    let bucketLabel: string;
    if (entry.userIdKey) {
      bucketId = `uid:${entry.userIdKey}`;
      bucketLabel = userIdToName.get(entry.userIdKey) || entry.rawUserId;
    } else {
      const matchedUids = nameToUserIds.get(entry.nameKey);
      if (matchedUids && matchedUids.size === 1) {
        const [onlyUid] = matchedUids;
        bucketId = `uid:${onlyUid}`;
        bucketLabel = userIdToName.get(onlyUid) || entry.displayName;
      } else {
        bucketId = `name:${entry.nameKey}`;
        bucketLabel = entry.displayName;
      }
    }

    const existing = buckets.get(bucketId);
    if (existing) {
      existing.items.push(entry.item);
    } else {
      buckets.set(bucketId, { id: bucketId, label: bucketLabel, items: [entry.item] });
    }
  }

  const labelCounts = new Map<string, number>();
  for (const bucket of buckets.values()) {
    labelCounts.set(bucket.label, (labelCounts.get(bucket.label) ?? 0) + 1);
  }

  const groups: ListGroup<T>[] = Array.from(buckets.values()).map((bucket) => ({
    key: (labelCounts.get(bucket.label) ?? 0) > 1 ? bucket.id : bucket.label,
    label: bucket.label,
    items: bucket.items,
  }));

  if (fallbackItems.length > 0) {
    groups.push({ key: fallback, label: fallback, items: fallbackItems });
  }
  return groups;
}

export const LIST_GROUP_OPTIONS: ReadonlyArray<{ value: ListGroupBy; label: string }> = [
  { value: 'none', label: '不分组' },
  { value: 'productLine', label: '按产品线' },
  { value: 'project', label: '按项目' },
  { value: 'owner', label: '按负责人' },
];

export const WEEKLY_GROUP_OPTIONS: ReadonlyArray<{ value: WeeklyGroupBy; label: string }> = [
  { value: 'none', label: '不分组' },
  { value: 'productLine', label: '按产品线' },
  { value: 'owner', label: '按负责人' },
];

export function groupItems<T>(
  items: readonly T[],
  getGroupLabel: (item: T) => string | null | undefined,
  fallback = '未分类',
): ListGroup<T>[] {
  const buckets = new Map<string, T[]>();
  const fallbackItems: T[] = [];
  for (const item of items) {
    const raw = getGroupLabel(item)?.trim() ?? '';
    if (!raw) {
      fallbackItems.push(item);
      continue;
    }
    const existing = buckets.get(raw);
    if (existing) {
      existing.push(item);
    } else {
      buckets.set(raw, [item]);
    }
  }
  const groups: ListGroup<T>[] = Array.from(buckets.entries()).map(([label, list]) => ({
    key: label,
    label,
    items: list,
  }));
  if (fallbackItems.length > 0) {
    groups.push({ key: fallback, label: fallback, items: fallbackItems });
  }
  return groups;
}

export function useCollapsedGroups(resetKey?: string) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setCollapsedGroups(new Set());
  }, [resetKey]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return { collapsedGroups, toggleGroup };
}

export function GroupBySelect<T extends string>({
  value,
  onChange,
  options,
  label = '分组',
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  label?: string;
}) {
  return (
    <div
      className="rd-group-select"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
    >
      <span style={{ fontSize: 12, color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}>
        {label}
      </span>
      <RdSelect
        aria-label={label}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        options={options}
        style={{ minWidth: 104 }}
      />
    </div>
  );
}

export function ListGroupHeaderRow({
  colSpan,
  groupKey,
  label,
  count,
  collapsed,
  onToggle,
}: {
  colSpan: number;
  groupKey: string;
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: (key: string) => void;
}) {
  return (
    <TableRow
      data-list-group-header={groupKey}
      data-collapsed={collapsed ? 'true' : 'false'}
      style={{ background: 'var(--muted)' }}
    >
      <TableCell colSpan={colSpan} style={{ padding: '6px 12px' }}>
        <button
          type="button"
          aria-expanded={!collapsed}
          data-group-toggle={groupKey}
          onClick={() => onToggle(groupKey)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            width: '100%',
            border: 0,
            background: 'transparent',
            padding: 0,
            cursor: 'pointer',
            color: 'var(--foreground)',
            fontWeight: 600,
            fontSize: 12.5,
            textAlign: 'left',
          }}
        >
          {collapsed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          <span>{label}</span>
          <span
            data-group-count={count}
            style={{
              fontSize: 11.5,
              fontWeight: 500,
              color: 'var(--muted-foreground)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            ({count})
          </span>
        </button>
      </TableCell>
    </TableRow>
  );
}
