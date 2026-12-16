import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  DATA_GAP_DOMAINS,
  DATA_GAP_STATUSES,
  type DataGapDomain,
  type DataGapStatus,
  type RdDataGapRegistryItem,
} from '../../shared/product-workbench/types';
import { getGtmSummary } from '../gtm/first-orders-service';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertCasUpdated,
  assertNoPii,
  extractSqlRows,
  ProductWorkbenchError,
  requireModel,
  runInTx,
  toIso,
  toNullableNumber,
  toNullableString,
  toPlainRow,
  txOpts,
  type ProductWorkbenchActor,
} from './errors';
import { readAuthoritativePlanningOntology } from './planning-ontology-reader';

interface DefaultDataGapSpec {
  metric_key: string;
  metric_label: string;
  domain: DataGapDomain;
  is_financial: boolean;
  sourceSystem: string;
  sourceField: string;
  definition: string;
  ownerRole: string;
  defaultStatus: DataGapStatus;
  gapDescription: string;
  integrationPlanStatus: string;
  probeTable: string | null;
}

/**
 * Neutral default catalog covering key Product Workbench commercial, planning,
 * engineering, and quality metrics. Zero hardcoded figures or tenant names.
 */
export const DEFAULT_DATA_GAP_CATALOG: readonly DefaultDataGapSpec[] = [
  {
    metric_key: 'sku_net_revenue',
    metric_label: '单品净营收（SKU 级）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'ERP / 财务核算系统',
    sourceField: 'rd_post_launch_reviews.actual_net_revenue_k',
    definition: '上市后实际扣除退换货与折让后的净营收（千元）',
    ownerRole: '财务经营分析',
    defaultStatus: 'not_connected',
    gapDescription: '需对接财务实绩按 SKU 口径归集，未接入时保持 NULL',
    integrationPlanStatus: 'in_design',
    probeTable: 'rd_post_launch_reviews',
  },
  {
    metric_key: 'sku_gross_margin',
    metric_label: '单品实际毛利率（SKU 级）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'ERP / 成本核算系统',
    sourceField: 'rd_post_launch_reviews.actual_gross_margin_pct',
    definition: '单品净营收扣除实际销售成本后的毛利率百分比',
    ownerRole: '财务经营分析',
    defaultStatus: 'not_connected',
    gapDescription: '需与实际 BOM 制造成本及净营收同步核算',
    integrationPlanStatus: 'in_design',
    probeTable: 'rd_post_launch_reviews',
  },
  {
    metric_key: 'product_rd_investment',
    metric_label: '产品累计研发投入',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: '财务项目核算 / 工时系统',
    sourceField: 'rd_post_launch_reviews.actual_rd_investment_k',
    definition: '归集至产品的资本化与费用化研发总投入（千元）',
    ownerRole: 'PMO / 财务经营',
    defaultStatus: 'not_connected',
    gapDescription: '依赖研发项目显式绑定及项目级费用归集',
    integrationPlanStatus: 'planned',
    probeTable: 'rd_business_cases',
  },
  {
    metric_key: 'subscription_conversion_arr',
    metric_label: '订阅转化率与 ARR',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: '订阅计费平台',
    sourceField: 'rd_post_launch_reviews.actual_arr_k',
    definition: '激活设备转化为付费订阅的比率与年度经常性收入',
    ownerRole: '商业增长运营',
    defaultStatus: 'not_connected',
    gapDescription: '订阅平台与激活设备台账尚未自动回流',
    integrationPlanStatus: 'planned',
    probeTable: 'rd_post_launch_reviews',
  },
  {
    metric_key: 'pro_device_lead_attribution',
    metric_label: '专业设备导流归因（非叠加）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'CRM 商机线索系统',
    sourceField: 'rd_product_lead_attributions.attributed_booked_rev_k',
    definition: '入门/消费级产品向专业设备导流的辅助归因金额，不计入总营收',
    ownerRole: '营销与销售运营',
    defaultStatus: 'pending_verify',
    gapDescription: '需核验 CRM 跨品线归因规则，严格与直接净营收分列',
    integrationPlanStatus: 'in_progress',
    probeTable: 'rd_product_lead_attributions',
  },
  {
    metric_key: 'product_project_explicit_links',
    metric_label: '产品-研发项目显式绑定覆盖率',
    domain: 'planning',
    is_financial: false,
    sourceSystem: '研发工作台 (rd_product_project_links)',
    sourceField: 'rd_product_project_links.project_work_item_id',
    definition: '已通过显式 N:M 桥表绑定产品的在研项目占比（严禁按名称猜测）',
    ownerRole: 'PMO / 产品经理',
    defaultStatus: 'not_connected',
    gapDescription: '历史项目需由 PMO 完成显式归属维护',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_product_project_links',
  },
  {
    metric_key: 'post_launch_90d_actuals',
    metric_label: '上市 90 天实绩复盘覆盖率',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: '研发工作台 (rd_post_launch_reviews)',
    sourceField: 'rd_post_launch_reviews.data_completeness_status',
    definition: '已上市产品按 90 天窗口录入实绩复盘的覆盖情况',
    ownerRole: '产品经理 / 财务经营',
    defaultStatus: 'not_connected',
    gapDescription: '上市 90 天实绩字段为空时标记未接入，禁止折算为 0',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_post_launch_reviews',
  },
  {
    metric_key: 'timesheet_effort',
    metric_label: '研发工时投入明细',
    domain: 'engineering',
    is_financial: false,
    sourceSystem: '研发工作台 (rd_ipd_timesheets)',
    sourceField: 'rd_ipd_timesheets.hours',
    definition: '按研发项目与任务汇总的工程人力工时',
    ownerRole: '研发效能 PMO',
    defaultStatus: 'not_connected',
    gapDescription: '需提升日常工时填报率以支持人效归集',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_ipd_timesheets',
  },
  {
    metric_key: 'plm_bom_cost_targets',
    metric_label: 'PLM BOM 工程目标参考成本',
    domain: 'engineering',
    is_financial: false,
    sourceSystem: '研发工作台 PLM',
    sourceField: 'rd_plm_bom_cost_targets.target_cost',
    definition: '面向工程降本的脱敏目标成本基线（不含采购底价）',
    ownerRole: 'PLM 管理员',
    defaultStatus: 'not_connected',
    gapDescription: '需为关键在研机型维护 BOM 工程目标成本基线',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_plm_bom_cost_targets',
  },
  {
    metric_key: 'rma_quality_feedbacks',
    metric_label: '售后 RMA 质量反馈闭环',
    domain: 'quality',
    is_financial: false,
    sourceSystem: '质量与售后系统 (rd_rma_feedbacks)',
    sourceField: 'rd_rma_feedbacks.severity',
    definition: '上市产品售后退返修与客诉质量闭环数据',
    ownerRole: '质量工程经理',
    defaultStatus: 'not_connected',
    gapDescription: '需持续录入或同步售后 RMA 缺陷记录',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_rma_feedbacks',
  },
];

