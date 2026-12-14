import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import type { SunsetState } from '../../shared/wave4-readiness/sunset';
import { runInIpdOpsTransaction } from '../ipd-ops/errors';
import {
  assertWave4Authenticated, assertZeroPiiAndNoPrivatePath, getModelOrThrow, toPlain,
  Wave4ReadinessError, type Wave4ReadinessActor,
} from './errors';

export const SUNSET_MANAGER_ROLES: ReadonlySet<string> = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
]);
const managers = SUNSET_MANAGER_ROLES;
const members = new Set<string>([...WORKBENCH_WRITE_ALLOWED_ROLES, 'pmo', 'rd_viewer']);
const action = 'sunset_control';
const auditTable = 'rd_workbox_audit_logs';
const defaults = { allLogin: false, liveCards: false, nativeOnly: false, legacySync: true };
const change = z.object({
  key: z.enum(['allLogin', 'liveCards', 'nativeOnly', 'legacySync']),
  enabled: z.boolean(), reason: z.string().trim().min(1).max(200),
  version: z.number().int().nonnegative(),
}).strict();

export function canManageSunset(actor: Wave4ReadinessActor) {
  assertWave4Authenticated(actor);
  return actor.roles.some(role => managers.has(role));
}

export function requireManager(actor: Wave4ReadinessActor) {
  if (!canManageSunset(actor)) throw new Wave4ReadinessError('FORBIDDEN', 403, '仅管理员或 PMO 可操作');
}

export async function memberIds(db: Database, writersOnly = false) {
  const rows = await getModelOrThrow(db, 'rolesUsers').findAll({ attributes: ['userId', 'roleName'] });
  const ids = new Set<string>();
  for (const row of rows) {
    const binding = toPlain(row);
    const id = String(binding.userId ?? binding.user_id ?? '').trim();
    const role = binding.roleName ?? binding.role_name;
    if (id && members.has(role) && (!writersOnly || role !== 'rd_viewer')) ids.add(id);
  }
  return ids;
}

// The latest immutable audit entry is also the complete policy snapshot.
export async function readSunsetState(db: Database, transaction?: unknown): Promise<SunsetState> {
  const rows = await getModelOrThrow(db, auditTable).findAll({
    where: { action }, order: [['id', 'DESC']], limit: 10, transaction,
  });
  const events = rows.map(toPlain).filter((r: any) => r.action === action);
  const latest = events[0]?.detail_json;
  return {
    flags: latest?.flags ?? { ...defaults }, version: latest?.version ?? 0,
    audit: events.map((row: any) => {
      const { key, enabled, reason, version, before } = row.detail_json;
      return { key, enabled, reason, version, before, operator: String(row.actor_user_id),
        time: new Date(row.created_at).toISOString() };
    }),
  };
}

export async function liveCardsEnabled(db: Database): Promise<boolean> {
  try {
    return (await readSunsetState(db)).flags.liveCards === true;
  } catch {
    // Missing or unreadable policy is never permission to send.
    return false;
  }
}

export async function updateSunsetState(db: Database, actor: Wave4ReadinessActor, body: unknown) {
  requireManager(actor);
  const parsed = change.safeParse(body);
  if (!parsed.success) throw new Wave4ReadinessError('INVALID_CONTROL', 400, '请选择开关并填写变更原因');
  const input = parsed.data;
  assertZeroPiiAndNoPrivatePath(input.reason, '原因');
  return runInIpdOpsTransaction(db, action, async transaction => {
    if (!transaction) throw new Wave4ReadinessError('NO_TRANSACTION', 503, '暂时无法安全更新配置');
    const state = await readSunsetState(db, transaction);
    const before = state.flags[input.key];
    if (input.version !== state.version || input.enabled === before) {
      throw new Wave4ReadinessError('VERSION_CONFLICT', 409, '开关状态已变化，请刷新后重新确认');
    }
    const flags = { ...state.flags, [input.key]: input.enabled };
    await getModelOrThrow(db, auditTable).create({
      action, actor_user_id: actor.numericUserId, actor_name: actor.name, created_at: new Date(),
      detail_json: { ...input, before, version: state.version + 1, flags },
    }, { transaction });
    return readSunsetState(db, transaction);
  });
}
