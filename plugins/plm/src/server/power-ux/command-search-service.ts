import { projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import { hasFinancialViewRole, RD_FINANCIAL_VIEW_ROLES } from '../../shared/access-control/types';
import {
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_STATUS_LABELS,
  IPD_TASK_STATUS_LABELS,
  type IpdIssueSeverity,
  type IpdIssueStatus,
  type IpdTaskStatus,
} from '../../shared/ipd-ops/index';
import {
  COMMAND_SEARCH_GROUPS,
  COMMAND_SEARCH_READ_ROLES,
  CommandPaletteSearchSchema,
  MAX_COMMAND_SEARCH_PER_GROUP,
  type CommandPaletteSearchResponse,
  type CommandSearchGroup,
  type CommandSearchItem,
} from '../../shared/power-ux/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertPowerUxHasRole,
  isAdminRoleSet,
  PowerUxServiceError,
  sanitizeZeroPiiText,
  toPlain,
  type PowerUxActor,
} from './errors';

export const COMMAND_PALETTE_QUICK_ACTIONS: readonly CommandSearchItem[] = [
  {
    id: 'action:nav:projects',
    group: 'actions',
    title: '前往 · 研发项目',
    subtitle: 'IPD 项目列表与阶段看板',
    badge: '导航',
    navKey: 'projects',
    keywords: ['projects', '项目', 'ipd', '看板'],
  },
  {
    id: 'action:nav:tasks',
    group: 'actions',
    title: '前往 · 研发任务 (WBS)',
    subtitle: '父子任务树、优先级与批量编辑',
    badge: '导航',
    navKey: 'tasks',
    keywords: ['tasks', 'wbs', '任务', 'todo'],
  },
  {
    id: 'action:nav:issues',
    group: 'actions',
    title: '前往 · 问题与缺陷池',
    subtitle: '试产问题、软研缺陷、客诉与风险闭环',
    badge: '导航',
    navKey: 'issues',
    keywords: ['issues', 'bug', '问题', '缺陷', '客诉'],
  },
  {
    id: 'action:nav:timesheet',
    group: 'actions',
    title: '前往 · 每日工时',
    subtitle: '每日工时填报与驻场汇总',
    badge: '导航',
    navKey: 'timesheet',
    keywords: ['timesheet', '工时', '填报'],
  },
  {
    id: 'action:nav:plm-parts',
    group: 'actions',
    title: '前往 · PLM 物料主数据',
    subtitle: 'SAP 物料检索、工程属性与复用等级',
    badge: 'PLM',
    navKey: 'plm',
    plmTab: 'parts',
    keywords: ['plm', 'parts', 'sap', '物料', '料号'],
  },
  {
    id: 'action:nav:plm-bom',
    group: 'actions',
    title: '前往 · EBOM 结构树',
    subtitle: '多级 BOM 展开、反查与 NPI 草稿 BOM',
    badge: 'PLM',
    navKey: 'plm',
    plmTab: 'bom',
    keywords: ['ebom', 'bom', '结构树', '反查'],
  },
  {
    id: 'action:nav:plm-ecn',
    group: 'actions',
    title: '前往 · 变更管理 (ECR/ECN)',
    subtitle: '工程变更申请与 CCB 会签评审',
    badge: 'PLM',
    navKey: 'plm',
    plmTab: 'ecn',
    keywords: ['ecr', 'ecn', '变更', 'ccb'],
  },
  {
    id: 'action:nav:plm-cad',
    group: 'actions',
    title: '前往 · 受控电子仓与图档',
    subtitle: '3D STEP 看图、图纸包与水印外发',
    badge: 'PLM',
    navKey: 'plm',
    plmTab: 'cad',
    keywords: ['cad', 'step', '图档', '3d', '电子仓'],
  },
  {
    id: 'action:nav:cbb',
    group: 'actions',
    title: '前往 · CBB 货架',
    subtitle: '公共构建模块与优选标准件目录',
    badge: '规划',
    navKey: 'cbb',
    keywords: ['cbb', '货架', '复用', '优选'],
  },
  {
    id: 'action:nav:insights',
    group: 'actions',
    title: '前往 · 异常监控',
    subtitle: '三源对账缺口与 IPD 延期预警',
    badge: '异常监控',
    navKey: 'insights',
    keywords: ['insights', '异常监控', '洞察', '对账', '预警'],
  },
  {
    id: 'action:create:task',
    group: 'actions',
    title: '新建 · 研发任务',
    subtitle: '快速创建 WBS 任务并指派角色',
    badge: '新建',
    navKey: 'tasks',
    actionKey: 'create:task',
    keywords: ['new task', 'create task', '新建任务', '创建任务'],
  },
  {
    id: 'action:create:issue',
    group: 'actions',
    title: '新建 · 研发问题/缺陷',
    subtitle: '登记试产问题、缺陷或项目风险',
    badge: '新建',
    navKey: 'issues',
    actionKey: 'create:issue',
    keywords: ['new issue', 'create bug', '新建问题', '提缺陷'],
  },
  {
    id: 'action:nav:business-case',
    group: 'actions',
    title: '前往 · 商业论证',
    subtitle: '商业论证与 3 年财务模型（仅限经营财务角色）',
    badge: '经营',
    navKey: 'commercial',
    keywords: ['商业论证', 'business case', 'npv', 'irr'],
  },
  {
    id: 'action:nav:portfolio',
    group: 'actions',
    title: '前往 · 投资组合',
    subtitle: '产品线投资组合与经营总览（仅限经营财务角色）',
    badge: '经营',
    navKey: 'biz-overview',
    keywords: ['投资组合', 'portfolio', '经营总览'],
  },
  {
    id: 'action:nav:profitability',
    group: 'actions',
    title: '前往 · 盈利分析',
    subtitle: '上市 90 天实际盈利复盘分析（仅限经营财务角色）',
    badge: '经营',
    navKey: 'growth',
    keywords: ['盈利分析', 'profitability', '复盘', '毛利率'],
  },
];

