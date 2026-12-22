import { computeWorkbenchCapabilities } from '../shared/access-control';
import { checkPolicyGate, type RdPolicyGateRegistry } from './policy-gate';
import { PlmServiceError } from './plm/common';
import { signoffActions } from './plm/signoff-actions';
import { remindOnSubmit } from './plm/signoff-reminders';
import { searchOrgDirectory } from './plm/org-directory';
import { createPartGovernanceActions } from './plm-media/actions';
import type { Database } from '@nocobase/database';
import {
  getQueryString,
  resolveEffectiveRoleNames,
  getRequestBody,
  requireWorkbenchWriteAccess,
  sendError,
} from './auth-helpers';
import {
  createEcr,
  updateEcr,
  createPartRequest,
  diffBomBaselines,
  dispatchEcrNotification,
  findSimilarParts,
  freezeBomBaseline,
  importHistoricalEcrs,
  listBomBaselines,
  listEcrs,
  listPartRequests,
  previewEcrNotification,
  reviewPartRequest,
  signoffEcnCcb,
  signoffEcrReviewNode,
  transitionEcr,
  verifyCloseEcn,
} from './plm-p2p3-service';
import {
  computeBomDiff,
  createEcn,
  createPart,
  EcnTransitionInputSchema,
  getBom,
  getPartDetail,
  getPlmBomOverview,
  getPlmOverview,
  getSapSyncQueue,
  getWhereUsed,
  listEcns,
  listParts,
  runSapDryRunAndQueue,
  searchBoms,
  toggleCadLock,
  transitionEcn,
  updatePart,
} from './plm-service';
import { getBomLinkedDocsBatch } from './plm/bom-linked-docs-service';
import {
  assertProductReadAccess,
  ProductWorkbenchError,
  resolveProductWorkbenchActor,
} from './product-workbench/errors';
import {
  handleActionError,
  parseOptionalBoolean,
  parseOptionalInt,
  type ResourcerActionHandler,
  sendJson,
} from './plugin-action-helpers';

