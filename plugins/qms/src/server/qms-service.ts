import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  hasContactData,
  type ShellPendingSummary,
  type ShellSearchResult,
} from '../../../workbench-shell/src/shared/registration';
import {
  QMS_CAPA_MODES,
  QMS_ECN_STATUS_LABELS,
  QMS_ECN_STATUSES,
  QMS_MRB_DECISIONS,
  QMS_NCR_SOURCE_STAGES,
  QMS_NCR_STATUSES,
  type QmsCapaMode,
  type QmsCapaRecord,
  type QmsCapaStatus,
  type QmsDashboardAlert,
  type QmsDashboardSummary,
  type QmsEcnGatePulse,
  type QmsEcnStatus,
  type QmsMrbDecision,
  type QmsMrbReviewRecord,
  type QmsNcrRecord,
  type QmsNcrSourceStage,
  type QmsNcrStatus,
} from '../shared/types';
import { QMS_ROUTES } from '../shared/shell-domain';
import {
  appendQmsAuditLog,
  QmsAccessError,
  redactPiiText,
  sanitizePlainText,
  toPlainRow,
  type TrustedQmsActor,
} from './access-control';

type RawRow = Record<string, unknown>;

async function execSql(
  db: Database,
  sql: string,
  bind: unknown[] = [],
  transaction?: unknown,
): Promise<RawRow[]> {
  if (!db?.sequelize || typeof db.sequelize.query !== 'function') {
    throw new QmsAccessError('DB_UNAVAILABLE', 500, '质量工作台数据库连接不可用');
  }
  const result = await db.sequelize.query(sql, {
    bind,
    ...(transaction ? { transaction } : {}),
  } as Record<string, unknown>);
  if (Array.isArray(result)) {
    if (Array.isArray(result[0])) {
      return (result[0] as unknown[]).map((row) => toPlainRow(row));
    }
    return (result as unknown[]).map((row) => toPlainRow(row));
  }
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown[] }).rows)) {
    return ((result as { rows: unknown[] }).rows).map((row) => toPlainRow(row));
  }
  return [];
}

async function withQmsTransaction<T>(
  db: Database,
  fn: (transaction?: unknown) => Promise<T>,
): Promise<T> {
  const seq = db?.sequelize as
    | { transaction?: <R>(cb: (t: unknown) => Promise<R>) => Promise<R> }
    | undefined;
  if (seq && typeof seq.transaction === 'function') {
    return seq.transaction((t) => fn(t));
  }
  return fn(undefined);
}

