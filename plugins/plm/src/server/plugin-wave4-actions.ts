import type { Database } from '@nocobase/database';
import type { RdPolicyGateRegistry } from './policy-gate';
import type { ActionContext, Plugin } from '@nocobase/server';
import { ACCESS_CONTROL_ACTION_NAMES, createAccessControlActions } from './access-control/actions';
import { GTM_ACTION_NAMES, createGtmActions } from './gtm/actions';
import { INSIGHT_ACTIONS_ACTION_NAMES, createInsightActionsActions } from './insight-actions/actions';
import { PART_SELECTOR_ACTION_NAMES, createPartSelectorActions } from './part-selector/actions';
import { createBatchSpecActions } from './plm-media/actions';
import { hydrateNocoBaseAuthIfNeeded, sendError } from './auth-helpers';
import {
  AI_PREREVIEW_ACTION_NAMES,
  createAiPrereviewActions,
} from './ai-prereview/actions';
import {
  BOM_ROLLUP_ACTION_NAMES,
  createBomRollupActions,
} from './bom-rollup/actions';
import {
  CAPACITY_BASELINE_ACTION_NAMES,
  createCapacityBaselineActions,
} from './capacity-baseline/actions';
import {
  CBB_TRL_SCORE_ACTION_NAMES,
  createCbbTrlScoreActions,
} from './cbb-trl-score/actions';
import {
  COMMERCIAL_LOOP_ACTION_NAMES,
  createCommercialLoopActions,
} from './commercial-loop/actions';
import {
  createDfmeaLabActions,
  DFMEA_LAB_ACTION_NAMES,
} from './dfmea-lab/actions';
import {
  createDocRmaPilotActions,
  DOC_RMA_PILOT_ACTION_NAMES,
} from './doc-rma-pilot/actions';
import {
  createDrawingDiffActions,
  DRAWING_DIFF_ACTION_NAMES,
} from './drawing-diff/actions';
import {
  createEcnImpactActions,
  ECN_IMPACT_ACTION_NAMES,
} from './ecn-impact/actions';
import {
  createIntelIntakeActions,
  INTEL_INTAKE_ACTION_NAMES,
} from './intel-intake/actions';
import {
  createParametricLibActions,
  PARAMETRIC_LIB_ACTION_NAMES,
} from './parametric-lib/actions';
import type { ResourcerActionHandler } from './plugin-action-helpers';
import {
  createWave4ReadinessActions,
  WAVE4_READINESS_ACTION_NAMES,
} from './wave4-readiness/actions';

export type Wave4PluginOrDb = Plugin | { db: Database } | Database;

const WAVE4_GUEST_IDENTIFIERS = new Set(['guest', 'anonymous']);

/**
 * All 104 Wave 3C + Wave 4 + Wave 4B business actions across 12 modules.
 * Every single action requires an authenticated `loggedIn` session (401 on anonymous or guest-only)
 * and enforces server-side DB-backed auth/RBAC/SoD/lock fail-closed checks.
 * ZERO public actions are introduced in Wave 4.
 */
export const WAVE4_LOGGED_IN_ACTION_NAMES = [
  ...DOC_RMA_PILOT_ACTION_NAMES,
  ...INTEL_INTAKE_ACTION_NAMES,
  ...WAVE4_READINESS_ACTION_NAMES,
  ...COMMERCIAL_LOOP_ACTION_NAMES,
  ...DRAWING_DIFF_ACTION_NAMES,
  ...AI_PREREVIEW_ACTION_NAMES,
  ...ECN_IMPACT_ACTION_NAMES,
  ...BOM_ROLLUP_ACTION_NAMES,
  ...PARAMETRIC_LIB_ACTION_NAMES,
  ...CAPACITY_BASELINE_ACTION_NAMES,
  ...DFMEA_LAB_ACTION_NAMES,
  ...CBB_TRL_SCORE_ACTION_NAMES,
] as const;

export const WAVE4_ALL_ACTION_NAMES = WAVE4_LOGGED_IN_ACTION_NAMES;

