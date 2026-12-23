import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  hasContactData,
  type ShellPendingSummary,
  type ShellSearchResult,
} from '../../../workbench-shell/src/shared/registration';
import {
  QMS_CAPA_MODES,
  QMS_CAPA_STATUSES,
  QMS_ECN_STATUS_LABELS,
  QMS_ECN_STATUSES,
  QMS_MRB_DECISIONS,
  QMS_NCR_SOURCE_STAGES,
  QMS_NCR_STATUSES,
  QMS_SCAR_STATUSES,
  QMS_TRAINING_DOC_SOURCE_LABELS,
  QMS_TRAINING_DOC_SOURCES,
  QMS_TRAINING_TASK_STATUSES,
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
  type QmsPaginatedResult,
  type QmsScarRecord,
  type QmsScarStatus,
  type QmsTrainingDocRecord,
  type QmsTrainingDocSource,
  type QmsTrainingEvidenceExport,
  type QmsTrainingEvidenceItem,
  type QmsTrainingMatrixRow,
  type QmsTrainingSubscriptionRecord,
  type QmsTrainingTaskRecord,
  type QmsTrainingTaskStatus,
} from '../shared/types';
import { QMS_ROUTES } from '../shared/shell-domain';
import {
  appendQmsAuditLog,
  QmsAccessError,
  redactPiiText,
  sanitizePlainText,
  type TrustedQmsActor,
} from './access-control';
import { issueDecisionProof } from './services/decisionProof';
import { execSql, withQmsTransaction } from './db';
import { readScarVerification } from './platform-settings';
import { insertTimestamps } from './timestamps';
import { createPlmEcr, lookupPartPlmContext, requireBridge, requireEffectiveEcn, type PlmBridge } from './plm-bridge';

type RawRow = Record<string, unknown>;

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
    plmExLocked: Boolean(row.plm_ex_locked),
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

export function mapCapaRow(row: RawRow): QmsCapaRecord {
  return {
    id: Number(row.id ?? 0),
    capaCode: String(row.capa_code ?? ''),
    serialNo: String(row.serial_no ?? ''),
    exProof: Boolean(row.ex_proof),
    linkedPlmIssueCode: row.linked_plm_issue_code ? String(row.linked_plm_issue_code) : null,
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
    linkedEcrNo: String(row.linked_ecr_no ?? ''),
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

function parseStringArrayJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((item) => String(item ?? '').trim())
          .filter(Boolean),
      ),
    );
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((item) => String(item ?? '').trim())
          .filter(Boolean),
      ),
    );
  } catch {
    return [];
  }
}

function mapScarRow(row: RawRow): QmsScarRecord {
  const tokenExpiresAt = row.token_expires_at ? toIsoString(row.token_expires_at) : null;
  const hasHash = Boolean(row.reply_token_hash && String(row.reply_token_hash).trim());
  const expiresMs = tokenExpiresAt ? Date.parse(tokenExpiresAt) : NaN;
  const hasActiveReplyToken = hasHash && (!tokenExpiresAt || (Number.isFinite(expiresMs) && expiresMs > Date.now()));
  return {
    id: Number(row.id ?? 0),
    scarCode: String(row.scar_code ?? ''),
    title: String(row.title ?? ''),
    supplierName: String(row.supplier_name ?? ''),
    supplierCode: String(row.supplier_code ?? ''),
    sourceNcrId:
      row.source_ncr_id !== null && row.source_ncr_id !== undefined
        ? Number(row.source_ncr_id)
        : null,
    sourceNcrCode: String(row.source_ncr_code ?? ''),
    partCode: String(row.part_code ?? ''),
    problemDescription: String(row.problem_description ?? ''),
    dueAt: row.due_at ? toIsoString(row.due_at) : null,
    status: (QMS_SCAR_STATUSES.includes(String(row.status) as QmsScarStatus)
      ? String(row.status)
      : 'draft') as QmsScarStatus,
    containmentAction: String(row.containment_action ?? ''),
    rootCause: String(row.root_cause ?? ''),
    correctiveAction: String(row.corrective_action ?? ''),
    preventiveAction: String(row.preventive_action ?? ''),
    sqeReviewNote: String(row.sqe_review_note ?? ''),
    rejectCount: Math.max(0, Math.trunc(Number(row.reject_count ?? 0)) || 0),
    consecutivePassLots: Math.max(0, Math.trunc(Number(row.consecutive_pass_lots ?? 0)) || 0),
    recordedLots: parseStringArrayJson(row.recorded_lots_json),
    hasActiveReplyToken,
    tokenExpiresAt,
    cancelReason: String(row.cancel_reason ?? ''),
    createdByUserId:
      row.created_by_user_id !== null && row.created_by_user_id !== undefined
        ? String(row.created_by_user_id)
        : null,
    createdByName: String(row.created_by_name ?? ''),
    ownerUserId:
      row.owner_user_id !== null && row.owner_user_id !== undefined
        ? String(row.owner_user_id)
        : null,
    ownerName: String(row.owner_name ?? ''),
    rowVersion: Math.max(1, Math.trunc(Number(row.row_version ?? 1)) || 1),
    issuedAt: row.issued_at ? toIsoString(row.issued_at) : null,
    repliedAt: row.replied_at ? toIsoString(row.replied_at) : null,
    closedAt: row.closed_at ? toIsoString(row.closed_at) : null,
    createdAt: toIsoString(row.created_at ?? row.createdAt),
    updatedAt: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

function generateBusinessCode(prefix: 'NCR' | 'CAPA' | 'SCAR'): string {
  const year = new Date().getUTCFullYear();
  const suffix = `${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;
  return `${prefix}-${year}-${suffix}`;
}

function hashReplyToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function verifyReplyTokenHash(rawToken: string, storedHash: string): boolean {
  const computed = hashReplyToken(rawToken);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function resolvePagination(filters?: {
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
}): { page: number; pageSize: number; limit: number; offset: number } {
  const rawSize = filters?.pageSize ?? filters?.limit ?? 50;
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(rawSize) || 50)));
  if (filters?.page !== undefined && Number.isFinite(Number(filters.page))) {
    const page = Math.max(1, Math.trunc(Number(filters.page) || 1));
    return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
  }
  if (filters?.offset !== undefined && Number.isFinite(Number(filters.offset))) {
    const offset = Math.max(0, Math.trunc(Number(filters.offset) || 0));
    const page = Math.floor(offset / pageSize) + 1;
    return { page, pageSize, limit: pageSize, offset };
  }
  return { page: 1, pageSize, limit: pageSize, offset: 0 };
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
  status: z.enum(QMS_CAPA_STATUSES).optional(),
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
    page?: number;
    pageSize?: number;
    limit?: number;
    offset?: number;
  },
): Promise<QmsPaginatedResult<QmsNcrRecord>> {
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
  const { page, pageSize, limit, offset } = resolvePagination(filters);

  const countRows = await execSql(db, `SELECT COUNT(*)::int AS total FROM "qms_ncr" ${whereSql}`, bind);
  const total = Number(countRows[0]?.total ?? 0);

  const rows = await execSql(
    db,
    `SELECT * FROM "qms_ncr" ${whereSql} ORDER BY "is_explosion_proof" DESC, "created_at" DESC, "id" DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );
  return { items: rows.map(mapNcrRow), total, page, pageSize };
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

async function ncrPlmContext(bridge: PlmBridge | undefined, partCode?: string) {
  if (!bridge || !partCode) return;
  // Local recording remains available when RD is offline or denies access.
  return lookupPartPlmContext(bridge, cleanCode(partCode, 100)).catch(() => undefined);
}

export async function createNcrRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
  bridge?: PlmBridge,
): Promise<QmsNcrRecord> {
  const input = parseOrThrow(createNcrSchema, rawInput);
  const plm = await ncrPlmContext(bridge, input.partCode);
  return withQmsTransaction(db, tx => insertNcr(db, actor, input, tx, plm));
}

export function createInspectionNcr(db: Database, actor: TrustedQmsActor, raw: unknown, tx: unknown) {
  const input = parseOrThrow(createNcrSchema, raw);
  return insertNcr(db, actor, input, tx, undefined, input.isExplosionProof);
}

async function insertNcr(
  db: Database, actor: TrustedQmsActor, input: z.output<typeof createNcrSchema>, tx: unknown,
  plm?: Awaited<ReturnType<typeof ncrPlmContext>>, inspectionExLocked = false,
) {
  const ncrCode = cleanCode(input.ncrCode || generateBusinessCode('NCR'), 64);
  const nowIso = new Date().toISOString();

  const timestamps = await insertTimestamps(db, 'qms_ncr', tx, 'created_at', 'updated_at');
  const inserted = await execSql(
    db,
    `INSERT INTO "qms_ncr" (
      "ncr_code", "title", "source_stage", "part_code", "part_name",
      "where_used_summary", "lot_no", "defect_qty", "is_explosion_proof",
      "quarantine_location", "description", "status", "owner_user_id",
      "owner_name", "created_by_user_id", "created_at", "updated_at", "plm_ex_locked"${timestamps.columns}
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9,
      $10, $11, 'open', $12,
      $13, $12, $14, $14, $15${timestamps.values}
    ) RETURNING *`,
    [
      ncrCode,
      cleanText(input.title, 200),
      input.sourceStage,
      cleanCode(input.partCode, 100),
      cleanText(input.partName, 200),
      cleanText(plm?.affectedProducts.join('、') || input.whereUsedSummary, 1000),
      cleanCode(input.lotNo, 100),
      input.defectQty,
      plm?.exProof || input.isExplosionProof,
      cleanText(input.quarantineLocation, 160),
      cleanText(input.description, 2000),
      actor.numericUserId,
      cleanText(actor.displayName, 120),
      nowIso,
      inspectionExLocked || (plm?.exProof ?? false),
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
        plm,
        status: created.status,
        ownerName: created.ownerName,
      },
      reason: `新建不合格品单 ${created.ncrCode}`,
    },
    tx,
  );
  return created;

}

