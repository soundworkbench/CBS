import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  extractRoleNames,
  getActorFromContext,
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
  type WorkbenchActor,
} from '../auth-helpers';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  assertCbbTagWriteAuthorized,
  batchTagCbbMaterials,
  exportCbbPlanningCatalog,
  tagCbbMaterial,
} from './cbb-tag-service';
import { toPlain } from './draft-ebom-schemas';
import {
  createDraftBom,
  createDraftBomRow,
  deleteDraftBom,
  deleteDraftBomRow,
  freezeDraftBom,
  getDraftBomDetail,
  importCsvToDraftBom,
  listDraftBoms,
  reorderDraftBomRows,
  updateDraftBom,
  updateDraftBomRow,
} from './draft-ebom-service';
import { DraftEbomServiceError, isUniqueConstraintError } from './errors';

function handleDraftEbomActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof DraftEbomServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录编号或唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[draft-ebom] internal action error:', error);
  sendError(ctx, 500, 'DRAFT_EBOM_INTERNAL_ERROR', 'NPI 草稿 BOM 与 CBB 服务内部错误');
}

function resolveIntParam(
  ctx: ActionContext,
  body: Record<string, unknown>,
  key: string,
): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, key));
  if (fromQuery !== undefined) return fromQuery;
  const raw = body[key];
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function resolveOptionalIntParam(
  ctx: ActionContext,
  body: Record<string, unknown>,
  key: string,
): number | undefined {
  const n = resolveIntParam(ctx, body, key);
  return Number.isFinite(n) ? n : undefined;
}

function parseCsvListParam(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

/**
 * Resolve authenticated actor & canonical DB roles (P1-4):
 * Mirrors `plugin-ipd-actions.ts` by falling back to `rolesUsers` DB table when
 * NocoBase session attaches `ctx.state.currentUser = { id }` without `.roles`.
 */
async function resolveActorAndRoles(
  ctx: ActionContext,
  db: Database,
): Promise<{ actor: WorkbenchActor; roles: string[] }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const actor = getActorFromContext(ctx);
  let roles = extractRoleNames(ctx);

  if (roles.length === 0 && actor.userId) {
    try {
      const rolesUsersCol = db.getCollection('rolesUsers');
      if (rolesUsersCol?.model) {
        const rows = await rolesUsersCol.model.findAll({
          where: { userId: actor.userId },
        });
        roles = rows
          .map((r) => {
            const p = toPlain(r);
            return String(p.roleName ?? p.role_name ?? '').trim();
          })
          .filter(Boolean);
      } else if (typeof db.getRepository === 'function') {
        const repo = db.getRepository('rolesUsers');
        const rows = (await repo?.find?.({ filter: { userId: actor.userId } })) ?? [];
        roles = rows
          .map((r: unknown) => {
            const p = toPlain(r);
            return String(p.roleName ?? p.role_name ?? '').trim();
          })
          .filter(Boolean);
      }
    } catch {
      // Fail closed with empty role set
    }
  }

  return { actor, roles };
}

async function requireWriteAuth(
  ctx: ActionContext,
  db: Database,
): Promise<{ actor: WorkbenchActor; roles: string[] }> {
  const resolved = await resolveActorAndRoles(ctx, db);
  assertCbbTagWriteAuthorized(resolved.actor, resolved.roles);
  return resolved;
}

async function requireLoginAuth(
  ctx: ActionContext,
  db: Database,
): Promise<{ actor: WorkbenchActor; roles: string[] }> {
  const resolved = await resolveActorAndRoles(ctx, db);
  if (!resolved.actor.userId || !resolved.actor.userId.trim()) {
    throw new DraftEbomServiceError('AUTH_REQUIRED', 401, '该操作需要登录认证用户身份');
  }
  return resolved;
}