function toIsoString(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapNcrRow(row: RawRow): QmsNcrRecord {
  return {
    id: Number(row.id ?? 0),
    ncrCode: String(row.ncr_code ?? ''),
    title: String(row.title ?? ''),
    sourceStage: (QMS_NCR_SOURCE_STAGES.includes(String(row.source_stage) as QmsNcrSourceStage)
      ? String(row.source_stage)
      : 'iqc') as QmsNcrSourceStage,
    partCode: String(row.part_code ?? ''),
    partName: String(row.part_name ?? ''),
    whereUsedSummary: String(row.where_used_summary ?? ''),
    lotNo: String(row.lot_no ?? ''),
    defectQty: Number(row.defect_qty ?? 1),
    isExplosionProof: Boolean(row.is_explosion_proof),
    quarantineLocation: String(row.quarantine_location ?? ''),
    description: String(row.description ?? ''),
    status: (QMS_NCR_STATUSES.includes(String(row.status) as QmsNcrStatus)
      ? String(row.status)
      : 'open') as QmsNcrStatus,
    linkedCapaId:
      row.linked_capa_id !== null && row.linked_capa_id !== undefined
        ? Number(row.linked_capa_id)
        : null,
    linkedCapaCode:
      row.linked_capa_code !== null && row.linked_capa_code !== undefined && String(row.linked_capa_code).trim()
        ? String(row.linked_capa_code)
        : null,
    ownerUserId:
      row.owner_user_id !== null && row.owner_user_id !== undefined
        ? String(row.owner_user_id)
        : null,
    ownerName: String(row.owner_name ?? ''),
    voidReason: String(row.void_reason ?? ''),
    rowVersion: Math.max(1, Math.trunc(Number(row.row_version ?? 1)) || 1),
    createdAt: toIsoString(row.created_at ?? row.createdAt),
    updatedAt: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

function mapMrbRow(row: RawRow): QmsMrbReviewRecord {
  return {
    id: Number(row.id ?? 0),
    ncrId: Number(row.ncr_id ?? 0),
    decision: (QMS_MRB_DECISIONS.includes(String(row.decision) as QmsMrbDecision)
      ? String(row.decision)
      : 'rework') as QmsMrbDecision,
    exDualSigned: Boolean(row.ex_dual_signed),
    dualSignReason: String(row.dual_sign_reason ?? ''),
    summary: String(row.summary ?? ''),
    reviewerUserId:
      row.reviewer_user_id !== null && row.reviewer_user_id !== undefined
        ? String(row.reviewer_user_id)
        : null,
    reviewerRoleLabel: String(row.reviewer_role_label ?? '质量工作台成员'),
    reviewerName: String(row.reviewer_name ?? ''),
    reviewedAt: toIsoString(row.reviewed_at ?? row.created_at),
  };
}

function mapCapaRow(row: RawRow): QmsCapaRecord {
  return {
    id: Number(row.id ?? 0),
    capaCode: String(row.capa_code ?? ''),
    title: String(row.title ?? ''),
    mode: (QMS_CAPA_MODES.includes(String(row.mode) as QmsCapaMode)
      ? String(row.mode)
      : 'standard_8d') as QmsCapaMode,
    currentStage: Math.min(8, Math.max(1, Number(row.current_stage ?? 1))),
    sourceNcrId:
      row.source_ncr_id !== null && row.source_ncr_id !== undefined
        ? Number(row.source_ncr_id)
        : null,
    sourceNcrCode: String(row.source_ncr_code ?? ''),
    partCode: String(row.part_code ?? ''),
    lotNo: String(row.lot_no ?? ''),
    occurrenceCause: String(row.occurrence_cause ?? ''),
    escapeCause: String(row.escape_cause ?? ''),
    permanentActions: String(row.permanent_actions ?? ''),
    effectivenessNote: String(row.effectiveness_note ?? ''),
    requiresEcn: Boolean(row.requires_ecn),
    linkedEcnCode: String(row.linked_ecn_code ?? ''),
    linkedEcnStatus: (QMS_ECN_STATUSES.includes(String(row.linked_ecn_status) as QmsEcnStatus)
      ? String(row.linked_ecn_status)
      : 'none') as QmsEcnStatus,
    status: (['open', 'in_progress', 'verifying', 'closed'].includes(String(row.status))
      ? String(row.status)
      : 'open') as QmsCapaStatus,
    ownerUserId:
      row.owner_user_id !== null && row.owner_user_id !== undefined
        ? String(row.owner_user_id)
        : null,
    ownerName: String(row.owner_name ?? ''),
    rowVersion: Math.max(1, Math.trunc(Number(row.row_version ?? 1)) || 1),
    closedAt: row.closed_at ? toIsoString(row.closed_at) : null,
    createdAt: toIsoString(row.created_at ?? row.createdAt),
    updatedAt: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

function generateBusinessCode(prefix: 'NCR' | 'CAPA'): string {
  const year = new Date().getUTCFullYear();
  const suffix = `${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;
  return `${prefix}-${year}-${suffix}`;
}

function cleanText(value: string, maxLen: number): string {
  return redactPiiText(sanitizePlainText(value)).slice(0, maxLen);
}

function cleanCode(value: string, maxLen: number): string {
  return sanitizePlainText(value).slice(0, maxLen);
}

const createNcrSchema = z.object({
  ncrCode: z.string().trim().min(3).max(64).optional(),
  title: z.string().trim().min(2, '请填写不合格品标题').max(200),
  sourceStage: z.enum(QMS_NCR_SOURCE_STAGES).default('iqc'),
  partCode: z.string().trim().min(1, '请填写物料编码').max(100),
  partName: z.string().trim().max(200).default(''),
  whereUsedSummary: z.string().trim().max(1000).default(''),
  lotNo: z.string().trim().max(100).default(''),
  defectQty: z.coerce.number().int().min(1, '不良数量至少为 1').max(10_000_000).default(1),
  isExplosionProof: z.boolean().default(false),
  quarantineLocation: z.string().trim().max(160).default(''),
  description: z.string().trim().max(2000).default(''),
});

const VERSION_CONFLICT_MESSAGE = '该单据已被其他窗口或同事更新，请刷新后再提交';

function assertExpectedVersion(currentVersion: number, expectedVersion: number | undefined): void {
  if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
    throw new QmsAccessError('VERSION_CONFLICT', 409, VERSION_CONFLICT_MESSAGE);
  }
}

const updateNcrSchema = z.object({
  id: z.coerce.number().int().positive(),
  expectedVersion: z.coerce.number().int().positive().optional(),
  title: z.string().trim().min(2).max(200).optional(),
  sourceStage: z.enum(QMS_NCR_SOURCE_STAGES).optional(),
  partCode: z.string().trim().min(1).max(100).optional(),
  partName: z.string().trim().max(200).optional(),
  whereUsedSummary: z.string().trim().max(1000).optional(),
  lotNo: z.string().trim().max(100).optional(),
  defectQty: z.coerce.number().int().min(1).max(10_000_000).optional(),
  isExplosionProof: z.boolean().optional(),
  quarantineLocation: z.string().trim().max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  status: z.enum(['open', 'containment', 'mrb_review', 'rework_verify', 'closed']).optional(),
});

const submitMrbReviewSchema = z.object({
  ncrId: z.coerce.number().int().positive(),
  expectedVersion: z.coerce.number().int().positive().optional(),
  decision: z.enum(QMS_MRB_DECISIONS),
  exDualSigned: z.boolean().default(false),
  dualSignReason: z.string().trim().max(500).default(''),
  summary: z.string().trim().min(2, '请填写 MRB 评审意见摘要').max(1000),
});

const voidNcrSchema = z.object({
  ncrId: z.coerce.number().int().positive(),
  expectedVersion: z.coerce.number().int().positive().optional(),
  reason: z
    .string({
      required_error: '请填写不少于 2 个字的作废原因',
      invalid_type_error: '请填写不少于 2 个字的作废原因',
    })
    .trim()
    .min(2, '请填写不少于 2 个字的作废原因')
    .max(500),
});

const escalateNcrSchema = z.object({
  ncrId: z.coerce.number().int().positive(),
  mode: z.enum(QMS_CAPA_MODES).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  requiresEcn: z.boolean().optional(),
});

const createCapaSchema = z.object({
  capaCode: z.string().trim().min(3).max(64).optional(),
  title: z.string().trim().min(2, '请填写 CAPA 标题').max(200),
  mode: z.enum(QMS_CAPA_MODES).default('standard_8d'),
  currentStage: z.coerce.number().int().min(1).max(8).default(1),
  sourceNcrId: z.coerce.number().int().positive().nullable().optional(),
  partCode: z.string().trim().max(100).default(''),
  lotNo: z.string().trim().max(100).default(''),
  occurrenceCause: z.string().trim().max(2000).default(''),
  escapeCause: z.string().trim().max(2000).default(''),
  permanentActions: z.string().trim().max(2000).default(''),
  effectivenessNote: z.string().trim().max(2000).default(''),
  requiresEcn: z.boolean().default(false),
  linkedEcnCode: z.string().trim().max(80).default(''),
  linkedEcnStatus: z.enum(QMS_ECN_STATUSES).default('none'),
});

const updateCapaSchema = z.object({
  id: z.coerce.number().int().positive(),
  expectedVersion: z.coerce.number().int().positive().optional(),
  title: z.string().trim().min(2).max(200).optional(),
  mode: z.enum(QMS_CAPA_MODES).optional(),
  currentStage: z.coerce.number().int().min(1).max(8).optional(),
  partCode: z.string().trim().max(100).optional(),
  lotNo: z.string().trim().max(100).optional(),
  occurrenceCause: z.string().trim().max(2000).optional(),
  escapeCause: z.string().trim().max(2000).optional(),
  permanentActions: z.string().trim().max(2000).optional(),
  effectivenessNote: z.string().trim().max(2000).optional(),
  requiresEcn: z.boolean().optional(),
  linkedEcnCode: z.string().trim().max(80).optional(),
  linkedEcnStatus: z.enum(QMS_ECN_STATUSES).optional(),
  status: z.enum(['open', 'in_progress', 'verifying']).optional(),
});

const closeCapaSchema = z.object({
  capaId: z.coerce.number().int().positive(),
  expectedVersion: z.coerce.number().int().positive().optional(),
});

function parseOrThrow<S extends z.ZodTypeAny>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message ?? '输入参数校验失败';
    throw new QmsAccessError('VALIDATION_ERROR', 400, firstMsg);
  }
  return parsed.data;
}

export async function listNcrRecords(
  db: Database,
  filters?: {
    search?: string;
    status?: string;
    sourceStage?: string;
    explosionProofOnly?: boolean;
    limit?: number;
    offset?: number;
  },
): Promise<{ items: QmsNcrRecord[]; total: number }> {
  const where: string[] = [];
  const bind: unknown[] = [];
  let idx = 1;

  const search = sanitizePlainText(filters?.search ?? '');
  if (search) {
    where.push(`("ncr_code" ILIKE $${idx} OR "part_code" ILIKE $${idx} OR "title" ILIKE $${idx} OR "lot_no" ILIKE $${idx})`);
    bind.push(`%${search}%`);
    idx += 1;
  }
  if (filters?.status && (QMS_NCR_STATUSES as readonly string[]).includes(filters.status)) {
    where.push(`"status" = $${idx}`);
    bind.push(filters.status);
    idx += 1;
  }
  if (filters?.sourceStage && (QMS_NCR_SOURCE_STAGES as readonly string[]).includes(filters.sourceStage)) {
    where.push(`"source_stage" = $${idx}`);
    bind.push(filters.sourceStage);
    idx += 1;
  }
  if (filters?.explosionProofOnly) {
    where.push(`"is_explosion_proof" = TRUE`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(100, Math.max(1, Math.trunc(filters?.limit ?? 50)));
  const offset = Math.max(0, Math.trunc(filters?.offset ?? 0));

  const countRows = await execSql(db, `SELECT COUNT(*)::int AS total FROM "qms_ncr" ${whereSql}`, bind);
  const total = Number(countRows[0]?.total ?? 0);

  const rows = await execSql(
    db,
    `SELECT * FROM "qms_ncr" ${whereSql} ORDER BY "is_explosion_proof" DESC, "created_at" DESC, "id" DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );
  return { items: rows.map(mapNcrRow), total };
}

export async function getNcrDetail(
  db: Database,
  lookup: { id?: number; ncrCode?: string },
): Promise<{ item: QmsNcrRecord; reviews: QmsMrbReviewRecord[]; linkedCapa: QmsCapaRecord | null }> {
  let rows: RawRow[] = [];
  if (lookup.id && lookup.id > 0) {
    rows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 LIMIT 1`, [lookup.id]);
  } else if (lookup.ncrCode) {
    rows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "ncr_code" = $1 LIMIT 1`, [lookup.ncrCode.trim()]);
  }
  if (!rows.length) {
    throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的不合格品记录');
  }
  const item = mapNcrRow(rows[0]!);
  const reviewRows = await execSql(
    db,
    `SELECT * FROM "qms_mrb_reviews" WHERE "ncr_id" = $1 ORDER BY "reviewed_at" DESC, "id" DESC`,
    [item.id],
  );
  let linkedCapa: QmsCapaRecord | null = null;
  if (item.linkedCapaId) {
    const capaRows = await execSql(db, `SELECT * FROM "qms_capa" WHERE "id" = $1 LIMIT 1`, [item.linkedCapaId]);
    if (capaRows.length) linkedCapa = mapCapaRow(capaRows[0]!);
  }
  return { item, reviews: reviewRows.map(mapMrbRow), linkedCapa };
}

export async function createNcrRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsNcrRecord> {
  const input = parseOrThrow(createNcrSchema, rawInput);
  const ncrCode = cleanCode(input.ncrCode || generateBusinessCode('NCR'), 64);
  const nowIso = new Date().toISOString();

  return withQmsTransaction(db, async (tx) => {
    const inserted = await execSql(
      db,
      `INSERT INTO "qms_ncr" (
        "ncr_code", "title", "source_stage", "part_code", "part_name",
        "where_used_summary", "lot_no", "defect_qty", "is_explosion_proof",
        "quarantine_location", "description", "status", "owner_user_id",
        "owner_name", "created_by_user_id", "created_at", "updated_at", "createdAt", "updatedAt"
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9,
        $10, $11, 'open', $12,
        $13, $12, $14, $14, $14, $14
      ) RETURNING *`,
      [
        ncrCode,
        cleanText(input.title, 200),
        input.sourceStage,
        cleanCode(input.partCode, 100),
        cleanText(input.partName, 200),
        cleanText(input.whereUsedSummary, 1000),
        cleanCode(input.lotNo, 100),
        input.defectQty,
        input.isExplosionProof,
        cleanText(input.quarantineLocation, 160),
        cleanText(input.description, 2000),
        actor.numericUserId,
        cleanText(actor.displayName, 120),
        nowIso,
      ],
      tx,
    );
    const created = mapNcrRow(inserted[0]!);
    await appendQmsAuditLog(
      db,
      {
        eventType: 'ncr_recorded',
        actor,
        entityType: 'qms_ncr',
        entityId: created.ncrCode,
        afterJson: {
          ncrCode: created.ncrCode,
          partCode: created.partCode,
          defectQty: created.defectQty,
          isExplosionProof: created.isExplosionProof,
          status: created.status,
          ownerName: created.ownerName,
        },
        reason: `新建不合格品单 ${created.ncrCode}`,
      },
      tx,
    );
    return created;
  });
}

export async function updateNcrRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsNcrRecord> {
  const input = parseOrThrow(updateNcrSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const existingRows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 FOR UPDATE`, [input.id], tx);
    if (!existingRows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的不合格品记录');
    }
    const before = mapNcrRow(existingRows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status === 'voided' || before.status === 'closed') {
      throw new QmsAccessError('INVALID_STATE', 409, '已关闭或已作废的不合格品单禁止修改');
    }

    const nextIsExplosionProof = input.isExplosionProof ?? before.isExplosionProof;
    const isDowngradingExFlag = before.isExplosionProof && !nextIsExplosionProof;
    if (isDowngradingExFlag && !actor.capabilities.canApproveExConcession) {
      throw new QmsAccessError(
        'EX_FLAG_LOCKED',
        403,
        '防爆安全关键件标识已锁定，禁止普通角色解除防爆标记，仅质量管理员可调整',
      );
    }

    const nowIso = new Date().toISOString();
    const updatedRows = await execSql(
      db,
      `UPDATE "qms_ncr" SET
        "title" = $2,
        "source_stage" = $3,
        "part_code" = $4,
        "part_name" = $5,
        "where_used_summary" = $6,
        "lot_no" = $7,
        "defect_qty" = $8,
        "is_explosion_proof" = $9,
        "quarantine_location" = $10,
        "description" = $11,
        "status" = $12,
        "row_version" = "row_version" + 1,
        "updated_at" = $13,
        "updatedAt" = $13
      WHERE "id" = $1
      RETURNING *`,
      [
        input.id,
        cleanText(input.title ?? before.title, 200),
        input.sourceStage ?? before.sourceStage,
        cleanCode(input.partCode ?? before.partCode, 100),
        cleanText(input.partName ?? before.partName, 200),
        cleanText(input.whereUsedSummary ?? before.whereUsedSummary, 1000),
        cleanCode(input.lotNo ?? before.lotNo, 100),
        input.defectQty ?? before.defectQty,
        nextIsExplosionProof,
        cleanText(input.quarantineLocation ?? before.quarantineLocation, 160),
        cleanText(input.description ?? before.description, 2000),
        input.status ?? before.status,
        nowIso,
      ],
      tx,
    );
    const after = mapNcrRow(updatedRows[0]!);
    await appendQmsAuditLog(
      db,
      {
        eventType: isDowngradingExFlag ? 'sensitive_action' : 'ncr_recorded',
        actor,
        entityType: 'qms_ncr',
        entityId: after.ncrCode,
        beforeJson: { status: before.status, defectQty: before.defectQty, isExplosionProof: before.isExplosionProof },
        afterJson: {
          status: after.status,
          defectQty: after.defectQty,
          isExplosionProof: after.isExplosionProof,
          actorName: actor.displayName,
        },
        reason: isDowngradingExFlag
          ? `质量管理员解除防爆安全件标识 ${after.ncrCode}`
          : `更新不合格品单 ${after.ncrCode}`,
      },
      tx,
    );
    return after;
  });
}

export async function submitMrbReviewRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<{ review: QmsMrbReviewRecord; ncr: QmsNcrRecord }> {
  const input = parseOrThrow(submitMrbReviewSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const ncrRows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 FOR UPDATE`, [input.ncrId], tx);
    if (!ncrRows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的不合格品记录');
    }
    const ncr = mapNcrRow(ncrRows[0]!);
    assertExpectedVersion(ncr.rowVersion, input.expectedVersion);
    if (ncr.status === 'voided' || ncr.status === 'closed') {
      throw new QmsAccessError('INVALID_STATE', 409, '该不合格品单已关闭或已作废，无法继续提交 MRB 评审');
    }

    const isExConcession = ncr.isExplosionProof && input.decision === 'concession';
    if (isExConcession) {
      if (!actor.capabilities.canApproveExConcession) {
        throw new QmsAccessError(
          'EX_CONCESSION_FORBIDDEN',
          403,
          '防爆安全件特采让步为红线受控操作，仅允许质量管理员提供明确双签理由后放行',
        );
      }
      if (!input.exDualSigned || input.dualSignReason.trim().length < 4) {
        throw new QmsAccessError(
          'EX_DUAL_SIGN_REQUIRED',
          400,
          '防爆安全件特采让步必须确认防爆双签并填写不少于 4 个字的双签理由',
        );
      }
    }

    const normalizedExDualSigned = isExConcession;
    const normalizedDualSignReason = isExConcession ? cleanText(input.dualSignReason, 500) : '';

    const nowIso = new Date().toISOString();
    const reviewRows = await execSql(
      db,
      `INSERT INTO "qms_mrb_reviews" (
        "ncr_id", "decision", "ex_dual_signed", "dual_sign_reason", "summary",
        "reviewer_user_id", "reviewer_role_label", "reviewer_name", "reviewed_at", "created_at", "createdAt"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $9)
      RETURNING *`,
      [
        ncr.id,
        input.decision,
        normalizedExDualSigned,
        normalizedDualSignReason,
        cleanText(input.summary, 1000),
        actor.numericUserId,
        actor.roleLabel,
        cleanText(actor.displayName, 120),
        nowIso,
      ],
      tx,
    );
    const review = mapMrbRow(reviewRows[0]!);

    const nextStatus: QmsNcrStatus =
      input.decision === 'rework' || input.decision === 'sort'
        ? 'rework_verify'
        : 'closed';

    const updatedNcrRows = await execSql(
      db,
      `UPDATE "qms_ncr" SET "status" = $2, "row_version" = "row_version" + 1, "updated_at" = $3, "updatedAt" = $3 WHERE "id" = $1 RETURNING *`,
      [ncr.id, nextStatus, nowIso],
      tx,
    );
    const updatedNcr = mapNcrRow(updatedNcrRows[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: isExConcession ? 'sensitive_action' : 'ncr_recorded',
        actor,
        entityType: 'qms_mrb_reviews',
        entityId: ncr.ncrCode,
        beforeJson: { status: ncr.status, isExplosionProof: ncr.isExplosionProof },
        afterJson: {
          status: updatedNcr.status,
          decision: review.decision,
          exDualSigned: review.exDualSigned,
          dualSignReason: review.dualSignReason,
          reviewerUserId: review.reviewerUserId,
          reviewerName: review.reviewerName,
        },
        reason: isExConcession
          ? `防爆安全件特采双签放行：${review.dualSignReason}`
          : `MRB 评审结论(${review.decision})：${review.summary}`,
      },
      tx,
    );

    return { review, ncr: updatedNcr };
  });
}

export async function voidNcrRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsNcrRecord> {
  if (!actor.capabilities.canVoidNcr) {
    throw new QmsAccessError('FORBIDDEN', 403, '仅质量管理员或质量经理可执行不合格品作废操作');
  }
  const input = parseOrThrow(voidNcrSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 FOR UPDATE`, [input.ncrId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的不合格品记录');
    }
    const before = mapNcrRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status === 'voided') {
      throw new QmsAccessError('ALREADY_VOIDED', 409, '该不合格品单已处于作废状态');
    }
    const reason = cleanText(input.reason, 500).trim();
    if (reason.length < 2) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '请填写不少于 2 个字的作废原因');
    }
    const nowIso = new Date().toISOString();
    const updated = await execSql(
      db,
      `UPDATE "qms_ncr" SET "status" = 'voided', "void_reason" = $2, "row_version" = "row_version" + 1, "updated_at" = $3, "updatedAt" = $3 WHERE "id" = $1 RETURNING *`,
      [before.id, reason, nowIso],
      tx,
    );
    const after = mapNcrRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'sensitive_action',
        actor,
        entityType: 'qms_ncr',
        entityId: after.ncrCode,
        beforeJson: { status: before.status, defectQty: before.defectQty, isExplosionProof: before.isExplosionProof },
        afterJson: {
          status: after.status,
          affectedQty: before.defectQty,
          voidReason: reason,
          actorName: actor.displayName,
        },
        reason: `作废不合格品 ${after.ncrCode}（影响数量 ${before.defectQty} 件）：${reason}`,
      },
      tx,
    );
    return after;
  });
}

export async function escalateNcrToCapaRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<{ ncr: QmsNcrRecord; capa: QmsCapaRecord }> {
  const input = parseOrThrow(escalateNcrSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const ncrRows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 FOR UPDATE`, [input.ncrId], tx);
    if (!ncrRows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的不合格品记录');
    }
    const ncr = mapNcrRow(ncrRows[0]!);
    if (ncr.status === 'voided') {
      throw new QmsAccessError('INVALID_STATE', 409, '已作废的不合格品单无法升级为 8D/CAPA');
    }
    if (ncr.linkedCapaId) {
      throw new QmsAccessError(
        'ALREADY_ESCALATED',
        409,
        `该不合格品单已关联纠正预防单 ${ncr.linkedCapaCode ?? ncr.linkedCapaId}`,
      );
    }
    const existingCapaRows = await execSql(
      db,
      `SELECT "id", "capa_code" FROM "qms_capa" WHERE "source_ncr_id" = $1 LIMIT 1`,
      [ncr.id],
      tx,
    );
    if (existingCapaRows.length) {
      throw new QmsAccessError(
        'ALREADY_ESCALATED',
        409,
        `该不合格品单已关联纠正预防单 ${existingCapaRows[0]!.capa_code ?? existingCapaRows[0]!.id}`,
      );
    }

    const capaCode = generateBusinessCode('CAPA');
    const mode: QmsCapaMode = input.mode ?? (ncr.isExplosionProof || ncr.defectQty >= 10 ? 'standard_8d' : 'light_capa');
    const title = cleanText(input.title || `[NCR升级] ${ncr.title}`, 200);
    const requiresEcn = input.requiresEcn ?? ncr.isExplosionProof;
    const nowIso = new Date().toISOString();

    const capaRows = await execSql(
      db,
      `INSERT INTO "qms_capa" (
        "capa_code", "title", "mode", "current_stage",
        "source_ncr_id", "source_ncr_code", "part_code", "lot_no",
        "occurrence_cause", "escape_cause", "permanent_actions", "effectiveness_note",
        "requires_ecn", "linked_ecn_code", "linked_ecn_status", "status",
        "owner_user_id", "owner_name", "created_at", "updated_at", "createdAt", "updatedAt"
      ) VALUES (
        $1, $2, $3, 2,
        $4, $5, $6, $7,
        '', '', '', '',
        $8, '', $9, 'open',
        $10, $11, $12, $12, $12, $12
      ) RETURNING *`,
      [
        capaCode,
        title,
        mode,
        ncr.id,
        ncr.ncrCode,
        ncr.partCode,
        ncr.lotNo,
        requiresEcn,
        requiresEcn ? 'draft' : 'none',
        actor.numericUserId,
        cleanText(actor.displayName, 120),
        nowIso,
      ],
      tx,
    );
    const capa = mapCapaRow(capaRows[0]!);

    const updatedNcrRows = await execSql(
      db,
      `UPDATE "qms_ncr" SET "linked_capa_id" = $2, "linked_capa_code" = $3, "row_version" = "row_version" + 1, "updated_at" = $4, "updatedAt" = $4 WHERE "id" = $1 RETURNING *`,
      [ncr.id, capa.id, capa.capaCode, nowIso],
      tx,
    );
    const updatedNcr = mapNcrRow(updatedNcrRows[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'capa_recorded',
        actor,
        entityType: 'qms_capa',
        entityId: capa.capaCode,
        beforeJson: { sourceNcrCode: ncr.ncrCode },
        afterJson: {
          capaCode: capa.capaCode,
          sourceNcrId: ncr.id,
          mode: capa.mode,
          requiresEcn: capa.requiresEcn,
          ownerName: capa.ownerName,
        },
        reason: `不合格品 ${ncr.ncrCode} 一键升级为 ${capa.capaCode}`,
      },
      tx,
    );

    return { ncr: updatedNcr, capa };
  });
}

