import { changePilotShortage, readPilotShortages } from './shortage-service';
import { PILOT_ACTION_NAMES } from './pilot-action-names';
import { changePilotRun, listPilotRuns } from './pilot-run-service';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { IpdOpsServiceError } from '../ipd-ops/errors';
import { assertPilotRead, pilotPermissions } from './pilot-access';
import { createPilotIssue, listPilotIssues, voidPilotBatch } from './pilot-operations';
import { loadPilotFieldPolicy } from './field-policy';
import {
  extractRoleNames,
  READONLY_ROLE_NAMES,
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
} from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  allocateControlledDocNo,
  listDocNumberSequences,
  listDocTemplates,
  seedDefaultDocTemplates,
  upsertDocTemplate,
} from './doc-template-service';
import {
  assertDocRmaAuthenticated,
  assertDocRmaReadAuthorized,
  DocRmaPilotError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  sanitizeActorName,
  toPlain,
  type DocRmaPilotActor,
} from './errors';
import {
  convertRmaToIssue,
  getPilotYieldTrend,
  linkRmaToEcr,
  listPilotBatches,
  listRmaFeedbacks,
  upsertPilotBatch,
  upsertRmaFeedback,
} from './rma-pilot-service';
import {
  DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './schema';

export { DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES };

export const DOC_RMA_PILOT_ACTION_NAMES = [
  'docTemplateList',
  'docTemplateUpsert',
  'docTemplateSeedDefaults',
  'docNoAllocate',
  'docNoSequenceList',
  'rmaFeedbackList',
  'rmaFeedbackUpsert',
  'rmaConvertToIssue',
  'rmaLinkEcr',
  ...PILOT_ACTION_NAMES,
] as const;

export type DocRmaPilotActionName = (typeof DOC_RMA_PILOT_ACTION_NAMES)[number];

export type DocRmaPilotPluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: DocRmaPilotPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

async function queryCanonicalDbRoles(
  lookupDb: Database,
  userId: string,
): Promise<{ hasDbRoleSource: boolean; roles: string[] }> {
  const dbRoles = new Set<string>();
  let hasDbRoleSource = false;

  const userIdCandidates: Array<string | number> = [userId];
  const numericId = Number(userId);
  if (Number.isInteger(numericId) && String(numericId) === userId) {
    userIdCandidates.push(numericId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      hasDbRoleSource = true;
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        for (const r of rows) {
          const p = toPlain(r);
          const roleName = String(p.roleName ?? p.role_name ?? '').trim();
          if (roleName) dbRoles.add(roleName);
        }
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          for (const r of rows) {
            const p = toPlain(r);
            const roleName = String(p.roleName ?? p.role_name ?? '').trim();
            if (roleName) dbRoles.add(roleName);
          }
          if (dbRoles.size > 0) break;
        }
      }
    } else if (typeof lookupDb?.getRepository === 'function') {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        hasDbRoleSource = true;
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const p = toPlain(r);
              const roleName = String(p.roleName ?? p.role_name ?? '').trim();
              if (roleName) dbRoles.add(roleName);
            }
          }
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    // Fail closed when DB role lookup errors
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        hasDbRoleSource = true;
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[userIdCandidates.length - 1],
          appends: ['roles'],
        });
        const plain = toPlain(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          dbRoles.add(r);
        }
      }
    } catch {
      // Fail closed
    }
  }

  return { hasDbRoleSource, roles: Array.from(dbRoles) };
}

/**
 * Resolves the authenticated actor and canonical DB-backed roles.
 * Strictly fail-closed:
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - NEVER trusts client-supplied `X-Role`, `ctx.state.currentRole`, or `user.roles`.
 * - Sanitizes actor display name so emails/phones/Feishu IDs never persist in DB.
 */
