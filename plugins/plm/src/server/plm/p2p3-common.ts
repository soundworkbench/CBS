import { memberKey } from './org-directory';
import { z } from 'zod';
import { PLM_CERT_TYPES } from '../../shared/plm/certReports';

// ==================== Zod Schemas ====================

const PartRequestProductTypeSchema = z.enum(['FERT', 'HALB', 'HAWA', 'ROH']);
const ReuseGradeSchema = z.enum(['CBB 复用', '优选标准件', '专用件']);
const BaselineStageTagSchema = z.enum(['EVT', 'DVT', 'PVT', 'MP']);
const EcrReasonTypeSchema = z.enum(['降本', '品质整改', '供应替代', '客户定制', '工艺优化']);
const CcbDeptSchema = z.enum(['研发', '结构', '硬件', '品质采购']);
const QualityStageSchema = z.enum(['EVT', 'DVT', 'PVT', '量产']);
const QualitySeveritySchema = z.enum(['S0致命', 'S1严重', 'S2一般']);
const QualityStatusSchema = z.enum(['open', 'analyzing', 'capa_pending', 'verifying', 'closed']);
const CertTypeSchema = z.enum(PLM_CERT_TYPES);
const ReqRecordTypeSchema = z.enum(['rtm', 'avl_qual']);
const ReqTestResultSchema = z.enum(['pending', 'pass', 'fail']);

export const PartRequestCreateSchema = z
  .object({
    proposedName: z.string().trim().min(2).max(200),
    spec: z.string().trim().min(1).max(600),
    productType: PartRequestProductTypeSchema,
    productGroup: z.string().trim().max(80).optional(),
    baseUnit: z.string().trim().min(1).max(24).optional(),
    reuseGrade: ReuseGradeSchema.optional(),
  })
  .strict();

