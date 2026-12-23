import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  PLR_DATA_COMPLETENESS_STATUSES,
  PLR_REVIEW_WINDOWS,
  PLR_VERDICTS,
  type PlrActionItem,
  type PlrDataCompletenessStatus,
  type PlrReviewWindow,
  type PlrVerdict,
  type PostLaunchReviewListFilter,
  type PostLaunchReviewListResponse,
  type PostLaunchReviewRecord,
} from '../../shared/commercial-loop/index';
import { mapBusinessCaseRecord } from './business-case-service';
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
  calculatePlrVariancePct,
  evaluatePlrVerdict,
  FINANCIAL_MAX_CASHFLOW_K,
  resolvePlannedRevenueForWindow,
  roundTo,
} from './financial-calc';

const SafePositiveIdSchema = z.coerce
  .number()
  .int()
  .min(1, 'ID 必须为正整数')
  .max(Number.MAX_SAFE_INTEGER, 'ID 超出安全整数范围');

const ACTION_ITEM_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(raw: string): boolean {
  if (!ISO_DATE_RE.test(raw)) return false;
  const [y, m, d] = raw.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const PlrActionItemSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      ACTION_ITEM_ID_RE,
      '改进措施 id 必须以字母开头，仅允许字母、数字、下划线或短横线 (1-64 字符，禁止纯数字)',
    )
    .optional(),
  title: z.string().trim().min(1, '改进行动标题不能为空').max(240),
  ownerRole: z.string().trim().min(1, '责任角色不能为空').max(80),
  dueDate: z
    .string()
    .trim()
    .refine((v) => isValidIsoCalendarDate(v), {
      message: '改进措施截止日期 dueDate 必须为有效的 YYYY-MM-DD 日历日期',
    })
    .nullable()
    .optional(),
  status: z.enum(['open', 'in_progress', 'done']).default('open'),
});

const OptionalNullableMetric = z.coerce.number().finite().nullable().optional();

const CreatePlrSchema = z.object({
  project_id: SafePositiveIdSchema,
  product_id: SafePositiveIdSchema.nullable().optional(),
  product_version_id: SafePositiveIdSchema.nullable().optional(),
  business_case_id: SafePositiveIdSchema.nullable().optional(),
  review_window: z.enum(PLR_REVIEW_WINDOWS),
  planned_revenue_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CASHFLOW_K).nullable().optional(),
  actual_revenue_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CASHFLOW_K),
  planned_margin_pct: z.coerce.number().finite().min(-100).max(100).nullable().optional(),
  actual_margin_pct: z.coerce.number().finite().min(-100).max(100),
  planned_units: OptionalNullableMetric,
  actual_units: OptionalNullableMetric,
  actual_activated_units: OptionalNullableMetric,
  actual_net_revenue_k: OptionalNullableMetric,
  actual_gross_margin_pct: OptionalNullableMetric,
  actual_rd_investment_k: OptionalNullableMetric,
  actual_gtm_investment_k: OptionalNullableMetric,
  planned_sub_conversion_pct: OptionalNullableMetric,
  actual_paid_subscribers: OptionalNullableMetric,
  actual_sub_conversion_pct: OptionalNullableMetric,
  actual_recognized_sub_rev_k: OptionalNullableMetric,
  actual_arr_k: OptionalNullableMetric,
  data_completeness_status: z.enum(PLR_DATA_COMPLETENESS_STATUSES).optional(),
  evidence_source_json: z.record(z.string(), z.unknown()).optional(),
  verdict: z.enum(PLR_VERDICTS).optional(),
  lessons_learned_md: z.string().max(8000).default(''),
  action_items_json: z.array(PlrActionItemSchema).max(50).default([]),
});

