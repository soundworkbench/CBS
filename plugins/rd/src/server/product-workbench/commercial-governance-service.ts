import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { PLR_REVIEW_WINDOWS } from '../../shared/commercial-loop/types';
import {
  LEAD_ATTRIBUTION_STATUSES,
  METRIC_GAP_ACTION_STATUSES,
  type LeadAttributionStatus,
  type MetricGapActionStatus,
  type RdCommercialSimulationRecord,
  type RdMetricGapActionRecord,
  type RdProductLeadAttributionRecord,
} from '../../shared/product-workbench/types';
import {
  assertCasUpdated,
  assertNoPii,
  isUniqueConstraintError,
  ProductWorkbenchError,
  requireModel,
  runInTx,
  toIso,
  toNullableInt,
  toNullableNumber,
  toNullableString,
  toPlainRow,
  txOpts,
  type ProductWorkbenchActor,
} from './errors';

const SafePositiveIdSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const OptionalNullableMetric = z.coerce.number().finite().nullable().optional();
const OptionalNullableInt = z.coerce.number().int().min(0).nullable().optional();

const LeadAttributionUpsertSchema = z.object({
  id: SafePositiveIdSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  source_product_id: SafePositiveIdSchema,
  source_version_id: SafePositiveIdSchema.nullable().optional(),
  review_window: z.enum(PLR_REVIEW_WINDOWS).default('day_90'),
  target_pro_product_id: SafePositiveIdSchema,
  qualified_leads_count: OptionalNullableInt,
  converted_orders_count: OptionalNullableInt,
  attributed_pipeline_k: OptionalNullableMetric,
  attributed_booked_rev_k: OptionalNullableMetric,
  attribution_rule: z.string().trim().min(1).max(64).default('assist_non_additive'),
  verification_status: z.enum(LEAD_ATTRIBUTION_STATUSES).default('pending_verify'),
});

const SimulationCreateSchema = z.object({
  product_id: SafePositiveIdSchema,
  product_version_id: SafePositiveIdSchema.nullable().optional(),
  base_plr_id: SafePositiveIdSchema.nullable().optional(),
  scenario_name: z.string().trim().min(1, '沙盘情景名称不能为空').max(160),
  assumptions_json: z.record(z.string(), z.unknown()).default({}),
  simulated_metrics_json: z.record(z.string(), z.unknown()).default({}),
});

const ConvertGapToActionSchema = z.object({
  idempotency_key: z.string().trim().min(1, 'idempotency_key 不能为空').max(160),
  plr_id: SafePositiveIdSchema,
  product_id: SafePositiveIdSchema.nullable().optional(),
  product_version_id: SafePositiveIdSchema.nullable().optional(),
  metric_key: z.string().trim().min(1, 'metric_key 不能为空').max(128),
  target_value: OptionalNullableMetric,
  actual_value: OptionalNullableMetric,
  gap_summary: z.string().trim().max(2000).default(''),
  assignee_user_id: z.coerce.string().trim().min(1, 'assignee_user_id 不能为空（需投递个人待办箱）').max(128),
  project_id: z.coerce.string().trim().max(128).nullable().optional(),
  title: z.string().trim().max(240).optional(),
  priority: z.enum(['P0', 'P1', 'P2']).default('P1'),
});

const ReopenGapVerificationSchema = z.object({
  gap_action_id: SafePositiveIdSchema,
  expected_lock_version: z.coerce.number().int().min(1, '重开验证必须提供 expected_lock_version'),
  assignee_user_id: z.coerce.string().trim().min(1).max(128).optional(),
  reason: z.string().trim().max(1000).default(''),
});

