import type { Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import {
  BOM_SUBSTITUTE_ACTION_NAMES,
  createBomSubstituteActions,
} from './bom-substitute/actions';
import {
  COLLAB_OPS_ACTION_NAMES,
  createCollabOpsActions,
  type CreateCollabOpsActionsOptions,
} from './collab-ops/actions';
import {
  createDefectFeishuActions,
  DEFECT_FEISHU_CALLBACK_ACTION_NAMES,
  DEFECT_FEISHU_LOGGED_IN_ACTION_NAMES,
  type CreateDefectFeishuActionsOptions,
} from './defect-feishu/actions';
import {
  createFirmwareBomActions,
  FIRMWARE_BOM_ACTION_NAMES,
} from './firmware-bom/actions';
import type { ResourcerActionHandler } from './plugin-action-helpers';
import { wrapWave4ActionWithSessionGuard } from './plugin-wave4-actions';
import { plmConstraints } from './rbac-policy';
import {
  createPowerUxActions,
  POWER_UX_ACTION_NAMES,
} from './power-ux/actions';
import {
  createWorkboxActions,
  WORKBOX_ACTION_NAMES,
} from './workbox/actions';

export type Wave3PluginOrDb = Plugin | { db: Database } | Database;

/**
 * All 32 Wave 3 business actions that require an authenticated `loggedIn` session.
 * Every handler additionally enforces server-side DB-backed auth/RBAC fail-closed checks.
 */
export const WAVE3_LOGGED_IN_ACTION_NAMES = [
  ...WORKBOX_ACTION_NAMES,
  ...POWER_UX_ACTION_NAMES,
  ...COLLAB_OPS_ACTION_NAMES,
  ...DEFECT_FEISHU_LOGGED_IN_ACTION_NAMES,
  ...BOM_SUBSTITUTE_ACTION_NAMES,
  ...FIRMWARE_BOM_ACTION_NAMES,
] as const;

/**
 * Only `feishuApprovalCallback` (Feishu interactive card webhook callback) is exposed
 * on the public callback channel; inside the handler it strictly enforces fail-closed
 * HMAC-SHA256 signature verification, <= 300s replay window, timingSafeEqual, and DB role checks.
 */
export const WAVE3_CALLBACK_ACTION_NAMES = [
  ...DEFECT_FEISHU_CALLBACK_ACTION_NAMES,
] as const;

export const WAVE3_ALL_ACTION_NAMES = [
  ...WAVE3_LOGGED_IN_ACTION_NAMES,
  ...WAVE3_CALLBACK_ACTION_NAMES,
] as const;

export interface CreateWave3ActionsOptions {
  env?: Record<string, string | undefined>;
  transport?: CreateCollabOpsActionsOptions['transport'];
  fetchFn?: CreateDefectFeishuActionsOptions['fetchFn'];
  hmacSecret?: CreateDefectFeishuActionsOptions['hmacSecret'];
}

export function createWave3Actions(
  pluginOrDb: Wave3PluginOrDb,
  options: CreateWave3ActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  const collabOptions: CreateCollabOpsActionsOptions = {};
  if (options.env !== undefined) collabOptions.env = options.env;
  if (options.transport !== undefined) collabOptions.transport = options.transport;
  if (options.fetchFn !== undefined) collabOptions.fetchFn = options.fetchFn;

  const defectOptions: CreateDefectFeishuActionsOptions = {};
  if (options.env !== undefined) defectOptions.env = options.env;
  if (options.fetchFn !== undefined) defectOptions.fetchFn = options.fetchFn;
  if (options.hmacSecret !== undefined) defectOptions.hmacSecret = options.hmacSecret;

  const db = 'db' in pluginOrDb ? pluginOrDb.db : pluginOrDb;
  const actions: Record<string, ResourcerActionHandler> = {
    ...createWorkboxActions(pluginOrDb),
    ...createPowerUxActions(pluginOrDb),
    ...createCollabOpsActions(pluginOrDb, collabOptions),
    ...createDefectFeishuActions(pluginOrDb, defectOptions),
    ...createBomSubstituteActions(pluginOrDb),
    ...createFirmwareBomActions(pluginOrDb),
  };
  // Public callbacks authenticate the signed request independently of the host session.
  for (const name of WAVE3_LOGGED_IN_ACTION_NAMES) {
    actions[name] = wrapWave4ActionWithSessionGuard(actions[name], db, {
      allowedDbRoles: plmConstraints.accounts,
    });
  }
  return actions;
}
