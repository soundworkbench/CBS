import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import type { ExGuardEvaluationResult } from '../../shared/bom-substitute/index';
import type { PlmEcr, PlmVaultFile } from '../../shared/plm/index';
import { parseOptionalNumericId } from '../access-control/errors';
import type { WorkbenchActor } from '../auth-helpers';
import {
  evaluateExGuardFromPrefetch,
  findBomAncestorsMap,
  hasExComplianceSignal,
  isActiveExComplianceCert,
  parseJsonStringList,
  prefetchExGuardBundle,
} from '../bom-substitute/ex-guard-evaluator';
import { supplierRisks, type SupplierRisk } from './wave2';
import { parseJsonArray, PlmServiceError, toIso, toPlain } from '../plm/common';
import { mapEcrRow } from '../plm/ecr-mapper';
import { createEcr } from '../plm/ecr-service';
import { convertQualityIssueToEcr } from '../plm/quality-service';

export const RD_PLM_DOC_RELEASED_EVENT = 'rd.plm.docReleased' as const;

export const QMS_BRIDGE_ACTION_NAMES = [
  'qmsCapaCreateEcr',
  'plmDocReleasesSince',
  'qmsPartSafetyProfile',
  'qmsCapaBackfillIssue',
  'rdIssueEscalateToQms',
  'qmsEscalatedIssuesSince',
  'qmsUpsertSupplierRisk',
  'qmsSupplierRisks',
] as const;

export const QMS_CAPA_ECR_ALLOWED_ROLES = [
  ...WORKBENCH_WRITE_ALLOWED_ROLES,
  'qms_admin',
  'qms_qa_mgr',
  'qms_qe',
  'qms_sqe',
] as const;

export const QMS_BRIDGE_READ_ROLES = [
  ...WORKBENCH_WRITE_ALLOWED_ROLES,
  'rd_viewer',
  'pmo',
  'mcp_readonly',
  'qms_admin',
  'qms_qa_mgr',
  'qms_qe',
  'qms_sqe',
  'qms_doc_ctrl',
  'qms_viewer',
] as const;

export const QMS_CAPA_EXTERNAL_TABLE_KEY = 'qms_capa' as const;

const ECR_REASON_TYPES = ['降本', '品质整改', '供应替代', '客户定制', '工艺优化'] as const;

export const QmsCapaCreateEcrInputSchema = z.object({
  capaCode: z.string().trim().min(1).max(64),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  qualityIssueNo: z.string().trim().min(1).max(64).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  reasonType: z.enum(ECR_REASON_TYPES).optional(),
  targetMaterials: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  partSapCode: z.string().trim().min(1).max(80).optional(),
  material: z.string().trim().min(1).max(80).optional(),
  sourceNcrCode: z.string().trim().max(64).optional(),
  rootCause: z.string().trim().max(1000).optional(),
  capaAction: z.string().trim().max(1000).optional(),
  evalNote: z.string().trim().max(1000).optional(),
  moldCostEst: z.number().min(0).max(1e9).optional(),
  obsoleteStockEst: z.number().min(0).max(1e9).optional(),
  cycleDaysEst: z.number().int().min(0).max(3650).optional(),
  submitImmediately: z.boolean().optional(),
  involvesCertification: z.boolean().optional(),
  projectName: z.string().trim().max(120).optional(),
  productModel: z.string().trim().max(120).optional(),
  beforeChangeDesc: z.string().trim().max(2000).optional(),
  afterChangePlan: z.string().trim().max(2000).optional(),
  applicantName: z.string().trim().min(1).max(60).optional(),
});

export type QmsCapaCreateEcrInput = z.infer<typeof QmsCapaCreateEcrInputSchema>;

export interface QmsCapaCreateEcrResponse {
  readonly ok: true;
  readonly idempotent: boolean;
  readonly created: boolean;
  readonly capaCode: string;
  readonly idempotencyKey: string;
  readonly ecr: PlmEcr;
  readonly linkedQualityIssueNo: string | null;
}

export interface PlmDocReleasedEventPayload {
  readonly eventType: typeof RD_PLM_DOC_RELEASED_EVENT;
  readonly fileId: string;
  readonly docMasterId: string;
  readonly sapCode: string;
  readonly fileName: string;
  readonly fileCategory: string;
  readonly version: string;
  readonly majorRev: string;
  readonly minorIter: number;
  readonly sha256: string | null;
  readonly lifecycle: '已发布';
  readonly ecnNo: string | null;
  readonly releasedAt: string;
  readonly releasedBy: string | null;
  readonly drawingPackageCode: string | null;
  readonly source: 'vault_release' | 'drawing_pkg_release';
}