export function createPlmCoreActions(db: Database, policyGate?: RdPolicyGateRegistry): Record<string, ResourcerActionHandler> {
  async function requireBomRead(ctx: Parameters<ResourcerActionHandler>[0]) {
    const roles = await resolveEffectiveRoleNames(ctx, db);
    if (!computeWorkbenchCapabilities(roles).capabilities.canViewBom) {
      throw new PlmServiceError('BOM_READ_DENIED', 403, '无权查看工程 BOM');
    }
    return roles;
  }
  return {
        ...createPartGovernanceActions(db),
        ...signoffActions(db),
        // ---- PLM Actions ----
        plmOverview: async (ctx, next) => {
          try {
            const overview = getQueryString(ctx, 'scope') === 'bom'
              ? await getPlmBomOverview(db)
              : await getPlmOverview(db);
            sendJson(ctx, overview);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmParts: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await listParts(db, {
                q: getQueryString(ctx, 'q'),
                productType: getQueryString(ctx, 'productType'),
                excludeProductTypes: getQueryString(ctx, 'excludeProductTypes'),
                cleansingStatus: getQueryString(ctx, 'cleansingStatus'),
                productGroup: getQueryString(ctx, 'productGroup'),
                dataSource: getQueryString(ctx, 'dataSource') as any,
                tool: getQueryString(ctx, 'tool'),
                lifecycle: getQueryString(ctx, 'lifecycle') as any,
                reuse: getQueryString(ctx, 'reuse') as any,
                category: getQueryString(ctx, 'category'),
                lockedOnly: parseOptionalBoolean(getQueryString(ctx, 'lockedOnly')) === true,
                hasBom: parseOptionalBoolean(getQueryString(ctx, 'hasBom')),
                page: parseOptionalInt(getQueryString(ctx, 'page')),
                pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmPartDetail: async (ctx, next) => {
          try {
            const sap = String(
              getQueryString(ctx, 'sap') ?? ctx.action?.params?.filterByTk ?? '',
            );
            const maxDepth = parseOptionalInt(getQueryString(ctx, 'maxDepth'));
            const roles = await resolveEffectiveRoleNames(ctx, db);
            sendJson(ctx, await getPartDetail(db, sap, { maxDepth, roles }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmCreatePart: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '新建 PLM 物料主数据');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const part = await createPart(db, body, auth.actor);
            sendJson(ctx, { ok: true, part }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmUpdatePart: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '更新 PLM 物料主数据');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const sap = String(
              body.sap ?? getQueryString(ctx, 'sap') ?? ctx.action?.params?.filterByTk ?? '',
            );
            const { sap: _s, ...patch } = body;
            const part = await updatePart(db, sap, patch, auth.actor);
            sendJson(ctx, { ok: true, part });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmWhereUsed: async (ctx, next) => {
          try {
            await requireBomRead(ctx);
            const sap = String(
              getQueryString(ctx, 'sap') ?? ctx.action?.params?.filterByTk ?? '',
            );
            const maxDepth = parseOptionalInt(getQueryString(ctx, 'maxDepth'));
            sendJson(ctx, await getWhereUsed(db, sap, { maxDepth }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmBomSearch: async (ctx, next) => {
          try {
            await requireBomRead(ctx);
            sendJson(
              ctx,
              await searchBoms(db, {
                q: getQueryString(ctx, 'q'),
                plant: getQueryString(ctx, 'plant'),
                productType: getQueryString(ctx, 'productType'),
                dataSource: getQueryString(ctx, 'dataSource') as any,
                page: parseOptionalInt(getQueryString(ctx, 'page')),
                pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmBom: async (ctx, next) => {
          try {
            await requireBomRead(ctx);
            const bomKey = getQueryString(ctx, 'bomKey');
            const productId = String(
              getQueryString(ctx, 'productId') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const plant = getQueryString(ctx, 'plant');
            const maxDepth = parseOptionalInt(getQueryString(ctx, 'maxDepth'));
            sendJson(ctx, await getBom(db, productId, { plant, bomKey, maxDepth }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmBomDiff: async (ctx, next) => {
          try {
            await requireBomRead(ctx);
            const bomKey = getQueryString(ctx, 'bomKey');
            const productId = String(
              getQueryString(ctx, 'productId') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const plant = getQueryString(ctx, 'plant');
            const maxDepth = parseOptionalInt(getQueryString(ctx, 'maxDepth'));
            sendJson(ctx, await computeBomDiff(db, productId, { plant, bomKey, maxDepth }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmBomLinkedDocs: async (ctx, next) => {
          try {
            const roles = await requireBomRead(ctx);
            const lookupDb = (ctx.db as Database | undefined) ?? db;
            const actor = await resolveProductWorkbenchActor(ctx, lookupDb);
            assertProductReadAccess(actor, '批量查询 BOM 关联受控图档与合规锁');
            const body = getRequestBody(ctx);
            const rawSapCodes =
              body.sapCodes ??
              body.sap_codes ??
              getQueryString(ctx, 'sapCodes') ??
              getQueryString(ctx, 'sap_codes') ??
              [];
            sendJson(ctx, await getBomLinkedDocsBatch(lookupDb, rawSapCodes, roles));
          } catch (err) {
            if (err instanceof ProductWorkbenchError) {
              sendError(ctx, err.status, err.code, err.message, err.details);
            } else {
              handleActionError(ctx, err);
            }
          }
          await next();
        },

        plmEcns: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await listEcns(db, {
                status: getQueryString(ctx, 'status') as any,
                q: getQueryString(ctx, 'q'),
                tool: getQueryString(ctx, 'tool'),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmCreateEcn: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '发起工程变更单 ECN');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const ecn = await createEcn(db, body, auth.actor);
            sendJson(ctx, { ok: true, ecn }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmTransitionEcn: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '流转工程变更单 ECN');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const id = String(
              body.id ??
                body.ecnId ??
                getQueryString(ctx, 'id') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const parsed = EcnTransitionInputSchema.safeParse({
              action: body.action,
              comment: body.comment,
              overrideReason: body.overrideReason,
            });
            if (!parsed.success) {
              sendError(ctx, 400, 'INVALID_ECN_TRANSITION_INPUT', 'ECN 流转动作无效', {
                issues: parsed.error.issues.slice(0, 6),
              });
              await next();
              return;
            }
            if (policyGate?.enabled && !await checkPolicyGate(
              policyGate, ctx, db, 'rd.plm.ecn_transition', id.trim(), { ...parsed.data, id: id.trim() },
            )) return next();
            sendJson(
              ctx,
              await transitionEcn(
                db,
                id,
                parsed.data.action,
                auth.actor,
                parsed.data.comment,
                Date.now(),
                parsed.data.overrideReason,
              ),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmCadLock: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, 'CAD 图档检出/检入锁定');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await toggleCadLock(db, body, auth.actor));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmSapSync: async (ctx, next) => {
          try {
            const method = (ctx.request?.method ?? 'GET').toUpperCase();
            if (method === 'GET') {
              sendJson(ctx, await getSapSyncQueue(db));
            } else if (method === 'POST') {
              const auth = await requireWorkbenchWriteAccess(ctx, db, '触发 SAP 预检/抛转队列');
              if (!auth.ok) {
                await next();
                return;
              }
              const body = getRequestBody(ctx);
              const result = await runSapDryRunAndQueue(db, body, auth.actor);
              const status = !result.validationPassed && body.mode === 'queue' ? 422 : 200;
              sendJson(ctx, result, status);
            } else {
              ctx.set?.('Allow', 'GET, POST');
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', 'plmSapSync 仅支持 GET 和 POST');
            }
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- P2-C: Smart Material Deduplication & Pre-Code Request ----
        plmPartSimilar: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await findSimilarParts(db, {
                q: getQueryString(ctx, 'q') ?? '',
                productType: getQueryString(ctx, 'productType'),
                limit: parseOptionalInt(getQueryString(ctx, 'limit')),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmPartRequests: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await listPartRequests(db, {
                status: getQueryString(ctx, 'status'),
                q: getQueryString(ctx, 'q'),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmPartRequestCreate: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '发起新料申请');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const request = await createPartRequest(db, body, auth.actor);
            sendJson(ctx, { ok: true, request }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmPartRequestReview: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '审批新料申请');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await reviewPartRequest(db, body, auth.actor));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- P2-D: BOM Baseline Freeze & Two-Version Redline Diff ----
        plmBaselines: async (ctx, next) => {
          try {
            await requireBomRead(ctx);
            sendJson(
              ctx,
              await listBomBaselines(db, {
                productId: getQueryString(ctx, 'productId'),
                plant: getQueryString(ctx, 'plant'),
                bomKey: getQueryString(ctx, 'bomKey'),
                material: getQueryString(ctx, 'material'),
                stageTag: getQueryString(ctx, 'stageTag'),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmBaselineFreeze: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '冻结 BOM 基线');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const baseline = await freezeBomBaseline(db, body, auth.actor);
            sendJson(ctx, { ok: true, baseline }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmBaselineDiff: async (ctx, next) => {
          try {
            await requireBomRead(ctx);
            const fromBaseline = getQueryString(ctx, 'fromBaseline') ?? '';
            const toBaseline = getQueryString(ctx, 'toBaseline') ?? 'current';
            sendJson(ctx, await diffBomBaselines(db, fromBaseline, toBaseline));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- P2-E: ECR Pre-Evaluation + JL-QA-005 V1.5 + ECN CCB Signoff + Switch-Over Close ----
        plmEcrs: async (ctx, next) => {
          try {
            sendJson(
              ctx,
              await listEcrs(db, {
                status: getQueryString(ctx, 'status'),
                reasonType: getQueryString(ctx, 'reasonType'),
                involvesCertification: parseOptionalBoolean(getQueryString(ctx, 'involvesCertification')),
                notifyStatus: getQueryString(ctx, 'notifyStatus'),
                q: getQueryString(ctx, 'q'),
                page: parseOptionalInt(getQueryString(ctx, 'page')),
                pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEmployeeDirectory: async (ctx, next) => {
          try {
            ctx.set?.('Cache-Control', 'private, no-store');
            sendJson(ctx, await searchOrgDirectory(db, getQueryString(ctx, 'q'), Number(getQueryString(ctx, 'limit') ?? 20)));
          } catch (error) {
            if (error instanceof PlmServiceError) handleActionError(ctx, error);
            else sendError(ctx, 500, 'DIRECTORY_READ_FAILED', '目录查询失败');
          }
          await next();
        },

        plmEcrCreate: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '发起工程变更申请 ECR');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const ecr = await createEcr(db, body, auth.actor);
            remindOnSubmit(db, ecr, ctx.app);
            sendJson(ctx, { ok: true, ecr }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcrUpdate: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '编辑工程变更申请草稿 ECR');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const isAdminOrPmo = auth.roles.some(
              (r) =>
                r === 'root' ||
                r === 'admin' ||
                r === 'rd_admin' ||
                r === 'rd_builder' ||
                r === 'plm_admin' ||
                r === 'rd_pmo' ||
                r === 'pmo',
            );
            const ecr = await updateEcr(db, body, auth.actor, { isAdminOrPmo });
            remindOnSubmit(db, ecr, ctx.app);
            sendJson(ctx, { ok: true, ecr });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcrTransition: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '流转工程变更申请 ECR');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const isAdminOrPmo = auth.roles.some(
              (r) =>
                r === 'root' ||
                r === 'admin' ||
                r === 'rd_admin' ||
                r === 'rd_builder' ||
                r === 'plm_admin' ||
                r === 'rd_pmo' ||
                r === 'pmo',
            );
            if (policyGate?.enabled && !await checkPolicyGate(
              policyGate, ctx, db, 'rd.plm.ecr_transition', String(body.ecrNo ?? '').trim(), body,
            )) return next();
            const result = await transitionEcr(db, body, auth.actor, { isAdminOrPmo });
            if (body.action === 'submit_review') remindOnSubmit(db, result.ecr, ctx.app);
            sendJson(ctx, result);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcrNodeSignoff: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '设计变更评审单电子签批');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const isAdmin = auth.roles.some((r) => r === 'root' || r === 'admin' || r === 'rd_admin');
            sendJson(ctx, await signoffEcrReviewNode(db, body, auth.actor, { isAdmin, app: ctx.app }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcrNotifyPreview: async (ctx, next) => {
          try {
            const body = getRequestBody(ctx);
            const ecrNo = String(
              getQueryString(ctx, 'ecrNo') ??
                body.ecrNo ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const departments = Array.isArray(body.departments)
              ? body.departments.map(String)
              : undefined;
            sendJson(ctx, await previewEcrNotification(db, ecrNo, { departments }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcrNotifyDispatch: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '工程变更通告预演与归档');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await dispatchEcrNotification(db, body, auth.actor));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcrHistoricalImport: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, '2026 历史 ECR 幂等归档导入');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await importHistoricalEcrs(db, body, auth.actor), 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcnSignoff: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, 'ECN CCB 部门会签');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await signoffEcnCcb(db, body, auth.actor));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        plmEcnVerifyClose: async (ctx, next) => {
          try {
            const auth = await requireWorkbenchWriteAccess(ctx, db, 'ECN 生效批次核验闭环');
            if (!auth.ok) {
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await verifyCloseEcn(db, body, auth.actor));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

  };
}
