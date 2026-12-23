import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import type { RbacPolicies } from '../../../../workbench-shell/src/shared/platform-config';
import type { McpToolActor, McpToolDefinition, McpToolProvider } from '../../../../workbench-shell/src/shared/server-registry';
import { canQmsAction, computeQmsCapabilities, QMS_POLICY_DOMAIN } from '../../shared/roles';
import type { QmsPaginatedResult } from '../../shared/types';
import { QmsAccessError } from '../access-control';
import { readRbacPolicies } from '../platform-settings';
import { getQmsDashboardSummary, listCapaRecords, listNcrRecords, listScarRecords, listTrainingTasks } from '../qms-service';
import {
  QMS_AUDIT_STATUSES, QMS_AUDIT_TYPES, QMS_DOC_LEVELS, QMS_DOC_STATUSES, QMS_FINDING_SEVERITIES, QMS_FINDING_STATUSES,
  QMS_STANDARD_SETS, type QmsDocumentMetadata,
} from '../../shared/compliance';
import { listAuditFindings, listAudits } from '../services/audits';
import { listControlledDocs } from '../services/controlledDocs';
import { listDecisionProofs, verifyDecisionProof } from '../services/decisionProof';
import { inspectionAnalytics } from '../services/inspectionAnalytics';
import { getRmaCase, listRmaCases } from '../services/rma';
import { QMS_RMA_BLAME, QMS_RMA_SEVERITIES, QMS_RMA_STATUSES, type QmsRmaCase } from '../../shared/rma';
import { listSupplierFreezes } from '../services/supplierFreezes';
import { listSupplierScorecards } from '../services/supplierScorecards';
import { listInspections } from '../services/inspections';

export const QMS_MCP_DOMAIN_COVERAGE_MANIFEST = {
  domains: {
    dashboard: ['qms_dashboard_summary'],
    ncr: ['qms_list_ncr'],
    capa: ['qms_list_capa'],
    scar: ['qms_list_scar'],
    training: ['qms_list_training_tasks'],
    inspections: ['qms_list_inspections', 'qms_inspection_analytics'],
    rma: ['qms_list_rma', 'qms_get_rma'],
    decision_proofs: ['qms_list_decision_proofs', 'qms_verify_decision_proof'],
    supplier_quality: ['qms_list_supplier_scorecards', 'qms_list_supplier_freezes'],
    documents: ['qms_list_controlled_docs', 'qms_list_due_review_docs'],
    audits: ['qms_list_audits', 'qms_list_audit_findings'],
  },
  permanentlyForbidden: ['硬删除', '防爆特采放行', '权限配置', '原件下载', '对外报告签发', '优选冻结审批裁决', 'PLM 供应风险写回', '文件签批作废', '迎审白名单修改'],
} as const;

type Domains = typeof QMS_MCP_DOMAIN_COVERAGE_MANIFEST.domains;
type ToolName = Domains[keyof Domains][number];

const requestPolicy = new AsyncLocalStorage<RbacPolicies | null>();
const denied: RbacPolicies = { rules: [{ domain: QMS_POLICY_DOMAIN, action: 'mcp.read', allowedRoles: [] }] };

/**
 * The registry decides synchronously which tools an actor sees. Read the policy before the gateway runs and
 * keep it for that request only. Each tool reads the policy again before it returns any data.
 */
export function createQmsMcpPolicyMiddleware(db: Database) {
  return async (ctx: ActionContext, next: () => Promise<void>) => {
    const { resourceName, actionName } = ctx.action ?? {};
    if (resourceName !== 'workbenchShell' || (actionName !== 'mcp' && actionName !== 'mcpCatalog')) return next();
    // Other domains share the gateway, so an unreadable policy must only hide the QMS tools.
    const policy = await readRbacPolicies(db).catch(() => denied);
    return requestPolicy.run(policy, next);
  };
}

