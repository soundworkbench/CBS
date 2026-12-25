import type { Database } from '@nocobase/database';
import type { MeegleStreamSyncCounts, MeegleTimesheetSyncItem } from '../../shared/ipd-ops/wave2a';
import { pendingAcceptance } from '../../shared/ipd-ops/wave2a';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { roundHours, toPlain } from '../ipd-ops/errors';
import type { Row } from './contract';
import { consumeEcho } from './echo';
import { itemColumns, itemForCode, workItems } from './work-items';

export async function lockIncoming(db: Database, transaction: unknown,
  stream: 'requirements' | 'risks' | 'issues', items: { externalWorkItemId: string }[]) {
  const deferred = new Set<string>();
  if (db.sequelize?.getDialect?.() !== 'postgres' || !items.length) return deferred;
  const table = { issues: 'rd_ipd_issues', requirements: 'rd_ipd_requirements', risks: 'rd_ipd_risks' }[stream];
  await db.sequelize.query(`SELECT id FROM ${table} WHERE source_system='meegle'
    AND external_work_item_id=ANY($1::text[]) ORDER BY id FOR UPDATE`,
  { transaction, bind: [items.map(item => item.externalWorkItemId)] });
  if (stream !== 'requirements') {
    const [claimed] = await db.sequelize.query(`SELECT entity_type,project_id FROM rd_meegle_writeback_outbox
      WHERE operation='create' AND (status='claimed' OR (status='cancelled' AND claim_token IS NOT NULL))`,
    { transaction });
    for (const job of claimed) deferred.add(job.entity_type + ':' + job.project_id);
  }
  return deferred;
}

export function deferRead(counts: MeegleStreamSyncCounts, id: string) {
  const ids = counts.deferredExternalWorkItemIds ??= [];
  if (!ids.includes(id)) ids.push(id);
}

function hasLocalProject(kind: string, dirty: Set<string>) {
  return ['risk', 'issue', 'defect'].includes(kind) && dirty.has('project_id');
}

export function skipIncoming(existing: Row | undefined, item: Row, deferred: Set<string>, counts: MeegleStreamSyncCounts) {
  const kind = itemForCode(item.externalItemType);
  if (!kind) return true;
  const spec = workItems[kind];
  if ('source' in spec && item.sourceType && item.sourceType !== spec.source) return true;
  if (existing && (existing.source_system !== 'meegle' ||
      (existing.external_item_type && existing.external_item_type !== spec.code))) return true;
  const dirty = parseLocalEditedFields(existing?.local_edited_fields);
  const wait = existing
    ? existing.project_id && item.projectId !== undefined && existing.project_id !== item.projectId &&
      !hasLocalProject(kind, dirty) && dirty.size > 0
    : deferred.has(kind + ':' + item.projectId);
  if (wait) deferRead(counts, item.externalWorkItemId);
  return !!wait;
}

// Defaults are useful on import but cannot acknowledge a field omitted by the upstream reader.
export function mergeIncoming(existing: Row, values: Row, wire: Row) {
  const kind = itemForCode(existing.external_item_type || values.external_item_type);
  if (!kind) return;
  const dirty = parseLocalEditedFields(existing.local_edited_fields);
  if (kind === 'risk') {
    // Keep local-only columns out of the echo comparison, including on partial imports.
    for (const key of ['description', 'risk_type', 'status', 'due_date', 'project_id']) {
      const input = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      if (dirty.has(key) || wire[input] === undefined) delete values[key];
    }
  }
  if (
    ['risk', 'issue', 'defect', 'complaint'].includes(kind) &&
    (existing.local_override === true ||
      ['owner_name', 'owner_user_id', 'owner_department_name'].some(key => dirty.has(key)))
  ) {
    delete values.owner_name;
    delete values.owner_user_id;
    delete values.owner_department_name;
  }
  if (kind === 'requirement') {
    if (dirty.has('status') || existing.status === pendingAcceptance) delete values.status;
    else if (values.status === '已发布' && existing.status !== '已发布') values.status = pendingAcceptance;
  }
  const observed: Row = {};
  for (const key of itemColumns[kind]) {
    const camel = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const raw = wire[camel];
    if (!Object.hasOwn(wire, camel) || raw == null || (typeof raw === 'string' && !raw.trim())) {
      if (kind !== 'risk' || key !== 'mitigation_plan' || raw !== '') delete values[key];
    } else if (raw === values[key]) {
      observed[key] = raw;
    }
    if (dirty.has(key)) delete values[key];
  }
  // Root cause stays local. Complaint titles and free text are never echo inputs.
  if (existing.root_cause || !Object.hasOwn(wire, 'rootCause')) delete values.root_cause;
  if (kind === 'complaint') {
    delete values.title;
    delete values.repro_steps;
    delete values.root_cause;
  }
  const hasIssueOwnerWire = [
    'ownerName', 'ownerNames', 'currentStatusOperator', 'current_status_operator',
    'currentOwners', 'current_owners', 'owner', 'ownerMemberKey', 'ownerMemberKeys',
  ].some((field) => Object.hasOwn(wire, field) && wire[field] !== undefined);
  for (const [key, input] of Object.entries({
    req_layer: 'reqLayer', source: 'source', status: 'status', severity: 'severity', target_version: 'targetVersion',
    owner_name: 'ownerName', due_date: 'dueDate', product_code: 'productCode', description: 'description',
  })) {
    if (key === 'owner_name' && (Object.hasOwn(values, 'owner_user_id') || hasIssueOwnerWire)) continue;
    if (!Object.hasOwn(wire, input) || wire[input] === undefined) delete values[key];
  }
  if (kind !== 'timesheet' && wire.projectId === undefined) delete values.project_id;
  if (hasLocalProject(kind, dirty)) delete values.project_id;
  else Object.assign(values, consumeEcho(existing, observed));
}

