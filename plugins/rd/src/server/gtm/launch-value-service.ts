import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  computeLaunchReadiness,
  GTM_APPEALS_DIMENSIONS,
  GTM_IPD_GATE_ANCHORS,
  GTM_LAUNCH_PLAN_STATUSES,
  GTM_LAUNCH_TIERS,
  GTM_READINESS_DOMAINS,
  GTM_READINESS_ITEM_STATUSES,
  GTM_VALUE_PROP_ITEM_TYPES,
  GTM_VALUE_PROP_STATUSES,
  type GtmIpdGateAnchor,
  type GtmLaunchPlanListFilter,
  type GtmLaunchPlanListResponse,
  type GtmLaunchPlanRecord,
  type GtmLaunchPlanStatus,
  type GtmLaunchTier,
  type GtmValuePropItemType,
  type GtmValuePropListFilter,
  type GtmValuePropListResponse,
  type GtmValuePropRecord,
  type GtmValuePropStatus,
} from '../../shared/gtm/index';
import {
  assertCasUpdated,
  gtmValidationMessage,
  projectJsonArray,
  projectJsonObject,
  requireGtmModel,
  runInGtmTransaction,
  toIsoString,
  toNullableNumber,
  toNullableString,
  txOpts,
} from './db-helpers';
import {
  assertNoGtmPii,
  GtmServiceError,
  isUniqueConstraintError,
  sanitizeGtmResponse,
  toPlainRow,
  type GtmActor,
} from './guards';

const PositiveIntSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const ReadinessCheckItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  domain: z.enum(GTM_READINESS_DOMAINS),
  title: z.string().trim().min(1).max(200),
  owner_role: z.string().trim().min(1).max(64),
  status: z.enum(GTM_READINESS_ITEM_STATUSES),
  is_blocking: z.boolean().default(false),
  evidence_note: z.string().trim().max(500).optional(),
});

const LaunchPlanUpsertSchema = z.object({
  id: PositiveIntSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  project_id: PositiveIntSchema.nullable().optional(),
  product_tree_node_id: z.string().trim().max(128).nullable().optional(),
  plan_code: z.string().trim().min(1, '上市计划编码 plan_code 不能为空').max(64),
  title: z.string().trim().min(1, '上市计划标题 title 不能为空').max(255),
  product_line: z.string().trim().min(1, '产品线 product_line 不能为空').max(128),
  launch_tier: z.enum(GTM_LAUNCH_TIERS).default('tier2_major'),
  target_ga_date: z.string().trim().max(32).nullable().optional(),
  ipd_gate_anchor: z.enum(GTM_IPD_GATE_ANCHORS).default('PDCP'),
  readiness_items_json: z.array(ReadinessCheckItemSchema).max(60).default([]),
  status: z.enum(GTM_LAUNCH_PLAN_STATUSES).optional(),
});

const LaunchPlanStatusSchema = z.object({
  id: PositiveIntSchema,
  expected_lock_version: z.coerce.number().int().min(1, '更新状态必须提供 expected_lock_version'),
  status: z.enum(GTM_LAUNCH_PLAN_STATUSES),
});

const LAUNCH_STATUS_TRANSITIONS: Record<GtmLaunchPlanStatus, readonly GtmLaunchPlanStatus[]> = {
  draft: ['active', 'archived'],
  active: ['draft', 'ready_for_ga', 'archived'],
  ready_for_ga: ['active', 'launched', 'archived'],
  launched: ['archived'],
  archived: ['draft'],
};

const AppealsScoreEntrySchema = z.object({
  reference: z.coerce.number().min(1, '$APPEALS 评分须在 1-5 之间').max(5, '$APPEALS 评分须在 1-5 之间'),
  competitor: z.coerce.number().min(1, '竞品基准分须在 1-5 之间').max(5, '竞品基准分须在 1-5 之间'),
  weight: z.coerce.number().min(0).max(100).optional(),
  note: z.string().trim().max(300).optional(),
});

const AppealsScoresSchema = z.object({
  price: AppealsScoreEntrySchema,
  availability: AppealsScoreEntrySchema,
  packaging: AppealsScoreEntrySchema,
  performance: AppealsScoreEntrySchema,
  ease_of_use: AppealsScoreEntrySchema,
  assurances: AppealsScoreEntrySchema,
  life_cycle_cost: AppealsScoreEntrySchema,
  social_acceptance: AppealsScoreEntrySchema,
});

