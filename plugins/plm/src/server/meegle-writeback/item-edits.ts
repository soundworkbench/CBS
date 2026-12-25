import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import { mergeLocalEditedFields, parseLocalEditedFields } from '../../shared/local-edit-fields';
import { IpdOpsServiceError, isAdminRoles, toPlain } from '../ipd-ops/errors';
import { digest, fingerprint, identifier, validateEnvelope, type Editor, type Row, type WritebackRoute } from './contract';
import { activeRoute, channelOf, enabledRoute, insertEvents } from './enqueue';
import { inItemScope, issueKind, itemColumns, itemForCode, itemScope, workItems, type WorkItem } from './work-items';

type Family = 'issue' | 'risk' | 'requirement' | 'timesheet';
function kindFor(family: Family, row: Row) {
  return family === 'issue' ? issueKind(row.source_type) : family;
}
function readOnly(): never {
  throw new IpdOpsServiceError('MEEGLE_RECORD_READONLY', 409, '该飞书工作项或字段未开放回写');
}

function scopedItem(kind: WorkItem, row: Row, patch?: Row) {
  const scope = itemScope();
  if (!inItemScope(scope, kind, row.project_id, row.external_work_item_id)) return;
  if (patch && patch.project_id !== undefined &&
      !inItemScope(scope, kind, patch.project_id, row.external_work_item_id)) return;
  // A local project assignment cannot establish the upstream project's identity.
  if (['risk', 'issue', 'defect'].includes(kind) && (parseLocalEditedFields(row.local_edited_fields).has('project_id') ||
      (patch?.project_id !== undefined && patch.project_id !== row.project_id))) return;
  return enabledRoute()?.items[kind];
}

// Local assignments never enter the outbound field map. Keep the pair protected even for null -> null IDs.
const ownerFields = ['owner_name', 'owner_user_id'];
const ownerColumns = [...ownerFields, 'owner_department_name'];
function localAssignment(family: Family, row: Row, patch: Row) {
  return (family === 'risk' || (family === 'issue' && row.source_type !== 'customer_complaint'))
    && Object.hasOwn(patch, 'owner_name') && Object.hasOwn(patch, 'owner_user_id');
}

function localIssueProject(family: Family, row: Row, patch: Row) {
  return family === 'issue' && row.source_type !== 'customer_complaint' &&
    patch.project_id !== undefined && patch.project_id !== row.project_id;
}

// These columns exist only in the workbench. They have no outbound mapping.
const workbenchColumns = ['due_date', 'doc_links', 'attachment_ids'];
function workbenchEdits(family: Family, row: Row, patch: Row) {
  return family === 'issue' && row.source_type !== 'customer_complaint'
    ? workbenchColumns.filter(key => Object.hasOwn(patch, key)) : [];
}

function localOnly(family: Family, row: Row, patch: Row) {
  const owner = localAssignment(family, row, patch);
  const project = localIssueProject(family, row, patch);
  const extra = workbenchEdits(family, row, patch);
  return (owner || project || extra.length > 0) && Object.keys(patch).every(key => (owner && ownerColumns.includes(key))
    || (project && key === 'project_id')
    // A form may resend its unchanged upstream fields along with these columns.
    || (extra.length > 0 && (extra.includes(key) || (row[key] ?? '') === (patch[key] ?? '')))
    || ['lock_version', 'updated_at', 'local_edited_fields', 'local_edited_by', 'local_edited_at'].includes(key));
}

export function trackItem(family: Family, row: Row, patch: Row, actor: Editor) {
  if (row.source_system !== 'meegle') return;
  const local = localAssignment(family, row, patch);
  const moving = localIssueProject(family, row, patch);
  const extra = workbenchEdits(family, row, patch);
  if (local || moving || extra.length) {
    const columns = [...(local ? ownerFields : []), ...(moving ? ['project_id'] : []), ...extra];
    Object.assign(patch, {
      local_edited_fields: mergeLocalEditedFields(row.local_edited_fields, columns),
      local_edited_at: new Date(), local_edited_by: actor.userId ?? 'workbench',
    });
    if (localOnly(family, row, patch)) return;
  }
  const kind = kindFor(family, row);
  if (!kind || row.external_item_type !== workItems[kind].code || !row.external_work_item_id) readOnly();
  const config = scopedItem(kind, row, patch);
  if (!config) readOnly();
  if (family !== 'timesheet') {
    for (const [column, value] of Object.entries(patch)) {
      if (local && ownerColumns.includes(column)) continue;
      if (extra.includes(column) || ((local || extra.length) && column.startsWith('local_edited_'))) continue;
      if (family === 'issue' && kind !== 'complaint' && column === 'root_cause') continue;
      if (itemColumns[kind].includes(column) || ['updated_at', 'lock_version'].includes(column)) continue;
      if (column === 'parent_req_id' && row[column] != null && Number(row[column]) === value) continue;
      if ((row[column] ?? '') !== (value ?? '')) readOnly();
    }
  }
  const keys = changedKeys(kind, row, patch);
  if (!keys.length) return;
  const shape: Record<string, { safeParse(value: unknown): { success: boolean } }> = workItems[kind].schema.shape;
  for (const key of keys) {
    const value = patch[key];
    if (!Object.hasOwn(config.fields, key) || !shape[key].safeParse(value).success ||
        (typeof value === 'string' && !value.trim()) ||
        (config.options[key] && !config.options[key].includes(value))) readOnly();
  }
  Object.assign(patch, {
    local_edited_fields: mergeLocalEditedFields(patch.local_edited_fields ?? row.local_edited_fields, keys),
    local_edited_at: new Date(), local_edited_by: actor.userId ?? 'workbench',
  });
}

