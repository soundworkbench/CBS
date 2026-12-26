import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { PRODUCT_SAP_CODE_REGEX } from '../../shared/doc-rma-pilot';
import type { PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import { shanghaiDay } from '../../shared/ipd/calendarDay';
import { createIpdIssue } from '../ipd-ops/issues-service';
import { assertZeroPiiWorkItemPayload } from '../ipd-ops/pii-check';
import { SENSITIVE_ENGINEERING_TEXT } from '../part-selector/projection';
import {
  assertCasAffectedOne, assertRecordStringsPiiFree, buildTxOpts, DocRmaPilotError,
  runInTransaction, sanitizePlainText, toIsoString, type DocRmaPilotActor,
} from './errors';
import { loadPilotFieldPolicy } from './field-policy';
import { assertPilotActive, assertPilotRead, pilotPermissions, requireField } from './pilot-access';
import { boundProjectCodes } from './pilot-project';
import { getBatch } from './pilot-run-service';
import { notifyShortage } from './shortage-notices';
import { openShortage } from './shortage-summary';
import { shortageCandidates, shortageLocks } from './shortage-supply';

type Row = Record<string, any>;
const positive = z.number().int().positive().safe();
const code = z.string().trim().regex(PRODUCT_SAP_CODE_REGEX);
const quantity = z.number().int().nonnegative().max(2147483647);
const plain = (max: number) => z.string().trim().max(max).transform(sanitizePlainText).pipe(z.string().max(max));
const target = z.object({ pilot_batch_id: positive, id: positive, expected_lock_version: positive }).strict();
const registration = z.object({
  material_sap_code: code, material_name: plain(160).default(''), material_spec: plain(500).default(''),
  required_qty: quantity.min(1), shortage_qty: quantity, is_blocking: z.boolean().default(false),
});
const progress = z.object({
  po_number: plain(80).default(''), eta_date: z.string().date().nullable().default(null),
  follow_up_notes: plain(4000).default(''),
  supply_status: z.enum(['pending_po', 'in_transit', 'iqc_pending', 'arrived']).default('pending_po'),
});
const upsert = target.extend({
  operation: z.literal('upsert'), id: positive.optional(),
  ...registration.partial().shape, ...progress.partial().shape,
});
const change = z.discriminatedUnion('operation', [
  upsert,
  target.extend({ operation: z.literal('apply'), substitute_sap_code: code,
    substitute_name: plain(160).optional(), substitute_note: plain(2000).default('') }),
  target.extend({ operation: z.literal('urge'), note: plain(2000).default('') }),
  target.extend({ operation: z.literal('issue') }),
]);
type Change = z.infer<typeof change>;

function invalid() {
  return new DocRmaPilotError('INVALID_PILOT_SHORTAGE', 400, '请检查批次、版本、料号、需求数、缺口及跟进信息');
}

function checkText(values: Row) {
  assertZeroPiiWorkItemPayload(values, '试制缺料');
  assertRecordStringsPiiFree(values, {});
  for (const value of Object.values(values)) {
    if (typeof value !== 'string') continue;
    const normalized = value.normalize('NFKC').replace(/\p{Cf}/gu, '');
    if (SENSITIVE_ENGINEERING_TEXT.test(normalized) || /成本|cost|price/i.test(normalized)) {
      throw new DocRmaPilotError('SENSITIVE_SHORTAGE_TEXT', 400, '缺料跟踪禁止记录敏感信息');
    }
  }
}

const columns = `id, pilot_batch_id, material_sap_code, material_name, material_spec,
  required_qty, shortage_qty, is_blocking, supply_status, po_number, eta_date::text AS eta_date,
  follow_up_notes, substitute_sap_code, substitute_name, substitute_note, linked_issue_id,
  urge_count, last_urged_at, last_urged_by_name, last_urge_note, urge_history_json,
  created_by_name, created_at, updated_at`;

function mapShortage(row: Row) {
  return {
    ...row, urge_count: Number(row.urge_count), id: Number(row.id), pilot_batch_id: Number(row.pilot_batch_id),
    linked_issue_id: row.linked_issue_id == null ? null : Number(row.linked_issue_id),
    created_at: toIsoString(row.created_at), updated_at: toIsoString(row.updated_at),
    last_urged_at: toIsoString(row.last_urged_at) || null,
  };
}

async function query(db: Database, tx: unknown, sql: string, bind: unknown[]): Promise<Row[]> {
  const [rows] = await db.sequelize.query(sql, { bind, ...buildTxOpts(tx) });
  return rows;
}

async function getShortage(db: Database, batchId: number, id: number, tx?: unknown) {
  const [row] = await query(db, tx, `SELECT ${columns} FROM rd_pilot_batch_shortages
    WHERE pilot_batch_id=$1 AND id=$2`, [batchId, id]);
  if (!row) throw new DocRmaPilotError('SHORTAGE_NOT_FOUND', 404, '当前批次未找到此缺料记录');
  return row;
}

export async function readPilotShortages(db: Database, actor: DocRmaPilotActor, rawBatch: string | undefined,
  candidates?: { id?: string; material?: string }) {
  assertPilotRead(actor);
  const batchId = Number(rawBatch);
  if (!rawBatch || !/^\d+$/.test(rawBatch) || !positive.safeParse(batchId).success) throw invalid();
  const { batch } = await getBatch(db, batchId);
  const lock_version = Number(batch.lock_version);
  if (candidates) {
    let material = candidates.material;
    if (candidates.id !== undefined) {
      const id = Number(candidates.id);
      if (!/^\d+$/.test(candidates.id) || !positive.safeParse(id).success) throw invalid();
      material = (await getShortage(db, batchId, id)).material_sap_code;
    } else {
      if (!material || !code.safeParse(material).success) throw invalid();
      const [row] = await query(db, undefined, `SELECT material_sap_code FROM rd_pilot_batch_shortages
        WHERE pilot_batch_id=$1 AND material_sap_code=$2 LIMIT 1`, [batchId, material]);
      if (!row) throw new DocRmaPilotError('SHORTAGE_NOT_FOUND', 404, '当前批次未找到此物料');
    }
    return { lock_version, ...await shortageCandidates(db, batch.product_sap_code, material!) };
  }
  const items = await query(db, undefined, `SELECT ${columns},
    CASE WHEN ${openShortage} AND eta_date < $2::date THEN $2::date - eta_date ELSE 0 END AS days_overdue
    FROM rd_pilot_batch_shortages WHERE pilot_batch_id=$1 ORDER BY id`, [batchId, shanghaiDay(Date.now())]);
  const locked = await shortageLocks(db, batch.product_sap_code, items.map(row => row.material_sap_code));
  const rows = items.map(row => ({
    ...mapShortage(row), is_overdue: row.days_overdue > 0, ex_proof_locked: locked.has(row.material_sap_code),
  }));
  return { lock_version, rows };
}

async function saveShortage(db: Database, tx: unknown, access: PilotFieldPermissions,
  data: z.infer<typeof upsert>, before: Row | undefined, creator: string) {
  const { pilot_batch_id, id } = data;
  const previous: Row = before ?? progress.parse({});
  const changed = (key: keyof typeof data) => data[key] !== undefined && data[key] !== previous[key];
  if (!before || registration.keyof().options.some(changed)) requireField(access, 'register_shortage', '缺料登记');
  if (progress.keyof().options.some(changed)) requireField(access, 'update_shortage_eta', '到料跟进');
  if (before?.supply_status === 'substituted' && (changed('supply_status') || changed('material_sap_code'))) {
    throw new DocRmaPilotError('SHORTAGE_SUBSTITUTED', 409, '已选用替代料，不能修改原料号或覆盖替代状态');
  }
  const base = registration.safeParse({ ...before, ...data });
  if (!base.success || base.data.shortage_qty > base.data.required_qty) throw invalid();
  const item = base.data;
  const eta: Row = { ...previous, ...data };
  const values = [pilot_batch_id, item.material_sap_code, item.material_name, item.material_spec,
    item.required_qty, item.shortage_qty, item.is_blocking, eta.po_number, eta.eta_date,
    eta.follow_up_notes, eta.supply_status];
  if (id) return query(db, tx, `UPDATE rd_pilot_batch_shortages SET
    material_sap_code=$2, material_name=$3, material_spec=$4, required_qty=$5, shortage_qty=$6,
    is_blocking=$7, po_number=$8, eta_date=$9, follow_up_notes=$10, supply_status=$11, updated_at=NOW()
    WHERE pilot_batch_id=$1 AND id=$12 RETURNING ${columns}`, [...values, id]);
  return query(db, tx, `INSERT INTO rd_pilot_batch_shortages (pilot_batch_id, material_sap_code, material_name,
    material_spec, required_qty, shortage_qty, is_blocking, po_number, eta_date, follow_up_notes, supply_status,
    created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${columns}`, [...values, creator]);
}

async function updateShortage(db: Database, tx: unknown, data: Exclude<Change, { operation: 'upsert' }>,
  before: Row, batch: Row, actor: DocRmaPilotActor) {
  const { pilot_batch_id: batchId, id } = data;
  const update = (fields: string, ...args: unknown[]) => query(db, tx,
    `UPDATE rd_pilot_batch_shortages SET ${fields}, updated_at=NOW()
     WHERE pilot_batch_id=$1 AND id=$2 RETURNING ${columns}`, [batchId, id, ...args]);
  if (data.operation === 'issue') {
    if (before.linked_issue_id != null) throw new DocRmaPilotError('SHORTAGE_ALREADY_LINKED', 409, '已关联试制问题');
    const projectId = (await boundProjectCodes(db, [batch], tx)).get(Number(batch.project_id)) || 'PILOT-BATCH';
    checkText({ batch_code: batch.batch_code, product_sap_code: batch.product_sap_code });
    const issue = await createIpdIssue(db, {
      projectId, sourceType: 'hardware_dvt', productCode: batch.product_sap_code, stageName: batch.phase,
      title: '试制缺料 ' + before.material_sap_code,
      reproSteps: `批次 ${batch.batch_code}，产品 ${batch.product_sap_code}，物料 ${before.material_sap_code}，需求 ${before.required_qty}，缺口 ${before.shortage_qty}。`,
    }, actor, Date.now(), tx, true, undefined, batchId);
    return update('linked_issue_id=$3', issue.id);
  }
  if (!before.shortage_qty || ['arrived', 'substituted'].includes(before.supply_status)) {
    throw new DocRmaPilotError('SHORTAGE_RESOLVED', 409, '缺料已解除');
  }
  if (data.operation === 'urge') {
    const entry = { at: new Date().toISOString(), by_name: actor.name, note: data.note };
    return update(`urge_count=urge_count+1, last_urged_at=$3, last_urged_by_name=$4, last_urge_note=$5,
      urge_history_json=urge_history_json || $6::jsonb`, entry.at, actor.name, data.note, JSON.stringify([entry]));
  }

  const result = await shortageCandidates(db, batch.product_sap_code, before.material_sap_code, tx);
  if (result.ex_proof_locked) {
    throw new DocRmaPilotError('EX_PROOF_SUBSTITUTE_BLOCKED', 409, '命中防爆禁替锁，禁止替代');
  }
  const matches = result.rows.filter(row => row.substitute_sap_code === data.substitute_sap_code &&
    (row.source === 'bom' || row.substitute_name === data.substitute_name));
  if (matches.length !== 1) throw new DocRmaPilotError('SUBSTITUTE_NOT_APPROVED', 409, '请选择有效且已批准的替代料');
  const [selected] = matches;
  checkText(selected);
  return update("substitute_sap_code=$3, substitute_name=$4, substitute_note=$5, supply_status='substituted'",
    selected.substitute_sap_code, selected.substitute_name, data.substitute_note);
}

const targets = {
  upsert: 'pilotBatchShortageUpsert', apply: 'pilotBatchShortageApplySubstitute',
  urge: 'pilotBatchShortageUrge', issue: 'pilotBatchShortageToIssue',
} as const;

export async function changePilotShortage(db: Database, input: Record<string, unknown>,
  actor: DocRmaPilotActor, operation: Change['operation']) {
  assertPilotRead(actor);
  const policy = await loadPilotFieldPolicy(db);
  const access = pilotPermissions(actor, policy);
  if (operation === 'apply') requireField(access, 'apply_shortage_substitute', '选用替代料');
  if (operation === 'urge') requireField(access, 'urge_shortage', '缺料催办');
  if (operation === 'issue') requireField(access, 'manage_issues', '关联试制问题');
  if (operation === 'upsert' && (!input.id || !access.update_shortage_eta)) requireField(access, 'register_shortage', '缺料登记');
  if ('operation' in input) throw invalid();
  const parsed = change.safeParse({ ...input, operation });
  if (!parsed.success) throw invalid();
  const data = parsed.data;
  const { pilot_batch_id: batchId, expected_lock_version: version, id } = data;
  const author = { ...actor, name: sanitizePlainText(actor.name) };
  checkText(data);
  assertZeroPiiWorkItemPayload(author.name, '操作人');
  assertRecordStringsPiiFree({ created_by_name: author.name }, {});
  const saved = await runInTransaction(db, async tx => {
    const { model, batch } = await getBatch(db, batchId, tx);
    assertPilotActive(batch);
    if (Number(batch.lock_version) !== version) {
      throw new DocRmaPilotError('OPTIMISTIC_LOCK_CONFLICT', 409, '试制批次已被修改，请刷新后重试');
    }
    const audit = db.getCollection('rd_access_audit_logs')?.model;
    if (!audit) throw new DocRmaPilotError('AUDIT_COLLECTION_MISSING', 500, '审计台账尚未注册');
    const before = id ? await getShortage(db, batchId, id, tx) : undefined;
    const rows = data.operation === 'upsert'
      ? await saveShortage(db, tx, access, data, before, author.name)
      : await updateShortage(db, tx, data, before!, batch, author);
    assertCasAffectedOne(rows.length, '试制缺料', version);
    const now = new Date().toISOString();
    const result = await model.update({ lock_version: version + 1, updated_at: now }, {
      where: { id: batchId, lock_version: version, voided_at: null }, ...buildTxOpts(tx),
    });
    assertCasAffectedOne(result, '试制批次', version);
    const after = { ...mapShortage(rows[0]), lock_version: version + 1 };
    await audit.create({
      event_type: 'sensitive_action', actor_role_label: 'PLM',
      actor_user_id: actor.userId && /^\d+$/.test(actor.userId) ? actor.userId : null,
      target_identifier: targets[operation], before_json: before ? { ...mapShortage(before), lock_version: version } : null,
      after_json: after, reason: '试制批次 #' + batchId + ' 缺料记录 #' + after.id, created_at: now,
    }, buildTxOpts(tx));
    return after;
  });
  if (operation !== 'urge') return saved;
  const delivery = await notifyShortage(db, policy, batchId, saved.id, saved.urge_count)
    .catch(() => ({ inbox: 0, feishu: 0, failed: 1 }));
  return { ...saved, delivery };
}
