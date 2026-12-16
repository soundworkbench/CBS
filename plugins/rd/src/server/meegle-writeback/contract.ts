import { createHash } from 'node:crypto';
import { z } from 'zod';
import { IPD_TASK_PRIORITIES, IPD_TASK_STATUSES } from '../../shared/ipd-ops/types';
import { scanZeroPiiStrict } from '../pii-guard';

export const MEEGLE_WRITEBACK_CONTRACT_VERSION = "2026-12-path-a-v1";

// Only these validated keys may be used as PostgreSQL trigger arguments.
const routeKey = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const routeSchema = z.object({
  space: routeKey,
  types: z.object({ project: routeKey, task: routeKey, subtask: routeKey })
    .refine(types => new Set(Object.values(types)).size === 3),
});
export type WritebackRoute = z.infer<typeof routeSchema>;
export type Entity = keyof WritebackRoute['types'];

export function writebackRoute(): WritebackRoute | undefined {
  const route = routeSchema.safeParse({
    space: process.env.RD_MEEGLE_WRITEBACK_SPACE_KEY,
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
  stage: z.string().min(1).max(60),
  status: z.enum(['open', 'done', 'archived']),
  planned_release_date: date,
  pvt_date: date,
  lpdt_role_code: z.string().max(80).nullable(),
}).strict().partial();
const task = z.object({
  title: z.string().min(1).max(240),
  status: z.enum(IPD_TASK_STATUSES),
  priority: z.enum(IPD_TASK_PRIORITIES),
  owner_role: z.string().max(80),
  planned_start: date,
  planned_end: date,
  actual_end: date,
}).strict().partial();
export const PROJECT_FIELDS = Object.keys(project.shape);
export const TASK_FIELDS = Object.keys(task.shape);

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function fingerprint(fields: Fields): string {
  return digest(Object.keys(fields).sort().map(key => [key, fields[key]]));
}

export function validateEnvelope(row: Row): void {
  const { entity_type: entity, operation, changed_fields_json: keys, after_json: after } = row;
  const create = operation === 'create_subtask';
  const schema = entity === 'project' ? project : task;
  const allowed = entity === 'project' ? PROJECT_FIELDS : TASK_FIELDS;
  const route = writebackRoute();
  if (!route || row.space_key !== route.space || !Object.hasOwn(route.types, entity) ||
      row.meegle_type_key !== route.types[entity as Entity] ||
      !identifier.safeParse(row.local_id).success || !identifier.safeParse(row.project_id).success ||
      /^NAT-/i.test(row.project_id) ||
      (entity === 'project' && (row.local_id !== row.project_id || row.external_id !== row.project_id)) ||
      (create ? entity !== 'subtask' || row.external_id !== null ||
        !identifier.safeParse(row.parent_external_id).success || !after?.title
        : operation !== 'update' || !identifier.safeParse(row.external_id).success) ||
      !Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length ||
      !schema.safeParse(after).success || keys.length !== Object.keys(after).length ||
      keys.some(k => !allowed.includes(k) || !Object.hasOwn(after, k)) ||
      !z.record(z.string().max(240).nullable()).safeParse(row.before_json).success ||
      Object.keys(row.before_json).some(k => !keys.includes(k)) ||
      scanZeroPiiStrict([after, row.before_json]).length ||
      row.echo_fingerprint !== fingerprint(after)) {
    throw new Error('INVALID_WRITEBACK_ENVELOPE');
  }
}