const SAFE_TABLE_IDENT_RE = /^[a-z][a-z0-9_]{0,62}$/;

const DataGapUpsertSchema = z.object({
  metric_key: z.string().trim().min(1).max(128),
  metric_label: z.string().trim().min(1).max(160),
  domain: z.enum(DATA_GAP_DOMAINS).default('commercial'),
  is_financial: z.boolean().default(false),
  sourceSystem: z.string().trim().max(128).default(''),
  sourceField: z.string().trim().max(255).default(''),
  definition: z.string().trim().max(2000).default(''),
  ownerRole: z.string().trim().max(128).default(''),
  status: z.enum(DATA_GAP_STATUSES).default('not_connected'),
  gapDescription: z.string().trim().max(2000).default(''),
  integrationPlanStatus: z.string().trim().max(64).default('planned'),
  probeTable: z.string().trim().max(128).nullable().optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
});

async function probeTableRowCount(db: Database, tableName: string | null): Promise<number | null> {
  if (!tableName || !SAFE_TABLE_IDENT_RE.test(tableName)) return null;

  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const reg = await db.sequelize.query('SELECT to_regclass($1) AS rel', { bind: [tableName] });
      const regRows = extractSqlRows(reg);
      if (!regRows[0]?.rel) return 0;
      const cnt = await db.sequelize.query(`SELECT COUNT(*)::int AS cnt FROM "${tableName}"`);
      const cntRows = extractSqlRows(cnt);
      return Number(cntRows[0]?.cnt ?? 0);
    } catch {
      return null;
    }
  }

  const col = db.getCollection(tableName);
  if (col?.model && typeof col.model.findAll === 'function') {
    try {
      const rows = await col.model.findAll();
      return Array.isArray(rows) ? rows.length : 0;
    } catch {
      return null;
    }
  }
  return null;
}