// An inbound sheet can only update an ID already bound to a local submitter. The wire never sets ownership.
export async function syncTimesheets(db: Database, transaction: unknown, items: MeegleTimesheetSyncItem[],
  syncedAt: Date, protectedProjects: ReadonlySet<string>) {
  const counts: MeegleStreamSyncCounts = { inserted: 0, updated: 0, skipped: 0 };
  const model = db.getCollection('rd_ipd_timesheets')!.model;
  for (const item of items) {
    const where = { source_system: 'meegle', external_item_type: '05', external_work_item_id: item.externalWorkItemId };
    const initial = toPlain(await model.findOne({ where, transaction }));
    if (protectedProjects.has(initial.project_id)) { counts.skipped++; continue; }
    if (!initial.submitted_by_user_id) {
      deferRead(counts, item.externalWorkItemId);
      counts.skipped++;
      continue;
    }
    const targetDate = parseLocalEditedFields(initial.local_edited_fields).has('entry_date')
      ? initial.entry_date : item.entryDate ?? initial.entry_date;
    if (db.sequelize?.getDialect?.() === 'postgres') {
      await db.sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:lockKey))', {
        replacements: { lockKey: `rd_ipd_timesheets:${initial.submitted_by_user_id}:${targetDate}` }, transaction,
      });
    }
    const found = await model.findOne({ where, transaction, lock: true });
    if (!found) { counts.skipped++; continue; }
    const row = toPlain(found);
    row.hours = Number(row.hours);
    const values: Row = {
      entry_date: item.entryDate, hours: item.hours === undefined ? undefined : roundHours(item.hours),
      work_type: item.workType, category: item.category, summary: item.summary, project_id: item.projectId,
    };
    mergeIncoming(row, values, item);
    const project = await db.getCollection('rd_projects')!.model.findOne({ transaction,
      where: { work_item_id: values.project_id ?? row.project_id, source: 'meegle', data_source: 'live' } });
    if (!project || row.submitted_by_user_id !== initial.submitted_by_user_id) { counts.skipped++; continue; }
    if (values.project_id && values.project_id !== row.project_id) {
      values.project_name = toPlain(project).name;
      values.task_id = null;
      values.task_code = null;
    }
    const date = values.entry_date ?? row.entry_date;
    if (date !== targetDate) { counts.skipped++; continue; }
    const peers = await model.findAll({ transaction,
      where: { entry_date: date, submitted_by_user_id: row.submitted_by_user_id } });
    const others = peers.map(toPlain).reduce((sum: number, peer: Row) =>
      peer.id === row.id ? sum : sum + Number(peer.total_hours), 0);
    const total = roundHours((values.hours ?? row.hours) + Number(row.transit_hours ?? 0));
    if (!(roundHours(others + total) <= 24)) { counts.skipped++; continue; }
    await model.update({ ...values, total_hours: total, synced_at: syncedAt, lock_version: Number(row.lock_version) + 1 },
      { where: { id: row.id, lock_version: row.lock_version }, transaction });
    counts.updated++;
  }
  return counts;
}
