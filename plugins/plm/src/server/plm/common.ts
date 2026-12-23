import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type {
  PlmAvlSupplier,
  PlmBom,
  PlmBomDiffKind,
  PlmBomDiffSummary,
  PlmBomEnrichedRow,
  PlmBomRow,
  PlmCadFile,
  PlmCadFileCategory,
  PlmCadTool,
  PlmCcbDepartment,
  PlmDataSource,
  PlmEcn,
  PlmEcnCcbSignoff,
  PlmEcnChangeItem,
  PlmEcnStatus,
  PlmEcnStep,
  PlmPart,
  PlmPartLifecycle,
  PlmPartShape,
  PlmProductTypeFacet,
  PlmReuseLevel,
  PlmRevisionEntry,
  PlmSapSyncJob,
  PlmSapSyncMode,
  PlmSapSyncStatus,
  PlmSapSyncTargetType,
  PlmSapValidationCheck,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { getOrgConfig } from '../org-config';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  evaluateSeparationOfDuties,
  type StateMachineResult,
} from './state-machines';

export function unwrapStateMachineResult<T>(res: StateMachineResult<T>): T {
  if (res.ok) return res.value;
  throw new PlmServiceError(
    res.error.code,
    res.error.status,
    res.error.message,
    res.error.details,
  );
}

export const SAP_MATERIAL_CODE_PATTERN =
  /^(?:[1-9]\d{9}|(?:[1-9]\d{2}|(?!TMP-|TEMP-|[A-Z]{2,6}-(?:SAMPLE|PLM)-)[A-Z]{2,6})-[A-Z0-9]{2,8}-[A-Z0-9]{2,8})$/;
export const ALL_CAD_TOOLS: readonly PlmCadTool[] = [
  'SolidWorks',
  'UG',
  'Cadence',
  'Altium',
  '采购标准件',
];
export const MAX_EXPLOSION_ROWS = 2000;
export const MAX_EXPLOSION_DEPTH = 8;
export const DEFAULT_EXPLOSION_DEPTH = 6;
export const MAX_WHERE_USED_DEPTH = 8;
export const DEFAULT_WHERE_USED_DEPTH = 5;
export const MAX_WHERE_USED_EDGES = 500;

export const CCB_DEPARTMENTS: readonly PlmCcbDepartment[] = [
  '研发',
  '结构',
  '硬件',
  '品质采购',
];

export function createDefaultCcbSignoffs(): PlmEcnCcbSignoff[] {
  return CCB_DEPARTMENTS.map((dept) => ({
    dept,
    decision: 'pending',
    signer: null,
    signerUserId: null,
    signedAt: null,
    comment: null,
  }));
}

export function normalizeCcbSignoffs(raw: unknown): PlmEcnCcbSignoff[] {
  const existing = parseJsonArray<PlmEcnCcbSignoff>(raw);
  const byDept = new Map<string, PlmEcnCcbSignoff>();
  for (const item of existing) {
    if (item && typeof item.dept === 'string') {
      byDept.set(item.dept, {
        dept: item.dept as PlmCcbDepartment,
        decision:
          item.decision === 'approved' || item.decision === 'rejected' ? item.decision : 'pending',
        signer: item.signer ?? null,
        signerUserId: item.signerUserId ?? null,
        signedAt: item.signedAt ?? null,
        comment: item.comment ?? null,
      });
    }
  }
  return CCB_DEPARTMENTS.map(
    (dept) =>
      byDept.get(dept) ?? {
        dept,
        decision: 'pending',
        signer: null,
        signerUserId: null,
        signedAt: null,
        comment: null,
      },
  );
}

export function enforceSeparationOfDuties(params: {
  initiatorUserId: string | null | undefined;
  initiatorName?: string | null | undefined;
  matchNameWhenNoUserId?: boolean;
  actor: WorkbenchActor;
  overrideReason?: string;
  entityLabel: string;
  env?: Record<string, string | undefined>;
}): { overridden: boolean; auditNote?: string } {
  return unwrapStateMachineResult(evaluateSeparationOfDuties(params));
}