export async function updateNcrRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
  bridge?: PlmBridge,
): Promise<QmsNcrRecord> {
  const input = parseOrThrow(updateNcrSchema, rawInput);
  const plm = await ncrPlmContext(bridge, input.partCode);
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

    const plmExLocked = Boolean(before.plmExLocked || plm?.exProof);
    const nextIsExplosionProof = plmExLocked || (input.isExplosionProof ?? before.isExplosionProof);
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
        "plm_ex_locked" = $14,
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
        cleanText(plm?.affectedProducts.join('、') || (input.whereUsedSummary ?? before.whereUsedSummary), 1000),
        cleanCode(input.lotNo ?? before.lotNo, 100),
        input.defectQty ?? before.defectQty,
        nextIsExplosionProof,
        cleanText(input.quarantineLocation ?? before.quarantineLocation, 160),
        cleanText(input.description ?? before.description, 2000),
        input.status ?? before.status,
        nowIso,
        plmExLocked,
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
          plm,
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
    const timestamps = await insertTimestamps(db, 'qms_mrb_reviews', tx, 'created_at');
    const reviewRows = await execSql(
      db,
      `INSERT INTO "qms_mrb_reviews" (
        "ncr_id", "decision", "ex_dual_signed", "dual_sign_reason", "summary",
        "reviewer_user_id", "reviewer_role_label", "reviewer_name", "reviewed_at", "created_at"${timestamps.columns}
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9${timestamps.values})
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

    if (ncr.isExplosionProof) {
      await issueDecisionProof(db, tx, actor, {
        decisionType: 'mrb_ex_release', subjectType: 'qms_ncr', subjectId: ncr.id, subjectCode: ncr.ncrCode,
        trustLevel: 'constitutional_proven', verdict: isExConcession ? 'pass' : 'blocked',
        inputSnapshotJson: {
          reviewId: review.id, partCode: ncr.partCode, lotNo: ncr.lotNo, decision: review.decision,
          dualSignReason: review.dualSignReason, rowVersion: ncr.rowVersion,
        },
        checksJson: { exProof: true, exDualSigned: review.exDualSigned, canApprove: actor.capabilities.canApproveExConcession },
      });
    }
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

    const timestamps = await insertTimestamps(db, 'qms_capa', tx, 'created_at', 'updated_at');
    const capaRows = await execSql(
      db,
      `INSERT INTO "qms_capa" (
        "capa_code", "title", "mode", "current_stage",
        "source_ncr_id", "source_ncr_code", "part_code", "lot_no",
        "occurrence_cause", "escape_cause", "permanent_actions", "effectiveness_note",
        "requires_ecn", "linked_ecn_code", "linked_ecn_status", "status",
        "owner_user_id", "owner_name", "created_at", "updated_at"${timestamps.columns}
      ) VALUES (
        $1, $2, $3, 2,
        $4, $5, $6, $7,
        '', '', '', '',
        $8, '', $9, 'open',
        $10, $11, $12, $12${timestamps.values}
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
    page?: number;
    pageSize?: number;
    limit?: number;
    offset?: number;
  },
): Promise<QmsPaginatedResult<QmsCapaRecord>> {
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
  const { page, pageSize, limit, offset } = resolvePagination(filters);

  const countRows = await execSql(db, `SELECT COUNT(*)::int AS total FROM "qms_capa" ${whereSql}`, bind);
  const total = Number(countRows[0]?.total ?? 0);

  const rows = await execSql(
    db,
    `SELECT * FROM "qms_capa" ${whereSql} ORDER BY "created_at" DESC, "id" DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );
  return { items: rows.map(mapCapaRow), total, page, pageSize };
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

    const timestamps = await insertTimestamps(db, 'qms_capa', tx, 'created_at', 'updated_at');
    const inserted = await execSql(
      db,
      `INSERT INTO "qms_capa" (
        "capa_code", "title", "mode", "current_stage",
        "source_ncr_id", "source_ncr_code", "part_code", "lot_no",
        "occurrence_cause", "escape_cause", "permanent_actions", "effectiveness_note",
        "requires_ecn", "linked_ecn_code", "linked_ecn_status", "status",
        "owner_user_id", "owner_name", "created_at", "updated_at"${timestamps.columns}
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8,
        $9, $10, $11, $12,
        $13, $14, $15, 'open',
        $16, $17, $18, $18${timestamps.values}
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
  bridge?: PlmBridge,
): Promise<QmsCapaRecord> {
  const input = parseOrThrow(updateCapaSchema, rawInput);
  // Closure always checks the saved row. Inline edits cannot override the ECN gate.
  if (input.status === 'closed') {
    return closeCapaRecord(db, actor, { capaId: input.id, expectedVersion: input.expectedVersion }, bridge);
  }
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

const launchEcrSchema = z.object({
  capaId: z.number().int().positive().safe(),
  expectedVersion: z.number().int().positive().safe(),
}).strict();

export async function launchCapaEcr(db: Database, actor: TrustedQmsActor, rawInput: unknown, bridge?: PlmBridge) {
  const input = parseOrThrow(launchEcrSchema, rawInput);
  return withQmsTransaction(db, async (tx) => {
    const [row] = await execSql(db, 'SELECT * FROM "qms_capa" WHERE "id" = $1 FOR UPDATE', [input.capaId], tx);
    if (!row) throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的 8D/CAPA 记录');
    const before = mapCapaRow(row);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.linkedEcrNo) return { item: before, ecrNo: before.linkedEcrNo, idempotent: true };
    if (before.status === 'closed') throw new QmsAccessError('ALREADY_CLOSED', 409, '已结案的 CAPA 不能发起 ECR');
    const ecr = await createPlmEcr(requireBridge(bridge), before);
    const [updated] = await execSql(db, `UPDATE "qms_capa" SET
      "linked_ecr_no" = $2, "row_version" = "row_version" + 1, "updated_at" = NOW(), "updatedAt" = NOW()
      WHERE "id" = $1 RETURNING *`, [before.id, ecr.ecrNo], tx);
    const item = mapCapaRow(updated);
    await appendQmsAuditLog(db, {
      eventType: 'capa_recorded', actor, entityType: 'qms_capa', entityId: before.capaCode,
      afterJson: { linkedEcrNo: ecr.ecrNo, ecrStatus: ecr.status, rowVersion: item.rowVersion },
      reason: `CAPA ${before.capaCode} 发起 PLM ECR ${ecr.ecrNo}`,
    }, tx);
    return { item, ...ecr, idempotent: false };
  });
}

export async function closeCapaRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
  bridge?: PlmBridge,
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
    const liveCheck = before.requiresEcn && before.linkedEcnCode.trim() && bridge;
    if (liveCheck) {
      await requireEffectiveEcn(liveCheck, before.linkedEcnCode.trim());
    } else if (before.requiresEcn && (!before.linkedEcnCode.trim() || before.linkedEcnStatus !== 'released')) {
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
        "linked_ecn_status" = CASE WHEN "requires_ecn" THEN 'released' ELSE "linked_ecn_status" END,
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
          ...(liveCheck && { verifiedPlmEcn: before.linkedEcnCode }),
          actorName: actor.displayName,
        },
        reason: `8D/CAPA ${after.capaCode} 校验通过并结案`,
      },
      tx,
    );
    if (after.requiresEcn) {
      await issueDecisionProof(db, tx, actor, {
        decisionType: 'capa_ecn_close', subjectType: 'qms_capa', subjectId: after.id, subjectCode: after.capaCode,
        verdict: 'pass', trustLevel: 'constitutional_proven',
        inputSnapshotJson: {
          ecnCode: before.linkedEcnCode, linkedEcnStatus: before.linkedEcnStatus, rowVersion: before.rowVersion,
          occurrenceCause: before.occurrenceCause, permanentActions: before.permanentActions,
          effectivenessNote: before.effectivenessNote,
        },
        checksJson: { ecnReleased: true, liveCheck: Boolean(liveCheck), complete: true },
      });
    }
    return after;
  });
}

const createScarSchema = z.object({
  scarCode: z.string().trim().min(3).max(64).optional(),
  title: z.string().trim().max(200).optional(),
  supplierName: z
    .string({
      required_error: '请填写供应商名称',
      invalid_type_error: '请填写供应商名称',
    })
    .trim()
    .min(2, '请填写供应商名称（至少 2 个字）')
    .max(160),
  supplierCode: z.string().trim().max(80).default(''),
  sourceNcrId: z.coerce.number().int().positive().nullable().optional(),
  partCode: z.string().trim().max(100).optional(),
  problemDescription: z.string().trim().max(2000).optional(),
  dueAt: z.string().trim().max(64).nullable().optional(),
});

const scarIdSchema = z
  .object({
    scarId: z.coerce.number().int().positive().optional(),
    id: z.coerce.number().int().positive().optional(),
  })
  .refine((v) => Boolean(v.scarId ?? v.id), { message: '缺少有效的 SCAR 单据 ID' });

const issueScarSchema = scarIdSchema.and(
  z.object({
    expectedVersion: z.coerce.number().int().positive().optional(),
    expiresInHours: z.coerce.number().int().min(1).max(720).default(72),
  }),
);

const recordSupplierReplySchema = scarIdSchema.and(
  z.object({
    expectedVersion: z.coerce.number().int().positive().optional(),
    replyToken: z.string().trim().max(256).optional(),
    containmentAction: z.string().trim().min(2, '请填写围堵措施').max(2000),
    rootCause: z.string().trim().min(2, '请填写根因分析').max(2000),
    correctiveAction: z.string().trim().min(2, '请填写纠正措施').max(2000),
    preventiveAction: z.string().trim().min(2, '请填写预防措施').max(2000),
  }),
);