async function resolveTrustedDocRmaActor(
  ctx: ActionContext,
  db: Database,
): Promise<DocRmaPilotActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new DocRmaPilotError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }

  const rawId =
    user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;
  const rawUsername = String((user as any).username ?? '').trim().toLowerCase();

  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as any).isGuest === true
  ) {
    throw new DocRmaPilotError('UNAUTHORIZED', 401, '访客或匿名会话无权访问研发文档与质量回流服务');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const { roles: rawDbRoles } = await queryCanonicalDbRoles(lookupDb, rawId);

  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new DocRmaPilotError('UNAUTHORIZED', 401, '访客或匿名角色无权访问研发文档与质量回流服务');
  }
  if (nonGuestRoles.length === 0) {
    throw new DocRmaPilotError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  const rawDisplayName =
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    (typeof user.username === 'string' && user.username.trim()) ||
    '';

  const actor: DocRmaPilotActor = {
    userId: rawId,
    numericUserId: parseNumericUserId(rawId),
    name: sanitizeActorName(rawDisplayName, rawId, nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertDocRmaAuthenticated(actor);
  return actor;
}

function handleDocRmaPilotActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof DocRmaPilotError || error instanceof IpdOpsServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '受控文档模板、RMA 或试制批次唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[doc-rma-pilot] internal action error:', error);
  sendError(ctx, 500, 'DOC_RMA_PILOT_INTERNAL_ERROR', '研发文档模板、RMA 与试制追踪服务内部错误');
}

