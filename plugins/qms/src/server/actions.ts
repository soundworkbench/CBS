import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  QMS_AUDIT_READ_ROLES,
  QMS_HOST_ADMIN_ROLES,
  QMS_ALL_ACCESS_ROLES,
  QMS_INSPECTION_READ_ROLES,
  QMS_INSPECTION_WRITE_ROLES,
  QMS_ECR_ROLES,
  QMS_SYNC_ROLES,
  QMS_CAPA_WRITE_ROLES,
  QMS_MRB_REVIEW_ROLES,
  QMS_NCR_WRITE_ROLES,
  QMS_SCAR_WRITE_ROLES,
  QMS_TRAINING_MANAGE_ROLES,
  QMS_VOID_NCR_ROLES,
} from '../shared/roles';
import {
  type TrustedQmsActor,
  listQmsAuditLogs,
  QMS_RESTRICTED_REST_COLLECTIONS,
  QmsAccessError,
  requireQmsRole,
  resolveTrustedQmsActor,
} from './access-control';
import { lookupPartPlmContext, requireBridge, type PlmBridge } from './plm-bridge';
import { backfillPlmQualityIssue, syncPlmEscalatedIssues } from './plm-bridge/issues';
import {
  createRmaCase, escalateRmaToCapa, generateRmaExternalReport, getRmaCase,
  listRmaCases, recordRmaStatusSync, updateRmaTeardown,
} from './services/rma';
import { listPlmSupplierRisks } from './plm-bridge/supplierRisk';
import { createSupplierFreeze, decideSupplierFreeze, listSupplierFreezes } from './services/supplierFreezes';
import { computeSupplierScorecards, getSupplierScorecard, listSupplierScorecards } from './services/supplierScorecards';
import { syncPlmDocReleases } from './plm-bridge/training';
import {
  createAudit, createAuditFinding, escalateFindingToCapa, getAudit, getAuditReadOnlyPack, listAuditFindings, listAudits, updateAuditChecklist,
} from './services/audits';
import { createControlledDoc, getControlledDoc, listControlledDocs, publishControlledDoc } from './services/controlledDocs';
import { getDecisionProof, listDecisionProofs, verifyDecisionProof } from './services/decisionProof';
import { createFirstLotTrack, listFirstLotTracks, verifyFirstLotTrack } from './services/firstLot';
import { inspectionAnalytics } from './services/inspectionAnalytics';
import { createInspection, escalateInspectionToNcr, getInspection, listInspections } from './services/inspections';
import { listSipTemplates, saveSipTemplate, suggestInspectionMode } from './services/sip';
import { resolveQmsBlueprintHtml } from './blueprint';
import { readQmsRuntimeSettings } from './platform-settings';
import {
  cancelScarRecord,
  closeCapaRecord,
  closeScarRecord,
  createCapaRecord,
  createNcrRecord,
  createScarRecord,
  escalateNcrToCapaRecord,
  exportTrainingEvidence,
  getCapaDetail,
  getNcrDetail,
  getQmsDashboardSummary,
  getQmsPendingSummary,
  getScarDetail,
  getTrainingMatrix,
  issueScarRecord,
  launchCapaEcr,
  listCapaRecords,
  listNcrRecords,
  listScarRecords,
  listTrainingSubscriptions,
  listTrainingTasks,
  publishTrainingDoc,
  recordScarLotResult,
  recordSupplierReplyRecord,
  reviewScarRecord,
  searchQmsRecords,
  signTrainingTask,
  submitMrbReviewRecord,
  updateCapaRecord,
  updateNcrRecord,
  upsertTrainingSubscription,
  voidNcrRecord,
} from './qms-service';

function sendJson(ctx: ActionContext, data: unknown, status = 200): void {
  (ctx as { withoutDataWrapping?: boolean }).withoutDataWrapping = true;
  ctx.status = status;
  ctx.body = data;
}