export async function assertActiveEcnForMaterial(
  db: Database,
  sapCode: string,
  ecnNo: string | undefined,
  transaction?: unknown,
): Promise<string> {
  const cleanEcnNo = ecnNo?.trim();
  if (!cleanEcnNo) {
    throw new PlmServiceError(
      'LIFECYCLE_LOCKED',
      409,
      `物料 ${sapCode} 处于「已发布」受控态，直接修改生命周期/版本/规格/名称/单位/AVL 已被拦截，必须关联处于「评审中」或「待推 SAP」且包含该料号的有效 ECN 变更单号`,
      { sap: sapCode, lifecycle: '已发布' },
    );
  }
  const txOpts = transaction ? { transaction } : {};
  const ecnModel = db.getCollection('rd_plm_ecns')?.model;
  const ecnRow = ecnModel
    ? await ecnModel.findOne({ where: { ecn_no: cleanEcnNo }, ...txOpts })
    : null;
  const ecnPlain = ecnRow ? toPlain(ecnRow) : null;
  if (!ecnPlain) {
    throw new PlmServiceError(
      'LIFECYCLE_LOCKED',
      409,
      `关联的变更单 ${cleanEcnNo} 不存在，禁止修改已发布物料 ${sapCode}`,
      { sap: sapCode, ecnNo: cleanEcnNo },
    );
  }
  const ecnStatus = String(ecnPlain.status ?? '');
  if (ecnStatus !== '评审中' && ecnStatus !== '待推 SAP') {
    throw new PlmServiceError(
      'LIFECYCLE_LOCKED',
      409,
      `关联变更单 ${cleanEcnNo} 当前状态为「${ecnStatus}」，仅「评审中」或「待推 SAP」的活动 ECN 允许修订已发布物料 ${sapCode}`,
      { sap: sapCode, ecnNo: cleanEcnNo, ecnStatus },
    );
  }
  const changes = parseJsonArray<PlmEcnChangeItem>(ecnPlain.changes_json);
  const coversSap = changes.some((c) => String(c?.sap ?? '').trim() === sapCode);
  if (!coversSap) {
    throw new PlmServiceError(
      'LIFECYCLE_LOCKED',
      409,
      `关联变更单 ${cleanEcnNo} 的变更明细未包含料号 ${sapCode}，禁止越权修改已发布物料`,
      { sap: sapCode, ecnNo: cleanEcnNo },
    );
  }
  return cleanEcnNo;
}

export function formatProductTypeFacets(
  rawRows: Array<{ code: string; count: number }>,
): PlmProductTypeFacet[] {
  const orgConfig = getOrgConfig();
  const countsMap = new Map<string, number>();
  for (const r of rawRows) {
    const code = String(r.code || 'OTHER').trim().toUpperCase() || 'OTHER';
    countsMap.set(code, (countsMap.get(code) ?? 0) + Number(r.count ?? 0));
  }

  const priorityOrder = orgConfig.sapPriorityProductTypes;
  const facets: PlmProductTypeFacet[] = Array.from(countsMap.entries()).map(([code, count]) => ({
    code,
    label: orgConfig.sapMaterialTypeLabels[code] ?? code,
    count,
  }));

  facets.sort((a, b) => {
    const aPri = priorityOrder.indexOf(a.code);
    const bPri = priorityOrder.indexOf(b.code);
    if (aPri >= 0 && bPri >= 0) return aPri - bPri;
    if (aPri >= 0 && bPri < 0) return -1;
    if (aPri < 0 && bPri >= 0) return 1;
    return b.count - a.count || a.code.localeCompare(b.code);
  });

  return facets;
}

export class PlmServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PlmServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// ==================== Zod Schemas ====================

const PlmLifecycleSchema = z.enum(['WIP', '变更中', '已发布', '已停用']);
const PlmCadToolSchema = z.enum(['SolidWorks', 'UG', 'Cadence', 'Altium', '采购标准件']);
const PlmReuseSchema = z.enum(['CBB 复用', '优选标准件', '专用件']);
const PlmShapeSchema = z.enum(['enclosure', 'pcb', 'cylinder', 'mic_array', 'oring']);
const PlmEcnOpSchema = z.enum(['升版', '新增', '删除', '扩充 AVL', '替换']);