async function probeTableRowCountsBatch(
  db: Database,
  tableNames: readonly string[],
): Promise<Map<string, number | null>> {
  const counts = new Map<string, number | null>();
  const validTables = Array.from(
    new Set(tableNames.filter((t) => Boolean(t) && SAFE_TABLE_IDENT_RE.test(t))),
  );
  if (validTables.length === 0) return counts;

  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      // Single round-trip to check existence of all candidate probe tables at once
      const reg = await db.sequelize.query(
        'SELECT t AS tbl, to_regclass(t) AS rel FROM unnest($1::text[]) AS t',
        { bind: [validTables] },
      );
      const regRows = extractSqlRows(reg);
      const existingTables: string[] = [];
      for (const r of regRows) {
        const tbl = String(r.tbl ?? '');
        if (!tbl) continue;
        if (r.rel) {
          existingTables.push(tbl);
        } else {
          counts.set(tbl, 0);
        }
      }
      if (existingTables.length > 0) {
        // Single UNION ALL query across all existing tables (identifiers strictly validated by SAFE_TABLE_IDENT_RE)
        const unionSql = existingTables
          .map((tbl) => `SELECT '${tbl}'::text AS tbl, COUNT(*)::int AS cnt FROM "${tbl}"`)
          .join(' UNION ALL ');
        const cntRes = await db.sequelize.query(unionSql);
        for (const r of extractSqlRows(cntRes)) {
          counts.set(String(r.tbl), Number(r.cnt ?? 0));
        }
      }
      return counts;
    } catch {
      // Fall through to parallel per-table fallback
    }
  }

  const entries = await Promise.all(
    validTables.map(async (table) => [table, await probeTableRowCount(db, table)] as const),
  );
  for (const [table, count] of entries) {
    counts.set(table, count);
  }
  return counts;
}

function sanitizeGapDescriptionForRole(text: string, isFinancial: boolean, canViewFinancials: boolean): string {
  if (!isFinancial || canViewFinancials) return text;
  // Strip any monetary numbers/percentages from financial gap descriptions when viewed by engineering roles
  return text.replace(/(?:¥|\$|CNY|RMB|USD)?\s*\d+(?:[.,]\d+)?\s*(?:万元|千元|元|%|k\b|K\b|M\b)/g, '[受限指标]');
}