function sendError(ctx: ActionContext, status: number, code: string, message: string): void {
  (ctx as { withoutDataWrapping?: boolean }).withoutDataWrapping = true;
  ctx.status = status;
  ctx.body = { error: { code, message } };
}

function requestMethod(ctx: ActionContext): string {
  return String(
    (ctx.request as { method?: string } | undefined)?.method
      ?? (ctx as { method?: string }).method
      ?? 'GET',
  ).toUpperCase();
}

function readParams(ctx: ActionContext): Record<string, unknown> {
  const query = ((ctx.request as { query?: Record<string, unknown> } | undefined)?.query ?? {}) as Record<string, unknown>;
  const actionParams = ((ctx.action?.params ?? {}) as Record<string, unknown>);
  return { ...query, ...actionParams };
}

function readBody(ctx: ActionContext): Record<string, unknown> {
  const reqBody = (ctx.request as { body?: unknown } | undefined)?.body;
  if (reqBody && typeof reqBody === 'object' && !Array.isArray(reqBody)) {
    return reqBody as Record<string, unknown>;
  }
  const values = (ctx.action?.params as { values?: unknown } | undefined)?.values;
  if (values && typeof values === 'object' && !Array.isArray(values)) {
    return values as Record<string, unknown>;
  }
  return {};
}

function handleActionError(ctx: ActionContext, err: unknown, fallbackMessage: string): void {
  if (err instanceof QmsAccessError) {
    sendError(ctx, err.status, err.code, err.message);
    return;
  }
  const pgCode = (err as { code?: string; parent?: { code?: string } } | undefined)?.code
    ?? (err as { parent?: { code?: string } } | undefined)?.parent?.code;
  if (pgCode === '23505') {
    sendError(ctx, 409, 'DUPLICATE_CODE', '单号已存在，请刷新后重试');
    return;
  }
  sendError(ctx, 500, 'INTERNAL_ERROR', fallbackMessage);
}