export interface PlmDocReleaseRecord {
  readonly fileId: string;
  readonly docMasterId: string;
  readonly sapCode: string;
  readonly fileName: string;
  readonly fileCategory: string;
  readonly version: string;
  readonly majorRev: string;
  readonly minorIter: number;
  readonly sha256: string | null;
  readonly lifecycle: '已发布';
  readonly ecnNo: string | null;
  readonly isLatest: boolean;
  readonly releasedAt: string;
  readonly releasedBy: string | null;
  readonly drawingPackageCode: string | null;
}

export interface PlmDocReleasesSinceResponse {
  readonly ok: true;
  readonly since: string | null;
  readonly nextSince: string | null;
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly total: number;
  readonly count: number;
  readonly items: PlmDocReleaseRecord[];
}

export interface QmsPartSafetyProfile {
  readonly supplierRisks: SupplierRisk[];
  readonly ok: true;
  readonly sapCode: string;
  readonly partFound: boolean;
  readonly partName: string | null;
  readonly isExProof: boolean;
  readonly isSafetyCritical: boolean;
  readonly guardBlocked: boolean;
  readonly guardTriggered: boolean;
  readonly guardSource: ExGuardEvaluationResult['source'];
  readonly guardType: ExGuardEvaluationResult['guard_type'];
  readonly allowWithEcr: boolean;
  readonly requiresEcrForChange: boolean;
  readonly certNo: string | null;
  readonly reason: string | null;
  readonly signals: string[];
  readonly exAncestors: string[];
  readonly matchedLockIds: number[];
  readonly activeLocks: Array<{
    readonly id: number;
    readonly partSapCode: string;
    readonly parentSapCode: string | null;
    readonly guardType: string;
    readonly certNo: string | null;
    readonly allowSubstituteWithEcr: boolean;
    readonly reason: string | null;
  }>;
  readonly activeCerts: Array<{
    readonly certNo: string;
    readonly certType: string;
    readonly status: string;
    readonly safetyCritical: boolean;
    readonly isExCert: boolean;
    readonly expiryDate: string | null;
  }>;
  readonly exGuard: ExGuardEvaluationResult;
}

function normalizeRawCapaInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const raw = input as Record<string, unknown>;
  return {
    ...raw,
    capaCode: raw.capaCode ?? raw.capa_code,
    idempotencyKey: raw.idempotencyKey ?? raw.idempotency_key,
    qualityIssueNo: raw.qualityIssueNo ?? raw.quality_issue_no ?? raw.issueNo ?? raw.issue_no,
    targetMaterials: raw.targetMaterials ?? raw.target_materials,
    partSapCode: raw.partSapCode ?? raw.part_sap_code,
    sourceNcrCode: raw.sourceNcrCode ?? raw.source_ncr_code,
    rootCause: raw.rootCause ?? raw.root_cause,
    capaAction: raw.capaAction ?? raw.capa_action,
    evalNote: raw.evalNote ?? raw.eval_note,
  };
}

export function resolveCapaIdempotencyKey(rawInput: unknown): {
  capaCode: string;
  idempotencyKey: string;
} {
  const normalized = normalizeRawCapaInput(rawInput);
  const capaCode = typeof normalized.capaCode === 'string' ? normalized.capaCode.trim() : '';
  const explicit =
    typeof normalized.idempotencyKey === 'string' ? normalized.idempotencyKey.trim() : '';
  return {
    capaCode,
    idempotencyKey: explicit || capaCode,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    code?: string;
    original?: { code?: string };
    parent?: { code?: string };
  };
  const code = e.original?.code ?? e.parent?.code ?? e.code;
  return (
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    e.name === 'SequelizeUniqueConstraintError'
  );
}

function resolveTargetMaterials(data: QmsCapaCreateEcrInput): string[] {
  const collected: string[] = [];
  if (Array.isArray(data.targetMaterials)) {
    collected.push(...data.targetMaterials);
  }
  if (data.partSapCode) collected.push(data.partSapCode);
  if (data.material) collected.push(data.material);
  return Array.from(new Set(collected.map((m) => m.trim()).filter(Boolean)));
}