export async function listDataGapRegistry(
  db: Database,
  actor: ProductWorkbenchActor,
  filter: { domain?: string; status?: string } = {},
) {
  const col = db.getCollection('rd_data_gap_registry');
  const overrideRows = col?.model?.findAll ? await col.model.findAll({ order: [['id', 'ASC']] }) : [];
  const overridesByKey = new Map<string, Record<string, any>>();
  for (const r of overrideRows) {
    const p = toPlainRow(r);
    if (p.metric_key) overridesByKey.set(String(p.metric_key), p);
  }

  const mergedKeys = new Set<string>([
    ...DEFAULT_DATA_GAP_CATALOG.map((d) => d.metric_key),
    ...overridesByKey.keys(),
  ]);

  // Collect all unique probe tables and count them in one batch (2 PG queries total instead of N+1)
  const uniqueProbeTables = new Set<string>();
  for (const key of mergedKeys) {
    const base = DEFAULT_DATA_GAP_CATALOG.find((d) => d.metric_key === key);
    const ov = overridesByKey.get(key);
    const probeTable = toNullableString(ov?.probe_table ?? base?.probeTable);
    if (probeTable) uniqueProbeTables.add(probeTable);
  }
  const probeCache = await probeTableRowCountsBatch(db, Array.from(uniqueProbeTables));

  const items: RdDataGapRegistryItem[] = [];
  for (const key of mergedKeys) {
    const base = DEFAULT_DATA_GAP_CATALOG.find((d) => d.metric_key === key);
    const ov = overridesByKey.get(key);

    const probeTable = toNullableString(ov?.probe_table ?? base?.probeTable);
    const probedRowCount = probeTable ? (probeCache.get(probeTable) ?? null) : null;
    const isFinancial = Boolean(ov?.is_financial ?? base?.is_financial ?? false);

    // Dynamic status probing: if governed override explicitly sets status use it;
    // otherwise mark 'connected' when live probed rows > 0, else defaultStatus ('not_connected' / 'pending_verify')
    let resolvedStatus: DataGapStatus;
    if (ov?.status && (DATA_GAP_STATUSES as readonly string[]).includes(String(ov.status))) {
      resolvedStatus = String(ov.status) as DataGapStatus;
    } else if (probedRowCount !== null && probedRowCount > 0) {
      resolvedStatus = 'connected';
    } else {
      resolvedStatus = base?.defaultStatus ?? 'not_connected';
    }

    const rawGapDesc = String(ov?.gap_description ?? base?.gapDescription ?? '');
    const rawDef = String(ov?.definition ?? base?.definition ?? '');

    const entry: RdDataGapRegistryItem = {
      id: ov ? Number(ov.id) : null,
      metric_key: key,
      metric_label: String(ov?.metric_label ?? base?.metric_label ?? key),
      domain: ((ov?.domain ?? base?.domain ?? 'commercial') as DataGapDomain),
      is_financial: isFinancial,
      sourceSystem: String(ov?.source_system ?? base?.sourceSystem ?? ''),
      sourceField: String(ov?.source_field ?? base?.sourceField ?? ''),
      definition: sanitizeGapDescriptionForRole(rawDef, isFinancial, actor.canViewBusinessFinancials),
      ownerRole: String(ov?.owner_role ?? base?.ownerRole ?? ''),
      status: resolvedStatus,
      gapDescription: sanitizeGapDescriptionForRole(
        rawGapDesc,
        isFinancial,
        actor.canViewBusinessFinancials,
      ),
      integrationPlanStatus: String(
        ov?.integration_plan_status ?? base?.integrationPlanStatus ?? 'planned',
      ),
      probeTable,
      probedRowCount: isFinancial && !actor.canViewBusinessFinancials ? null : probedRowCount,
      lock_version: ov ? Number(ov.lock_version ?? 1) : 1,
      updated_at: ov ? toIso(ov.updated_at ?? ov.updatedAt) : null,
    };

    if (filter.domain && entry.domain !== filter.domain) continue;
    if (filter.status && entry.status !== filter.status) continue;
    items.push(entry);
  }

  return {
    items,
    total: items.length,
    summary: {
      connected: items.filter((i) => i.status === 'connected').length,
      pending_verify: items.filter((i) => i.status === 'pending_verify').length,
      not_connected: items.filter((i) => i.status === 'not_connected').length,
    },
    financialsRestricted: !actor.canViewBusinessFinancials,
  };
}

