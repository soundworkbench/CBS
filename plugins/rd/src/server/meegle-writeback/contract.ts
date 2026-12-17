import { isNodeSpace } from './node-space';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { MEEGLE_TASK_PRIORITIES } from '../../shared/ipd-ops/wave2a';
import { IPD_TASK_PRIORITIES } from '../../shared/ipd-ops/types';
import { scanZeroPiiStrict } from '../pii-guard';

export const MEEGLE_WRITEBACK_CONTRACT_VERSION = "2026-12-path-a-v2";

// Only these validated keys may be used as PostgreSQL trigger arguments.
const routeKey = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const fieldKey = routeKey.refine(key => !['__proto__', 'constructor', 'prototype', 'name'].includes(key));
const mapping = z.object({
  priority: fieldKey,
  date: fieldKey,
  options: z.record(routeKey),
}).refine(({ priority, date, options }) =>
  priority !== date && new Set(Object.values(options)).size === Object.keys(options).length);

function taskMapping(entity: 'TASK' | 'SUBTASK') {
  const prefix = `RD_MEEGLE_WRITEBACK_${entity}_`;
  const date = entity === 'TASK' ? 'schedule' : 'planned_end';
  const priorities = entity === 'TASK' ? MEEGLE_TASK_PRIORITIES : IPD_TASK_PRIORITIES;
  return {
    priority: process.env[prefix + 'PRIORITY_FIELD_KEY'] ?? 'priority',
    date: process.env[prefix + date.toUpperCase() + '_FIELD_KEY'] ?? date,
    options: Object.fromEntries(priorities.map(p => [p, process.env[prefix + 'PRIORITY_' + p + '_KEY'] ?? p])),
  };
}

const routeSchema = z.object({
  space: routeKey,
  task: mapping,
  subtask: mapping,
  relationKey: routeKey.optional(),
  types: z.object({ project: routeKey, task: routeKey, subtask: routeKey })
    .refine(types => new Set(Object.values(types)).size === 3),
});
export type WritebackRoute = z.infer<typeof routeSchema>;
export type Entity = keyof WritebackRoute['types'] | 'node';
export const typeKey = (route: WritebackRoute, entity: Entity) =>
  route.types[entity === 'node' ? 'project' : entity];

export function writebackRoute(): WritebackRoute | undefined {
  const route = routeSchema.safeParse({
    space: process.env.RD_MEEGLE_WRITEBACK_SPACE_KEY,
    task: taskMapping('TASK'),
    subtask: taskMapping('SUBTASK'),
    relationKey: process.env.RD_MEEGLE_WRITEBACK_SUBTASK_RELATION_KEY,
    types: {
      project: process.env.RD_MEEGLE_WRITEBACK_PROJECT_TYPE_KEY,
      task: process.env.RD_MEEGLE_WRITEBACK_TASK_TYPE_KEY,
      subtask: process.env.RD_MEEGLE_WRITEBACK_SUBTASK_TYPE_KEY,
    },
  });
  return route.success ? route.data : undefined;
}

export type Fields = Record<string, string | null>;
export type Row = Record<string, any>;
export type Editor = { userId?: string | null; sourceChannel?: 'workbench' | 'mcp' };
export const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
  .refine(value => !scanZeroPiiStrict(value).length);
const date = z.string().date().nullable();
const project = z.object({
  name: z.string().min(2).max(160),
}).strict().partial();
const title = z.string().min(1).max(240);
const task = z.object({
  title,
  priority: z.enum(MEEGLE_TASK_PRIORITIES),
  planned_start: date,
  planned_end: date,
}).strict().partial();
const subtask = z.object({
  title,
  priority: z.enum(IPD_TASK_PRIORITIES),
  planned_end: date,
}).strict().partial();
export const nodeFields = z.object({
  planned_start: date,
  planned_end: date,
  status: z.enum(['not_started', 'doing', 'finished']),
  note: z.string().max(500),
}).strict().partial();
const schemas = { project, task, subtask, node: nodeFields };
export const localFields = {
  project: Object.keys(project.shape),
  node: Object.keys(nodeFields.shape),
  task: Object.keys(task.shape),
  subtask: Object.keys(subtask.shape),
};