const reviewScarSchema = scarIdSchema.and(
  z.object({
    expectedVersion: z.coerce.number().int().positive().optional(),
    decision: z.enum(['approve', 'reject']),
    reviewNote: z.string().trim().max(1000).default(''),
  }),
);

const recordLotResultSchema = scarIdSchema.and(
  z.object({
    expectedVersion: z.coerce.number().int().positive().optional(),
    passed: z.boolean(),
    lotNo: z.string().trim().max(100).default(''),
    note: z.string().trim().max(500).default(''),
  }),
);

const closeScarSchema = scarIdSchema.and(
  z.object({
    expectedVersion: z.coerce.number().int().positive().optional(),
  }),
);

const cancelScarSchema = scarIdSchema.and(
  z.object({
    expectedVersion: z.coerce.number().int().positive().optional(),
    reason: z
      .string({
        required_error: '请填写不少于 2 个字的作废原因',
        invalid_type_error: '请填写不少于 2 个字的作废原因',
      })
      .trim()
      .min(2, '请填写不少于 2 个字的作废原因')
      .max(500),
  }),
);

export async function listScarRecords(
  db: Database,
  filters?: {
    search?: string;
    status?: string;
    overdueOnly?: boolean;
    page?: number;
    pageSize?: number;
    limit?: number;
    offset?: number;
  },
): Promise<QmsPaginatedResult<QmsScarRecord>> {
  const where: string[] = [];
  const bind: unknown[] = [];
  let idx = 1;

  const search = sanitizePlainText(filters?.search ?? '');
  if (search) {
    where.push(
      `("scar_code" ILIKE $${idx} OR "supplier_name" ILIKE $${idx} OR "supplier_code" ILIKE $${idx} OR "part_code" ILIKE $${idx} OR "title" ILIKE $${idx} OR "source_ncr_code" ILIKE $${idx})`,
    );
    bind.push(`%${search}%`);
    idx += 1;
  }
  if (filters?.status && (QMS_SCAR_STATUSES as readonly string[]).includes(filters.status)) {
    where.push(`"status" = $${idx}`);
    bind.push(filters.status);
    idx += 1;
  }
  if (filters?.overdueOnly) {
    where.push(`"due_at" IS NOT NULL AND "due_at" < NOW() AND "status" NOT IN ('closed', 'cancelled')`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { page, pageSize, limit, offset } = resolvePagination(filters);

  const countRows = await execSql(db, `SELECT COUNT(*)::int AS total FROM "qms_scar" ${whereSql}`, bind);
  const total = Number(countRows[0]?.total ?? 0);

  const rows = await execSql(
    db,
    `SELECT * FROM "qms_scar" ${whereSql} ORDER BY "created_at" DESC, "id" DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );
  return { items: rows.map(mapScarRow), total, page, pageSize };
}

export async function getScarDetail(
  db: Database,
  lookup: { id?: number; scarCode?: string },
): Promise<{ item: QmsScarRecord; sourceNcr: QmsNcrRecord | null }> {
  let rows: RawRow[] = [];
  if (lookup.id && lookup.id > 0) {
    rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 LIMIT 1`, [lookup.id]);
  } else if (lookup.scarCode) {
    rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "scar_code" = $1 LIMIT 1`, [lookup.scarCode.trim()]);
  }
  if (!rows.length) {
    throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
  }
  const item = mapScarRow(rows[0]!);
  let sourceNcr: QmsNcrRecord | null = null;
  if (item.sourceNcrId) {
    const ncrRows = await execSql(db, `SELECT * FROM "qms_ncr" WHERE "id" = $1 LIMIT 1`, [item.sourceNcrId]);
    if (ncrRows.length) sourceNcr = mapNcrRow(ncrRows[0]!);
  }
  return { item, sourceNcr };
}

export async function createScarRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsScarRecord> {
  const input = parseOrThrow(createScarSchema, rawInput);
  const scarCode = cleanCode(input.scarCode || generateBusinessCode('SCAR'), 64);
  const now = new Date();
  const nowIso = now.toISOString();

  let parsedDueAt: string | null = null;
  if (input.dueAt !== undefined && input.dueAt !== null && input.dueAt !== '') {
    const ms = Date.parse(input.dueAt);
    if (!Number.isFinite(ms)) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '整改截止时间格式不正确');
    }
    parsedDueAt = new Date(ms).toISOString();
  } else if (input.dueAt === undefined) {
    parsedDueAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  }

  return withQmsTransaction(db, async (tx) => {
    let sourceNcrCode = '';
    let inheritedPartCode = '';
    let inheritedProblem = '';
    let inheritedTitle = '';

    if (input.sourceNcrId) {
      const ncrRows = await execSql(
        db,
        `SELECT "id", "ncr_code", "title", "part_code", "description", "status" FROM "qms_ncr" WHERE "id" = $1 FOR UPDATE`,
        [input.sourceNcrId],
        tx,
      );
      if (!ncrRows.length) {
        throw new QmsAccessError('NOT_FOUND', 404, '关联的来源 NCR 不存在');
      }
      const ncr = ncrRows[0]!;
      if (String(ncr.status ?? '') === 'voided') {
        throw new QmsAccessError('INVALID_STATE', 409, '已作废的不合格品单无法发起供应改善（SCAR）');
      }
      const existingScarRows = await execSql(
        db,
        `SELECT "id", "scar_code" FROM "qms_scar" WHERE "source_ncr_id" = $1 AND "status" <> 'cancelled' LIMIT 1`,
        [input.sourceNcrId],
        tx,
      );
      if (existingScarRows.length) {
        throw new QmsAccessError(
          'SCAR_ALREADY_EXISTS',
          409,
          `来源不合格品单已关联未取消的供应改善单 ${existingScarRows[0]!.scar_code ?? existingScarRows[0]!.id}，禁止重复发起或覆盖`,
        );
      }
      sourceNcrCode = String(ncr.ncr_code ?? '');
      inheritedPartCode = String(ncr.part_code ?? '');
      inheritedProblem = String(ncr.description ?? '') || String(ncr.title ?? '');
      inheritedTitle = `[SCAR] ${String(ncr.title ?? '')}`;
    }

    const partCode = cleanCode((input.partCode ?? '').trim() || inheritedPartCode, 100);
    if (!partCode) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '请填写物料编码或关联来源不合格品单');
    }
    const problemDescription = cleanText((input.problemDescription ?? '').trim() || inheritedProblem, 2000);
    if (!problemDescription) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '请填写供应异常问题描述');
    }
    const title = cleanText(
      (input.title ?? '').trim() || inheritedTitle || `${cleanText(input.supplierName, 60)} · ${partCode}`,
      200,
    );

    const timestamps = await insertTimestamps(db, 'qms_scar', tx, 'created_at', 'updated_at');
    const inserted = await execSql(
      db,
      `INSERT INTO "qms_scar" (
        "scar_code", "title", "supplier_name", "supplier_code",
        "source_ncr_id", "source_ncr_code", "part_code", "problem_description",
        "due_at", "status", "containment_action", "root_cause",
        "corrective_action", "preventive_action", "sqe_review_note",
        "reject_count", "consecutive_pass_lots",
        "created_by_user_id", "created_by_name", "owner_user_id", "owner_name",
        "created_at", "updated_at"${timestamps.columns}
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8,
        $9, 'draft', '', '',
        '', '', '',
        0, 0,
        $10, $11, $10, $11,
        $12, $12${timestamps.values}
      ) RETURNING *`,
      [
        scarCode,
        title,
        cleanText(input.supplierName, 160),
        cleanCode(input.supplierCode, 80),
        input.sourceNcrId ?? null,
        sourceNcrCode,
        partCode,
        problemDescription,
        parsedDueAt,
        actor.numericUserId,
        cleanText(actor.displayName, 120),
        nowIso,
      ],
      tx,
    );
    const created = mapScarRow(inserted[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'scar_recorded',
        actor,
        entityType: 'qms_scar',
        entityId: created.scarCode,
        afterJson: {
          scarCode: created.scarCode,
          supplierName: created.supplierName,
          supplierCode: created.supplierCode,
          sourceNcrId: created.sourceNcrId,
          sourceNcrCode: created.sourceNcrCode,
          partCode: created.partCode,
          status: created.status,
          ownerName: created.ownerName,
        },
        reason: created.sourceNcrCode
          ? `由不合格品 ${created.sourceNcrCode} 发起供应改善单 ${created.scarCode}`
          : `新建供应改善单 ${created.scarCode}`,
      },
      tx,
    );
    return created;
  });
}

export async function issueScarRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<{ item: QmsScarRecord; replyToken: string; tokenExpiresAt: string }> {
  const input = parseOrThrow(issueScarSchema, rawInput);
  const targetId = (input.scarId ?? input.id)!;

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 FOR UPDATE`, [targetId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
    }
    const before = mapScarRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status !== 'draft' && before.status !== 'issued' && before.status !== 'sqe_rejected') {
      throw new QmsAccessError(
        'INVALID_STATE',
        409,
        '仅草稿、已下发（重签轮换令牌）或 SQE 退回重改状态的供应改善单可执行下发操作',
      );
    }

    const isReissue = before.status === 'issued';
    const now = new Date();
    const nowIso = now.toISOString();
    const replyToken = randomBytes(24).toString('base64url');
    const tokenHash = hashReplyToken(replyToken);
    const tokenExpiresAt = new Date(now.getTime() + input.expiresInHours * 60 * 60 * 1000).toISOString();

    const updated = await execSql(
      db,
      `UPDATE "qms_scar" SET
        "status" = 'issued',
        "reply_token_hash" = $2,
        "token_expires_at" = $3,
        "issued_at" = $4,
        "row_version" = "row_version" + 1,
        "updated_at" = $4,
        "updatedAt" = $4
      WHERE "id" = $1
      RETURNING *`,
      [before.id, tokenHash, tokenExpiresAt, nowIso],
      tx,
    );
    const after = mapScarRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'scar_recorded',
        actor,
        entityType: 'qms_scar',
        entityId: after.scarCode,
        beforeJson: { status: before.status, hadActiveToken: before.hasActiveReplyToken },
        afterJson: {
          status: after.status,
          reissued: isReissue,
          tokenExpiresAt,
          actorName: actor.displayName,
        },
        reason: isReissue
          ? `重新签发供应改善单 ${after.scarCode} 回复令牌并立即作废旧令牌`
          : `下发供应改善单 ${after.scarCode} 并签发一次性时效回复令牌`,
      },
      tx,
    );

    return { item: after, replyToken, tokenExpiresAt };
  });
}