export async function listCapaRecords(
  db: Database,
  filters?: {
    search?: string;
    status?: string;
    mode?: string;
    pendingEcnOnly?: boolean;
    limit?: number;
    offset?: number;
  },
): Promise<{ items: QmsCapaRecord[]; total: number }> {
  const where: string[] = [];
  const bind: unknown[] = [];
  let idx = 1;

  const search = sanitizePlainText(filters?.search ?? '');
  if (search) {
    where.push(`("capa_code" ILIKE $${idx} OR "part_code" ILIKE $${idx} OR "title" ILIKE $${idx} OR "linked_ecn_code" ILIKE $${idx})`);
    bind.push(`%${search}%`);
    idx += 1;
  }
  if (filters?.status && ['open', 'in_progress', 'verifying', 'closed'].includes(filters.status)) {
    where.push(`"status" = $${idx}`);
    bind.push(filters.status);
    idx += 1;
  }
  if (filters?.mode && (QMS_CAPA_MODES as readonly string[]).includes(filters.mode)) {
    where.push(`"mode" = $${idx}`);
    bind.push(filters.mode);
    idx += 1;
  }
  if (filters?.pendingEcnOnly) {
    where.push(`"requires_ecn" = TRUE AND "linked_ecn_status" <> 'released' AND "status" <> 'closed'`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(100, Math.max(1, Math.trunc(filters?.limit ?? 50)));
  const offset = Math.max(0, Math.trunc(filters?.offset ?? 0));

  const countRows = await execSql(db, `SELECT COUNT(*)::int AS total FROM "qms_capa" ${whereSql}`, bind);
  const total = Number(countRows[0]?.total ?? 0);

  const rows = await execSql(
    db,
    `SELECT * FROM "qms_capa" ${whereSql} ORDER BY "created_at" DESC, "id" DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );
  return { items: rows.map(mapCapaRow), total };
}

export async function getCapaDetail(
  db: Database,
  lookup: { id?: number; capaCode?: string },
): Promise<{ item: QmsCapaRecord; sourceNcr: QmsNcrRecord | null }> {
  let rows: RawRow[] = [];
  if (lookup.id && lookup.id > 0) {
    rows = await execSql(db, `SELECT * FROM "qms_capa" WHERE "id" = $1 LIMIT 1`, [lookup.id]);
  } else if (lookup.capaCode) {
    rows = await execSql(db, `SELECT * FROM "qms_capa" WHERE "capa_code" = $1 LIMIT 1`, [lookup.capaCode.trim()]);
  }
  if (!rows.length) {
    throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的 8D/CAPA 记录');
  }
  const item = mapCapaRow(rows[0]!);
  let sourceNcr: QmsNcrRecord | null = null;
  if (item.sourceNcrId) {
    const ncrRows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 LIMIT 1`, [item.sourceNcrId]);
    if (ncrRows.length) sourceNcr = mapNcrRow(ncrRows[0]!);
  }
  return { item, sourceNcr };
}

export async function createCapaRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsCapaRecord> {
  const input = parseOrThrow(createCapaSchema, rawInput);
  const capaCode = cleanCode(input.capaCode || generateBusinessCode('CAPA'), 64);
  const nowIso = new Date().toISOString();

  return withQmsTransaction(db, async (tx) => {
    let sourceNcrCode = '';
    if (input.sourceNcrId) {
      const ncrRows = await execSql(
        db,
        `SELECT "id", "ncr_code", "status", "linked_capa_id", "linked_capa_code" FROM "qms_ncr" WHERE "id" = $1 FOR UPDATE`,
        [input.sourceNcrId],
        tx,
      );
      if (!ncrRows.length) {
        throw new QmsAccessError('NOT_FOUND', 404, '关联的来源 NCR 不存在');
      }
      const sourceNcr = ncrRows[0]!;
      if (String(sourceNcr.status ?? '') === 'voided') {
        throw new QmsAccessError('INVALID_STATE', 409, '已作废的不合格品单无法关联新建 8D/CAPA');
      }
      if (sourceNcr.linked_capa_id !== null && sourceNcr.linked_capa_id !== undefined) {
        throw new QmsAccessError(
          'ALREADY_ESCALATED',
          409,
          `来源不合格品单已关联纠正预防单 ${sourceNcr.linked_capa_code ?? sourceNcr.linked_capa_id}，禁止重复关联或覆盖`,
        );
      }
      const existingCapaRows = await execSql(
        db,
        `SELECT "id", "capa_code" FROM "qms_capa" WHERE "source_ncr_id" = $1 LIMIT 1`,
        [input.sourceNcrId],
        tx,
      );
      if (existingCapaRows.length) {
        throw new QmsAccessError(
          'ALREADY_ESCALATED',
          409,
          `来源不合格品单已关联纠正预防单 ${existingCapaRows[0]!.capa_code ?? existingCapaRows[0]!.id}，禁止重复关联或覆盖`,
        );
      }
      sourceNcrCode = String(sourceNcr.ncr_code ?? '');
    }

    const linkedEcnCode = input.requiresEcn ? cleanCode(input.linkedEcnCode, 80) : '';
    const linkedEcnStatus: QmsEcnStatus = input.requiresEcn
      ? (!linkedEcnCode || input.linkedEcnStatus === 'none'
          ? 'draft'
          : input.linkedEcnStatus)
      : 'none';

    const inserted = await execSql(
      db,
      `INSERT INTO "qms_capa" (
        "capa_code", "title", "mode", "current_stage",
        "source_ncr_id", "source_ncr_code", "part_code", "lot_no",
        "occurrence_cause", "escape_cause", "permanent_actions", "effectiveness_note",
        "requires_ecn", "linked_ecn_code", "linked_ecn_status", "status",
        "owner_user_id", "owner_name", "created_at", "updated_at", "createdAt", "updatedAt"
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8,
        $9, $10, $11, $12,
        $13, $14, $15, 'open',
        $16, $17, $18, $18, $18, $18
      ) RETURNING *`,
      [
        capaCode,
        cleanText(input.title, 200),
        input.mode,
        input.currentStage,
        input.sourceNcrId ?? null,
        sourceNcrCode,
        cleanCode(input.partCode, 100),
        cleanCode(input.lotNo, 100),
        cleanText(input.occurrenceCause, 2000),
        cleanText(input.escapeCause, 2000),
        cleanText(input.permanentActions, 2000),
        cleanText(input.effectivenessNote, 2000),
        input.requiresEcn,
        linkedEcnCode,
        linkedEcnStatus,
        actor.numericUserId,
        cleanText(actor.displayName, 120),
        nowIso,
      ],
      tx,
    );
    const created = mapCapaRow(inserted[0]!);

    if (created.sourceNcrId) {
      const updatedNcr = await execSql(
        db,
        `UPDATE "qms_ncr"
         SET "linked_capa_id" = $2, "linked_capa_code" = $3, "row_version" = "row_version" + 1, "updated_at" = $4, "updatedAt" = $4
         WHERE "id" = $1 AND "linked_capa_id" IS NULL
         RETURNING "id"`,
        [created.sourceNcrId, created.id, created.capaCode, nowIso],
        tx,
      );
      if (!updatedNcr.length) {
        throw new QmsAccessError('ALREADY_ESCALATED', 409, '来源不合格品单已关联纠正预防单，禁止重复关联或覆盖');
      }
    }

    await appendQmsAuditLog(
      db,
      {
        eventType: 'capa_recorded',
        actor,
        entityType: 'qms_capa',
        entityId: created.capaCode,
        afterJson: {
          capaCode: created.capaCode,
          mode: created.mode,
          requiresEcn: created.requiresEcn,
          linkedEcnCode: created.linkedEcnCode,
          linkedEcnStatus: created.linkedEcnStatus,
          ownerName: created.ownerName,
        },
        reason: `新建 8D/CAPA 单 ${created.capaCode}`,
      },
      tx,
    );
    return created;
  });
}

export async function updateCapaRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsCapaRecord> {
  const input = parseOrThrow(updateCapaSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const existingRows = await execSql(db, `SELECT * FROM "qms_capa" WHERE "id" = $1 FOR UPDATE`, [input.id], tx);
    if (!existingRows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的 8D/CAPA 记录');
    }
    const before = mapCapaRow(existingRows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status === 'closed') {
      throw new QmsAccessError('INVALID_STATE', 409, '已结案的 8D/CAPA 记录禁止修改');
    }

    const requiresEcn = input.requiresEcn ?? before.requiresEcn;
    const prevLinkedEcnCode = cleanCode(before.linkedEcnCode, 80);
    const nextLinkedEcnCode = requiresEcn
      ? cleanCode(input.linkedEcnCode ?? before.linkedEcnCode, 80)
      : '';
    const ecnCodeChanged =
      requiresEcn &&
      input.linkedEcnCode !== undefined &&
      nextLinkedEcnCode !== prevLinkedEcnCode;

    let linkedEcnStatus: QmsEcnStatus;
    if (!requiresEcn) {
      linkedEcnStatus = 'none';
    } else if (!nextLinkedEcnCode) {
      const candidate = ecnCodeChanged ? 'draft' : (input.linkedEcnStatus ?? before.linkedEcnStatus);
      linkedEcnStatus = candidate === 'none' || candidate === 'released' ? 'draft' : candidate;
    } else if (ecnCodeChanged) {
      // Changing the linked ECN code must invalidate any carried-over 'released' status
      // so an unreleased ECN cannot inherit the previous ECN's release gate.
      const candidate = input.linkedEcnStatus;
      linkedEcnStatus =
        !candidate || candidate === 'none' || candidate === 'released'
          ? 'draft'
          : candidate;
    } else {
      const candidate = input.linkedEcnStatus ?? before.linkedEcnStatus;
      linkedEcnStatus = candidate === 'none' ? 'draft' : candidate;
    }
    const nextStage = input.currentStage ?? before.currentStage;
    const nextStatus: QmsCapaStatus =
      input.status ?? (nextStage >= 7 ? 'verifying' : nextStage >= 2 ? 'in_progress' : before.status);
    const nowIso = new Date().toISOString();

    const updatedRows = await execSql(
      db,
      `UPDATE "qms_capa" SET
        "title" = $2,
        "mode" = $3,
        "current_stage" = $4,
        "part_code" = $5,
        "lot_no" = $6,
        "occurrence_cause" = $7,
        "escape_cause" = $8,
        "permanent_actions" = $9,
        "effectiveness_note" = $10,
        "requires_ecn" = $11,
        "linked_ecn_code" = $12,
        "linked_ecn_status" = $13,
        "status" = $14,
        "row_version" = "row_version" + 1,
        "updated_at" = $15,
        "updatedAt" = $15
      WHERE "id" = $1
      RETURNING *`,
      [
        input.id,
        cleanText(input.title ?? before.title, 200),
        input.mode ?? before.mode,
        nextStage,
        cleanCode(input.partCode ?? before.partCode, 100),
        cleanCode(input.lotNo ?? before.lotNo, 100),
        cleanText(input.occurrenceCause ?? before.occurrenceCause, 2000),
        cleanText(input.escapeCause ?? before.escapeCause, 2000),
        cleanText(input.permanentActions ?? before.permanentActions, 2000),
        cleanText(input.effectivenessNote ?? before.effectivenessNote, 2000),
        requiresEcn,
        nextLinkedEcnCode,
        linkedEcnStatus,
        nextStatus,
        nowIso,
      ],
      tx,
    );
    const after = mapCapaRow(updatedRows[0]!);
    await appendQmsAuditLog(
      db,
      {
        eventType: 'capa_recorded',
        actor,
        entityType: 'qms_capa',
        entityId: after.capaCode,
        beforeJson: {
          currentStage: before.currentStage,
          linkedEcnCode: before.linkedEcnCode,
          linkedEcnStatus: before.linkedEcnStatus,
          status: before.status,
        },
        afterJson: {
          currentStage: after.currentStage,
          linkedEcnCode: after.linkedEcnCode,
          linkedEcnStatus: after.linkedEcnStatus,
          status: after.status,
          actorName: actor.displayName,
        },
        reason: `更新 8D/CAPA 单 ${after.capaCode}`,
      },
      tx,
    );
    return after;
  });
}

