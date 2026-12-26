import { isAttachmentUpload } from '../rate-limit';
import { createDraft, detailQuery, listQuery } from '../../plan-change/approval';
import { getPlanChange, listPlanChanges, savePlanDraft } from '../../plan-change/service';
import { projectPlans } from '../../ipd/stage-baseline-service';
import { canPlmAction, plmConstraints, plmRoles, hasPlmOverrides, type PlmPolicyAction } from '../../rbac-policy';
import { completionRates } from '../../ipd/ipd-mappers';
import type { IpdRiskRecord } from '../../../shared/ipd-ops/wave2a';
import { isPreResearchOwner, type OwnerIdentity } from '../../pre-research/auth';
import { preResearchTools } from './pre-research';
import { plmTools } from './plm-tools';
import { extendedDomainTools } from './extended-domain-tools';
import type { McpRolePolicy } from '../../../shared/adminConfig';
import {
  DeliverableDownload, SignedNodeRead,
  evaluateMcpRolePolicyAccess,
  ipdAgentTools,
  ipdReviewEventTools,
  loadRuntimeMcpRolePolicy,
  normalizeNodeKey,
} from './ipd-agent';
import { standupTools } from './standup';
import { engineeringTools } from './engineering';
import { parseVaultFileNote } from '../../../shared/plm/vault';
import { forProjectViewer, projectScope } from '../../project-scope';
import { projectSchedules } from '../../project-release';
import type { Database } from '@nocobase/database';
import type { IpdActor } from '../../../shared/ipd/index';
import type { WorkbenchActor } from '../../auth-helpers';
import {
  getBusinessCase,
  listBusinessCases,
} from '../../commercial-loop/business-case-service';
import { listPostLaunchReviews } from '../../commercial-loop/plr-service';
import {
  IpdServiceError,
  mapAuditRow,
  mapCommentRow,
  mapCriterionRow,
  mapDeliverableRow,
  mapProjectRow,
  mapWorkflowNodeRow,
  normalizeIpdDomainRoles,
  updateIpdProject,
  updateWorkflowNode,
} from '../../ipd/index';
import {
  createIpdIssue,
  listIpdIssues,
  transitionIpdIssue,
  updateIpdIssue,
} from '../../ipd-ops/issues-service';
import {
  createIpdRequirement,
  listIpdRequirements,
  updateIpdRequirement,
} from '../../ipd-ops/requirements-service';
import { listIpdReviewCriteria, listIpdReviewFlows } from '../../ipd-ops/reviews-service';
import { createIpdRisk, listIpdRisks, updateIpdRisk } from '../../ipd-ops/risks-service';
import { createIpdTask, listIpdTasks, mapTaskRow, updateIpdTask } from '../../ipd-ops/tasks-service';
import {
  createIpdTimesheet,
  listIpdTimesheets,
  updateIpdTimesheet,
} from '../../ipd-ops/timesheet-service';
import { scanZeroPiiStrict } from '../../pii-guard';
import type { NotificationApp } from '../../ipd/formal-review-materials';
import { listMembers, notifyTaskAssignee, parseTaskAssignment, resolveTaskAssignee } from '../member-directory';
import { buildProductActor, readTool, writeTool } from './domain-tool';
import { getRdDashboard, rdDashboardQuery } from '../../ipd-ops/rd-dashboard-service';
import {
  getProductDetail,
  listProductCatalog,
  listProductVersions,
  updateProduct,
  upsertProductVersion,
} from '../../product-workbench/product-catalog-service';
import { buildSnapshotFromDb } from '../../rd-service';
import { WRITE_INVALIDATION_NAMESPACES, type RdCacheNamespace, type RdReadCache } from '../../read-cache';
import {
  IPD_AGENT_ROLE, MCP_READ_ALLOWED_ROLES, McpServiceError,
  type McpActionKind,
  type McpAuthenticatedContext,
} from '../types';

export type McpToolAccessTier = 'read' | 'financial_read' | 'write' | 'product_write';

export interface McpToolExecutionResult {
  data: unknown;
  auditRecorded?: boolean;
  targetEntity: string;
  targetId: string;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  actionKind: McpActionKind;
  accessTier: McpToolAccessTier;
  targetEntity: string;
  ownerOnly?: boolean;
  allowedRoles?: readonly string[];
  policyAction?: PlmPolicyAction;
  invalidateNamespaces?: readonly RdCacheNamespace[];
  inputSchema: Record<string, unknown>;
  // Person names are rejected by default. Values of the arguments listed here are still scanned.
  personNameArgs?: readonly string[];
  execute: (
    db: Database,
    args: Record<string, unknown>,
    auth: McpAuthenticatedContext,
    signal: AbortSignal,
    app?: NotificationApp,
  ) => Promise<McpToolExecutionResult>;
}

function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, any> }).toJSON();
  }
  return row as Record<string, any>;
}