// Only project the local snapshots at dispatch. Echoes and audit use the original column values.
function remoteFields(route: WritebackRoute, entity: Entity, values: Fields) {
  if (entity === 'project') return values;
  if (entity === 'node') {
    return {
      ...('planned_start' in values && { schedule: { start_time: values.planned_start, end_time: values.planned_end } }),
      ...('status' in values && { status: values.status, is_completed: values.status === 'finished' }),
      ...('note' in values && { remark: values.note }),
    };
  }
  const { priority, date, options } = route[entity];
  const fields: Record<string, unknown> = {};
  if ('title' in values) fields.name = values.title;
  if ('priority' in values) {
    const value = values.priority;
    fields[priority] = value && Object.hasOwn(options, value) ? options[value] : value;
  }
  if ('planned_end' in values) {
    fields[date] = entity === 'task'
      ? { start_time: values.planned_start, end_time: values.planned_end }
      : values.planned_end;
  }
  return fields;
}

export function dispatchFields(row: Row, route: WritebackRoute) {
  const entity: Entity = row.entity_type;
  const after = remoteFields(route, entity, row.after_json);
  return {
    type_key: typeKey(route, entity),
    ...(entity === 'node' && { work_item_id: row.project_id, node_id: row.external_id }),
    changed_fields_json: Object.keys(after),
    before_json: remoteFields(route, entity, row.before_json),
    after_json: after,
    ...(row.operation === 'create_subtask' && { relation_key: route.relationKey, relation_type: 1 }),
  };
}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function fingerprint(fields: Fields): string {
  return digest(Object.keys(fields).sort().map(key => [key, fields[key]]));
}

export function validateEnvelope(row: Row, route = writebackRoute()): void {
  const { entity_type: entity, operation, changed_fields_json: keys, after_json: after } = row;
  const create = operation === 'create_subtask';
  const schema = schemas[entity as Entity];
  const allowed = localFields[entity as Entity];
  if (!route || row.space_key !== route.space || !Object.hasOwn(schemas, entity) ||
      row.meegle_type_key !== typeKey(route, entity) ||
      (entity === 'node' && (!isNodeSpace(route.space) || row.parent_external_id !== row.project_id ||
        !/^[1-9]\d*$/.test(row.local_id) || !Number.isSafeInteger(row.local_version) ||
        row.local_version < 2 || Object.keys(row.before_json ?? {}).length !== keys?.length)) ||
      !identifier.safeParse(row.local_id).success || !identifier.safeParse(row.project_id).success ||
      /^NAT-/i.test(row.project_id) ||
      (entity === 'project' && (row.local_id !== row.project_id || row.external_id !== row.project_id)) ||
      (create ? entity !== 'subtask' || !route.relationKey || row.external_id !== null ||
        !identifier.safeParse(row.parent_external_id).success || !after?.title
        : operation !== (entity === 'node' ? 'update_node' : 'update') || !identifier.safeParse(row.external_id).success) ||
      !Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length ||
      !schema.safeParse(after).success || keys.length !== Object.keys(after).length ||
      ((entity === 'task' || entity === 'node') && (keys.includes('planned_start') !== keys.includes('planned_end') ||
        (after.planned_start && after.planned_end && after.planned_start > after.planned_end))) ||
      keys.some(k => !allowed.includes(k) || !Object.hasOwn(after, k)) ||
      !z.record(z.string().max(entity === 'node' ? 500 : 240).nullable()).safeParse(row.before_json).success ||
      Object.keys(row.before_json).some(k => !keys.includes(k)) ||
      scanZeroPiiStrict([after, row.before_json]).length ||
      row.echo_fingerprint !== fingerprint(after)) {
    throw new Error('INVALID_WRITEBACK_ENVELOPE');
  }
}