function canRead(actor: McpToolActor, policy: RbacPolicies | null | undefined): boolean {
  return Array.isArray(actor?.roles) && canQmsAction(actor.roles, 'mcp.read', policy);
}

function canAccess(actor: McpToolActor): boolean {
  return canRead(actor, requestPolicy.getStore());
}

const noArgs = { schema: z.object({}).strict(), properties: {} };
const pagination = {
  schema: z.object({
    page: z.number().int().min(1).max(1_000_000).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
  }).strict(),
  properties: {
    page: { type: 'integer', minimum: 1, maximum: 1_000_000 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100 },
  },
};
const docsQuery = {
  schema: pagination.schema.extend({
    docLevel: z.enum(QMS_DOC_LEVELS).optional(), status: z.enum(QMS_DOC_STATUSES).optional(),
  }),
  properties: {
    ...pagination.properties, docLevel: { type: 'string', enum: QMS_DOC_LEVELS },
    status: { type: 'string', enum: QMS_DOC_STATUSES },
  },
};
const auditsQuery = {
  schema: pagination.schema.extend({
    auditType: z.enum(QMS_AUDIT_TYPES).optional(), standardSet: z.enum(QMS_STANDARD_SETS).optional(),
    status: z.enum(QMS_AUDIT_STATUSES).optional(),
  }),
  properties: {
    ...pagination.properties, auditType: { type: 'string', enum: QMS_AUDIT_TYPES },
    standardSet: { type: 'string', enum: QMS_STANDARD_SETS }, status: { type: 'string', enum: QMS_AUDIT_STATUSES },
  },
};
const findingsQuery = {
  schema: pagination.schema.extend({
    auditId: z.number().safe().int().positive().optional(), severity: z.enum(QMS_FINDING_SEVERITIES).optional(),
    status: z.enum(QMS_FINDING_STATUSES).optional(),
  }),
  properties: {
    ...pagination.properties, auditId: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    severity: { type: 'string', enum: QMS_FINDING_SEVERITIES }, status: { type: 'string', enum: QMS_FINDING_STATUSES },
  },
};

function projectDocument(doc: QmsDocumentMetadata) {
  const { id, docLevel, status, effectiveAt, nextReviewAt, supersededById, trainingTriggered } = doc;
  return { id, docLevel, status, effectiveAt, nextReviewAt, supersededById, trainingTriggered };
}

const rmaQuery = {
  schema: pagination.schema.extend({
    severity: z.enum(QMS_RMA_SEVERITIES).optional(), status: z.enum(QMS_RMA_STATUSES).optional(),
    blameCategory: z.enum(QMS_RMA_BLAME).optional(), keyword: z.string().max(100).optional(),
  }),
  properties: {
    ...pagination.properties, severity: { type: 'string', enum: QMS_RMA_SEVERITIES },
    status: { type: 'string', enum: QMS_RMA_STATUSES }, blameCategory: { type: 'string', enum: QMS_RMA_BLAME },
    keyword: { type: 'string', maxLength: 100 },
  },
};

function projectRma(r: QmsRmaCase) {
  return {
    id: r.id, rmaCode: r.rmaCode, severity: r.severity, status: r.status, blameCategory: r.blameCategory,
    sourceChannel: r.sourceChannel, slaHours: r.slaHours, slaDueAt: r.slaDueAt, exProof: r.exProof,
    linkedCapaId: r.linkedCapaId, proofId: r.proofId,
    evidenceMediaJson: r.evidenceMediaJson.map(({ title, kind }) => ({ title, kind })),
  };
}