export function mapLeadAttributionRow(row: unknown): RdProductLeadAttributionRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    source_product_id: Number(p.source_product_id),
    source_version_id: toNullableInt(p.source_version_id),
    review_window: String(p.review_window ?? 'day_90'),
    target_pro_product_id: Number(p.target_pro_product_id),
    qualified_leads_count: toNullableInt(p.qualified_leads_count),
    converted_orders_count: toNullableInt(p.converted_orders_count),
    attributed_pipeline_k: toNullableNumber(p.attributed_pipeline_k),
    attributed_booked_rev_k: toNullableNumber(p.attributed_booked_rev_k),
    attribution_rule: String(p.attribution_rule ?? 'assist_non_additive'),
    verification_status: (p.verification_status ?? 'pending_verify') as LeadAttributionStatus,
    lock_version: Number(p.lock_version ?? 1),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

export function mapSimulationRow(row: unknown): RdCommercialSimulationRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    dataMode: 'simulation',
    product_id: Number(p.product_id),
    product_version_id: toNullableInt(p.product_version_id),
    base_plr_id: toNullableInt(p.base_plr_id),
    scenario_name: String(p.scenario_name ?? ''),
    assumptions_json:
      p.assumptions_json && typeof p.assumptions_json === 'object'
        ? (p.assumptions_json as Record<string, unknown>)
        : {},
    simulated_metrics_json:
      p.simulated_metrics_json && typeof p.simulated_metrics_json === 'object'
        ? (p.simulated_metrics_json as Record<string, unknown>)
        : {},
    created_by_user_id: String(p.created_by_user_id ?? ''),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

export function mapGapActionRow(row: unknown): RdMetricGapActionRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    idempotency_key: String(p.idempotency_key ?? ''),
    plr_id: Number(p.plr_id),
    product_id: toNullableInt(p.product_id),
    product_version_id: toNullableInt(p.product_version_id),
    metric_key: String(p.metric_key ?? ''),
    target_value: toNullableNumber(p.target_value),
    actual_value: toNullableNumber(p.actual_value),
    gap_summary: String(p.gap_summary ?? ''),
    requirement_id: toNullableInt(p.requirement_id),
    verification_task_id: toNullableInt(p.verification_task_id),
    assignee_user_id: String(p.assignee_user_id ?? ''),
    status: (p.status ?? 'open') as MetricGapActionStatus,
    verification_round: Number(p.verification_round ?? 1),
    lock_version: Number(p.lock_version ?? 1),
    created_by_user_id: String(p.created_by_user_id ?? ''),
    created_at: toIso(p.created_at ?? p.createdAt),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

// ==================== 1. Pro-Device Lead Attributions (Non-Additive) ====================

export async function listLeadAttributions(
  db: Database,
  filter: {
    source_product_id?: number;
    target_pro_product_id?: number;
    review_window?: string;
  } = {},
) {
  const model = requireModel(db, 'rd_product_lead_attributions');
  const where: Record<string, unknown> = {};
  if (filter.source_product_id !== undefined) where.source_product_id = filter.source_product_id;
  if (filter.target_pro_product_id !== undefined) {
    where.target_pro_product_id = filter.target_pro_product_id;
  }
  if (filter.review_window) where.review_window = filter.review_window;

  const rows = await model.findAll({ where, order: [['id', 'DESC']] });
  const items = rows.map(mapLeadAttributionRow);
  const bookedValues = items
    .map((x: RdProductLeadAttributionRecord) => x.attributed_booked_rev_k)
    .filter((v: number | null): v is number => v !== null);
  const proLeadAssistRevenueK =
    bookedValues.length > 0
      ? Math.round(bookedValues.reduce((sum: number, v: number) => sum + v, 0) * 100) / 100
      : null;

  return {
    items,
    total: items.length,
    nonAdditiveNotice: '导流归因营收属于非叠加辅助口径（assist_non_additive），严禁计入产品组合净营收总额',
    proLeadAssistRevenueK,
  };
}

