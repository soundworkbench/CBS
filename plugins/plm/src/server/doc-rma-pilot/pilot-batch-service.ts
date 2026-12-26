import { attachShortageSummary } from './shortage-summary';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { assertPilotActive, checkBatchChanges, loadPilotAccess } from './pilot-access';
import { boundProjectCodes } from './pilot-project';
import { countPilotRuns } from './pilot-run-service';
import {
  calculateFirstPassYield,
  normalizePilotPassedQty,
  PILOT_BATCH_FIELDS, PILOT_CREATE_DEFAULTS, PILOT_BATCH_STATUSES,
  PILOT_PHASE_ORDER,
  PILOT_PHASES,
  PRODUCT_SAP_CODE_REGEX,
  validatePilotQuantities,
  type PilotBatchListFilter,
  type PilotBatchListResponse,
  type PilotBatchRecord,
  type PilotBatchStatus,
  type PilotPhase,
  type PilotProjectOption,
  type PilotYieldPhaseSummary,
  type PilotYieldTrendPoint,
  type PilotYieldTrendResponse,
} from '../../shared/doc-rma-pilot/index';
import {
  assertCasAffectedOne,
  assertRecordStringsPiiFree,
  buildLockTxOpts,
  buildTxOpts,
  detectContactPii,
  DocRmaPilotError,
  runInTransaction,
  sanitizePlainText,
  toIsoString,
  toPlain,
  type DocRmaPilotActor,
} from './errors';

// Reject blanks, booleans and null instead of coercing them to a plausible quantity.
const quantity = z
  .union([z.number(), z.string().trim().regex(/^-?\d+$/).transform(Number)])
  .pipe(z.number().int().max(2_147_483_647));

const PilotBatchUpsertSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  batch_code: z.string().trim().min(3, '请填写试制批次号').max(80),
  project_id: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
  product_sap_code: z.string().trim().min(2, '请填写产品 SAP 料号').max(80),
  phase: z.enum(PILOT_PHASES),
  planned_qty: quantity.optional(),
  built_qty: quantity.optional(),
  passed_qty: z.preprocess(normalizePilotPassedQty, quantity).optional(),
  hw_rev: z.string().trim().max(64).optional(),
  fw_version: z.string().trim().max(64).optional(),
  image_version: z.string().trim().max(64).optional(),
  mech_rev: z.string().trim().max(64).optional(),
  production_order_code: z.string().trim().max(80).optional(),
  status: z.enum(PILOT_BATCH_STATUSES).optional(),
  summary_notes: z.string().trim().max(4000).optional(),
  owner_name: z.string().trim().max(120).optional(),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

function getPilotModel(db: Database) {
  const col = db.getCollection('rd_pilot_batches');
  if (!col?.model) {
    throw new DocRmaPilotError('COLLECTION_MISSING', 500, 'rd_pilot_batches 数据表尚未注册');
  }
  return col.model;
}

