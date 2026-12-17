import type { Database } from '@nocobase/database';
import { buildLocalEditTrackingPatch } from '../../shared/local-edit-fields';
import { IpdOpsServiceError, isAdminRoles, toPlain } from '../ipd-ops/errors';
import { digest, fingerprint, identifier, validateEnvelope, type Editor, type Row } from './contract';
import { activeRoute, channelOf, enabledRoute, insertEvents } from './enqueue';
import { issueKind, itemColumns, itemForCode, workItems } from './work-items';

type Family = 'issue' | 'risk' | 'requirement' | 'timesheet';
function kindFor(family: Family, row: Row) {
  return family === 'issue' ? issueKind(row.source_type) : family;
}
function readOnly(): never {
  throw new IpdOpsServiceError('MEEGLE_RECORD_READONLY', 409, '该飞书工作项或字段未开放回写');
}

export function trackItem(family: Family, row: Row, patch: Row, actor: Editor) {
  if (row.source_system !== 'meegle') return;
  const kind = kindFor(family, row);
  if (!kind || row.external_item_type !== workItems[kind].code || !row.external_work_item_id) readOnly();
  if (family !== 'timesheet') {
    for (const [column, value] of Object.entries(patch)) {
      if (family === 'issue' && column === 'root_cause') continue;
      if (itemColumns[kind].includes(column) || ['updated_at', 'lock_version'].includes(column)) continue;
      if (column === 'parent_req_id' && row[column] != null && Number(row[column]) === value) continue;
      if ((row[column] ?? '') !== (value ?? '')) readOnly();
    }
  }
  const tracked = family === 'issue' ? [...itemColumns[kind], 'root_cause'] : itemColumns[kind];
  Object.assign(patch, buildLocalEditTrackingPatch(row, patch, tracked, actor.userId ?? '', Date.now()));
}

// The list hint is advisory. Every mutation checks both switches and the persisted binding in its transaction.
export async function markWritable(db: Database, records: Array<{
  externalItemType?: string | null; externalWorkItemId?: string | null; projectId: string | null;
  sourceSystem?: string; writebackEnabled?: boolean;
}>) {
  const route = enabledRoute();
  if (!route) return;
  const eligible = records.filter(record => {
    const kind = itemForCode(record.externalItemType ?? '');
    return kind && route.types[kind] && record.sourceSystem === 'meegle' && record.externalWorkItemId && record.projectId;
  });
  if (!eligible.length) return;
  const [projects] = await db.sequelize.query(`SELECT work_item_id FROM rd_projects
    WHERE source='meegle' AND data_source='live' AND work_item_id=ANY($1::text[])
    AND EXISTS(SELECT 1 FROM rd_meegle_writeback_config WHERE id=1 AND enabled)`,
  { bind: [eligible.map(record => record.projectId)] });
  const live = new Set(projects.map((row: Row) => row.work_item_id));
  for (const record of eligible) record.writebackEnabled = live.has(record.projectId);
}

export async function enqueueItem(db: Database, transaction: unknown, actor: Editor, family: Family,
  row: Row, patch?: Row) {
  const create = !patch;
  const kind = kindFor(family, row);
  const synced = row.source_system === 'meegle';
  if (!kind || !enabledRoute()?.types[kind]) {
    if (synced) readOnly();
    return;
  }
  const route = await activeRoute(db, transaction);
  if (!route) {
    if (synced) readOnly();
    return;
  }
  const localId = String(row.id);
  if (!create && !synced) {
    // Avoid changing the target or losing edits between remote creation and its ID receipt.
    const [pending] = await db.sequelize.query(`SELECT id FROM rd_meegle_writeback_outbox
      WHERE operation='create' AND entity_type=$1 AND local_id=$2 AND status IN ('pending','failed','claimed')`,
    { transaction, bind: [kind, localId] });
    if (pending.length) throw new IpdOpsServiceError('WRITEBACK_PENDING', 409, '正在创建飞书工作项，请稍后刷新');
    return;
  }
  const projectId = patch?.project_id ?? row.project_id;
  const [projects] = await db.sequelize.query(`SELECT work_item_id FROM rd_projects
    WHERE work_item_id=ANY($1::text[]) AND source='meegle' AND data_source='live' FOR SHARE`,
  { transaction, bind: [[row.project_id, projectId]] });
  const live = new Set(projects.map((p: Row) => p.work_item_id));
  if (!live.has(projectId) || !live.has(row.project_id) || /^NAT-/i.test(projectId)) {
    if (synced) readOnly();
    return;
  }
  if (create ? synced || row.external_work_item_id || kind === 'requirement'
    : row.external_item_type !== workItems[kind].code || !row.external_work_item_id) readOnly();

  const userId = identifier.parse(actor.userId);
  const memberships = await db.getCollection('rolesUsers')?.model.findAll({ where: { userId }, transaction });
  const roles = (memberships ?? []).map((entry: unknown) => String(toPlain(entry).roleName));
  if (!roles.some((role: string) => ['rd_member', 'rd_pmo', 'rd_builder', 'admin', 'root'].includes(role)) ||
      (family === 'timesheet' && String(row.submitted_by_user_id) !== userId && !isAdminRoles(roles))) {
    throw new IpdOpsServiceError('FORBIDDEN_WRITE_ROLE', 403, '当前成员无权回写该工作项');
  }
  const next = patch ?? row;
  const value = (record: Row, key: string) => key === 'hours' ? Number(record[key]) : record[key];
  const keys = itemColumns[kind].filter(key => create ||
    (next[key] !== undefined && value(next, key) !== value(row, key)));
  if (!keys.length) return;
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
}