const FfabPayloadSchema = z.object({
  feature: z.string().trim().min(1, 'FFAB Feature 特性不能为空').max(500),
  function: z.string().trim().min(1, 'FFAB Function 功能不能为空').max(500),
  advantage: z.string().trim().min(1, 'FFAB Advantage 优势不能为空').max(500),
  benefit: z.string().trim().min(1, 'FFAB Benefit 客户收益不能为空').max(500),
  proof_refs: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
});

const BattlecardPayloadSchema = z.object({
  competitor_brand: z.string().trim().min(1, '竞品品牌名称不能为空').max(120),
  competitor_claim: z.string().trim().min(1, '竞品宣称要点不能为空').max(800),
  reference_counter: z.string().trim().min(1, '基准产品反击要点不能为空').max(1000),
  evidence_refs: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
});

const ValuePropUpsertSchema = z.object({
  id: PositiveIntSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  project_id: PositiveIntSchema.nullable().optional(),
  product_tree_node_id: z.string().trim().max(128).nullable().optional(),
  item_type: z.enum(GTM_VALUE_PROP_ITEM_TYPES),
  title: z.string().trim().min(1, '卖点/竞争条目标题不能为空').max(255),
  target_segment: z.string().trim().min(1, '目标细分行业不能为空').max(160),
  appeals_scores_json: AppealsScoresSchema.nullable().optional(),
  ffab_json: FfabPayloadSchema.nullable().optional(),
  battlecard_json: BattlecardPayloadSchema.nullable().optional(),
  status: z.enum(GTM_VALUE_PROP_STATUSES).optional(),
});

const ValuePropStatusSchema = z.object({
  id: PositiveIntSchema,
  expected_lock_version: z.coerce.number().int().min(1, '更新状态必须提供 expected_lock_version'),
  status: z.enum(GTM_VALUE_PROP_STATUSES),
});

export function mapLaunchPlanRow(row: unknown): GtmLaunchPlanRecord {
  const p = toPlainRow(row);
  const items = projectJsonArray(p.readiness_items_json, ReadinessCheckItemSchema);
  const calc = computeLaunchReadiness(items);
  return sanitizeGtmResponse({
    id: Number(p.id),
    project_id: toNullableNumber(p.project_id),
    product_tree_node_id: toNullableString(p.product_tree_node_id),
    plan_code: String(p.plan_code ?? ''),
    title: String(p.title ?? ''),
    product_line: String(p.product_line ?? ''),
    launch_tier: (p.launch_tier ?? 'tier2_major') as GtmLaunchTier,
    target_ga_date: toNullableString(p.target_ga_date),
    ipd_gate_anchor: (p.ipd_gate_anchor ?? 'PDCP') as GtmIpdGateAnchor,
    readiness_items_json: items,
    readiness_score:
      typeof p.readiness_score === 'number' ? p.readiness_score : calc.readinessScore,
    blocking_count:
      typeof p.blocking_count === 'number' ? p.blocking_count : calc.blockingCount,
    status: (p.status ?? 'draft') as GtmLaunchPlanStatus,
    lock_version: Number(p.lock_version ?? 1),
    created_by_user_id: String(p.created_by_user_id ?? ''),
    updated_by_user_id: String(p.updated_by_user_id ?? ''),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  });
}

export function mapValuePropRow(row: unknown): GtmValuePropRecord {
  const p = toPlainRow(row);
  return sanitizeGtmResponse({
    id: Number(p.id),
    project_id: toNullableNumber(p.project_id),
    product_tree_node_id: toNullableString(p.product_tree_node_id),
    item_type: (p.item_type ?? 'ffab_card') as GtmValuePropItemType,
    title: String(p.title ?? ''),
    target_segment: String(p.target_segment ?? ''),
    appeals_scores_json: projectJsonObject(p.appeals_scores_json, AppealsScoresSchema),
    ffab_json: projectJsonObject(p.ffab_json, FfabPayloadSchema),
    battlecard_json: projectJsonObject(p.battlecard_json, BattlecardPayloadSchema),
    status: (p.status ?? 'draft') as GtmValuePropStatus,
    lock_version: Number(p.lock_version ?? 1),
    created_by_user_id: String(p.created_by_user_id ?? ''),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  });
}