export const PartRequestReviewSchema = z
  .object({
    requestNo: z.string().trim().min(1).max(64),
    decision: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(400).optional(),
    overrideReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const BaselineFreezeSchema = z
  .object({
    productId: z.string().trim().min(1).max(120),
    bomKey: z.string().trim().max(180).optional(),
    plant: z.string().trim().max(32).optional(),
    stageTag: BaselineStageTagSchema,
    name: z.string().trim().min(1).max(160),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

const EcrReviewRoleSchema = z.enum([
  'dqe',
  'product_manager',
  'project_manager',
  'rd_lead',
  'sqe',
  'mfg_eng',
  'qa_test',
  'custom',
]);

const EcrReviewNodeInputSchema = z
  .object({
    nodeId: z.string().trim().max(64).optional(),
    role: EcrReviewRoleSchema,
    roleLabel: z.string().trim().max(64).optional(),
    assigneeName: z.string().trim().max(80),
    assigneeMemberKey: memberKey.nullish(),
    assigneeUserId: z.string().trim().max(80).nullable().optional(),
    required: z.boolean().optional(),
  })
  .strict();

const EcrInventoryPlanSchema = z
  .object({
    currentStock: z.number().finite().min(0).max(1e9).nullable().optional(),
    inTransitPo: z.number().finite().min(0).max(1e9).nullable().optional(),
    supplierWip: z.number().finite().min(0).max(1e9).nullable().optional(),
    disposition: z.string().trim().max(600).nullable().optional(),
  })
  .strict();

const TargetMaterialsSchema = z.union([
  z.array(z.string().trim().min(1).max(80)).min(1).max(50),
  z.string().trim().min(1).max(2000),
]);

const EcrBodyFields = {
  applicantName: z.string().trim().max(80).optional(),
  title: z.string().trim().min(2).max(200),
  changeScope: z.string().min(1).max(32).optional(),
  reasonType: EcrReasonTypeSchema.optional(),
  targetMaterials: TargetMaterialsSchema,
  moldCostEst: z.number().finite().min(0).max(1e9).optional(),
  obsoleteStockEst: z.number().finite().min(0).max(1e9).optional(),
  cycleDaysEst: z.number().int().min(0).max(1000).optional(),
  evalNote: z.string().trim().max(1000).optional(),
  submitImmediately: z.boolean().optional(),
  applyDate: z.string().trim().max(40).optional(),
  projectName: z.string().trim().max(160).optional(),
  productModel: z.string().trim().max(160).optional(),
  beforeChangeDesc: z.string().trim().max(4000).optional(),
  afterChangePlan: z.string().trim().max(4000).optional(),
  rohsCompliant: z.boolean().optional(),
  rdTestResult: z.string().trim().max(4000).optional(),
  qaTestResult: z.string().trim().max(4000).optional(),
  pilotRunQty: z.number().int().min(0).max(1e7).optional(),
  inventoryPlan: EcrInventoryPlanSchema.optional(),
  involvesCertification: z.boolean().optional(),
  notifyDepartments: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  reviewNodes: z.array(EcrReviewNodeInputSchema).max(30).optional(),
  formMode: z.enum(['jl_qa_005', 'legacy']).optional(),
};

export const EcrCreateSchema = z.object(EcrBodyFields).strict();

export const EcrUpdateSchema = z
  .object({
    ecrNo: z.string().trim().min(1).max(64),
    ...EcrBodyFields,
  })
  .strict();

export const EcrTransitionSchema = z
  .object({
    ecrNo: z.string().trim().min(1).max(64),
    applicantName: z.string().trim().max(80).optional(),
    expectedApplicant: z.string().max(255).optional(),
    action: z.enum(['update_applicant', 'submit', 'submit_review', 'approve', 'reject', 'convert_to_ecn']),
    evalNote: z.string().trim().max(1000).optional(),
    switchMode: z.string().trim().max(120).optional(),
    tool: z.string().trim().max(80).optional(),
    overrideReason: z.string().trim().max(300).optional(),
    reviewNodes: z.array(EcrReviewNodeInputSchema).max(30).optional(),
  })
  .strict();

export const EcrNodeSignoffSchema = z
  .object({
    ecrNo: z.string().trim().min(1).max(64),
    nodeId: z.string().trim().min(1).max(64),
    decision: z.enum(['approved', 'rejected']),
    comment: z.string().trim().max(1000).optional(),
    isProxySignoff: z.boolean().optional(),
    proxyReason: z.string().trim().max(500).optional(),
  })
  .strict();

export const EcrNotifyDispatchSchema = z
  .object({
    ecrNo: z.string().trim().min(1).max(64),
    mode: z.enum(['dry_run', 'mark_notified']).optional(),
    departments: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    note: z.string().trim().max(600).optional(),
  })
  .strict();

const ExternalTableKeySchema = z.string().trim().min(1).max(120).optional();

export const EcrHistoricalImportItemSchema = z
  .object({
    externalTableKey: ExternalTableKeySchema,
    externalRecordId: z.string().trim().min(1).max(120),
    ecrNo: z.string().trim().min(1).max(64).optional(),
    title: z.string().trim().min(1).max(200),
    applicant: z.string().trim().max(80).optional(),
    applyDate: z.string().trim().max(40).optional(),
    projectName: z.string().trim().max(160).optional(),
    productModel: z.string().trim().max(160).optional(),
    reasonType: EcrReasonTypeSchema.optional(),
    beforeChangeDesc: z.string().trim().max(4000).optional(),
    afterChangePlan: z.string().trim().max(4000).optional(),
    targetMaterials: z.union([z.array(z.string().trim().max(80)).max(50), z.string().trim().max(2000)]).optional(),
    rohsCompliant: z.boolean().optional(),
    rdTestResult: z.string().trim().max(4000).optional(),
    qaTestResult: z.string().trim().max(4000).optional(),
    pilotRunQty: z.number().int().min(0).max(1e7).optional(),
    inventoryPlan: EcrInventoryPlanSchema.optional(),
    involvesCertification: z.boolean().optional(),
    notifyDepartments: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    status: z.enum(['notified_archived', 'rejected']).optional(),
    evalNote: z.string().trim().max(1000).optional(),
    reviewNodes: z.array(z.any()).max(30).optional(),
  })
  .strict();

export const EcrHistoricalImportSchema = z
  .object({
    externalTableKey: ExternalTableKeySchema,
    records: z.array(EcrHistoricalImportItemSchema).min(1).max(500),
  })
  .strict();

export const EcnSignoffSchema = z
  .object({
    ecnId: z.string().trim().min(1).max(64),
    dept: CcbDeptSchema,
    decision: z.enum(['approved', 'rejected']),
    comment: z.string().trim().max(300).optional(),
  })
  .strict();

export const EcnVerifyCloseSchema = z
  .object({
    ecnId: z.string().trim().min(1).max(64),
    effectiveBatchOrWo: z.string().trim().min(2).max(120),
    note: z.string().trim().max(400).optional(),
  })
  .strict();

export const QualityCreateSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    projectWorkItemId: z.string().trim().max(64).optional(),
    material: z.string().trim().min(1).max(80),
    stage: QualityStageSchema,
    severity: QualitySeveritySchema,
    rootCause: z.string().trim().max(1000).optional(),
    capaAction: z.string().trim().max(1000).optional(),
    ownerName: z.string().trim().max(80).optional(),
  })
  .strict();

export const QualityUpdateSchema = z
  .object({
    issueNo: z.string().trim().min(1).max(64),
    title: z.string().trim().min(2).max(200).optional(),
    stage: QualityStageSchema.optional(),
    severity: QualitySeveritySchema.optional(),
    status: QualityStatusSchema.optional(),
    rootCause: z.string().trim().max(1000).optional(),
    capaAction: z.string().trim().max(1000).optional(),
    linkedEcrNo: z.string().trim().max(64).nullable().optional(),
    linkedEcnNo: z.string().trim().max(64).nullable().optional(),
    resolvedRev: z.string().trim().max(32).nullable().optional(),
    ownerName: z.string().trim().max(80).optional(),
  })
  .strict();

export const QualityToEcrSchema = z
  .object({
    issueNo: z.string().trim().min(1).max(64),
    moldCostEst: z.number().finite().min(0).max(1e9).optional(),
    obsoleteStockEst: z.number().finite().min(0).max(1e9).optional(),
    cycleDaysEst: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

export const CertCreateSchema = z
  .object({
    certNo: z.string().trim().min(2).max(80).optional(),
    certType: CertTypeSchema,
    material: z.string().trim().min(1).max(80),
    productName: z.string().trim().min(1).max(160),
    authority: z.string().trim().min(1).max(160),
    issuedAt: z.string().trim().min(4).max(40),
    expiresAt: z.string().trim().min(4).max(40),
    safetyCritical: z.boolean().optional(),
    fileId: z.string().trim().max(80).nullable().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const CertUpdateSchema = z
  .object({
    certNo: z.string().trim().min(1).max(80),
    certType: CertTypeSchema.optional(),
    productName: z.string().trim().min(1).max(160).optional(),
    authority: z.string().trim().min(1).max(160).optional(),
    issuedAt: z.string().trim().min(4).max(40).optional(),
    expiresAt: z.string().trim().min(4).max(40).optional(),
    safetyCritical: z.boolean().optional(),
    fileId: z.string().trim().max(80).nullable().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const RequirementCreateSchema = z
  .object({
    reqNo: z.string().trim().min(2).max(64).optional(),
    recordType: ReqRecordTypeSchema,
    productId: z.string().trim().max(80).optional(),
    material: z.string().trim().max(80).optional(),
    title: z.string().trim().min(2).max(200),
    category: z.string().trim().max(80).optional(),
    specTarget: z.string().trim().max(600).optional(),
    designRef: z.string().trim().max(160).optional(),
    testCaseRef: z.string().trim().max(160).optional(),
    testResult: ReqTestResultSchema.optional(),
    supplierName: z.string().trim().max(160).optional(),
    mpn: z.string().trim().max(120).optional(),
    status: z.string().trim().max(64).optional(),
    ownerName: z.string().trim().max(80).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const RequirementUpdateSchema = z
  .object({
    reqNo: z.string().trim().min(1).max(64),
    title: z.string().trim().min(2).max(200).optional(),
    category: z.string().trim().max(80).optional(),
    specTarget: z.string().trim().max(600).optional(),
    designRef: z.string().trim().max(160).optional(),
    testCaseRef: z.string().trim().max(160).optional(),
    testResult: ReqTestResultSchema.optional(),
    supplierName: z.string().trim().max(160).optional(),
    mpn: z.string().trim().max(120).optional(),
    status: z.string().trim().max(64).optional(),
    ownerName: z.string().trim().max(80).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const AvlQualApproveSchema = z
  .object({
    reqNo: z.string().trim().min(1).max(64),
    role: z.enum(['主', '备', '优选', '内部']).optional(),
    note: z.string().trim().max(300).optional(),
    ecnNo: z.string().trim().min(1).max(64).optional(),
    overrideReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const CadBomImportSchema = z
  .object({
    tool: z.string().trim().min(1).max(64),
    parentMaterial: z.string().trim().min(1).max(80),
    rows: z
      .array(
        z
          .object({
            sapCode: z.string().trim().min(1).max(80),
            name: z.string().trim().max(240).optional(),
            qty: z.number().finite().positive().max(1e9),
            unit: z.string().trim().max(24).optional(),
            designator: z.string().trim().max(120).optional(),
            note: z.string().trim().max(300).optional(),
          })
          .strict(),
      )
      .max(2000)
      .optional(),
    csvText: z.string().max(1_000_000).optional(),
  })
  .strict();

// ==================== Helper Utilities ====================

function buildCharacterBigrams(text: string): Set<string> {
  const norm = text.toLowerCase().replace(/[\s\-_/.,()（）【】[\]]+/g, '');
  const set = new Set<string>();
  if (norm.length === 0) return set;
  if (norm.length === 1) {
    set.add(norm);
    return set;
  }
  for (let i = 0; i < norm.length - 1; i++) {
    set.add(norm.slice(i, i + 2));
  }
  return set;
}

export function extractTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,;/|()（）【】[\]+*_]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 8);
}

export function computeSimilarityScore(query: string, candidateText: string): number {
  const qNorm = query.trim().toLowerCase();
  const cNorm = candidateText.trim().toLowerCase();
  if (!qNorm || !cNorm) return 0;
  if (cNorm === qNorm) return 1;

  const qBigrams = buildCharacterBigrams(qNorm);
  const cBigrams = buildCharacterBigrams(cNorm);
  if (qBigrams.size === 0 || cBigrams.size === 0) return 0;

  let overlap = 0;
  for (const bg of qBigrams) {
    if (cBigrams.has(bg)) overlap++;
  }
  const dice = (2 * overlap) / (qBigrams.size + cBigrams.size);
  const containment = overlap / qBigrams.size;
  const substringBonus = cNorm.includes(qNorm) ? 0.25 : 0;
  const raw = Math.min(1, Math.max(dice, containment * 0.85) + substringBonus);
  return Math.round(raw * 100) / 100;
}

export function nextSequenceNumber(existingValues: string[], prefixRegex: RegExp): number {
  let maxSeq = 0;
  for (const v of existingValues) {
    const m = prefixRegex.exec(v);
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return maxSeq + 1;
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, \t, \r) before RFC4180 CSV quoting.
 */
export function escapeCsvFormulaCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmedStart = raw.replace(/^[\uFEFF]/, '');
  const safe =
    /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
