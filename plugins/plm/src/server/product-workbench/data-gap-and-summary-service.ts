import { unarchivedNodes } from '../workflow-node-query';
import { projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  CANONICAL_PRODUCT_LINES,
  getCanonicalLineMeta,
  isExcludedPlanningUnit,
  resolveCanonicalLineCode,
  type CanonicalProductLineCode,
} from '../../shared/product-workbench/canonical-lines';
import {
  DATA_GAP_DOMAINS,
  DATA_GAP_STATUSES,
  type DataGapDomain,
  type DataGapStatus,
  type PlanningLineFinancialSnapshot,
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
    probeTable: 'rd_post_launch_reviews',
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
    metric_label: '上市 90 天实绩复盘',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: '研发工作台 (rd_post_launch_reviews)',
    sourceField: 'rd_post_launch_reviews.data_completeness_status',
    definition: '仅统计上市 90 天窗口内至少录入一项实绩的正式复盘，按核实状态分组',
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
    is_financial: true,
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

  if (!projectScope(db) && isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const reg = await db.sequelize.query('SELECT to_regclass($1) AS rel', { bind: [tableName] });
      const regRows = extractSqlRows(reg);
      if (!regRows[0]?.rel) return 0;
      const cnt = await db.sequelize.query(`SELECT COUNT(*)::int AS cnt FROM "${tableName}"${tableName === 'rd_workflow_nodes' ? ' WHERE archived IS NOT TRUE' : ''}`);
      const cntRows = extractSqlRows(cnt);
      return Number(cntRows[0]?.cnt ?? 0);
    } catch {
      return null;
    }
  }

  const col = db.getCollection(tableName);
  if (col?.model && typeof col.model.findAll === 'function') {
    try {
      const rows = await col.model.findAll({
        raw: true, attributes: ['id'],
        ...(tableName === 'rd_workflow_nodes' && { where: unarchivedNodes(db) }),
      });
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

  if (!projectScope(db) && isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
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
          .map((tbl) => `SELECT '${tbl}'::text AS tbl, COUNT(*)::int AS cnt FROM "${tbl}"${tbl === 'rd_workflow_nodes' ? ' WHERE archived IS NOT TRUE' : ''}`)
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

const FINANCIAL_PROBES = new Set([
  'rd_post_launch_reviews', 'rd_product_lead_attributions', 'rd_business_cases',
  'rd_plm_bom_cost_targets', 'rd_commercial_simulations', 'base_sync_records',
]);

const REVIEW_METRICS: Record<string, string> = {
  sku_net_revenue: 'actual_net_revenue_k',
  sku_gross_margin: 'actual_gross_margin_pct',
  product_rd_investment: 'actual_rd_investment_k',
  subscription_conversion_arr: 'actual_arr_k',
};

export async function listDataGapRegistry(
  db: Database,
  actor: ProductWorkbenchActor,
  filter: { domain?: string; status?: string } = {},
) {
  const col = db.getCollection('rd_data_gap_registry');
  const fields = ['id', 'metric_key', 'metric_label', 'domain', 'is_financial', 'source_system', 'source_field',
    'definition', 'owner_role', 'status', 'gap_description', 'integration_plan_status', 'probe_table',
    'lock_version', 'updated_at', 'updatedAt'];
  const modelFields = col?.model?.rawAttributes;
  const overrideRows = col?.model?.findAll ? await col.model.findAll({
    order: [['id', 'ASC']], raw: true,
    attributes: modelFields ? fields.filter(key => Object.hasOwn(modelFields, key)) : fields,
  }) : [];
  const overridesByKey = new Map<string, Record<string, any>>();
  for (const r of overrideRows) {
    const p = toPlainRow(r);
    if (p.metric_key) overridesByKey.set(String(p.metric_key), p);
  }

  const catalog = new Map(DEFAULT_DATA_GAP_CATALOG.map((d) => [d.metric_key, d]));
  const mergedKeys = new Set<string>([
    ...catalog.keys(),
    ...overridesByKey.keys(),
  ]);

  // Drop the entire financial entry before probing. Free-form overrides can contain amounts in any field.
  if (!actor.canViewBusinessFinancials) {
    for (const key of mergedKeys) {
      const base = catalog.get(key);
      const ov = overridesByKey.get(key);
      if (base?.is_financial || ov?.is_financial || (ov?.domain ?? base?.domain ?? 'commercial') === 'commercial'
        || FINANCIAL_PROBES.has(ov?.probe_table)) {
        mergedKeys.delete(key);
      }
    }
  }

  // Collect all unique probe tables and count them in one batch (2 PG queries total instead of N+1)
  const uniqueProbeTables = new Set<string>();
  for (const key of mergedKeys) {
    const base = catalog.get(key);
    const ov = overridesByKey.get(key);
    const probeTable = toNullableString(ov?.probe_table ?? base?.probeTable);
    if (probeTable && !(base && probeTable === 'rd_post_launch_reviews')) uniqueProbeTables.add(probeTable);
  }
  const [probeCache, reviews] = await Promise.all([
    probeTableRowCountsBatch(db, Array.from(uniqueProbeTables)),
    actor.canViewBusinessFinancials ? readActualReviews(db) : [],
  ]);

  const items: RdDataGapRegistryItem[] = [];
  for (const key of mergedKeys) {
    const base = catalog.get(key);
    const ov = overridesByKey.get(key);

    const probeTable = toNullableString(ov?.probe_table ?? base?.probeTable);
    let probedRowCount = probeTable ? (probeCache.get(probeTable) ?? null) : null;
    if (probeTable === 'rd_post_launch_reviews' && base) {
      const field = REVIEW_METRICS[key];
      probedRowCount = field ? reviews.filter((r) => toNullableNumber(r[field]) !== null).length : reviews.length;
    }
    const isFinancial = Boolean(ov?.is_financial || base?.is_financial);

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

    const entry: RdDataGapRegistryItem = {
      id: ov ? Number(ov.id) : null,
      metric_key: key,
      metric_label: String(ov?.metric_label ?? base?.metric_label ?? key),
      domain: ((ov?.domain ?? base?.domain ?? 'commercial') as DataGapDomain),
      is_financial: isFinancial,
      sourceSystem: String(ov?.source_system ?? base?.sourceSystem ?? ''),
      sourceField: String(ov?.source_field ?? base?.sourceField ?? ''),
      definition: String(ov?.definition ?? base?.definition ?? ''),
      ownerRole: String(ov?.owner_role ?? base?.ownerRole ?? ''),
      status: resolvedStatus,
      gapDescription: String(ov?.gap_description ?? base?.gapDescription ?? ''),
      integrationPlanStatus: String(
        ov?.integration_plan_status ?? base?.integrationPlanStatus ?? 'planned',
      ),
      probeTable,
      probedRowCount,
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

async function safeFindAll(db: Database, collectionName: string, attributes: string[]): Promise<Record<string, any>[]> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const rows = await col.model.findAll({ raw: true, attributes });
    return Array.isArray(rows) ? rows.map(toPlainRow) : [];
  } catch {
    return [];
  }
}

async function readSummaryRows(
  db: Database,
  collectionName: string,
  attributes: readonly string[],
): Promise<Record<string, any>[]> {
  // An unavailable collection must not manufacture a zero project, issue or RMA count.
  const rows = await requireModel(db, collectionName).findAll({
    attributes: [...attributes], raw: true,
    ...(collectionName === 'rd_workflow_nodes' && { where: { node_type: 'gate', ...unarchivedNodes(db) } }),
  });
  return rows.map(toPlainRow);
}

const LINES = [
  ['L1', 'EL', '电声', '电声测试'],
  ['L2', 'IM', '声像', '声学成像'],
  ['L3', 'NO', '噪声', '噪声振动'],
  ['L4', 'DA', '数采', '数据采集'],
  ['L5', 'SE', '传感', '传感器'],
] as const;

// Resolve explicit line identifiers and labels only. Never infer a line from a product or project name.
function canonicalLine(value: unknown): CanonicalProductLineCode | undefined {
  const key = toNullableString(value)?.toUpperCase().replace(/(?:产品线|产线)$/, '').replace(/\s/g, '');
  return LINES.find(([code, abbr, name, full]) =>
    [code, abbr, name, full, `${code}/${abbr}`, `${code}/${abbr}${name}`, `${code}-${abbr}`, `LINE-${abbr}`].includes(key ?? ''),
  )?.[0];
}

const PLR_FIELDS = [
  'actual_net_revenue_k', 'actual_gross_margin_pct', 'actual_rd_investment_k', 'actual_arr_k',
  'actual_units', 'actual_activated_units', 'actual_gtm_investment_k', 'actual_paid_subscribers',
  'actual_sub_conversion_pct', 'actual_recognized_sub_rev_k',
];

async function readActualReviews(db: Database) {
  const rows = await readSummaryRows(db, 'rd_post_launch_reviews', [
    'record_mode', 'review_window', 'data_completeness_status', ...PLR_FIELDS,
  ]);
  return rows.filter((r) => r.record_mode === 'actual' && r.review_window === 'day_90' &&
    PLR_FIELDS.some((field) => toNullableNumber(r[field]) !== null));
}

function syncText(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return toNullableString(typeof first === 'object' ? first?.text ?? first?.name ?? first?.value : first);
}

function financialLineIdentity(
  code: string | null, name: string | null, resolveLine: (key: string) => CanonicalProductLineCode | undefined,
) {
  if (isExcludedPlanningUnit(code, name)) return null;
  if (name) {
    // Match ASCII aliases as whole tokens so e.g. NOISE doesn't also match SE.
    const tokens = new Set(name.toUpperCase().split(/[^A-Z0-9]+/));
    const covered = CANONICAL_PRODUCT_LINES.filter(({ aliases }) =>
      aliases.some((alias) => /^[A-Z0-9]+$/.test(alias) ? tokens.has(alias) : name.includes(alias)));
    if (covered.length >= 2) {
      return {
        isCombinedGroup: true as const,
        lineName: name,
        coveredLineCodes: covered.map((line) => line.code),
        coveredLineNames: covered.map((line) => line.displayName),
      };
    }
  }
  const lineCode = resolveCanonicalLineCode({ lineCode: code, lineName: name })
    ?? resolveLine(code ?? '') ?? resolveLine(name ?? '');
  return lineCode ? { lineCode, lineName: getCanonicalLineMeta(lineCode).displayName } : null;
}

const LINE_PERFORMANCE = [
  '累计出货额', '累计出货额（不含税）', '累计出货额（元）', '累计出货额（万元）',
  '营收', '累计营收', '营业收入', '实际营收', '净营收', '净营收千元', 'net_revenue_k', 'actual_net_revenue_k',
  '累计毛利额', '毛利额', '实绩毛利率', '实际毛利率', '毛利率', 'gross_margin_pct', 'actual_gross_margin_pct',
];
const ACTUAL_METRICS = [
  ...LINE_PERFORMANCE, '累计实际费用', '实际费用', '产线费用', '费用期间起始日', '费用期间截止日', '金额（人民币）',
];
const hasPerformance = (metrics: Record<string, number | null>) => LINE_PERFORMANCE.some((k) => metrics[k] != null);

// The generic ontology reader samples 200 unsorted rows. Read only actuals, across all periods,
// and select the latest snapshot per line without summing cumulative months or budget targets.
async function readLineActuals(db: Database, resolveLine: (name: string) => CanonicalProductLineCode | undefined) {
  if (!isPostgresDb(db)) return [];
  let rows: Record<string, any>[];
  try {
    rows = extractSqlRows(await db.sequelize.query(
      `SELECT "table_id", "record_id", "fields"::jsonb AS fields FROM "planning"."base_sync_records"
       WHERE jsonb_exists_any("fields"::jsonb, $1::text[])
       ORDER BY "table_id", "record_id"`,
      { bind: [ACTUAL_METRICS] },
    ));
  } catch {
    return [];
  }
  const expenses = new Map<string, number>();
  const latest = new Map<string, PlanningLineFinancialSnapshot>();
  for (const row of rows) {
    const f = row.fields;
    if (!f || typeof f !== 'object' || (f.record_mode && syncText(f.record_mode) !== 'actual')) continue;
    const dimension = syncText(f.维度);
    if (dimension && dimension !== '产品线') continue;
    const code = syncText(f.line_code ?? f.产品线编码);
    const name = syncText(f.产品线) ?? syncText(f.产品线名称) ?? syncText(f.line_name)
      ?? (dimension === '产品线' ? syncText(f.规范名称 ?? f.维度名称 ?? f.名称) : null)
      ?? syncText(f.业务单元);
    const identity = financialLineIdentity(code, name, resolveLine);
    if (!identity) continue;
    const scopeKey = identity.isCombinedGroup ? `group:${identity.lineName}` : identity.lineCode;
    const fiscalYear = syncText(f.年度 ?? f.year)?.match(/^(?:(?:FY|年度)\s*)?(\d{4})(?:\s*(?:年度?|FY))?$/i)?.[1] ?? null;
    const period = Number(syncText(f.月份 ?? f.month ?? f[' 会计期间 '] ?? f.会计期间)?.replace(/月$/, ''));
    const month = Number.isInteger(period) && period >= 1 && period <= 12 ? period : null;
    const metrics: Record<string, number | null> = {};
    for (const key of ACTUAL_METRICS) {
      if (!(key in f)) continue;
      const text = syncText(f[key]);
      metrics[key] = text && key.endsWith('日') && /^\d{4}-\d{2}-\d{2}$/.test(text)
        ? toNullableNumber(Date.parse(text)) : toNullableNumber(text);
    }
    if (!Object.keys(metrics).some((k) => !k.endsWith('日') && metrics[k] !== null)) continue;
    const periodKey = Number(fiscalYear) * 100 + Number(month);
    const expense = metrics['金额（人民币）'];
    if (expense != null) {
      // Expense details are additive only within a known accounting month.
      if (!fiscalYear || !month) continue;
      const key = `${scopeKey}:${periodKey}`;
      expenses.set(key, (expenses.get(key) ?? 0) + expense);
      metrics['金额（人民币）'] = expenses.get(key)!;
    }
    const previous = latest.get(scopeKey);
    if (previous) {
      const previousPeriod = Number(previous.fiscalYear) * 100 + Number(previous.month);
      // Expense-only rows must not displace a revenue snapshot. Never sum
      // cumulative periods, or add details to their matching P&L total.
      const priorPerformance = hasPerformance(previous.metrics);
      const performance = hasPerformance(metrics);
      if (priorPerformance && !performance) continue;
      if (priorPerformance === performance && previousPeriod > periodKey) continue;
      if (previousPeriod === periodKey && previous.metrics['金额（人民币）'] == null) {
        if (expense != null) continue;
        for (const [key, value] of Object.entries(metrics)) {
          if (previous.metrics[key] == null && value != null) previous.metrics[key] = value;
        }
        continue;
      }
    }
    latest.set(scopeKey, { ...identity, tableId: row.table_id, recordId: row.record_id, fiscalYear, month, metrics });
  }
  return [...latest.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
}

export async function getBizOverviewSummary(db: Database, actor: ProductWorkbenchActor) {
  const canFin = actor.canViewBusinessFinancials === true;
  const [
    products,
    projects,
    links,
    issues,
    rmaRows,
    nodes,
    external,
    timesheets,
    insights,
    risks,
    certs,
    actualPlrs,
    leadAttrRows,
  ] = await Promise.all([
    readSummaryRows(db, 'rd_products', ['id', 'created_at', 'product_code', 'lifecycle_kind', 'lifecycle_stage', 'planning_line_code']),
    readSummaryRows(db, 'rd_projects', ['id', 'work_item_id', 'name', 'is_test', 'status', 'stage', 'line_name', 'overdue_days', 'data_source']),
    readSummaryRows(db, 'rd_product_project_links', ['project_work_item_id', 'product_id']),
    readSummaryRows(db, 'rd_ipd_issues', ['status', 'createdAt']),
    readSummaryRows(db, 'rd_rma_feedbacks', ['id']),
    readSummaryRows(db, 'rd_workflow_nodes', ['project_work_item_id', 'node_type', 'status', 'actual_end', 'delay_days', 'name', 'code', 'stage_label', 'archived']),
    readAuthoritativePlanningOntology(db, { canViewBusinessFinancials: false }),
    safeFindAll(db, 'rd_ipd_timesheets', ['hours', 'entry_date', 'project_id', 'department']),
    safeFindAll(db, 'rd_insight_recommendations', ['id', 'rec_code', 'title', 'product_line', 'priority', 'rec_type', 'status']),
    safeFindAll(db, 'rd_ipd_risks', ['id', 'risk_code', 'title', 'risk_level', 'owner_name', 'status']),
    safeFindAll(db, 'rd_plm_compliance_certs', ['id', 'cert_no', 'cert_type', 'product_name', 'material', 'expires_at']),
    canFin ? readActualReviews(db) : [],
    canFin ? readSummaryRows(db, 'rd_product_lead_attributions', ['attributed_booked_rev_k']) : [],
  ]);

  const lineNames = new Map<string, string>(external.lines.map((l) => [l.lineCode, l.displayName]));
  const resolveLine = (key: string) => canonicalLine(key) ?? canonicalLine(lineNames.get(key));
  const merged = new Map(external.products.map((p) => [p.productCode, {
    kind: p.lifecycleKind,
    stage: p.lifecycleKind === 'formal' ? 'on_sale' : 'planning',
    line: resolveLine(p.planningLineCode ?? '') ?? canonicalLine(p.planningLineName),
  }]));
  const productLines = new Map<string, string>();
  for (const p of products) {
    const code = toNullableString(p.product_code);
    if (!code) continue;
    const line = resolveLine(p.planning_line_code) ?? merged.get(code)?.line;
    const kind = p.lifecycle_kind ?? 'candidate';
    const stage = toNullableString(p.lifecycle_stage) ?? (kind === 'formal' ? 'on_sale' : 'planning');
    merged.set(code, { kind, stage, line });
    if (line) productLines.set(String(p.id), line);
  }
  const portfolio = [...merged.values()];
  const activeProjects = projects.filter((p) => !p.is_test && p.data_source !== 'seed' && p.status === 'open');
  const activeIds = new Set(activeProjects.map((p) => String(p.work_item_id ?? p.id)));
  const projectNameById = new Map<string, string>();
  const projectLineById = new Map<string, string>();
  const linkedIds = new Set<string>();
  const mappedIds = new Set<string>();
  const projectsByLine = new Map<string, Set<string>>();
  function assignProject(line: string, id: string) {
    mappedIds.add(id);
    projectLineById.set(id, line);
    if (!projectsByLine.has(line)) projectsByLine.set(line, new Set());
    projectsByLine.get(line)!.add(id);
  }
  for (const link of links) {
    const id = String(link.project_work_item_id);
    if (!activeIds.has(id)) continue;
    linkedIds.add(id);
    const line = productLines.get(String(link.product_id));
    if (line) assignProject(line, id);
  }
  const stages = new Map(['立项', '概念', '计划', '开发', '验证', '发布'].map((s) => [s, 0]));
  const IPD_FIVE_STAGES = ['概念', '计划', '开发', '验证', '发布'] as const;
  const funnelMap = new Map<string, { count: number; delayedCount: number }>(
    IPD_FIVE_STAGES.map((s) => [s, { count: 0, delayedCount: 0 }]),
  );
  for (const p of activeProjects) {
    const id = String(p.work_item_id ?? p.id);
    projectNameById.set(id, toNullableString(p.name) ?? id);
    const line = resolveLine(p.line_name);
    if (line && !mappedIds.has(id)) assignProject(line, id);
    const stage = stages.has(p.stage) ? p.stage : '其他或未标注';
    stages.set(stage, (stages.get(stage) ?? 0) + 1);
    const funnelKey = p.stage === '立项' ? '概念' : p.stage;
    const bucket = funnelMap.get(funnelKey);
    if (bucket) {
      bucket.count += 1;
      if (Number(p.overdue_days ?? 0) > 0) bucket.delayedCount += 1;
    }
  }
  // Map non-active projects too for timesheet line attribution
  for (const p of projects) {
    const id = String(p.work_item_id ?? p.id);
    if (!projectLineById.has(id)) {
      const line = resolveLine(p.line_name);
      if (line) projectLineById.set(id, line);
    }
  }

  // 30-day R&D hours from rd_ipd_timesheets
  const nowMs = Date.now();
  const cutoff30dMs = nowMs - 30 * 86_400_000;
  const hoursByLine = new Map<string, number>();
  let totalHours30d = 0;
  // Monday-start UTC weeks. Missing observations stay null, even in a week
  // where another series has data. A current total is never a historical point.
  const dayMs = 86_400_000;
  const weekMs = 7 * dayMs;
  const monday = Math.floor(nowMs / dayMs) * dayMs - ((new Date(nowMs).getUTCDay() + 6) % 7) * dayMs;
  const startMs = monday - 5 * weekMs;
  const weekBuckets = Array.from({ length: 6 }, (_, weekIndex) => {
    const d = new Date(startMs + weekIndex * weekMs);
    return {
      weekIndex, label: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
      hours: null as number | null,
      completedGates: null as number | null,
      openIssues: null as number | null,
      newProducts: null as number | null,
    };
  });
  function recordWeek(date: unknown, key: 'hours' | 'completedGates' | 'openIssues' | 'newProducts', value = 1) {
    const ms = date instanceof Date ? date.getTime()
      : typeof date === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(date) ? Date.parse(date) : NaN;
    if (!Number.isFinite(ms) || ms > nowMs) return NaN;
    const bucket = weekBuckets[Math.floor((ms - startMs) / weekMs)];
    if (bucket) bucket[key] = (bucket[key] ?? 0) + value;
    return ms;
  }
  for (const product of products) {
    if (productLines.has(String(product.id))) recordWeek(product.created_at ?? product.createdAt, 'newProducts');
  }
  for (const ts of timesheets) {
    const hrs = toNullableNumber(ts.hours);
    if (hrs === null || hrs <= 0) continue;
    const entryMs = recordWeek(ts.entry_date, 'hours', hrs);
    if (entryMs >= cutoff30dMs) {
      totalHours30d += hrs;
      const pid = toNullableString(ts.project_id);
      const line = (pid ? projectLineById.get(pid) : undefined) ?? resolveLine(ts.department);
      if (line) hoursByLine.set(line, (hoursByLine.get(line) ?? 0) + hrs);
    }
  }

  const gates = nodes.filter((n) => n.archived !== true && n.node_type === 'gate' && activeIds.has(String(n.project_work_item_id)));
  const isFinished = (gate: Record<string, any>) => gate.status === 'finished' || gate.status === 'done';
  const topReviews = gates
    .filter((g) => !isFinished(g))
    .sort((a, b) => Number(b.delay_days ?? 0) - Number(a.delay_days ?? 0))
    .slice(0, 5)
    .map((g, idx) => ({
      id: String(g.code ?? g.node_key ?? idx),
      title: toNullableString(g.name) ?? toNullableString(g.code) ?? '评审关口',
      projectName: projectNameById.get(String(g.project_work_item_id)) ?? String(g.project_work_item_id),
      stage: toNullableString(g.stage_label) ?? '',
      delayDays: Math.max(0, Number(g.delay_days ?? 0)),
      status: String(g.status ?? 'doing'),
    }));

  const PRIO_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };
  const topInsights = insights
    .filter((r) => !['converted', 'dismissed', 'rejected', 'closed', 'archived'].includes(String(r.status ?? '').toLowerCase()))
    .sort((a, b) => (PRIO_RANK[String(a.priority ?? 'P2')] ?? 9) - (PRIO_RANK[String(b.priority ?? 'P2')] ?? 9))
    .slice(0, 5)
    .map((r, idx) => ({
      id: String(r.rec_code ?? r.id ?? idx),
      title: toNullableString(r.title) ?? '待决策洞察',
      productLine: toNullableString(r.product_line) ?? '全产线',
      priority: String(r.priority ?? 'P1'),
      recType: String(r.rec_type ?? 'product_upgrade'),
    }));

  const RISK_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const openRisks = risks
    .filter((r) => !['closed', 'resolved', 'mitigated', '已关闭', '已缓解'].includes(String(r.status ?? '').toLowerCase()))
    .sort((a, b) => (RISK_RANK[String(a.risk_level ?? 'low').toLowerCase()] ?? 9) - (RISK_RANK[String(b.risk_level ?? 'low').toLowerCase()] ?? 9));

  const certCutoffMs = nowMs + 90 * 86_400_000;
  const expiringCerts = certs.filter((c) => {
    const exp = c.expires_at ? Date.parse(String(c.expires_at)) : Number.NaN;
    return Number.isFinite(exp) && exp <= certCutoffMs;
  });

  const topRisks = [
    ...openRisks.slice(0, 3).map((r, idx) => ({
      id: `risk-${String(r.risk_code ?? r.id ?? idx)}`,
      title: toNullableString(r.title) ?? '项目风险',
      category: 'risk' as const,
      level: (['high', 'medium', 'low'].includes(String(r.risk_level ?? '').toLowerCase())
        ? String(r.risk_level).toLowerCase()
        : 'medium') as 'high' | 'medium' | 'low',
      meta: toNullableString(r.owner_name) || toNullableString(r.risk_code) || 'IPD 风险',
    })),
    ...expiringCerts.slice(0, 2).map((c, idx) => ({
      id: `cert-${String(c.cert_no ?? c.id ?? idx)}`,
      title: `${toNullableString(c.cert_type) ?? '认证'} · ${toNullableString(c.product_name) ?? toNullableString(c.material) ?? '合规证书'}`,
      category: 'cert' as const,
      level: (Date.parse(String(c.expires_at)) <= nowMs ? 'high' : 'medium') as 'high' | 'medium' | 'low',
      meta: Date.parse(String(c.expires_at)) <= nowMs ? '已到期' : '90天内到期',
    })),
  ].slice(0, 5);

  const openIssues = issues.filter((i) =>
    !['closed', 'resolved', 'cancelled', '已闭环', '已关闭'].includes(String(i.status ?? '').toLowerCase()),
  );
  const finishedGates = gates.filter(isFinished);
  // The issue collection has no closure timestamp. Group today's outstanding
  // issues by creation week, without claiming to know historical balances.
  for (const issue of openIssues) recordWeek(issue.createdAt ?? issue.created_at, 'openIssues');
  for (const gate of finishedGates) recordWeek(gate.actual_end, 'completedGates');
  const deliveryTrend = weekBuckets.flatMap(({ label, weekIndex, completedGates, openIssues }) =>
    completedGates === null && openIssues === null ? [] : [{ label, weekIndex, completedGates, openIssues }]);
  const hoursTrend = weekBuckets.flatMap(({ label, weekIndex, hours }) =>
    hours === null ? [] : [{ label, weekIndex, hours: Math.round(hours * 10) / 10 }]);
  const productTrend = weekBuckets.flatMap(({ label, weekIndex, newProducts }) =>
    newProducts === null ? [] : [{ label, weekIndex, newProducts }]);

  const nonFinancialSummary = {
    financialsRestricted: !canFin,
    productPortfolio: {
      governedProductsTotal: portfolio.length,
      formalCount: portfolio.filter((p) => p.kind === 'formal').length,
      candidateCount: portfolio.filter((p) => p.kind === 'candidate').length,
      governedCardsCount: products.length,
      authoritativeLinesCount: external.lines.length,
      authoritativeModelsCount: external.products.length,
    },
    lineSummaries: LINES.map(([lineCode, abbreviation, lineName]) => {
      const items = portfolio.filter((p) => p.line === lineCode);
      return {
        lineCode, abbreviation, lineName,
        productCount: items.length,
        formalCount: items.filter((p) => p.kind === 'formal').length,
        candidateCount: items.filter((p) => p.kind === 'candidate').length,
        activeProjectCount: projectsByLine.get(lineCode)?.size ?? 0,
        lifecycleCounts: {
          on_sale: items.filter((p) => p.stage === 'on_sale').length,
          developing: items.filter((p) => p.stage === 'developing').length,
          planning: items.filter((p) => p.stage === 'planning').length,
          eos_eol: items.filter((p) => ['eos', 'eol', 'retired'].includes(p.stage)).length,
        },
        hours30d: Math.round((hoursByLine.get(lineCode) ?? 0) * 10) / 10,
      };
    }),
    deliveryHealth: {
      activeProjectsTotal: activeProjects.length,
      explicitlyLinkedProjects: linkedIds.size,
      unlinkedProjects: activeProjects.length - linkedIds.size,
      stageDistribution: [...stages].map(([stage, count]) => ({ stage, count })),
      overdueProjects: activeProjects.filter((p) => p.overdue_days > 0).length,
      milestones: {
        total: gates.length,
        completed: finishedGates.length,
        overdue: gates.filter((g) => !isFinished(g) && g.delay_days > 0).length,
      },
    },
    qualityHealth: {
      openIpdIssues: openIssues.length,
      rmaFeedbacksCount: rmaRows.length,
    },
    cockpitVisuals: {
      ipdFunnel: IPD_FIVE_STAGES.map((stage) => ({
        stage,
        count: funnelMap.get(stage)?.count ?? 0,
        delayedCount: funnelMap.get(stage)?.delayedCount ?? 0,
      })),
      hoursSummary: {
        total30d: Math.round(totalHours30d * 10) / 10,
        trend: hoursTrend,
        hasEnoughHistory: hoursTrend.length >= 2,
      },
      productTrend,
      deliveryTrend,
      hasEnoughHistory: deliveryTrend.filter((p) => p.completedGates !== null).length >= 2 ||
        deliveryTrend.filter((p) => p.openIssues !== null).length >= 2,
      topReviews,
      topInsights,
      topRisks,
      expiringCertsCount: expiringCerts.length,
    },
  };

  if (!canFin) return nonFinancialSummary;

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
    lineFinancials: await readLineActuals(db, resolveLine),
  };
}

/**
 * Dual-mode Growth Summary (`plmWorkbench:growthSummary`):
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
    actor.canViewBusinessFinancials ? safeFindAll(db, 'rd_post_launch_reviews', ['record_mode', 'actual_net_revenue_k', 'actual_arr_k']) : Promise.resolve([]),
    actor.canViewBusinessFinancials ? safeFindAll(db, 'rd_product_lead_attributions', ['attributed_booked_rev_k']) : Promise.resolve([]),
    actor.canViewBusinessFinancials ? safeFindAll(db, 'rd_commercial_simulations', ['id']) : Promise.resolve([]),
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
