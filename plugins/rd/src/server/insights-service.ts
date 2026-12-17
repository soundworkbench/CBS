import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type {
  InsightCategory,
  InsightCreateInput,
  InsightIssue,
  InsightLiveAlert,
  InsightSeverity,
  InsightSourceSystem,
  InsightsListResponse,
  InsightsSummaryCounters,
  InsightStatus,
  InsightUpdateInput,
} from '../shared/types';
import { computeCertExpiryState, reportExpiry } from './plm/compliance-service';
import { PlmServiceError } from './plm/common';

export interface InsightActor {
  id?: string | number | null;
  name: string;
}

export const INSIGHT_CATEGORIES: readonly InsightCategory[] = [
  'product_tree_gap',
  'sap_bom_gap',
  'marketing_sap_code',
  'cross_line_mismatch',
  'cbb_opportunity',
  'ipd_schedule',
  'cert_expiry',
];

export const INSIGHT_SEVERITIES: readonly InsightSeverity[] = ['P0', 'P1', 'P2', 'info'];

export const INSIGHT_SOURCE_SYSTEMS: readonly InsightSourceSystem[] = [
  'SAP×营销×规划',
  '营销报价×SAP',
  'IPD项目',
  'PLM合规',
];

export const INSIGHT_STATUSES: readonly InsightStatus[] = [
  'open',
  'in_progress',
  'verifying',
  'closed',
  'ignored',
];

export const INSIGHT_STATUS_TRANSITIONS: Record<InsightStatus, readonly InsightStatus[]> = {
  open: ['open', 'in_progress', 'verifying', 'closed', 'ignored'],
  in_progress: ['open', 'in_progress', 'verifying', 'closed', 'ignored'],
  verifying: ['in_progress', 'verifying', 'closed', 'ignored'],
  closed: ['in_progress', 'closed'],
  ignored: ['open', 'in_progress', 'ignored'],
};

function isUniqueConstraintError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const name = String(e.name ?? '');
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  const msg = String(e.message ?? '');
  return (
    name === 'SequelizeUniqueConstraintError' ||
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint|duplicate key/i.test(msg)
  );
}

const SEVERITY_RANK: Record<InsightSeverity, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  info: 3,
};

const STATUS_RANK: Record<InsightStatus, number> = {
  open: 0,
  in_progress: 1,
  verifying: 2,
  closed: 3,
  ignored: 4,
};

export const InsightCreateInputSchema = z
  .object({
    issueCode: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, '问题编号仅支持字母、数字、连字符或下划线')
      .optional(),
    title: z.string().trim().min(2, '请填写问题标题（至少 2 个字）').max(300),
    category: z.enum([
      'product_tree_gap',
      'sap_bom_gap',
      'marketing_sap_code',
      'cross_line_mismatch',
      'cbb_opportunity',
      'ipd_schedule',
      'cert_expiry',
    ]),
    severity: z.enum(['P0', 'P1', 'P2', 'info']),
    sourceSystem: z
      .enum(['SAP×营销×规划', '营销报价×SAP', 'IPD项目', 'PLM合规'])
      .optional(),
    productLine: z.string().trim().max(120).optional(),
    modelCode: z.string().trim().max(120).optional(),
    sapCode: z.string().trim().max(120).optional(),
    description: z.string().trim().max(4000).optional(),
    suggestedAction: z.string().trim().max(2000).optional(),
    assigneeName: z.string().trim().max(120).optional(),
    dueDate: z
      .string()
      .trim()
      .max(32)
      .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), '计划日期格式须为 YYYY-MM-DD')
      .optional(),
  })
  .strict();

export const InsightUpdateInputSchema = z
  .object({
    issueCode: z.string().trim().min(1, '缺少问题编号').max(64),
    assigneeName: z.string().trim().max(120).optional(),
    status: z.enum(['open', 'in_progress', 'verifying', 'closed', 'ignored']).optional(),
    resolutionNote: z.string().trim().max(4000).optional(),
    dueDate: z
      .string()
      .trim()
      .max(32)
      .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), '计划日期格式须为 YYYY-MM-DD')
      .optional(),
    severity: z.enum(['P0', 'P1', 'P2', 'info']).optional(),
    suggestedAction: z.string().trim().max(2000).optional(),
  })
  .strict();

