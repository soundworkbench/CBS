import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { weeklyMonday } from '../../shared/weekly';
import { PRE_RESEARCH_FLOW_TEMPLATE_KEY, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY, stageTemplateKey } from '../../shared/projectStages';
import { runtimeSettings } from '../admin-config/runtime';
import { parseJsonArray, parseJsonObject } from '../ipd/ipd-error';
import { mapProjectRow } from '../ipd/ipd-mappers';
import { readPlatformLines } from '../platform-lines';
import { forProjectViewer, projectScope, type ProjectViewer } from '../project-scope';
import { canPlmAction } from '../rbac-policy';
import { isClosedStatus, linkTables } from './entity-links';
import { IpdOpsServiceError, toPlain } from './errors';
import { temporarilyClosed } from './issue-list';
import { label, type Row } from './rd-dashboard-common';

export const lineCode = z.string().trim().min(1).max(64);
export const projectId = z.string().trim().min(1).max(80);
export const entity = {
  entityType: z.enum(['task', 'issue', 'risk', 'requirement', 'review']),
  entityId: z.union([z.int().positive(), z.string().regex(/^[1-9]\d{0,15}$/).refine(v => Number.isSafeInteger(Number(v)))]),
  projectId,
};
export const tables = { ...linkTables, requirement: 'rd_ipd_requirements', review: 'rd_workflow_nodes' };
export type Kind = keyof typeof tables;
export type StandupViewer = ProjectViewer & { role?: string; sourceChannel?: 'workbench' | 'mcp' };

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new IpdOpsServiceError('INVALID_INPUT', 400, '早会参数无效，请检查字段和取值');
  return result.data;
}

export function scoped(source: Database, viewer: StandupViewer, action: 'ipd.read' | 'ipd.write' | 'mcp.governance') {
  if (!viewer.userId?.trim() || !canPlmAction(action, viewer.roles)) {
    throw new IpdOpsServiceError('STANDUP_FORBIDDEN', 403, '当前身份无权执行此早会操作');
  }
  return projectScope(source) ? source : forProjectViewer(source, viewer);
}

export async function standupLines(db: Database) {
  const lines = await readPlatformLines(db);
  return lines.length ? lines : (await runtimeSettings(db)).product_line.filter(o => o.enabled)
    .map(o => ({ code: o.option_code, label: o.label }));
}

export type Lines = Awaited<ReturnType<typeof standupLines>>;

export async function readRows(db: Database, table: string, fields: string, where: Row, transaction?: unknown): Promise<Row[]> {
  const model = db.getCollection(table)!.model;
  const attributes = fields.split(' ').filter(k => !model.rawAttributes || Object.hasOwn(model.rawAttributes, k));
  const rows = await model.findAll({ raw: true, attributes, where, transaction });
  return rows.map(toPlain).filter((row: Row) => !row.deleted_at && !row.archived);
}

export async function lineProjects(db: Database, lines: Lines, code?: string, transaction?: unknown) {
  const lookup = (v: string) => lines.find(l => l.code === v) ?? lines.find(l => l.label === v);
  const selected = code ? lookup(code) : lines[0];
  if (!selected) throw new IpdOpsServiceError('INVALID_LINE', 400, '请选择已启用的产品线');
  const rows = await readRows(db, 'rd_projects', 'work_item_id name line_name product_line stage status project_category ' +
    'source template_key template_name lock_version raw_json lpdt_role_code deleted_at', { deleted_at: null }, transaction);
  const projects = new Map<string, Row>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    const snapshot = parseJsonObject<Row>(row.raw_json)?.project;
    const name = String(row.product_line || row.line_name || snapshot?.ln || '').trim();
    const line = lookup(name) ?? lookup(name.split('-')[0].trim());
    const id = label(row.work_item_id);
    if (!id || !line) continue;
    counts.set(line.code, (counts.get(line.code) ?? 0) + 1);
    if (line.code === selected.code) projects.set(id, row);
  }
  return { lineCode: selected.code, projects, productLines: lines.map(l => ({ ...l, projectCount: counts.get(l.code) ?? 0 })) };
}

export async function settingsRow(db: Database, code: string, transaction?: unknown) {
  const [rows] = await db.sequelize.query(
    'SELECT * FROM rd_standup_line_settings WHERE line_code=$1' + (transaction ? ' FOR UPDATE' : ''),
    { bind: [code], transaction });
  return (rows[0] ?? {}) as Row;
}