const PlmAvlSupplierSchema = z
  .object({
    vendor: z.string().trim().min(1).max(120),
    role: z.enum(['主', '备', '优选', '内部']),
    mpn: z.string().trim().max(80).optional(),
    status: z.enum(['approved', 'pending_ecn', 'restricted']).default('approved'),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

export const CreatePartInputSchema = z
  .object({
    sap: z.string().trim().min(3).max(40),
    name: z.string().trim().min(1).max(160),
    rev: z.string().trim().min(1).max(24).optional(),
    tool: PlmCadToolSchema,
    category: z.string().trim().min(1).max(40),
    reuse: PlmReuseSchema,
    lifecycle: PlmLifecycleSchema.optional(),
    shape: PlmShapeSchema.optional(),
    spec: z.string().trim().min(1).max(300),
    unit: z.string().trim().min(1).max(16).optional(),
    avl: z.array(PlmAvlSupplierSchema).max(20).optional(),
    usedIn: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    files: z
      .array(
        z
          .object({
            fileName: z.string().trim().min(1).max(160),
            fileType: z.string().trim().min(1).max(60),
            category: z.enum(['native', 'deliverable', 'library', 'spec']).optional(),
            rev: z.string().trim().min(1).max(24).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export const UpdatePartPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    rev: z.string().trim().min(1).max(24).optional(),
    tool: PlmCadToolSchema.optional(),
    category: z.string().trim().min(1).max(40).optional(),
    reuse: PlmReuseSchema.optional(),
    lifecycle: PlmLifecycleSchema.optional(),
    sapSyncStatus: z.string().trim().min(1).max(80).optional(),
    shape: PlmShapeSchema.optional(),
    spec: z.string().trim().min(1).max(300).optional(),
    unit: z.string().trim().min(1).max(16).optional(),
    avl: z.array(PlmAvlSupplierSchema).max(20).optional(),
    usedIn: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    revisionNote: z.string().trim().max(240).optional(),
    ecnNo: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const CreateEcnInputSchema = z
  .object({
    title: z.string().trim().min(2).max(180),
    tool: z.string().trim().min(1).max(80),
    switchMode: z.string().trim().min(1).max(120),
    feishuProjId: z.string().trim().max(64).optional(),
    feishuLink: z.string().trim().max(160).optional(),
    impact: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    changes: z
      .array(
        z
          .object({
            op: PlmEcnOpSchema,
            sap: z.string().trim().min(3).max(40),
            desc: z.string().trim().min(1).max(300),
            fromRev: z.string().trim().max(24).optional(),
            toRev: z.string().trim().max(24).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    submitImmediately: z.boolean().optional(),
    sourceEcrNo: z.string().trim().max(64).optional(),
  })
  .strict();

export const EcnTransitionInputSchema = z
  .object({
    action: z.enum(['submit', 'approve', 'reject', 'push_sap']),
    comment: z.string().trim().max(300).optional(),
    overrideReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const CadLockInputSchema = z
  .object({
    sap: z.string().trim().min(3).max(40),
    fileName: z.string().trim().min(1).max(160),
    action: z.enum(['checkout', 'checkin']),
    nextRev: z.string().trim().min(1).max(24).optional(),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

export const SapSyncRequestSchema = z
  .object({
    targetType: z.enum(['bom', 'ecn', 'part']),
    targetId: z.string().trim().min(1).max(64),
    mode: z.enum(['dry_run', 'queue']),
  })
  .strict();

// ==================== DB Mappers ====================

export function toPlain<T = Record<string, any>>(row: any): T {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

export function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

export function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string' && val.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function mapCadRow(raw: Record<string, any>): PlmCadFile {
  return {
    fileName: String(raw.file_name),
    fileType: String(raw.file_type ?? ''),
    category: (raw.category || 'native') as PlmCadFileCategory,
    rev: String(raw.version ?? 'A.1'),
    tool: (raw.tool || 'SolidWorks') as PlmCadTool,
    lockState: raw.lock_state === 'checked_out' ? 'checked_out' : 'controlled',
    checkedOutBy: raw.locked_by ? String(raw.locked_by) : null,
    lockedByUnionId: raw.locked_by_user_id ? String(raw.locked_by_user_id) : null,
    checkedOutAt: raw.locked_at ? toIso(raw.locked_at) : null,
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
    note: raw.note ? String(raw.note) : undefined,
  };
}

export function mapPartRow(raw: Record<string, any>, files: PlmCadFile[]): PlmPart {
  const unit = String(raw.unit || raw.base_unit || '件');
  const baseUnit = String(raw.base_unit || raw.unit || '件');
  const plants = parseJsonArray<string>(raw.plants_json).map(String);
  const dataSource: PlmDataSource = raw.data_source === 'sap_live' ? 'sap_live' : 'seed';
  return {
    sap: String(raw.sap_code),
    name: String(raw.name),
    rev: String(raw.rev ?? 'A.1'),
    tool: (raw.tool || 'SolidWorks') as PlmCadTool,
    category: String(raw.category ?? ''),
    reuse: (raw.reuse_grade || '专用件') as PlmReuseLevel,
    lifecycle: (raw.lifecycle || 'WIP') as PlmPartLifecycle,
    lockLabel: String(raw.lock_status || computePartLockLabel(files)),
    sapSyncStatus: String(raw.sap_sync_status || '未同步'),
    shape: (raw.shape || 'enclosure') as PlmPartShape,
    owner: String(raw.owner_name ?? ''),
    spec: String(raw.spec ?? ''),
    mpn: raw.mpn ? String(raw.mpn) : undefined,
    mfrBrand: raw.mfr_brand ? String(raw.mfr_brand) : undefined,
    packageSpec: raw.package_spec ? String(raw.package_spec) : undefined,
    preferredGrade: raw.preferred_grade ? String(raw.preferred_grade) : undefined,
    unit,
    productType: raw.product_type ? String(raw.product_type) : undefined,
    productGroup: raw.product_group ? String(raw.product_group) : undefined,
    baseUnit,
    plants,
    sapChangedAt: raw.sap_changed_at ? String(raw.sap_changed_at) : null,
    dataSource,
    hasBom: Boolean(raw.has_bom),
    files,
    avl: parseJsonArray<PlmAvlSupplier>(raw.avl_json),
    usedIn: parseJsonArray<string>(raw.used_in_json),
    history: parseJsonArray<PlmRevisionEntry>(raw.history_json),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}

export function mapEcnRow(raw: Record<string, any>): PlmEcn {
  return {
    id: String(raw.ecn_no),
    title: String(raw.title),
    status: (raw.status || '草稿') as PlmEcnStatus,
    tool: String(raw.tool ?? ''),
    owner: String(raw.owner_name ?? ''),
    initiatorUserId: raw.initiator_user_id ? String(raw.initiator_user_id) : null,
    date: String(raw.ecn_date ?? ''),
    switchMode: String(raw.switch_mode ?? ''),
    feishuProjId: raw.feishu_proj_id ? String(raw.feishu_proj_id) : undefined,
    feishuLink: String(raw.feishu_link ?? ''),
    sapSync: String(raw.sap_sync ?? ''),
    impact: parseJsonArray<string>(raw.impact_json),
    changes: parseJsonArray<PlmEcnChangeItem>(raw.changes_json),
    steps: parseJsonArray<PlmEcnStep>(raw.steps_json),
    ccbSignoffs: normalizeCcbSignoffs(raw.ccb_signoffs_json),
    effectiveBatchOrWo: raw.effective_batch_or_wo ? String(raw.effective_batch_or_wo) : null,
    closedVerifiedAt: raw.closed_verified_at ? toIso(raw.closed_verified_at) : null,
    sourceEcrNo: raw.source_ecr_no ? String(raw.source_ecr_no) : null,
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}

export function mapSapJobRow(raw: Record<string, any>): PlmSapSyncJob {
  return {
    id: String(raw.job_no),
    targetType: (raw.target_type || 'bom') as PlmSapSyncTargetType,
    targetId: String(raw.target_id),
    targetLabel: String(raw.target_label ?? raw.target_id),
    mode: (raw.mode || 'dry_run') as PlmSapSyncMode,
    status: (raw.status || 'dry_run_ok') as PlmSapSyncStatus,
    passed: Boolean(raw.passed),
    checks: parseJsonArray<PlmSapValidationCheck>(raw.checks_json),
    requestedBy: String(raw.requested_by ?? ''),
    requestedAt: toIso(raw.requested_at ?? raw.createdAt ?? new Date()),
    completedAt: raw.completed_at ? toIso(raw.completed_at) : null,
    sapDocNo: raw.sap_doc_no ? String(raw.sap_doc_no) : null,
    message: String(raw.message ?? ''),
  };
}

export function computePartLockLabel(files: PlmCadFile[]): string {
  const checkedOut = files.find((f) => f.lockState === 'checked_out');
  if (checkedOut) {
    return `${checkedOut.checkedOutBy ?? '工程师'} 检出`;
  }
  return '已受控';
}

export function bumpPlmRevision(currentRev: string): string {
  const clean = currentRev.trim();
  if (clean.endsWith('-wip')) {
    return clean.slice(0, -4);
  }
  const match = /^([A-Z]+)\.(\d+)$/i.exec(clean);
  if (match && match[1] && match[2]) {
    const major = match[1].toUpperCase();
    const minor = Number.parseInt(match[2], 10);
    return `${major}.${minor + 1}`;
  }
  return `${clean}.1`;
}

export function isSameCadLockOwner(
  lockedByUserId: string | null | undefined,
  lockedByName: string | null | undefined,
  actor: WorkbenchActor,
): boolean {
  if (lockedByUserId && lockedByUserId.trim()) {
    return Boolean(actor.userId) && lockedByUserId.trim() === actor.userId;
  }
  if (!lockedByName) return true;
  return Boolean(actor.userId) || lockedByName === actor.name;
}

// ==================== Targeted Batch Loaders (Zero Full-Table Scans on PG) ====================

export async function loadPartsBySapCodes(
  db: Database,
  sapCodes: string[],
  transaction?: unknown,
): Promise<Map<string, PlmPart>> {
  const unique = Array.from(new Set(sapCodes.map((s) => s.trim()).filter(Boolean)));
  const result = new Map<string, PlmPart>();
  if (unique.length === 0) return result;

  let rawParts: Record<string, any>[] = [];
  let rawCads: Record<string, any>[] = [];

  if (isPostgresDb(db)) {
    [rawParts, rawCads] = await Promise.all([
      runPgSelect(
        db,
        'SELECT * FROM rd_plm_parts WHERE sap_code = ANY($1::text[])',
        [unique],
        transaction,
      ),
      runPgSelect(
        db,
        'SELECT * FROM rd_plm_cad_files WHERE sap_code = ANY($1::text[]) ORDER BY id ASC',
        [unique],
        transaction,
      ),
    ]);
  } else {
    const txOpts = transaction ? { transaction } : {};
    const wanted = new Set(unique);
    const [allParts, allCads] = await Promise.all([
      db.getCollection('rd_plm_parts')!.model.findAll(txOpts),
      db.getCollection('rd_plm_cad_files')!.model.findAll({ order: [['id', 'ASC']], ...txOpts }),
    ]);
    rawParts = allParts.map(toPlain).filter((r) => wanted.has(String(r.sap_code)));
    rawCads = allCads.map(toPlain).filter((r) => wanted.has(String(r.sap_code)));
  }

  const filesBySap = new Map<string, PlmCadFile[]>();
  for (const r of rawCads) {
    const sap = String(r.sap_code);
    const arr = filesBySap.get(sap) ?? [];
    arr.push(mapCadRow(r));
    filesBySap.set(sap, arr);
  }
  for (const r of rawParts) {
    const sap = String(r.sap_code);
    result.set(sap, mapPartRow(r, filesBySap.get(sap) ?? []));
  }
  return result;
}

export async function loadSeedBomsMap(
  db: Database,
  transaction?: unknown,
): Promise<Record<string, PlmBom>> {
  let rawRows: Record<string, any>[] = [];
  if (isPostgresDb(db)) {
    rawRows = await runPgSelect(
      db,
      `SELECT * FROM rd_plm_bom_rows
       WHERE COALESCE(data_source, 'seed') = 'seed'
       ORDER BY product_id ASC, seq ASC`,
      [],
      transaction,
    );
  } else {
    const txOpts = transaction ? { transaction } : {};
    const rowCol = db.getCollection('rd_plm_bom_rows');
    if (!rowCol) return {};
    const allRows = await rowCol.model.findAll({
      order: [
        ['product_id', 'ASC'],
        ['seq', 'ASC'],
      ],
      ...txOpts,
    });
    rawRows = allRows
      .map(toPlain)
      .filter((r) => (r.data_source ?? 'seed') !== 'sap_live');
  }

  const boms: Record<string, PlmBom> = {};
  for (const plain of rawRows) {
    const pid = String(plain.product_id);
    if (!boms[pid]) {
      boms[pid] = {
        id: pid,
        productName: String(plain.product_name ?? pid),
        baseRev: String(plain.base_rev ?? ''),
        draftRev: String(plain.draft_rev ?? ''),
        feishuProjId: String(plain.feishu_proj_id ?? ''),
        sapStatus: String(plain.sap_status ?? ''),
        dataSource: 'seed',
        rows: [],
        updatedAt: toIso(plain.updatedAt ?? plain.updated_at ?? new Date()),
      };
    }
    boms[pid]!.rows.push({
      lvl: Number(plain.lvl ?? 0),
      sap: String(plain.sap_code),
      qty: Number(plain.qty ?? 1),
      unit: String(plain.unit ?? '件'),
      diff: (plain.diff_type || 'same') as PlmBomDiffKind,
      diffTxt: plain.diff_text ? String(plain.diff_text) : undefined,
      note: plain.note ? String(plain.note) : undefined,
      refDes: String(plain.ref_des ?? '').trim() || undefined,
      dataSource: 'seed',
    });
  }
  return boms;
}

export async function loadAllEcns(db: Database, transaction?: unknown): Promise<PlmEcn[]> {
  const txOpts = transaction ? { transaction } : {};
  const rows = await db.getCollection('rd_plm_ecns')!.model.findAll({
    order: [['id', 'DESC']],
    ...txOpts,
  });
  return rows.map((r) => mapEcnRow(toPlain(r)));
}

// ==================== Domain Computations ====================

export function resolveBomKey(boms: Record<string, PlmBom>, productId: string): string | null {
  const trimmed = productId.trim();
  if (!trimmed) return null;
  if (boms[trimmed]) return trimmed;
  const upper = trimmed.toUpperCase();
  for (const key of Object.keys(boms)) {
    if (key.toUpperCase() === upper) return key;
  }
  return null;
}

export function enrichBomRows(rows: PlmBomRow[], partsMap: Map<string, PlmPart>): PlmBomEnrichedRow[] {
  const stack: Array<{ lvl: number; sap: string }> = [];
  return rows.map((row, idx) => {
    while (stack.length > 0 && (stack[stack.length - 1]?.lvl ?? -1) >= row.lvl) {
      stack.pop();
    }
    const parentSap = stack.length > 0 ? (stack[stack.length - 1]?.sap ?? null) : null;
    stack.push({ lvl: row.lvl, sap: row.sap });
    const nextRow = rows[idx + 1];
    const hasChildren = Boolean(nextRow && nextRow.lvl > row.lvl);
    return {
      ...row,
      part: partsMap.get(row.sap) ?? null,
      hasChildren,
      parentSap,
    };
  });
}

export function buildBomDiffSummary(bom: PlmBom, partsMap: Map<string, PlmPart>): PlmBomDiffSummary {
  const enrichedRows = enrichBomRows(bom.rows, partsMap);

  let same = 0;
  let added = 0;
  let modified = 0;
  let removed = 0;
  for (const row of enrichedRows) {
    if (row.diff === 'add') added++;
    else if (row.diff === 'mod') modified++;
    else if (row.diff === 'del') removed++;
    else same++;
  }

  return {
    productId: bom.id,
    productName: bom.productName,
    baseRev: bom.baseRev,
    draftRev: bom.draftRev,
    feishuProjId: bom.feishuProjId,
    sapStatus: bom.sapStatus,
    counts: { total: enrichedRows.length, same, added, modified, removed },
    rows: enrichedRows,
  };
}

export function generateNextEcnId(ecns: PlmEcn[], year: string): string {
  let maxSeq = 41;
  for (const ecn of ecns) {
    const match = /^ECN-\d{4}-(\d+)$/.exec(ecn.id);
    if (match?.[1]) {
      const num = Number.parseInt(match[1], 10);
      if (num > maxSeq) maxSeq = num;
    }
  }
  return `ECN-${year}-${String(maxSeq + 1).padStart(3, '0')}`;
}