const UpdatePlrSchema = z.object({
  product_id: SafePositiveIdSchema.nullable().optional(),
  product_version_id: SafePositiveIdSchema.nullable().optional(),
  business_case_id: SafePositiveIdSchema.nullable().optional(),
  planned_revenue_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CASHFLOW_K).optional(),
  actual_revenue_k: z.coerce.number().finite().min(0).max(FINANCIAL_MAX_CASHFLOW_K).optional(),
  planned_margin_pct: z.coerce.number().finite().min(-100).max(100).optional(),
  actual_margin_pct: z.coerce.number().finite().min(-100).max(100).optional(),
  planned_units: OptionalNullableMetric,
  actual_units: OptionalNullableMetric,
  actual_activated_units: OptionalNullableMetric,
  actual_net_revenue_k: OptionalNullableMetric,
  actual_gross_margin_pct: OptionalNullableMetric,
  actual_rd_investment_k: OptionalNullableMetric,
  actual_gtm_investment_k: OptionalNullableMetric,
  planned_sub_conversion_pct: OptionalNullableMetric,
  actual_paid_subscribers: OptionalNullableMetric,
  actual_sub_conversion_pct: OptionalNullableMetric,
  actual_recognized_sub_rev_k: OptionalNullableMetric,
  actual_arr_k: OptionalNullableMetric,
  data_completeness_status: z.enum(PLR_DATA_COMPLETENESS_STATUSES).optional(),
  evidence_source_json: z.record(z.string(), z.unknown()).optional(),
  verdict: z.enum(PLR_VERDICTS).optional(),
  lessons_learned_md: z.string().max(8000).optional(),
  action_items_json: z.array(PlrActionItemSchema).max(50).optional(),
  lock_version: z.coerce.number().int().min(1, '更新复盘记录必须提供有效的 lock_version'),
});

function normalizeActionItems(raw: unknown): PlrActionItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const rawId = typeof item.id === 'string' ? item.id.trim() : '';
      const safeId = ACTION_ITEM_ID_RE.test(rawId) ? rawId : `act-${idx + 1}`;
      const rawDue = typeof item.dueDate === 'string' ? item.dueDate.trim() : '';
      return {
        id: safeId,
        title: String(item.title ?? ''),
        ownerRole: String(item.ownerRole ?? 'PDT经理'),
        dueDate: rawDue && isValidIsoCalendarDate(rawDue) ? rawDue : null,
        status: item.status === 'in_progress' || item.status === 'done' ? item.status : 'open',
      };
    });
}

const PLR_NULLABLE_METRIC_KEYS = [
  'planned_units',
  'actual_units',
  'actual_activated_units',
  'actual_net_revenue_k',
  'actual_gross_margin_pct',
  'actual_rd_investment_k',
  'actual_gtm_investment_k',
  'planned_sub_conversion_pct',
  'actual_paid_subscribers',
  'actual_sub_conversion_pct',
  'actual_recognized_sub_rev_k',
  'actual_arr_k',
] as const;

function pickNullableMetrics(
  source: Record<string, unknown>,
  fallback?: Record<string, unknown>,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const key of PLR_NULLABLE_METRIC_KEYS) {
    const val = source[key] !== undefined ? source[key] : fallback?.[key];
    out[key] = toNullableMetric(val);
  }
  return out;
}

function toNullableMetric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function mapPostLaunchReviewRecord(row: unknown): PostLaunchReviewRecord {
  const p = toPlainRow(row);
  const rawCompleteness = String(p.data_completeness_status ?? 'unconnected');
  const completeness = (
    PLR_DATA_COMPLETENESS_STATUSES.includes(rawCompleteness as PlrDataCompletenessStatus)
      ? rawCompleteness
      : 'unconnected'
  ) as PlrDataCompletenessStatus;
  const rawEvidence =
    p.evidence_source_json && typeof p.evidence_source_json === 'object' && !Array.isArray(p.evidence_source_json)
      ? (p.evidence_source_json as Record<string, unknown>)
      : {};
  return {
    id: Number(p.id),
    record_mode: 'actual',
    project_id: Number(p.project_id),
    product_id: p.product_id === null || p.product_id === undefined ? null : Number(p.product_id),
    product_version_id:
      p.product_version_id === null || p.product_version_id === undefined
        ? null
        : Number(p.product_version_id),
    business_case_id:
      p.business_case_id === null || p.business_case_id === undefined
        ? null
        : Number(p.business_case_id),
    review_window: (p.review_window ?? 'day_90') as PlrReviewWindow,
    planned_revenue_k: Number(p.planned_revenue_k ?? 0),
    actual_revenue_k: Number(p.actual_revenue_k ?? 0),
    planned_margin_pct: Number(p.planned_margin_pct ?? 0),
    actual_margin_pct: Number(p.actual_margin_pct ?? 0),
    variance_pct: Number(p.variance_pct ?? 0),
    ...pickNullableMetrics(p),
    data_completeness_status: completeness,
    evidence_source_json: rawEvidence,
    verdict: (p.verdict ?? 'on_track') as PlrVerdict,
    lessons_learned_md: String(p.lessons_learned_md ?? ''),
    action_items_json: normalizeActionItems(p.action_items_json),
    lock_version: Number(p.lock_version ?? 1),
    created_by_name: String(p.created_by_name ?? 'PDT经理'),
    created_at: toIsoTimestamp(p.created_at ?? p.createdAt),
    updated_at: toIsoTimestamp(p.updated_at ?? p.updatedAt),
  };
}