export function createDocRmaPilotActions(
  plugin: DocRmaPilotPluginLike,
): Record<DocRmaPilotActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);
  async function pilotActor(ctx: ActionContext) {
    const actor = await resolveTrustedDocRmaActor(ctx, db);
    const active = extractRoleNames(ctx, { dbRoles: actor.roles });
    // Keep the union of verified positions for ordinary sessions, never widen pinned or read-only sessions.
    if (ctx.state.authTokenRole || ctx.state.isApiKey || ctx.state.sourceChannel === 'mcp' ||
        ctx.state.currentRole === '__union__' || (active.length && active.every(role => READONLY_ROLE_NAMES.has(role)))) {
      actor.roles = active;
    }
    return actor;
  }
  const shortageAction = (operation: 'list' | 'substitutes' | 'upsert' | 'apply' | 'urge' | 'issue'):
    ResourcerActionHandler => async (ctx, next) => {
    try {
      const actor = await pilotActor(ctx);
      const read = operation === 'list' || operation === 'substitutes';
      if (ctx.request.method !== (read ? 'GET' : 'POST')) {
        throw new DocRmaPilotError('METHOD_NOT_ALLOWED', 405, read ? '仅支持 GET 查询' : '仅支持 POST 写入');
      }
      if (read) {
        const batchId = getQueryString(ctx, 'pilotBatchId') ?? getQueryString(ctx, 'pilot_batch_id');
        const candidate = operation === 'substitutes' ? {
          id: getQueryString(ctx, 'id') ?? getQueryString(ctx, 'shortageId'),
          material: getQueryString(ctx, 'material_sap_code') ?? getQueryString(ctx, 'materialSapCode'),
        } : undefined;
        sendJson(ctx, await readPilotShortages(db, actor, batchId, candidate));
      } else {
        const body = { ...getRequestBody(ctx) };
        for (const [alias, key] of [['pilotBatchId', 'pilot_batch_id'], ['shortageId', 'id'], ['expectedLockVersion', 'expected_lock_version']]) {
          if (alias in body && !(key in body)) {
            body[key] = body[alias];
            delete body[alias];
          }
        }
        const result = await changePilotShortage(db, body, actor, operation);
        sendJson(ctx, result, operation === 'upsert' && !body.id ? 201 : 200);
      }
    } catch (err) {
      handleDocRmaPilotActionError(ctx, err);
    }
    await next();
  };

  const runAction = (operation: 'list' | 'upsert' | 'delete'): ResourcerActionHandler => async (ctx, next) => {
    try {
      const actor = await pilotActor(ctx);
      if (operation === 'list') {
        sendJson(ctx, await listPilotRuns(db, getQueryString(ctx, 'pilot_batch_id'), actor));
      } else {
        const body = getRequestBody(ctx);
        const result = await changePilotRun(db, body, actor, operation);
        sendJson(ctx, result, operation === 'upsert' && !body.id ? 201 : 200);
      }
    } catch (err) {
      handleDocRmaPilotActionError(ctx, err);
    }
    await next();
  };

  return {
    docTemplateList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        assertDocRmaReadAuthorized(actor, '查询受控文档模板');
        const result = await listDocTemplates(db, {
          q: getQueryString(ctx, 'q'),
          doc_category: getQueryString(ctx, 'doc_category') as any,
          status: getQueryString(ctx, 'status') as any,
          stage_code: getQueryString(ctx, 'stage_code'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    docTemplateUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const isCreate = payload.id === undefined || payload.id === null || payload.id === '';
        const record = await upsertDocTemplate(db, payload, actor);
        sendJson(ctx, record, isCreate ? 201 : 200);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    docTemplateSeedDefaults: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        const result = await seedDefaultDocTemplates(db, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    docNoAllocate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        const body = getRequestBody(ctx);
        const result = await allocateControlledDocNo(db, body, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    docNoSequenceList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        assertDocRmaReadAuthorized(actor, '查询受控文档发号序列');
        const result = await listDocNumberSequences(db, {
          prefix: getQueryString(ctx, 'prefix'),
          year_num: parseOptionalInt(getQueryString(ctx, 'year_num')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    rmaFeedbackList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        assertDocRmaReadAuthorized(actor, '查询客诉与 RMA 回流台账');
        const result = await listRmaFeedbacks(db, {
          q: getQueryString(ctx, 'q'),
          product_sap_code: getQueryString(ctx, 'product_sap_code'),
          product_model: getQueryString(ctx, 'product_model'),
          batch_code: getQueryString(ctx, 'batch_code'),
          root_cause_category: getQueryString(ctx, 'root_cause_category') as any,
          severity: getQueryString(ctx, 'severity') as any,
          status: getQueryString(ctx, 'status') as any,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    rmaFeedbackUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const isCreate = payload.id === undefined || payload.id === null || payload.id === '';
        const record = await upsertRmaFeedback(db, payload, actor);
        sendJson(ctx, record, isCreate ? 201 : 200);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    rmaConvertToIssue: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await convertRmaToIssue(db, payload, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    rmaLinkEcr: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDocRmaActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const updated = await linkRmaToEcr(db, payload, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotFieldPolicyGet: async (ctx, next) => {
      try {
        ctx.set?.('Cache-Control', 'no-store');
        if (ctx.request.method !== 'GET') throw new DocRmaPilotError('METHOD_NOT_ALLOWED', 405, '仅支持查询');
        const actor = await pilotActor(ctx);
        assertPilotRead(actor);
        const policy = await loadPilotFieldPolicy(db);
        sendJson(ctx, { policy, effective: pilotPermissions(actor, policy) });
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotBatchList: async (ctx, next) => {
      try {
        const actor = await pilotActor(ctx);
        assertPilotRead(actor);
        const result = await listPilotBatches(db, {
          include_voided: ['true', '1'].includes(getQueryString(ctx, 'include_voided') ?? ''),
          q: getQueryString(ctx, 'q'),
          project_id: parseOptionalInt(getQueryString(ctx, 'project_id')),
          product_sap_code: getQueryString(ctx, 'product_sap_code'),
          phase: getQueryString(ctx, 'phase') as any,
          status: getQueryString(ctx, 'status') as any,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotBatchUpsert: async (ctx, next) => {
      try {
        const actor = await pilotActor(ctx);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const isCreate = payload.id === undefined || payload.id === null || payload.id === '';
        const record = await upsertPilotBatch(db, payload, actor);
        sendJson(ctx, record, isCreate ? 201 : 200);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotBatchVoid: async (ctx, next) => {
      try {
        const actor = await pilotActor(ctx);
        sendJson(ctx, await voidPilotBatch(db, getRequestBody(ctx), actor));
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotBatchIssuesList: async (ctx, next) => {
      try {
        const actor = await pilotActor(ctx);
        sendJson(ctx, await listPilotIssues(db, getQueryString(ctx, 'pilot_batch_id'), actor));
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotBatchIssueCreate: async (ctx, next) => {
      try {
        const actor = await pilotActor(ctx);
        sendJson(ctx, await createPilotIssue(db, getRequestBody(ctx), actor), 201);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },

    pilotBatchShortageList: shortageAction('list'),
    pilotBatchShortageSubstitutes: shortageAction('substitutes'),
    pilotBatchShortageUpsert: shortageAction('upsert'),
    pilotBatchShortageApplySubstitute: shortageAction('apply'),
    pilotBatchShortageUrge: shortageAction('urge'),
    pilotBatchShortageToIssue: shortageAction('issue'),

    pilotBatchRunList: runAction('list'),
    pilotBatchRunUpsert: runAction('upsert'),
    pilotBatchRunDelete: runAction('delete'),

    pilotYieldTrendGet: async (ctx, next) => {
      try {
        const actor = await pilotActor(ctx);
        assertPilotRead(actor);
        const result = await getPilotYieldTrend(db, {
          project_id: parseOptionalInt(getQueryString(ctx, 'project_id')),
          product_sap_code: getQueryString(ctx, 'product_sap_code'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDocRmaPilotActionError(ctx, err);
      }
      await next();
    },
  };
}
