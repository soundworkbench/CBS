import { requireBomRead, requireBomCatalogRead, bomCatalogParams } from './plm-access';
import { plmBomCatalogTree } from './plm/bom-catalog-service';
import { updateBomRefDes } from './plm/bom-ref-des';
import { checkPolicyGate, type RdPolicyGateRegistry } from './policy-gate';
import { PlmServiceError } from './plm/common';
import { hasRdAccount } from './plm/signoff-access';
import { RD_PART_MASTER_EDIT_ROLES } from '../shared/part-master';
import { resolveTrustedAccessActor } from './access-control/auth-resolver';
import { AccessControlError } from './access-control/errors';
import { listSapRectifications, scanSapRectifications } from './plm/sap-rectification-service';
import { catalogFilters } from '../shared/plm/parts-catalog';
import { plmPartsCatalogTree, plmPartsUnifiedQuery } from './plm/parts-unified-service';
import { invalidatePartFacets } from './plm/parts-facet-cache';
import { isRefreshRequested } from './read-cache';
import { signoffActions } from './plm/signoff-actions';
import { ecrActions } from './plm/ecr-actions';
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
  createPartRequest,
  diffBomBaselines,
  findSimilarParts,
  freezeBomBaseline,
  listBomBaselines,
  listPartRequests,
  reviewPartRequest,
  signoffEcnCcb,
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
  function catalogRead(method: 'GET' | 'POST'): ResourcerActionHandler {
    return async (ctx, next) => {
      try {
        const user = ctx.state?.currentUser;
        if (!user?.id || user.isGuest || !String(user.id).trim()) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
        } else if (!await hasRdAccount(ctx, db)) {
          sendError(ctx, 403, 'FORBIDDEN', '无研发工作台访问权限');
        } else if ((ctx.request?.method ?? ctx.method ?? 'GET').toUpperCase() !== method) {
          ctx.set?.('Allow', method);
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '请求方法错误');
        } else if (method === 'GET') {
          const filters = Object.fromEntries(Object.keys(catalogFilters.shape).map(k => [k, getQueryString(ctx, k)]));
          if (isRefreshRequested(ctx)) invalidatePartFacets(db);
          sendJson(ctx, await plmPartsCatalogTree(db, filters));
        } else {
          const input = ctx.action?.params?.values ?? ctx.request?.body ?? {};
          sendJson(ctx, await plmPartsUnifiedQuery(db, input));
        }
      } catch (error) {
        if (error instanceof PlmServiceError) handleActionError(ctx, error);
        else sendError(ctx, 500, 'PLM_CATALOG_ERROR', '物料目录查询失败');
      }
      await next();
    };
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

        plmPartsCatalogTree: catalogRead('GET'),
        plmPartsUnifiedQuery: catalogRead('POST'),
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
            await requireBomRead(ctx, db);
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

        plmBomCatalogTree: async (ctx, next) => {
          try {
            await requireBomCatalogRead(ctx, db);
            sendJson(ctx, await plmBomCatalogTree(db, bomCatalogParams(ctx)), 200);
          } catch (error) {
            if (error instanceof PlmServiceError) handleActionError(ctx, error);
            else sendError(ctx, 500, 'BOM_CATALOG_ERROR', '工程 BOM 目录查询失败');
          }
          await next();
        },

        plmBomRefDesBatchUpdate: async (ctx, next) => {
          try {
            const access = await requireWorkbenchWriteAccess(ctx, db, '维护工程 BOM 位号');
            if (access.ok) {
              if ((ctx.request?.method ?? ctx.method ?? 'GET').toUpperCase() !== 'POST') {
                ctx.set?.('Allow', 'POST');
                sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '请使用 POST 请求');
              } else {
                sendJson(ctx, await updateBomRefDes(db, getRequestBody(ctx)), 200);
              }
            }
          } catch (error) {
            if (error instanceof PlmServiceError) handleActionError(ctx, error);
            else sendError(ctx, 500, 'BOM_REF_DES_UPDATE_FAILED', '工程 BOM 位号更新失败');
          }
          await next();
        },

        plmBomSearch: async (ctx, next) => {
          try {
            await requireBomRead(ctx, db);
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
            await requireBomRead(ctx, db);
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
            await requireBomRead(ctx, db);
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
            const roles = await requireBomRead(ctx, db);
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
            await requireBomRead(ctx, db);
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
            await requireBomRead(ctx, db);
            const fromBaseline = getQueryString(ctx, 'fromBaseline') ?? '';
            const toBaseline = getQueryString(ctx, 'toBaseline') ?? 'current';
            sendJson(ctx, await diffBomBaselines(db, fromBaseline, toBaseline));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- P2-E: ECR Pre-Evaluation + JL-QA-005 V1.5 + ECN CCB Signoff + Switch-Over Close ----
        ...ecrActions(db, policyGate),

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

        // ---- SAP Rectification Weekly Audit Engine (Read-Only Query + Governance Manual Rescan) ----
        sapRectificationList: async (ctx, next) => {
          try {
            const user = ctx.state?.currentUser;
            if (!user?.id || user.isGuest || !String(user.id).trim()) {
              sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
            } else if (!(await hasRdAccount(ctx, db))) {
              sendError(ctx, 403, 'FORBIDDEN', '无研发工作台访问权限');
            } else if ((ctx.request?.method ?? ctx.method ?? 'GET').toUpperCase() !== 'GET') {
              ctx.set?.('Allow', 'GET');
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '仅支持 GET 请求');
            } else {
              const result = await listSapRectifications(db, {
                category: getQueryString(ctx, 'category') as any,
                severity: getQueryString(ctx, 'severity') as any,
                status: (getQueryString(ctx, 'status') as any) ?? 'open',
                search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
                page: parseOptionalInt(getQueryString(ctx, 'page')),
                pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
              });
              sendJson(ctx, result, 200);
            }
          } catch (err) {
            if (err instanceof AccessControlError || err instanceof PlmServiceError) {
              sendError(ctx, err.status, err.code, err.message, err.details);
            } else {
              handleActionError(ctx, err);
            }
          }
          await next();
        },

        sapRectificationScan: async (ctx, next) => {
          try {
            const user = ctx.state?.currentUser;
            if (!user?.id || user.isGuest || !String(user.id).trim()) {
              sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
            } else if ((ctx.request?.method ?? ctx.method ?? 'GET').toUpperCase() !== 'POST') {
              ctx.set?.('Allow', 'POST');
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '手动重扫仅支持 POST 请求');
            } else {
              const actor = await resolveTrustedAccessActor(ctx, db);
              const allowed =
                actor.rolesVerifiedFromDb &&
                actor.effectiveRoles.some((role) =>
                  (RD_PART_MASTER_EDIT_ROLES as readonly string[]).includes(role),
                );
              if (!allowed) {
                sendError(ctx, 403, 'FORBIDDEN_SCAN_ROLE', '需要工程数据治理或管理写权限以触发 SAP 整改重扫');
              } else {
                const run = await scanSapRectifications(db, { triggerSource: 'manual' });
                sendJson(ctx, { ok: true, run }, 200);
              }
            }
          } catch (err) {
            if (err instanceof AccessControlError || err instanceof PlmServiceError) {
              sendError(ctx, err.status, err.code, err.message, err.details);
            } else {
              handleActionError(ctx, err);
            }
          }
          await next();
        },

  };
}
