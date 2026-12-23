import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  BUSINESS_CASE_SCENARIOS,
  type BusinessCaseListFilter,
  type BusinessCaseListResponse,
  type BusinessCaseRecord,
  type BusinessCaseScenario,
  type BusinessCaseStatus,
  type ScenarioComparisonResult,
  type YearlyPlanRow,
} from '../../shared/commercial-loop/index';
import {
  assertCasAffectedOne,
  assertNoContactPii,
  assertProjectsExist,
  buildLockTxOpts,
  buildTxOpts,
  CommercialLoopError,
  isUniqueConstraintError,
  requireCommercialCollection,
  runInTransaction,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
  type CommercialLoopActor,
} from './errors';
import {
  buildScenarioComparison,
  calculateBusinessCaseFinancials,
  FINANCIAL_MAX_CAPEX_OPEX_K,
  FINANCIAL_MAX_UNIT_PRICE,
  FINANCIAL_MAX_UNITS,
  FINANCIAL_MAX_YEAR,
  FinancialValidationError,
} from './financial-calc';

const SafePositiveIdSchema = z.coerce
  .number()
  .int()
  .min(1, 'ID 必须为正整数')
  .max(Number.MAX_SAFE_INTEGER, 'ID 超出安全整数范围');

const YearlyPlanInputSchema = z.object({
  year: z.coerce.number().int().min(1).max(FINANCIAL_MAX_YEAR),
  units: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_UNITS),
  asp: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_UNIT_PRICE),
  unitCost: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_UNIT_PRICE),
  opexK: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CAPEX_OPEX_K),
});

const CreateBusinessCaseSchema = z.object({
  project_id: SafePositiveIdSchema.nullable().optional(),
  product_id: SafePositiveIdSchema.nullable().optional(),
  product_version_id: SafePositiveIdSchema.nullable().optional(),
  project_code: z.string().trim().min(1, '项目代号 project_code 不能为空').max(64),
  product_line: z.string().trim().min(1, '产品线 product_line 不能为空').max(128),
  title: z.string().trim().min(1, '商业论证标题 title 不能为空').max(255),
  scenario: z.enum(BUSINESS_CASE_SCENARIOS).default('base'),
  discount_rate_pct: z.coerce.number().finite().min(0).max(100).default(10),
  rd_capex_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CAPEX_OPEX_K),
  rd_opex_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CAPEX_OPEX_K),
  yearly_plan_json: z.array(YearlyPlanInputSchema).min(1, '至少提供 1 年财务预测').max(10),
  status: z.enum(['draft', 'under_review']).default('draft'),
});

export const UpdateBusinessCaseSchema = z.object({
  project_id: SafePositiveIdSchema.nullable().optional(),
  product_id: SafePositiveIdSchema.nullable().optional(),
  product_version_id: SafePositiveIdSchema.nullable().optional(),
  product_line: z.string().trim().min(1).max(128).optional(),
  title: z.string().trim().min(1).max(255).optional(),
  discount_rate_pct: z.coerce.number().finite().min(0).max(100).optional(),
  rd_capex_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CAPEX_OPEX_K).optional(),
  rd_opex_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CAPEX_OPEX_K).optional(),
  yearly_plan_json: z.array(YearlyPlanInputSchema).min(1).max(10).optional(),
  status: z.enum(['draft', 'under_review']).optional(),
  lock_version: z.coerce.number().int().min(1, '更新商业论证必须提供有效的 lock_version'),
});

const FreezeBusinessCaseSchema = z.object({
  lock_version: z.coerce.number().int().min(1, '冻结基线必须提供有效的 lock_version'),
});

function normalizeYearlyPlan(raw: unknown): YearlyPlanRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      year: Number(item.year ?? 1),
      units: Number(item.units ?? 0),
      asp: Number(item.asp ?? 0),
      unitCost: Number(item.unitCost ?? 0),
      revenueK: Number(item.revenueK ?? 0),
      grossProfitK: Number(item.grossProfitK ?? 0),
      opexK: Number(item.opexK ?? 0),
      netCashflowK: Number(item.netCashflowK ?? 0),
    }));
}