export async function listLaunchPlans(
  db: Database,
  filter: GtmLaunchPlanListFilter = {},
): Promise<GtmLaunchPlanListResponse> {
  const model = requireGtmModel(db, 'rd_gtm_launch_plans');
  const rows = await model.findAll({ order: [['updated_at', 'DESC'], ['id', 'DESC']] });
  const q = filter.q?.trim().toLowerCase() ?? '';

  const mapped = rows.map(mapLaunchPlanRow).filter((item) => {
    if (filter.project_id !== undefined && item.project_id !== filter.project_id) return false;
    if (filter.product_tree_node_id && item.product_tree_node_id !== filter.product_tree_node_id) {
      return false;
    }
    if (filter.product_line && item.product_line !== filter.product_line) return false;
    if (filter.launch_tier && item.launch_tier !== filter.launch_tier) return false;
    if (filter.ipd_gate_anchor && item.ipd_gate_anchor !== filter.ipd_gate_anchor) return false;
    if (filter.status && item.status !== filter.status) return false;
    if (q) {
      const hay = `${item.plan_code} ${item.title} ${item.product_line}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const avgScore =
    mapped.length > 0
      ? Math.round(mapped.reduce((acc, r) => acc + r.readiness_score, 0) / mapped.length)
      : 0;
  const totalBlocking = mapped.reduce((acc, r) => acc + r.blocking_count, 0);

  return {
    items: mapped,
    total: mapped.length,
    avg_readiness_score: avgScore,
    total_blocking_count: totalBlocking,
  };
}

export async function upsertLaunchPlan(
  db: Database,
  rawInput: unknown,
  actor: GtmActor,
): Promise<GtmLaunchPlanRecord> {
  const parsed = LaunchPlanUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_LAUNCH_PLAN_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '上市计划参数核验失败'),
    );
  }
  const input = parsed.data;
  assertNoGtmPii(rawInput, '上市计划与就绪');

  const calc = computeLaunchReadiness(input.readiness_items_json);
  const model = requireGtmModel(db, 'rd_gtm_launch_plans');

  try {
    return await runInGtmTransaction(db, async (tx) => {
      const now = new Date();
      if (input.id !== undefined) {
        if (input.expected_lock_version === undefined) {
          throw new GtmServiceError(
            'EXPECTED_LOCK_VERSION_REQUIRED',
            400,
            '更新上市计划必须提供 expected_lock_version 乐观锁版本号',
          );
        }
        const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
        if (!existingRow) {
          throw new GtmServiceError('LAUNCH_PLAN_NOT_FOUND', 404, `未找到上市计划 #${input.id}`);
        }
        const existing = mapLaunchPlanRow(existingRow);
        const nextStatus = input.status ?? existing.status;
        if ((nextStatus === 'ready_for_ga' || nextStatus === 'launched') && calc.blockingCount > 0) {
          throw new GtmServiceError(
            'LAUNCH_BLOCKING_ITEMS_UNRESOLVED',
            400,
            `当前仍存在 ${calc.blockingCount} 项未关闭阻塞项，禁止进入「GA 就绪 / 已上市」状态`,
            { blocking_count: calc.blockingCount },
          );
        }

        const updateRes = await model.update(
          {
            project_id: input.project_id ?? null,
            product_tree_node_id: input.product_tree_node_id ?? null,
            plan_code: input.plan_code,
            title: input.title,
            product_line: input.product_line,
            launch_tier: input.launch_tier,
            target_ga_date: input.target_ga_date ?? null,
            ipd_gate_anchor: input.ipd_gate_anchor,
            readiness_items_json: input.readiness_items_json,
            readiness_score: calc.readinessScore,
            blocking_count: calc.blockingCount,
            status: nextStatus,
            lock_version: input.expected_lock_version + 1,
            updated_by_user_id: actor.userId,
            updated_at: now,
          },
          {
            where: { id: input.id, lock_version: input.expected_lock_version },
            ...txOpts(tx),
          },
        );
        assertCasUpdated(updateRes, '上市计划', input.id, input.expected_lock_version);
        const refreshed = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
        return mapLaunchPlanRow(refreshed);
      }

      const duplicate = await model.findOne({ where: { plan_code: input.plan_code }, ...txOpts(tx) });
      if (duplicate) {
        throw new GtmServiceError(
          'DUPLICATE_PLAN_CODE',
          409,
          '上市计划编码已存在，请使用唯一编码',
        );
      }
      const createStatus = input.status ?? 'draft';
      if ((createStatus === 'ready_for_ga' || createStatus === 'launched') && calc.blockingCount > 0) {
        throw new GtmServiceError(
          'LAUNCH_BLOCKING_ITEMS_UNRESOLVED',
          400,
          `存在 ${calc.blockingCount} 项未关闭阻塞项，禁止直接创建为 GA 就绪/已上市状态`,
        );
      }

      const created = await model.create(
        {
          project_id: input.project_id ?? null,
          product_tree_node_id: input.product_tree_node_id ?? null,
          plan_code: input.plan_code,
          title: input.title,
          product_line: input.product_line,
          launch_tier: input.launch_tier,
          target_ga_date: input.target_ga_date ?? null,
          ipd_gate_anchor: input.ipd_gate_anchor,
          readiness_items_json: input.readiness_items_json,
          readiness_score: calc.readinessScore,
          blocking_count: calc.blockingCount,
          status: createStatus,
          lock_version: 1,
          created_by_user_id: actor.userId,
          updated_by_user_id: actor.userId,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );
      return mapLaunchPlanRow(created);
    });
  } catch (err) {
    if (err instanceof GtmServiceError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new GtmServiceError('DUPLICATE_PLAN_CODE', 409, '上市计划编码已存在');
    }
    throw err;
  }
}