async function writeCapaEcrAudit(
  db: Database,
  transaction: unknown,
  actor: WorkbenchActor,
  detail: {
    capaCode: string;
    idempotencyKey: string;
    ecrNo: string;
    qualityIssueNo: string | null;
    targetMaterials: string[];
  },
  nowMs: number,
): Promise<void> {
  const auditCol = db.getCollection('rd_access_audit_logs');
  if (!auditCol?.model) return;
  await auditCol.model.create(
    {
      event_type: 'sensitive_action',
      actor_user_id: parseOptionalNumericId(actor.userId),
      actor_role_label: 'QMS/RD',
      target_identifier: 'qmsCapaCreateEcr',
      after_json: detail,
      reason: `QMS CAPA ${detail.capaCode} 发起工程变更申请 ${detail.ecrNo}`,
      created_at: new Date(nowMs),
    },
    transaction ? { transaction } : undefined,
  );
}

export async function qmsCapaCreateEcr(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<QmsCapaCreateEcrResponse> {
  const parsed = QmsCapaCreateEcrInputSchema.safeParse(normalizeRawCapaInput(input));
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_QMS_CAPA_ECR_INPUT', 400, 'QMS CAPA 发起 ECR 参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const idempotencyKey = data.idempotencyKey ?? data.capaCode;
  const targetMaterials = resolveTargetMaterials(data);

  if (!data.qualityIssueNo) {
    if (!data.title) {
      throw new PlmServiceError('INVALID_QMS_CAPA_ECR_INPUT', 400, '请提供变更申请主题 title');
    }
    if (targetMaterials.length === 0) {
      throw new PlmServiceError(
        'INVALID_QMS_CAPA_ECR_INPUT',
        400,
        '请至少提供 1 个关联料号（targetMaterials / partSapCode / material）',
      );
    }
  }

  const ecrCol = db.getCollection('rd_plm_ecrs');
  if (!ecrCol?.model) {
    throw new PlmServiceError('ECR_COLLECTION_MISSING', 500, 'ECR 数据表未注册');
  }

  const findExisting = async (transaction?: unknown): Promise<PlmEcr | null> => {
    const existingRow = await ecrCol.model.findOne({
      where: {
        external_table_key: QMS_CAPA_EXTERNAL_TABLE_KEY,
        external_record_id: idempotencyKey,
      },
      ...(transaction ? { transaction } : {}),
    });
    return existingRow ? mapEcrRow(toPlain(existingRow)) : null;
  };

  try {
    return await db.sequelize.transaction(async (transaction: unknown) => {
      const existing = await findExisting(transaction);
      if (existing) {
        return {
          ok: true as const,
          idempotent: true,
          created: false,
          capaCode: data.capaCode,
          idempotencyKey,
          ecr: existing,
          linkedQualityIssueNo: data.qualityIssueNo ?? null,
        };
      }

      let createdEcr: PlmEcr;
      if (data.qualityIssueNo) {
        const converted = await convertQualityIssueToEcr(
          db,
          {
            issueNo: data.qualityIssueNo,
            moldCostEst: data.moldCostEst,
            obsoleteStockEst: data.obsoleteStockEst,
            cycleDaysEst: data.cycleDaysEst,
          },
          actor,
          nowMs,
          transaction,
        );
        createdEcr = converted.ecr;
      } else {
        const evalSummary = [
          `来源 QMS CAPA：${data.capaCode}`,
          data.sourceNcrCode ? `来源 NCR：${data.sourceNcrCode}` : null,
          data.rootCause ? `8D 根因：${data.rootCause}` : null,
          data.capaAction ? `CAPA 措施：${data.capaAction}` : null,
          data.evalNote ?? null,
        ]
          .filter(Boolean)
          .join(' | ')
          .slice(0, 1000);

        createdEcr = await createEcr(
          db,
          {
            title: data.title!,
            reasonType: data.reasonType ?? '品质整改',
            targetMaterials,
            moldCostEst: data.moldCostEst ?? 0,
            obsoleteStockEst: data.obsoleteStockEst ?? 0,
            cycleDaysEst: data.cycleDaysEst ?? 7,
            evalNote: evalSummary,
            submitImmediately: data.submitImmediately ?? true,
            involvesCertification: data.involvesCertification,
            projectName: data.projectName,
            productModel: data.productModel,
            beforeChangeDesc: data.beforeChangeDesc,
            afterChangePlan: data.afterChangePlan,
            applicantName: data.applicantName,
          },
          actor,
          nowMs,
          transaction,
        );
      }

      await ecrCol.model.update(
        {
          external_table_key: QMS_CAPA_EXTERNAL_TABLE_KEY,
          external_record_id: idempotencyKey,
        },
        { where: { ecr_no: createdEcr.ecrNo }, transaction },
      );

      const finalEcr: PlmEcr = {
        ...createdEcr,
        externalTableKey: QMS_CAPA_EXTERNAL_TABLE_KEY,
        externalRecordId: idempotencyKey,
      };

      await writeCapaEcrAudit(
        db,
        transaction,
        actor,
        {
          capaCode: data.capaCode,
          idempotencyKey,
          ecrNo: finalEcr.ecrNo,
          qualityIssueNo: data.qualityIssueNo ?? null,
          targetMaterials: finalEcr.targetMaterials,
        },
        nowMs,
      );

      return {
        ok: true as const,
        idempotent: false,
        created: true,
        capaCode: data.capaCode,
        idempotencyKey,
        ecr: finalEcr,
        linkedQualityIssueNo: data.qualityIssueNo ?? null,
      };
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const existing = await findExisting();
      if (existing) {
        return {
          ok: true as const,
          idempotent: true,
          created: false,
          capaCode: data.capaCode,
          idempotencyKey,
          ecr: existing,
          linkedQualityIssueNo: data.qualityIssueNo ?? null,
        };
      }
    }
    throw err;
  }
}

export function buildDocReleasedPayload(
  file: Pick<
    PlmVaultFile,
    | 'fileId'
    | 'docMasterId'
    | 'sapCode'
    | 'fileName'
    | 'fileCategory'
    | 'version'
    | 'majorRev'
    | 'minorIter'
    | 'sha256'
    | 'ecnNo'
  >,
  opts: {
    releasedAt?: string;
    releasedBy?: string | null;
    drawingPackageCode?: string | null;
    source: 'vault_release' | 'drawing_pkg_release';
  },
): PlmDocReleasedEventPayload {
  return {
    eventType: RD_PLM_DOC_RELEASED_EVENT,
    fileId: file.fileId,
    docMasterId: file.docMasterId || `DOC-${file.fileId}`,
    sapCode: file.sapCode,
    fileName: file.fileName,
    fileCategory: file.fileCategory,
    version: file.version,
    majorRev: file.majorRev || 'A',
    minorIter: file.minorIter ?? 1,
    sha256: file.sha256 ? String(file.sha256) : null,
    lifecycle: '已发布',
    ecnNo: file.ecnNo ?? null,
    releasedAt: opts.releasedAt ?? new Date().toISOString(),
    releasedBy: opts.releasedBy ?? null,
    drawingPackageCode: opts.drawingPackageCode ?? null,
    source: opts.source,
  };
}

function parseTimestampParam(raw: string | undefined): { iso: string; ms: number } | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const numeric = /^\d{10,16}$/.test(trimmed) ? Number(trimmed) : NaN;
  const date = Number.isFinite(numeric) ? new Date(numeric) : new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new PlmServiceError('INVALID_SINCE_PARAM', 400, `无效的时间参数 since：${trimmed}`);
  }
  return { iso: date.toISOString(), ms: date.getTime() };
}