export function mapBusinessCaseRecord(row: unknown): BusinessCaseRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    project_id: p.project_id === null || p.project_id === undefined ? null : Number(p.project_id),
    product_id: p.product_id === null || p.product_id === undefined ? null : Number(p.product_id),
    product_version_id:
      p.product_version_id === null || p.product_version_id === undefined
        ? null
        : Number(p.product_version_id),
    project_code: String(p.project_code ?? ''),
    product_line: String(p.product_line ?? ''),
    title: String(p.title ?? ''),
    scenario: (p.scenario ?? 'base') as BusinessCaseScenario,
    discount_rate_pct: Number(p.discount_rate_pct ?? 10),
    rd_capex_k: Number(p.rd_capex_k ?? 0),
    rd_opex_k: Number(p.rd_opex_k ?? 0),
    yearly_plan_json: normalizeYearlyPlan(p.yearly_plan_json),
    npv_k: Number(p.npv_k ?? 0),
    irr_pct: p.irr_pct === null || p.irr_pct === undefined ? null : Number(p.irr_pct),
    payback_months:
      p.payback_months === null || p.payback_months === undefined
        ? null
        : Number(p.payback_months),
    gross_margin_pct: Number(p.gross_margin_pct ?? 0),
    status: (p.status ?? 'draft') as BusinessCaseStatus,
    lock_version: Number(p.lock_version ?? 1),
    created_by_name: String(p.created_by_name ?? 'PDT经理'),
    created_at: toIsoTimestamp(p.created_at ?? p.createdAt),
    updated_at: toIsoTimestamp(p.updated_at ?? p.updatedAt),
  };
}

function runFinancialEngineOrThrow(input: {
  discountRatePct: number;
  rdCapexK: number;
  rdOpexK: number;
  yearlyPlan: Array<{ year: number; units: number; asp: number; unitCost: number; opexK: number }>;
}) {
  try {
    return calculateBusinessCaseFinancials(input);
  } catch (err) {
    if (err instanceof FinancialValidationError) {
      throw new CommercialLoopError(err.code, 400, err.message, err.details);
    }
    throw err;
  }
}

export async function listBusinessCases(
  db: Database,
  filter: BusinessCaseListFilter = {},
): Promise<BusinessCaseListResponse> {
  const col = requireCommercialCollection(db, 'rd_business_cases');
  const where: Record<string, unknown> = {};
  if (filter.project_id !== undefined) where.project_id = filter.project_id;
  if (filter.project_code) where.project_code = filter.project_code.trim();
  if (filter.product_line) where.product_line = filter.product_line.trim();
  if (filter.scenario) where.scenario = filter.scenario;
  if (filter.status) where.status = filter.status;

  const rows = await col.model.findAll({
    where,
    raw: true,
    order: [
      ['updated_at', 'DESC'],
      ['id', 'DESC'],
    ],
  });
  let items = rows.map(mapBusinessCaseRecord);

  if (filter.q && filter.q.trim()) {
    const kw = filter.q.trim().toLowerCase();
    items = items.filter(
      (item) =>
        item.project_code.toLowerCase().includes(kw) ||
        item.title.toLowerCase().includes(kw) ||
        item.product_line.toLowerCase().includes(kw),
    );
  }

  // Project detail and review routes use the work item key, never the database id.
  const ids = [...new Set(items.flatMap(item => item.project_id ? [item.project_id] : []))];
  if (ids.length) {
    const projects = await requireCommercialCollection(db, 'rd_projects').model.findAll({
      where: { id: ids }, attributes: ['id', 'work_item_id'], raw: true,
    });
    const keys = new Map(projects.map(row => {
      const project = toPlainRow(row);
      return [String(project.id), String(project.work_item_id ?? '')] as const;
    }));
    for (const item of items) {
      const key = keys.get(String(item.project_id));
      if (key) item.project_work_item_id = key;
    }
  }
  return { items, total: items.length };
}

