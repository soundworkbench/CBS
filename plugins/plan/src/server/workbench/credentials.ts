import { z } from 'zod';
import type { McpCredential } from '../../shared/panels';
import type { Database, Query } from '../database';
import type { Actor } from './annual';
import { isRoleScoped, validUserId, type RoleState } from './roles';
import { WorkbenchError } from './errors';

const unionIdSchema = z.string().regex(/^[^\s]{1,256}$/).refine((id) => !id.startsWith('guest:'));

export function credentialBindings(config?: string) {
  let bindings: unknown;
  try { bindings = JSON.parse(config || '{}'); }
  catch { throw new Error('Invalid PLANNING_MCP_IDENTITY_BINDINGS'); }
  const parsed = z.record(z.string().regex(/^\d+$/), unionIdSchema).safeParse(bindings);
  if (!parsed.success || new Set(Object.values(parsed.data)).size !== Object.keys(parsed.data).length) {
    throw new Error('Invalid PLANNING_MCP_IDENTITY_BINDINGS');
  }
  return new Map(Object.entries(parsed.data));
}

export function boundIdentity(state: RoleState | undefined, lookup: (id: string) => string | undefined) {
  const user = state?.currentUser;
  if (!validUserId(user?.id) || isRoleScoped(state)) return;
  return lookup(String(user.id)) ?? (typeof user.unionId === 'string' ? user.unionId :
    typeof user.union_id === 'string' ? user.union_id : undefined);
}

function credentialOwner(actor: Actor) {
  const parsed = unionIdSchema.safeParse(actor.unionId);
  if (!parsed.success) throw new WorkbenchError(403, '当前账号缺少已验证的飞书身份绑定');
  return parsed.data;
}

export function listCredentials(query: Query, actor: Actor) {
  return query<McpCredential>(`SELECT c.id, c.label, c.created_at, c.revoked_at,
    (SELECT max(log.created_at) FROM planning.plan_call_logs log WHERE log.credential_id = c.id
      AND log.tool NOT LIKE 'credentials:%' AND log.status = 'success') AS last_used_at
    FROM planning.plan_credentials c WHERE c.union_id = $1 ORDER BY c.created_at DESC, c.id`, [credentialOwner(actor)]);
}

export function issueCredential(actor: Actor): never {
  credentialOwner(actor);
  throw new WorkbenchError(410, '规划工作台旧版 MCP 凭证签发已停用，请前往「个人设置 → MCP 接入」通过共享外壳统一签发。');
}

export function revokeCredential(db: Database, actor: Actor, id: string) {
  const unionId = credentialOwner(actor);
  return db.transaction(async (query) => {
    const [revoked] = await query<{ id: string }>(`UPDATE planning.plan_credentials SET revoked_at = clock_timestamp(),
      _migration_owned = false WHERE id = $1 AND union_id = $2 AND revoked_at IS NULL RETURNING id`, [id, unionId]);
    if (!revoked) throw new WorkbenchError(404, '有效凭证不存在');
    await query(`INSERT INTO planning.plan_call_logs (credential_id, union_id, tool, status, created_at)
      VALUES ($1, $2, 'credentials:revoke', 'success', clock_timestamp())`, [id, unionId]);
    return revoked;
  });
}
