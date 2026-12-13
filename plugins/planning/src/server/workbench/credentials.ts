import { z } from 'zod';
import { randomBytes, randomUUID } from 'node:crypto';
import type { McpCredential } from '../../shared/panels';
import type { Database, Query } from '../database';
import { tokenDigest } from '../mcp/access';
import type { Actor } from './annual';
import { mcpSettingsPath, planningRoles } from '../../shared/workbench';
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

// The shell has already filtered settings by granted role. Only narrow this
// request's projection, never the shared registration or another domain.
export function filterPlanningSettings(state: RoleState, body: unknown, lookup: (id: string) => string | undefined) {
  const data = (body as { data?: { viewerKey?: string; roles?: string[];
    domains?: { id: string; settings?: { path: string }[] }[] } })?.data;
  if (!Array.isArray(data?.domains)) return;
  const domain = data.domains.find(item => item.id === 'planning');
  if (!domain?.settings?.length) return;
  if (data.viewerKey === String(state.currentUser?.id) && data.roles?.some(role => planningRoles.includes(role)) &&
      unionIdSchema.safeParse(boundIdentity(state, lookup)).success) return;
  data.domains = data.domains.map(item => item === domain
    ? { ...item, settings: item.settings?.filter(setting => setting.path !== mcpSettingsPath) } : item);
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

function audit(query: Query, id: string, unionId: string, operation: 'issue' | 'revoke') {
  return query(`INSERT INTO planning.plan_call_logs (credential_id, union_id, tool, status, created_at)
    VALUES ($1, $2, $3, 'success', clock_timestamp())`, [id, unionId, 'credentials:' + operation]);
}

export function issueCredential(db: Database, actor: Actor, label: string) {
  const unionId = credentialOwner(actor);
  return db.transaction(async (query) => {
    await query("SELECT pg_advisory_xact_lock(hashtextextended('planning-credentials:' || $1, 0))", [unionId]);
    const [active] = await query<{ count: number }>(
      'SELECT count(*)::int AS count FROM planning.plan_credentials WHERE union_id = $1 AND revoked_at IS NULL', [unionId],
    );
    if (active.count >= 3) throw new WorkbenchError(409, '每人最多可保留 3 把有效凭证');
    const token = 'pmcp_' + randomBytes(32).toString('base64url');
    const [credential] = await query<McpCredential>(`INSERT INTO planning.plan_credentials
      (id, union_id, label, token_hash, created_at) VALUES ($1, $2, $3, $4, clock_timestamp())
      RETURNING id, label, created_at, revoked_at, NULL::timestamptz AS last_used_at`,
    [randomUUID(), unionId, label, tokenDigest(token)]);
    await audit(query, credential.id, unionId, 'issue');
    return { credential, token };
  });
}

export function revokeCredential(db: Database, actor: Actor, id: string) {
  const unionId = credentialOwner(actor);
  return db.transaction(async (query) => {
    const [revoked] = await query<{ id: string }>(`UPDATE planning.plan_credentials SET revoked_at = clock_timestamp(),
      _migration_owned = false WHERE id = $1 AND union_id = $2 AND revoked_at IS NULL RETURNING id`, [id, unionId]);
    if (!revoked) throw new WorkbenchError(404, '有效凭证不存在');
    await audit(query, id, unionId, 'revoke');
    return revoked;
  });
}