export async function upsertLeadAttribution(
  db: Database,
  rawInput: unknown,
  _actor: ProductWorkbenchActor,
): Promise<RdProductLeadAttributionRecord> {
  const parsed = LeadAttributionUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '导流归因参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '导流归因');

  if (input.source_product_id === input.target_pro_product_id) {
    throw new ProductWorkbenchError(
      'INVALID_LEAD_ATTRIBUTION_TARGET',
      400,
      '导流来源产品与目标专业设备不能为同一产品',
    );
  }

  const model = requireModel(db, 'rd_product_lead_attributions');
  try {
    return await runInTx(db, async (tx) => {
      if (input.id !== undefined) {
        if (input.expected_lock_version === undefined) {
          throw new ProductWorkbenchError(
            'EXPECTED_LOCK_VERSION_REQUIRED',
            400,
            '更新导流归因记录必须提供 expected_lock_version',
          );
        }
        const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
        if (!existingRow) {
          throw new ProductWorkbenchError('LEAD_ATTRIBUTION_NOT_FOUND', 404, `未找到导流归因记录 #${input.id}`);
        }
        const existing = mapLeadAttributionRow(existingRow);
        if (existing.lock_version !== input.expected_lock_version) {
          throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '导流归因记录已被并发修改');
        }
        const updateRes = await model.update(
          {
            source_product_id: input.source_product_id,
            source_version_id: input.source_version_id ?? null,
            review_window: input.review_window,
            target_pro_product_id: input.target_pro_product_id,
            qualified_leads_count:
              input.qualified_leads_count !== undefined
                ? input.qualified_leads_count
                : existing.qualified_leads_count,
            converted_orders_count:
              input.converted_orders_count !== undefined
                ? input.converted_orders_count
                : existing.converted_orders_count,
            attributed_pipeline_k:
              input.attributed_pipeline_k !== undefined
                ? input.attributed_pipeline_k
                : existing.attributed_pipeline_k,
            attributed_booked_rev_k:
              input.attributed_booked_rev_k !== undefined
                ? input.attributed_booked_rev_k
                : existing.attributed_booked_rev_k,
            attribution_rule: input.attribution_rule,
            verification_status: input.verification_status,
            lock_version: existing.lock_version + 1,
            updated_at: new Date(),
          },
          { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
        );
        assertCasUpdated(updateRes, `导流归因 #${input.id}`, input.expected_lock_version);
        const refreshed = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
        return mapLeadAttributionRow(refreshed);
      }

      const now = new Date();
      const created = await model.create(
        {
          source_product_id: input.source_product_id,
          source_version_id: input.source_version_id ?? null,
          review_window: input.review_window,
          target_pro_product_id: input.target_pro_product_id,
          qualified_leads_count: input.qualified_leads_count ?? null,
          converted_orders_count: input.converted_orders_count ?? null,
          attributed_pipeline_k: input.attributed_pipeline_k ?? null,
          attributed_booked_rev_k: input.attributed_booked_rev_k ?? null,
          attribution_rule: input.attribution_rule,
          verification_status: input.verification_status,
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );
      return mapLeadAttributionRow(created);
    });
  } catch (err) {
    if (err instanceof ProductWorkbenchError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new ProductWorkbenchError('DUPLICATE_LEAD_ATTRIBUTION', 409, '同窗口导流归因记录已存在');
    }
    throw err;
  }
}

// ==================== 2. Physically Isolated Commercial Simulations ====================

export async function listCommercialSimulations(
  db: Database,
  filter: { product_id?: number; product_version_id?: number; base_plr_id?: number } = {},
) {
  const model = requireModel(db, 'rd_commercial_simulations');
  const where: Record<string, unknown> = {};
  if (filter.product_id !== undefined) where.product_id = filter.product_id;
  if (filter.product_version_id !== undefined) where.product_version_id = filter.product_version_id;
  if (filter.base_plr_id !== undefined) where.base_plr_id = filter.base_plr_id;

  const rows = await model.findAll({ where, order: [['id', 'DESC']] });
  const items = rows.map(mapSimulationRow);
  return {
    dataMode: 'simulation' as const,
    items,
    total: items.length,
  };
}

export async function createCommercialSimulation(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
): Promise<RdCommercialSimulationRecord> {
  const parsed = SimulationCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '沙盘测算参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '沙盘测算');

  const model = requireModel(db, 'rd_commercial_simulations');
  const now = new Date();
  const created = await model.create({
    product_id: input.product_id,
    product_version_id: input.product_version_id ?? null,
    base_plr_id: input.base_plr_id ?? null,
    scenario_name: input.scenario_name,
    assumptions_json: input.assumptions_json,
    simulated_metrics_json: input.simulated_metrics_json,
    created_by_user_id: actor.userId,
    created_at: now,
    updated_at: now,
  });
  return mapSimulationRow(created);
}

export async function deleteCommercialSimulation(
  db: Database,
  id: number,
): Promise<{ deleted: true; id: number; dataMode: 'simulation' }> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ProductWorkbenchError('INVALID_ID', 400, '沙盘测算 ID 无效');
  }
  const model = requireModel(db, 'rd_commercial_simulations');
  const existing = await model.findOne({ where: { id } });
  if (!existing) {
    throw new ProductWorkbenchError('SIMULATION_NOT_FOUND', 404, `未找到沙盘测算 #${id}`);
  }
  await model.destroy({ where: { id } });
  return { deleted: true, id, dataMode: 'simulation' };
}

