import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import { bulkEditWorkItems } from './bulk-edit-service';
import { searchCommandPalette } from './command-search-service';
import {
  isUniqueConstraintError,
  PowerUxServiceError,
  resolveTrustedPowerUxActor,
} from './errors';
import { deleteSavedView, listSavedViews, upsertSavedView } from './saved-views-service';

export const POWER_UX_ACTION_NAMES = [
  'savedViewsList',
  'savedViewsUpsert',
  'savedViewsDelete',
  'bulkEditWorkItems',
  'commandPaletteSearch',
] as const;

export type PowerUxActionName = (typeof POWER_UX_ACTION_NAMES)[number];

export type PowerUxPluginLike = Database | { db: Database };

function resolveDatabase(pluginOrDb: PowerUxPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handlePowerUxActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof PowerUxServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[power-ux] internal action error:', error);
  sendError(ctx, 500, 'POWER_UX_INTERNAL_ERROR', '研发效率增强服务内部错误');
}

function resolveNumericId(ctx: ActionContext, body: Record<string, unknown>): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, 'id'));
  if (fromQuery !== undefined) return fromQuery;
  const raw = body.id;
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function parseOptionalGroupsParam(raw: string | undefined, fromBody: unknown): string[] | undefined {
  if (Array.isArray(fromBody)) {
    return fromBody.map((g) => String(g).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return undefined;
}

export function createPowerUxActions(
  plugin: PowerUxPluginLike,
): Record<PowerUxActionName, ResourcerActionHandler> {
  const db = resolveDatabase(plugin);

  return {
    savedViewsList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedPowerUxActor(ctx, db);
        const scope = getQueryString(ctx, 'scope');
        const result = await listSavedViews(db, actor, { scope });
        sendJson(ctx, result);
      } catch (err) {
        handlePowerUxActionError(ctx, err);
      }
      await next();
    },

    savedViewsUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedPowerUxActor(ctx, db);
        const body = getRequestBody(ctx);
        const isCreate = body.id === undefined || body.id === null;
        const result = await upsertSavedView(db, body, actor);
        sendJson(ctx, result, isCreate ? 201 : 200);
      } catch (err) {
        handlePowerUxActionError(ctx, err);
      }
      await next();
    },

    savedViewsDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedPowerUxActor(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveNumericId(ctx, body);
        const result = await deleteSavedView(db, { id }, actor);
        sendJson(ctx, result);
      } catch (err) {
        handlePowerUxActionError(ctx, err);
      }
      await next();
    },

    bulkEditWorkItems: async (ctx, next) => {
      try {
        const actor = await resolveTrustedPowerUxActor(ctx, db);
        const body = getRequestBody(ctx);
        if (ctx.state.sourceChannel === 'mcp') actor.sourceChannel = 'mcp';
        const result = await bulkEditWorkItems(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handlePowerUxActionError(ctx, err);
      }
      await next();
    },

    commandPaletteSearch: async (ctx, next) => {
      try {
        const actor = await resolveTrustedPowerUxActor(ctx, db);
        const body = getRequestBody(ctx);
        const q =
          getQueryString(ctx, 'q') ??
          (typeof body.q === 'string' ? body.q : '');
        const limit =
          parseOptionalInt(getQueryString(ctx, 'limit')) ??
          (typeof body.limit === 'number' ? body.limit : undefined);
        const groups = parseOptionalGroupsParam(getQueryString(ctx, 'groups'), body.groups);
        const payload: Record<string, unknown> = { q };
        if (limit !== undefined) payload.limit = limit;
        if (groups !== undefined) payload.groups = groups;
        const result = await searchCommandPalette(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handlePowerUxActionError(ctx, err);
      }
      await next();
    },
  };
}