export function mapPilotBatchRow(
  raw: Record<string, any>,
  projectNameById?: Map<number, string>,
): PilotBatchRecord {
  const built = Number(raw.built_qty ?? 0);
  const passed = Number(raw.passed_qty ?? 0);
  const projectId =
    raw.project_id !== null && raw.project_id !== undefined ? Number(raw.project_id) : null;
  const projectName =
    raw.project_name !== undefined && raw.project_name !== null && String(raw.project_name).trim()
      ? String(raw.project_name).trim()
      : projectId !== null
        ? (projectNameById?.get(projectId) ?? null)
        : null;
  return {
    id: Number(raw.id ?? 0),
    batch_code: String(raw.batch_code ?? ''),
    project_id: projectId,
    project_name: projectName,
    project_work_item_id: raw.project_work_item_id ?? null,
    voided_at: toIsoString(raw.voided_at) || null,
    void_reason: String(raw.void_reason ?? ''),
    voided_by_user_id: raw.voided_by_user_id == null ? null : String(raw.voided_by_user_id),
    voided_by_name: String(raw.voided_by_name ?? ''),
    product_sap_code: String(raw.product_sap_code ?? ''),
    phase: (raw.phase || 'EVT') as PilotPhase,
    planned_qty: Number(raw.planned_qty ?? 0),
    run_count: Number(raw.run_count ?? 0),
    remaining_qty: Math.max(0, Number(raw.planned_qty ?? 0) - built),
    built_qty: built,
    passed_qty: passed,
    first_pass_yield:
      raw.first_pass_yield !== null && raw.first_pass_yield !== undefined
        ? Number(raw.first_pass_yield)
        : calculateFirstPassYield(passed, built),
    hw_rev: String(raw.hw_rev ?? ''),
    fw_version: String(raw.fw_version ?? ''),
    image_version: String(raw.image_version ?? ''),
    mech_rev: String(raw.mech_rev ?? ''),
    production_order_code: String(raw.production_order_code ?? ''),
    status: (raw.status || 'planned') as PilotBatchStatus,
    summary_notes: String(raw.summary_notes ?? ''),
    owner_name: String(raw.owner_name ?? '试产负责人'),
    lock_version: Number(raw.lock_version ?? 1),
    created_by_name: String(raw.created_by_name ?? '试产负责人'),
    created_at: toIsoString(raw.created_at ?? raw.createdAt),
    updated_at: toIsoString(raw.updated_at ?? raw.updatedAt),
  };
}

async function loadProjectLookup(db: Database): Promise<{
  projects: PilotProjectOption[];
  nameById: Map<number, string>;
}> {
  const projCol = db.getCollection('rd_projects');
  if (!projCol?.model || typeof projCol.model.findAll !== 'function') {
    return { projects: [], nameById: new Map() };
  }
  const rawRows = await projCol.model.findAll({ order: [['id', 'DESC']] });
  const projects: PilotProjectOption[] = [];
  const nameById = new Map<number, string>();
  for (const r of rawRows) {
    const p = toPlain(r);
    const id = Number(p.id);
    if (!Number.isInteger(id) || id < 1) continue;
    const name = String(p.name ?? '').trim();
    const workItemId = String(p.work_item_id ?? '').trim();
    const displayName = name || workItemId || `#${id}`;
    nameById.set(id, displayName);
    if (p.deleted_at) continue;
    projects.push({
      id,
      work_item_id: workItemId,
      name: displayName,
      status: p.status ? String(p.status) : undefined,
    });
  }
  return { projects, nameById };
}