function asOptionalString(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asOptionalPositiveInt(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return v;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
    const n = Number(v.trim());
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return undefined;
}

function asOptionalBoolean(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  return undefined;
}

function assertZeroPiiArgs(args: Record<string, unknown>, toolName: string, nameArgs: readonly string[] = []): void {
  const violations = scanZeroPiiStrict(args)
    .filter(({ kind, path }) => kind !== 'forbidden_key' || !nameArgs.some(name => path === '$.' + name));
  if (violations.length > 0) {
    throw new McpServiceError(
      'ZERO_PII_VIOLATION',
      400,
      `工具 ${toolName} 入参触发零 PII 护栏：禁止提交邮箱、手机号或个人标识`,
      { violations },
    );
  }
}

function riskView({ ownerName, ownerDepartmentName, ...risk }: IpdRiskRecord) {
  return risk;
}

function buildWorkbenchActor(auth: McpAuthenticatedContext): WorkbenchActor {
  return {
    userId: auth.userId,
    name: auth.displayName,
  };
}

function buildIpdActor(auth: McpAuthenticatedContext): IpdActor {
  const authorizedRoles = normalizeIpdDomainRoles(auth.roles);
  const preferredOrder = plmConstraints.mcpPriority;
  const primaryRole =
    preferredOrder.find((r) => authorizedRoles.includes(r)) ??
    authorizedRoles[0] ??
    '研发工程师';
  return {
    userId: auth.userId,
    role: primaryRole,
    authorizedRoles,
  };
}

async function appendIpdNodeMcpAuditLog(
  db: Database,
  entry: {
    projectWorkItemId: string;
    nodeKey: string;
    action: string;
    actorUserId: string;
    actorRole: string;
    beforeJson?: Record<string, unknown> | null;
    afterJson?: Record<string, unknown> | null;
  },
): Promise<void> {
  const auditCol = db.getCollection?.('rd_node_audit_logs');
  if (!auditCol?.model || typeof auditCol.model.create !== 'function') return;
  await auditCol.model.create({
    project_work_item_id: entry.projectWorkItemId,
    node_key: entry.nodeKey,
    action: entry.action,
    actor_user_id: entry.actorUserId,
    actor_role: entry.actorRole,
    source_channel: 'mcp',
    before_json: entry.beforeJson ?? null,
    after_json: entry.afterJson ?? null,
    idempotency_key: null,
  });
}

async function loadProjectDetailForMcp(db: Database, projectId: string) {
  const cleanId = projectId.trim();
  if (!cleanId) {
    throw new IpdServiceError('INVALID_INPUT', 400, '缺少有效的项目编号（projectId）');
  }
  const projCol = db.getCollection('rd_projects');
  const nodeCol = db.getCollection('rd_workflow_nodes');
  if (!projCol || !nodeCol) {
    throw new IpdServiceError('COLLECTION_NOT_REGISTERED', 503, 'IPD 集合尚未初始化');
  }
  const projRow = await projCol.model.findOne({ where: { work_item_id: cleanId } });
  if (!projRow) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${cleanId}`, {
      projectId: cleanId,
    });
  }
  const projectRow = toPlainRow(projRow);
  const project = mapProjectRow(projectRow);
  const delivCol = db.getCollection('rd_node_deliverables');
  const critCol = db.getCollection('rd_prereview_checklists');
  const commentCol = db.getCollection('rd_node_comments');
  const auditCol = db.getCollection('rd_node_audit_logs');

  const [nodeRows, delivRows, critRows, commentRows, auditRows] = await Promise.all([
    nodeCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['id', 'ASC']] }),
    delivCol
      ? delivCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['id', 'ASC']] })
      : Promise.resolve([]),
    critCol
      ? critCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['sort_order', 'ASC']] })
      : Promise.resolve([]),
    commentCol
      ? commentCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['id', 'DESC']] })
      : Promise.resolve([]),
    auditCol
      ? auditCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['id', 'DESC']] })
      : Promise.resolve([]),
  ]);

  const now = Date.now();
  const [schedules, plans] = await Promise.all([
    projectSchedules(db, [projectRow], nodeRows, now), projectPlans(db, [projectRow], nodeRows, now, auditRows),
  ]);
  const release = schedules.get(cleanId)!;
  return {
    project: { ...project, ...plans.get(cleanId), ...completionRates(nodeRows.map(toPlainRow)), plannedReleaseDate: release.rel, od: release.od },
    nodes: nodeRows.map((r: unknown) => mapWorkflowNodeRow(toPlainRow(r))),
    deliverables: delivRows.map((r: unknown) => mapDeliverableRow(toPlainRow(r))),
    criteria: critRows.map((r: unknown) => mapCriterionRow(toPlainRow(r))),
    comments: commentRows.slice(0, 30).map((r: unknown) => mapCommentRow(toPlainRow(r))),
    auditLogs: auditRows.slice(0, 30).map((r: unknown) => mapAuditRow(toPlainRow(r))),
  };
}

const assigneeProperties = {
  assigneeUserId: { type: 'integer', minimum: 1, description: '执行人用户 ID，可用 ipd_member_directory_list 查询' },
  assigneeName: { type: 'string', description: '执行人姓名，须与启用成员完全一致，重名时改传 assigneeUserId' },
  notifyAssignee: { type: 'boolean', default: true, description: '执行人不是操作人时发送飞书指派提醒' },
};

/**
 * Complete governed MCP tool catalog.
 * HARD-BLOCKED REDLINES (NEVER REGISTERED):
 * - 项目软删除、批量删除与回收站恢复永久禁止经 MCP 调用
 * - ZERO hard-delete / drop tools
 * - ZERO access-control / role / allowlist mutation tools
 * - ZERO system-config / sunset-command tools
 * - ZERO MCP key creation/revocation tools
 */
const definitions: readonly McpToolDefinition[] = [
  readTool({
    name: 'plm_get_rd_dashboard', policyAction: 'ipd.read', targetEntity: 'rd_projects',
    description: '只读查询可见项目的研发看板。可按模块和产品线编码或名称筛选，人员编号仅在本次结果有效。',
  }, rdDashboardQuery, (db, args, auth) => getRdDashboard(db, args, auth)),
  readTool({
    name: 'ipd_plan_changes_list', policyAction: 'ipd.read', targetEntity: 'rd_plan_change_requests',
    description: '按项目及申请状态列出可见计划变更。',
  }, listQuery, listPlanChanges),
  readTool({
    name: 'ipd_plan_change_detail', policyAction: 'ipd.read', targetEntity: 'rd_plan_change_requests',
    description: '按项目与申请单号查询计划变更明细和审批进度。',
  }, detailQuery, getPlanChange),
  writeTool({
    name: 'ipd_plan_change_draft_create', policyAction: 'ipd.write', targetEntity: 'rd_plan_change_requests',
    description: '按项目锁版本创建受控评审延期草稿，仅可起草。提交与审批须由本人在工作台完成。',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdPlanChangeSaveDraft,
  }, createDraft, async (db, args, auth, tx) => {
    const data = await savePlanDraft(db, args, buildIpdActor(auth), tx);
    return { data, targetId: String(data.requestNo) };
  }),
  ...preResearchTools,
  ...plmTools,
  ...extendedDomainTools,
  ...ipdAgentTools,
  ...ipdReviewEventTools,
  ...engineeringTools,
  ...standupTools,
  // ==================== 1. IPD Projects & Nodes (Read) ====================
  {
    name: 'ipd_projects_list',
    description: '查询 IPD 项目列表，含项目级别、计划完成率、预警等级、计分明细与阶段基线，支持按关键词、产品线、阶段或状态筛选。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_projects',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: '按项目名称、编号或产品线模糊检索' },
        lineName: { type: 'string', description: '按产品线精确过滤' },
        stage: { type: 'string', description: '按当前阶段过滤' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: '返回条数上限（默认 50）' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const snapshot = await buildSnapshotFromDb(db, Date.now(), 'projects');
      const q = asOptionalString(args.q)?.toLowerCase() ?? '';
      const lineName = asOptionalString(args.lineName);
      const stage = asOptionalString(args.stage);
      const limit = Math.min(asOptionalPositiveInt(args.limit) ?? 50, 200);
      const filtered = snapshot.projects.filter((p) => {
        if (lineName && p.ln !== lineName) return false;
        if (stage && p.st !== stage) return false;
        if (q) {
          const hay = `${p.id} ${p.n} ${p.ln} ${p.st}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const page = filtered.slice(0, limit);
      const groups = new Map<string, Record<string, unknown>[]>();
      if (page.length) {
        const nodes = await db.getCollection('rd_workflow_nodes')!.model.findAll({
          where: { project_work_item_id: page.map(p => p.id) },
          attributes: ['project_work_item_id', 'status', 'is_summary', 'is_tailored_out', 'archived'],
        });
        for (const raw of nodes) {
          const row = toPlainRow(raw);
          const group = groups.get(row.project_work_item_id) ?? [];
          group.push(row);
          groups.set(row.project_work_item_id, group);
        }
      }
      return {
        data: {
          total: filtered.length,
          items: page.map(p => ({ ...p, ...completionRates(groups.get(p.id) ?? []) })),
          fetchedAt: snapshot.fetchedAt,
        },
        targetEntity: 'rd_projects',
        targetId: lineName ?? stage ?? '',
      };
    },
  },

  {
    name: 'ipd_project_detail',
    description: '获取单个 IPD 研发项目的详情（含项目级别、计划完成率、预警等级、计分明细、阶段基线、lockVersion、本地防覆盖字段、流程节点、交付物及审计轨迹）。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_projects',
    inputSchema: {
      type: 'object',
      required: ['projectId'],
      properties: {
        projectId: { type: 'string', description: '项目 work_item_id（如 NAT-... 或同步项目编号）' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const projectId = asOptionalString(args.projectId) ?? '';
      const detail = await loadProjectDetailForMcp(db, projectId);
      return {
        data: detail,
        targetEntity: 'rd_projects',
        targetId: projectId,
      };
    },
  },

  // ==================== 2. IPD Tasks (Read) ====================
  {
    name: 'ipd_tasks_list',
    description: '查询 IPD 项目 WBS 任务与子任务清单，支持按项目、阶段、状态、优先级或关键词过滤。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_ipd_tasks',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        phase: { type: 'string' },
        status: { type: 'string' },
        priority: { type: 'string' },
        taskType: { type: 'string' },
        mine: { type: 'boolean', description: '仅查看分配给当前账号的任务' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const result = await listIpdTasks(
        db,
        {
          projectId: asOptionalString(args.projectId),
          phase: asOptionalString(args.phase),
          status: asOptionalString(args.status) as any,
          priority: asOptionalString(args.priority) as any,
          taskType: asOptionalString(args.taskType) as any,
          mine: asOptionalBoolean(args.mine),
          q: asOptionalString(args.q),
        },
        buildWorkbenchActor(auth),
      );
      return {
        data: result,
        targetEntity: 'rd_ipd_tasks',
        targetId: asOptionalString(args.projectId) ?? '',
      };
    },
  },

  {
    name: 'ipd_member_directory_list',
    description: '查询可指派的启用工作台成员，支持按姓名模糊匹配或按有权访问的项目过滤。仅返回用户 ID、姓名、部门和角色。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'users',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '姓名关键词' },
        projectId: { type: 'string', description: '仅返回该项目的成员' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: '返回条数上限（默认 50）' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const projectId = asOptionalString(args.projectId);
      const data = await listMembers(db, {
        keyword: asOptionalString(args.keyword),
        projectId,
        limit: Math.min(asOptionalPositiveInt(args.limit) ?? 50, 200),
      });
      return { data, targetEntity: 'users', targetId: projectId ?? '' };
    },
  },

  // ==================== 3. IPD Requirements & Risks (Read) ====================
  {
    name: 'ipd_requirements_list',
    description: '查询 IPD 研发需求列表，支持按项目、层级、来源、优先级、状态或关键词过滤。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_ipd_requirements',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        reqLayer: { type: 'string' },
        source: { type: 'string' },
        priority: { type: 'string' },
        status: { type: 'string' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const result = await listIpdRequirements(db, {
        projectId: asOptionalString(args.projectId),
        reqLayer: asOptionalString(args.reqLayer) as any,
        source: asOptionalString(args.source) as any,
        priority: asOptionalString(args.priority) as any,
        status: asOptionalString(args.status) as any,
        q: asOptionalString(args.q),
      });
      return {
        data: result,
        targetEntity: 'rd_ipd_requirements',
        targetId: asOptionalString(args.projectId) ?? '',
      };
    },
  },

  {
    name: 'ipd_risks_list',
    description: '查询 IPD 项目风险台账，支持按项目、风险等级、状态或关键词过滤。返回 probability、impact 及只读 linkedTaskId、linkedTaskCode。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_ipd_risks',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        riskLevel: { type: 'string' },
        status: { type: 'string' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const result = await listIpdRisks(db, {
        projectId: asOptionalString(args.projectId),
        riskLevel: asOptionalString(args.riskLevel) as any,
        status: asOptionalString(args.status) as any,
        q: asOptionalString(args.q),
      });
      return {
        data: { ...result, items: result.items.map(riskView) },
        targetEntity: 'rd_ipd_risks',
        targetId: asOptionalString(args.projectId) ?? '',
      };
    },
  },

  // ==================== 4. IPD Issues & Reviews (Read) ====================
  {
    name: 'ipd_issues_list',
    description: '查询研发问题与缺陷列表，支持按项目、产品编码、来源、严重度、状态或关键词过滤。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_ipd_issues',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        productCode: { type: 'string' },
        sourceType: { type: 'string' },
        severity: { type: 'string' },
        status: { type: 'string' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const result = await listIpdIssues(db, {
        projectId: asOptionalString(args.projectId),
        productCode: asOptionalString(args.productCode),
        sourceType: asOptionalString(args.sourceType) as any,
        severity: asOptionalString(args.severity) as any,
        status: asOptionalString(args.status) as any,
        q: asOptionalString(args.q),
      });
      return {
        data: result,
        targetEntity: 'rd_ipd_issues',
        targetId: asOptionalString(args.projectId) ?? '',
      };
    },
  },

  {
    name: 'ipd_reviews_list',
    description: '查询 IPD 阶段评审流转进度与可选的 6 阶段标准评审要素库。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_workflow_nodes',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        stage: { type: 'string' },
        status: { type: 'string' },
        q: { type: 'string' },
        includeCriteria: { type: 'boolean', description: '是否同时返回 6 阶段标准交付物与否决项清单' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const flows = await listIpdReviewFlows(db, {
        projectId: asOptionalString(args.projectId),
        stage: asOptionalString(args.stage) as any,
        status: asOptionalString(args.status) as any,
        q: asOptionalString(args.q),
      });
      const criteria = args.includeCriteria === true
        ? await listIpdReviewCriteria(db, {
            stage: asOptionalString(args.stage) as any,
            q: asOptionalString(args.q),
          })
        : undefined;
      return {
        data: criteria ? { flows, criteria } : { flows },
        targetEntity: 'rd_workflow_nodes',
        targetId: asOptionalString(args.projectId) ?? '',
      };
    },
  },

  // ==================== 5. IPD Timesheet (Read, strictly self-scoped) ====================
  {
    name: 'ipd_timesheet_list',
    description: '查询本人名下的研发工时记录（严格限定为当前密钥所属账号）。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_ipd_timesheets',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        startDate: { type: 'string', description: '开始日期 YYYY-MM-DD' },
        endDate: { type: 'string', description: '结束日期 YYYY-MM-DD' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const result = await listIpdTimesheets(
        db,
        {
          projectId: asOptionalString(args.projectId),
          startDate: asOptionalString(args.startDate),
          endDate: asOptionalString(args.endDate),
          q: asOptionalString(args.q),
          submittedByUserId: auth.userId,
        },
        buildWorkbenchActor(auth),
        // Enforce strict self-only scope via MCP
        [],
      );
      return {
        data: result,
        targetEntity: 'rd_ipd_timesheets',
        targetId: auth.userId,
      };
    },
  },

  // ==================== 6. Product Catalog (Read) ====================
  {
    name: 'product_catalog_list',
    description: '查询产品工作台产品目录，支持按产品线编码、生命周期类型/阶段或关键词筛选。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_products',
    inputSchema: {
      type: 'object',
      properties: {
        planning_line_code: { type: 'string' },
        lifecycle_kind: { type: 'string' },
        lifecycle_stage: { type: 'string' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const result = await listProductCatalog(db, buildProductActor(auth), {
        planning_line_code: asOptionalString(args.planning_line_code),
        lifecycle_kind: asOptionalString(args.lifecycle_kind),
        lifecycle_stage: asOptionalString(args.lifecycle_stage),
        q: asOptionalString(args.q),
      });
      return {
        data: result,
        targetEntity: 'rd_products',
        targetId: asOptionalString(args.planning_line_code) ?? '',
      };
    },
  },

  {
    name: 'product_detail_get',
    description: '按 id 或 product_code 获取单个产品的详细信息（含版本与关联项目）。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_products',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        product_code: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const id = asOptionalPositiveInt(args.id);
      const product_code = asOptionalString(args.product_code);
      const result = await getProductDetail(db, buildProductActor(auth), { id, product_code });
      return {
        data: result,
        targetEntity: 'rd_products',
        targetId: product_code ?? (id ? String(id) : ''),
      };
    },
  },

  {
    name: 'product_versions_list',
    description: '查询产品版本列表，支持按 product_id、version_track 或 status 过滤。',
    actionKind: 'read',
    accessTier: 'read',
    targetEntity: 'rd_product_versions',
    inputSchema: {
      type: 'object',
      properties: {
        product_id: { type: 'integer', minimum: 1 },
        version_track: { type: 'string' },
        status: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const product_id = asOptionalPositiveInt(args.product_id);
      const result = await listProductVersions(db, {
        product_id,
        version_track: asOptionalString(args.version_track),
        status: asOptionalString(args.status),
      });
      return {
        data: result,
        targetEntity: 'rd_product_versions',
        targetId: product_id ? String(product_id) : '',
      };
    },
  },

  // ==================== 7. Financial-Isolated Commercial Domain (Read, RD_FINANCIAL_VIEW_ROLES ONLY) ====================
  {
    name: 'biz_cases_list',
    description: '【财务受控域】查询商业论证台账列表（仅限授权财务视图角色可见与调用）。',
    actionKind: 'read',
    accessTier: 'financial_read',
    targetEntity: 'rd_business_cases',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'integer', minimum: 1 },
        project_code: { type: 'string' },
        product_line: { type: 'string' },
        scenario: { type: 'string' },
        status: { type: 'string' },
        q: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const result = await listBusinessCases(db, {
        project_id: asOptionalPositiveInt(args.project_id),
        project_code: asOptionalString(args.project_code),
        product_line: asOptionalString(args.product_line),
        scenario: asOptionalString(args.scenario) as any,
        status: asOptionalString(args.status) as any,
        q: asOptionalString(args.q),
      });
      return {
        data: result,
        targetEntity: 'rd_business_cases',
        targetId: asOptionalString(args.project_code) ?? '',
      };
    },
  },

  {
    name: 'biz_case_get',
    description: '【财务受控域】按 ID 获取单个商业论证财务测算详情（仅限授权财务视图角色可见与调用）。',
    actionKind: 'read',
    accessTier: 'financial_read',
    targetEntity: 'rd_business_cases',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const id = asOptionalPositiveInt(args.id) ?? 0;
      const result = await getBusinessCase(db, id);
      return {
        data: result,
        targetEntity: 'rd_business_cases',
        targetId: String(id),
      };
    },
  },

  {
    name: 'biz_plr_list',
    description: '【财务受控域】查询上市后商业复盘（PLR）列表（仅限授权财务视图角色可见与调用）。',
    actionKind: 'read',
    accessTier: 'financial_read',
    targetEntity: 'rd_post_launch_reviews',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'integer', minimum: 1 },
        product_id: { type: 'integer', minimum: 1 },
        business_case_id: { type: 'integer', minimum: 1 },
        review_window: { type: 'string' },
        verdict: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args) {
      const result = await listPostLaunchReviews(db, {
        project_id: asOptionalPositiveInt(args.project_id),
        product_id: asOptionalPositiveInt(args.product_id),
        business_case_id: asOptionalPositiveInt(args.business_case_id),
        review_window: asOptionalString(args.review_window) as any,
        verdict: asOptionalString(args.verdict) as any,
      });
      return {
        data: result,
        targetEntity: 'rd_post_launch_reviews',
        targetId: asOptionalPositiveInt(args.project_id)
          ? String(args.project_id)
          : '',
      };
    },
  },

  // ==================== 8. Controlled Write Tools (WORKBENCH_WRITE_ALLOWED_ROLES + CAS + Zero-PII + local_edited_fields) ====================
  {
    name: 'ipd_project_update',
    description:
      '受控更新 IPD 研发项目基础信息（支持原生与飞书同步项目；必须提供 expectedLockVersion，自动登记 local_edited_fields 防覆盖保护并写审计）。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_projects',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdProjectUpdate,
    inputSchema: {
      type: 'object',
      required: ['projectId', 'expectedLockVersion'],
      properties: {
        projectId: { type: 'string', description: '项目 work_item_id' },
        expectedLockVersion: { type: 'integer', minimum: 1, description: '乐观锁版本号（须先查询获取）' },
        lockVersion: { type: 'integer', minimum: 1, description: 'expectedLockVersion 的兼容别名' },
        name: { type: 'string' },
        stage: { type: 'string' },
        status: { type: 'string', enum: ['open', 'done', 'archived'] },
        lineName: { type: 'string' },
        plannedReleaseDate: { type: ['string', 'null'] },
        pvtDate: { type: ['string', 'null'] },
        lpdtRoleCode: { type: ['string', 'null'] },
        projectMembers: { type: 'array', items: { type: 'string' }, maxItems: 200 },
        isKeyProject: { type: 'boolean' },
        projectCategory: { type: 'string', enum: ['进行中', '维护中', '已结项', '已暂停'] },
        grade: { type: 'string', enum: ['S', 'A', 'B'] },
        planningProductCode: { type: ['string', 'null'] },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const { lockVersion, ...rest } = args;
      const payload = {
        ...rest,
        expectedLockVersion: rest.expectedLockVersion ?? lockVersion,
      };
      const ipdActor = buildIpdActor(auth);
      const result = await updateIpdProject(db, payload as any, ipdActor);
      await appendIpdNodeMcpAuditLog(db, {
        projectWorkItemId: result.project.workItemId,
        nodeKey: '__project__',
        action: 'mcp_project_updated',
        actorUserId: auth.userId,
        actorRole: ipdActor.role,
        beforeJson: result.auditLog.beforeJson,
        afterJson: {
          ...(result.auditLog.afterJson ?? {}),
          keyId: auth.keyId,
          changedFields: result.changedFields,
        },
      });
      return {
        data: result,
        targetEntity: 'rd_projects',
        targetId: result.project.workItemId,
      };
    },
  },

  {
    name: 'ipd_node_update',
    description: '受控更新原生 IPD 流程节点状态/排期/责任角色（必须提供 expectedLockVersion）。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_workflow_nodes',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdNodeUpdate,
    inputSchema: {
      type: 'object',
      required: ['projectId', 'nodeKey', 'expectedLockVersion'],
      properties: {
        projectId: { type: 'string' },
        nodeKey: { type: 'string' },
        expectedLockVersion: { type: 'integer', minimum: 1 },
        status: { type: 'string', enum: ['not_started', 'in_progress', 'pre_review', 'done', 'blocked'] },
        ownerRole: { type: 'string' },
        plannedStart: { type: ['string', 'null'] },
        plannedEnd: { type: ['string', 'null'] },
        actualStart: { type: ['string', 'null'] },
        actualEnd: { type: ['string', 'null'] },
        isTailoredOut: { type: 'boolean' },
        note: { type: 'string' },
        idempotencyKey: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const ipdActor = buildIpdActor(auth);
      const nodeKey = normalizeNodeKey(asOptionalString(args.nodeKey) ?? '');
      const result = await updateWorkflowNode(db, { ...args, nodeKey } as any, ipdActor);
      if (!result.idempotentReplay) {
        await appendIpdNodeMcpAuditLog(db, {
          projectWorkItemId: result.node.projectWorkItemId,
          nodeKey: result.node.nodeKey,
          action: 'mcp_node_updated',
          actorUserId: auth.userId,
          actorRole: ipdActor.role,
          beforeJson: result.auditLog.beforeJson,
          afterJson: {
            ...(result.auditLog.afterJson ?? {}),
            keyId: auth.keyId,
          },
        });
      }
      return {
        data: result,
        targetEntity: 'rd_workflow_nodes',
        targetId: `${result.node.projectWorkItemId}:${result.node.nodeKey}`,
      };
    },
  },

  {
    name: 'ipd_task_create',
    description: '在指定 IPD 项目下创建 WBS 研发任务或子任务，可指定执行人（未指定时归属创建人）。',
    personNameArgs: ['assigneeName'],
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_tasks',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdTasksCreate,
    inputSchema: {
      type: 'object',
      required: ['projectId', 'title'],
      properties: {
        projectId: { type: 'string' },
        title: { type: 'string' },
        parentTaskId: { type: ['integer', 'null'] },
        phase: { type: 'string' },
        taskType: { type: 'string' },
        priority: { type: 'string' },
        status: { type: 'string' },
        ownerRole: { type: 'string' },
        ...assigneeProperties,
        plannedStart: { type: ['string', 'null'] },
        plannedEnd: { type: ['string', 'null'] },
        estimatedHours: { type: ['number', 'null'] },
        requirementId: { type: ['string', 'null'] },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth, _signal, app) {
      const { payload, selection, notify } = parseTaskAssignment(args);
      // Check the project before the directory so outsiders cannot probe member names.
      if (selection) await projectScope(db)?.requireProject(args.projectId);
      const assignee = selection && await resolveTaskAssignee(db, selection, auth);
      const created = await createIpdTask(db, { ...payload, ...assignee }, buildWorkbenchActor(auth),
        undefined, undefined, false);
      const ipdActor = buildIpdActor(auth);
      await appendIpdNodeMcpAuditLog(db, {
        projectWorkItemId: created.projectId,
        nodeKey: '__task__',
        action: 'mcp_task_created',
        actorUserId: auth.userId,
        actorRole: ipdActor.role,
        afterJson: {
          keyId: auth.keyId,
          taskId: created.id,
          taskCode: created.taskCode,
          title: created.title,
          ...(selection && { assigneeUserId: created.assigneeUserId }),
        },
      });
      if (notify) notifyTaskAssignee(db, app, created, auth.userId);
      return {
        data: created,
        targetEntity: 'rd_ipd_tasks',
        targetId: String(created.id),
      };
    },
  },

  {
    name: 'ipd_task_update',
    description:
      '受控更新 IPD 研发任务（支持原生与飞书同步任务，可改派执行人；必须提供 id 与 lockVersion，自动登记 local_edited_fields 防覆盖保护）。',
    personNameArgs: ['assigneeName'],
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_tasks',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdTasksUpdate,
    inputSchema: {
      type: 'object',
      required: ['id', 'lockVersion'],
      properties: {
        id: { type: 'integer', minimum: 1 },
        lockVersion: { type: 'integer', minimum: 1 },
        title: { type: 'string' },
        phase: { type: 'string' },
        taskType: { type: 'string' },
        priority: { type: 'string' },
        status: { type: 'string' },
        ownerRole: { type: 'string' },
        ...assigneeProperties,
        plannedStart: { type: ['string', 'null'] },
        plannedEnd: { type: ['string', 'null'] },
        actualEnd: { type: ['string', 'null'] },
        estimatedHours: { type: ['number', 'null'] },
        loggedHours: { type: ['number', 'null'] },
        requirementId: { type: ['string', 'null'] },
        parentTaskId: { type: ['integer', 'null'] },
        projectId: { type: 'string' },
        forceClose: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth, _signal, app) {
      const id = asOptionalPositiveInt(args.id) ?? 0;
      const { payload: { id: _id, ...patch }, selection, notify } = parseTaskAssignment(args);
      let previous: ReturnType<typeof mapTaskRow> | undefined;
      if (selection) {
        const row = toPlainRow(await db.getCollection('rd_ipd_tasks')!.model.findOne({ where: { id } }));
        if (row.id) {
          // An assignee can edit a task without project access. Reassigning it requires that access.
          await projectScope(db)?.requireProject(row.project_id);
          previous = mapTaskRow(row);
          Object.assign(patch, await resolveTaskAssignee(db, selection));
        }
      }
      const updated = await updateIpdTask(db, id, patch, buildWorkbenchActor(auth));
      const ipdActor = buildIpdActor(auth);
      await appendIpdNodeMcpAuditLog(db, {
        projectWorkItemId: updated.projectId,
        nodeKey: '__task__',
        action: 'mcp_task_updated',
        actorUserId: auth.userId,
        actorRole: ipdActor.role,
        afterJson: {
          keyId: auth.keyId,
          taskId: updated.id,
          taskCode: updated.taskCode,
          status: updated.status,
          lockVersion: updated.lockVersion,
          localEditedFields: updated.localEditedFields ?? [],
          ...(selection && { assigneeUserId: updated.assigneeUserId }),
        },
      });
      if (notify && selection && (updated.assigneeUserId !== previous?.assigneeUserId ||
          (!updated.assigneeUserId && (updated.assigneeName !== previous?.assigneeName ||
            updated.assigneeDepartmentName !== previous?.assigneeDepartmentName)))) {
        notifyTaskAssignee(db, app, updated, auth.userId);
      }
      return {
        data: updated,
        targetEntity: 'rd_ipd_tasks',
        targetId: String(updated.id),
      };
    },
  },

  {
    name: 'ipd_requirement_upsert',
    description: '创建或更新 IPD 研发需求（传入 id 与 lockVersion 时为更新，否则为新建）。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_requirements',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdRequirementsUpdate,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        lockVersion: { type: 'integer', minimum: 1 },
        projectId: { type: ['string', 'null'] },
        parentReqId: { type: ['integer', 'null'] },
        reqLayer: { type: 'string' },
        source: { type: 'string' },
        priority: { type: 'string' },
        status: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const id = asOptionalPositiveInt(args.id);
      const actor = buildWorkbenchActor(auth);
      if (id !== undefined) {
        const { id: _id, ...patch } = args;
        const updated = await updateIpdRequirement(db, id, patch, actor);
        return { data: updated, targetEntity: 'rd_ipd_requirements', targetId: String(updated.id) };
      }
      const created = await createIpdRequirement(db, args, actor);
      return { data: created, targetEntity: 'rd_ipd_requirements', targetId: String(created.id) };
    },
  },

  {
    name: 'ipd_risk_upsert',
    description: '创建或更新 IPD 项目风险（传入 id 与 lockVersion 时为更新，否则为新建）。概率或影响为 null 表示未评估，linkedTaskId、linkedTaskCode 仅供返回。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_risks',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdRisksUpdate,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        lockVersion: { type: 'integer', minimum: 1 },
        projectId: { type: ['string', 'null'] },
        title: { type: 'string' },
        description: { type: 'string' },
        riskLevel: { type: 'string' },
        probability: { type: ['string', 'null'], enum: ['low', 'medium', 'high', null] },
        impact: { type: ['string', 'null'], enum: ['low', 'medium', 'high', null] },
        mitigationPlan: { type: 'string' },
        ownerRole: { type: 'string', maxLength: 80 },
        ownerUserId: { type: ['string', 'null'], maxLength: 64 },
        verificationNode: { type: ['string', 'null'], maxLength: 120 },
        dueDate: { type: ['string', 'null'] },
        status: { type: 'string' },
        forceClose: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const id = asOptionalPositiveInt(args.id);
      const actor = buildWorkbenchActor(auth);
      if (id !== undefined) {
        const { id: _id, ...patch } = args;
        const updated = await updateIpdRisk(db, id, patch, actor);
        return { data: riskView(updated), targetEntity: 'rd_ipd_risks', targetId: String(updated.id) };
      }
      const created = await createIpdRisk(db, args, actor);
      return { data: riskView(created), targetEntity: 'rd_ipd_risks', targetId: String(created.id) };
    },
  },

  {
    name: 'ipd_issue_create',
    description: '创建研发问题或缺陷记录。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_issues',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdIssuesCreate,
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        sourceType: { type: 'string' },
        severity: { type: 'string' },
        projectId: { type: 'string' },
        productCode: { type: 'string' },
        reproSteps: { type: 'string' },
        rootCause: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const created = await createIpdIssue(db, args, buildWorkbenchActor(auth));
      return {
        data: created,
        targetEntity: 'rd_ipd_issues',
        targetId: String(created.id),
      };
    },
  },

  {
    name: 'ipd_issue_transition',
    description: '流转研发问题状态或补充根因分析（必须提供 id 与 lockVersion）。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_issues',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdIssuesTransition,
    inputSchema: {
      type: 'object',
      required: ['id', 'lockVersion'],
      properties: {
        id: { type: 'integer', minimum: 1 },
        lockVersion: { type: 'integer', minimum: 1 },
        targetStatus: { type: 'string' },
        status: { type: 'string' },
        rootCause: { type: 'string' },
        severity: { type: 'string' },
        title: { type: 'string' },
        forceClose: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const id = asOptionalPositiveInt(args.id) ?? 0;
      const actor = buildWorkbenchActor(auth);
      if (args.targetStatus !== undefined) {
        const updated = await transitionIpdIssue(
          db,
          id,
          {
            targetStatus: args.targetStatus,
            ...(args.rootCause !== undefined ? { rootCause: args.rootCause } : {}),
            ...(args.forceClose !== undefined ? { forceClose: args.forceClose } : {}),
            lockVersion: args.lockVersion,
          },
          actor,
        );
        return { data: updated, targetEntity: 'rd_ipd_issues', targetId: String(updated.id) };
      }
      const { id: _id, ...patch } = args;
      const updated = await updateIpdIssue(db, id, patch, actor);
      return { data: updated, targetEntity: 'rd_ipd_issues', targetId: String(updated.id) };
    },
  },

  {
    name: 'ipd_timesheet_log',
    description: '填报或更新本人名下的每日研发工时（严格限定本人 userId 作用域，单日上限 24 小时）。',
    actionKind: 'write',
    accessTier: 'write',
    targetEntity: 'rd_ipd_timesheets',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdTimesheetCreate,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1, description: '更新已有工时记录时必传' },
        lockVersion: { type: 'integer', minimum: 1, description: '更新已有工时记录时必传' },
        entryDate: { type: 'string', description: '日期 YYYY-MM-DD' },
        projectId: { type: 'string' },
        projectName: { type: 'string' },
        department: { type: 'string' },
        workType: { type: 'string' },
        category: { type: 'string' },
        hours: { type: 'number', minimum: 0.25, maximum: 24 },
        onsiteType: { type: 'string' },
        transitHours: { type: 'number', minimum: 0, maximum: 24 },
        summary: { type: 'string' },
        taskId: { type: ['integer', 'null'] },
        taskCode: { type: ['string', 'null'] },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const actor = buildWorkbenchActor(auth);
      const id = asOptionalPositiveInt(args.id);
      if (id !== undefined) {
        const { id: _id, ...patch } = args;
        // Pass empty actorRoles so MCP timesheet updates are strictly self-only (caller userId)
        const updated = await updateIpdTimesheet(db, id, patch, actor, []);
        return { data: updated, targetEntity: 'rd_ipd_timesheets', targetId: String(updated.id) };
      }
      const created = await createIpdTimesheet(db, args, actor);
      return { data: created, targetEntity: 'rd_ipd_timesheets', targetId: String(created.id) };
    },
  },

  // ==================== 9. Product Catalog Writes (PRODUCT_WORKBENCH_WRITE_ROLES) ====================
  {
    name: 'product_update',
    description: '受控更新产品目录主档属性（必须提供 id 与 expected_lock_version）。',
    actionKind: 'write',
    accessTier: 'product_write',
    targetEntity: 'rd_products',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.productUpdate,
    inputSchema: {
      type: 'object',
      required: ['id', 'expected_lock_version'],
      properties: {
        id: { type: 'integer', minimum: 1 },
        expected_lock_version: { type: 'integer', minimum: 1 },
        lockVersion: { type: 'integer', minimum: 1 },
        display_name: { type: 'string' },
        lifecycle_stage: { type: 'string' },
        planning_line_code: { type: ['string', 'null'] },
        primary_sap_code: { type: ['string', 'null'] },
        summary: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const { lockVersion, ...rest } = args;
      const payload = {
        ...rest,
        expected_lock_version: rest.expected_lock_version ?? lockVersion,
      };
      const updated = await updateProduct(db, payload, buildProductActor(auth));
      return {
        data: updated,
        targetEntity: 'rd_products',
        targetId: String(updated.id),
      };
    },
  },

  {
    name: 'product_version_upsert',
    description: '创建或更新产品版本记录（更新时必须提供 id 与 expected_lock_version）。',
    actionKind: 'write',
    accessTier: 'product_write',
    targetEntity: 'rd_product_versions',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.productVersionUpsert,
    inputSchema: {
      type: 'object',
      required: ['product_id'],
      properties: {
        id: { type: 'integer', minimum: 1 },
        expected_lock_version: { type: 'integer', minimum: 1 },
        lockVersion: { type: 'integer', minimum: 1 },
        product_id: { type: 'integer', minimum: 1 },
        version_code: { type: 'string' },
        version_name: { type: 'string' },
        version_track: { type: 'string' },
        status: { type: 'string' },
        launch_date: { type: ['string', 'null'] },
        target_ga_date: { type: ['string', 'null'] },
        release_date: { type: ['string', 'null'] },
        summary: { type: 'string' },
      },
      additionalProperties: false,
    },
    async execute(db, args, auth) {
      const { lockVersion, release_date, ...rest } = args;
      const payload: Record<string, unknown> = {
        ...rest,
        ...(rest.expected_lock_version !== undefined || lockVersion !== undefined
          ? { expected_lock_version: rest.expected_lock_version ?? lockVersion }
          : {}),
        ...(rest.launch_date === undefined && release_date !== undefined
          ? { launch_date: release_date }
          : {}),
      };
      const upserted = await upsertProductVersion(db, payload, buildProductActor(auth));
      return {
        data: upserted,
        targetEntity: 'rd_product_versions',
        targetId: String(upserted.id),
      };
    },
  },
];

