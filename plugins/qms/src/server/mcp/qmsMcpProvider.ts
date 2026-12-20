import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { McpToolActor, McpToolDefinition, McpToolProvider } from '../../../../workbench-shell/src/shared/server-registry';
import { computeQmsCapabilities, QMS_INSPECTION_READ_ROLES } from '../../shared/roles';
import type { QmsPaginatedResult } from '../../shared/types';
import { QmsAccessError } from '../access-control';
import { getQmsDashboardSummary, listCapaRecords, listNcrRecords, listScarRecords, listTrainingTasks } from '../qms-service';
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
  },
  permanentlyForbidden: ['硬删除', '防爆特采放行', '权限配置', '原件下载', '对外报告签发', '优选冻结审批裁决', 'PLM 供应风险写回'],
} as const;

type Domains = typeof QMS_MCP_DOMAIN_COVERAGE_MANIFEST.domains;
type ToolName = Domains[keyof Domains][number];

function canAccess(actor: McpToolActor): boolean {
  return Array.isArray(actor?.roles) && QMS_INSPECTION_READ_ROLES.some(role => actor.roles.includes(role));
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
  run: (args: T, actor: McpToolActor) => Promise<unknown>,
): McpToolDefinition {
  return {
    name, description, tier: 'read',
    inputSchema: {
      type: 'object', properties: input.properties, required: input.required ?? [], additionalProperties: false,
    },
    async execute(args, { actor, signal }) {
      if (!canAccess(actor)) throw new QmsAccessError('FORBIDDEN', 403, '无权访问质量工作台');
      signal.throwIfAborted();
      return run(input.schema.parse(args), actor);
    },
  };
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
      read('qms_list_training_tasks', '分页查询本人培训签收任务', pagination, async (args, actor) => {
        // The shell supplies the current database grants on each request. Never accept an assignee from args.
        const tasks = await listTrainingTasks(db, {
          userId: actor.userId, capabilities: computeQmsCapabilities(actor.roles),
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
    ],
  };
}
