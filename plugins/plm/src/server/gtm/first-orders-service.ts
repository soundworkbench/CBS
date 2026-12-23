import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  GTM_FIRST_ORDER_RECORD_TYPES,
  GTM_FUNNEL_STAGES,
  GTM_ORDER_OUTCOMES,
  GTM_ORDER_SLOTS,
  GTM_WIN_LOSS_REASON_TAGS,
  SHELF_PROMOTION_NOTICE,
  SHELF_PROMOTION_THRESHOLD,
  type GtmFirstOrderListFilter,
  type GtmFirstOrderListResponse,
  type GtmFirstOrderRecord,
  type GtmFirstOrderRecordType,
  type GtmFunnelStage,
  type GtmOrderOutcome,
  type GtmOrderSlot,
  type GtmShelfPromotionGroup,
  type GtmSummaryResponse,
} from '../../shared/gtm/index';
import {
  assertCasUpdated,
  assertGtmSnapshotVersion,
  gtmValidationMessage,
  projectJsonArray,
  requireGtmModel,
  runInGtmTransaction,
  toIsoString,
  toNullableNumber,
  toNullableString,
  txOpts,
} from './db-helpers';
import {
  assertGtmCustomerSegmentLabel,
  assertNoGtmPii,
  GtmServiceError,
  sanitizeGtmResponse,
  sanitizeGtmSegmentLabel,
  sanitizeGtmString,
  toPlainRow,
  type GtmActor,
} from './guards';
import { mapLaunchPlanRow, mapValuePropRow } from './launch-value-service';
import { mapSalesKitRow } from './sales-kit-service';

const PositiveIntSchema = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

const WinLossReasonSchema = z.object({
  tag: z.enum(GTM_WIN_LOSS_REASON_TAGS),
  impact: z.enum(['positive', 'negative', 'neutral']).default('neutral'),
  detail: z.string().trim().max(400).optional(),
});

const FirstOrderUpsertSchema = z.object({
  id: PositiveIntSchema.optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  project_id: PositiveIntSchema.nullable().optional(),
  product_tree_node_id: z.string().trim().max(128).nullable().optional(),
  record_type: z.enum(GTM_FIRST_ORDER_RECORD_TYPES),
  order_slot: z.enum(GTM_ORDER_SLOTS).nullable().optional(),
  customer_segment_label: z.string().trim().min(1, '企业行业/脱敏分群标签不能为空').max(200),
  funnel_stage: z.enum(GTM_FUNNEL_STAGES),
  is_existing_customer: z.boolean().default(true),
  outcome: z.enum(GTM_ORDER_OUTCOMES).default('in_progress'),
  win_loss_reasons_json: z.array(WinLossReasonSchema).max(20).default([]),
  product_line: z.string().trim().min(1, '所属产品线不能为空').max(128),
});

function buildOrderGroupKey(productLine: string, productTreeNodeId: string | null): string {
  return productTreeNodeId ? `node:${productTreeNodeId}` : `line:${productLine.trim()}`;
}

function orderGroupKey(row: Record<string, unknown>): string {
  return buildOrderGroupKey(String(row.product_line ?? ''), toNullableString(row.product_tree_node_id));
}

export function mapFirstOrderRow(
  row: unknown,
  wonCountByGroup: Map<string, number>,
): GtmFirstOrderRecord {
  const p = toPlainRow(row);
  const productLine = String(p.product_line ?? '');
  const productTreeNodeId = toNullableString(p.product_tree_node_id);
  const liveWonCount = wonCountByGroup.get(orderGroupKey(p)) ?? 0;
  const recommended = liveWonCount >= SHELF_PROMOTION_THRESHOLD;

  return sanitizeGtmResponse({
    id: Number(p.id),
    project_id: toNullableNumber(p.project_id),
    product_tree_node_id: productTreeNodeId,
    record_type: (p.record_type ?? 'lighthouse_order') as GtmFirstOrderRecordType,
    order_slot: (toNullableString(p.order_slot) as GtmOrderSlot | null) ?? null,
    customer_segment_label: sanitizeGtmSegmentLabel(String(p.customer_segment_label ?? '')),
    funnel_stage: (p.funnel_stage ?? 'target_customer') as GtmFunnelStage,
    is_existing_customer: Boolean(p.is_existing_customer),
    outcome: (p.outcome ?? 'in_progress') as GtmOrderOutcome,
    win_loss_reasons_json: projectJsonArray(p.win_loss_reasons_json, WinLossReasonSchema),
    product_line: sanitizeGtmSegmentLabel(productLine),
    shelf_promotion_recommended: recommended,
    shelf_promotion_notice: recommended ? SHELF_PROMOTION_NOTICE : null,
    lighthouse_won_count: liveWonCount,
    lock_version: Number(p.lock_version ?? 1),
    created_by_user_id: String(p.created_by_user_id ?? ''),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
  });
}

