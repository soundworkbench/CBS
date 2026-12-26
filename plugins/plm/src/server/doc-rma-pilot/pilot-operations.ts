import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { IpdIssueCreateSchema, IPD_ISSUE_SEVERITY_LABELS, IPD_ISSUE_STATUS_LABELS } from '../../shared/ipd-ops';
import { assertZeroPiiWorkItemPayload } from '../ipd-ops/pii-check';
import { createIpdIssue, mapIssueRow } from '../ipd-ops/issues-service';
import {
  assertCasAffectedOne, assertRecordStringsPiiFree, buildTxOpts, DocRmaPilotError,
  runInTransaction, sanitizePlainText, toPlain, type DocRmaPilotActor,
} from './errors';
import { assertPilotActive, assertPilotRead, loadPilotAccess, requireField } from './pilot-access';
import { mapPilotBatchRow } from './pilot-batch-service';
import { boundProjectCodes } from './pilot-project';
import { countPilotRuns, getBatch } from './pilot-run-service';

const positive = z.number().int().positive().safe();
const voidInput = z.object({
  id: positive, expected_lock_version: positive,
  void_reason: z.string().trim().max(500).transform(sanitizePlainText).pipe(z.string().trim().min(1)),
}).strict();

export async function voidPilotBatch(db: Database, input: unknown, actor: DocRmaPilotActor) {
  const access = await loadPilotAccess(db, actor);
  requireField(access, 'void_batch', '批次作废状态');
  const parsed = voidInput.safeParse(input);
  if (!parsed.success) throw new DocRmaPilotError('INVALID_PILOT_VOID', 400, '请提供批次、版本及作废原因（1 至 500 字）');
  const { id, expected_lock_version: version, void_reason } = parsed.data;
  const voided_by_name = sanitizePlainText(actor.name);
  assertZeroPiiWorkItemPayload({ void_reason }, '作废原因');
  assertRecordStringsPiiFree({ void_reason, voided_by_name }, { void_reason: '作废原因', voided_by_name: '作废人' });
  return runInTransaction(db, async tx => {
    const { model, batch } = await getBatch(db, id, tx);
    assertPilotActive(batch);
    if (Number(batch.lock_version) !== version) {
      throw new DocRmaPilotError('OPTIMISTIC_LOCK_CONFLICT', 409, '试制批次已被修改，请刷新后重试');
    }
    const audit = db.getCollection('rd_access_audit_logs')?.model;
    if (!audit) throw new DocRmaPilotError('AUDIT_COLLECTION_MISSING', 500, '审计台账尚未注册');
    const now = new Date().toISOString();
    const changes = {
      voided_at: now, void_reason, voided_by_name, voided_by_user_id: actor.userId,
      lock_version: version + 1, updated_at: now,
    };
    const result = await model.update(changes, { where: { id, lock_version: version, voided_at: null }, ...buildTxOpts(tx) });
    assertCasAffectedOne(result, '试制批次', version);
    await audit.create({
      event_type: 'sensitive_action', actor_role_label: 'PLM',
      actor_user_id: actor.userId && /^\d+$/.test(actor.userId) ? actor.userId : null,
      target_identifier: 'pilotBatchVoid', before_json: { id, lock_version: version, voided_at: null },
      after_json: { id, ...changes }, reason: '作废试制批次 #' + id, created_at: now,
    }, buildTxOpts(tx));
    const run_count = (await countPilotRuns(db, [id], tx)).get(id) ?? 0;
    const project_work_item_id = (await boundProjectCodes(db, [batch], tx)).get(Number(batch.project_id));
    return mapPilotBatchRow({ ...batch, ...changes, run_count, project_work_item_id });
  });
}

export async function listPilotIssues(db: Database, rawId: string | undefined, actor: DocRmaPilotActor) {
  assertPilotRead(actor);
  const id = Number(rawId);
  if (!rawId || !/^\d+$/.test(rawId) || !positive.safeParse(id).success) {
    throw new DocRmaPilotError('INVALID_PILOT_BATCH', 400, '试制批次编号无效');
  }
  await getBatch(db, id);
  const model = db.getCollection('rd_ipd_issues')?.model;
  if (!model) throw new DocRmaPilotError('COLLECTION_MISSING', 500, '问题台账尚未注册');
  const rows = await model.findAll({ where: { pilot_batch_id: id, deleted_at: null }, order: [['id', 'DESC']] });
  return {
    rows: rows.map(row => mapIssueRow(toPlain(row))),
    severityLabels: IPD_ISSUE_SEVERITY_LABELS,
    statusLabels: IPD_ISSUE_STATUS_LABELS,
  };
}

const issueInput = IpdIssueCreateSchema.pick({ title: true, severity: true, priority: true, reproSteps: true })
  .extend({ pilot_batch_id: positive }).strict();

export async function createPilotIssue(db: Database, input: unknown, actor: DocRmaPilotActor) {
  requireField(await loadPilotAccess(db, actor), 'manage_issues', '关联试制问题');
  const parsed = issueInput.safeParse(input);
  if (!parsed.success) throw new DocRmaPilotError('INVALID_PILOT_ISSUE', 400, '请检查试制批次、问题标题与描述');
  const { pilot_batch_id: id, title, reproSteps, ...fields } = parsed.data;
  const text = { title: sanitizePlainText(title), reproSteps: sanitizePlainText(reproSteps) };
  assertRecordStringsPiiFree(text, { title: '问题标题', reproSteps: '问题描述' });
  return runInTransaction(db, async tx => {
    const { batch } = await getBatch(db, id, tx);
    assertPilotActive(batch);
    const projectId = (await boundProjectCodes(db, [batch], tx)).get(Number(batch.project_id)) || 'PILOT-BATCH';
    return createIpdIssue(db, {
      ...fields, ...text, projectId, productCode: batch.product_sap_code,
      sourceType: 'hardware_dvt', stageName: batch.phase,
    }, actor, Date.now(), tx, true, undefined, id);
  });
}