const proofLookup = {
  schema: z.object({ id: z.number().int().safe().positive() }).strict(),
  properties: { id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
  required: ['id'],
};

function read<T>(
  name: ToolName, description: string,
  input: { schema: z.ZodType<T>; properties: object; required?: string[] },
  run: (args: T, actor: McpToolActor, policy: RbacPolicies | null) => Promise<unknown>,
): (db: Database) => McpToolDefinition {
  return db => ({
    name, description, tier: 'read',
    inputSchema: {
      type: 'object', properties: input.properties, required: input.required ?? [], additionalProperties: false,
    },
    async execute(args, { actor, signal }) {
      const policy = await readRbacPolicies(db);
      if (!canRead(actor, policy)) throw new QmsAccessError('FORBIDDEN', 403, '无权访问质量工作台');
      signal.throwIfAborted();
      return run(input.schema.parse(args), actor, policy);
    },
  });
}

// Project each record explicitly. Codes, free text and evidence snapshots can contain user input.
function page<T>({ items, total, page, pageSize }: QmsPaginatedResult<T>, project: (item: T) => object) {
  return { items: items.map(project), total, page, pageSize };
}

export function createQmsMcpProvider(db: Database): McpToolProvider {
  return {
    domainId: 'qms',
    namespacePrefixes: ['qms_'],
    canAccess,
    tools: [
      read('qms_dashboard_summary', '查询质量总览统计', noArgs, async () => {
        const s = await getQmsDashboardSummary(db);
        return {
          totalNcrCount: s.totalNcrCount, openNcrCount: s.openNcrCount, explosionProofRedCount: s.explosionProofRedCount,
          totalCapaCount: s.totalCapaCount, openCapaCount: s.openCapaCount, pendingEcnCapaCount: s.pendingEcnCapaCount,
          totalScarCount: s.totalScarCount, openScarCount: s.openScarCount, overdueScarCount: s.overdueScarCount,
          pendingTrainingCount: s.pendingTrainingCount, trainingCompletionRate: s.trainingCompletionRate,
        };
      }),
      read('qms_list_ncr', '分页查询不合格品及隔离状态', pagination, async args =>
        page(await listNcrRecords(db, args), r => ({
          id: r.id, sourceStage: r.sourceStage, status: r.status, defectQty: r.defectQty,
          isExplosionProof: r.isExplosionProof, linkedCapaId: r.linkedCapaId,
        }))),
      read('qms_list_capa', '分页查询纠正预防措施及变更进度', pagination, async args =>
        page(await listCapaRecords(db, args), r => ({
          id: r.id, mode: r.mode, currentStage: r.currentStage, status: r.status, sourceNcrId: r.sourceNcrId,
          requiresEcn: r.requiresEcn, linkedEcnStatus: r.linkedEcnStatus,
        }))),
      read('qms_list_scar', '分页查询供应商整改进度', pagination, async args =>
        page(await listScarRecords(db, args), r => ({
          id: r.id, status: r.status, sourceNcrId: r.sourceNcrId, dueAt: r.dueAt,
          rejectCount: r.rejectCount, consecutivePassLots: r.consecutivePassLots,
        }))),
      read('qms_list_training_tasks', '分页查询本人培训签收任务', pagination, async (args, actor, policy) => {
        // The shell supplies the current database grants on each request. Never accept an assignee from args.
        const tasks = await listTrainingTasks(db, {
          userId: actor.userId, capabilities: computeQmsCapabilities(actor.roles, true, policy),
        }, { ...args, scope: 'mine' });
        return page(tasks, r => ({ id: r.id, docId: r.docId, status: r.status, dueAt: r.dueAt }));
      }),
      read('qms_list_inspections', '分页查询检验批次判定及凭证 ID', pagination, async args =>
        page(await listInspections(db, args), r => ({
          id: r.id, stage: r.stage, sampleQty: r.sampleQty, defectQty: r.defectQty, verdict: r.verdict,
          exProof: r.exProof, proofId: r.proofId, linkedNcrId: r.linkedNcrId, inspectedAt: r.inspectedAt,
        }))),
      read('qms_inspection_analytics', '查询检验良率、阶段、月份和产品线统计', noArgs, async () => {
        const a = await inspectionAnalytics(db);
        return {
          total: a.total, passed: a.passed, passRatePct: a.passRatePct, sampleQty: a.sampleQty,
          defectQty: a.defectQty, yieldPct: a.yieldPct, trustLevel: a.trustLevel,
          byStage: a.byStage, monthlyTrend: a.monthlyTrend, byProductLine: a.byProductLine,
        };
      }),
      read('qms_list_supplier_scorecards', '分页查询供应商绩效指标与评级', pagination, async args =>
        page(await listSupplierScorecards(db, args), r => ({
          id: r.id, periodKey: r.periodKey, lotCount: r.lotCount, passedLotCount: r.passedLotCount,
          lotPassRatePct: r.lotPassRatePct, sampleQty: r.sampleQty, defectQty: r.defectQty, dppm: r.dppm,
          scarTotal: r.scarTotal, scarOnTimeCount: r.scarOnTimeCount, scarOnTimeRatePct: r.scarOnTimeRatePct,
          compositeScore: r.compositeScore, grade: r.grade, trustLevel: r.trustLevel, plmRiskLevel: r.plmRiskLevel,
        }))),
      read('qms_list_supplier_freezes', '分页查询供应商预警及优选冻结审批状态', pagination, async args =>
        page(await listSupplierFreezes(db, args), r => ({
          id: r.id, scorecardId: r.scorecardId, targetRiskLevel: r.targetRiskLevel, freezePreferred: r.freezePreferred,
          status: r.status, plmSyncStatus: r.plmSyncStatus, plmRiskId: r.plmRiskId, proofId: r.proofId,
        }))),
      read('qms_list_controlled_docs', '分页查询受控文件状态与复审日期', docsQuery, async args =>
        page(await listControlledDocs(db, args), projectDocument)),
      read('qms_list_due_review_docs', '查询已到期或在复审预警期内的现行文件', pagination, async args =>
        page(await listControlledDocs(db, { ...args, dueReviewOnly: true }), projectDocument)),
      read('qms_list_audits', '分页查询审核进度与整改闭环率', auditsQuery, async args =>
        page(await listAudits(db, args), r => ({
          id: r.id, auditType: r.auditType, standardSet: r.standardSet, plannedDate: r.plannedDate, status: r.status,
          findingCount: r.findingCount, closedFindingCount: r.closedFindingCount, closureRatePct: r.closureRatePct,
        }))),
      read('qms_list_audit_findings', '分页查询审核发现项及整改状态', findingsQuery, async args =>
        page(await listAuditFindings(db, args), r => ({
          id: r.id, auditId: r.auditId, severity: r.severity, status: r.status, linkedCapaId: r.linkedCapaId,
        }))),
      read('qms_list_rma', '分页查询客退状态与证据目录', rmaQuery, async args =>
        page(await listRmaCases(db, args), projectRma)),
      read('qms_get_rma', '按 ID 查询客退详情与证据目录', proofLookup, async args => {
        const { item, syncEvents } = await getRmaCase(db, args);
        return { item: projectRma(item), syncEvents: syncEvents.map(({ eventType, targetSystem, createdAt }) =>
          ({ eventType, targetSystem, createdAt })) };
      }),
      read('qms_list_decision_proofs', '分页查询裁决凭证 ID、判定与可信度', pagination, async args =>
        page(await listDecisionProofs(db, args), r => ({
          id: r.id, decisionType: r.decisionType, subjectId: r.subjectId, verdict: r.verdict,
          trustLevel: r.trustLevel, ruleVersion: r.ruleVersion, issuedAt: r.issuedAt,
        }))),
      read('qms_verify_decision_proof', '按凭证 ID 复核裁决凭证完整性', proofLookup, async args => {
        const { valid, ruleVersion, trustLevel } = await verifyDecisionProof(db, args);
        return { valid, ruleVersion, trustLevel };
      }),
    ].map(tool => tool(db)),
  };
}