function value(record: Row, key: string) {
  if (key === 'hours') return Number(record[key]);
  if (key === 'mitigation_plan') return record[key] ?? '';
  return record[key];
}
function changedKeys(kind: keyof typeof workItems, row: Row, next: Row) {
  return itemColumns[kind].filter(key => next[key] !== undefined && value(next, key) !== value(row, key));
}

// A stopped route may still have a dispatched create awaiting its receipt.
export async function guardNativeCreate(db: Database, transaction: unknown, family: Family | 'task', id: string) {
  if (family === 'requirement' || db.sequelize?.getDialect?.() !== 'postgres') return;
  const kinds = family === 'task' ? ['subtask'] : family === 'issue' ? ['issue', 'defect', 'complaint'] : [family];
  const [pending] = await db.sequelize.query(`SELECT id FROM rd_meegle_writeback_outbox
    WHERE operation IN ('create','create_subtask') AND entity_type=ANY($1::text[]) AND local_id=$2
      AND (status IN ('pending','failed','claimed') OR (status='cancelled' AND claim_token IS NOT NULL))`,
  { transaction, bind: [kinds, id] });
  if (pending.length) throw new IpdOpsServiceError('WRITEBACK_PENDING', 409, '正在创建飞书工作项，请稍后刷新');
}

function capabilities(config: WritebackRoute['items'][string]) {
  return { writebackEnabled: true, writebackFields: Object.keys(config.fields), writebackOptions: config.options };
}

// The list hint is advisory. Every mutation checks both switches and the persisted binding in its transaction.
export async function markWritable(db: Database, records: Array<{
  externalItemType?: string | null; externalWorkItemId?: string | null; projectId: string | null;
  sourceSystem?: string; sourceType?: string; writebackEnabled?: boolean;
}>) {
  const route = enabledRoute();
  if (!route) return;
  const scope = itemScope();
  const eligible = records.filter(record => {
    const kind = itemForCode(record.externalItemType ?? '');
    return kind && route.types[kind] && inItemScope(scope, kind, record.projectId, record.externalWorkItemId)
      && (!record.sourceType || issueKind(record.sourceType) === kind)
      && record.sourceSystem === 'meegle' && record.externalWorkItemId && record.projectId;
  });
  if (!eligible.length) return;
  const [projects] = await db.sequelize.query(`SELECT work_item_id FROM rd_projects
    WHERE source='meegle' AND data_source='live' AND deleted_at IS NULL AND work_item_id=ANY($1::text[])
    AND EXISTS(SELECT 1 FROM rd_meegle_writeback_config WHERE id=1 AND enabled)`,
  { bind: [eligible.map(record => record.projectId)] });
  const live = new Set(projects.map((row: Row) => row.work_item_id));
  for (const record of eligible) {
    const kind = itemForCode(record.externalItemType!);
    if (kind && live.has(record.projectId)) Object.assign(record, capabilities(route.items[kind]));
    else record.writebackEnabled = false;
  }
}

export async function issueCreateOptions(db: Database, projectId: string) {
  const route = enabledRoute();
  const scope = itemScope();
  const kinds = (['issue', 'defect'] as const).filter(kind =>
    route?.items[kind]?.create && inItemScope(scope, kind, projectId));
  if (!route || !kinds.length || /^NAT-/i.test(projectId)) return;
  const [active] = await db.sequelize.query(`SELECT id FROM rd_meegle_writeback_config WHERE id=1 AND enabled
    AND ($1::text='' OR EXISTS (SELECT 1 FROM rd_projects WHERE work_item_id=$1
      AND source='meegle' AND data_source='live' AND deleted_at IS NULL))`, { bind: [projectId] });
  if (active.length) return Object.fromEntries(kinds.map(kind => [workItems[kind].source, route.items[kind].options]));
}