export async function recordSupplierReplyRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsScarRecord> {
  const input = parseOrThrow(recordSupplierReplySchema, rawInput);
  const targetId = (input.scarId ?? input.id)!;
  const rawToken = (input.replyToken ?? '').trim();

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 FOR UPDATE`, [targetId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
    }
    const rawRow = rows[0]!;
    const before = mapScarRow(rawRow);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);

    const viaToken = rawToken.length > 0;
    if (viaToken) {
      if (before.status !== 'issued' && before.status !== 'sqe_rejected') {
        throw new QmsAccessError(
          'SCAR_TOKEN_FORBIDDEN',
          403,
          '该供应改善单已关闭、已作废或当前状态不允许通过回复令牌提交',
        );
      }
      const storedHash = rawRow.reply_token_hash ? String(rawRow.reply_token_hash).trim() : '';
      const expiresAtStr = rawRow.token_expires_at ? toIsoString(rawRow.token_expires_at) : '';
      const expiresMs = expiresAtStr ? Date.parse(expiresAtStr) : NaN;
      if (!storedHash || !Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
        throw new QmsAccessError(
          'SCAR_TOKEN_EXPIRED',
          403,
          '供应改善回复令牌已失效、已使用或已过期，请联系 SQE 重新下发',
        );
      }
      if (!verifyReplyTokenHash(rawToken, storedHash)) {
        throw new QmsAccessError(
          'SCAR_TOKEN_INVALID',
          403,
          '供应改善回复令牌校验失败，无权提交本单回复',
        );
      }
    } else {
      if (!actor.rolesVerifiedFromDb || !actor.capabilities.canManageScar) {
        throw new QmsAccessError(
          'FORBIDDEN',
          403,
          '仅质量管理员、质量经理、供应质量工程师可代录供应商回复，或需提供有效单据回复令牌',
        );
      }
      if (before.status === 'closed' || before.status === 'cancelled') {
        throw new QmsAccessError(
          'SCAR_CLOSED_OR_CANCELLED',
          403,
          '已结案或已作废的供应改善单禁止提交供应商回复',
        );
      }
      if (before.status !== 'issued' && before.status !== 'sqe_rejected') {
        throw new QmsAccessError(
          'INVALID_STATE',
          409,
          '仅已下发或 SQE 退回重改状态的供应改善单可录入供应商 8D 回复',
        );
      }
    }

    const nowIso = new Date().toISOString();
    const updated = await execSql(
      db,
      `UPDATE "qms_scar" SET
        "containment_action" = $2,
        "root_cause" = $3,
        "corrective_action" = $4,
        "preventive_action" = $5,
        "status" = 'supplier_replied',
        "reply_token_hash" = NULL,
        "token_expires_at" = NULL,
        "replied_at" = $6,
        "row_version" = "row_version" + 1,
        "updated_at" = $6,
        "updatedAt" = $6
      WHERE "id" = $1
      RETURNING *`,
      [
        before.id,
        cleanText(input.containmentAction, 2000),
        cleanText(input.rootCause, 2000),
        cleanText(input.correctiveAction, 2000),
        cleanText(input.preventiveAction, 2000),
        nowIso,
      ],
      tx,
    );
    const after = mapScarRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'scar_recorded',
        actor,
        entityType: 'qms_scar',
        entityId: after.scarCode,
        beforeJson: { status: before.status },
        afterJson: {
          status: after.status,
          replyMode: viaToken ? 'token' : 'internal_proxy',
          tokenCleared: true,
          actorName: actor.displayName,
        },
        reason: viaToken
          ? `持一次性令牌提交供应改善单 ${after.scarCode} 8D 回复（令牌已失效）`
          : `内部代录供应改善单 ${after.scarCode} 供应商 8D 回复`,
      },
      tx,
    );
    return after;
  });
}

export async function reviewScarRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsScarRecord> {
  const input = parseOrThrow(reviewScarSchema, rawInput);
  const targetId = (input.scarId ?? input.id)!;
  const cleanedNote = cleanText(input.reviewNote, 1000);
  if (input.decision === 'reject' && cleanedNote.trim().length < 2) {
    throw new QmsAccessError('VALIDATION_ERROR', 400, '退回供应商重改时必须填写不少于 2 个字的 SQE 审核意见');
  }

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 FOR UPDATE`, [targetId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
    }
    const before = mapScarRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status !== 'supplier_replied') {
      throw new QmsAccessError(
        'INVALID_STATE',
        409,
        '仅处于供应商已回复（supplier_replied）状态的供应改善单可执行 SQE 审核',
      );
    }

    const nextStatus: QmsScarStatus = input.decision === 'approve' ? 'verifying' : 'sqe_rejected';
    const nextRejectCount = input.decision === 'reject' ? before.rejectCount + 1 : before.rejectCount;
    const nowIso = new Date().toISOString();

    const updated = await execSql(
      db,
      `UPDATE "qms_scar" SET
        "status" = $2,
        "sqe_review_note" = $3,
        "reject_count" = $4,
        "row_version" = "row_version" + 1,
        "updated_at" = $5,
        "updatedAt" = $5
      WHERE "id" = $1
      RETURNING *`,
      [before.id, nextStatus, cleanedNote, nextRejectCount, nowIso],
      tx,
    );
    const after = mapScarRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'scar_recorded',
        actor,
        entityType: 'qms_scar',
        entityId: after.scarCode,
        beforeJson: { status: before.status, rejectCount: before.rejectCount },
        afterJson: {
          status: after.status,
          decision: input.decision,
          rejectCount: after.rejectCount,
          sqeReviewNote: after.sqeReviewNote,
          actorName: actor.displayName,
        },
        reason:
          input.decision === 'approve'
            ? `SQE 审核通过供应改善单 ${after.scarCode}，进入来料连续批次效果验证`
            : `SQE 退回供应改善单 ${after.scarCode}（累计退回 ${after.rejectCount} 次）：${after.sqeReviewNote}`,
      },
      tx,
    );
    return after;
  });
}

export async function recordScarLotResult(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsScarRecord> {
  const input = parseOrThrow(recordLotResultSchema, rawInput);
  const lotLabel = cleanCode(input.lotNo, 100).trim();
  if (!lotLabel) throw new QmsAccessError('VALIDATION_ERROR', 400, '来料批次号不能为空');
  const targetId = (input.scarId ?? input.id)!;
  const { value: { targetPassLots } } = await readScarVerification(db);

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 FOR UPDATE`, [targetId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
    }
    const before = mapScarRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status !== 'verifying') {
      throw new QmsAccessError(
        'INVALID_STATE',
        409,
        '仅处于效果验证中（verifying）状态的供应改善单可登记来料批次验证结果',
      );
    }

    const normalizedLot = lotLabel.toUpperCase();
    const existingRecordedLots = parseStringArrayJson(rows[0]!.recorded_lots_json).map((item) =>
      item.trim().toUpperCase(),
    );
    if (existingRecordedLots.includes(normalizedLot)) {
      throw new QmsAccessError(
        'DUPLICATE_LOT',
        409,
        `批次 ${lotLabel} 已登记过验证结果，禁止同一批次重复登记`,
      );
    }

    const nextRecordedLots = [...existingRecordedLots, normalizedLot];
    const nextPassLots = input.passed ? before.consecutivePassLots + 1 : 0;
    const nowIso = new Date().toISOString();

    const updated = await execSql(
      db,
      `UPDATE "qms_scar" SET
        "consecutive_pass_lots" = $2,
        "recorded_lots_json" = $3,
        "row_version" = "row_version" + 1,
        "updated_at" = $4,
        "updatedAt" = $4
      WHERE "id" = $1
      RETURNING *`,
      [before.id, nextPassLots, JSON.stringify(nextRecordedLots), nowIso],
      tx,
    );
    const after = mapScarRow(updated[0]!);

    const noteText = cleanText(input.note, 500);
    await appendQmsAuditLog(
      db,
      {
        eventType: 'scar_recorded',
        actor,
        entityType: 'qms_scar',
        entityId: after.scarCode,
        beforeJson: { consecutivePassLots: before.consecutivePassLots },
        afterJson: {
          passed: input.passed,
          lotNo: lotLabel,
          note: noteText,
          consecutivePassLots: after.consecutivePassLots,
          actorName: actor.displayName,
        },
        reason: input.passed
          ? `供应改善单 ${after.scarCode} 来料批次检验合格（连续合格 ${after.consecutivePassLots}/${targetPassLots} 批）`
          : `供应改善单 ${after.scarCode} 来料批次检验不合格，连续合格批次数已清零`,
      },
      tx,
    );
    return after;
  });
}

export async function closeScarRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsScarRecord> {
  const input = parseOrThrow(closeScarSchema, rawInput);
  const targetId = (input.scarId ?? input.id)!;
  const { value: { targetPassLots }, configVersion } = await readScarVerification(db);

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 FOR UPDATE`, [targetId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
    }
    const before = mapScarRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status === 'closed') {
      throw new QmsAccessError('ALREADY_CLOSED', 409, '该供应改善单已完成结案');
    }
    if (before.status !== 'verifying') {
      throw new QmsAccessError(
        'INVALID_STATE',
        409,
        `仅处于效果验证中（verifying）且连续合格批次数达到 ${targetPassLots} 批的供应改善单允许结案`,
      );
    }
    if (before.consecutivePassLots < targetPassLots) {
      throw new QmsAccessError(
        'INSUFFICIENT_PASS_LOTS',
        409,
        `连续合格批次数不足 ${targetPassLots} 批（当前 ${before.consecutivePassLots}/${targetPassLots} 批），禁止供应改善单结案`,
      );
    }

    const nowIso = new Date().toISOString();
    const updated = await execSql(
      db,
      `UPDATE "qms_scar" SET
        "status" = 'closed',
        "reply_token_hash" = NULL,
        "token_expires_at" = NULL,
        "closed_at" = $2,
        "row_version" = "row_version" + 1,
        "updated_at" = $2,
        "updatedAt" = $2
      WHERE "id" = $1
      RETURNING *`,
      [before.id, nowIso],
      tx,
    );
    const after = mapScarRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'scar_recorded',
        actor,
        entityType: 'qms_scar',
        entityId: after.scarCode,
        beforeJson: { status: before.status, consecutivePassLots: before.consecutivePassLots },
        afterJson: {
          status: after.status,
          consecutivePassLots: after.consecutivePassLots,
          targetPassLots,
          configVersion,
          actorName: actor.displayName,
        },
        reason: `供应改善单 ${after.scarCode} 连续 ${after.consecutivePassLots} 批验证合格并结案`,
      },
      tx,
    );
    return after;
  });
}

