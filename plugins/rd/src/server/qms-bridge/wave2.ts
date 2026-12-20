import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { parseOptionalNumericId } from '../access-control/errors';
import { PlmServiceError, toPlain } from '../plm/common';
import { projectScope } from '../project-scope';

export const RD_ISSUE_ESCALATED_EVENT = 'rd.issue.escalatedToQms';

const text = (max: number) => z.string().trim().min(1).max(max).refine(s => !s.includes('\0'));
const timestamp = z.string().datetime({ offset: true }).refine(s => Number.isFinite(Date.parse(s)));
const riskLevel = z.enum(['normal', 'watch', 'restricted', 'frozen']);
const issueRef = {
  idempotencyKey: text(128),
  issueCode: text(80).optional(),
  issueId: z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,17}$/)]).optional(),
};
const identifiesIssue = (ref: { issueCode?: string; issueId?: number | string }) =>
  ref.issueCode !== undefined || ref.issueId !== undefined;

export const backfillSchema = z.object({
  ...issueRef,
  capaNo: text(80),
  source: z.enum(['rd_test', 'production', 'customer_rma']).optional(),
  closureStatus: z.enum(['closed', 'verified']),
  closureSummary: text(4000),
  closedAt: timestamp.optional(),
  linkedEcnNo: text(80).optional(),
}).strict().refine(identifiesIssue);

export const escalationSchema = z.object({
  ...issueRef,
  targetFlow: z.enum(['8d', 'capa']),
  reason: text(2000),
}).strict().refine(identifiesIssue);

export const riskSchema = z.object({
  idempotencyKey: text(128),
  supplierCode: text(80),
  supplierName: text(200),
  partSapCode: text(80).optional(),
  riskLevel,
  freezePreferred: z.boolean().optional(),
  scarNo: text(80).optional(),
  reason: text(2000),
  expiresAt: timestamp.optional(),
}).strict();

export const sinceSchema = z.object({
  since: timestamp.optional(),
  limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).pipe(z.number().max(500)).default('100'),
});
export const riskQuerySchema = z.object({
  supplierCode: text(80).optional(),
  partSapCode: text(80).optional(),
  riskLevel: riskLevel.optional(),
  activeOnly: z.enum(['true', 'false', '1', '0']).transform(s => s === 'true' || s === '1').optional(),
});

export interface WriteContext {
  db: Database;
  transaction: unknown;
  userId: string;
}

type Row = Record<string, any>;

async function query(db: Database, sql: string, bind: unknown[], transaction?: unknown): Promise<Row[]> {
  const [rows] = await db.sequelize.query(sql, { bind, transaction });
  return rows;
}

function conflict(): never {
  throw new PlmServiceError('QMS_CONFLICT', 409, '幂等键或关联记录与已有数据冲突');
}

async function lockIssue({ db, transaction }: WriteContext, ref: z.infer<typeof escalationSchema | typeof backfillSchema>) {
  const where = ref.issueCode ? { issue_no: ref.issueCode } : { id: parseOptionalNumericId(ref.issueId) ?? ref.issueId };
  const issue = toPlain(await db.getCollection('rd_plm_quality_issues')!.model.findOne({
    where, transaction, lock: true,
  }));
  if (!issue) throw new PlmServiceError('QUALITY_ISSUE_NOT_FOUND', 404, '未找到质量问题');
  if (ref.issueId !== undefined && String(issue.id) !== String(ref.issueId)) {
    throw new PlmServiceError('ISSUE_MISMATCH', 400, '问题编号和 ID 不一致');
  }
  return issue;
}

function closure(issue: Row, idempotent: boolean) {
  return {
    ok: true, idempotent,
    issue: {
      id: issue.id, issue_code: issue.issue_no, status: issue.status, source: issue.source,
      linked_capa_no: issue.linked_capa_no, capa_closed_at: new Date(issue.capa_closed_at).toISOString(),
      capa_closure_summary: issue.capa_closure_summary,
    },
  };
}