// Risk edits are always protected locally. Project only verified changes into the transaction.
export async function enqueueRiskUpdate(db: Database, transaction: unknown, actor: Editor, row: Row, patch: Row) {
  if (row.source_system !== 'meegle' || row.external_item_type !== '03' || !row.external_work_item_id) return;
  const config = scopedItem('risk', row, patch);
  if (!config) return;
  const keys = changedKeys('risk', row, patch).filter(key => Object.hasOwn(config.fields, key)
    && typeof patch[key] === 'string' && patch[key].trim()
    && (!config.options[key] || config.options[key].includes(patch[key])));
  if (!keys.length) return;
  const outbound = Object.fromEntries(keys.map(key => [key, patch[key]]));
  return enqueueItem(db, transaction, actor, 'risk', row, { ...outbound, lock_version: patch.lock_version });
}

export async function enqueueItem(db: Database, transaction: unknown, actor: Editor, family: Family,
  row: Row, patch?: Row) {
  const create = !patch;
  const kind = kindFor(family, row);
  const synced = row.source_system === 'meegle';
  if (synced && patch && localOnly(family, row, patch)) return;
  const localId = String(row.id);
  if (!create && !synced) {
    await guardNativeCreate(db, transaction, family, localId);
    return;
  }
  const config = kind && scopedItem(kind, row, patch);
  if (!kind || !config || (create && !config.create)) {
    if (synced) readOnly();
    return;
  }
  const route = await activeRoute(db, transaction);
  if (!route) {
    if (synced && kind !== 'risk') readOnly();
    return;
  }
  const projectId = patch?.project_id ?? row.project_id;
  const [projects] = await db.sequelize.query(`SELECT work_item_id FROM rd_projects
    WHERE work_item_id=ANY($1::text[]) AND source='meegle' AND data_source='live' AND deleted_at IS NULL FOR SHARE`,
  { transaction, bind: [[row.project_id, projectId]] });
  const live = new Set(projects.map((p: Row) => p.work_item_id));
  if (!live.has(projectId) || !live.has(row.project_id) || /^NAT-/i.test(projectId)) {
    if (synced && kind !== 'risk') readOnly();
    return;
  }
  if (create ? synced || row.external_work_item_id || kind === 'requirement'
    : row.external_item_type !== workItems[kind].code || !row.external_work_item_id) readOnly();

  const userId = identifier.parse(actor.userId);
  const memberships = await db.getCollection('rolesUsers')?.model.findAll({ where: { userId }, transaction });
  const roles = (memberships ?? []).map((entry: unknown) => String(toPlain(entry).roleName));
  if (!canPlmAction('ipd.write', roles) ||
      (family === 'timesheet' && String(row.submitted_by_user_id) !== userId && !isAdminRoles(roles))) {
    throw new IpdOpsServiceError('FORBIDDEN_WRITE_ROLE', 403, '当前成员无权回写该工作项');
  }
  const next = patch ?? row;
  const keys = create
    ? itemColumns[kind].filter(key => next[key] != null && String(next[key]).trim())
    : changedKeys(kind, row, next);
  const hint = synced ? capabilities(route.items[kind]) : undefined;
  if (!keys.length) return hint;
  if (family === 'timesheet' && !create && keys.includes('project_id')) {
    const [pending] = await db.sequelize.query(`SELECT id FROM rd_meegle_writeback_outbox
      WHERE entity_type='timesheet' AND local_id=$1 AND status IN ('pending','failed','claimed')`,
    { transaction, bind: [localId] });
    if (pending.length) throw new IpdOpsServiceError('WRITEBACK_PENDING', 409, '请等待当前回写完成后再变更项目');
  }
  const snapshot = (record: Row) => Object.fromEntries(keys.map(key => [key, value(record, key)]));
  const after = snapshot(next);
  const event = {
    space_key: route.space, entity_type: kind, meegle_type_key: route.types[kind],
    local_id: localId, external_id: create ? null : row.external_work_item_id, project_id: projectId,
    parent_external_id: null, local_version: next.lock_version, operation: create ? 'create' : 'update',
    changed_fields_json: keys, before_json: create ? {} : snapshot(row), after_json: after,
    actor_user_id: userId, source_channel: channelOf(actor), echo_fingerprint: fingerprint(after),
    idempotency_key: digest([route.space, kind, localId, row.external_work_item_id, next.lock_version]),
  };
  validateEnvelope(event, route);
  await insertEvents(db, transaction, [event]);
  return hint;
}