export async function closeCapaRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsCapaRecord> {
  const input = parseOrThrow(closeCapaSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_capa" WHERE "id" = $1 FOR UPDATE`, [input.capaId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的 8D/CAPA 记录');
    }
    const before = mapCapaRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status === 'closed') {
      throw new QmsAccessError('ALREADY_CLOSED', 409, '该 8D/CAPA 记录已完成结案');
    }

    // Hard closure gate: CAPA requiring ECN cannot close until a linked PLM ECN is specified and released.
    if (before.requiresEcn && (!before.linkedEcnCode.trim() || before.linkedEcnStatus !== 'released')) {
      const ecnStatusLabel = QMS_ECN_STATUS_LABELS[before.linkedEcnStatus] ?? before.linkedEcnStatus;
      const ecnRef = before.linkedEcnCode.trim()
        ? `（${before.linkedEcnCode.trim()}，当前状态：${ecnStatusLabel}）`
        : `（未填写关联 ECN 编号，当前状态：${ecnStatusLabel}）`;
      throw new QmsAccessError(
        'ECN_NOT_RELEASED',
        409,
        `关联的 PLM 工程变更 ECN 尚未发布${ecnRef}，禁止 CAPA 结案。请待图纸/工艺变更正式发布后再执行结案。`,
      );
    }

    if (!before.occurrenceCause.trim() || !before.permanentActions.trim() || !before.effectivenessNote.trim()) {
      throw new QmsAccessError(
        'CAPA_INCOMPLETE',
        400,
        '结案前必须完整填写发生原因（5-Why）、永久措施摘要及有效性验证结论',
      );
    }

    const nowIso = new Date().toISOString();
    const updated = await execSql(
      db,
      `UPDATE "qms_capa" SET
        "status" = 'closed',
        "current_stage" = 8,
        "row_version" = "row_version" + 1,
        "closed_at" = $2,
        "updated_at" = $2,
        "updatedAt" = $2
      WHERE "id" = $1
      RETURNING *`,
      [before.id, nowIso],
      tx,
    );
    const after = mapCapaRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'capa_recorded',
        actor,
        entityType: 'qms_capa',
        entityId: after.capaCode,
        beforeJson: { status: before.status, currentStage: before.currentStage, linkedEcnStatus: before.linkedEcnStatus },
        afterJson: {
          status: after.status,
          currentStage: after.currentStage,
          linkedEcnStatus: after.linkedEcnStatus,
          actorName: actor.displayName,
        },
        reason: `8D/CAPA ${after.capaCode} 校验通过并结案`,
      },
      tx,
    );
    return after;
  });
}

