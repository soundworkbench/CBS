import { AsyncLocalStorage } from 'node:async_hooks';
import type { ActionHandler } from '@nocobase/server';
import type { Database } from '@nocobase/database';
import {
  digest, fingerprint, identifier, PROJECT_FIELDS, TASK_FIELDS, validateEnvelope, writebackRoute,
  type Editor, type Entity, type Fields, type Row, type WritebackRoute,
} from './contract';

// The optional MCP endpoint calls domain services directly without an HTTP action actor.
const mcp = new AsyncLocalStorage<boolean>();
export function tagMcpAction(handler: ActionHandler): ActionHandler {
  return (ctx, next) => mcp.run(true, () => handler(ctx, () => mcp.run(false, next)));
}
export const channelOf = (actor: Editor) => mcp.getStore() ? 'mcp' : actor.sourceChannel ?? 'workbench';

export const enabledRoute = () => process.env.MEEGLE_WRITEBACK_ENABLED === 'true' ? writebackRoute() : undefined;

export type Edit = {
  kind: 'project' | 'task' | 'create_subtask';
  row: Row;
  patch: Row;
  parentExternalId?: string | null;
};

function envelope({ kind, row, patch, parentExternalId }: Edit, actor: Editor, route: WritebackRoute) {
  if (!['project', 'task', 'create_subtask'].includes(kind)) throw new Error('INVALID_WRITEBACK_OPERATION');
  const create = kind === 'create_subtask';
  const isProject = kind === 'project';
  if (isProject && (row.source !== 'meegle' || row.data_source !== 'live')) return;
  if (!isProject && !create && (row.source_system !== 'meegle' || !row.external_work_item_id ||
      !['04', '12'].includes(row.external_item_type) ||
      (patch.project_id !== undefined && patch.project_id !== row.project_id))) return;
  const entity: Entity = isProject ? 'project' : create || row.external_item_type === '12' ? 'subtask' : 'task';
  const projectId = isProject ? row.work_item_id : row.project_id;
  if (!projectId || /^NAT-/i.test(projectId)) return;
  const fields = isProject ? PROJECT_FIELDS : TASK_FIELDS;
  const keys = fields.filter(k => patch[k] !== undefined && (create || (row[k] ?? null) !== patch[k]));
  if (!keys.length) return;

  const localId = String(isProject ? row.work_item_id : row.id);
  const after: Fields = Object.fromEntries(keys.map(k => [k, patch[k]]));
  const before: Fields = create ? {} : Object.fromEntries(keys.map(k => [k, row[k] ?? null]));
  const externalId = isProject ? projectId : create ? null : row.external_work_item_id;
  const event = {
    space_key: route.space, entity_type: entity, meegle_type_key: route.types[entity],
    local_id: localId, external_id: externalId, project_id: projectId,
    parent_external_id: parentExternalId ?? null, local_version: patch.lock_version,
    operation: create ? 'create_subtask' : 'update',
    changed_fields_json: keys, before_json: before, after_json: after,
    actor_user_id: identifier.parse(actor.userId), source_channel: channelOf(actor),
    echo_fingerprint: fingerprint(after),
    idempotency_key: digest([route.space, entity, localId, externalId, kind, patch.lock_version]),
  };
  validateEnvelope(event);
  return event;
}

// One bound INSERT for the whole successful batch. SHARE serializes enable/disable with commit.
export async function enqueueEdits(db: Database, transaction: unknown, actor: Editor, edits: Edit[]) {
  const route = enabledRoute();
  if (!route || edits.length === 0) return;
  if (!transaction) throw new Error('WRITEBACK_REQUIRES_TRANSACTION');
  const events = edits.map(edit => envelope(edit, actor, route)).filter(Boolean);
  if (!events.length) return;
  await db.sequelize.query(`
    WITH gate AS (SELECT id FROM rd_meegle_writeback_config WHERE id=1 AND enabled FOR SHARE)
    INSERT INTO rd_meegle_writeback_outbox
      (space_key,entity_type,meegle_type_key,local_id,external_id,project_id,parent_external_id,
       local_version,operation,changed_fields_json,before_json,after_json,actor_user_id,
       source_channel,echo_fingerprint,idempotency_key)
    SELECT e.space_key,e.entity_type,e.meegle_type_key,e.local_id,e.external_id,e.project_id,
      e.parent_external_id,e.local_version,e.operation,e.changed_fields_json,e.before_json,e.after_json,
      e.actor_user_id,e.source_channel,e.echo_fingerprint,e.idempotency_key
    FROM gate CROSS JOIN jsonb_populate_recordset(NULL::rd_meegle_writeback_outbox,$1::jsonb) e
    JOIN rd_projects p ON p.work_item_id=e.project_id AND p.source='meegle' AND p.data_source='live'
    WHERE e.operation='update' OR EXISTS (
      SELECT 1 FROM rd_ipd_tasks t WHERE t.source_system='meegle' AND t.external_item_type='04'
        AND t.project_id=e.project_id AND t.external_work_item_id=e.parent_external_id)
    ON CONFLICT (idempotency_key) DO NOTHING`, { transaction, bind: [JSON.stringify(events)] });
}