export async function updateLaunchPlanStatus(
  db: Database,
  rawInput: unknown,
  actor: GtmActor,
): Promise<GtmLaunchPlanRecord> {
  const parsed = LaunchPlanStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_LAUNCH_STATUS_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '上市计划状态变更参数无效'),
    );
  }
  const { id, expected_lock_version, status: targetStatus } = parsed.data;
  const model = requireGtmModel(db, 'rd_gtm_launch_plans');

  return runInGtmTransaction(db, async (tx) => {
    const existingRow = await model.findOne({ where: { id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new GtmServiceError('LAUNCH_PLAN_NOT_FOUND', 404, `未找到上市计划 #${id}`);
    }
    const existing = mapLaunchPlanRow(existingRow);
    const allowedNext = LAUNCH_STATUS_TRANSITIONS[existing.status] ?? [];
    if (!allowedNext.includes(targetStatus)) {
      throw new GtmServiceError(
        'INVALID_STATUS_TRANSITION',
        400,
        `上市计划状态不允许从 ${existing.status} 直接切换至 ${targetStatus}`,
        { from: existing.status, to: targetStatus },
      );
    }

    if ((targetStatus === 'ready_for_ga' || targetStatus === 'launched') && existing.blocking_count > 0) {
      throw new GtmServiceError(
        'LAUNCH_BLOCKING_ITEMS_UNRESOLVED',
        400,
        `当前仍存在 ${existing.blocking_count} 项未关闭阻塞项，禁止进入「${targetStatus}」状态`,
        { blocking_count: existing.blocking_count },
      );
    }

    const updateRes = await model.update(
      {
        status: targetStatus,
        lock_version: expected_lock_version + 1,
        updated_by_user_id: actor.userId,
        updated_at: new Date(),
      },
      { where: { id, lock_version: expected_lock_version }, ...txOpts(tx) },
    );
    assertCasUpdated(updateRes, '上市计划', id, expected_lock_version);
    const refreshed = await model.findOne({ where: { id }, ...txOpts(tx) });
    return mapLaunchPlanRow(refreshed);
  });
}

export async function listValuePropositions(
  db: Database,
  filter: GtmValuePropListFilter = {},
): Promise<GtmValuePropListResponse> {
  const model = requireGtmModel(db, 'rd_gtm_value_propositions');
  const rows = await model.findAll({ order: [['updated_at', 'DESC'], ['id', 'DESC']] });
  const q = filter.q?.trim().toLowerCase() ?? '';

  const mapped = rows.map(mapValuePropRow).filter((item) => {
    if (filter.project_id !== undefined && item.project_id !== filter.project_id) return false;
    if (filter.product_tree_node_id && item.product_tree_node_id !== filter.product_tree_node_id) {
      return false;
    }
    if (filter.item_type && item.item_type !== filter.item_type) return false;
    if (filter.status && item.status !== filter.status) return false;
    if (filter.target_segment && item.target_segment !== filter.target_segment) return false;
    if (q) {
      const hay = `${item.title} ${item.target_segment} ${item.battlecard_json?.competitor_brand ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return { items: mapped, total: mapped.length };
}

export async function upsertValueProposition(
  db: Database,
  rawInput: unknown,
  actor: GtmActor,
): Promise<GtmValuePropRecord> {
  const parsed = ValuePropUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_VALUE_PROP_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '卖点与竞争条目参数核验失败'),
    );
  }
  const input = parsed.data;
  assertNoGtmPii(rawInput, '卖点与竞争工作台');

  if (input.item_type === 'appeals_profile') {
    if (!input.appeals_scores_json) {
      throw new GtmServiceError(
        'APPEALS_SCORES_REQUIRED',
        400,
        '$APPEALS 条目必须提供完整的 8 维评分（1-5 分）与竞品基准分',
        { dimensions: [...GTM_APPEALS_DIMENSIONS] },
      );
    }
  } else if (input.item_type === 'ffab_card' && !input.ffab_json) {
    throw new GtmServiceError('FFAB_PAYLOAD_REQUIRED', 400, 'FFAB 卖点卡必须提供完整 Feature/Function/Advantage/Benefit 内容');
  } else if (input.item_type === 'battlecard' && !input.battlecard_json) {
    throw new GtmServiceError('BATTLECARD_PAYLOAD_REQUIRED', 400, '竞品攻防卡必须提供竞品品牌、竞品宣称与基准产品反击要点');
  }

  const model = requireGtmModel(db, 'rd_gtm_value_propositions');

  return runInGtmTransaction(db, async (tx) => {
    const now = new Date();
    if (input.id !== undefined) {
      if (input.expected_lock_version === undefined) {
        throw new GtmServiceError(
          'EXPECTED_LOCK_VERSION_REQUIRED',
          400,
          '更新卖点与竞争条目必须提供 expected_lock_version',
        );
      }
      const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
      if (!existingRow) {
        throw new GtmServiceError('VALUE_PROP_NOT_FOUND', 404, `未找到卖点与竞争条目 #${input.id}`);
      }
      const existing = mapValuePropRow(existingRow);

      const updateRes = await model.update(
        {
          project_id: input.project_id ?? null,
          product_tree_node_id: input.product_tree_node_id ?? null,
          item_type: input.item_type,
          title: input.title,
          target_segment: input.target_segment,
          appeals_scores_json: input.item_type === 'appeals_profile' ? input.appeals_scores_json : null,
          ffab_json: input.item_type === 'ffab_card' ? input.ffab_json : null,
          battlecard_json: input.item_type === 'battlecard' ? input.battlecard_json : null,
          status: input.status ?? existing.status,
          lock_version: input.expected_lock_version + 1,
          updated_at: now,
        },
        { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
      );
      assertCasUpdated(updateRes, '卖点与竞争条目', input.id, input.expected_lock_version);
      const refreshed = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
      return mapValuePropRow(refreshed);
    }

    const created = await model.create(
      {
        project_id: input.project_id ?? null,
        product_tree_node_id: input.product_tree_node_id ?? null,
        item_type: input.item_type,
        title: input.title,
        target_segment: input.target_segment,
        appeals_scores_json: input.item_type === 'appeals_profile' ? input.appeals_scores_json : null,
        ffab_json: input.item_type === 'ffab_card' ? input.ffab_json : null,
        battlecard_json: input.item_type === 'battlecard' ? input.battlecard_json : null,
        status: input.status ?? 'draft',
        lock_version: 1,
        created_by_user_id: actor.userId,
        created_at: now,
        updated_at: now,
      },
      txOpts(tx),
    );
    return mapValuePropRow(created);
  });
}

export async function updateValuePropositionStatus(
  db: Database,
  rawInput: unknown,
  _actor: GtmActor,
): Promise<GtmValuePropRecord> {
  const parsed = ValuePropStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_VALUE_PROP_STATUS_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '卖点状态变更参数无效'),
    );
  }
  const { id, expected_lock_version, status } = parsed.data;
  const model = requireGtmModel(db, 'rd_gtm_value_propositions');

  return runInGtmTransaction(db, async (tx) => {
    const existingRow = await model.findOne({ where: { id }, ...txOpts(tx) });
    if (!existingRow) {
      throw new GtmServiceError('VALUE_PROP_NOT_FOUND', 404, `未找到卖点与竞争条目 #${id}`);
    }
    const updateRes = await model.update(
      { status, lock_version: expected_lock_version + 1, updated_at: new Date() },
      { where: { id, lock_version: expected_lock_version }, ...txOpts(tx) },
    );
    assertCasUpdated(updateRes, '卖点与竞争条目', id, expected_lock_version);
    const refreshed = await model.findOne({ where: { id }, ...txOpts(tx) });
    return mapValuePropRow(refreshed);
  });
}