const FINANCIAL_QUICK_ACTION_RE = /商业论证|投资组合|盈利分析|business\s*case|portfolio|profitability/i;

export function isFinancialQuickAction(item: CommandSearchItem): boolean {
  if (FINANCIAL_QUICK_ACTION_RE.test(item.title) || FINANCIAL_QUICK_ACTION_RE.test(item.subtitle ?? '')) {
    return true;
  }
  return (item.keywords ?? []).some((kw) => FINANCIAL_QUICK_ACTION_RE.test(kw));
}

/**
 * Escapes PostgreSQL LIKE/ILIKE wildcards (`\`, `%`, `_`) so user input is matched literally.
 */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function extractQueryRows(raw: unknown): Record<string, any>[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > 0 && Array.isArray(raw[0])) {
    return raw[0] as Record<string, any>[];
  }
  return raw as Record<string, any>[];
}

function matchQuickActions(
  q: string,
  limit: number,
  canViewBusinessFinancials: boolean,
): CommandSearchItem[] {
  const allowedActions = canViewBusinessFinancials
    ? COMMAND_PALETTE_QUICK_ACTIONS
    : COMMAND_PALETTE_QUICK_ACTIONS.filter((item) => !isFinancialQuickAction(item));
  const lower = q.toLowerCase();
  if (!lower) {
    return allowedActions.slice(0, limit);
  }
  const scored: Array<{ item: CommandSearchItem; rank: number }> = [];
  for (const item of allowedActions) {
    const titleLower = item.title.toLowerCase();
    const subLower = (item.subtitle ?? '').toLowerCase();
    const kwHit = (item.keywords ?? []).some((k) => k.toLowerCase().includes(lower));
    if (titleLower.includes(lower)) {
      scored.push({ item, rank: 0 });
    } else if (kwHit) {
      scored.push({ item, rank: 1 });
    } else if (subLower.includes(lower)) {
      scored.push({ item, rank: 2 });
    }
  }
  scored.sort((a, b) => a.rank - b.rank);
  return scored.slice(0, limit).map((s) => s.item);
}

function mapProjectHit(row: Record<string, any>): CommandSearchItem {
  const workItemId = sanitizeZeroPiiText(row.work_item_id);
  const name = sanitizeZeroPiiText(row.name) || workItemId || `项目#${row.id}`;
  const line = sanitizeZeroPiiText(row.line_name);
  const stage = sanitizeZeroPiiText(row.stage);
  return {
    id: `project:${row.id ?? workItemId}`,
    group: 'projects',
    title: name,
    subtitle: [line, workItemId].filter(Boolean).join(' · ') || 'IPD 研发项目',
    badge: stage || undefined,
    code: workItemId || undefined,
    navKey: 'projects',
    entityId: workItemId || Number(row.id ?? 0),
  };
}