// ==================== 3. Idempotent PLR Gap-to-Action Closed Loop ====================

function shortCodeHash(seed: string): string {
  return createHash('sha256').update(seed).digest('hex').slice(0, 8).toUpperCase();
}

async function hydrateGapActionBundle(
  db: Database,
  gapRow: unknown,
  tx?: unknown,
): Promise<{
  gapAction: RdMetricGapActionRecord;
  requirement: Record<string, unknown> | null;
  task: Record<string, unknown> | null;
}> {
  const gapAction = mapGapActionRow(gapRow);
  const reqCol = db.getCollection('rd_ipd_requirements');
  const taskCol = db.getCollection('rd_ipd_tasks');

  const [reqRow, taskRow] = await Promise.all([
    gapAction.requirement_id && reqCol?.model
      ? reqCol.model.findOne({ where: { id: gapAction.requirement_id }, ...txOpts(tx) })
      : Promise.resolve(null),
    gapAction.verification_task_id && taskCol?.model
      ? taskCol.model.findOne({ where: { id: gapAction.verification_task_id }, ...txOpts(tx) })
      : Promise.resolve(null),
  ]);

  return {
    gapAction,
    requirement: reqRow ? toPlainRow(reqRow) : null,
    task: taskRow ? toPlainRow(taskRow) : null,
  };
}

/**
 * Atomic, idempotent transactional closed loop:
 * - If `idempotency_key` already exists -> returns existing `{ gapAction, requirement, task, idempotentHit: true }` with ZERO duplicate records.
 * - Otherwise atomically creates:
 *   1. Improvement requirement in `rd_ipd_requirements` (`source: '复盘纠偏'`)
 *   2. Assigned verification task in `rd_ipd_tasks` (`assignee_user_id` required for inbox delivery)
 *   3. Governed link row in `rd_metric_gap_actions` (`verification_round: 1`)
 */