export async function upsertDataGapRegistry(
  db: Database,
  rawInput: unknown,
  actor: ProductWorkbenchActor,
): Promise<RdDataGapRegistryItem> {
  const parsed = DataGapUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ProductWorkbenchError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '数据缺口台账参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertNoPii(input, '数据缺口台账');

  const model = requireModel(db, 'rd_data_gap_registry');
  const saved = await runInTx(db, async (tx) => {
    const existingRow = await model.findOne({
      where: { metric_key: input.metric_key },
      ...txOpts(tx),
    });
    const now = new Date();
    if (existingRow) {
      const existing = toPlainRow(existingRow);
      const currentVer = Number(existing.lock_version ?? 1);
      if (input.expected_lock_version !== undefined && input.expected_lock_version !== currentVer) {
        throw new ProductWorkbenchError('OPTIMISTIC_LOCK_CONFLICT', 409, '数据缺口台账已被并发修改');
      }
      const updateRes = await model.update(
        {
          metric_label: input.metric_label,
          domain: input.domain,
          is_financial: input.is_financial,
          source_system: input.sourceSystem,
          source_field: input.sourceField,
          definition: input.definition,
          owner_role: input.ownerRole,
          status: input.status,
          gap_description: input.gapDescription,
          integration_plan_status: input.integrationPlanStatus,
          probe_table: toNullableString(input.probeTable),
          lock_version: currentVer + 1,
          updated_by_user_id: actor.userId,
          updated_at: now,
        },
        { where: { id: existing.id, lock_version: currentVer }, ...txOpts(tx) },
      );
      assertCasUpdated(updateRes, `数据缺口 ${input.metric_key}`, currentVer);
      return model.findOne({ where: { id: existing.id }, ...txOpts(tx) });
    }

    return model.create(
      {
        metric_key: input.metric_key,
        metric_label: input.metric_label,
        domain: input.domain,
        is_financial: input.is_financial,
        source_system: input.sourceSystem,
        source_field: input.sourceField,
        definition: input.definition,
        owner_role: input.ownerRole,
        status: input.status,
        gap_description: input.gapDescription,
        integration_plan_status: input.integrationPlanStatus,
        probe_table: toNullableString(input.probeTable),
        lock_version: 1,
        updated_by_user_id: actor.userId,
        created_at: now,
        updated_at: now,
      },
      txOpts(tx),
    );
  });

  const p = toPlainRow(saved);
  const probeTable = toNullableString(p.probe_table);
  const probedRowCount = await probeTableRowCount(db, probeTable);
  return {
    id: Number(p.id),
    metric_key: String(p.metric_key),
    metric_label: String(p.metric_label),
    domain: String(p.domain) as DataGapDomain,
    is_financial: Boolean(p.is_financial),
    sourceSystem: String(p.source_system ?? ''),
    sourceField: String(p.source_field ?? ''),
    definition: String(p.definition ?? ''),
    ownerRole: String(p.owner_role ?? ''),
    status: String(p.status) as DataGapStatus,
    gapDescription: String(p.gap_description ?? ''),
    integrationPlanStatus: String(p.integration_plan_status ?? ''),
    probeTable,
    probedRowCount: Boolean(p.is_financial) && !actor.canViewBusinessFinancials ? null : probedRowCount,
    lock_version: Number(p.lock_version ?? 1),
    updated_at: toIso(p.updated_at ?? p.updatedAt),
  };
}

// ==================== Executive / Dual-Mode Summaries ====================

async function safeFindAll(db: Database, collectionName: string): Promise<Record<string, any>[]> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const rows = await col.model.findAll();
    return Array.isArray(rows) ? rows.map(toPlainRow) : [];
  } catch {
    return [];
  }
}

async function safeFindAllLean(
  db: Database,
  collectionName: string,
  attributes: readonly string[],
): Promise<Record<string, any>[]> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const rows = await col.model.findAll({ attributes: [...attributes], raw: true });
    return Array.isArray(rows) ? rows.map(toPlainRow) : [];
  } catch {
    return safeFindAll(db, collectionName);
  }
}

/**
 * Dual-mode Business Overview Summary (`rdWorkbench:bizOverviewSummary`):
 * - For `RD_FINANCIAL_VIEW_ROLES` (`canViewBusinessFinancials === true`):
 *   returns full executive summary, line-level actuals, and 90-day PLR actuals with
 *   STRICT ZERO-DOUBLE-COUNTING (`directProductRevenueK` and `proLeadAssistRevenueK`
 *   returned separately; `proLeadAssistRevenueK` is NEVER summed into `portfolioNetRevenueK`,
 *   and `rd_commercial_simulations` are NEVER aggregated into actual KPIs!).
 * - For engineering roles (`canViewBusinessFinancials === false`):
 *   returns strictly stripped non-financial delivery/product/quality summary with
 *   `financialsRestricted: true` and ZERO monetary/margin/PLR/line-financial fields!
 */
