import { projectScope } from './project-scope';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { weeklyFields, weeklyMonday, type Weekly } from '../shared/weekly';
import { weeklySchema } from '../shared/weekly-schema';

type Row = Record<string, unknown>;
export const weeklyColumns = weeklyFields.map(f => f.column);
export const weeklyDdl = [
  ...weeklyFields.map(f => `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS ${f.column} ${f.key === 'required' ? 'boolean' : 'text'}`),
  'ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS weekly_synced_at timestamptz',
  `CREATE TABLE IF NOT EXISTS rd_project_weekly_snapshots (
    project_id text NOT NULL, week_start date NOT NULL,
    weekly_completed text, weekly_next_plan text, weekly_risks text, weekly_required boolean,
    captured_at timestamptz NOT NULL,
    PRIMARY KEY (project_id, week_start))`,
];

export function weeklyFromRow(row: Row): Weekly {
  return {
    completed: typeof row.weekly_completed === 'string' ? row.weekly_completed : null,
    nextPlan: typeof row.weekly_next_plan === 'string' ? row.weekly_next_plan : null,
    risks: typeof row.weekly_risks === 'string' ? row.weekly_risks : null,
    required: typeof row.weekly_required === 'boolean' ? row.weekly_required : null,
  };
}

// Field names can be duplicated in the upstream template. Bind only by key.
export const wireFields = z.array(z.object({
  field_key: z.string().min(1).max(128),
  field_value: z.unknown(),
})).max(500);

export function parseWeeklyWire(raw: Row, ctx: z.RefinementCtx) {
  const values: Row = {};
  const entries = [...(raw.fields as z.infer<typeof wireFields> | undefined ?? [])];
  for (const { remote } of weeklyFields) {
    if (raw[remote] !== undefined) entries.push({ field_key: remote, field_value: raw[remote] });
  }
  for (const { field_key, field_value } of entries) {
    const field = weeklyFields.find(f => f.remote === field_key);
    if (!field) continue;
    if (Object.hasOwn(values, field.key) || field_value === undefined) {
      ctx.addIssue({ code: 'custom', message: '周会字段重复或缺值', path: [field_key] });
      return z.NEVER;
    }
    values[field.key] = field_value;
  }
  const parsed = weeklySchema.safeParse(values);
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', message: '周会字段格式错误' });
    return z.NEVER;
  }
  return parsed.data;
}

export function weeklyObservation(weekly?: Partial<Weekly>): Row {
  return Object.fromEntries(weeklyFields.filter(f => weekly?.[f.key] !== undefined)
    .map(f => [f.column, weekly![f.key]]));
}

export async function captureWeekly(db: Database, transaction: unknown, projectId: string, at: Date) {
  await db.sequelize.query(`
    INSERT INTO rd_project_weekly_snapshots AS s
      (project_id, week_start, weekly_completed, weekly_next_plan, weekly_risks, weekly_required, captured_at)
    SELECT work_item_id, $2::date, weekly_completed, weekly_next_plan, weekly_risks, weekly_required, $3
    FROM rd_projects WHERE deleted_at IS NULL AND work_item_id=$1
    ON CONFLICT (project_id, week_start) DO UPDATE SET
      weekly_completed=excluded.weekly_completed, weekly_next_plan=excluded.weekly_next_plan,
      weekly_risks=excluded.weekly_risks, weekly_required=excluded.weekly_required,
      captured_at=excluded.captured_at
    WHERE s.captured_at <= excluded.captured_at AND
      (s.weekly_completed,s.weekly_next_plan,s.weekly_risks,s.weekly_required) IS DISTINCT FROM
      (excluded.weekly_completed,excluded.weekly_next_plan,excluded.weekly_risks,excluded.weekly_required)`,
    { transaction, bind: [projectId, weeklyMonday(at.getTime()), at.toISOString()] });
}

export async function weeklyHistory(db: Database, projectId: string) {
  await projectScope(db)?.requireProject(projectId);
  const [rows] = await db.sequelize.query(`
    SELECT to_char(s.week_start,'YYYY-MM-DD') AS monday, s.weekly_completed, s.weekly_next_plan,
      s.weekly_risks, s.weekly_required
    FROM rd_project_weekly_snapshots s JOIN rd_projects p ON p.work_item_id=s.project_id AND p.deleted_at IS NULL
    WHERE s.project_id=$1 ORDER BY s.week_start DESC LIMIT 52`, { bind: [projectId] });
  return rows.map((row: Row) => ({ weekStart: String(row.monday), ...weeklyFromRow(row) }));
}

export async function weeklyBoardSnapshots(db: Database, weekStart: string, projectIds: string[]) {
  const scope = projectScope(db);
  if (scope) {
    for (const id of projectIds) await scope.requireProject(id);
  }
  const [rows] = await db.sequelize.query(`
    SELECT s.project_id, s.weekly_completed, s.weekly_next_plan, s.weekly_risks, s.weekly_required
    FROM rd_project_weekly_snapshots s JOIN rd_projects p ON p.work_item_id=s.project_id AND p.deleted_at IS NULL
    WHERE s.week_start=$1::date AND s.project_id IN (SELECT jsonb_array_elements_text($2::jsonb))`,
    { bind: [weekStart, JSON.stringify(projectIds)] });
  return rows.map((row: Row) => ({ projectId: String(row.project_id), ...weeklyFromRow(row) }));
}
