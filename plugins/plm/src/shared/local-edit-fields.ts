import { weeklyFields } from './weekly';
/**
 * Shared helpers for tracking locally edited database columns on externally synced
 * (`source === 'meegle'` / `source_system === 'meegle'`) projects and tasks so
 * inbound incremental or full syncs perform deterministic field-level merges
 * without overwriting local workbench edits.
 */

export const RD_PROJECT_EDITABLE_COLUMNS = [
  ...weeklyFields.map(field => field.column),
  'name',
  'stage',
  'status',
  'line_name',
  'planned_release_date',
  'pvt_date',
  'lpdt_role_code',
  'project_members',
  'is_key_project',
  'project_category',
  'grade',
  'planning_product_code',
] as const;

export type RdProjectEditableColumn = (typeof RD_PROJECT_EDITABLE_COLUMNS)[number];

export const RD_TASK_EDITABLE_COLUMNS = [
  'parent_task_id',
  'project_id',
  'phase',
  'title',
  'description',
  'progress',
  'task_type',
  'priority',
  'status',
  'owner_role',
  'assignee_name',
  'assignee_department_name',
  'planned_start',
  'planned_end',
  'actual_end',
  'estimated_hours',
  'logged_hours',
  'assignee_user_id',
  'requirement_id',
] as const;

export type RdTaskEditableColumn = (typeof RD_TASK_EDITABLE_COLUMNS)[number];

/**
 * Safely parses `local_edited_fields` from PostgreSQL JSONB arrays, stringified JSON
 * (SQLite / mock DBs), iterables, or null/undefined into a normalized Set of snake_case column names.
 */
export function parseLocalEditedFields(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;

  let items: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return out;
    try {
      items = JSON.parse(trimmed);
    } catch {
      return out;
    }
  }

  if (items instanceof Set) {
    for (const entry of items) {
      if (typeof entry === 'string' && entry.trim()) out.add(entry.trim());
    }
    return out;
  }

  if (Array.isArray(items)) {
    for (const entry of items) {
      if (typeof entry === 'string' && entry.trim()) out.add(entry.trim());
    }
  }
  return out;
}

/**
 * Unions newly locally-edited column names with existing `local_edited_fields`
 * and returns a deterministically sorted deduplicated string array.
 */
export function mergeLocalEditedFields(
  existingRaw: unknown,
  newlyEdited: Iterable<string>,
): string[] {
  const merged = parseLocalEditedFields(existingRaw);
  for (const field of newlyEdited) {
    const clean = typeof field === 'string' ? field.trim() : '';
    if (clean) merged.add(clean);
  }
  return Array.from(merged).sort();
}

/**
 * Diffs updated snake_case columns against an existing DB row and returns
 * `{ local_edited_fields, local_edited_at, local_edited_by }` when any tracked column changed.
 */
export function buildLocalEditTrackingPatch(
  existingRow: Record<string, unknown>,
  updates: Record<string, unknown>,
  trackedColumns: readonly string[],
  actorId: string,
  nowMs: number,
): Record<string, unknown> {
  const changed: string[] = [];
  for (const col of trackedColumns) {
    if (!(col in updates)) continue;
    const prevVal = existingRow[col] === undefined ? null : existingRow[col];
    const nextVal = updates[col] === undefined ? null : updates[col];
    if (nextVal === prevVal) continue;
    if (
      typeof nextVal === 'number' &&
      typeof prevVal === 'string' &&
      prevVal.trim() !== '' &&
      Number(prevVal) === nextVal
    ) {
      continue;
    }
    changed.push(col);
  }
  if (changed.length === 0) return {};
  return {
    local_edited_fields: mergeLocalEditedFields(existingRow.local_edited_fields, changed),
    local_edited_at: new Date(nowMs),
    local_edited_by: actorId || 'workbench',
  };
}