function computeShelfPromotionStats(allRows: unknown[]): {
  wonCountByGroup: Map<string, number>;
  groups: GtmShelfPromotionGroup[];
} {
  const meta = new Map<
    string,
    { product_line: string; product_tree_node_id: string | null; count: number; firstId: number }
  >();

  for (const row of allRows) {
    const p = toPlainRow(row);
    if (p.record_type !== 'lighthouse_order' || p.outcome !== 'won') continue;
    const productLine = String(p.product_line ?? '');
    const nodeId = toNullableString(p.product_tree_node_id);
    const key = orderGroupKey(p);
    const prev = meta.get(key) ?? {
      product_line: productLine,
      product_tree_node_id: nodeId,
      count: 0,
      firstId: Number(p.id),
    };
    prev.count += 1;
    prev.firstId = Math.min(prev.firstId, Number(p.id));
    meta.set(key, prev);
  }

  const wonCountByGroup = new Map<string, number>();
  const groups: GtmShelfPromotionGroup[] = [];
  for (const [groupKey, entry] of meta.entries()) {
    wonCountByGroup.set(groupKey, entry.count);
    const recommended = entry.count >= SHELF_PROMOTION_THRESHOLD;
    const productLine = sanitizeGtmSegmentLabel(entry.product_line);
    const nodeId = entry.product_tree_node_id ? sanitizeGtmString(entry.product_tree_node_id) : null;
    const safeKey = buildOrderGroupKey(productLine, nodeId);
    groups.push({
      group_key: safeKey === groupKey ? safeKey : `redacted:${entry.firstId}`,
      product_line: productLine,
      product_tree_node_id: nodeId,
      won_lighthouse_count: entry.count,
      recommended,
      notice: recommended
        ? `${productLine}${nodeId ? ` (${nodeId})` : ''} 已达成 ${entry.count} 单样板点：${SHELF_PROMOTION_NOTICE}`
        : `已达成 ${entry.count}/${SHELF_PROMOTION_THRESHOLD} 单样板点`,
    });
  }
  groups.sort((a, b) => b.won_lighthouse_count - a.won_lighthouse_count);
  return { wonCountByGroup, groups };
}

