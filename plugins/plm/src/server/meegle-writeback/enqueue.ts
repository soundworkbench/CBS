import { AsyncLocalStorage } from 'node:async_hooks';
import type { ActionHandler } from '@nocobase/server';
import type { Database } from '@nocobase/database';
import { inItemScope, isWorkItem, itemScope } from './work-items';
import {
  digest, fingerprint, identifier, localFields, typeKey, validateEnvelope, writebackRoute,
  type Editor, type Entity, type Fields, type Row, type WritebackRoute,
} from './contract';

// The optional MCP endpoint calls domain services directly without an HTTP action actor.
const mcp = new AsyncLocalStorage<boolean>();
export function runInMcpChannel<T>(run: () => T): T {
  return mcp.run(true, run);
}

export function tagMcpAction(handler: ActionHandler): ActionHandler {
  return (ctx, next) => runInMcpChannel(() => handler(ctx, () => mcp.run(false, next)));
}
export const channelOf = (actor: Editor) => mcp.getStore() ? 'mcp' : actor.sourceChannel ?? 'workbench';

export const weeklyWritebackEnabled = () => process.env.RD_MEEGLE_WRITEBACK_WEEKLY_ENABLED === 'true';
// Only an unset list permits every project. An empty configured list denies all.
export function nodeWritebackProjects(): string[] | null {
  if (process.env.RD_MEEGLE_WRITEBACK_NODE_ENABLED !== 'true') return [];
  const ids = process.env.RD_MEEGLE_WRITEBACK_NODE_PROJECT_IDS;
  return ids === undefined ? null : ids.split(',').map(id => id.trim()).filter(Boolean);
}

export const enabledRoute = () => process.env.MEEGLE_WRITEBACK_ENABLED === 'true' ? writebackRoute() : undefined;

export async function activeRoute(db: Database, transaction: unknown) {
  const route = enabledRoute();
  if (!route) return;
  if (!transaction) throw new Error('WRITEBACK_REQUIRES_TRANSACTION');
  const [rows] = await db.sequelize.query(
    'SELECT id FROM rd_meegle_writeback_config WHERE id=1 AND enabled FOR SHARE', { transaction });
  return rows.length ? route : undefined;
}

export type Edit = {
  kind: 'node' | 'project' | 'task' | 'create_subtask';
  row: Row;
  patch: Row;
  parentExternalId?: string | null;
};

function envelope({ kind, row, patch, parentExternalId }: Edit, actor: Editor, route: WritebackRoute) {
  if (!['node', 'project', 'task', 'create_subtask'].includes(kind)) throw new Error('INVALID_WRITEBACK_OPERATION');
  const create = kind === 'create_subtask';
  if (create && !route.relationKey) return;
  const isProject = kind === 'project';
  const isNode = kind === 'node';
  if (isNode && row.source !== 'meegle') return;
  if (isProject && (row.source !== 'meegle' || row.data_source !== 'live')) return;
  if (!isNode && !isProject && !create && (row.source_system !== 'meegle' || !row.external_work_item_id ||
      !['04', '12'].includes(row.external_item_type) ||
      (patch.project_id !== undefined && patch.project_id !== row.project_id))) return;
  const entity: Entity = isNode ? 'node' : isProject ? 'project' : create || row.external_item_type === '12' ? 'subtask' : 'task';
  const projectId = isNode ? row.project_work_item_id : isProject ? row.work_item_id : row.project_id;
  if (!projectId || /^NAT-/i.test(projectId)) return;
  const changed = (k: string) => patch[k] !== undefined && (create || (row[k] ?? null) !== patch[k]);
  // Snapshot the whole schedule here, including an unchanged endpoint from a partial bulk edit.
  const schedule = (isNode || entity === 'task') && (changed('planned_start') || changed('planned_end'));
  // Keep v2 name edits independent of local-only weekly changes in the same patch.
  const allowed = isProject && !weeklyWritebackEnabled() ? ['name'] : localFields[entity];
  const keys = allowed.filter(k => changed(k) ||
    (schedule && (k === 'planned_start' || k === 'planned_end')));
  if (!keys.length) return;

  const localId = String(isProject ? row.work_item_id : row.id);
  const after: Fields = Object.fromEntries(keys.map(k => [k, patch[k] === undefined ? row[k] ?? null : patch[k]]));
  const before: Fields = create ? {} : Object.fromEntries(keys.map(k => [k, row[k] ?? null]));
  const externalId = isNode ? row.node_key : isProject ? projectId : create ? null : row.external_work_item_id;
  const event = {
    space_key: route.space, entity_type: entity, meegle_type_key: typeKey(route, entity),
    local_id: localId, external_id: externalId, project_id: projectId,
    parent_external_id: isNode ? projectId : parentExternalId ?? null, local_version: patch.lock_version,
    operation: isNode ? 'update_node' : create ? 'create_subtask' : 'update',
    changed_fields_json: keys, before_json: before, after_json: after,
    actor_user_id: identifier.parse(actor.userId), source_channel: channelOf(actor),
    echo_fingerprint: fingerprint(after),
    idempotency_key: digest([route.space, entity, localId, externalId, kind, patch.lock_version]),
  };
  validateEnvelope(event, route);
  return event;
}

// One bound INSERT for the whole successful batch. SHARE serializes enable/disable with commit.
export async function enqueueEdits(db: Database, transaction: unknown, actor: Editor, edits: Edit[]) {
  const projects = nodeWritebackProjects();
  const eligible = edits.filter(edit => edit.kind !== 'node' || projects === null ||
    projects.includes(edit.row.project_work_item_id));
  if (!eligible.length) return;
  const route = await activeRoute(db, transaction);
  if (!route) return;
  const events = eligible.map(edit => envelope(edit, actor, route)).filter(Boolean);
  await insertEvents(db, transaction, events);
}

export async function insertEvents(db: Database, transaction: unknown, events: (Row | undefined)[]) {
  if (!events.length) return;
  for (const event of events) {
    if (event && isWorkItem(event.entity_type) &&
        !inItemScope(itemScope(), event.entity_type, event.project_id, event.external_id)) {
      throw new Error('WRITEBACK_OUT_OF_SCOPE');
    }
  }
  await db.sequelize.query(`
    INSERT INTO rd_meegle_writeback_outbox
      (space_key,entity_type,meegle_type_key,local_id,external_id,project_id,parent_external_id,
       local_version,operation,changed_fields_json,before_json,after_json,actor_user_id,
       source_channel,echo_fingerprint,idempotency_key)
    SELECT e.space_key,e.entity_type,e.meegle_type_key,e.local_id,e.external_id,e.project_id,
      e.parent_external_id,e.local_version,e.operation,e.changed_fields_json,e.before_json,e.after_json,
      e.actor_user_id,e.source_channel,e.echo_fingerprint,e.idempotency_key
    FROM jsonb_populate_recordset(NULL::rd_meegle_writeback_outbox,$1::jsonb) e
    JOIN rd_projects p ON p.work_item_id=e.project_id AND p.source='meegle' AND p.data_source='live' AND p.deleted_at IS NULL
    WHERE e.operation IN ('update','create','update_node') OR EXISTS (
      SELECT 1 FROM rd_ipd_tasks t WHERE t.deleted_at IS NULL AND t.source_system='meegle' AND t.external_item_type='04'
        AND t.project_id=e.project_id AND t.external_work_item_id=e.parent_external_id)
    ON CONFLICT (idempotency_key) DO NOTHING`, { transaction, bind: [JSON.stringify(events)] });
}