export async function getBizOverviewSummary(
  db: Database,
  actor: ProductWorkbenchActor,
) {
  const [products, projects, links, issues, rmaRows, external, plrRows, leadAttrRows] = await Promise.all([
    safeFindAllLean(db, 'rd_products', ['product_code', 'lifecycle_kind']),
    safeFindAllLean(db, 'rd_projects', ['id', 'work_item_id', 'is_test']),
    safeFindAllLean(db, 'rd_product_project_links', ['project_work_item_id']),
    safeFindAllLean(db, 'rd_ipd_issues', ['status']),
    safeFindAllLean(db, 'rd_rma_feedbacks', ['id']),
    readAuthoritativePlanningOntology(db, {
      canViewBusinessFinancials: actor.canViewBusinessFinancials,
    }),
    // Financial tables are ONLY queried when strictly authorized (`canViewBusinessFinancials === true`)
    actor.canViewBusinessFinancials
      ? safeFindAllLean(db, 'rd_post_launch_reviews', [
          'record_mode',
          'actual_net_revenue_k',
          'actual_gross_margin_pct',
          'data_completeness_status',
        ])
      : Promise.resolve([]),
    actor.canViewBusinessFinancials
      ? safeFindAllLean(db, 'rd_product_lead_attributions', ['attributed_booked_rev_k'])
      : Promise.resolve([]),
  ]);

  const activeProjects = projects.filter((p) => p.is_test !== true);
  const linkedProjectIds = new Set(links.map((l) => String(l.project_work_item_id ?? '')).filter(Boolean));
  const openIssuesCount = issues.filter(
    (i) => !['closed', 'resolved', 'cancelled', '已闭环', '已关闭'].includes(String(i.status ?? '').toLowerCase()),
  ).length;

  // Merge read-through authoritative models + local rd_products cards by product_code (same deduplication as listProductCatalog)
  const mergedLifecycleByCode = new Map<string, string>();
  for (const ext of external.products) {
    mergedLifecycleByCode.set(ext.productCode, ext.lifecycleKind);
  }
  for (const p of products) {
    const code = toNullableString(p.product_code);
    if (code) {
      mergedLifecycleByCode.set(code, String(p.lifecycle_kind ?? 'candidate'));
    }
  }
  const mergedKinds = Array.from(mergedLifecycleByCode.values());

  const nonFinancialSummary = {
    financialsRestricted: !actor.canViewBusinessFinancials,
    productPortfolio: {
      governedProductsTotal: mergedKinds.length,
      formalCount: mergedKinds.filter((k) => k === 'formal').length,
      candidateCount: mergedKinds.filter((k) => k === 'candidate').length,
      governedCardsCount: products.length,
      authoritativeLinesCount: external.lines.length,
      authoritativeModelsCount: external.products.length,
    },
    deliveryHealth: {
      activeProjectsTotal: activeProjects.length,
      explicitlyLinkedProjects: activeProjects.filter((p) =>
        linkedProjectIds.has(String(p.work_item_id ?? p.id ?? '')),
      ).length,
      unlinkedProjects: activeProjects.filter(
        (p) => !linkedProjectIds.has(String(p.work_item_id ?? p.id ?? '')),
      ).length,
    },
    qualityHealth: {
      openIpdIssues: openIssuesCount,
      rmaFeedbacksCount: rmaRows.length,
    },
  };

  if (!actor.canViewBusinessFinancials) {
    // Strictly stripped non-financial payload — ZERO financial keys anywhere!
    return nonFinancialSummary;
  }

  // Strictly actuals only (`record_mode = 'actual'`); simulations NEVER aggregated!
  const actualPlrs = plrRows.filter((r) => (r.record_mode ?? 'actual') === 'actual');
  const directRevValues = actualPlrs
    .map((r) => toNullableNumber(r.actual_net_revenue_k))
    .filter((v): v is number => v !== null);
  const directProductRevenueK =
    directRevValues.length > 0
      ? Math.round(directRevValues.reduce((s, v) => s + v, 0) * 100) / 100
      : null;

  const assistRevValues = leadAttrRows
    .map((r) => toNullableNumber(r.attributed_booked_rev_k))
    .filter((v): v is number => v !== null);
  const proLeadAssistRevenueK =
    assistRevValues.length > 0
      ? Math.round(assistRevValues.reduce((s, v) => s + v, 0) * 100) / 100
      : null;

  // Zero-Double-Counting Invariant: portfolioNetRevenueK equals ONLY directProductRevenueK,
  // NEVER adding proLeadAssistRevenueK!
  const portfolioNetRevenueK = directProductRevenueK;

  const actualMargins = actualPlrs
    .map((r) => toNullableNumber(r.actual_gross_margin_pct))
    .filter((v): v is number => v !== null);
  const avgActualGrossMarginPct =
    actualMargins.length > 0
      ? Math.round((actualMargins.reduce((s, v) => s + v, 0) / actualMargins.length) * 100) / 100
      : null;

  return {
    ...nonFinancialSummary,
    dataMode: 'actual' as const,
    portfolioNetRevenueK,
    directProductRevenueK,
    proLeadAssistRevenueK,
    avgActualGrossMarginPct,
    plr90dSummary: {
      totalActualReviews: actualPlrs.length,
      verifiedCount: actualPlrs.filter((r) => r.data_completeness_status === 'verified').length,
      partialCount: actualPlrs.filter((r) => r.data_completeness_status === 'partial').length,
      unconnectedCount: actualPlrs.filter(
        (r) => (r.data_completeness_status ?? 'unconnected') === 'unconnected',
      ).length,
    },
    lineFinancials: external.lineFinancials,
  };
}