export const V2272_LOGGED_IN_ACTION_NAMES = [
  ...ACCESS_CONTROL_ACTION_NAMES,
  ...INSIGHT_ACTIONS_ACTION_NAMES,
  ...GTM_ACTION_NAMES,
  ...PART_SELECTOR_ACTION_NAMES,
] as const;

export function createV2272Actions(db: Database): Record<string, ResourcerActionHandler> {
  return {
    ...createAccessControlActions(db),
    ...createInsightActionsActions(db, { env: {} }),
    ...createGtmActions(db),
    ...createPartSelectorActions(db, { env: process.env }),
    ...createBatchSpecActions(db),
  };
}

function resolvePluginDb(pluginOrDb: Wave4PluginOrDb): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function toPlainObj(row: unknown): Record<string, unknown> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, unknown> }).toJSON();
  }
  return row as Record<string, unknown>;
}

function normalizeRoleStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const name = String(obj.name ?? obj.roleName ?? obj.role_name ?? '').trim();
      if (name) out.push(name);
    }
  }
  return out;
}

async function queryDbRolesForWave4Session(
  ctx: ActionContext,
  fallbackDb: Database,
  rawId: string,
): Promise<{ queriedOk: boolean; queryError: boolean; roles: string[] }> {
  const lookupDb = (ctx.db as Database | undefined) ?? fallbackDb;
  const dbRoles = new Set<string>();
  let primaryOk = false;
  let primaryThrew = false;
  let secondaryOk = false;
  let secondaryThrew = false;

  const userIdCandidates: Array<string | number> = [rawId];
  const numericId = Number(rawId);
  if (Number.isSafeInteger(numericId) && String(numericId) === rawId) {
    userIdCandidates.push(numericId);
  }

  const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
  if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
    try {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        primaryOk = true;
        for (const r of rows) {
          const p = toPlainObj(r);
          const rn = String(p.roleName ?? p.role_name ?? '').trim();
          if (rn) dbRoles.add(rn);
        }
        if (dbRoles.size > 0) break;
      }
    } catch {
      primaryThrew = true;
    }

    if (dbRoles.size === 0) {
      try {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          primaryOk = true;
          for (const r of rows) {
            const p = toPlainObj(r);
            const rn = String(p.roleName ?? p.role_name ?? '').trim();
            if (rn) dbRoles.add(rn);
          }
          if (dbRoles.size > 0) break;
        }
      } catch {
        primaryThrew = true;
      }
    }
  } else if (typeof lookupDb?.getRepository === 'function') {
    try {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          primaryOk = true;
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const p = toPlainObj(r);
              const rn = String(p.roleName ?? p.role_name ?? '').trim();
              if (rn) dbRoles.add(rn);
            }
          }
          if (dbRoles.size > 0) break;
        }
      }
    } catch {
      primaryThrew = true;
    }
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[userIdCandidates.length - 1],
          appends: ['roles'],
        });
        secondaryOk = true;
        const plain = toPlainObj(userRec);
        for (const rn of normalizeRoleStrings(plain.roles)) {
          dbRoles.add(rn);
        }
      }
    } catch {
      secondaryThrew = true;
    }
  }

  const queriedOk = primaryOk || secondaryOk;
  const queryError = !queriedOk && (primaryThrew || secondaryThrew);
  return { queriedOk, queryError, roles: Array.from(dbRoles) };
}

export interface Wave4SessionGuardOptions {
  /**
   * Optional case-insensitive positive DB-role allowlist (lowercase role names).
   * When supplied, authenticated non-guest users whose DB roles have zero overlap
   * with this allowlist are rejected with 403 before the action handler executes.
   */
  allowedDbRoles?: ReadonlySet<string>;
  forbiddenCode?: string;
  forbiddenMessage?: string;
}

/**
 * Unified Wave 4 session & DB-role pre-gate:
 * - Rejects anonymous and guest-only sessions with 401. An empty role set fails an explicit allowlist with 403.
 * - Fails closed with 503/403 whenever DB role verification errors out or cannot confirm a valid internal role.
 * - When `options.allowedDbRoles` is supplied, positively enforces DB-role membership (unrelated roles -> 403).
 * - NEVER trusts spoofed `X-Role` header or `currentUser.roles` and NEVER swallows DB errors to let handlers run.
 */
