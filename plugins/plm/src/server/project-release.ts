import { nodeAttributes, unarchivedNodes } from './workflow-node-query';
import { projectScope } from './project-scope';
import type { Database } from '@nocobase/database';
import { parseLocalEditedFields } from '../shared/local-edit-fields';
import { parseJsonObject, toPlainRow } from './ipd/ipd-error';

type Row = Record<string, unknown>;
export interface ReleaseSchedule {
  rel: string | null;
  od: number;
  left: number | null;
}

const shanghai = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function shanghaiDay(ms: number) {
  return shanghai.format(ms);
}

function calendarDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(date)) return null;
  const day = date.slice(0, 10);
  const ms = Date.parse(day);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day) return null;
  if (date === day) return day;
  const instant = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(date) ? date : date + '+08:00');
  return Number.isFinite(instant) ? shanghaiDay(instant) : null;
}

const closed = /^(?:done|archived|finished|completed|closed|released|published|cancell?ed|已完成|已结项|已发布|已取消)$/i;
function schedule(row: Row, rel: string | null, today: string): ReleaseSchedule {
  if (!rel) return { rel, od: 0, left: null };
  const remaining = (Date.parse(rel) - Date.parse(today)) / 86400000;
  const raw = parseJsonObject<{ project?: { fin?: unknown; category?: string }; projectCategory?: string }>(row.raw_json);
  const category = String(row.project_category ?? raw?.project?.category ?? raw?.projectCategory ?? '').trim();
  const finished = closed.test(String(row.status).trim()) || closed.test(String(row.stage).trim())
    || closed.test(category)
    || ['1', 'true'].includes(String(raw?.project?.fin));
  return { rel, od: !finished && remaining < 0 ? -remaining : 0, left: remaining < 0 ? null : remaining };
}

function reviewRank(name: string, phase: string, code: string, gate: boolean) {
  if (code === '6.15' || /^(?:6\.15\s*)?(?:发布评审|发布决策评审|推广立项(?:\s*[（(]发布决策评审[）)])?)$/.test(name)) return 3;
  if (/^(?:(?:MP|GA|DCP3|ADCP|TR6)[ ·/-]*)*(?:产品|量产|上市)?发布评审(?:[（(](?:GA|MP|DCP3|ADCP)[）)])?$/i.test(name)) return 2;
  if (!gate || !/^(?:发布(?:阶段)?|量产发布|上市发布|release|GA)$/i.test(phase)) return 0;
  return /(?:^|[^A-Z0-9])(?:GA|MP|DCP3|ADCP)(?:$|[^A-Z0-9])/i.test(code + ' ' + name)
    || /^(?:发布|发布阶段评审|评审|量产评审|上市评审)$/.test(name) ? 1 : 0;
}

// Synced project/roadmap rel and od are historical upstream summaries, not local overrides.
export function manualReleaseDay(row: Row) {
  const local = row.source === 'native' || row.data_source === 'native' || row.data_source === 'seed'
    || parseLocalEditedFields(row.local_edited_fields).has('planned_release_date');
  return local ? calendarDay(row.planned_release_date) : null;
}

export async function projectSchedules(db: Database, projects: Row[], nodes?: unknown[], now = Date.now()) {
  const today = shanghaiDay(now);
  const result = new Map<string, ReleaseSchedule>();
  const pending = new Map<string, Row>();
  for (const row of projects) {
    const id = String(row.work_item_id);
    const stored = manualReleaseDay(row);
    // Bundled snapshots own their schedule, including an explicitly unscheduled project.
    if (stored || row.data_source === 'seed') result.set(id, schedule(row, stored, today));
    else pending.set(id, row);
  }
  if (!pending.size) return result;

  const ids = [...pending.keys()];
  const releaseNodes = (projectIds: string[], archived: boolean) => {
    const where = archived ? { archived: true } : unarchivedNodes(db);
    // Only possible release reviews with a date are useful for the historical fallback.
    if (archived && db.sequelize?.literal && db.sequelize.getDialect?.() === 'postgres') {
      Object.assign(where, { [Symbol.for('and')]: db.sequelize.literal(`
        (planned_end IS NOT NULL OR raw_json->>'ef' IS NOT NULL)
        AND (node_type = 'gate' OR lane_key = 'gate' OR raw_json->>'g' = '1'
          OR node_key = 'node_6_15' OR raw_json->>'archivedOriginalNodeKey' = 'node_6_15'
          OR raw_json->>'k' = 'node_6_15' OR btrim(code) = '6.15' OR btrim(raw_json->>'t') = '6.15'
          OR name LIKE '%发布%' OR raw_json->>'n' LIKE '%发布%')`) });
    }
    return db.getCollection('rd_workflow_nodes')?.model.findAll({
      where: { project_work_item_id: projectIds, ...where }, order: [['id', 'ASC']], raw: true,
      attributes: nodeAttributes(db, ['project_work_item_id', 'node_key', 'name', 'stage_label', 'stage_key',
        'code', 'node_type', 'lane_key', 'planned_end', 'is_tailored_out', 'archived'],
        ['archivedOriginalNodeKey', 'k', 'n', 'st', 't', 'g', 'ef']),
    }) ?? [];
  };
  const [workflow, tasks] = await Promise.all([
    nodes ?? releaseNodes(ids, false),
    db.getCollection('rd_ipd_tasks')?.model.findAll({
      where: { project_id: ids, source_system: 'meegle' }, order: [['id', 'ASC']], raw: true,
      attributes: ['project_id', 'title', 'phase', 'task_type', 'planned_end', 'status'],
    }) ?? [],
  ]);
  // A valid current review always wins, even over a more specific archived match.
  type Candidate = { rank: number; date: string };
  const current = new Map<string, Candidate>();
  const history = new Map<string, Candidate>();
  function consider(best: Map<string, Candidate>, id: string, rank: number, value: unknown) {
    if (!pending.has(id) || rank <= (best.get(id)?.rank ?? 0)) return;
    const date = calendarDay(value);
    if (date) best.set(id, { rank, date });
  }
  function considerNode(node: unknown) {
    const row = toPlainRow(node);
    if (row.is_tailored_out) return;
    const raw = parseJsonObject<Row>(row.raw_json);
    const key = raw?.archivedOriginalNodeKey || row.node_key || raw?.k;
    const rank = reviewRank(String(row.name || raw?.n || '').trim(),
      String(row.stage_label || row.stage_key || raw?.st || '').trim(),
      key === 'node_6_15' ? '6.15' : String(row.code || raw?.t || '').trim(),
      row.node_type === 'gate' || row.lane_key === 'gate' || raw?.g === 1);
    consider(row.archived === true ? history : current, String(row.project_work_item_id), rank, row.planned_end ?? raw?.ef);
  }
  workflow.forEach(considerNode);
  for (const task of tasks) {
    const row = toPlainRow(task);
    if (row.status === 'cancelled') continue;
    const rank = reviewRank(String(row.title).trim(), String(row.phase).trim(), '', row.task_type === 'milestone_sub');
    consider(current, String(row.project_id), rank, row.planned_end);
  }
  const missing = ids.filter(id => !current.has(id) && !history.has(id));
  // In-memory snapshots already supply the complete node set. Only SQL-backed
  // models with the archive column have excluded history from the active read.
  if (missing.length && !projectScope(db) && db.getCollection('rd_workflow_nodes')?.model.rawAttributes?.archived) {
    (await releaseNodes(missing, true)).forEach(considerNode);
  }
  for (const [id, row] of pending) {
    const review = current.get(id) ?? history.get(id);
    result.set(id, schedule(row, review?.date ?? null, today));
  }
  return result;
}