function parseCursorParam(raw: string | undefined): { ms: number; fileId: string } | null {
  if (!raw || !raw.trim()) return null;
  const sepIdx = raw.indexOf('|');
  if (sepIdx <= 0 || sepIdx === raw.length - 1) {
    throw new PlmServiceError('INVALID_CURSOR_PARAM', 400, '无效的分页游标 cursor');
  }
  const tsPart = raw.slice(0, sepIdx).trim();
  const fileId = raw.slice(sepIdx + 1).trim();
  const parsedTs = parseTimestampParam(tsPart);
  if (!parsedTs || !fileId) {
    throw new PlmServiceError('INVALID_CURSOR_PARAM', 400, '无效的分页游标 cursor');
  }
  return { ms: parsedTs.ms, fileId };
}

function resolveRowReleasedAt(plain: Record<string, unknown>): { iso: string; ms: number } {
  const candidate =
    plain.released_at ?? plain.updatedAt ?? plain.updated_at ?? plain.uploaded_at ?? plain.createdAt;
  const iso = toIso(candidate);
  const ms = new Date(iso).getTime();
  return { iso, ms: Number.isNaN(ms) ? 0 : ms };
}

export async function listPlmDocReleasesSince(
  db: Database,
  query: {
    since?: string;
    cursor?: string;
    sapCode?: string;
    fileCategory?: string;
    limit?: number;
  } = {},
): Promise<PlmDocReleasesSinceResponse> {
  const since = parseTimestampParam(query.since);
  const cursor = parseCursorParam(query.cursor);
  const sapCode = (query.sapCode ?? '').trim();
  const fileCategory = (query.fileCategory ?? '').trim();
  const rawLimit = query.limit ?? 50;
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
    throw new PlmServiceError('INVALID_LIMIT_PARAM', 400, 'limit 必须为 1 到 200 之间的整数');
  }

  const col = db.getCollection('rd_plm_files');
  const rawRows = col?.model
    ? await col.model.findAll({ where: { lifecycle: '已发布' } })
    : [];

  const records: Array<{ ms: number; record: PlmDocReleaseRecord }> = [];
  for (const row of rawRows) {
    const plain = toPlain(row);
    if (String(plain.lifecycle ?? '') !== '已发布') continue;
    const rowSap = String(plain.sap_code ?? '').trim();
    const rowCat = String(plain.file_category ?? '').trim();
    if (sapCode && rowSap !== sapCode) continue;
    if (fileCategory && rowCat !== fileCategory) continue;

    const fileId = String(plain.file_id ?? '').trim();
    if (!fileId) continue;
    const { iso, ms } = resolveRowReleasedAt(plain);

    if (since && ms < since.ms) continue;
    if (cursor && (ms < cursor.ms || (ms === cursor.ms && fileId <= cursor.fileId))) {
      continue;
    }

    records.push({
      ms,
      record: {
        fileId,
        docMasterId:
          plain.doc_master_id && String(plain.doc_master_id).trim()
            ? String(plain.doc_master_id).trim()
            : `DOC-${fileId}`,
        sapCode: rowSap,
        fileName: String(plain.file_name ?? ''),
        fileCategory: rowCat || 'pdf_2d',
        version: String(plain.version ?? 'A.1'),
        majorRev: String(plain.major_rev ?? 'A'),
        minorIter: Number(plain.minor_iter ?? 1),
        sha256: plain.sha256 ? String(plain.sha256) : null,
        lifecycle: '已发布',
        ecnNo: plain.ecn_no ? String(plain.ecn_no) : null,
        isLatest: plain.is_latest !== false,
        releasedAt: iso,
        releasedBy: plain.uploaded_by ? String(plain.uploaded_by) : null,
        drawingPackageCode: plain.drawing_package_id ? String(plain.drawing_package_id) : null,
      },
    });
  }

  records.sort((a, b) => a.ms - b.ms || a.record.fileId.localeCompare(b.record.fileId));

  const total = records.length;
  const page = records.slice(0, rawLimit).map((r) => r.record);
  const hasMore = total > rawLimit;
  const last = page[page.length - 1] ?? null;

  return {
    ok: true,
    since: since?.iso ?? null,
    nextSince: last ? last.releasedAt : (since?.iso ?? null),
    nextCursor: last ? `${last.releasedAt}|${last.fileId}` : null,
    hasMore,
    total,
    count: page.length,
    items: page,
  };
}