export async function listPostLaunchReviews(
  db: Database,
  filter: PostLaunchReviewListFilter = {},
): Promise<PostLaunchReviewListResponse> {
  const col = requireCommercialCollection(db, 'rd_post_launch_reviews');
  const where: Record<string, unknown> = {};
  if (filter.project_id !== undefined) where.project_id = filter.project_id;
  if (filter.product_id !== undefined) where.product_id = filter.product_id;
  if (filter.product_version_id !== undefined) where.product_version_id = filter.product_version_id;
  if (filter.business_case_id !== undefined) where.business_case_id = filter.business_case_id;
  if (filter.review_window) where.review_window = filter.review_window;
  if (filter.verdict) where.verdict = filter.verdict;

  const rows = await col.model.findAll({
    where,
    order: [
      ['updated_at', 'DESC'],
      ['id', 'DESC'],
    ],
  });
  const items = rows.map(mapPostLaunchReviewRecord);
  return { items, total: items.length };
}

/**
 * Resolves and validates a linked business case inside the active transaction,
 * acquiring a `FOR UPDATE` row lock on `rd_business_cases` (shared with `updateBusinessCase`)
 * so concurrent PLR creation/update and business-case project reassignment are strictly serialized.
 */
async function resolveLinkedBusinessCase(
  db: Database,
  projectId: number,
  businessCaseId: number | null | undefined,
  tx: unknown,
) {
  const bizCol = db.getCollection('rd_business_cases');
  if (!bizCol?.model) {
    if (businessCaseId !== undefined && businessCaseId !== null) {
      throw new CommercialLoopError(
        'COLLECTION_NOT_INITIALIZED',
        503,
        '商业论证数据表 rd_business_cases 尚未初始化，无法校验关联论证',
      );
    }
    return null;
  }

  if (businessCaseId !== undefined && businessCaseId !== null) {
    const row = await bizCol.model.findOne({
      where: { id: businessCaseId },
      ...buildLockTxOpts(tx),
    });
    if (!row) {
      throw new CommercialLoopError(
        'BUSINESS_CASE_NOT_FOUND',
        404,
        `关联商业论证 #${businessCaseId} 不存在`,
        { business_case_id: businessCaseId },
      );
    }
    const mapped = mapBusinessCaseRecord(row);
    if (mapped.project_id === null || mapped.project_id !== projectId) {
      throw new CommercialLoopError(
        'BUSINESS_CASE_PROJECT_MISMATCH',
        409,
        `商业论证 #${businessCaseId} 归属项目 ${mapped.project_id ?? '未绑定'}，与复盘项目 #${projectId} 不一致`,
        {
          business_case_id: businessCaseId,
          business_case_project_id: mapped.project_id,
          plr_project_id: projectId,
        },
      );
    }
    return mapped;
  }

  const candidates = await bizCol.model.findAll({
    where: { project_id: projectId },
    ...buildLockTxOpts(tx),
  });
  if (candidates.length === 0) return null;
  const mapped = candidates.map(mapBusinessCaseRecord);
  return (
    mapped.find((c) => c.status === 'baseline_frozen' && c.scenario === 'base') ??
    mapped.find((c) => c.status === 'baseline_frozen') ??
    mapped.find((c) => c.scenario === 'base') ??
    mapped[0]!
  );
}

function sanitizeValidatedActionItems(
  items: Array<{ id?: string; title: string; ownerRole: string; dueDate?: string | null; status: 'open' | 'in_progress' | 'done' }>,
): PlrActionItem[] {
  return items.map((item, idx) => {
    const cleanId = item.id ?? `act-${idx + 1}`;
    const cleanTitle = sanitizePlainText(item.title);
    const cleanOwner = sanitizePlainText(item.ownerRole);
    assertNoContactPii(cleanId, '改进措施标识');
    assertNoContactPii(cleanTitle, '改进措施标题');
    assertNoContactPii(cleanOwner, '改进措施责任角色');
    assertNoContactPii(item.dueDate, '改进措施截止日期');
    return {
      id: cleanId,
      title: cleanTitle,
      ownerRole: cleanOwner,
      dueDate: item.dueDate ?? null,
      status: item.status,
    };
  });
}