export async function getBusinessCase(db: Database, id: number): Promise<BusinessCaseRecord> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CommercialLoopError('INVALID_ID', 400, '商业论证 ID 无效');
  }
  const col = requireCommercialCollection(db, 'rd_business_cases');
  const row = await col.model.findOne({ where: { id } });
  if (!row) {
    throw new CommercialLoopError('BUSINESS_CASE_NOT_FOUND', 404, `未找到商业论证记录 #${id}`);
  }
  return mapBusinessCaseRecord(row);
}

export async function createBusinessCase(
  db: Database,
  rawInput: unknown,
  actor: CommercialLoopActor,
): Promise<BusinessCaseRecord> {
  const parsed = CreateBusinessCaseSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '商业论证输入参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const projectCode = sanitizePlainText(input.project_code);
  const productLine = sanitizePlainText(input.product_line);
  const title = sanitizePlainText(input.title);

  assertNoContactPii(projectCode, '项目代号');
  assertNoContactPii(productLine, '产品线');
  assertNoContactPii(title, '商业论证标题');
  assertNoContactPii(actor.name, '创建人称谓');

  const financials = runFinancialEngineOrThrow({
    discountRatePct: input.discount_rate_pct,
    rdCapexK: input.rd_capex_k,
    rdOpexK: input.rd_opex_k,
    yearlyPlan: input.yearly_plan_json,
  });

  const col = requireCommercialCollection(db, 'rd_business_cases');

  try {
    return await runInTransaction(db, async (tx) => {
      if (input.project_id !== undefined && input.project_id !== null) {
        await assertProjectsExist(db, [input.project_id], tx);
      }
      const existing = await col.model.findOne({
        where: { project_code: projectCode, scenario: input.scenario },
        ...buildLockTxOpts(tx),
      });
      if (existing) {
        throw new CommercialLoopError(
          'BUSINESS_CASE_DUPLICATE',
          409,
          `项目 ${projectCode} 的 ${input.scenario} 情景商业论证已存在，请直接编辑或选择其他情景`,
          { project_code: projectCode, scenario: input.scenario },
        );
      }

      const now = new Date();
      const created = await col.model.create(
        {
          project_id: input.project_id ?? null,
          product_id: input.product_id ?? null,
          product_version_id: input.product_version_id ?? null,
          project_code: projectCode,
          product_line: productLine,
          title,
          scenario: input.scenario,
          discount_rate_pct: input.discount_rate_pct,
          rd_capex_k: input.rd_capex_k,
          rd_opex_k: input.rd_opex_k,
          yearly_plan_json: financials.yearlyPlan,
          npv_k: financials.npvK,
          irr_pct: financials.irrPct,
          payback_months: financials.paybackMonths,
          gross_margin_pct: financials.grossMarginPct,
          status: input.status,
          lock_version: 1,
          created_by_name: actor.name,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      return mapBusinessCaseRecord(created);
    });
  } catch (err) {
    if (err instanceof CommercialLoopError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new CommercialLoopError(
        'BUSINESS_CASE_DUPLICATE',
        409,
        `项目 ${projectCode} 的 ${input.scenario} 情景商业论证已存在`,
        { project_code: projectCode, scenario: input.scenario },
      );
    }
    throw err;
  }
}

// Policy preview and the locked write must use identical inputs and rounding.
export function projectBusinessCaseFinancials(
  existing: BusinessCaseRecord,
  patch: Partial<z.infer<typeof UpdateBusinessCaseSchema>>,
) {
  const nextDiscount = patch.discount_rate_pct ?? existing.discount_rate_pct;
  const nextCapex = patch.rd_capex_k ?? existing.rd_capex_k;
  const nextOpex = patch.rd_opex_k ?? existing.rd_opex_k;
  const hasFinancialChange = patch.discount_rate_pct !== undefined ||
    patch.rd_capex_k !== undefined || patch.rd_opex_k !== undefined ||
    patch.yearly_plan_json !== undefined;
  const financials = hasFinancialChange
    ? runFinancialEngineOrThrow({
        discountRatePct: nextDiscount,
        rdCapexK: nextCapex,
        rdOpexK: nextOpex,
        yearlyPlan: patch.yearly_plan_json ?? existing.yearly_plan_json,
      })
    : null;
  return {
    discount_rate_pct: nextDiscount,
    rd_capex_k: nextCapex,
    rd_opex_k: nextOpex,
    yearly_plan_json: financials ? financials.yearlyPlan : existing.yearly_plan_json,
    npv_k: financials ? financials.npvK : existing.npv_k,
    irr_pct: financials ? financials.irrPct : existing.irr_pct,
    payback_months: financials ? financials.paybackMonths : existing.payback_months,
    gross_margin_pct: financials ? financials.grossMarginPct : existing.gross_margin_pct,
  };
}

export async function updateBusinessCase(
  db: Database,
  id: number,
  rawPatch: unknown,
  _actor: CommercialLoopActor,
): Promise<BusinessCaseRecord> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CommercialLoopError('INVALID_ID', 400, '商业论证 ID 无效');
  }
  const parsed = UpdateBusinessCaseSchema.safeParse(rawPatch);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '商业论证更新参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const patch = parsed.data;
  if (patch.product_line !== undefined) assertNoContactPii(patch.product_line, '产品线');
  if (patch.title !== undefined) assertNoContactPii(patch.title, '商业论证标题');

  const col = requireCommercialCollection(db, 'rd_business_cases');

  return runInTransaction(db, async (tx) => {
    const existingRow = await col.model.findOne({
      where: { id },
      ...buildLockTxOpts(tx),
    });
    if (!existingRow) {
      throw new CommercialLoopError('BUSINESS_CASE_NOT_FOUND', 404, `未找到商业论证记录 #${id}`);
    }
    const existing = mapBusinessCaseRecord(existingRow);

    if (existing.status === 'baseline_frozen') {
      throw new CommercialLoopError(
        'BUSINESS_CASE_FROZEN',
        409,
        `商业论证「${existing.title}」已冻结基线（baseline_frozen），禁止直接修改财务或核心参数`,
        { id: existing.id, status: existing.status, project_code: existing.project_code },
      );
    }
    if (existing.status === 'superseded') {
      throw new CommercialLoopError(
        'BUSINESS_CASE_SUPERSEDED',
        409,
        `商业论证「${existing.title}」已被取代（superseded），禁止继续修改`,
        { id: existing.id, status: existing.status },
      );
    }
    if (existing.lock_version !== patch.lock_version) {
      throw new CommercialLoopError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `商业论证 #${id} 已被并发修改（当前版本 ${existing.lock_version}，提交版本 ${patch.lock_version}），请刷新后重试`,
        { id, currentLockVersion: existing.lock_version, expectedLockVersion: patch.lock_version },
      );
    }

    const nextProjectId =
      patch.project_id !== undefined ? patch.project_id : existing.project_id;
    if (patch.project_id !== undefined && patch.project_id !== existing.project_id) {
      if (nextProjectId !== null) {
        await assertProjectsExist(db, [nextProjectId], tx);
      }
      // Block cross-project reassignment or unbinding when any Post-Launch Review references this business case
      const plrCol = db.getCollection('rd_post_launch_reviews');
      if (plrCol?.model && typeof plrCol.model.findAll === 'function') {
        const linkedPlrs = await plrCol.model.findAll({
          where: { business_case_id: id },
          ...buildLockTxOpts(tx),
        });
        for (const row of linkedPlrs) {
          const plr = toPlainRow(row);
          const plrProjectId = Number(plr.project_id);
          if (nextProjectId === null || plrProjectId !== nextProjectId) {
            throw new CommercialLoopError(
              'BUSINESS_CASE_REFERENCED_BY_PLR',
              409,
              `商业论证 #${id} 已被项目 #${plrProjectId} 的上市后复盘引用，禁止跨项目改挂或清空 project_id`,
              {
                business_case_id: id,
                referencing_plr_id: Number(plr.id),
                referencing_project_id: plrProjectId,
                attempted_project_id: nextProjectId,
              },
            );
          }
        }
      }
    }

    const financials = projectBusinessCaseFinancials(existing, patch);

    const nextLockVersion = existing.lock_version + 1;
    const now = new Date();
    const updateRes = await col.model.update(
      {
        project_id: nextProjectId,
        product_id:
          patch.product_id !== undefined ? patch.product_id : (existing.product_id ?? null),
        product_version_id:
          patch.product_version_id !== undefined
            ? patch.product_version_id
            : (existing.product_version_id ?? null),
        product_line:
          patch.product_line !== undefined
            ? sanitizePlainText(patch.product_line)
            : existing.product_line,
        title: patch.title !== undefined ? sanitizePlainText(patch.title) : existing.title,
        ...financials,
        status: patch.status ?? existing.status,
        lock_version: nextLockVersion,
        updated_at: now,
      },
      {
        where: { id, lock_version: patch.lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `商业论证 #${id}`, patch.lock_version);

    const updated = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    return mapBusinessCaseRecord(updated);
  });
}

export async function freezeBusinessCaseBaseline(
  db: Database,
  id: number,
  rawInput: unknown,
  _actor: CommercialLoopActor,
): Promise<BusinessCaseRecord> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CommercialLoopError('INVALID_ID', 400, '商业论证 ID 无效');
  }
  const parsed = FreezeBusinessCaseSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '冻结商业论证基线必须提供有效的 lock_version',
      { issues: parsed.error.issues },
    );
  }
  const { lock_version } = parsed.data;
  const col = requireCommercialCollection(db, 'rd_business_cases');

  return runInTransaction(db, async (tx) => {
    const existingRow = await col.model.findOne({
      where: { id },
      ...buildLockTxOpts(tx),
    });
    if (!existingRow) {
      throw new CommercialLoopError('BUSINESS_CASE_NOT_FOUND', 404, `未找到商业论证记录 #${id}`);
    }
    const existing = mapBusinessCaseRecord(existingRow);

    if (existing.status === 'baseline_frozen') {
      throw new CommercialLoopError(
        'BUSINESS_CASE_FROZEN',
        409,
        `商业论证 #${id} 已处于基线冻结状态`,
        { id, status: existing.status },
      );
    }
    if (existing.status === 'superseded') {
      throw new CommercialLoopError(
        'BUSINESS_CASE_SUPERSEDED',
        409,
        `商业论证 #${id} 已被取代，无法再次冻结基线`,
        { id, status: existing.status },
      );
    }
    if (existing.lock_version !== lock_version) {
      throw new CommercialLoopError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `商业论证 #${id} 已被并发修改，请刷新后再执行基线冻结`,
        { id, currentLockVersion: existing.lock_version, expectedLockVersion: lock_version },
      );
    }

    const updateRes = await col.model.update(
      {
        status: 'baseline_frozen',
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      {
        where: { id, lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `商业论证 #${id}`, lock_version);

    const updated = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    return mapBusinessCaseRecord(updated);
  });
}

export async function compareBusinessCaseScenarios(
  db: Database,
  projectCodeRaw: string | undefined,
): Promise<ScenarioComparisonResult> {
  const projectCode = (projectCodeRaw ?? '').trim();
  if (!projectCode) {
    throw new CommercialLoopError('INVALID_INPUT', 400, '情景对比必须指定 project_code');
  }
  const col = requireCommercialCollection(db, 'rd_business_cases');
  const rows = await col.model.findAll({ where: { project_code: projectCode } });
  const cases = rows.map(mapBusinessCaseRecord);
  return buildScenarioComparison(projectCode, cases);
}