export async function convertPlrGapToAction(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
) {
  const parsed = ConvertGapToActionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '复盘偏差转改进闭环参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '复盘偏差改进项');

  const gapModel = requireModel(db, 'rd_metric_gap_actions');
  const plrModel = requireModel(db, 'rd_post_launch_reviews');
  const reqModel = requireModel(db, 'rd_ipd_requirements');
  const taskModel = requireModel(db, 'rd_ipd_tasks');

  try {
    return await runInTx(db, async (tx) => {
      const existingGap = await gapModel.findOne({
        where: { idempotency_key: input.idempotency_key },
        ...txOpts(tx),
      });
      if (existingGap) {
        const bundle = await hydrateGapActionBundle(db, existingGap, tx);
        return { ...bundle, idempotentHit: true };
      }

      const plrRow = await plrModel.findOne({ where: { id: input.plr_id }, ...txOpts(tx) });
      if (!plrRow) {
        throw new ProductWorkbenchError('PLR_NOT_FOUND', 404, `未找到上市复盘记录 #${input.plr_id}`);
      }
      const plr = toPlainRow(plrRow);
      const resolvedProjectId =
        toNullableString(input.project_id) ?? String(plr.project_id ?? 'PLR-GLOBAL');
      const resolvedProductId = input.product_id ?? toNullableInt(plr.product_id);
      const resolvedVersionId = input.product_version_id ?? toNullableInt(plr.product_version_id);

      const suffix = shortCodeHash(`${input.idempotency_key}:${input.plr_id}:${input.metric_key}`);
      const reqTitle =
        input.title?.trim() ||
        `[复盘纠偏] 指标 ${input.metric_key} 偏差改进（PLR#${input.plr_id}）`;
      const now = new Date();

      const createdReq = await reqModel.create(
        {
          req_code: `REQ-PLR-${input.plr_id}-${suffix}`,
          parent_req_id: null,
          project_id: resolvedProjectId,
          title: reqTitle,
          description: input.gap_summary || `上市复盘指标 ${input.metric_key} 偏差纠偏改进需求`,
          req_layer: 'product',
          source: '复盘纠偏',
          priority: input.priority,
          status: '待评审',
          owner_name: actor.roleLabel,
          requester_user_id: actor.userId,
          linked_task_count: 1,
          source_system: 'native',
          external_work_item_id: null,
          external_item_type: null,
          lock_version: 1,
          createdAt: now,
          updatedAt: now,
        },
        txOpts(tx),
      );
      const reqPlain = toPlainRow(createdReq);
      const reqId = Number(reqPlain.id);

      const createdTask = await taskModel.create(
        {
          task_code: `TSK-PLR-${input.plr_id}-R1-${suffix}`,
          parent_task_id: null,
          project_id: resolvedProjectId,
          phase: '复盘纠偏',
          title: `[第1轮验证] ${reqTitle}`,
          task_type: 'review_action',
          priority: input.priority,
          status: 'todo',
          owner_role: actor.roleLabel,
          assignee_name: '',
          assignee_user_id: input.assignee_user_id,
          requirement_id: String(reqId),
          source_system: 'native',
          external_work_item_id: null,
          external_parent_work_item_id: null,
          lock_version: 1,
          createdAt: now,
          updatedAt: now,
        },
        txOpts(tx),
      );
      const taskPlain = toPlainRow(createdTask);
      const taskId = Number(taskPlain.id);

      const createdGap = await gapModel.create(
        {
          idempotency_key: input.idempotency_key,
          plr_id: input.plr_id,
          product_id: resolvedProductId,
          product_version_id: resolvedVersionId,
          metric_key: input.metric_key,
          target_value: input.target_value ?? null,
          actual_value: input.actual_value ?? null,
          gap_summary: input.gap_summary,
          requirement_id: reqId,
          verification_task_id: taskId,
          assignee_user_id: input.assignee_user_id,
          status: 'in_verification',
          verification_round: 1,
          lock_version: 1,
          created_by_user_id: actor.userId,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );

      return {
        gapAction: mapGapActionRow(createdGap),
        requirement: reqPlain,
        task: taskPlain,
        idempotentHit: false,
      };
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const existingGap = await gapModel.findOne({
        where: { idempotency_key: input.idempotency_key },
      });
      if (existingGap) {
        const bundle = await hydrateGapActionBundle(db, existingGap);
        return { ...bundle, idempotentHit: true };
      }
    }
    throw err;
  }
}

/**
 * Increments `verification_round` under CAS `lock_version` and creates a distinct re-verification
 * task (`TSK-PLR-<plr>-R<nextRound>-...`) so the Unified Inbox counts independent re-verification separately.
 */
export async function reopenPlrGapVerification(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
) {
  const parsed = ReopenGapVerificationSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '重开复盘验证参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '复盘重开验证');

  const gapModel = requireModel(db, 'rd_metric_gap_actions');
  const taskModel = requireModel(db, 'rd_ipd_tasks');
  const reqCol = db.getCollection('rd_ipd_requirements');

  return runInTx(db, async (tx) => {
    const existingRow = await gapModel.findOne({
      where: { id: input.gap_action_id },
      ...txOpts(tx),
    });
    if (!existingRow) {
      throw new ProductWorkbenchError(
        'GAP_ACTION_NOT_FOUND',
        404,
        `未找到复盘纠偏闭环记录 #${input.gap_action_id}`,
      );
    }
    const existing = mapGapActionRow(existingRow);
    if (existing.lock_version !== input.expected_lock_version) {
      throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '复盘纠偏记录已被并发修改');
    }

    const nextRound = existing.verification_round + 1;
    const assigneeUserId = input.assignee_user_id ?? existing.assignee_user_id;
    let projectId = 'PLR-GLOBAL';
    if (existing.requirement_id && reqCol?.model) {
      const reqRow = await reqCol.model.findOne({
        where: { id: existing.requirement_id },
        ...txOpts(tx),
      });
      if (reqRow) {
        projectId = toNullableString(toPlainRow(reqRow).project_id) ?? projectId;
      }
    }

    const suffix = shortCodeHash(`${existing.idempotency_key}:R${nextRound}:${Date.now()}`);
    const now = new Date();
    const newTask = await taskModel.create(
      {
        task_code: `TSK-PLR-${existing.plr_id}-R${nextRound}-${suffix}`,
        parent_task_id: null,
        project_id: projectId,
        phase: '复盘纠偏',
        title: `[第${nextRound}轮复验] 指标 ${existing.metric_key} 纠偏复验${input.reason ? `（${input.reason}）` : ''}`,
        task_type: 'review_action',
        priority: 'P1',
        status: 'todo',
        owner_role: actor.roleLabel,
        assignee_name: '',
        assignee_user_id: assigneeUserId,
        requirement_id: existing.requirement_id ? String(existing.requirement_id) : null,
        source_system: 'native',
        external_work_item_id: null,
        external_parent_work_item_id: null,
        lock_version: 1,
        createdAt: now,
        updatedAt: now,
      },
      txOpts(tx),
    );
    const taskPlain = toPlainRow(newTask);
    const nextTaskId = Number(taskPlain.id);

    const updateRes = await gapModel.update(
      {
        verification_round: nextRound,
        verification_task_id: nextTaskId,
        assignee_user_id: assigneeUserId,
        status: 'in_verification',
        lock_version: existing.lock_version + 1,
        updated_at: now,
      },
      {
        where: { id: existing.id, lock_version: input.expected_lock_version },
        ...txOpts(tx),
      },
    );
    assertCasUpdated(updateRes, `复盘纠偏 #${existing.id}`, input.expected_lock_version);

    const refreshed = await gapModel.findOne({ where: { id: existing.id }, ...txOpts(tx) });
    return {
      gapAction: mapGapActionRow(refreshed),
      task: taskPlain,
      verificationRound: nextRound,
    };
  });
}

export async function listPlrGapActions(
  db: Database,
  filter: { plr_id?: number; product_id?: number; status?: string } = {},
) {
  const model = requireModel(db, 'rd_metric_gap_actions');
  const where: Record<string, unknown> = {};
  if (filter.plr_id !== undefined) where.plr_id = filter.plr_id;
  if (filter.product_id !== undefined) where.product_id = filter.product_id;
  if (filter.status && (METRIC_GAP_ACTION_STATUSES as readonly string[]).includes(filter.status)) {
    where.status = filter.status;
  }
  const rows = await model.findAll({ where, order: [['id', 'DESC']] });
  const items = rows.map(mapGapActionRow);
  return { items, total: items.length };
}