/**
 * Dual-mode Growth Summary (`rdWorkbench:growthSummary`):
 * - Non-financial launch readiness & value propositions are returned for all RD roles.
 * - If caller explicitly requests financial section (`includeFinancials === true`) without
 *   `RD_FINANCIAL_VIEW_ROLES`, fails closed with `403 FORBIDDEN_FINANCIAL_ACCESS`.
 * - Otherwise strips all commercial performance / 90d actuals / lead-attribution / simulations
 *   when `!canViewBusinessFinancials`.
 */
export async function getGrowthSummary(
  db: Database,
  actor: ProductWorkbenchActor,
  options: { includeFinancials?: boolean } = {},
) {
  if (options.includeFinancials === true && !actor.canViewBusinessFinancials) {
    throw new ProductWorkbenchError(
      'FORBIDDEN_FINANCIAL_ACCESS',
      403,
      '当前账号无经营与商业财务访问权限，禁止获取增长盈利与复盘实绩明细',
    );
  }

  let launchReadiness = {
    total: 0,
    active: 0,
    ready_for_ga: 0,
    launched: 0,
    avg_readiness_score: 0,
    total_blocking_items: 0,
  };
  let valuePropositions = {
    total: 0,
    verified: 0,
    appeals_count: 0,
    ffab_count: 0,
    battlecard_count: 0,
  };
  const [gtmResult, plrRows, leadAttrRows, simRows] = await Promise.all([
    getGtmSummary(db, { canViewBusinessFinancials: false }).catch(() => null),
    actor.canViewBusinessFinancials ? safeFindAll(db, 'rd_post_launch_reviews') : Promise.resolve([]),
    actor.canViewBusinessFinancials ? safeFindAll(db, 'rd_product_lead_attributions') : Promise.resolve([]),
    actor.canViewBusinessFinancials ? safeFindAll(db, 'rd_commercial_simulations') : Promise.resolve([]),
  ]);
  if (gtmResult) {
    launchReadiness = gtmResult.launch_plans;
    valuePropositions = gtmResult.value_propositions;
  }

  const basePayload = {
    financialsRestricted: !actor.canViewBusinessFinancials,
    launchReadiness,
    valuePropositions,
  };

  if (!actor.canViewBusinessFinancials) {
    return basePayload;
  }

  const actualPlrs = plrRows.filter((r) => (r.record_mode ?? 'actual') === 'actual');
  const directRevVals = actualPlrs
    .map((r) => toNullableNumber(r.actual_net_revenue_k))
    .filter((v): v is number => v !== null);
  const directProductRevenueK =
    directRevVals.length > 0
      ? Math.round(directRevVals.reduce((s, v) => s + v, 0) * 100) / 100
      : null;

  const arrVals = actualPlrs
    .map((r) => toNullableNumber(r.actual_arr_k))
    .filter((v): v is number => v !== null);
  const totalActualArrK =
    arrVals.length > 0
      ? Math.round(arrVals.reduce((s, v) => s + v, 0) * 100) / 100
      : null;

  const assistVals = leadAttrRows
    .map((r) => toNullableNumber(r.attributed_booked_rev_k))
    .filter((v): v is number => v !== null);
  const proLeadAssistRevenueK =
    assistVals.length > 0
      ? Math.round(assistVals.reduce((s, v) => s + v, 0) * 100) / 100
      : null;

  return {
    ...basePayload,
    commercialPerformance: {
      dataMode: 'actual' as const,
      portfolioNetRevenueK: directProductRevenueK,
      directProductRevenueK,
      proLeadAssistRevenueK,
      totalActualArrK,
      actualReviewsCount: actualPlrs.length,
    },
    simulationsIsolated: {
      dataMode: 'simulation' as const,
      count: simRows.length,
    },
  };
}