// Apply the same projection to nested files in every tool, including snapshots.
export function sanitizeMcpRead(value: unknown, fileRecord = false): unknown {
  if (Array.isArray(value)) return value.map(item => sanitizeMcpRead(item, fileRecord)).filter(item => item !== undefined);
  if (typeof value === 'string') {
    if (/version_?digest|object_?hash|node_?hash|plm(?:Vault|ReleasePkg\w*)Download|download(?:Url|Link)/i.test(value)) return undefined;
    return value;
  }
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  if (value instanceof SignedNodeRead) {
    return { ...sanitizeMcpRead(value.data) as object, download_url: value.download_url, sha256: value.sha256 };
  }
  if (value instanceof DeliverableDownload) return { ...value };
  const row = value as Record<string, unknown>;
  if (fileRecord || ['fileName', 'file_name', 'fileId', 'file_id', 'docMasterId', 'doc_master_id'].some(key => key in row)) {
    const name = String(row.fileName ?? row.file_name ?? '');
    if ([row.note, row, row.metadata].some(note => parseVaultFileNote(note, name).confidentiality === 'secret')) return undefined;
  }
  const entries = Object.entries(row).filter(([key]) => !/download|version_?digest|node_?hash|object_?hash|(?:storage|archive|object|file)_?(?:key|path|url)|secret|ciphertext|sha256/i.test(key));
  return Object.fromEntries(entries.map(([key, item]) => [
    key, sanitizeMcpRead(item, /^(?:rd_plm_|vault_?)?files?$/i.test(key)),
  ]).filter(([, item]) => item !== undefined));
}