function mapTaskHit(row: Record<string, any>): CommandSearchItem {
  const taskCode = sanitizeZeroPiiText(row.task_code);
  const title = sanitizeZeroPiiText(row.title) || taskCode || `任务#${row.id}`;
  const status = String(row.status ?? 'todo') as IpdTaskStatus;
  const statusLabel = IPD_TASK_STATUS_LABELS[status] ?? status;
  const priority = sanitizeZeroPiiText(row.priority);
  const phase = sanitizeZeroPiiText(row.phase);
  const projectId = sanitizeZeroPiiText(row.project_id);
  return {
    id: `task:${row.id}`,
    group: 'tasks',
    title,
    subtitle: [taskCode, projectId, phase, priority].filter(Boolean).join(' · '),
    badge: statusLabel,
    code: taskCode || undefined,
    navKey: 'tasks',
    entityId: Number(row.id ?? 0),
  };
}

function mapIssueHit(row: Record<string, any>): CommandSearchItem {
  const issueCode = sanitizeZeroPiiText(row.issue_code);
  const title = sanitizeZeroPiiText(row.title) || issueCode || `问题#${row.id}`;
  const severity = String(row.severity ?? 'S1') as IpdIssueSeverity;
  const status = String(row.status ?? 'open') as IpdIssueStatus;
  const sevLabel = IPD_ISSUE_SEVERITY_LABELS[severity] ?? severity;
  const statusLabel = IPD_ISSUE_STATUS_LABELS[status] ?? status;
  const productCode = sanitizeZeroPiiText(row.product_code);
  const projectId = sanitizeZeroPiiText(row.project_id);
  return {
    id: `issue:${row.id}`,
    group: 'issues',
    title,
    subtitle: [issueCode, sevLabel, productCode || projectId].filter(Boolean).join(' · '),
    badge: statusLabel,
    code: issueCode || undefined,
    navKey: 'issues',
    entityId: Number(row.id ?? 0),
  };
}

function mapPartHit(row: Record<string, any>): CommandSearchItem {
  const sapCode = sanitizeZeroPiiText(row.sap_code);
  const name = sanitizeZeroPiiText(row.name) || sapCode;
  const rev = sanitizeZeroPiiText(row.rev);
  const category = sanitizeZeroPiiText(row.category);
  const reuseGrade = sanitizeZeroPiiText(row.reuse_grade);
  const lifecycle = sanitizeZeroPiiText(row.lifecycle);
  return {
    id: `part:${sapCode || row.id}`,
    group: 'parts',
    title: sapCode ? `${sapCode} · ${name}` : name,
    subtitle: [category, rev ? `Rev ${rev}` : '', reuseGrade].filter(Boolean).join(' · '),
    badge: lifecycle || undefined,
    code: sapCode || undefined,
    navKey: 'plm',
    plmTab: 'parts',
    entityId: sapCode || Number(row.id ?? 0),
  };
}

async function searchProjects(
  db: Database,
  q: string,
  limit: number,
  includeTestProjects: boolean,
): Promise<CommandSearchItem[]> {
  const seq = (db as any)?.sequelize;
  if (!projectScope(db) && isPostgresDb(db) && seq && typeof seq.query === 'function') {
    const escaped = escapeLikePattern(q);
    const pattern = `%${escaped}%`;
    const testClause = includeTestProjects ? '' : 'AND COALESCE("is_test", FALSE) = FALSE';
    const sql = q
      ? `SELECT "id", "work_item_id", "name", "line_name", "stage", "status", "is_key_project", "is_test"
         FROM "rd_projects"
         WHERE deleted_at IS NULL AND ("name" ILIKE $1 ESCAPE '\\' OR "work_item_id" ILIKE $1 ESCAPE '\\' OR COALESCE("line_name", '') ILIKE $1 ESCAPE '\\' OR COALESCE("stage", '') ILIKE $1 ESCAPE '\\')
         ${testClause}
         ORDER BY "is_key_project" DESC, "id" DESC
         LIMIT $2`
      : `SELECT "id", "work_item_id", "name", "line_name", "stage", "status", "is_key_project", "is_test"
         FROM "rd_projects"
         WHERE deleted_at IS NULL AND 1 = 1 ${testClause}
         ORDER BY "is_key_project" DESC, "id" DESC
         LIMIT $1`;
    const raw = await seq.query(sql, { bind: q ? [pattern, limit] : [limit] });
    return extractQueryRows(raw).slice(0, limit).map((r) => mapProjectHit(toPlain(r)));
  }

  const col = db.getCollection('rd_projects');
  if (!col?.model) return [];
  const rows = (await col.model.findAll()).map(toPlain);
  const lower = q.toLowerCase();
  const filtered = rows.filter((r: Record<string, any>) => {
    if (r.deleted_at) return false;
    if (!includeTestProjects && r.is_test === true) return false;
    if (!lower) return true;
    return (
      String(r.name ?? '').toLowerCase().includes(lower) ||
      String(r.work_item_id ?? '').toLowerCase().includes(lower) ||
      String(r.line_name ?? '').toLowerCase().includes(lower) ||
      String(r.stage ?? '').toLowerCase().includes(lower)
    );
  });
  filtered.sort((a: any, b: any) => {
    if (Boolean(a.is_key_project) !== Boolean(b.is_key_project)) {
      return a.is_key_project ? -1 : 1;
    }
    return Number(b.id ?? 0) - Number(a.id ?? 0);
  });
  return filtered.slice(0, limit).map(mapProjectHit);
}

