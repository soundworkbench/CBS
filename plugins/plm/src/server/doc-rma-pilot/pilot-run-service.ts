import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  calculateFirstPassYield, normalizePilotPassedQty, validatePilotQuantities, type PilotRunRecord,
} from '../../shared/doc-rma-pilot';
import {
  assertCasAffectedOne, assertRecordStringsPiiFree,
  buildLockTxOpts, buildTxOpts, DocRmaPilotError, runInTransaction, sanitizePlainText, toIsoString, toPlain,
  type DocRmaPilotActor,
} from './errors';
import { assertPilotActive, assertPilotRead, loadPilotAccess, requireField } from './pilot-access';

const positiveId = z.number().int().positive().safe();
const target = z.object({
  pilot_batch_id: positiveId,
  expected_lock_version: positiveId,
  id: positiveId,
}).strict();
const quantity = z.number().int().min(0).max(2_147_483_647);
const upsert = target.extend({
  id: positiveId.optional(),
  run_date: z.string().date(),
  built_qty: quantity,
  passed_qty: z.preprocess(normalizePilotPassedQty, quantity).optional(),
  notes: z.string().trim().max(4000).optional(),
}).refine(data => (data.passed_qty ?? 0) <= data.built_qty, '本次一次通过数不能大于本次实制数');

async function query(db: Database, tx: unknown, sql: string, bind: unknown[]): Promise<Record<string, any>[]> {
  const [rows] = await db.sequelize.query(sql, { bind, ...buildTxOpts(tx) });
  return rows;
}

// Only count rows for parents already visible through the project-scoped model.
export async function countPilotRuns(db: Database, ids: number[], tx?: unknown) {
  const counts = new Map<number, number>();
  if (!ids.length) return counts;
  const rows = await query(db, tx, `SELECT pilot_batch_id, COUNT(*) AS run_count
    FROM rd_pilot_batch_runs WHERE pilot_batch_id = ANY($1::bigint[]) GROUP BY pilot_batch_id`, [ids]);
  for (const row of rows) counts.set(Number(row.pilot_batch_id), Number(row.run_count));
  return counts;
}

export async function getBatch(db: Database, id: number, tx?: unknown) {
  const model = db.getCollection('rd_pilot_batches')?.model;
  if (!model) throw new DocRmaPilotError('COLLECTION_MISSING', 500, '试制批次表尚未注册');
  const row = await model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
  if (!row) throw new DocRmaPilotError('PILOT_BATCH_NOT_FOUND', 404, '未找到试制批次');
  return { model, batch: toPlain(row) };
}

function mapRun(row: Record<string, any>): PilotRunRecord {
  return {
    id: Number(row.id), pilot_batch_id: Number(row.pilot_batch_id), run_seq: Number(row.run_seq),
    run_date: row.run_date, built_qty: Number(row.built_qty), passed_qty: Number(row.passed_qty),
    run_fpy: Number(row.run_fpy), notes: row.notes, created_by_name: row.created_by_name,
    created_at: toIsoString(row.created_at), updated_at: toIsoString(row.updated_at),
  };
}

export async function listPilotRuns(db: Database, batchId: string | undefined, actor: DocRmaPilotActor) {
  assertPilotRead(actor);
  const id = Number(batchId);
  if (!batchId || !/^\d+$/.test(batchId) || !positiveId.safeParse(id).success) {
    throw new DocRmaPilotError('INVALID_PILOT_BATCH', 400, '试制批次编号无效');
  }
  await getBatch(db, id);
  const rows = await query(db, undefined,
    'SELECT * FROM rd_pilot_batch_runs WHERE pilot_batch_id = $1 ORDER BY run_seq', [id]);
  return { rows: rows.map(mapRun) };
}