export function createQmsActions(db: Database, bridgeFor: (ctx: ActionContext) => PlmBridge | undefined = () => undefined) {
  function inspectionAction(
    method: 'GET' | 'POST',
    run: (params: Record<string, unknown>, actor: TrustedQmsActor, ctx: ActionContext) => Promise<unknown>,
    status = 200,
    roles: readonly string[] = method === 'GET' ? QMS_INSPECTION_READ_ROLES : QMS_INSPECTION_WRITE_ROLES,
  ) {
    return async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== method) throw new QmsAccessError('METHOD_NOT_ALLOWED', 405, '请求方法不支持');
        const read = method === 'GET';
        const actor = await requireQmsRole(ctx, db, roles);
        ctx.set?.('Cache-Control', 'no-store');
        sendJson(ctx, await run(read ? readParams(ctx) : readBody(ctx), actor, ctx), status);
      } catch (err) {
        handleActionError(ctx, err, '质量操作失败');
      }
      await next();
    };
  }

  return {
    listControlledDocs: inspectionAction('GET', q => listControlledDocs(db, q)),
    getControlledDoc: inspectionAction('GET', (q, actor) => getControlledDoc(db, actor, q)),
    createControlledDoc: inspectionAction('POST', async (p, actor) => ({ item: await createControlledDoc(db, actor, p) }), 201),
    publishControlledDoc: inspectionAction('POST', (p, actor) => publishControlledDoc(db, actor, p),
      200, [...QMS_HOST_ADMIN_ROLES, 'qms_admin']),

    listAudits: inspectionAction('GET', q => listAudits(db, q)),
    listAuditFindings: inspectionAction('GET', q => listAuditFindings(db, q)),
    getAudit: inspectionAction('GET', q => getAudit(db, q)),
    createAudit: inspectionAction('POST', async (p, actor) => ({ item: await createAudit(db, actor, p) }), 201),
    updateAuditChecklist: inspectionAction('POST', async (p, actor) => ({ item: await updateAuditChecklist(db, actor, p) })),
    createAuditFinding: inspectionAction('POST', async (p, actor) => ({ item: await createAuditFinding(db, actor, p) }), 201),
    escalateFindingToCapa: inspectionAction('POST', (p, actor) => escalateFindingToCapa(db, actor, p), 201),
    getAuditReadOnlyPack: inspectionAction('GET', q => getAuditReadOnlyPack(db, q)),

    computeSupplierScorecards: inspectionAction('POST', (p, actor) => computeSupplierScorecards(db, actor, p)),
    listSupplierScorecards: inspectionAction('GET', q => listSupplierScorecards(db, q)),
    getSupplierScorecard: inspectionAction('GET', async q => ({ item: await getSupplierScorecard(db, q) })),
    listSupplierFreezes: inspectionAction('GET', q => listSupplierFreezes(db, q)),
    createSupplierFreeze: inspectionAction('POST', async (p, actor) => ({ item: await createSupplierFreeze(db, actor, p) }), 201),
    decideSupplierFreeze: inspectionAction('POST', async (p, actor, ctx) => ({
      item: await decideSupplierFreeze(db, actor, p, bridgeFor(ctx)),
    }), 200, [...QMS_HOST_ADMIN_ROLES, 'qms_admin']),
    listPlmSupplierRisks: inspectionAction('GET', (q, actor, ctx) => listPlmSupplierRisks(q, bridgeFor(ctx))),

    listRmaCases: inspectionAction('GET', q => listRmaCases(db, q)),
    getRmaCase: inspectionAction('GET', q => getRmaCase(db, q)),
    createRmaCase: inspectionAction('POST', async (p, actor, ctx) => ({
      item: await createRmaCase(db, actor, p, bridgeFor(ctx)),
    }), 201),
    updateRmaTeardown: inspectionAction('POST', async (p, actor) => ({ item: await updateRmaTeardown(db, actor, p) })),
    escalateRmaToCapa: inspectionAction('POST', (p, actor) => escalateRmaToCapa(db, actor, p), 201),
    generateRmaExternalReport: inspectionAction('POST', (p, actor) => generateRmaExternalReport(db, actor, p)),
    recordRmaStatusSync: inspectionAction('POST', async (p, actor) => ({ item: await recordRmaStatusSync(db, actor, p) })),
    syncPlmEscalatedIssues: inspectionAction('POST', (p, actor, ctx) =>
      syncPlmEscalatedIssues(db, actor, p, bridgeFor(ctx)), 200, QMS_CAPA_WRITE_ROLES),
    backfillPlmQualityIssue: inspectionAction('POST', (p, actor, ctx) =>
      backfillPlmQualityIssue(db, actor, p, bridgeFor(ctx)), 200, QMS_CAPA_WRITE_ROLES),

    listDecisionProofs: inspectionAction('GET', q => listDecisionProofs(db, q)),
    getDecisionProof: inspectionAction('GET', async q => ({ item: await getDecisionProof(db, q) })),
    verifyDecisionProof: inspectionAction('GET', q => verifyDecisionProof(db, q)),
    listSipTemplates: inspectionAction('GET', q => listSipTemplates(db, q)),
    createSipTemplate: inspectionAction('POST', async (p, actor) => ({ item: await saveSipTemplate(db, actor, p, false) }), 201),
    updateSipTemplate: inspectionAction('POST', async (p, actor) => ({ item: await saveSipTemplate(db, actor, p, true) })),
    suggestInspectionMode: inspectionAction('GET', (q, actor, ctx) => suggestInspectionMode(db, q, bridgeFor(ctx))),
    listInspections: inspectionAction('GET', q => listInspections(db, q)),
    getInspection: inspectionAction('GET', async q => ({ item: await getInspection(db, q) })),
    createInspection: inspectionAction('POST', async (p, actor, ctx) => ({
      item: await createInspection(db, actor, p, bridgeFor(ctx)),
    }), 201),
    escalateInspectionToNcr: inspectionAction('POST', (p, actor) => escalateInspectionToNcr(db, actor, p), 201),
    listFirstLotTracks: inspectionAction('GET', q => listFirstLotTracks(db, q)),
    createFirstLotTrack: inspectionAction('POST', async (p, actor) => ({ item: await createFirstLotTrack(db, actor, p) }), 201),
    verifyFirstLotTrack: inspectionAction('POST', async (p, actor) => ({ item: await verifyFirstLotTrack(db, actor, p) })),
    inspectionAnalytics: inspectionAction('GET', () => inspectionAnalytics(db)),
    runtimeSettings: inspectionAction('GET', () => readQmsRuntimeSettings(db), 200,
      [...QMS_ALL_ACCESS_ROLES, ...QMS_INSPECTION_READ_ROLES]),

    lookupPartPlmContext: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') throw new QmsAccessError('METHOD_NOT_ALLOWED', 405, '物料画像仅支持 GET 请求');
        await requireQmsRole(ctx, db);
        const { partCode } = readParams(ctx);
        if (typeof partCode !== 'string' || !partCode.trim() || partCode.trim().length > 80) {
          throw new QmsAccessError('VALIDATION_ERROR', 400, '请填写不超过 80 个字符的物料编码');
        }
        ctx.set?.('Cache-Control', 'no-store');
        sendJson(ctx, await lookupPartPlmContext(requireBridge(bridgeFor(ctx)), partCode.trim()));
      } catch (err) {
        handleActionError(ctx, err, 'PLM 物料画像查询失败');
      }
      await next();
    },

    launchCapaEcr: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') throw new QmsAccessError('METHOD_NOT_ALLOWED', 405, '发起 ECR 仅支持 POST 请求');
        const actor = await requireQmsRole(ctx, db, QMS_ECR_ROLES);
        sendJson(ctx, await launchCapaEcr(db, actor, readBody(ctx), bridgeFor(ctx)));
      } catch (err) {
        handleActionError(ctx, err, '发起 PLM ECR 失败');
      }
      await next();
    },

    syncPlmDocReleases: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') throw new QmsAccessError('METHOD_NOT_ALLOWED', 405, '补拉图档仅支持 POST 请求');
        const actor = await requireQmsRole(ctx, db, QMS_SYNC_ROLES);
        if (Object.keys(readBody(ctx)).length) throw new QmsAccessError('VALIDATION_ERROR', 400, '补拉图档无需传入参数');
        sendJson(ctx, await syncPlmDocReleases(db, actor, requireBridge(bridgeFor(ctx))));
      } catch (err) {
        handleActionError(ctx, err, '补拉 PLM 图档发布失败');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:systemBlueprint
     * Anonymous -> 401; no QMS access -> 403; authorized -> 200.
     */
    systemBlueprint: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '系统蓝图接口仅支持 GET 请求');
          await next();
          return;
        }
        const actor = await resolveTrustedQmsActor(ctx, db);
        if (!actor.capabilities.canViewBlueprint) {
          throw new QmsAccessError('FORBIDDEN', 403, '当前账号无权执行该操作');
        }
        const html = await resolveQmsBlueprintHtml();
        if (typeof ctx.set === 'function') {
          ctx.set('Cache-Control', 'no-store');
        }
        sendJson(ctx, { html }, 200);
      } catch (err) {
        handleActionError(ctx, err, '系统蓝图暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:access
     * Anonymous -> 401; authenticated without QMS role -> 403; authorized -> 200 capabilities + Chinese roleLabel.
     */
    access: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '权限查询接口仅支持 GET 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, [...QMS_ALL_ACCESS_ROLES, ...QMS_INSPECTION_READ_ROLES]);
        if (typeof ctx.set === 'function') {
          ctx.set('Cache-Control', 'no-store');
        }
        sendJson(
          ctx,
          {
            userId: actor.userId,
            roleLabel: actor.roleLabel,
            capabilities: actor.capabilities,
            canAccess: actor.capabilities.canAccessWorkbench,
          },
          200,
        );
      } catch (err) {
        handleActionError(ctx, err, '权限核验暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:auditLogs
     * Anonymous -> 401; non-audit-reader -> 403; qms_admin / qms_qa_mgr / root / admin -> 200.
     */
    auditLogs: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '审计日志接口仅支持只读 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db, QMS_AUDIT_READ_ROLES);
        const params = readParams(ctx);
        const rawLimit = Number(params.limit ?? 50);
        const items = await listQmsAuditLogs(db, {
          limit: Number.isFinite(rawLimit) ? rawLimit : 50,
        });
        sendJson(ctx, { items }, 200);
      } catch (err) {
        handleActionError(ctx, err, '审计日志查询暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:dashboardSummary
     */
    dashboardSummary: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '质量总览接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        if (typeof ctx.set === 'function') {
          ctx.set('Cache-Control', 'no-store');
        }
        const summary = await getQmsDashboardSummary(db);
        sendJson(ctx, summary, 200);
      } catch (err) {
        handleActionError(ctx, err, '质量总览聚合数据暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:search
     */
    search: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '检索接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const q = String(params.q ?? params.query ?? '');
        const items = await searchQmsRecords(db, q);
        sendJson(ctx, { items }, 200);
      } catch (err) {
        handleActionError(ctx, err, '质量工作台检索暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:pendingSummary
     */
    pendingSummary: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '待办汇总接口仅支持 GET 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db);
        const summary = await getQmsPendingSummary(db, actor.userId);
        sendJson(ctx, summary, 200);
      } catch (err) {
        handleActionError(ctx, err, '待办统计暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:listNcr
     */
    listNcr: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '不合格品列表接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const result = await listNcrRecords(db, {
          search: typeof params.search === 'string' ? params.search : undefined,
          status: typeof params.status === 'string' ? params.status : undefined,
          sourceStage: typeof params.sourceStage === 'string' ? params.sourceStage : undefined,
          explosionProofOnly:
            params.explosionProofOnly === true || params.explosionProofOnly === 'true',
          page: params.page !== undefined && Number.isFinite(Number(params.page)) ? Number(params.page) : undefined,
          pageSize: params.pageSize !== undefined && Number.isFinite(Number(params.pageSize)) ? Number(params.pageSize) : undefined,
          limit: params.limit !== undefined && Number.isFinite(Number(params.limit)) ? Number(params.limit) : undefined,
          offset: params.offset !== undefined && Number.isFinite(Number(params.offset)) ? Number(params.offset) : undefined,
        });
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '不合格品列表查询暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:getNcr
     */
    getNcr: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '不合格品详情接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const id = Number(params.id ?? 0);
        const ncrCode = typeof params.ncrCode === 'string' ? params.ncrCode : undefined;
        const detail = await getNcrDetail(db, {
          id: Number.isSafeInteger(id) && id > 0 ? id : undefined,
          ncrCode,
        });
        sendJson(ctx, detail, 200);
      } catch (err) {
        handleActionError(ctx, err, '不合格品详情查询暂时不可用');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:createNcr
     */
    createNcr: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '新建不合格品仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_NCR_WRITE_ROLES);
        const item = await createNcrRecord(db, actor, readBody(ctx), bridgeFor(ctx));
        sendJson(ctx, { item }, 201);
      } catch (err) {
        handleActionError(ctx, err, '新建不合格品失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:updateNcr
     */
    updateNcr: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        const method = requestMethod(ctx);
        if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '更新不合格品仅支持 POST/PUT/PATCH 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_NCR_WRITE_ROLES);
        const item = await updateNcrRecord(db, actor, readBody(ctx), bridgeFor(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '更新不合格品失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:submitMrbReview
     */
    submitMrbReview: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '提交 MRB 评审仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_MRB_REVIEW_ROLES);
        const result = await submitMrbReviewRecord(db, actor, readBody(ctx));
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '提交 MRB 评审失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:voidNcr
     */
    voidNcr: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '作废不合格品仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_VOID_NCR_ROLES);
        const item = await voidNcrRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '作废不合格品失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:escalateNcrToCapa
     */
    escalateNcrToCapa: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '升级 8D/CAPA 仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_CAPA_WRITE_ROLES);
        const result = await escalateNcrToCapaRecord(db, actor, readBody(ctx));
        sendJson(ctx, result, 201);
      } catch (err) {
        handleActionError(ctx, err, '升级 8D/CAPA 失败');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:listCapa
     */
    listCapa: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '纠正预防列表接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const result = await listCapaRecords(db, {
          search: typeof params.search === 'string' ? params.search : undefined,
          status: typeof params.status === 'string' ? params.status : undefined,
          mode: typeof params.mode === 'string' ? params.mode : undefined,
          pendingEcnOnly:
            params.pendingEcnOnly === true || params.pendingEcnOnly === 'true',
          page: params.page !== undefined && Number.isFinite(Number(params.page)) ? Number(params.page) : undefined,
          pageSize: params.pageSize !== undefined && Number.isFinite(Number(params.pageSize)) ? Number(params.pageSize) : undefined,
          limit: params.limit !== undefined && Number.isFinite(Number(params.limit)) ? Number(params.limit) : undefined,
          offset: params.offset !== undefined && Number.isFinite(Number(params.offset)) ? Number(params.offset) : undefined,
        });
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '纠正预防列表查询暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:getCapa
     */
    getCapa: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '纠正预防详情接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const id = Number(params.id ?? 0);
        const capaCode = typeof params.capaCode === 'string' ? params.capaCode : undefined;
        const detail = await getCapaDetail(db, {
          id: Number.isSafeInteger(id) && id > 0 ? id : undefined,
          capaCode,
        });
        sendJson(ctx, detail, 200);
      } catch (err) {
        handleActionError(ctx, err, '纠正预防详情查询暂时不可用');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:createCapa
     */
    createCapa: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '新建 8D/CAPA 仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_CAPA_WRITE_ROLES);
        const item = await createCapaRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 201);
      } catch (err) {
        handleActionError(ctx, err, '新建 8D/CAPA 失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:updateCapa
     */
    updateCapa: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        const method = requestMethod(ctx);
        if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '更新 8D/CAPA 仅支持 POST/PUT/PATCH 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_CAPA_WRITE_ROLES);
        const item = await updateCapaRecord(db, actor, readBody(ctx), bridgeFor(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '更新 8D/CAPA 失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:closeCapa
     */
    closeCapa: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', 'CAPA 结案仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_CAPA_WRITE_ROLES);
        const input = readBody(ctx);
        const bridge = bridgeFor(ctx);
        const item = await closeCapaRecord(db, actor, input, bridge);
        // The remote action runs after local commit. Manual retries use the same server-owned key.
        const backfill = input.backfillPlm === true && item.linkedPlmIssueCode
          ? await backfillPlmQualityIssue(db, actor, { capaId: item.id }, bridge)
            .catch(error => ({ deferred: true, code: error instanceof QmsAccessError ? error.code : 'BACKFILL_FAILED' }))
          : undefined;
        sendJson(ctx, { item, ...(backfill && { backfill }) }, 200);
      } catch (err) {
        handleActionError(ctx, err, 'CAPA 结案失败');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:listScar
     */
    listScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '供应改善列表接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const result = await listScarRecords(db, {
          search: typeof params.search === 'string' ? params.search : undefined,
          status: typeof params.status === 'string' ? params.status : undefined,
          overdueOnly:
            params.overdueOnly === true || params.overdueOnly === 'true' || params.overdueOnly === '1',
          page: params.page !== undefined && Number.isFinite(Number(params.page)) ? Number(params.page) : undefined,
          pageSize: params.pageSize !== undefined && Number.isFinite(Number(params.pageSize)) ? Number(params.pageSize) : undefined,
          limit: params.limit !== undefined && Number.isFinite(Number(params.limit)) ? Number(params.limit) : undefined,
          offset: params.offset !== undefined && Number.isFinite(Number(params.offset)) ? Number(params.offset) : undefined,
        });
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '供应改善列表查询暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:getScar
     */
    getScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '供应改善详情接口仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const id = Number(params.id ?? 0);
        const scarCode = typeof params.scarCode === 'string' ? params.scarCode : undefined;
        const detail = await getScarDetail(db, {
          id: Number.isSafeInteger(id) && id > 0 ? id : undefined,
          scarCode,
        });
        sendJson(ctx, detail, 200);
      } catch (err) {
        handleActionError(ctx, err, '供应改善详情查询暂时不可用');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:createScar
     */
    createScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '新建供应改善仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_SCAR_WRITE_ROLES);
        const item = await createScarRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 201);
      } catch (err) {
        handleActionError(ctx, err, '新建供应改善单失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:issueScar
     */
    issueScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '下发供应改善仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_SCAR_WRITE_ROLES);
        const result = await issueScarRecord(db, actor, readBody(ctx));
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '下发供应改善单失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:recordSupplierReply
     * Authenticated route only (no anonymous public route):
     * - Internal qms_admin / qms_qa_mgr / qms_sqe proxy recording; OR
     * - Authenticated holder of valid, unexpired, unused single-record replyToken.
     */
    recordSupplierReply: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '提交供应商回复仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await resolveTrustedQmsActor(ctx, db);
        const item = await recordSupplierReplyRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '提交供应商 8D 回复失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:reviewScar
     */
    reviewScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', 'SQE 审核仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_SCAR_WRITE_ROLES);
        const item = await reviewScarRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, 'SQE 审核供应改善单失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:recordLotResult
     */
    recordLotResult: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '登记来料批次验证仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_SCAR_WRITE_ROLES);
        const item = await recordScarLotResult(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '登记来料批次验证结果失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:closeScar
     */
    closeScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '供应改善结案仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_SCAR_WRITE_ROLES);
        const item = await closeScarRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '供应改善单结案失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:cancelScar
     */
    cancelScar: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '作废供应改善单仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_SCAR_WRITE_ROLES);
        const item = await cancelScarRecord(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '作废供应改善单失败');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:listTrainingSubscriptions
     */
    listTrainingSubscriptions: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '培训订阅规则查询仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db, QMS_TRAINING_MANAGE_ROLES);
        const items = await listTrainingSubscriptions(db);
        sendJson(ctx, { items }, 200);
      } catch (err) {
        handleActionError(ctx, err, '培训订阅规则查询暂时不可用');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:upsertTrainingSubscription
     */
    upsertTrainingSubscription: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '保存培训订阅规则仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_TRAINING_MANAGE_ROLES);
        const item = await upsertTrainingSubscription(db, actor, readBody(ctx));
        sendJson(ctx, { item }, 200);
      } catch (err) {
        handleActionError(ctx, err, '保存培训订阅规则失败');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:publishTrainingDoc
     */
    publishTrainingDoc: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '发布受控培训文档仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db, QMS_TRAINING_MANAGE_ROLES);
        const result = await publishTrainingDoc(db, actor, readBody(ctx));
        sendJson(ctx, result, 201);
      } catch (err) {
        handleActionError(ctx, err, '发布受控培训文档失败');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:listTrainingTasks
     */
    listTrainingTasks: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '培训签收任务列表仅支持 GET 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db);
        const params = readParams(ctx);
        const rawDocId = Number(params.docId ?? 0);
        const result = await listTrainingTasks(db, actor, {
          scope: typeof params.scope === 'string' ? params.scope : undefined,
          status: typeof params.status === 'string' ? params.status : undefined,
          search: typeof params.search === 'string' ? params.search : undefined,
          docId: Number.isSafeInteger(rawDocId) && rawDocId > 0 ? rawDocId : undefined,
          page: params.page !== undefined && Number.isFinite(Number(params.page)) ? Number(params.page) : undefined,
          pageSize: params.pageSize !== undefined && Number.isFinite(Number(params.pageSize)) ? Number(params.pageSize) : undefined,
          limit: params.limit !== undefined && Number.isFinite(Number(params.limit)) ? Number(params.limit) : undefined,
          offset: params.offset !== undefined && Number.isFinite(Number(params.offset)) ? Number(params.offset) : undefined,
        });
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '培训签收任务列表查询暂时不可用');
      }
      await next();
    },

    /**
     * POST /api/qmsWorkbench:signTrainingTask
     */
    signTrainingTask: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '培训任务签收仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db);
        const result = await signTrainingTask(db, actor, readBody(ctx));
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '培训任务电子签收失败');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:trainingMatrix
     */
    trainingMatrix: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '培训签收矩阵仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db, QMS_TRAINING_MANAGE_ROLES);
        const params = readParams(ctx);
        const result = await getTrainingMatrix(db, {
          search: typeof params.search === 'string' ? params.search : undefined,
          source: typeof params.source === 'string' ? params.source : undefined,
          page: params.page !== undefined && Number.isFinite(Number(params.page)) ? Number(params.page) : undefined,
          pageSize: params.pageSize !== undefined && Number.isFinite(Number(params.pageSize)) ? Number(params.pageSize) : undefined,
          limit: params.limit !== undefined && Number.isFinite(Number(params.limit)) ? Number(params.limit) : undefined,
          offset: params.offset !== undefined && Number.isFinite(Number(params.offset)) ? Number(params.offset) : undefined,
        });
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '培训签收矩阵查询暂时不可用');
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:exportTrainingEvidence
     */
    exportTrainingEvidence: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '培训电子签收举证导出仅支持 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db, QMS_TRAINING_MANAGE_ROLES);
        const params = readParams(ctx);
        const rawDocId = Number(params.docId ?? 0);
        const result = await exportTrainingEvidence(db, {
          docId: Number.isSafeInteger(rawDocId) && rawDocId > 0 ? rawDocId : undefined,
          status: typeof params.status === 'string' ? params.status : undefined,
        });
        if (typeof ctx.set === 'function') {
          ctx.set('Cache-Control', 'no-store');
        }
        sendJson(ctx, result, 200);
      } catch (err) {
        handleActionError(ctx, err, '培训电子签收举证导出失败');
      }
      await next();
    },
  };
}

/**
 * Middleware enforcing Fail-Closed REST restriction on all QMS collections
 * - Anonymous -> 401
 * - Ordinary roles on native REST read/write -> 403 (must use governed `/api/qmsWorkbench:*` actions)
 */
export function createQmsRestGuardMiddleware(db: Database) {
  const restricted = new Set<string>(QMS_RESTRICTED_REST_COLLECTIONS);
  return async function qmsRestGuard(ctx: ActionContext, next: () => Promise<void>) {
    const resourceName = String(ctx.action?.resourceName ?? '');
    if (!restricted.has(resourceName)) {
      await next();
      return;
    }

    try {
      await resolveTrustedQmsActor(ctx, db);
    } catch (err) {
      if (err instanceof QmsAccessError) {
        sendError(ctx, err.status, err.code, err.message);
        return;
      }
      sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录后再访问');
      return;
    }

    sendError(
      ctx,
      403,
      'RESTRICTED_QMS_REST',
      '质量工作台受控数据集合禁止通过原生接口直接读写，请通过质量工作台受控接口访问',
    );
  };
}