export async function cancelScarRecord(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsScarRecord> {
  const input = parseOrThrow(cancelScarSchema, rawInput);
  const targetId = (input.scarId ?? input.id)!;

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(db, `SELECT * FROM "qms_scar" WHERE "id" = $1 FOR UPDATE`, [targetId], tx);
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的供应改善（SCAR）记录');
    }
    const before = mapScarRow(rows[0]!);
    assertExpectedVersion(before.rowVersion, input.expectedVersion);
    if (before.status === 'cancelled') {
      throw new QmsAccessError('ALREADY_CANCELLED', 409, '该供应改善单已处于作废状态');
    }
    if (before.status === 'closed') {
      throw new QmsAccessError('INVALID_STATE', 409, '已结案的供应改善单禁止作废');
    }

    const reason = cleanText(input.reason, 500).trim();
    if (reason.length < 2) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '请填写不少于 2 个字的作废原因');
    }
    const nowIso = new Date().toISOString();
    const updated = await execSql(
      db,
      `UPDATE "qms_scar" SET
        "status" = 'cancelled',
        "cancel_reason" = $2,
        "reply_token_hash" = NULL,
        "token_expires_at" = NULL,
        "row_version" = "row_version" + 1,
        "updated_at" = $3,
        "updatedAt" = $3
      WHERE "id" = $1
      RETURNING *`,
      [before.id, reason, nowIso],
      tx,
    );
    const after = mapScarRow(updated[0]!);

    await appendQmsAuditLog(
      db,
      {
        eventType: 'sensitive_action',
        actor,
        entityType: 'qms_scar',
        entityId: after.scarCode,
        beforeJson: { status: before.status, supplierName: before.supplierName, partCode: before.partCode },
        afterJson: {
          status: after.status,
          cancelReason: reason,
          actorName: actor.displayName,
        },
        reason: `作废供应改善单 ${after.scarCode}：${reason}`,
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
  const scarStatsRows = await execSql(
    db,
    `SELECT
      COUNT(*)::int AS total_scar,
      COUNT(*) FILTER (WHERE "status" NOT IN ('closed', 'cancelled'))::int AS open_scar,
      COUNT(*) FILTER (WHERE "due_at" IS NOT NULL AND "due_at" < NOW() AND "status" NOT IN ('closed', 'cancelled'))::int AS overdue_scar
    FROM "qms_scar"`,
  );
  const trainingStatsRows = await execSql(
    db,
    `SELECT
      COUNT(*)::int AS total_training,
      COUNT(*) FILTER (WHERE "status" <> 'signed')::int AS pending_training,
      COUNT(*) FILTER (WHERE "status" = 'signed')::int AS signed_training
    FROM "qms_training_tasks"`,
  );
  const totalTraining = Number(trainingStatsRows[0]?.total_training ?? 0);
  const pendingTrainingCount = Number(trainingStatsRows[0]?.pending_training ?? 0);
  const signedTrainingCount = Number(trainingStatsRows[0]?.signed_training ?? 0);
  const trainingCompletionRate =
    totalTraining > 0 ? Math.round((signedTrainingCount / totalTraining) * 100) : null;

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

  const overdueScarRows = await execSql(
    db,
    `SELECT "id", "scar_code", "title", "supplier_name", "part_code", "due_at"
     FROM "qms_scar"
     WHERE "due_at" IS NOT NULL AND "due_at" < NOW() AND "status" NOT IN ('closed', 'cancelled')
     ORDER BY "due_at" ASC, "id" DESC
     LIMIT 4`,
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
  for (const row of overdueScarRows) {
    const id = Number(row.id);
    const code = String(row.scar_code ?? '');
    const supplier = String(row.supplier_name ?? '');
    highPriorityAlerts.push({
      id: `scar:${id}`,
      entityType: 'scar',
      entityId: id,
      code,
      title: String(row.title ?? ''),
      partCode: String(row.part_code ?? ''),
      severity: 'warn',
      reason: `供应商 ${supplier || '未填'} 整改已超期，请及时跟进闭环`,
      path: `${QMS_ROUTES.scar}?detail=${id}`,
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
    openScarCount: Number(scarStatsRows[0]?.open_scar ?? 0),
    overdueScarCount: Number(scarStatsRows[0]?.overdue_scar ?? 0),
    pendingTrainingCount,
    trainingCompletionRate,
    totalNcrCount: Number(ncrStatsRows[0]?.total_ncr ?? 0),
    totalCapaCount: Number(capaStatsRows[0]?.total_capa ?? 0),
    totalScarCount: Number(scarStatsRows[0]?.total_scar ?? 0),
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
  const [ncrRows, capaRows, scarRows, trainingDocRows] = await Promise.all([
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
    execSql(
      db,
      `SELECT "id", "scar_code", "title", "supplier_name", "part_code", "status"
       FROM "qms_scar"
       WHERE "scar_code" ILIKE $1 OR "part_code" ILIKE $1 OR "supplier_name" ILIKE $1 OR "supplier_code" ILIKE $1 OR "title" ILIKE $1
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT 10`,
      [pattern],
    ),
    execSql(
      db,
      `SELECT "id", "doc_code", "doc_name", "doc_version", "source"
       FROM "qms_training_docs"
       WHERE "doc_code" ILIKE $1 OR "doc_name" ILIKE $1 OR "doc_version" ILIKE $1
       ORDER BY "published_at" DESC, "id" DESC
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

  for (const row of scarRows) {
    const id = Number(row.id);
    const code = sanitizePlainText(String(row.scar_code ?? ''));
    const title = redactPiiText(String(row.title ?? ''));
    const supplierName = redactPiiText(String(row.supplier_name ?? ''));
    const partCode = sanitizePlainText(String(row.part_code ?? ''));
    const candidate: ShellSearchResult = {
      id: `qms:scar:${id}`,
      label: `${code} ${title}`.trim().slice(0, 100),
      path: `${QMS_ROUTES.scar}?detail=${id}`,
      detail: `供应改善 · ${supplierName} · 物料 ${partCode}`.slice(0, 200),
    };
    if (!hasContactData(candidate.label) && !hasContactData(candidate.detail ?? '')) {
      results.push(candidate);
    }
    if (results.length >= 10) return results;
  }

  for (const row of trainingDocRows) {
    const id = Number(row.id);
    const docCode = sanitizePlainText(String(row.doc_code ?? ''));
    const docVersion = sanitizePlainText(String(row.doc_version ?? ''));
    const docName = redactPiiText(String(row.doc_name ?? ''));
    const sourceKey = (QMS_TRAINING_DOC_SOURCES.includes(String(row.source) as QmsTrainingDocSource)
      ? String(row.source)
      : 'qms_sop') as QmsTrainingDocSource;
    const sourceLabel = QMS_TRAINING_DOC_SOURCE_LABELS[sourceKey];
    const candidate: ShellSearchResult = {
      id: `qms:training:${id}`,
      label: `${docCode} ${docVersion} ${docName}`.trim().slice(0, 100),
      path: `${QMS_ROUTES.training}?search=${encodeURIComponent(docCode)}`,
      detail: `培训签收 · ${sourceLabel}`.slice(0, 200),
    };
    if (!hasContactData(candidate.label) && !hasContactData(candidate.detail ?? '')) {
      results.push(candidate);
    }
    if (results.length >= 10) return results;
  }

  return results;
}

export async function getQmsPendingSummary(
  db: Database,
  actorUserId?: string,
): Promise<ShellPendingSummary> {
  const summary = await getQmsDashboardSummary(db);
  let userPendingTrainingCount = summary.pendingTrainingCount ?? 0;
  if (actorUserId && actorUserId.trim()) {
    const userTrainingRows = await execSql(
      db,
      `SELECT COUNT(*)::int AS cnt FROM "qms_training_tasks" WHERE "assignee_user_id" = $1 AND "status" <> 'signed'`,
      [actorUserId.trim()],
    );
    userPendingTrainingCount = Number(userTrainingRows[0]?.cnt ?? 0);
  }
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
  if (summary.openScarCount > 0) {
    items.push({
      id: 'qms:scar-open',
      label: '在途供应改善 (SCAR)',
      path: QMS_ROUTES.scar,
      count: summary.openScarCount,
    });
  }
  if (summary.overdueScarCount > 0) {
    items.push({
      id: 'qms:scar-overdue',
      label: '超期供应改善 (SCAR)',
      path: `${QMS_ROUTES.scar}?overdue=1`,
      count: summary.overdueScarCount,
    });
  }
  if (userPendingTrainingCount > 0) {
    items.push({
      id: 'qms:training-pending',
      label: '待签收培训任务',
      path: QMS_ROUTES.training,
      count: userPendingTrainingCount,
    });
  }
  return {
    count: summary.openNcrCount + summary.openCapaCount + summary.openScarCount + userPendingTrainingCount,
    items,
  };
}

function mapTrainingDocRow(row: RawRow): QmsTrainingDocRecord {
  return {
    id: Number(row.id ?? 0),
    docCode: String(row.doc_code ?? ''),
    docName: String(row.doc_name ?? ''),
    docVersion: String(row.doc_version ?? ''),
    source: (QMS_TRAINING_DOC_SOURCES.includes(String(row.source) as QmsTrainingDocSource)
      ? String(row.source)
      : 'qms_sop') as QmsTrainingDocSource,
    effectiveAt: toIsoString(row.effective_at ?? row.published_at),
    changeSummary: String(row.change_summary ?? ''),
    publishedByUserId:
      row.published_by_user_id !== null && row.published_by_user_id !== undefined
        ? String(row.published_by_user_id)
        : null,
    publishedByName: String(row.published_by_name ?? ''),
    publishedAt: toIsoString(row.published_at ?? row.created_at),
    rowVersion: Math.max(1, Math.trunc(Number(row.row_version ?? 1)) || 1),
    createdAt: toIsoString(row.created_at ?? row.createdAt),
    updatedAt: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

function mapTrainingSubscriptionRow(row: RawRow): QmsTrainingSubscriptionRecord {
  const assigneeUserIds = parseStringArrayJson(row.assignee_user_ids_json);
  return {
    id: Number(row.id ?? 0),
    docPattern: String(row.doc_pattern ?? ''),
    targetGroup: String(row.target_group ?? ''),
    assigneeUserIdsJson: JSON.stringify(assigneeUserIds),
    assigneeUserIds,
    isActive: row.is_active !== false,
    updatedByUserId:
      row.updated_by_user_id !== null && row.updated_by_user_id !== undefined
        ? String(row.updated_by_user_id)
        : null,
    updatedByName: String(row.updated_by_name ?? ''),
    rowVersion: Math.max(1, Math.trunc(Number(row.row_version ?? 1)) || 1),
    createdAt: toIsoString(row.created_at ?? row.createdAt),
    updatedAt: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

function mapTrainingTaskRow(row: RawRow): QmsTrainingTaskRecord {
  const rawStatus = (QMS_TRAINING_TASK_STATUSES.includes(String(row.status) as QmsTrainingTaskStatus)
    ? String(row.status)
    : 'pending') as QmsTrainingTaskStatus;
  const dueAt = row.due_at ? toIsoString(row.due_at) : null;
  const dueMs = dueAt ? Date.parse(dueAt) : NaN;
  const effectiveStatus: QmsTrainingTaskStatus =
    rawStatus === 'pending' && Number.isFinite(dueMs) && dueMs < Date.now()
      ? 'overdue'
      : rawStatus;

  return {
    id: Number(row.id ?? 0),
    docId: Number(row.doc_id ?? 0),
    docCode: String(row.doc_code ?? ''),
    docName: String(row.doc_name ?? row.joined_doc_name ?? ''),
    docVersion: String(row.doc_version ?? ''),
    source: (QMS_TRAINING_DOC_SOURCES.includes(String(row.doc_source ?? row.source) as QmsTrainingDocSource)
      ? String(row.doc_source ?? row.source)
      : 'qms_sop') as QmsTrainingDocSource,
    effectiveAt: toIsoString(row.doc_effective_at ?? row.effective_at ?? row.created_at),
    changeSummary: String(row.doc_change_summary ?? row.change_summary ?? ''),
    publishedByName: String(row.doc_published_by_name ?? row.published_by_name ?? ''),
    assigneeUserId: String(row.assignee_user_id ?? ''),
    status: effectiveStatus,
    dueAt,
    signedAt: row.signed_at ? toIsoString(row.signed_at) : null,
    signedByUserId:
      row.signed_by_user_id !== null && row.signed_by_user_id !== undefined
        ? String(row.signed_by_user_id)
        : null,
    signedByName: String(row.signed_by_name ?? ''),
    ackNote: String(row.ack_note ?? ''),
    rowVersion: Math.max(1, Math.trunc(Number(row.row_version ?? 1)) || 1),
    createdAt: toIsoString(row.created_at ?? row.createdAt),
    updatedAt: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

function matchesDocPattern(docPattern: string, docCode: string): boolean {
  const normalizedPattern = docPattern.trim().toUpperCase();
  const normalizedCode = docCode.trim().toUpperCase();
  if (!normalizedPattern || normalizedPattern === '*') return true;
  if (normalizedPattern.endsWith('*')) {
    const prefix = normalizedPattern.slice(0, -1);
    return normalizedCode.startsWith(prefix);
  }
  return normalizedCode.startsWith(normalizedPattern);
}

const upsertTrainingSubscriptionSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  expectedVersion: z.coerce.number().int().positive().optional(),
  docPattern: z.string().trim().min(1, '请填写文档编码前缀或匹配规则').max(120),
  targetGroup: z.string().trim().min(1, '请填写目标岗位或角色组').max(120),
  assigneeUserIds: z.array(z.union([z.string(), z.number()])).optional(),
  assigneeUserIdsJson: z.string().optional(),
  isActive: z.boolean().default(true),
});

const publishTrainingDocSchema = z.object({
  docCode: z.string().trim().min(2, '请填写受控文档编码').max(80),
  docName: z.string().trim().min(2, '请填写受控文档名称').max(200),
  docVersion: z.string().trim().min(1, '请填写文档版本号').max(40),
  source: z.enum(QMS_TRAINING_DOC_SOURCES).default('qms_sop'),
  effectiveAt: z.string().trim().optional(),
  changeSummary: z.string().trim().max(2000).default(''),
  dueInDays: z.coerce.number().int().min(1).max(365).default(7),
  dueAt: z.string().trim().optional(),
  assigneeUserIds: z.array(z.union([z.string(), z.number()])).optional(),
});

const signTrainingTaskSchema = z
  .object({
    taskId: z.coerce.number().int().positive().optional(),
    id: z.coerce.number().int().positive().optional(),
    expectedVersion: z.coerce.number().int().positive().optional(),
    ackNote: z.string().trim().max(1000).default(''),
  })
  .refine((v) => v.taskId !== undefined || v.id !== undefined, {
    message: '请指定待签收任务 ID',
  });

export async function listTrainingSubscriptions(
  db: Database,
): Promise<QmsTrainingSubscriptionRecord[]> {
  const rows = await execSql(
    db,
    `SELECT * FROM "qms_training_subscriptions" ORDER BY "is_active" DESC, "updated_at" DESC, "id" DESC`,
  );
  return rows.map(mapTrainingSubscriptionRow);
}

export async function upsertTrainingSubscription(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<QmsTrainingSubscriptionRecord> {
  const input = parseOrThrow(upsertTrainingSubscriptionSchema, rawInput);
  const docPattern = cleanCode(input.docPattern, 120);
  const targetGroup = cleanText(input.targetGroup, 120);
  const parsedIds =
    input.assigneeUserIds !== undefined
      ? parseStringArrayJson(input.assigneeUserIds)
      : parseStringArrayJson(input.assigneeUserIdsJson ?? '[]');
  const assigneeUserIdsJson = JSON.stringify(parsedIds);
  const nowIso = new Date().toISOString();

  return withQmsTransaction(db, async (tx) => {
    let existingRow: RawRow | null = null;
    if (input.id) {
      const rows = await execSql(
        db,
        `SELECT * FROM "qms_training_subscriptions" WHERE "id" = $1 FOR UPDATE`,
        [input.id],
        tx,
      );
      if (!rows.length) {
        throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的培训订阅规则');
      }
      existingRow = rows[0]!;
    } else {
      const rows = await execSql(
        db,
        `SELECT * FROM "qms_training_subscriptions" WHERE "doc_pattern" = $1 AND "target_group" = $2 FOR UPDATE`,
        [docPattern, targetGroup],
        tx,
      );
      if (rows.length) existingRow = rows[0]!;
    }

    let resultRecord: QmsTrainingSubscriptionRecord;
    let beforeSnapshot: Record<string, unknown> | undefined;

    if (existingRow) {
      const before = mapTrainingSubscriptionRow(existingRow);
      assertExpectedVersion(before.rowVersion, input.expectedVersion);
      beforeSnapshot = {
        docPattern: before.docPattern,
        targetGroup: before.targetGroup,
        assigneeCount: before.assigneeUserIds.length,
        isActive: before.isActive,
      };
      const updated = await execSql(
        db,
        `UPDATE "qms_training_subscriptions" SET
          "doc_pattern" = $2,
          "target_group" = $3,
          "assignee_user_ids_json" = $4,
          "is_active" = $5,
          "updated_by_user_id" = $6,
          "updated_by_name" = $7,
          "row_version" = "row_version" + 1,
          "updated_at" = $8,
          "updatedAt" = $8
        WHERE "id" = $1
        RETURNING *`,
        [
          before.id,
          docPattern,
          targetGroup,
          assigneeUserIdsJson,
          input.isActive,
          actor.numericUserId,
          cleanText(actor.displayName, 120),
          nowIso,
        ],
        tx,
      );
      resultRecord = mapTrainingSubscriptionRow(updated[0]!);
    } else {
      const timestamps = await insertTimestamps(db, 'qms_training_subscriptions', tx, 'created_at', 'updated_at');
      const inserted = await execSql(
        db,
        `INSERT INTO "qms_training_subscriptions" (
          "doc_pattern", "target_group", "assignee_user_ids_json", "is_active",
          "updated_by_user_id", "updated_by_name",
          "created_at", "updated_at"${timestamps.columns}
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7${timestamps.values})
        RETURNING *`,
        [
          docPattern,
          targetGroup,
          assigneeUserIdsJson,
          input.isActive,
          actor.numericUserId,
          cleanText(actor.displayName, 120),
          nowIso,
        ],
        tx,
      );
      resultRecord = mapTrainingSubscriptionRow(inserted[0]!);
    }

    await appendQmsAuditLog(
      db,
      {
        eventType: 'training_recorded',
        actor,
        entityType: 'qms_training_subscriptions',
        entityId: `${resultRecord.docPattern}::${resultRecord.targetGroup}`,
        beforeJson: beforeSnapshot,
        afterJson: {
          docPattern: resultRecord.docPattern,
          targetGroup: resultRecord.targetGroup,
          assigneeCount: resultRecord.assigneeUserIds.length,
          isActive: resultRecord.isActive,
          updatedByName: resultRecord.updatedByName,
        },
        reason: beforeSnapshot
          ? `更新培训订阅规则 ${resultRecord.docPattern} (${resultRecord.targetGroup})`
          : `新增培训订阅规则 ${resultRecord.docPattern} (${resultRecord.targetGroup})`,
      },
      tx,
    );
    return resultRecord;
  });
}

export async function publishTrainingDoc(
  db: Database,
  actor: Pick<TrustedQmsActor, 'displayName' | 'numericUserId' | 'roleLabel'>,
  rawInput: unknown,
  transaction?: unknown,
): Promise<{ doc: QmsTrainingDocRecord; tasks: QmsTrainingTaskRecord[]; dispatchedCount: number }> {
  const input = parseOrThrow(publishTrainingDocSchema, rawInput);
  const docCode = cleanCode(input.docCode, 80);
  const docName = cleanText(input.docName, 200);
  const docVersion = cleanCode(input.docVersion, 40);
  const changeSummary = cleanText(input.changeSummary, 2000);
  const now = new Date();
  const nowIso = now.toISOString();

  let effectiveAtIso = nowIso;
  if (input.effectiveAt) {
    const parsedEff = Date.parse(input.effectiveAt);
    if (!Number.isFinite(parsedEff)) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '生效时间格式无效');
    }
    effectiveAtIso = new Date(parsedEff).toISOString();
  }

  let dueAtIso = new Date(now.getTime() + input.dueInDays * 24 * 60 * 60 * 1000).toISOString();
  if (input.dueAt) {
    const parsedDue = Date.parse(input.dueAt);
    if (!Number.isFinite(parsedDue)) {
      throw new QmsAccessError('VALIDATION_ERROR', 400, '签收截止时间格式无效');
    }
    dueAtIso = new Date(parsedDue).toISOString();
  }

  const publish = async (tx?: unknown) => {
    const docTimes = await insertTimestamps(db, 'qms_training_docs', tx, 'created_at', 'updated_at');
    const docRows = await execSql(
      db,
      `INSERT INTO "qms_training_docs" (
        "doc_code", "doc_name", "doc_version", "source", "effective_at",
        "change_summary", "published_by_user_id", "published_by_name", "published_at",
        "created_at", "updated_at"${docTimes.columns}
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $9${docTimes.values})
      ON CONFLICT ("doc_code", "doc_version") DO NOTHING RETURNING *`,
      [
        docCode,
        docName,
        docVersion,
        input.source,
        effectiveAtIso,
        changeSummary,
        actor.numericUserId,
        cleanText(actor.displayName, 120),
        nowIso,
      ],
      tx,
    );
    if (!docRows.length) {
      throw new QmsAccessError('DUPLICATE_TRAINING_DOC', 409,
        `文档 ${docCode} 版本 ${docVersion} 已发布，禁止重复发布同一版本`);
    }
    const doc = mapTrainingDocRow(docRows[0]!);

    // Match active subscription matrix rows + optional explicit assigneeUserIds
    const subRows = await execSql(
      db,
      `SELECT * FROM "qms_training_subscriptions" WHERE "is_active" = TRUE`,
      [],
      tx,
    );
    const assigneeSet = new Set<string>();
    for (const subRow of subRows) {
      const pattern = String(subRow.doc_pattern ?? '');
      if (matchesDocPattern(pattern, docCode)) {
        for (const uid of parseStringArrayJson(subRow.assignee_user_ids_json)) {
          assigneeSet.add(uid);
        }
      }
    }
    if (input.assigneeUserIds) {
      for (const uid of parseStringArrayJson(input.assigneeUserIds)) {
        assigneeSet.add(uid);
      }
    }

    const tasks: QmsTrainingTaskRecord[] = [];
    const taskTimes = await insertTimestamps(db, 'qms_training_tasks', tx, 'created_at', 'updated_at');
    for (const assigneeUserId of assigneeSet) {
      const insertedTaskRows = await execSql(
        db,
        `INSERT INTO "qms_training_tasks" (
          "doc_id", "doc_code", "doc_name", "doc_version",
          "assignee_user_id", "status", "due_at",
          "created_at", "updated_at"${taskTimes.columns}
        ) VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $7${taskTimes.values})
        ON CONFLICT ("doc_id", "assignee_user_id") DO NOTHING
        RETURNING *`,
        [doc.id, doc.docCode, doc.docName, doc.docVersion, assigneeUserId, dueAtIso, nowIso],
        tx,
      );
      if (insertedTaskRows.length) {
        tasks.push(
          mapTrainingTaskRow({
            ...insertedTaskRows[0]!,
            doc_source: doc.source,
            doc_effective_at: doc.effectiveAt,
            doc_change_summary: doc.changeSummary,
            doc_published_by_name: doc.publishedByName,
          }),
        );
      }
    }

    await appendQmsAuditLog(
      db,
      {
        eventType: 'training_recorded',
        actor,
        entityType: 'qms_training_docs',
        entityId: `${doc.docCode}@${doc.docVersion}`,
        afterJson: {
          docId: doc.id,
          docCode: doc.docCode,
          docVersion: doc.docVersion,
          source: doc.source,
          dispatchedCount: tasks.length,
          publishedByName: doc.publishedByName,
        },
        reason: `发布受控培训文档 ${doc.docCode} (${doc.docVersion})，自动派发 ${tasks.length} 条签收任务`,
      },
      tx,
    );

    return { doc, tasks, dispatchedCount: tasks.length };
  };
  return transaction ? publish(transaction) : withQmsTransaction(db, publish);
}

export async function listTrainingTasks(
  db: Database,
  actor: Pick<TrustedQmsActor, 'userId' | 'capabilities'>,
  filters?: {
    scope?: string;
    status?: string;
    search?: string;
    docId?: number;
    page?: number;
    pageSize?: number;
    limit?: number;
    offset?: number;
  },
): Promise<QmsPaginatedResult<QmsTrainingTaskRecord>> {
  const where: string[] = [];
  const bind: unknown[] = [];
  let idx = 1;

  const requestedScope = filters?.scope === 'all' ? 'all' : 'mine';
  const effectiveScope = actor.capabilities.canManageTraining ? requestedScope : 'mine';
  if (effectiveScope === 'mine') {
    where.push(`"t"."assignee_user_id" = $${idx}`);
    bind.push(String(actor.userId).trim());
    idx += 1;
  }

  if (filters?.docId && Number.isSafeInteger(filters.docId) && filters.docId > 0) {
    where.push(`"t"."doc_id" = $${idx}`);
    bind.push(filters.docId);
    idx += 1;
  }

  const search = sanitizePlainText(filters?.search ?? '');
  if (search) {
    where.push(
      `("t"."doc_code" ILIKE $${idx} OR "t"."doc_name" ILIKE $${idx} OR "t"."doc_version" ILIKE $${idx} OR "d"."change_summary" ILIKE $${idx})`,
    );
    bind.push(`%${search}%`);
    idx += 1;
  }

  if (filters?.status === 'signed') {
    where.push(`"t"."status" = 'signed'`);
  } else if (filters?.status === 'overdue') {
    where.push(
      `("t"."status" = 'overdue' OR ("t"."status" = 'pending' AND "t"."due_at" IS NOT NULL AND "t"."due_at" < NOW()))`,
    );
  } else if (filters?.status === 'pending') {
    where.push(`("t"."status" = 'pending' AND ("t"."due_at" IS NULL OR "t"."due_at" >= NOW()))`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { page, pageSize, limit, offset } = resolvePagination(filters);

  const countRows = await execSql(
    db,
    `SELECT COUNT(*)::int AS total
     FROM "qms_training_tasks" "t"
     LEFT JOIN "qms_training_docs" "d" ON "d"."id" = "t"."doc_id"
     ${whereSql}`,
    bind,
  );
  const total = Number(countRows[0]?.total ?? 0);

  const rows = await execSql(
    db,
    `SELECT "t".*,
            "d"."doc_name" AS "joined_doc_name",
            "d"."source" AS "doc_source",
            "d"."effective_at" AS "doc_effective_at",
            "d"."change_summary" AS "doc_change_summary",
            "d"."published_by_name" AS "doc_published_by_name"
     FROM "qms_training_tasks" "t"
     LEFT JOIN "qms_training_docs" "d" ON "d"."id" = "t"."doc_id"
     ${whereSql}
     ORDER BY CASE WHEN "t"."status" = 'signed' THEN 1 ELSE 0 END ASC, "t"."due_at" ASC NULLS LAST, "t"."id" DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );
  return { items: rows.map(mapTrainingTaskRow), total, page, pageSize };
}

export async function signTrainingTask(
  db: Database,
  actor: TrustedQmsActor,
  rawInput: unknown,
): Promise<{ item: QmsTrainingTaskRecord; alreadySigned: boolean }> {
  const input = parseOrThrow(signTrainingTaskSchema, rawInput);
  const targetId = (input.taskId ?? input.id)!;

  return withQmsTransaction(db, async (tx) => {
    const rows = await execSql(
      db,
      `SELECT "t".*,
              "d"."doc_name" AS "joined_doc_name",
              "d"."source" AS "doc_source",
              "d"."effective_at" AS "doc_effective_at",
              "d"."change_summary" AS "doc_change_summary",
              "d"."published_by_name" AS "doc_published_by_name"
       FROM "qms_training_tasks" "t"
       LEFT JOIN "qms_training_docs" "d" ON "d"."id" = "t"."doc_id"
       WHERE "t"."id" = $1
       FOR UPDATE OF "t"`,
      [targetId],
      tx,
    );
    if (!rows.length) {
      throw new QmsAccessError('NOT_FOUND', 404, '未找到指定的培训签收任务');
    }
    const rawRow = rows[0]!;
    const before = mapTrainingTaskRow(rawRow);

    // Strict ownership enforcement: never allow signing another user's task
    if (String(rawRow.assignee_user_id ?? '').trim() !== String(actor.userId).trim()) {
      throw new QmsAccessError('FORBIDDEN', 403, '仅允许签收本人名下的培训任务，禁止代签他人任务');
    }

    // Idempotent duplicate sign-off
    if (String(rawRow.status) === 'signed') {
      return { item: before, alreadySigned: true };
    }

    assertExpectedVersion(before.rowVersion, input.expectedVersion);

    const nowIso = new Date().toISOString();
    const trustedSignerName = cleanText(actor.displayName, 120);
    const ackNote = cleanText(input.ackNote, 1000);

    const updated = await execSql(
      db,
      `UPDATE "qms_training_tasks" SET
        "status" = 'signed',
        "signed_at" = $2,
        "signed_by_user_id" = $3,
        "signed_by_name" = $4,
        "ack_note" = $5,
        "row_version" = "row_version" + 1,
        "updated_at" = $2,
        "updatedAt" = $2
      WHERE "id" = $1
      RETURNING *`,
      [before.id, nowIso, actor.numericUserId, trustedSignerName, ackNote],
      tx,
    );

    const after = mapTrainingTaskRow({
      ...updated[0]!,
      joined_doc_name: rawRow.joined_doc_name,
      doc_source: rawRow.doc_source,
      doc_effective_at: rawRow.doc_effective_at,
      doc_change_summary: rawRow.doc_change_summary,
      doc_published_by_name: rawRow.doc_published_by_name,
    });

    await appendQmsAuditLog(
      db,
      {
        eventType: 'training_recorded',
        actor,
        entityType: 'qms_training_tasks',
        entityId: `${after.docCode}@${after.docVersion}#${after.id}`,
        beforeJson: { status: before.status, assigneeUserId: before.assigneeUserId },
        afterJson: {
          status: after.status,
          assigneeUserId: after.assigneeUserId,
          signedByName: after.signedByName,
          signedAt: after.signedAt,
          ackNote: after.ackNote,
        },
        reason: `电子签收受控文档 ${after.docCode} (${after.docVersion})`,
      },
      tx,
    );

    return { item: after, alreadySigned: false };
  });
}

export async function getTrainingMatrix(
  db: Database,
  filters?: {
    search?: string;
    source?: string;
    page?: number;
    pageSize?: number;
    limit?: number;
    offset?: number;
  },
): Promise<QmsPaginatedResult<QmsTrainingMatrixRow>> {
  const where: string[] = [];
  const bind: unknown[] = [];
  let idx = 1;

  const search = sanitizePlainText(filters?.search ?? '');
  if (search) {
    where.push(`("doc_code" ILIKE $${idx} OR "doc_name" ILIKE $${idx} OR "doc_version" ILIKE $${idx})`);
    bind.push(`%${search}%`);
    idx += 1;
  }
  if (filters?.source && (QMS_TRAINING_DOC_SOURCES as readonly string[]).includes(filters.source)) {
    where.push(`"source" = $${idx}`);
    bind.push(filters.source);
    idx += 1;
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { page, pageSize, limit, offset } = resolvePagination(filters);

  const countRows = await execSql(
    db,
    `SELECT COUNT(*)::int AS total FROM "qms_training_docs" ${whereSql}`,
    bind,
  );
  const total = Number(countRows[0]?.total ?? 0);

  const docRows = await execSql(
    db,
    `SELECT * FROM "qms_training_docs" ${whereSql} ORDER BY "published_at" DESC, "id" DESC LIMIT $${idx} OFFSET $${idx + 1}`,
    [...bind, limit, offset],
  );

  const docs = docRows.map((docRow) => mapTrainingDocRow(docRow));
  const docIds = docs.map((doc) => doc.id);
  const taskRowsByDocId = new Map<number, Record<string, unknown>[]>();
  if (docIds.length > 0) {
    const placeholders = docIds.map((_, i) => `$${i + 1}`).join(', ');
    const allTaskRows = await execSql(
      db,
      `SELECT * FROM "qms_training_tasks" WHERE "doc_id" IN (${placeholders}) ORDER BY "id" ASC`,
      docIds,
    );
    for (const row of allTaskRows) {
      const docId = Number(row.doc_id);
      const bucket = taskRowsByDocId.get(docId);
      if (bucket) {
        bucket.push(row);
      } else {
        taskRowsByDocId.set(docId, [row]);
      }
    }
  }

  const items: QmsTrainingMatrixRow[] = [];
  for (const doc of docs) {
    const taskRows = taskRowsByDocId.get(doc.id) ?? [];
    const tasks = taskRows.map((t) =>
      mapTrainingTaskRow({
        ...t,
        joined_doc_name: doc.docName,
        doc_source: doc.source,
        doc_effective_at: doc.effectiveAt,
        doc_change_summary: doc.changeSummary,
        doc_published_by_name: doc.publishedByName,
      }),
    );
    const totalAssignees = tasks.length;
    const signedCount = tasks.filter((t) => t.status === 'signed').length;
    const overdueCount = tasks.filter((t) => t.status === 'overdue').length;
    const pendingCount = tasks.filter((t) => t.status === 'pending').length;
    const completionRate = totalAssignees > 0 ? Math.round((signedCount / totalAssignees) * 100) : 100;

    items.push({
      docId: doc.id,
      docCode: doc.docCode,
      docName: doc.docName,
      docVersion: doc.docVersion,
      source: doc.source,
      effectiveAt: doc.effectiveAt,
      changeSummary: doc.changeSummary,
      publishedByName: doc.publishedByName,
      publishedAt: doc.publishedAt,
      totalAssignees,
      signedCount,
      pendingCount,
      overdueCount,
      completionRate,
      tasks,
    });
  }

  return { items, total, page, pageSize };
}

export async function exportTrainingEvidence(
  db: Database,
  filters?: { docId?: number; status?: string },
): Promise<QmsTrainingEvidenceExport> {
  const where: string[] = [];
  const bind: unknown[] = [];
  let idx = 1;

  const docId =
    filters?.docId && Number.isSafeInteger(filters.docId) && filters.docId > 0
      ? filters.docId
      : null;
  if (docId !== null) {
    where.push(`"t"."doc_id" = $${idx}`);
    bind.push(docId);
    idx += 1;
  }
  if (filters?.status === 'signed') {
    where.push(`"t"."status" = 'signed'`);
  } else if (filters?.status === 'overdue') {
    where.push(
      `("t"."status" = 'overdue' OR ("t"."status" = 'pending' AND "t"."due_at" IS NOT NULL AND "t"."due_at" < NOW()))`,
    );
  } else if (filters?.status === 'pending') {
    where.push(`("t"."status" = 'pending' AND ("t"."due_at" IS NULL OR "t"."due_at" >= NOW()))`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await execSql(
    db,
    `SELECT "t".*,
            "d"."doc_name" AS "joined_doc_name",
            "d"."source" AS "doc_source",
            "d"."effective_at" AS "doc_effective_at",
            "d"."change_summary" AS "doc_change_summary",
            "d"."published_by_name" AS "doc_published_by_name"
     FROM "qms_training_tasks" "t"
     LEFT JOIN "qms_training_docs" "d" ON "d"."id" = "t"."doc_id"
     ${whereSql}
     ORDER BY "t"."doc_id" DESC, "t"."id" ASC`,
    bind,
  );

  const items: QmsTrainingEvidenceItem[] = rows.map((row) => {
    const task = mapTrainingTaskRow(row);
    return {
      taskId: task.id,
      docId: task.docId,
      docCode: task.docCode,
      docName: redactPiiText(task.docName),
      docVersion: task.docVersion,
      source: task.source,
      effectiveAt: task.effectiveAt,
      assigneeUserId: task.assigneeUserId,
      status: task.status,
      dueAt: task.dueAt,
      signedAt: task.signedAt,
      signedByName: redactPiiText(task.signedByName),
      ackNote: redactPiiText(task.ackNote),
    };
  });

  return {
    exportedAt: new Date().toISOString(),
    docId,
    totalRecords: items.length,
    items,
  };
}