export async function getQmsDashboardSummary(db: Database): Promise<QmsDashboardSummary> {
  const ncrStatsRows = await execSql(
    db,
    `SELECT
      COUNT(*)::int AS total_ncr,
      COUNT(*) FILTER (WHERE "status" NOT IN ('closed', 'voided'))::int AS open_ncr,
      COUNT(*) FILTER (WHERE "is_explosion_proof" = TRUE AND "status" NOT IN ('closed', 'voided'))::int AS ex_red_ncr
    FROM "qms_ncr"`,
  );
  const capaStatsRows = await execSql(
    db,
    `SELECT
      COUNT(*)::int AS total_capa,
      COUNT(*) FILTER (WHERE "status" <> 'closed')::int AS open_capa,
      COUNT(*) FILTER (WHERE "requires_ecn" = TRUE AND "linked_ecn_status" <> 'released' AND "status" <> 'closed')::int AS pending_ecn_capa
    FROM "qms_capa"`,
  );

  const exNcrRows = await execSql(
    db,
    `SELECT "id", "ncr_code", "title", "part_code", "defect_qty", "status"
     FROM "qms_ncr"
     WHERE "is_explosion_proof" = TRUE AND "status" NOT IN ('closed', 'voided')
     ORDER BY "created_at" DESC, "id" DESC
     LIMIT 6`,
  );

  const pendingEcnRows = await execSql(
    db,
    `SELECT "id", "capa_code", "title", "part_code", "linked_ecn_code", "linked_ecn_status", "status"
     FROM "qms_capa"
     WHERE "requires_ecn" = TRUE AND "status" <> 'closed'
     ORDER BY CASE WHEN "linked_ecn_status" <> 'released' THEN 0 ELSE 1 END, "created_at" DESC, "id" DESC
     LIMIT 8`,
  );

  const highPriorityAlerts: QmsDashboardAlert[] = [];
  for (const row of exNcrRows) {
    const id = Number(row.id);
    const code = String(row.ncr_code ?? '');
    highPriorityAlerts.push({
      id: `ncr:${id}`,
      entityType: 'ncr',
      entityId: id,
      code,
      title: String(row.title ?? ''),
      partCode: String(row.part_code ?? ''),
      severity: 'danger',
      reason: `防爆安全件在途异常（不良 ${Number(row.defect_qty ?? 1)} 件），禁止普通特采`,
      path: `${QMS_ROUTES.ncr}?detail=${id}`,
    });
  }
  for (const row of pendingEcnRows) {
    if (String(row.linked_ecn_status ?? 'none') === 'released') continue;
    const id = Number(row.id);
    const code = String(row.capa_code ?? '');
    const ecnCode = String(row.linked_ecn_code ?? '').trim();
    const ecnLabel = QMS_ECN_STATUS_LABELS[String(row.linked_ecn_status) as QmsEcnStatus] ?? '未发布';
    highPriorityAlerts.push({
      id: `capa:${id}`,
      entityType: 'capa',
      entityId: id,
      code,
      title: String(row.title ?? ''),
      partCode: String(row.part_code ?? ''),
      severity: 'warn',
      reason: `待 PLM 工程变更${ecnCode ? ` ${ecnCode}` : ''}发布解锁（当前：${ecnLabel}）`,
      path: `${QMS_ROUTES.capa}?detail=${id}`,
    });
  }

  const ecnGatePulses: QmsEcnGatePulse[] = pendingEcnRows.map((row) => ({
    capaId: Number(row.id),
    capaCode: String(row.capa_code ?? ''),
    title: String(row.title ?? ''),
    linkedEcnCode: String(row.linked_ecn_code ?? ''),
    linkedEcnStatus: (QMS_ECN_STATUSES.includes(String(row.linked_ecn_status) as QmsEcnStatus)
      ? String(row.linked_ecn_status)
      : 'draft') as QmsEcnStatus,
    status: (['open', 'in_progress', 'verifying', 'closed'].includes(String(row.status))
      ? String(row.status)
      : 'open') as QmsCapaStatus,
  }));

  return {
    openNcrCount: Number(ncrStatsRows[0]?.open_ncr ?? 0),
    explosionProofRedCount: Number(ncrStatsRows[0]?.ex_red_ncr ?? 0),
    openCapaCount: Number(capaStatsRows[0]?.open_capa ?? 0),
    pendingEcnCapaCount: Number(capaStatsRows[0]?.pending_ecn_capa ?? 0),
    totalNcrCount: Number(ncrStatsRows[0]?.total_ncr ?? 0),
    totalCapaCount: Number(capaStatsRows[0]?.total_capa ?? 0),
    highPriorityAlerts: highPriorityAlerts.slice(0, 10),
    ecnGatePulses,
  };
}