export async function backfillIssue(ctx: WriteContext, input: z.infer<typeof backfillSchema>) {
  const { db, transaction } = ctx;
  const model = db.getCollection('rd_plm_quality_issues')!.model;
  const issue = await lockIssue(ctx, input);
  if (issue.capa_closed_at && issue.linked_capa_no === input.capaNo) return closure(issue, true);
  if (issue.capa_idempotency_key || (issue.linked_capa_no && issue.linked_capa_no !== input.capaNo)) conflict();
  if (await model.findOne({ where: { capa_idempotency_key: input.idempotencyKey }, transaction })) conflict();

  // Both QMS final states map to the single terminal PLM status.
  const closedAt = input.closedAt ? new Date(input.closedAt) : new Date();
  const patch = {
    source: input.source ?? issue.source ?? 'rd_test',
    status: 'closed', closed_at: closedAt, capa_closed_at: closedAt,
    linked_capa_no: input.capaNo, capa_closure_summary: input.closureSummary,
    capa_idempotency_key: input.idempotencyKey,
    ...(input.linkedEcnNo && { linked_ecn_no: input.linkedEcnNo }),
  };
  const [updated] = await model.update(patch, {
    where: { id: issue.id, status: issue.status }, transaction,
  });
  if (updated !== 1) conflict();
  await query(db, `UPDATE rd_qms_escalation_events SET linked_capa_no = $2, status = 'synced'
    WHERE issue_id = $1 AND target_flow = 'capa' AND (linked_capa_no IS NULL OR linked_capa_no = $2)`,
    [issue.id, input.capaNo], transaction);
  return closure({ ...issue, ...patch }, false);
}

