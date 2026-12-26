import { createHash } from 'node:crypto';
import type { Database } from '../database';
import { McpFault } from './errors';

export type Identity = { credentialId: string; unionId: string };
export const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');

export async function authenticate(db: Database, authorization: string | null): Promise<Identity> {
  const token = /^Bearer (pmcp_[A-Za-z0-9_-]{40,})$/.exec(authorization ?? '')?.[1];
  if (!token) throw new McpFault('UNAUTHORIZED', '需要有效的 Bearer 凭证', 401);
  const [credential] = await db.query<{ id: string; union_id: string }>(
    'SELECT id, union_id FROM planning.plan_credentials WHERE token_hash = $1 AND revoked_at IS NULL', [tokenDigest(token)],
  );
  if (!credential) throw new McpFault('UNAUTHORIZED', '凭证无效或已作废', 401);
  return { credentialId: credential.id, unionId: credential.union_id };
}

export async function reserve(db: Database, identity: Identity) {
  return db.transaction(async (query) => {
    await query("SELECT pg_advisory_xact_lock(hashtextextended('planning-rate:' || $1, 0))", [identity.credentialId]);
    const [row] = await query<{ count: number }>(
      "SELECT count(*)::int AS count FROM planning.plan_call_logs WHERE credential_id = $1 AND tool NOT LIKE 'credentials:%' AND created_at >= clock_timestamp() - interval '1 minute'",
      [identity.credentialId],
    );
    if (row.count >= 60) throw new McpFault('RATE_LIMITED', '每分钟最多请求 60 次', 429);
    const [log] = await query<{ id: string }>(`INSERT INTO planning.plan_call_logs
      (credential_id, union_id, tool, status, error_code, created_at)
      SELECT id, union_id, 'http:pending', 'error', 'REQUEST_PENDING', clock_timestamp()
      FROM planning.plan_credentials WHERE id = $1 AND revoked_at IS NULL RETURNING id::text`, [identity.credentialId]);
    if (!log) throw new McpFault('UNAUTHORIZED', '凭证无效或已作废', 401);
    return log.id;
  });
}

export async function finish(db: Database, logId: string, started: number, operation: string, fault?: McpFault) {
  const result = await db.query(`UPDATE planning.plan_call_logs SET tool = $2, status = $3, duration_ms = $4, error_code = $5
    WHERE id = $1 AND status = 'error' AND error_code = 'REQUEST_PENDING' RETURNING id`,
  [logId, operation, fault ? fault.status === 403 ? 'denied' : 'error' : 'success', Math.max(0, Date.now() - started), fault?.code ?? null]);
  if (result.length !== 1) throw new Error('Audit completion failed');
}