async function searchTasks(
  db: Database,
  q: string,
  limit: number,
): Promise<CommandSearchItem[]> {
  const seq = (db as any)?.sequelize;
  if (!projectScope(db) && isPostgresDb(db) && seq && typeof seq.query === 'function') {
    const pattern = `%${escapeLikePattern(q)}%`;
    const sql = q
      ? `SELECT "id", "task_code", "project_id", "phase", "title", "priority", "status", "owner_role"
         FROM "rd_ipd_tasks"
         WHERE deleted_at IS NULL AND ("task_code" ILIKE $1 ESCAPE '\\' OR "title" ILIKE $1 ESCAPE '\\' OR "project_id" ILIKE $1 ESCAPE '\\' OR "phase" ILIKE $1 ESCAPE '\\')
         ORDER BY "id" DESC
         LIMIT $2`
      : `SELECT "id", "task_code", "project_id", "phase", "title", "priority", "status", "owner_role"
         FROM "rd_ipd_tasks"
         WHERE deleted_at IS NULL ORDER BY "id" DESC
         LIMIT $1`;
    const raw = await seq.query(sql, { bind: q ? [pattern, limit] : [limit] });
    return extractQueryRows(raw).slice(0, limit).map((r) => mapTaskHit(toPlain(r)));
  }

  const col = db.getCollection('rd_ipd_tasks');
  if (!col?.model) return [];
  const rows = (await col.model.findAll()).map(toPlain);
  const lower = q.toLowerCase();
  const filtered = rows.filter((r: Record<string, any>) => {
    if (r.deleted_at) return false;
    if (!lower) return true;
    return (
      String(r.task_code ?? '').toLowerCase().includes(lower) ||
      String(r.title ?? '').toLowerCase().includes(lower) ||
      String(r.project_id ?? '').toLowerCase().includes(lower) ||
      String(r.phase ?? '').toLowerCase().includes(lower)
    );
  });
  filtered.sort((a: any, b: any) => Number(b.id ?? 0) - Number(a.id ?? 0));
  return filtered.slice(0, limit).map(mapTaskHit);
}

async function searchIssues(
  db: Database,
  q: string,
  limit: number,
): Promise<CommandSearchItem[]> {
  const seq = (db as any)?.sequelize;
  if (!projectScope(db) && isPostgresDb(db) && seq && typeof seq.query === 'function') {
    const pattern = `%${escapeLikePattern(q)}%`;
    const sql = q
      ? `SELECT "id", "issue_code", "project_id", "product_code", "title", "source_type", "severity", "status"
         FROM "rd_ipd_issues"
         WHERE deleted_at IS NULL AND ("issue_code" ILIKE $1 ESCAPE '\\' OR "title" ILIKE $1 ESCAPE '\\' OR COALESCE("product_code", '') ILIKE $1 ESCAPE '\\' OR "project_id" ILIKE $1 ESCAPE '\\')
         ORDER BY "id" DESC
         LIMIT $2`
      : `SELECT "id", "issue_code", "project_id", "product_code", "title", "source_type", "severity", "status"
         FROM "rd_ipd_issues"
         WHERE deleted_at IS NULL ORDER BY "id" DESC
         LIMIT $1`;
    const raw = await seq.query(sql, { bind: q ? [pattern, limit] : [limit] });
    return extractQueryRows(raw).slice(0, limit).map((r) => mapIssueHit(toPlain(r)));
  }

  const col = db.getCollection('rd_ipd_issues');
  if (!col?.model) return [];
  const rows = (await col.model.findAll()).map(toPlain);
  const lower = q.toLowerCase();
  const filtered = rows.filter((r: Record<string, any>) => {
    if (r.deleted_at) return false;
    if (!lower) return true;
    return (
      String(r.issue_code ?? '').toLowerCase().includes(lower) ||
      String(r.title ?? '').toLowerCase().includes(lower) ||
      String(r.product_code ?? '').toLowerCase().includes(lower) ||
      String(r.project_id ?? '').toLowerCase().includes(lower)
    );
  });
  filtered.sort((a: any, b: any) => Number(b.id ?? 0) - Number(a.id ?? 0));
  return filtered.slice(0, limit).map(mapIssueHit);
}