function escalation(row: Row) {
  return {
    escalationKey: row.escalation_key, issueCode: row.issue_code, source: row.source,
    targetFlow: row.target_flow, status: row.status, linkedCapaNo: row.linked_capa_no,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function escalateIssue(ctx: WriteContext, input: z.infer<typeof escalationSchema>) {
  const { db, transaction, userId } = ctx;
  const issue = await lockIssue(ctx, input);
  // A time-only cursor needs unique millisecond timestamps in commit order.
  await db.sequelize.query('LOCK TABLE rd_qms_escalation_events IN SHARE ROW EXCLUSIVE MODE', { transaction });
  const existing = await query(db, `SELECT * FROM rd_qms_escalation_events
    WHERE escalation_key = $1 OR (issue_code = $2 AND target_flow = $3)`,
    [input.idempotencyKey, issue.issue_no, input.targetFlow], transaction);
  if (existing.length) {
    const [row] = existing;
    if (existing.length !== 1 || String(row.issue_id) !== String(issue.id) || row.target_flow !== input.targetFlow) conflict();
    return { ok: true, idempotent: true, escalation: escalation(row) };
  }
  const [row] = await query(db, `INSERT INTO rd_qms_escalation_events
    (escalation_key,issue_id,issue_code,source,severity,target_flow,reason,linked_capa_no,created_by,created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,GREATEST(date_trunc('milliseconds',clock_timestamp()),
      (SELECT max(created_at) FROM rd_qms_escalation_events) + interval '1 millisecond'))
    RETURNING *`, [input.idempotencyKey, issue.id, issue.issue_no, issue.source ?? 'rd_test',
    issue.severity, input.targetFlow, input.reason, issue.linked_capa_no ?? null, userId], transaction);
  return {
    ok: true, idempotent: false, escalation: escalation(row),
    event: { ...escalation(row), eventType: RD_ISSUE_ESCALATED_EVENT, severity: row.severity, reason: row.reason },
  };
}

export async function escalatedIssuesSince(db: Database, input: z.infer<typeof sinceSchema>) {
  const { limit, since } = input;
  const rows = await query(db, `SELECT * FROM rd_qms_escalation_events
    WHERE created_at > COALESCE($1::timestamptz, '-infinity'::timestamptz)
    ORDER BY created_at, id LIMIT $2`, [since ?? null, limit + 1]);
  const page = rows.slice(0, limit);
  let visible = page;
  if (page.length && projectScope(db)) {
    const issues = await db.getCollection('rd_plm_quality_issues')!.model.findAll({
      where: { issue_no: page.map(row => row.issue_code) }, attributes: ['id'],
    });
    const ids = new Set(issues.map(issue => String(toPlain(issue).id)));
    visible = page.filter(row => ids.has(String(row.issue_id)));
  }
  const items = visible.map(row => ({
    ...escalation(row), eventType: RD_ISSUE_ESCALATED_EVENT, severity: row.severity, reason: row.reason,
  }));
  return {
    ok: true, items, count: items.length, hasMore: rows.length > limit,
    nextSince: page.length ? new Date(page[page.length - 1].created_at).toISOString() : since ?? null,
  };
}

function supplierRisk(row: Row) {
  return {
    id: row.id, supplierCode: row.supplier_code, supplierName: row.supplier_name,
    partSapCode: row.part_sap_code, riskLevel: row.risk_level, freezePreferred: row.freeze_preferred,
    scarNo: row.scar_no, reason: row.reason, expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    active: row.active && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()),
    createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export type SupplierRisk = ReturnType<typeof supplierRisk>;

export async function upsertRisk(ctx: WriteContext, input: z.infer<typeof riskSchema>) {
  const { db, transaction, userId } = ctx;
  const { supplierCode, idempotencyKey, riskLevel } = input;
  const part = input.partSapCode ?? null;
  // Keep superseded keys for late replays. Serialize reports even before the first row exists.
  await query(db, 'SELECT pg_advisory_xact_lock(464, hashtext($1))', [supplierCode], transaction);
  const [existing] = await query(db, 'SELECT * FROM rd_plm_supplier_risks WHERE idempotency_key = $1',
    [idempotencyKey], transaction);
  if (existing) {
    if (existing.supplier_code !== supplierCode || existing.part_sap_code !== part) conflict();
    return { ok: true, idempotent: true, risk: supplierRisk(existing) };
  }
  await query(db, `UPDATE rd_plm_supplier_risks SET active = false, updated_at = now()
    WHERE supplier_code = $1 AND part_sap_code IS NOT DISTINCT FROM $2 AND active`,
    [supplierCode, part], transaction);
  const [row] = await query(db, `INSERT INTO rd_plm_supplier_risks
    (idempotency_key,supplier_code,supplier_name,part_sap_code,risk_level,freeze_preferred,scar_no,reason,reported_by,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [idempotencyKey, supplierCode, input.supplierName, part, riskLevel, input.freezePreferred ?? (riskLevel === 'frozen'),
      input.scarNo ?? null, input.reason, userId, input.expiresAt ?? null], transaction);
  return { ok: true, idempotent: false, risk: supplierRisk(row) };
}

export async function supplierRisks(db: Database, input: z.infer<typeof riskQuerySchema>, vendors: string[] = []) {
  const rows = await query(db, `SELECT * FROM rd_plm_supplier_risks
    WHERE ($1::text IS NULL OR supplier_code = $1)
      AND ($2::text IS NULL OR part_sap_code = $2 OR
        (part_sap_code IS NULL AND (supplier_code = ANY($5::text[]) OR supplier_name = ANY($5::text[]))))
      AND ($3::text IS NULL OR risk_level = $3)
      AND (NOT $4::boolean OR (active AND (expires_at IS NULL OR expires_at > now())))
    ORDER BY created_at DESC, id DESC`,
    [input.supplierCode ?? null, input.partSapCode ?? null, input.riskLevel ?? null, input.activeOnly ?? false, vendors]);
  const items = rows.map(supplierRisk);
  return { ok: true, count: items.length, items };
}
