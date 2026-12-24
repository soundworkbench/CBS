import type { IpdTaskRecord, IpdTaskStatus } from './types';

export const IPD_TASK_SORT_MODES = ['recent', 'due_asc', 'updated_desc', 'created_desc'] as const;
export type IpdTaskSortMode = (typeof IPD_TASK_SORT_MODES)[number];

export const IPD_TASK_SORT_LABELS: Record<IpdTaskSortMode, string> = {
  recent: '近期优先（默认）',
  due_asc: '截止时间最近',
  updated_desc: '最新更新',
  created_desc: '最新创建',
};

export const IPD_TASK_SORT_OPTIONS: ReadonlyArray<{ value: IpdTaskSortMode; label: string }> =
  IPD_TASK_SORT_MODES.map((value) => ({ value, label: IPD_TASK_SORT_LABELS[value] }));

export function isIpdTaskSortMode(value: unknown): value is IpdTaskSortMode {
  return typeof value === 'string' && (IPD_TASK_SORT_MODES as readonly string[]).includes(value);
}

export function isTaskClosedStatus(status: IpdTaskStatus | string): boolean {
  return status === 'done' || status === 'cancelled';
}

function parseIsoDayMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const day = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function parseTimestampMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

/** Whole calendar days past plannedEnd on the Beijing (UTC+8) calendar. */
export function computeTaskOverdueDays(
  status: IpdTaskStatus | string,
  plannedEnd: string | null | undefined,
  nowMs = Date.now(),
): number {
  if (isTaskClosedStatus(status)) return 0;
  const dueMs = parseIsoDayMs(plannedEnd);
  if (dueMs === null) return 0;
  const todayStr = new Date(nowMs + 8 * 3_600_000).toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  return Math.max(0, Math.round((todayMs - dueMs) / 86_400_000));
}

function compareRecencyTieBreak(a: IpdTaskRecord, b: IpdTaskRecord): number {
  const updDiff = parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt);
  if (updDiff !== 0) return updDiff;
  return parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
}

export function compareIpdTasks(
  a: IpdTaskRecord,
  b: IpdTaskRecord,
  mode: IpdTaskSortMode = 'recent',
): number {
  if (mode === 'updated_desc') {
    return compareRecencyTieBreak(a, b);
  }
  if (mode === 'created_desc') {
    const crtDiff = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (crtDiff !== 0) return crtDiff;
    return parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt);
  }
  if (mode === 'due_asc') {
    const aDue = parseIsoDayMs(a.plannedEnd);
    const bDue = parseIsoDayMs(b.plannedEnd);
    if (aDue !== null && bDue !== null && aDue !== bDue) return aDue - bDue;
    if (aDue !== null && bDue === null) return -1;
    if (aDue === null && bDue !== null) return 1;
    return compareRecencyTieBreak(a, b);
  }

  // Default: 'recent' (近期优先)
  // Tier 0: unfinished tasks with plannedEnd (overdue and soonest due date first)
  // Tier 1: unfinished tasks without plannedEnd (most recently updated/created first)
  // Tier 2: completed/cancelled tasks sunk to bottom (most recently updated/created first)
  const aClosed = isTaskClosedStatus(a.status);
  const bClosed = isTaskClosedStatus(b.status);
  const aDue = aClosed ? null : parseIsoDayMs(a.plannedEnd);
  const bDue = bClosed ? null : parseIsoDayMs(b.plannedEnd);
  const aTier = aClosed ? 2 : aDue !== null ? 0 : 1;
  const bTier = bClosed ? 2 : bDue !== null ? 0 : 1;
  if (aTier !== bTier) return aTier - bTier;
  if (aTier === 0 && aDue !== null && bDue !== null && aDue !== bDue) {
    return aDue - bDue;
  }
  return compareRecencyTieBreak(a, b);
}

export function sortIpdTasks<T extends IpdTaskRecord>(
  tasks: readonly T[],
  mode: IpdTaskSortMode = 'recent',
): T[] {
  return [...tasks].sort((a, b) => compareIpdTasks(a, b, mode));
}