export function lineScope(projects: Map<string, Row>, settings: Row, now: number) {
  const visible = (value: unknown) => parseJsonArray<string>(value).filter(id => projects.has(id));
  const pinned = new Set(visible(settings.pinned_project_ids_json));
  const excluded = new Set(visible(settings.excluded_project_ids_json));
  const managed = new Map<string, Row>();
  const candidates = Array.from(projects, ([projectId, row]) => {
    const project = mapProjectRow(row);
    const key = stageTemplateKey({ templateKey: project.templateKey, tpl: project.templateName });
    const active = project.status === 'open' && ['进行中', 'in_progress'].includes(project.projectCategory ?? '')
      && key !== PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY && key !== PRE_RESEARCH_FLOW_TEMPLATE_KEY;
    const managedStatus = excluded.has(projectId) ? 'excluded' : pinned.has(projectId) ? 'pinned' : active ? 'default' : 'unmanaged';
    if (managedStatus === 'default' || managedStatus === 'pinned') managed.set(projectId, row);
    return { projectId, projectName: label(row.name), managedStatus };
  });
  const weekStart = weeklyMonday(now);
  return {
    managed, candidates, settings: {
      weekStart, focusItems: settings.week_start === weekStart ? parseJsonArray<string>(settings.focus_items_json).map(label) : [],
      pinnedProjectIds: [...pinned], excludedProjectIds: [...excluded], lockVersion: Number(settings.lock_version ?? 0),
    },
  };
}

export function closed(kind: Kind, row: Row) {
  if (kind === 'review') return ['skipped', 'done', 'finished', 'completed', 'not_applicable'].includes(row.status);
  if (kind === 'requirement') return row.status === '已发布';
  return isClosedStatus(kind, row.status) || (kind === 'issue' && temporarilyClosed(row));
}

export function itemProject(kind: Kind, row: Row) {
  return String(kind === 'review' ? row.project_work_item_id : row.project_id);
}

export function isItem(kind: Kind, row: Row) {
  return row.id != null && !row.deleted_at && !row.archived &&
    (kind !== 'review' || (row.node_type === 'gate' && !row.is_tailored_out));
}

export async function relatedRows(db: Database, projects: Map<string, Row>, transaction?: unknown) {
  const ids = [...projects.keys()];
  const nodes = new Map<string, Row[]>();
  const items = new Map<string, { kind: Kind; row: Row }[]>();
  if (!ids.length) return { nodes, items };
  const groups = await Promise.all((Object.keys(tables) as Kind[]).map(async kind => {
    const review = kind === 'review';
    const fields = review
      ? 'project_work_item_id node_key name note node_type stage_key stage_label code lane_key progress_done delay_days raw_json is_tailored_out archived'
      : 'project_id title priority severity risk_level due_date assignee_name assignee_user_id assignee_department_name ' +
        'source_type custom_fields external_record_id follow_up_names';
    const rows = await readRows(db, tables[kind], 'id status lock_version owner_user_id owner_name owner_department_name planned_end planned_start actual_end deleted_at ' +
      fields, { [review ? 'project_work_item_id' : 'project_id']: ids }, transaction);
    return { kind, rows };
  }));
  for (const { kind, rows } of groups) for (const row of rows) {
    const id = itemProject(kind, row);
    if (!projects.has(id)) continue;
    if (kind === 'review') {
      if (!nodes.has(id)) nodes.set(id, []);
      nodes.get(id)!.push(row);
    }
    if (!isItem(kind, row)) continue;
    if (!items.has(id)) items.set(id, []);
    items.get(id)!.push({ kind, row });
  }
  return { nodes, items };
}

export async function readMarks(db: Database, ids: string[], transaction?: unknown) {
  const marks = new Map<string, Row>();
  if (!ids.length) return marks;
  const [rows] = await db.sequelize.query(`SELECT entity_type, entity_id, project_id, is_must_talk, passed_day
    FROM rd_standup_item_marks WHERE project_id IN (SELECT jsonb_array_elements_text($1::jsonb))`
    + (transaction ? ' ORDER BY id FOR UPDATE' : ''), { bind: [JSON.stringify(ids)], transaction });
  for (const row of rows) marks.set(row.entity_type + ':' + row.entity_id, row);
  return marks;
}