async function searchParts(
  db: Database,
  q: string,
  limit: number,
): Promise<CommandSearchItem[]> {
  const seq = (db as any)?.sequelize;
  if (isPostgresDb(db) && seq && typeof seq.query === 'function') {
    const escaped = escapeLikePattern(q);
    const containsPattern = `%${escaped}%`;
    const prefixPattern = `${escaped}%`;
    const sql = q
      ? `SELECT "id", "sap_code", "name", "rev", "category", "reuse_grade", "lifecycle"
         FROM "rd_plm_parts"
         WHERE ("sap_code" ILIKE $1 ESCAPE '\\' OR "name" ILIKE $1 ESCAPE '\\' OR COALESCE("category", '') ILIKE $1 ESCAPE '\\')
         ORDER BY CASE WHEN "sap_code" ILIKE $3 ESCAPE '\\' THEN 0 ELSE 1 END, "id" ASC
         LIMIT $2`
      : `SELECT "id", "sap_code", "name", "rev", "category", "reuse_grade", "lifecycle"
         FROM "rd_plm_parts"
         ORDER BY "id" DESC
         LIMIT $1`;
    const raw = await seq.query(sql, {
      bind: q ? [containsPattern, limit, prefixPattern] : [limit],
    });
    return extractQueryRows(raw).slice(0, limit).map((r) => mapPartHit(toPlain(r)));
  }

  const col = db.getCollection('rd_plm_parts');
  if (!col?.model) return [];
  const rows = (await col.model.findAll()).map(toPlain);
  const lower = q.toLowerCase();
  const filtered = rows.filter((r: Record<string, any>) => {
    if (!lower) return true;
    return (
      String(r.sap_code ?? '').toLowerCase().includes(lower) ||
      String(r.name ?? '').toLowerCase().includes(lower) ||
      String(r.category ?? '').toLowerCase().includes(lower)
    );
  });
  filtered.sort((a: any, b: any) => {
    if (lower) {
      const aPrefix = String(a.sap_code ?? '').toLowerCase().startsWith(lower) ? 0 : 1;
      const bPrefix = String(b.sap_code ?? '').toLowerCase().startsWith(lower) ? 0 : 1;
      if (aPrefix !== bPrefix) return aPrefix - bPrefix;
    }
    return Number(a.id ?? 0) - Number(b.id ?? 0);
  });
  return filtered.slice(0, limit).map(mapPartHit);
}

export async function searchCommandPalette(
  db: Database,
  input: unknown,
  actor: PowerUxActor,
): Promise<CommandPaletteSearchResponse> {
  assertPowerUxHasRole(
    actor,
    [...COMMAND_SEARCH_READ_ROLES, ...RD_FINANCIAL_VIEW_ROLES],
    '全局快捷检索',
  );

  const parsed = CommandPaletteSearchSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new PowerUxServiceError(
      'INVALID_COMMAND_SEARCH_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '快捷检索参数无效',
    );
  }

  const q = parsed.data.q;
  const limit = Math.min(parsed.data.limit, MAX_COMMAND_SEARCH_PER_GROUP);
  const enabledGroups = new Set<CommandSearchGroup>(
    parsed.data.groups && parsed.data.groups.length > 0
      ? parsed.data.groups
      : COMMAND_SEARCH_GROUPS,
  );
  const includeTestProjects = isAdminRoleSet(actor.roles);
  const canViewBusinessFinancials = hasFinancialViewRole(actor.roles);

  const [projects, tasks, issues, parts] = await Promise.all([
    enabledGroups.has('projects')
      ? searchProjects(db, q, limit, includeTestProjects)
      : Promise.resolve([]),
    enabledGroups.has('tasks') ? searchTasks(db, q, limit) : Promise.resolve([]),
    enabledGroups.has('issues') ? searchIssues(db, q, limit) : Promise.resolve([]),
    enabledGroups.has('parts') ? searchParts(db, q, limit) : Promise.resolve([]),
  ]);

  const actions = enabledGroups.has('actions')
    ? matchQuickActions(q, limit, canViewBusinessFinancials)
    : [];

  const groups: Record<CommandSearchGroup, CommandSearchItem[]> = {
    actions,
    projects,
    tasks,
    issues,
    parts,
  };

  const totalCount =
    actions.length + projects.length + tasks.length + issues.length + parts.length;

  return {
    query: q,
    limitPerGroup: limit,
    totalCount,
    groups,
  };
}