export async function createPostLaunchReview(
  db: Database,
  rawInput: unknown,
  actor: CommercialLoopActor,
): Promise<PostLaunchReviewRecord> {
  const parsed = CreatePlrSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '上市后复盘输入参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const lessons = sanitizePlainText(input.lessons_learned_md);
  assertNoContactPii(lessons, '复盘经验总结');
  assertNoContactPii(actor.name, '创建人称谓');
  const actionItems = sanitizeValidatedActionItems(input.action_items_json);

  const col = requireCommercialCollection(db, 'rd_post_launch_reviews');

  try {
    return await runInTransaction(db, async (tx) => {
      await assertProjectsExist(db, [input.project_id], tx);
      // Acquire rd_business_cases FOR UPDATE before locking rd_post_launch_reviews (global deadlock-free lock order)
      const linkedBizCase = await resolveLinkedBusinessCase(
        db,
        input.project_id,
        input.business_case_id,
        tx,
      );
      const existing = await col.model.findOne({
        where: { project_id: input.project_id, review_window: input.review_window },
        ...buildLockTxOpts(tx),
      });
      if (existing) {
        throw new CommercialLoopError(
          'PLR_DUPLICATE',
          409,
          `项目 #${input.project_id} 在 ${input.review_window} 窗口的商业复盘记录已存在`,
        );
      }

      const plannedRevenueK =
        input.planned_revenue_k !== undefined && input.planned_revenue_k !== null
          ? roundTo(input.planned_revenue_k, 2)
          : linkedBizCase
            ? resolvePlannedRevenueForWindow(linkedBizCase.yearly_plan_json, input.review_window)
            : null;

      const plannedMarginPct =
        input.planned_margin_pct !== undefined && input.planned_margin_pct !== null
          ? roundTo(input.planned_margin_pct, 2)
          : linkedBizCase
            ? linkedBizCase.gross_margin_pct
            : null;

      if (plannedRevenueK === null || plannedMarginPct === null) {
        throw new CommercialLoopError(
          'PLANNED_METRICS_REQUIRED',
          400,
          '未关联商业论证记录，请手动填写 planned_revenue_k 与 planned_margin_pct',
        );
      }

      const actualRevenueK = roundTo(input.actual_revenue_k, 2);
      const actualMarginPct = roundTo(input.actual_margin_pct, 2);
      const variancePct = calculatePlrVariancePct(plannedRevenueK, actualRevenueK);
      const verdict = input.verdict ?? evaluatePlrVerdict(variancePct);

      const now = new Date();
      const created = await col.model.create(
        {
          record_mode: 'actual',
          project_id: input.project_id,
          product_id: input.product_id ?? null,
          product_version_id: input.product_version_id ?? null,
          business_case_id: linkedBizCase?.id ?? input.business_case_id ?? null,
          review_window: input.review_window,
          planned_revenue_k: plannedRevenueK,
          actual_revenue_k: actualRevenueK,
          planned_margin_pct: plannedMarginPct,
          actual_margin_pct: actualMarginPct,
          variance_pct: variancePct,
          ...pickNullableMetrics(input as Record<string, unknown>),
          data_completeness_status: input.data_completeness_status ?? 'unconnected',
          evidence_source_json: input.evidence_source_json ?? {},
          verdict,
          lessons_learned_md: lessons,
          action_items_json: actionItems,
          lock_version: 1,
          created_by_name: actor.name,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      return mapPostLaunchReviewRecord(created);
    });
  } catch (err) {
    if (err instanceof CommercialLoopError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new CommercialLoopError(
        'PLR_DUPLICATE',
        409,
        `项目 #${input.project_id} 在 ${input.review_window} 窗口的商业复盘记录已存在`,
      );
    }
    throw err;
  }
}

export async function updatePostLaunchReview(
  db: Database,
  id: number,
  rawPatch: unknown,
  _actor: CommercialLoopActor,
): Promise<PostLaunchReviewRecord> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CommercialLoopError('INVALID_ID', 400, '商业复盘 ID 无效');
  }
  const parsed = UpdatePlrSchema.safeParse(rawPatch);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '更新上市后复盘参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const patch = parsed.data;
  if (patch.lessons_learned_md !== undefined) {
    assertNoContactPii(patch.lessons_learned_md, '复盘经验总结');
  }
  const nextActions = patch.action_items_json
    ? sanitizeValidatedActionItems(patch.action_items_json)
    : undefined;

  const col = requireCommercialCollection(db, 'rd_post_launch_reviews');

  return runInTransaction(db, async (tx) => {
    // Peek target business_case_id first so we lock rd_business_cases BEFORE rd_post_launch_reviews (deadlock-free)
    const peekRow = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    if (!peekRow) {
      throw new CommercialLoopError('PLR_NOT_FOUND', 404, `未找到上市后复盘记录 #${id}`);
    }
    const peeked = mapPostLaunchReviewRecord(peekRow);
    await assertProjectsExist(db, [peeked.project_id], tx);

    const peekTargetBizId =
      patch.business_case_id !== undefined ? patch.business_case_id : peeked.business_case_id;
    let lockedBizCase = null;
    if (peekTargetBizId !== null) {
      lockedBizCase = await resolveLinkedBusinessCase(db, peeked.project_id, peekTargetBizId, tx);
    }

    const existingRow = await col.model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
    if (!existingRow) {
      throw new CommercialLoopError('PLR_NOT_FOUND', 404, `未找到上市后复盘记录 #${id}`);
    }
    const existing = mapPostLaunchReviewRecord(existingRow);
    if (existing.lock_version !== patch.lock_version) {
      throw new CommercialLoopError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `上市后复盘 #${id} 已被并发修改，请刷新后重试`,
        { id, currentLockVersion: existing.lock_version, expectedLockVersion: patch.lock_version },
      );
    }

    let reboundBizCase = null;
    const isRebinding =
      patch.business_case_id !== undefined &&
      patch.business_case_id !== existing.business_case_id;
    const targetBizCaseId =
      patch.business_case_id !== undefined ? patch.business_case_id : existing.business_case_id;
    if (targetBizCaseId !== null) {
      const validatedBizCase =
        lockedBizCase && lockedBizCase.id === targetBizCaseId
          ? lockedBizCase
          : await resolveLinkedBusinessCase(db, existing.project_id, targetBizCaseId, tx);
      if (isRebinding) {
        reboundBizCase = validatedBizCase;
      }
    }

    // Explicit snapshot rebuild rule: when rebinding to a new business case without explicit planned overrides,
    // refresh planned_revenue_k & planned_margin_pct from the newly bound business case!
    const plannedRev = roundTo(
      patch.planned_revenue_k !== undefined
        ? patch.planned_revenue_k
        : reboundBizCase
          ? resolvePlannedRevenueForWindow(reboundBizCase.yearly_plan_json, existing.review_window)
          : existing.planned_revenue_k,
      2,
    );
    const plannedMargin = roundTo(
      patch.planned_margin_pct !== undefined
        ? patch.planned_margin_pct
        : reboundBizCase
          ? reboundBizCase.gross_margin_pct
          : existing.planned_margin_pct,
      2,
    );
    const actualRev = roundTo(patch.actual_revenue_k ?? existing.actual_revenue_k, 2);
    const actualMargin = roundTo(patch.actual_margin_pct ?? existing.actual_margin_pct, 2);
    const variancePct = calculatePlrVariancePct(plannedRev, actualRev);
    const verdict = patch.verdict ?? evaluatePlrVerdict(variancePct);

    const updateRes = await col.model.update(
      {
        record_mode: 'actual',
        product_id: patch.product_id !== undefined ? patch.product_id : existing.product_id,
        product_version_id:
          patch.product_version_id !== undefined
            ? patch.product_version_id
            : existing.product_version_id,
        business_case_id:
          patch.business_case_id !== undefined ? patch.business_case_id : existing.business_case_id,
        planned_revenue_k: plannedRev,
        actual_revenue_k: actualRev,
        planned_margin_pct: plannedMargin,
        actual_margin_pct: actualMargin,
        variance_pct: variancePct,
        ...pickNullableMetrics(
          patch as Record<string, unknown>,
          existing as unknown as Record<string, unknown>,
        ),
        data_completeness_status:
          patch.data_completeness_status ?? existing.data_completeness_status,
        evidence_source_json: patch.evidence_source_json ?? existing.evidence_source_json,
        verdict,
        lessons_learned_md:
          patch.lessons_learned_md !== undefined
            ? sanitizePlainText(patch.lessons_learned_md)
            : existing.lessons_learned_md,
        action_items_json: nextActions ?? existing.action_items_json,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      { where: { id, lock_version: patch.lock_version }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updateRes, `上市后复盘 #${id}`, patch.lock_version);

    const updated = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    return mapPostLaunchReviewRecord(updated);
  });
}