export async function searchQmsRecords(
  db: Database,
  rawQuery: string,
  signal?: AbortSignal,
): Promise<ShellSearchResult[]> {
  if (signal?.aborted) {
    const err = new Error('质量工作台检索已取消');
    err.name = 'AbortError';
    throw err;
  }
  const normalized = sanitizePlainText(rawQuery).trim();
  if (!normalized || hasContactData(normalized)) return [];

  const pattern = `%${normalized}%`;
  const [ncrRows, capaRows] = await Promise.all([
    execSql(
      db,
      `SELECT "id", "ncr_code", "title", "part_code", "status"
       FROM "qms_ncr"
       WHERE "ncr_code" ILIKE $1 OR "part_code" ILIKE $1 OR "title" ILIKE $1
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT 10`,
      [pattern],
    ),
    execSql(
      db,
      `SELECT "id", "capa_code", "title", "part_code", "status"
       FROM "qms_capa"
       WHERE "capa_code" ILIKE $1 OR "part_code" ILIKE $1 OR "title" ILIKE $1
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT 10`,
      [pattern],
    ),
  ]);

  if (signal?.aborted) {
    const err = new Error('质量工作台检索已取消');
    err.name = 'AbortError';
    throw err;
  }

  const results: ShellSearchResult[] = [];
  for (const row of ncrRows) {
    const id = Number(row.id);
    const code = sanitizePlainText(String(row.ncr_code ?? ''));
    const title = redactPiiText(String(row.title ?? ''));
    const partCode = sanitizePlainText(String(row.part_code ?? ''));
    const candidate: ShellSearchResult = {
      id: `qms:ncr:${id}`,
      label: `${code} ${title}`.trim().slice(0, 100),
      path: `${QMS_ROUTES.ncr}?detail=${id}`,
      detail: `不合格品 · 物料 ${partCode}`.slice(0, 200),
    };
    if (!hasContactData(candidate.label) && !hasContactData(candidate.detail ?? '')) {
      results.push(candidate);
    }
    if (results.length >= 10) return results;
  }

  for (const row of capaRows) {
    const id = Number(row.id);
    const code = sanitizePlainText(String(row.capa_code ?? ''));
    const title = redactPiiText(String(row.title ?? ''));
    const partCode = sanitizePlainText(String(row.part_code ?? ''));
    const candidate: ShellSearchResult = {
      id: `qms:capa:${id}`,
      label: `${code} ${title}`.trim().slice(0, 100),
      path: `${QMS_ROUTES.capa}?detail=${id}`,
      detail: `纠正预防 · 物料 ${partCode}`.slice(0, 200),
    };
    if (!hasContactData(candidate.label) && !hasContactData(candidate.detail ?? '')) {
      results.push(candidate);
    }
    if (results.length >= 10) return results;
  }

  return results;
}

export async function getQmsPendingSummary(db: Database): Promise<ShellPendingSummary> {
  const summary = await getQmsDashboardSummary(db);
  const items: ShellPendingSummary['items'] = [];
  if (summary.openNcrCount > 0) {
    items.push({
      id: 'qms:ncr-open',
      label: '在途不合格品',
      path: QMS_ROUTES.ncr,
      count: summary.openNcrCount,
    });
  }
  if (summary.explosionProofRedCount > 0) {
    items.push({
      id: 'qms:ncr-ex-red',
      label: '防爆件红灯预警',
      path: QMS_ROUTES.ncr,
      count: summary.explosionProofRedCount,
    });
  }
  if (summary.openCapaCount > 0) {
    items.push({
      id: 'qms:capa-open',
      label: '在途 8D/CAPA',
      path: QMS_ROUTES.capa,
      count: summary.openCapaCount,
    });
  }
  if (summary.pendingEcnCapaCount > 0) {
    items.push({
      id: 'qms:capa-ecn-pending',
      label: '待 ECN 解锁 CAPA',
      path: QMS_ROUTES.capa,
      count: summary.pendingEcnCapaCount,
    });
  }
  return {
    count: summary.openNcrCount + summary.openCapaCount,
    items,
  };
}