const PartSafetyProfileQuerySchema = z.object({
  sapCode: z.string().trim().min(1).max(80),
  parentSapCode: z.string().trim().min(1).max(80).optional(),
  approvalEcrNo: z.string().trim().min(1).max(80).optional(),
});

export async function getQmsPartSafetyProfile(
  db: Database,
  input: {
    sapCode?: string;
    partSapCode?: string;
    material?: string;
    parentSapCode?: string;
    approvalEcrNo?: string;
  },
): Promise<QmsPartSafetyProfile> {
  const parsed = PartSafetyProfileQuerySchema.safeParse({
    sapCode: input.sapCode ?? input.partSapCode ?? input.material ?? '',
    parentSapCode: input.parentSapCode?.trim() || undefined,
    approvalEcrNo: input.approvalEcrNo?.trim() || undefined,
  });
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_PART_SAFETY_QUERY', 400, '缺少有效的料号参数 sapCode', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { sapCode, parentSapCode, approvalEcrNo } = parsed.data;
  const scope = parentSapCode ? 'local_row' : 'global_part';
  const ancestorSeeds = scope === 'local_row' && parentSapCode ? [parentSapCode] : [sapCode];
  const ancestorsBySap = await findBomAncestorsMap(db, ancestorSeeds);
  const discoveredAncestors = ancestorSeeds.flatMap((s) => ancestorsBySap.get(s) ?? []);

  const bundle = await prefetchExGuardBundle(db, {
    partCodes: [sapCode, ...(parentSapCode ? [parentSapCode] : []), ...discoveredAncestors],
    lockPartCodes: [sapCode],
    ecrNos: approvalEcrNo ? [approvalEcrNo] : [],
    ancestorsBySap,
  });

  const exGuard = evaluateExGuardFromPrefetch(
    {
      scope,
      parentSapCode: parentSapCode ?? null,
      primarySapCode: sapCode,
      approvalEcrNo: approvalEcrNo ?? null,
    },
    bundle,
  );

  const part = bundle.partsBySap.get(sapCode) ?? null;
  const vendors = parseJsonArray<{ vendor?: unknown }>(part?.avl_json)
    .map(entry => entry?.vendor).filter((value): value is string => typeof value === 'string' && !!value.trim());
  const risks = await supplierRisks(db, { partSapCode: sapCode, activeOnly: true }, vendors);
  const partSignal = hasExComplianceSignal(part);
  const activeLocks = bundle.locksByPart.get(sapCode) ?? [];
  const rawActiveCerts = bundle.activeCertsByMaterial.get(sapCode) ?? [];

  const activeCerts = rawActiveCerts.map((cert) => ({
    certNo: String(cert.cert_no ?? ''),
    certType: String(cert.cert_type ?? ''),
    status: String(cert.status ?? 'valid'),
    safetyCritical: Boolean(cert.safety_critical),
    isExCert: isActiveExComplianceCert(cert),
    expiryDate: cert.expiry_date ? toIso(cert.expiry_date) : null,
  }));

  const exAncestors: string[] = [];
  const ancestorCandidates =
    scope === 'local_row' && parentSapCode
      ? [parentSapCode, ...discoveredAncestors]
      : discoveredAncestors;

  for (const ancCode of Array.from(new Set(ancestorCandidates))) {
    const ancSig = hasExComplianceSignal(bundle.partsBySap.get(ancCode));
    const ancCert = (bundle.activeCertsByMaterial.get(ancCode) ?? []).some(
      isActiveExComplianceCert,
    );
    if (ancSig.matched || ancCert) {
      exAncestors.push(ancCode);
    }
  }

  const hasActiveExCert = activeCerts.some((c) => c.isExCert);
  const hasSafetyCert = activeCerts.some((c) => c.safetyCritical);
  const isExProof =
    exGuard.triggered || partSignal.matched || hasActiveExCert || exAncestors.length > 0;
  const isSafetyCritical = isExProof || hasSafetyCert || activeLocks.length > 0;

  const complianceTags = part ? parseJsonStringList(part.compliance_tags_json) : [];
  const signals = Array.from(
    new Set([
      ...partSignal.signals,
      ...(hasActiveExCert ? ['有效防爆证书'] : []),
      ...(hasSafetyCert ? ['安规关键件证书'] : []),
      ...(activeLocks.length > 0 ? ['显式防爆禁替锁'] : []),
      ...(exAncestors.length > 0 ? [`上游防爆整机:${exAncestors.join(',')}`] : []),
      ...complianceTags.filter((t) => /safety|安规|ul|ce|ccc|tuv/i.test(t)).map((t) => `合规标签:${t}`),
    ]),
  );

  return {
    ok: true,
    sapCode,
    supplierRisks: risks.items,
    partFound: part !== null,
    partName: part && typeof part.name === 'string' ? part.name : null,
    isExProof,
    isSafetyCritical,
    guardBlocked: exGuard.blocked,
    guardTriggered: exGuard.triggered,
    guardSource: exGuard.source,
    guardType: exGuard.guard_type,
    allowWithEcr: exGuard.allow_substitute_with_ecr,
    requiresEcrForChange: isSafetyCritical || exGuard.triggered,
    certNo: exGuard.cert_no ?? activeCerts.find((c) => c.isExCert || c.safetyCritical)?.certNo ?? null,
    reason: exGuard.reason,
    signals,
    exAncestors,
    matchedLockIds: exGuard.matched_lock_ids,
    activeLocks: activeLocks.map((l) => ({
      id: l.id,
      partSapCode: l.part_sap_code,
      parentSapCode: l.parent_sap_code,
      guardType: l.guard_type,
      certNo: l.cert_no,
      allowSubstituteWithEcr: l.allow_substitute_with_ecr,
      reason: l.reason,
    })),
    activeCerts,
    exGuard,
  };
}