function toPlain(row: any): Record<string, any> {
  if (!row) return {};
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapRowToInsight(raw: any): InsightIssue {
  const r = toPlain(raw);
  const category = INSIGHT_CATEGORIES.includes(r.category)
    ? (r.category as InsightCategory)
    : 'product_tree_gap';
  const severity = INSIGHT_SEVERITIES.includes(r.severity)
    ? (r.severity as InsightSeverity)
    : 'P1';
  const sourceSystem = INSIGHT_SOURCE_SYSTEMS.includes(r.source_system)
    ? (r.source_system as InsightSourceSystem)
    : 'SAP×营销×规划';
  const status = INSIGHT_STATUSES.includes(r.status) ? (r.status as InsightStatus) : 'open';

  return {
    id: typeof r.id === 'number' ? r.id : Number(r.id) || undefined,
    issueCode: String(r.issue_code ?? ''),
    title: String(r.title ?? ''),
    category,
    severity,
    sourceSystem,
    productLine: String(r.product_line ?? ''),
    modelCode: String(r.model_code ?? ''),
    sapCode: String(r.sap_code ?? ''),
    description: String(r.description ?? ''),
    suggestedAction: String(r.suggested_action ?? ''),
    assigneeName: String(r.assignee_name ?? ''),
    status,
    resolutionNote: String(r.resolution_note ?? ''),
    dueDate: String(r.due_date ?? ''),
    updatedBy: String(r.updated_by ?? ''),
    updatedByUserId: r.updated_by_user_id ? String(r.updated_by_user_id) : undefined,
    createdAt: toIsoString(r.created_at ?? r.createdAt),
    updatedAt: toIsoString(r.updated_at ?? r.updatedAt),
  };
}

function computeSummary(allItems: InsightIssue[]): InsightsSummaryCounters {
  const byCategory: Record<string, number> = {};
  let openTotal = 0;
  let openP0 = 0;
  let openP1 = 0;
  let inProgress = 0;
  let verifying = 0;
  let closed = 0;
  let ignored = 0;

  for (const it of allItems) {
    byCategory[it.category] = (byCategory[it.category] ?? 0) + 1;
    if (it.status === 'closed') {
      closed++;
    } else if (it.status === 'ignored') {
      ignored++;
    } else {
      openTotal++;
      if (it.severity === 'P0') openP0++;
      if (it.severity === 'P1') openP1++;
      if (it.status === 'in_progress') inProgress++;
      if (it.status === 'verifying') verifying++;
    }
  }

  return {
    total: allItems.length,
    openTotal,
    openP0,
    openP1,
    openP0P1: openP0 + openP1,
    inProgress,
    verifying,
    closed,
    ignored,
    byCategory,
  };
}

async function computeLiveAlerts(db: Database): Promise<InsightLiveAlert[]> {
  const alerts: InsightLiveAlert[] = [];

  const [projRowsResult, certRowsResult] = await Promise.all([
    (async () => {
      try {
        const projCol = db.getCollection('rd_projects');
        return projCol ? await projCol.model.findAll() : [];
      } catch {
        return [];
      }
    })(),
    (async () => {
      try {
        const certCol = db.getCollection('rd_plm_compliance_certs');
        return certCol ? await certCol.model.findAll() : [];
      } catch {
        return [];
      }
    })(),
  ]);

  // 1. Live IPD delayed formal projects from rd_projects
  const delayed = projRowsResult
    .map(toPlain)
    .filter(
      (p) =>
        String(p.status ?? 'open') !== 'done' &&
        !p.is_test &&
        Number(p.overdue_days ?? 0) > 0,
    )
    .sort((a, b) => Number(b.overdue_days ?? 0) - Number(a.overdue_days ?? 0))
    .slice(0, 6);

  for (const p of delayed) {
    const od = Number(p.overdue_days ?? 0);
    alerts.push({
      id: `live-ipd-${p.work_item_id}`,
      kind: 'ipd_schedule',
      severity: od >= 30 ? 'P0' : 'P1',
      title: `IPD 延期预警：${String(p.name ?? p.work_item_id)}（已超期 ${od} 天）`,
      detail: `当前停留在 ${String(p.stage ?? '研发')} 阶段，计划发布日 ${String(p.planned_release_date ?? '未填')}`,
      refCode: String(p.work_item_id ?? ''),
      productLine: String(p.line_name ?? ''),
    });
  }

  // 2. Live expiring / expired compliance certs from rd_plm_compliance_certs
  const nowMs = Date.now();
  for (const raw of certRowsResult) {
    const c = toPlain(raw);
    const exp = c.source_system ? reportExpiry(c.expires_at, nowMs) : computeCertExpiryState(c.expires_at, nowMs);
    const ref = c.cert_no ?? c.external_cert_no ?? c.report_name ?? '';
    if (exp.status === 'expired' || exp.status === 'expiring_soon') {
      alerts.push({
        id: `live-cert-${c.cert_no ?? 'sync-' + c.id}`,
        kind: 'cert_expiry',
        severity: exp.status === 'expired' ? 'P0' : 'P1',
        title: `认证${exp.status === 'expired' ? '已过期' : '90天临期'}：${String(ref)}（${String(c.cert_type ?? '')}）`,
        detail: `${String(c.product_name ?? c.material ?? '')} · ${exp.status === 'expired' ? `已过期 ${Math.abs(exp.daysRemaining ?? 0)} 天` : `剩余 ${exp.daysRemaining ?? 0} 天`}`,
        refCode: String(ref),
      });
    }
  }

  return alerts.slice(0, 12);
}

export interface InsightsListFilter {
  category?: string;
  severity?: string;
  status?: string;
  productLine?: string;
  q?: string;
  includeLiveAlerts?: boolean;
}

export async function listInsightsIssues(
  db: Database,
  filter: InsightsListFilter = {},
): Promise<InsightsListResponse> {
  const col = db.getCollection('rd_insights_issues');
  if (!col) {
    throw new PlmServiceError('COLLECTION_MISSING', 500, '缺少 rd_insights_issues 数据表定义');
  }

  const [rawRows, liveAlerts] = await Promise.all([
    col.model.findAll(),
    filter.includeLiveAlerts === false ? Promise.resolve([]) : computeLiveAlerts(db),
  ]);
  const allItems = rawRows.map(mapRowToInsight).sort((a, b) => {
    const stDiff = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (stDiff !== 0) return stDiff;
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.issueCode.localeCompare(b.issueCode);
  });

  const summary = computeSummary(allItems);

  const cat = filter.category?.trim();
  const sev = filter.severity?.trim();
  const st = filter.status?.trim();
  const line = filter.productLine?.trim();
  const q = filter.q?.trim().toLowerCase() ?? '';

  const filtered = allItems.filter((item) => {
    if (cat && cat !== 'ALL' && item.category !== cat) return false;
    if (sev && sev !== 'ALL' && item.severity !== sev) return false;
    if (st && st !== 'ALL') {
      if (st === 'ACTIVE') {
        if (item.status === 'closed' || item.status === 'ignored') return false;
      } else if (item.status !== st) {
        return false;
      }
    }
    if (line && line !== 'ALL' && item.productLine !== line) return false;
    if (q) {
      const hay =
        `${item.issueCode} ${item.title} ${item.productLine} ${item.modelCode} ${item.sapCode} ${item.description} ${item.assigneeName} ${item.sourceSystem}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    items: filtered,
    summary,
    liveAlerts,
    generatedAt: new Date().toISOString(),
  };
}

export async function createInsightIssue(
  db: Database,
  rawInput: InsightCreateInput | Record<string, unknown>,
  actor: InsightActor,
): Promise<InsightIssue> {
  const parsed = InsightCreateInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message ?? '参数校验失败';
    throw new PlmServiceError('INVALID_INPUT', 400, `登记洞察问题参数无效：${firstMsg}`);
  }
  const input = parsed.data;
  const col = db.getCollection('rd_insights_issues');
  if (!col) {
    throw new PlmServiceError('COLLECTION_MISSING', 500, '缺少 rd_insights_issues 数据表定义');
  }

  const now = new Date();
  const actorUserId = actor.id != null ? String(actor.id) : '';
  const dayTag = now.toISOString().slice(0, 10).replace(/-/g, '');
  const explicitCode = input.issueCode;

  if (explicitCode) {
    const dup = await col.model.findOne({ where: { issue_code: explicitCode } });
    if (dup) {
      throw new PlmServiceError('INSIGHT_CODE_EXISTS', 409, `问题编号 ${explicitCode} 已存在`);
    }
    try {
      const created = await col.model.create({
        issue_code: explicitCode,
        title: input.title,
        category: input.category,
        severity: input.severity,
        source_system: input.sourceSystem ?? 'SAP×营销×规划',
        product_line: input.productLine ?? '',
        model_code: input.modelCode ?? '',
        sap_code: input.sapCode ?? '',
        description: input.description ?? '',
        suggested_action: input.suggestedAction ?? '',
        assignee_name: input.assigneeName ?? '待分派',
        status: 'open',
        resolution_note: '',
        due_date: input.dueDate ?? '',
        updated_by: actor.name || '研发成员',
        updated_by_user_id: actorUserId,
        created_at: now,
        updated_at: now,
      });
      return mapRowToInsight(created);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new PlmServiceError('INSIGHT_CODE_EXISTS', 409, `问题编号 ${explicitCode} 已存在`);
      }
      throw err;
    }
  }

  // Concurrency-safe auto-numbering: retry with incremented seq + random suffix on unique collision
  const existing = await col.model.findAll();
  const existingCodes = new Set(existing.map((r: any) => String(toPlain(r).issue_code ?? '')));
  let seq = existing.length + 1;

  for (let attempt = 0; attempt < 6; attempt++) {
    let candidateCode: string;
    if (attempt === 0) {
      while (existingCodes.has(`INS-MAN-${dayTag}-${String(seq).padStart(3, '0')}`)) {
        seq++;
      }
      candidateCode = `INS-MAN-${dayTag}-${String(seq).padStart(3, '0')}`;
    } else {
      const suffix = randomBytes(2).toString('hex').toUpperCase();
      candidateCode = `INS-MAN-${dayTag}-${String(seq + attempt).padStart(3, '0')}-${suffix}`;
    }

    try {
      const created = await col.model.create({
        issue_code: candidateCode,
        title: input.title,
        category: input.category,
        severity: input.severity,
        source_system: input.sourceSystem ?? 'SAP×营销×规划',
        product_line: input.productLine ?? '',
        model_code: input.modelCode ?? '',
        sap_code: input.sapCode ?? '',
        description: input.description ?? '',
        suggested_action: input.suggestedAction ?? '',
        assignee_name: input.assigneeName ?? '待分派',
        status: 'open',
        resolution_note: '',
        due_date: input.dueDate ?? '',
        updated_by: actor.name || '研发成员',
        updated_by_user_id: actorUserId,
        created_at: now,
        updated_at: now,
      });
      return mapRowToInsight(created);
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < 5) {
        existingCodes.add(candidateCode);
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new PlmServiceError('INSIGHT_CODE_CONFLICT', 409, '问题编号并发冲突，请稍后重试');
      }
      throw err;
    }
  }

  throw new PlmServiceError('INSIGHT_CODE_CONFLICT', 409, '问题编号生成失败，请稍后重试');
}

export async function updateInsightIssue(
  db: Database,
  rawInput: InsightUpdateInput | Record<string, unknown>,
  actor: InsightActor,
): Promise<InsightIssue> {
  const parsed = InsightUpdateInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message ?? '参数校验失败';
    throw new PlmServiceError('INVALID_INPUT', 400, `更新洞察问题参数无效：${firstMsg}`);
  }
  const input = parsed.data;
  const col = db.getCollection('rd_insights_issues');
  if (!col) {
    throw new PlmServiceError('COLLECTION_MISSING', 500, '缺少 rd_insights_issues 数据表定义');
  }

  const existing = await col.model.findOne({ where: { issue_code: input.issueCode } });
  if (!existing) {
    throw new PlmServiceError('INSIGHT_NOT_FOUND', 404, `未找到问题记录：${input.issueCode}`);
  }
  const currentPlain = toPlain(existing);
  const currentStatus: InsightStatus = INSIGHT_STATUSES.includes(currentPlain.status)
    ? (currentPlain.status as InsightStatus)
    : 'open';

  if (input.status !== undefined) {
    const allowedNext = INSIGHT_STATUS_TRANSITIONS[currentStatus] ?? INSIGHT_STATUSES;
    if (!allowedNext.includes(input.status)) {
      throw new PlmServiceError(
        'INVALID_STATUS_TRANSITION',
        409,
        `不允许将问题状态从「${currentStatus}」直接切换为「${input.status}」`,
      );
    }
    if (
      (input.status === 'closed' || input.status === 'ignored') &&
      input.status !== currentStatus
    ) {
      const effectiveNote = String(
        input.resolutionNote !== undefined ? input.resolutionNote : (currentPlain.resolution_note ?? ''),
      ).trim();
      if (effectiveNote.length < 2) {
        throw new PlmServiceError(
          'RESOLUTION_NOTE_REQUIRED',
          400,
          '关闭或忽略问题前必须填写整改与复核记录（至少 2 个字）',
        );
      }
    }
  }

  const actorUserId = actor.id != null ? String(actor.id) : '';
  const patch: Record<string, unknown> = {
    updated_by: actor.name || '研发成员',
    updated_by_user_id: actorUserId,
    updated_at: new Date(),
  };
  if (input.assigneeName !== undefined) patch.assignee_name = input.assigneeName;
  if (input.status !== undefined) patch.status = input.status;
  if (input.resolutionNote !== undefined) patch.resolution_note = input.resolutionNote;
  if (input.dueDate !== undefined) patch.due_date = input.dueDate;
  if (input.severity !== undefined) patch.severity = input.severity;
  if (input.suggestedAction !== undefined) patch.suggested_action = input.suggestedAction;

  await col.model.update(patch, { where: { issue_code: input.issueCode } });
  const updated = await col.model.findOne({ where: { issue_code: input.issueCode } });
  return mapRowToInsight(updated ?? { ...currentPlain, ...patch });
}