export async function listFirstOrders(
  db: Database,
  filter: GtmFirstOrderListFilter = {},
): Promise<GtmFirstOrderListResponse> {
  const model = requireGtmModel(db, 'rd_gtm_first_orders');
  const allRows = await model.findAll({ order: [['updated_at', 'DESC'], ['id', 'DESC']] });
  const { wonCountByGroup, groups } = computeShelfPromotionStats(allRows);
  const q = filter.q?.trim().toLowerCase() ?? '';

  const mapped = allRows
    .map((r) => mapFirstOrderRow(r, wonCountByGroup))
    .filter((item) => {
      if (filter.project_id !== undefined && item.project_id !== filter.project_id) return false;
      if (filter.product_tree_node_id && item.product_tree_node_id !== filter.product_tree_node_id) {
        return false;
      }
      if (filter.record_type && item.record_type !== filter.record_type) return false;
      if (filter.funnel_stage && item.funnel_stage !== filter.funnel_stage) return false;
      if (filter.outcome && item.outcome !== filter.outcome) return false;
      if (filter.product_line && item.product_line !== filter.product_line) return false;
      if (
        filter.is_existing_customer !== undefined &&
        item.is_existing_customer !== filter.is_existing_customer
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.customer_segment_label} ${item.product_line}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  const funnelCounts: Record<GtmFunnelStage, number> = {
    target_customer: 0,
    validation_proto: 0,
    first_three_lighthouse: 0,
    scale_replication: 0,
  };
  let existingCount = 0;
  for (const item of mapped) {
    funnelCounts[item.funnel_stage] += 1;
    if (item.is_existing_customer) existingCount += 1;
  }

  return {
    items: mapped,
    total: mapped.length,
    funnel_counts: funnelCounts,
    existing_customer_ratio_pct:
      mapped.length > 0 ? Math.round((existingCount / mapped.length) * 100) : 0,
    shelf_promotion_groups: groups,
  };
}

export async function upsertFirstOrder(
  db: Database,
  rawInput: unknown,
  actor: GtmActor,
): Promise<GtmFirstOrderRecord> {
  const parsed = FirstOrderUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new GtmServiceError(
      'INVALID_FIRST_ORDER_INPUT',
      400,
      gtmValidationMessage(parsed.error.issues[0], '前三单样板点与商业复盘参数核验失败'),
    );
  }
  const input = parsed.data;
  assertGtmCustomerSegmentLabel(input.customer_segment_label);
  assertNoGtmPii(rawInput, '前三单样板点与商业复盘');

  if (input.record_type === 'win_loss_review' && input.order_slot) {
    throw new GtmServiceError(
      'INVALID_ORDER_SLOT_FOR_WIN_LOSS',
      400,
      'order_slot 仅适用于前三单样板点（lighthouse_order），Win/Loss 复盘记录须留空',
    );
  }
  const normalizedSlot = input.record_type === 'lighthouse_order' ? (input.order_slot ?? null) : null;
  const model = requireGtmModel(db, 'rd_gtm_first_orders');

  return runInGtmTransaction(db, async (tx) => {
    // Serialize writes before reading either group. PostgreSQL still allows concurrent list reads.
    if (tx && db.sequelize?.getDialect?.() === 'postgres' && typeof db.sequelize.query === 'function') {
      await db.sequelize.query('LOCK TABLE "rd_gtm_first_orders" IN SHARE ROW EXCLUSIVE MODE', txOpts(tx));
    }

    const affectedGroups = new Set([buildOrderGroupKey(input.product_line, input.product_tree_node_id ?? null)]);
    const now = new Date();
    let targetId: number;

    if (input.id !== undefined) {
      if (input.expected_lock_version === undefined) {
        throw new GtmServiceError(
          'EXPECTED_LOCK_VERSION_REQUIRED',
          400,
          '更新样板点/复盘记录必须提供 expected_lock_version 乐观锁版本号',
        );
      }
      const existingRow = await model.findOne({ where: { id: input.id }, ...txOpts(tx) });
      if (!existingRow) {
        throw new GtmServiceError('FIRST_ORDER_NOT_FOUND', 404, `未找到样板点/复盘记录 #${input.id}`);
      }
      const existing = toPlainRow(existingRow);
      assertGtmSnapshotVersion(existing, '样板点/复盘记录', input.id, input.expected_lock_version);
      affectedGroups.add(orderGroupKey(existing));
      const updateRes = await model.update(
        {
          project_id: input.project_id ?? null,
          product_tree_node_id: input.product_tree_node_id ?? null,
          record_type: input.record_type,
          order_slot: normalizedSlot,
          customer_segment_label: input.customer_segment_label,
          funnel_stage: input.funnel_stage,
          is_existing_customer: input.is_existing_customer,
          outcome: input.outcome,
          win_loss_reasons_json: input.win_loss_reasons_json,
          product_line: input.product_line,
          lock_version: input.expected_lock_version + 1,
          updated_at: now,
        },
        { where: { id: input.id, lock_version: input.expected_lock_version }, ...txOpts(tx) },
      );
      assertCasUpdated(updateRes, '样板点/复盘记录', input.id, input.expected_lock_version);
      targetId = input.id;
    } else {
      const created = await model.create(
        {
          project_id: input.project_id ?? null,
          product_tree_node_id: input.product_tree_node_id ?? null,
          record_type: input.record_type,
          order_slot: normalizedSlot,
          customer_segment_label: input.customer_segment_label,
          funnel_stage: input.funnel_stage,
          is_existing_customer: input.is_existing_customer,
          outcome: input.outcome,
          win_loss_reasons_json: input.win_loss_reasons_json,
          product_line: input.product_line,
          shelf_promotion_recommended: false,
          lock_version: 1,
          created_by_user_id: actor.userId,
          created_at: now,
          updated_at: now,
        },
        txOpts(tx),
      );
      targetId = Number(toPlainRow(created).id);
    }

    const allRows = await model.findAll(txOpts(tx));
    const { wonCountByGroup } = computeShelfPromotionStats(allRows);
    const idsByRecommendation = new Map<boolean, number[]>();
    for (const row of allRows) {
      const current = toPlainRow(row);
      const key = orderGroupKey(current);
      if (!affectedGroups.has(key)) continue;
      const recommended = (wonCountByGroup.get(key) ?? 0) >= SHELF_PROMOTION_THRESHOLD;
      if (current.shelf_promotion_recommended === recommended) continue;
      const ids = idsByRecommendation.get(recommended) ?? [];
      ids.push(Number(current.id));
      idsByRecommendation.set(recommended, ids);
    }
    for (const [recommended, ids] of idsByRecommendation) {
      await model.update(
        { shelf_promotion_recommended: recommended },
        { where: { id: ids }, silent: true, ...txOpts(tx) },
      );
    }

    const refreshed = await model.findOne({ where: { id: targetId }, ...txOpts(tx) });
    return mapFirstOrderRow(refreshed, wonCountByGroup);
  });
}

export async function getGtmSummary(
  db: Database,
  options: { canViewBusinessFinancials?: boolean } = {},
): Promise<GtmSummaryResponse> {
  const canViewFinancials = options.canViewBusinessFinancials === true;
  const [lpRows, vpRows, skRows, foRows] = await Promise.all([
    requireGtmModel(db, 'rd_gtm_launch_plans').findAll(),
    requireGtmModel(db, 'rd_gtm_value_propositions').findAll(),
    canViewFinancials ? requireGtmModel(db, 'rd_gtm_sales_kits').findAll() : Promise.resolve([]),
    canViewFinancials ? requireGtmModel(db, 'rd_gtm_first_orders').findAll() : Promise.resolve([]),
  ]);

  const launchPlans = lpRows.map(mapLaunchPlanRow);
  const valueProps = vpRows.map(mapValuePropRow);
  const salesKits = canViewFinancials ? skRows.map(mapSalesKitRow) : [];
  const { wonCountByGroup, groups } = canViewFinancials
    ? computeShelfPromotionStats(foRows)
    : { wonCountByGroup: new Map<string, number>(), groups: [] as GtmShelfPromotionGroup[] };
  const firstOrders = canViewFinancials ? foRows.map((r) => mapFirstOrderRow(r, wonCountByGroup)) : [];

  const avgReadiness =
    launchPlans.length > 0
      ? Math.round(launchPlans.reduce((s, x) => s + x.readiness_score, 0) / launchPlans.length)
      : 0;
  const existingCount = firstOrders.filter((o) => o.is_existing_customer).length;

  return sanitizeGtmResponse({
    financials_restricted: !canViewFinancials,
    launch_plans: {
      total: launchPlans.length,
      active: launchPlans.filter((x) => x.status === 'active').length,
      ready_for_ga: launchPlans.filter((x) => x.status === 'ready_for_ga').length,
      launched: launchPlans.filter((x) => x.status === 'launched').length,
      avg_readiness_score: avgReadiness,
      total_blocking_items: launchPlans.reduce((s, x) => s + x.blocking_count, 0),
    },
    value_propositions: {
      total: valueProps.length,
      verified: valueProps.filter((x) => x.status === 'verified').length,
      appeals_count: valueProps.filter((x) => x.item_type === 'appeals_profile').length,
      ffab_count: valueProps.filter((x) => x.item_type === 'ffab_card').length,
      battlecard_count: valueProps.filter((x) => x.item_type === 'battlecard').length,
    },
    sales_kits: canViewFinancials
      ? {
          total: salesKits.length,
          published: salesKits.filter((x) => x.approval_status === 'published').length,
          in_review: salesKits.filter((x) => x.approval_status === 'in_review').length,
          internal_faq_locked_count: salesKits.filter((x) => x.kit_type === 'internal_faq').length,
        }
      : {
          total: 0,
          published: 0,
          in_review: 0,
          internal_faq_locked_count: 0,
        },
    first_orders: canViewFinancials
      ? {
          total: firstOrders.length,
          lighthouse_won: firstOrders.filter(
            (x) => x.record_type === 'lighthouse_order' && x.outcome === 'won',
          ).length,
          win_loss_reviews: firstOrders.filter((x) => x.record_type === 'win_loss_review').length,
          existing_customer_ratio_pct:
            firstOrders.length > 0 ? Math.round((existingCount / firstOrders.length) * 100) : 0,
          shelf_promotion_ready_groups: groups.filter((g) => g.recommended),
        }
      : {
          total: 0,
          lighthouse_won: 0,
          win_loss_reviews: 0,
          existing_customer_ratio_pct: 0,
          shelf_promotion_ready_groups: [],
        },
  });
}