export function wrapWave4ActionWithSessionGuard(
  handler: ResourcerActionHandler,
  db: Database,
  options: Wave4SessionGuardOptions = {},
): ResourcerActionHandler {
  return async (ctx, next) => {
    await hydrateNocoBaseAuthIfNeeded(ctx);

    const user = ctx.state?.currentUser as Record<string, unknown> | undefined;
    if (!user || typeof user !== 'object') {
      sendError(ctx, 401, 'UNAUTHORIZED', '请先登录有效研发工作台内部账号后再执行此操作');
      await next();
      return;
    }

    const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
    const rawUsername = String(user.username ?? '').trim().toLowerCase();
    if (
      !rawId ||
      WAVE4_GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
      WAVE4_GUEST_IDENTIFIERS.has(rawUsername) ||
      user.isGuest === true
    ) {
      sendError(ctx, 401, 'UNAUTHORIZED', '匿名或访客会话无权访问研发工作台服务，请先登录内部账号');
      await next();
      return;
    }

    const { queriedOk, queryError, roles: dbRoles } = await queryDbRolesForWave4Session(ctx, db, rawId);
    const nonGuestDbRoles = dbRoles.filter((r) => !WAVE4_GUEST_IDENTIFIERS.has(r.toLowerCase()));

    if (nonGuestDbRoles.length === 0 && (!options.allowedDbRoles || dbRoles.length > 0 || queryError)) {
      if (queriedOk) {
        sendError(
          ctx,
          401,
          'UNAUTHORIZED',
          '当前账号仅具备访客身份或未分配有效内部角色，无权访问研发工作台服务',
        );
      } else if (queryError) {
        sendError(
          ctx,
          503,
          'AUTH_ROLE_VERIFICATION_FAILED',
          '无法核验用户数据库角色，已按安全策略拒绝访问研发工作台服务',
        );
      } else {
        sendError(
          ctx,
          403,
          'FORBIDDEN',
          '未能核验有效数据库内部角色，拒绝访问研发工作台服务',
        );
      }
      await next();
      return;
    }

    if (options.allowedDbRoles) {
      const matchedAllowed = nonGuestDbRoles.some((r) =>
        options.allowedDbRoles!.has(r.toLowerCase()),
      );
      if (!matchedAllowed) {
        sendError(
          ctx,
          403,
          options.forbiddenCode ?? 'FORBIDDEN_WORKBENCH_ROLE',
          options.forbiddenMessage ?? '当前账号角色无权访问研发工作台受控资源',
        );
        await next();
        return;
      }
    }

    await handler(ctx, next);
  };
}

function mergeUniqueActions(
  groups: ReadonlyArray<Record<string, ResourcerActionHandler>>,
  db: Database,
): Record<string, ResourcerActionHandler> {
  const merged: Record<string, ResourcerActionHandler> = {};
  for (const group of groups) {
    for (const [name, handler] of Object.entries(group)) {
      if (Object.prototype.hasOwnProperty.call(merged, name)) {
        throw new Error(`Duplicate Wave 4 plmWorkbench action name detected: ${name}`);
      }
      merged[name] = wrapWave4ActionWithSessionGuard(handler, db);
    }
  }
  return merged;
}

export function createWave4Actions(
  pluginOrDb: Wave4PluginOrDb,
  policyGate?: RdPolicyGateRegistry,
): Record<string, ResourcerActionHandler> {
  const db = resolvePluginDb(pluginOrDb);
  return mergeUniqueActions(
    [
      createDocRmaPilotActions(pluginOrDb),
      createIntelIntakeActions(pluginOrDb, { env: {} }),
      createWave4ReadinessActions(pluginOrDb),
      createCommercialLoopActions(pluginOrDb, policyGate),
      createDrawingDiffActions(pluginOrDb),
      createAiPrereviewActions(pluginOrDb),
      createEcnImpactActions(pluginOrDb),
      createBomRollupActions(pluginOrDb),
      createParametricLibActions(pluginOrDb),
      createCapacityBaselineActions(pluginOrDb),
      createDfmeaLabActions(pluginOrDb),
      createCbbTrlScoreActions(pluginOrDb),
    ],
    db,
  );
}