export { loadRuntimeMcpRolePolicy };

export const MCP_TOOLS: readonly McpToolDefinition[] = definitions.map(tool => ({
  ...tool,
  async execute(db, args, auth, signal, app) {
    const { policy, configured } = await loadRuntimeMcpRolePolicy(db);
    const access = isToolAllowedForContext(tool, auth, configured ? policy : null);
    if (!access.allowed) throw new McpServiceError(access.code, 403, access.message);
    if (tool.name === 'ipd_node_attachment_upload') {
      args = { ...args };
      for (const alias of ['projectId', 'nodeKey', 'deliverableId', 'fileName', 'contentBase64', 'mimeType', 'lockVersion']) {
        if (!Object.hasOwn(args, alias)) continue;
        const key = alias.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
        if (Object.hasOwn(args, key)) throw new McpServiceError('INVALID_INPUT', 400, '请勿重复指定附件参数');
        args[key] = args[alias];
        delete args[alias];
      }
    }
    if (tool.actionKind === 'write') {
      // Encoded bytes are validated separately. Never scan a large binary string as free text.
      const metadata = tool.name === 'ipd_node_attachment_upload'
        ? { ...args, content_base64: undefined } : args;
      assertZeroPiiArgs(metadata, tool.name, tool.personNameArgs);
    }
    const scoped = forProjectViewer(db, auth);
    const scope = projectScope(scoped);
    const result = await tool.execute(scoped, args, auth, signal, app);
    if (scope?.denied) scope.deny();
    return { ...result, data: sanitizeMcpRead(result.data) ?? null };
  },
}));