export async function listPilotBatches(
  db: Database,
  filter: PilotBatchListFilter = {},
): Promise<PilotBatchListResponse> {
  const model = getPilotModel(db);
  const [rawBatches, { projects, nameById }] = await Promise.all([
    model.findAll({ order: [['id', 'DESC']] }),
    loadProjectLookup(db),
  ]);
  const all = rawBatches.map((r: any) => mapPilotBatchRow(toPlain(r), nameById));

  const q = (filter.q ?? '').trim().toLowerCase();
  const prodSap = (filter.product_sap_code ?? '').trim().toLowerCase();
  const phase = (filter.phase ?? '').trim();
  const status = (filter.status ?? '').trim();

  const matched = all.filter((item) => {
    if (filter.project_id !== undefined && item.project_id !== filter.project_id) return false;
    if (prodSap && item.product_sap_code.toLowerCase() !== prodSap) return false;
    if (phase && phase !== 'ALL' && item.phase !== phase) return false;
    if (status && status !== 'ALL' && item.status !== status) return false;
    if (q) {
      const hit =
        item.batch_code.toLowerCase().includes(q) ||
        item.product_sap_code.toLowerCase().includes(q) ||
        item.hw_rev.toLowerCase().includes(q) ||
        item.fw_version.toLowerCase().includes(q) ||
        item.image_version.toLowerCase().includes(q) ||
        item.mech_rev.toLowerCase().includes(q) ||
        item.production_order_code.toLowerCase().includes(q) ||
        (item.project_name ?? '').toLowerCase().includes(q) ||
        item.summary_notes.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const active = matched.filter(item => !item.voided_at);
  const rows = filter.include_voided ? matched : active;
  const [counts, codes, blockingShortageBatchCount] = await Promise.all([
    countPilotRuns(db, rows.map(row => row.id)), boundProjectCodes(db, rows), attachShortageSummary(db, rows),
  ]);
  let totalPlanned = 0;
  let totalBuilt = 0;
  let totalPassed = 0;
  let passedBatchCount = 0;
  let holdBatchCount = 0;

  for (const r of rows) {
    r.run_count = counts.get(r.id) ?? 0;
    r.project_work_item_id = codes.get(r.project_id ?? 0) ?? null;
    if (r.voided_at) continue;
    totalPlanned += r.planned_qty;
    totalBuilt += r.built_qty;
    totalPassed += r.passed_qty;
    if (r.status === 'passed') passedBatchCount += 1;
    if (r.status === 'hold') holdBatchCount += 1;
  }

  return {
    rows,
    total: rows.length,
    voidedCount: matched.length - active.length,
    summary: {
      totalPlanned,
      totalBuilt,
      totalPassed,
      avgFirstPassYield: calculateFirstPassYield(totalPassed, totalBuilt),
      passedBatchCount,
      holdBatchCount,
      blockingShortageBatchCount,
    },
    projects,
  };
}

const PILOT_WRITE_FIELD_LABELS: Record<string, string> = {
  project_id: '关联研发项目', phase: '试制阶段', status: '批次状态',
  planned_qty: '计划试制数', built_qty: '实际试制数', passed_qty: '一次通过数',
  batch_code: '试制批次号',
  product_sap_code: '产品 SAP 料号',
  hw_rev: '硬件版本',
  fw_version: '固件版本',
  image_version: '镜像版本',
  mech_rev: '结构版本',
  production_order_code: '生产订单编码',
  summary_notes: '试制总结备注',
  owner_name: '试制责任角色',
  created_by_name: '创建角色',
};

const OPTIONAL_WRITE_FIELDS = [
  'project_id', 'hw_rev', 'fw_version', 'image_version', 'mech_rev', 'production_order_code',
  'status', 'summary_notes', 'owner_name',
] as const;

const AUDITED_FIELDS = [
  'batch_code', 'product_sap_code', 'phase', 'planned_qty', 'built_qty', 'passed_qty', 'first_pass_yield',
  ...OPTIONAL_WRITE_FIELDS,
] as const;

/** Records changed fields in the shared append-only ledger, in the same transaction as the edit. */
async function auditPilotBatchUpdate(
  db: Database,
  transaction: unknown,
  actor: DocRmaPilotActor,
  before: PilotBatchRecord,
  after: PilotBatchRecord,
  nowIso: string,
): Promise<void> {
  const audit = db.getCollection('rd_access_audit_logs')?.model;
  if (!audit) {
    throw new DocRmaPilotError('AUDIT_COLLECTION_MISSING', 500, '审计台账尚未注册，拒绝修改试制批次');
  }
  const changed = AUDITED_FIELDS.filter((key) => before[key] !== after[key]);
  // Rows written before the PII checks existed must not leak contact data into the ledger.
  const snapshot = (row: PilotBatchRecord) => ({
    id: row.id,
    lock_version: row.lock_version,
    ...Object.fromEntries(changed.map((key) => {
      const value = row[key];
      return [key, typeof value === 'string' && detectContactPii(value) ? '[已脱敏]' : value];
    })),
  });
  await audit.create({
    event_type: 'sensitive_action',
    // Keep the decimal string so 64-bit user ids stay exact.
    actor_user_id: actor.userId && /^\d+$/.test(actor.userId) ? actor.userId : null,
    actor_role_label: 'PLM',
    target_identifier: 'pilotBatchUpsert',
    before_json: snapshot(before),
    after_json: snapshot(after),
    reason: `编辑试制批次 ${after.batch_code}`,
    created_at: nowIso,
  }, buildTxOpts(transaction));
}

export async function upsertPilotBatch(
  db: Database,
  input: unknown,
  actor: DocRmaPilotActor,
): Promise<PilotBatchRecord> {
  const access = await loadPilotAccess(db, actor);
  if (!Object.values(PILOT_BATCH_FIELDS).some(field => access[field])) {
    throw new DocRmaPilotError('FORBIDDEN', 403, '当前角色无权编辑试制批次');
  }

  const parsed = PilotBatchUpsertSchema.safeParse(input);
  if (!parsed.success) {
    throw new DocRmaPilotError('INVALID_PILOT_BATCH', 400, '样机试制批次参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const quantities = (built: number, passed: number) => {
    const error = validatePilotQuantities(sharedWritePayload.planned_qty, built, passed);
    if (error) throw new DocRmaPilotError('INVALID_PILOT_QUANTITIES', 400, error);
    return { built_qty: built, passed_qty: passed, first_pass_yield: calculateFirstPassYield(passed, built) };
  };

  const cleanSapCode = sanitizePlainText(data.product_sap_code);
  const cleanBatchCode = sanitizePlainText(data.batch_code).toUpperCase();
  const cleanHwRev = sanitizePlainText(data.hw_rev ?? '');
  const cleanFwVersion = sanitizePlainText(data.fw_version ?? '');
  const cleanImageVersion = sanitizePlainText(data.image_version ?? '');
  const cleanMechRev = sanitizePlainText(data.mech_rev ?? '');
  const cleanProductionOrderCode = sanitizePlainText(data.production_order_code ?? '');
  const cleanNotes = sanitizePlainText(data.summary_notes ?? '');
  const cleanOwner = sanitizePlainText(data.owner_name ?? '') || sanitizePlainText(actor.name);
  const cleanActorName = sanitizePlainText(actor.name);

  const sharedWritePayload = {
    project_id: data.project_id ?? null,
    product_sap_code: cleanSapCode,
    phase: data.phase,
    planned_qty: data.planned_qty ?? PILOT_CREATE_DEFAULTS.planned_qty,
    hw_rev: cleanHwRev,
    fw_version: cleanFwVersion,
    image_version: cleanImageVersion,
    mech_rev: cleanMechRev,
    production_order_code: cleanProductionOrderCode,
    status: data.status ?? 'planned',
    summary_notes: cleanNotes,
    owner_name: cleanOwner,
  };
  assertRecordStringsPiiFree(
    { ...sharedWritePayload, batch_code: cleanBatchCode, created_by_name: cleanActorName },
    PILOT_WRITE_FIELD_LABELS,
  );
  if (!PRODUCT_SAP_CODE_REGEX.test(cleanSapCode)) {
    throw new DocRmaPilotError('INVALID_PRODUCT_SAP_CODE', 400, '产品 SAP 料号格式不合法（仅允许字母、数字、点、短横线或下划线）');
  }

  const model = getPilotModel(db);
  const nowIso = new Date().toISOString();

  return runInTransaction(db, async (tx) => {
    const projectNameById = new Map<number, string>();
    let project_work_item_id: string | null = null;
    const rememberProject = (projRow: unknown, projectId: number) => {
      const plain = toPlain(projRow);
      project_work_item_id = String(plain.work_item_id ?? '').trim() || null;
      const label = String(plain.name ?? '').trim() || String(plain.work_item_id ?? '').trim();
      if (label) projectNameById.set(projectId, label);
    };
    const existingRow = data.id === undefined ? null :
      await model.findOne({ where: { id: data.id }, ...buildLockTxOpts(tx) });
    if (data.id !== undefined && !existingRow) {
      throw new DocRmaPilotError('PILOT_BATCH_NOT_FOUND', 404, `未找到试制批次 #${data.id}`);
    }
    const existing = toPlain(existingRow);
    assertPilotActive(existing);
    const before = existingRow ? mapPilotBatchRow(existing) : undefined;
    if (before && data.planned_qty === undefined) sharedWritePayload.planned_qty = before.planned_qty;
    if (data.project_id != null && data.project_id !== before?.project_id) {
      checkBatchChanges(access, { project_id: data.project_id }, PILOT_WRITE_FIELD_LABELS, before);
      const projCol = db.getCollection('rd_projects');
      if (!projCol?.model) {
        throw new DocRmaPilotError('PROJECTS_COLLECTION_MISSING', 500, 'rd_projects 项目表尚未注册，拒绝绑定试制项目');
      }
      const projRow = await projCol.model.findOne({ where: { id: data.project_id }, ...buildTxOpts(tx) });
      if (!projRow) {
        throw new DocRmaPilotError('PROJECT_NOT_FOUND', 404, `未找到关联研发项目 #${data.project_id}`);
      }
      rememberProject(projRow, data.project_id);
    }
    if (data.id === undefined) {
      const totals = quantities(data.built_qty ?? 0, data.passed_qty ?? 0);
      checkBatchChanges(access, { ...sharedWritePayload, ...totals }, PILOT_WRITE_FIELD_LABELS);
      const dup = await model.findOne({
        where: { batch_code: cleanBatchCode },
        ...buildLockTxOpts(tx),
      });
      if (dup) {
        throw new DocRmaPilotError('DUPLICATE_PILOT_BATCH_CODE', 409, `试制批次号已存在：${cleanBatchCode}`);
      }

      const createPayload = {
        batch_code: cleanBatchCode,
        ...sharedWritePayload,
        ...totals,
        lock_version: 1,
        created_by_name: cleanActorName,
        created_at: nowIso,
        updated_at: nowIso,
      };
      assertRecordStringsPiiFree(createPayload, PILOT_WRITE_FIELD_LABELS);
      const created = await model.create(createPayload, buildTxOpts(tx));
      return mapPilotBatchRow({ ...toPlain(created), project_work_item_id }, projectNameById);
    }

    const currentLock = Number(existing.lock_version ?? 1);
    if (data.expected_lock_version === undefined || data.expected_lock_version !== currentLock) {
      throw new DocRmaPilotError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `试制批次 ${existing.batch_code} 已被并发修改，请刷新后重试`,
        { id: data.id, currentLockVersion: currentLock, expectedLockVersion: data.expected_lock_version },
      );
    }

    const runCount = (await countPilotRuns(db, [data.id], tx)).get(data.id) ?? 0;
    if (runCount) {
      if ((data.built_qty !== undefined && data.built_qty !== before?.built_qty)
          || (data.passed_qty !== undefined && data.passed_qty !== before?.passed_qty)) {
        throw new DocRmaPilotError('PILOT_TOTALS_READ_ONLY', 409, '已启用分批投产记录，由各次投产自动汇总');
      }
      // A smaller plan must still accommodate the actual output. Preserve the stored one-decimal FPY.
      quantities(Number(existing.built_qty), Number(existing.passed_qty));
    }

    if (cleanBatchCode !== existing.batch_code) {
      checkBatchChanges(access, { batch_code: cleanBatchCode }, PILOT_WRITE_FIELD_LABELS, before);
      const dup = await model.findOne({ where: { batch_code: cleanBatchCode }, ...buildLockTxOpts(tx) });
      if (dup && Number(toPlain(dup).id) !== data.id) {
        throw new DocRmaPilotError('DUPLICATE_PILOT_BATCH_CODE', 409, `试制批次号已存在：${cleanBatchCode}`);
      }
    }

    const updatePayload: Record<string, unknown> = {
      batch_code: cleanBatchCode,
      ...sharedWritePayload,
      ...(runCount ? {} : quantities(data.built_qty ?? Number(existing.built_qty), data.passed_qty ?? Number(existing.passed_qty))),
      lock_version: currentLock + 1,
      updated_at: nowIso,
    };
    // Creation defaults must not overwrite stored values that the caller left out.
    for (const key of OPTIONAL_WRITE_FIELDS) {
      if (data[key] === undefined) delete updatePayload[key];
    }
    checkBatchChanges(access, updatePayload, PILOT_WRITE_FIELD_LABELS, before);
    assertRecordStringsPiiFree(updatePayload, PILOT_WRITE_FIELD_LABELS);
    const updateRes = await model.update(updatePayload, {
      where: { id: data.id, lock_version: currentLock },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(updateRes, `试制批次 ${existing.batch_code}`, currentLock);

    const refreshed = await model.findOne({ where: { id: data.id }, ...buildTxOpts(tx) });
    const refreshedPlain = toPlain(refreshed);
    const finalProjectId =
      refreshedPlain.project_id !== null && refreshedPlain.project_id !== undefined
        ? Number(refreshedPlain.project_id)
        : null;
    if (finalProjectId !== null && !projectNameById.has(finalProjectId)) {
      project_work_item_id = (await boundProjectCodes(db, [refreshedPlain], tx)).get(finalProjectId) ?? null;
      const visible = await db.getCollection('rd_projects')?.model.findAll({ where: { id: [finalProjectId] }, ...buildTxOpts(tx) });
      if (visible?.length) rememberProject(visible[0], finalProjectId);
    }
    const updated = mapPilotBatchRow({ ...refreshedPlain, project_work_item_id, run_count: runCount }, projectNameById);
    await auditPilotBatchUpdate(db, tx, actor, mapPilotBatchRow(existing), updated, nowIso);
    return updated;
  });
}

export async function getPilotYieldTrend(
  db: Database,
  filter: { project_id?: number; product_sap_code?: string } = {},
): Promise<PilotYieldTrendResponse> {
  const model = getPilotModel(db);
  const all = (await model.findAll({ order: [['id', 'ASC']] })).map((r: any) =>
    mapPilotBatchRow(toPlain(r)),
  );
  const prodSap = (filter.product_sap_code ?? '').trim().toLowerCase();

  const matched = all
    .filter((b) => {
      if (b.voided_at) return false;
      if (filter.project_id !== undefined && b.project_id !== filter.project_id) return false;
      if (prodSap && b.product_sap_code.toLowerCase() !== prodSap) return false;
      return true;
    })
    .sort((a, b) => {
      const phaseDiff = (PILOT_PHASE_ORDER[a.phase] ?? 99) - (PILOT_PHASE_ORDER[b.phase] ?? 99);
      if (phaseDiff !== 0) return phaseDiff;
      const dateDiff = a.created_at.localeCompare(b.created_at);
      if (dateDiff !== 0) return dateDiff;
      return a.id - b.id;
    });

  const points: PilotYieldTrendPoint[] = matched.map((b) => ({
    batch_id: b.id,
    batch_code: b.batch_code,
    phase: b.phase,
    planned_qty: b.planned_qty,
    built_qty: b.built_qty,
    passed_qty: b.passed_qty,
    first_pass_yield: b.first_pass_yield,
    hw_rev: b.hw_rev,
    fw_version: b.fw_version,
    status: b.status,
    created_at: b.created_at,
  }));

  const byPhase: PilotYieldPhaseSummary[] = PILOT_PHASES.map((phase) => {
    const items = matched.filter((b) => b.phase === phase);
    const totalBuilt = items.reduce((acc, b) => acc + b.built_qty, 0);
    const totalPassed = items.reduce((acc, b) => acc + b.passed_qty, 0);
    return {
      phase,
      batchCount: items.length,
      totalBuilt,
      totalPassed,
      weightedYield: calculateFirstPassYield(totalPassed, totalBuilt),
    };
  });

  const builtPoints = points.filter((p) => p.built_qty > 0);
  const latestYield = builtPoints.length > 0 ? builtPoints[builtPoints.length - 1]!.first_pass_yield : null;
  const deltaFromFirst =
    builtPoints.length >= 2
      ? Math.round((latestYield! - builtPoints[0]!.first_pass_yield) * 100) / 100
      : null;

  return {
    project_id: filter.project_id ?? null,
    product_sap_code: filter.product_sap_code?.trim() || null,
    points,
    byPhase,
    latestYield,
    deltaFromFirst,
  };
}