export function createDraftEbomActions(db: Database): Record<string, ResourcerActionHandler> {
  return {
    // ---- NPI Draft EBOM Headers ----
    draftBomsList: async (ctx, next) => {
      try {
        await requireLoginAuth(ctx, db);
        sendJson(
          ctx,
          await listDraftBoms(db, {
            q: getQueryString(ctx, 'q'),
            status: getQueryString(ctx, 'status') as any,
            projectId: getQueryString(ctx, 'projectId'),
            planningModelCode: getQueryString(ctx, 'planningModelCode'),
          }),
        );
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomsGet: async (ctx, next) => {
      try {
        await requireLoginAuth(ctx, db);
        const idOrCode = getQueryString(ctx, 'id') || getQueryString(ctx, 'draftCode') || '';
        sendJson(ctx, await getDraftBomDetail(db, idOrCode));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomsCreate: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        sendJson(ctx, await createDraftBom(db, getRequestBody(ctx), actor), 201);
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomsUpdate: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...patch } = body;
        sendJson(ctx, await updateDraftBom(db, id, patch, actor));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomsDelete: async (ctx, next) => {
      try {
        await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const expectedLockVersion = resolveOptionalIntParam(ctx, body, 'expectedLockVersion');
        sendJson(ctx, await deleteDraftBom(db, id, { expectedLockVersion }));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomsFreeze: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...freezeInput } = body;
        sendJson(ctx, await freezeDraftBom(db, id, freezeInput, actor));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    // ---- NPI Draft EBOM Rows ----
    draftBomRowsCreate: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const draftBomId = resolveIntParam(ctx, body, 'draftBomId');
        const { draftBomId: _ignored, ...rowInput } = body;
        sendJson(ctx, await createDraftBomRow(db, draftBomId, rowInput, actor), 201);
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomRowsUpdate: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const draftBomId = resolveIntParam(ctx, body, 'draftBomId');
        const rowId = resolveIntParam(ctx, body, 'rowId');
        const { draftBomId: _b, rowId: _r, ...rowPatch } = body;
        sendJson(ctx, await updateDraftBomRow(db, draftBomId, rowId, rowPatch, actor));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomRowsDelete: async (ctx, next) => {
      try {
        await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const draftBomId = resolveIntParam(ctx, body, 'draftBomId');
        const rowId = resolveIntParam(ctx, body, 'rowId');
        const cascade =
          parseOptionalBoolean(getQueryString(ctx, 'cascade')) === true || body.cascade === true;
        const expectedLockVersion = resolveOptionalIntParam(ctx, body, 'expectedLockVersion');
        sendJson(
          ctx,
          await deleteDraftBomRow(db, draftBomId, rowId, { cascade, expectedLockVersion }),
        );
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    draftBomRowsReorder: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        const body = getRequestBody(ctx);
        const draftBomId = resolveIntParam(ctx, body, 'draftBomId');
        const { draftBomId: _ignored, ...reorderInput } = body;
        sendJson(ctx, await reorderDraftBomRows(db, draftBomId, reorderInput, actor));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    // ---- CAD/ECAD CSV Import to Draft BOM ----
    draftBomsImportCsv: async (ctx, next) => {
      try {
        const { actor } = await requireWriteAuth(ctx, db);
        sendJson(ctx, await importCsvToDraftBom(db, getRequestBody(ctx), actor));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    // ---- CBB Shelf Tagging & Planning Export ----
    cbbTagMaterial: async (ctx, next) => {
      try {
        const { actor, roles } = await requireWriteAuth(ctx, db);
        sendJson(ctx, await tagCbbMaterial(db, getRequestBody(ctx), actor, roles));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    cbbBatchTagMaterials: async (ctx, next) => {
      try {
        const { actor, roles } = await requireWriteAuth(ctx, db);
        sendJson(ctx, await batchTagCbbMaterials(db, getRequestBody(ctx), actor, roles));
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },

    cbbExportCatalog: async (ctx, next) => {
      try {
        const { actor } = await requireLoginAuth(ctx, db);
        const includeDedicated = parseOptionalBoolean(getQueryString(ctx, 'includeDedicated'));
        const sapCodes = parseCsvListParam(getQueryString(ctx, 'sapCodes'));
        // P2-1: Parse reuseGrades filter end-to-end
        const reuseGrades = parseCsvListParam(getQueryString(ctx, 'reuseGrades'));
        sendJson(
          ctx,
          await exportCbbPlanningCatalog(
            db,
            { includeDedicated, sapCodes, reuseGrades },
            actor,
          ),
        );
      } catch (err) {
        handleDraftEbomActionError(ctx, err);
      }
      await next();
    },
  };
}