export async function executeMcpTool(
  tool: McpToolDefinition, db: Database, args: Record<string, unknown>,
  auth: McpAuthenticatedContext, signal: AbortSignal, readCache?: RdReadCache, app?: NotificationApp,
) {
  signal.throwIfAborted();
  const result = await tool.execute(db, args, auth, signal, app);
  if (tool.actionKind === 'write' && tool.invalidateNamespaces?.length) {
    readCache?.invalidateNamespaces(tool.invalidateNamespaces);
  }
  return result;
}

const TOOL_BY_NAME = new Map<string, McpToolDefinition>(
  MCP_TOOLS.map((tool) => [tool.name, tool]),
);

export function getMcpToolByName(name: string): McpToolDefinition | undefined {
  return TOOL_BY_NAME.get(name === 'rd_eng_ecn_list' ? 'eng_ecn_list' : name);
}

export function isToolAllowedForContext(
  tool: McpToolDefinition,
  auth: Pick<
    McpAuthenticatedContext,
    'canRead' | 'canWrite' | 'canWriteProduct' | 'canViewFinancials'
  > & OwnerIdentity & { roles?: readonly string[] },
  rolePolicy?: McpRolePolicy | null,
): { allowed: true } | { allowed: false; code: string; message: string } {
  if (tool.ownerOnly && !isPreResearchOwner(auth)) {
    return { allowed: false, code: 'FORBIDDEN', message: '无权访问' };
  }
  const roles = auth.roles ?? [];
  const scopedAction = tool.policyAction;
  const allowedRoles = scopedAction ? plmRoles(scopedAction) : tool.allowedRoles;
  if (hasPlmOverrides('mcp.read') && !canPlmAction('mcp.read', roles)) {
    return { allowed: false, code: 'FORBIDDEN_READ_ROLE', message: '当前角色无权访问工作台只读工具' };
  }
  if (scopedAction && hasPlmOverrides(scopedAction) && !canPlmAction(scopedAction, roles)) {
    return { allowed: false, code: 'FORBIDDEN_DOMAIN_ROLE', message: '当前角色无权使用该业务工具' };
  }
  const agent = roles.includes(IPD_AGENT_ROLE);
  if (isAttachmentUpload(tool.name) &&
      (agent || !auth.canRead || !roles.some(role => !plmConstraints.neverWrite.has(role) && allowedRoles?.includes(role)))) {
    return { allowed: false, code: 'FORBIDDEN_WRITE_ROLE', message: '仅允许具备交付件写权限的个人密钥上传' };
  }
  const nodeManager = tool.name === 'ipd_node_update' && roles.includes('rd_line_owner');
  const reviewEvent = scopedAction === 'mcp.review.event' || scopedAction === 'mcp.deliverable';
  // Dedicated roles hold separate grants for these tools, so a general write override must not revoke them.
  const dedicatedWrite = nodeManager || (reviewEvent && [IPD_AGENT_ROLE, 'rd_line_owner']
    .some(role => roles.includes(role) && allowedRoles?.includes(role)));
  if (tool.accessTier === 'write' && hasPlmOverrides('mcp.write') && !auth.canWrite && !dedicatedWrite) {
    return { allowed: false, code: 'FORBIDDEN_WRITE_ROLE', message: '当前角色无权调用写入工具' };
  }
  if (rolePolicy) {
    return evaluateMcpRolePolicyAccess({ ...tool, allowedRoles }, auth, rolePolicy);
  }
  if (!auth.canRead) {
    return {
      allowed: false,
      code: 'FORBIDDEN_READ_ROLE',
      message: '当前角色无权访问工作台只读工具',
    };
  }
  const reviewEventAllowed = reviewEvent &&
    roles.some(role => !plmConstraints.neverWrite.has(role) && allowedRoles?.includes(role));
  // These dedicated roles do not inherit general workbench write access.
  if (reviewEventAllowed || (agent && tool.name === 'ipd_deliverable_upsert')) {
    return { allowed: true };
  }
  if (nodeManager) return { allowed: true };
  if (auth.roles?.length && !auth.roles.some(role => MCP_READ_ALLOWED_ROLES.has(role)) &&
      !(tool.name.startsWith('ipd_') && tool.accessTier === 'read')) {
    return { allowed: false, code: 'FORBIDDEN_DOMAIN_ROLE', message: '当前角色无权使用该业务工具' };
  }
  if (allowedRoles && !roles.some(role => allowedRoles.includes(role))) {
    if (tool.accessTier === 'write' && !auth.canWrite) {
      return { allowed: false, code: 'FORBIDDEN_WRITE_ROLE', message: '当前角色无权调用写入工具' };
    }
    return { allowed: false, code: 'FORBIDDEN_DOMAIN_ROLE', message: '当前角色无权使用该业务工具' };
  }
  switch (tool.accessTier) {
    case 'read':
      return { allowed: true };
    case 'financial_read':
      if (!auth.canViewFinancials) {
        return {
          allowed: false,
          code: 'FORBIDDEN_FINANCIAL_ROLE',
          message: `工具 ${tool.name} 属于受控财务域，当前角色无财务视图权限`,
        };
      }
      return { allowed: true };
    case 'write':
      if (!auth.canWrite) {
        return {
          allowed: false,
          code: 'FORBIDDEN_WRITE_ROLE',
          message: `当前角色仅具备只读权限，无权调用写入工具 ${tool.name}`,
        };
      }
      return { allowed: true };
    case 'product_write':
      if (!auth.canWriteProduct) {
        return {
          allowed: false,
          code: 'FORBIDDEN_PRODUCT_WRITE_ROLE',
          message: `当前角色无权调用产品主档写入工具 ${tool.name}`,
        };
      }
      return { allowed: true };
  }
}

export function listVisibleMcpToolsForContext(
  auth: Pick<
    McpAuthenticatedContext,
    'canRead' | 'canWrite' | 'canWriteProduct' | 'canViewFinancials'
  > & OwnerIdentity & { roles?: readonly string[] },
  rolePolicy?: McpRolePolicy | null,
): McpToolDefinition[] {
  return MCP_TOOLS.filter((tool) => isToolAllowedForContext(tool, auth, rolePolicy).allowed);
}