export async function changePilotRun(
  db: Database, input: unknown, actor: DocRmaPilotActor, operation: 'upsert' | 'delete',
) {
  const access = await loadPilotAccess(db, actor);
  if (!access.built_qty && !access.passed_qty_and_notes) requireField(access, 'built_qty', '分批投产记录');
  const parsed = operation === 'delete' ? target.safeParse(input) : upsert.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_PILOT_RUN', 400, '请检查投产日期与数量，单次通过数不能大于实制数');
  }
  const data = parsed.data;
  const { pilot_batch_id: batchId, expected_lock_version: version, id } = data;
  return runInTransaction(db, async tx => {
    // All parent and child mutations take this lock first, including sequence allocation.
    const { model, batch } = await getBatch(db, batchId, tx);
    assertPilotActive(batch);
    if (Number(batch.lock_version) !== version) {
      throw new DocRmaPilotError('OPTIMISTIC_LOCK_CONFLICT', 409, '试制批次已被修改，请刷新后重试');
    }
    const audit = db.getCollection('rd_access_audit_logs')?.model;
    if (!audit) throw new DocRmaPilotError('AUDIT_COLLECTION_MISSING', 500, '审计台账尚未注册');
    const runQuery = (sql: string, ...args: unknown[]) => query(db, tx, sql, [batchId, ...args]);
    const [before] = id ? await runQuery(
      'SELECT * FROM rd_pilot_batch_runs WHERE pilot_batch_id = $1 AND id = $2', id,
    ) : [];
    if (id && !before) throw new DocRmaPilotError('PILOT_RUN_NOT_FOUND', 404, '当前批次未找到此投产记录');

    let after;
    if ('run_date' in data) {
      const previousPassed = Number(before?.passed_qty ?? 0);
      const runPassed = data.passed_qty ?? previousPassed;
      if (data.passed_qty === undefined && previousPassed > data.built_qty) {
        throw new DocRmaPilotError('INVALID_PILOT_RUN', 400, '本次一次通过数不能大于本次实制数');
      }
      const notes = sanitizePlainText(data.notes ?? before?.notes ?? '');
      if (!before || data.run_date !== before.run_date || data.built_qty !== Number(before.built_qty)) {
        requireField(access, 'built_qty', '投产日期及实制数');
      }
      if (runPassed !== previousPassed || notes !== (before?.notes ?? '')) {
        requireField(access, 'passed_qty_and_notes', '本次一次通过数及备注');
      }
      const creator = sanitizePlainText(actor.name);
      assertRecordStringsPiiFree({ notes, creator }, { notes: '投产备注', creator: '创建角色' });
      const values = [data.run_date, data.built_qty, runPassed,
        calculateFirstPassYield(runPassed, data.built_qty), notes];
      [after] = id
        ? await runQuery(`UPDATE rd_pilot_batch_runs SET run_date=$2, built_qty=$3, passed_qty=$4,
            run_fpy=$5, notes=$6, updated_at=NOW() WHERE pilot_batch_id=$1 AND id=$7 RETURNING *`, ...values, id)
        : await runQuery(`INSERT INTO rd_pilot_batch_runs
            (pilot_batch_id, run_seq, run_date, built_qty, passed_qty, run_fpy, notes, created_by_name)
            VALUES ($1, (SELECT COALESCE(MAX(run_seq), 0)+1 FROM rd_pilot_batch_runs WHERE pilot_batch_id=$1),
              $2, $3, $4, $5, $6, $7) RETURNING *`, ...values, creator);
      assertCasAffectedOne(after ? 1 : 0, '投产记录', version);
    } else {
      requireField(access, 'built_qty', '分批投产记录');
      if (Number(before.passed_qty) || before.notes) requireField(access, 'passed_qty_and_notes', '本次一次通过数及备注');
      const deleted = await runQuery('DELETE FROM rd_pilot_batch_runs WHERE pilot_batch_id=$1 AND id=$2 RETURNING id', id);
      assertCasAffectedOne(deleted.length, '投产记录', version);
    }

    const [sum] = await runQuery(`SELECT COUNT(*) AS run_count, COALESCE(SUM(built_qty),0) AS built, COALESCE(SUM(passed_qty),0) AS passed
      FROM rd_pilot_batch_runs WHERE pilot_batch_id=$1`);
    const built = Number(sum.built);
    const passed = Number(sum.passed);
    // The first run replaces manual totals, including values absent from the new run.
    if (passed !== Number(batch.passed_qty)) requireField(access, 'passed_qty_and_notes', '累计一次通过数');
    if (built !== Number(batch.built_qty)) requireField(access, 'built_qty', '累计实制数');
    const error = validatePilotQuantities(Number(batch.planned_qty), built, passed);
    if (error || built > 2_147_483_647) {
      throw new DocRmaPilotError('INVALID_PILOT_QUANTITIES', 400, error ?? '累计实制数超出范围');
    }
    const now = new Date().toISOString();
    const totals = {
      built_qty: built, passed_qty: passed, first_pass_yield: built ? Math.round(passed * 1000 / built) / 10 : 0,
      lock_version: version + 1,
    };
    const result = await model.update({ ...totals, updated_at: now }, {
      where: { id: batchId, lock_version: version }, ...buildTxOpts(tx),
    });
    assertCasAffectedOne(result, '试制批次', version);
    await audit.create({
      event_type: 'sensitive_action',
      actor_user_id: actor.userId && /^\d+$/.test(actor.userId) ? actor.userId : null,
      actor_role_label: 'PLM',
      target_identifier: operation === 'delete' ? 'pilotBatchRunDelete' : 'pilotBatchRunUpsert',
      before_json: { pilot_batch_id: batchId, lock_version: version, built_qty: batch.built_qty,
        passed_qty: batch.passed_qty, first_pass_yield: batch.first_pass_yield, run: before ? mapRun(before) : null },
      after_json: { pilot_batch_id: batchId, ...totals, run: after ? mapRun(after) : null },
      reason: `${after ? (before ? '编辑' : '登记') : '移除'}试制批次 #${batchId} 第 ${(after ?? before).run_seq} 次投产`,
      created_at: now,
    }, buildTxOpts(tx));
    return { run_id: Number((after ?? before).id), run_count: Number(sum.run_count),
      remaining_qty: Math.max(0, Number(batch.planned_qty) - built), ...totals };
  });
}
