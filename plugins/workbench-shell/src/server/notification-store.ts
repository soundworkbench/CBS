import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { delegation, domains, revoke } from '../shared/notifications';
import type { McpToolActor, NotificationMessage } from '../shared/server-registry';
import { privileged } from './admin-members';
import { createMcpKeys, McpError, type McpDatabase } from './mcp-keys';

const identities = 'sw_user_channel_identities';
export const notificationTables = ['sw_approval_delegations', 'sw_notification_deliveries', identities];
const identityIndexes = [
  { name: 'idx_sw_user_chan_id_user_chan', fields: ['user_id', 'channel'], unique: true },
  { name: 'idx_sw_user_chan_id_chan_ext', fields: ['channel', 'external_id_type', 'external_id'], unique: true },
];

const indexChecks = new WeakMap<McpDatabase, Promise<void>>();
export async function ensureIdentityIndexes(db: McpDatabase) {
  if (db.sequelize.getDialect() !== 'postgres') return;
  let pending = indexChecks.get(db);
  if (!pending) {
    pending = (async () => {
      for (const { name, fields } of identityIndexes) {
        await db.sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${name} ON ${identities} (${fields.join(', ')})`);
      }
    })().catch(error => {
      indexChecks.delete(db);
      throw error;
    });
    indexChecks.set(db, pending);
  }
  await pending;
}

export async function syncNotifications(db: McpDatabase) {
  for (const table of notificationTables) {
    await db.getCollection(table).model.sync({ force: false, alter: false });
  }
  indexChecks.delete(db);
  await ensureIdentityIndexes(db);
}
export type Row = Record<string, unknown>;
export const denied = () => new McpError(403, 'Notification access denied');
export const conflict = () => new McpError(409, 'Notification state conflict');
export const iso = (value: unknown) => new Date(value instanceof Date ? value : String(value)).toISOString();
export const json = (value: unknown) => typeof value === 'string' ? JSON.parse(value) : value;

export function defineNotifications(db: McpDatabase) {
  const field = (name: string, type = 'string', allowNull = false) => ({ name, type, allowNull });
  const base = (name: string) => ({ name, tableName: name, autoGenId: false, timestamps: false,
    createdAt: false, updatedAt: false });
  const common = [{ ...field('id'), primaryKey: true }, field('status'), field('created_at', 'date')];
  db.collection({
    ...base('sw_approval_delegations'),
    indexes: [
      { name: 'idx_sw_delegations_delegator_status_ends', fields: ['delegator_user_id', 'status', 'ends_at'] },
      { name: 'sw_approval_delegations_delegate_user_id_created_at', fields: ['delegate_user_id', 'created_at'] },
    ],
    fields: [...common, field('delegator_user_id'), field('delegate_user_id'), field('domains', 'json'),
      field('starts_at', 'date'), field('ends_at', 'date'), field('reason', 'text'), field('revoked_at', 'date', true)],
  });
  db.collection({
    ...base('sw_notification_deliveries'),
    indexes: [
      { name: 'idx_sw_notif_delivery_recipient_domain_object',
        fields: ['effective_recipient_user_id', 'domain', 'object_id', 'created_at'] },
      { name: 'sw_notification_deliveries_status_next_attempt_at', fields: ['status', 'next_attempt_at'] },
    ],
    fields: [...common, { ...field('dedupe_key'), unique: true }, field('channel'), field('domain'), field('event_type'),
      field('object_id'), field('actor_user_id'), field('recipient_user_id'), field('effective_recipient_user_id'),
      field('title'), field('summary', 'text'), field('action_url', 'text', true), field('payload_json', 'json'),
      field('retry_count', 'integer'), field('sent_at', 'date', true), field('error_message', 'string', true),
      field('next_attempt_at', 'date', true), field('claim_id', 'string', true), field('decision', 'string', true)],
  });
  db.collection({
    ...base(identities),
    indexes: identityIndexes,
    fields: [{ ...field('id'), primaryKey: true }, field('user_id'), field('channel'),
      { ...field('external_id_type'), validate: { isIn: [['open_id', 'union_id']] } },
      field('external_id'), field('source'), field('updated_at', 'date')],
  });
}

function edge(row: Row) {
  return {
    from: String(row.delegator_user_id), to: String(row.delegate_user_id),
    scopes: domains.parse(json(row.domains)) as string[], start: iso(row.starts_at), end: iso(row.ends_at),
  };
}

function intersect(a: string[], b: string[]) {
  return a.includes('*') ? b : b.includes('*') ? a : a.filter(value => b.includes(value));
}

// Follow only paths with a common domain and a nonempty intersection of all time windows.
function checkGraph(input: z.infer<typeof delegation>, owner: string, rows: Row[]) {
  const graph = new Map<string, ReturnType<typeof edge>[]>();
  for (const row of rows) {
    const link = edge(row);
    if (link.from === owner && intersect(link.scopes, input.domains).length) throw conflict();
    const links = graph.get(link.from) ?? [];
    links.push(link);
    graph.set(link.from, links);
  }
  const pending = [{ user: input.delegateUserId, scopes: input.domains as string[],
    start: input.startsAt, end: input.endsAt, seen: new Set<string>() }];
  while (pending.length) {
    const { user, scopes, start, end, seen } = pending.pop()!;
    if (user === owner || seen.has(user)) throw new McpError(400, 'Circular delegation');
    for (const link of graph.get(user) ?? []) {
      const common = intersect(scopes, link.scopes);
      if (common.length && start < link.end && end > link.start) {
        pending.push({ user: link.to, scopes: common, start: start > link.start ? start : link.start,
          end: end < link.end ? end : link.end, seen: new Set(seen).add(user) });
      }
    }
  }
}

export function notificationStore(db: McpDatabase) {
  const isPostgres = () => db.sequelize.getDialect() === 'postgres';
  const identity = createMcpKeys(db).identity;
  const query = (sql: string, bind: unknown[], transaction?: object) =>
    db.sequelize.query(sql, { type: 'SELECT', bind, transaction });

  async function audit(actor: string, action: string, id: string, after: object, tx: object) {
    await query(`INSERT INTO sw_governance_audit_logs
      (actor_user_id,action,target_type,target_id,before_json,after_json,status,created_at)
      VALUES ($1,$2,$3,$4,NULL,$5,'ok',$6)`, [actor, action, action.startsWith('delegations') ? 'delegation' : 'notification',
      id, JSON.stringify(after), new Date().toISOString()], tx);
  }

  async function resolve(owner: string, domain: string, at: string, tx?: object) {
    const links = await query(`SELECT * FROM sw_approval_delegations
      WHERE (delegator_user_id=$1 OR delegate_user_id=$1) AND status='active' AND starts_at<=$2 AND ends_at>$2`,
    [owner, at], tx);
    const scoped = links.map(edge).filter(link => link.scopes.includes('*') || link.scopes.includes(domain));
    const outgoing = scoped.filter(link => link.from === owner);
    const target = outgoing[0]?.to;
    if (!target || outgoing.length !== 1 || scoped.some(link => link.from === target)) return owner;
    return target;
  }

  async function create(actor: McpToolActor, values: unknown, tx: object) {
    const input = delegation.parse(values);
    const owner = input.delegatorUserId ?? actor.userId;
    if (owner !== actor.userId && !actor.roles.some(privileged)) throw denied();
    if (owner === input.delegateUserId) throw new McpError(400, 'Invalid delegate');
    if (owner !== actor.userId) await identity(owner, undefined, tx);
    await identity(input.delegateUserId, undefined, tx);
    // Serialize graph edits across application processes. SQLite serializes writes itself.
    if (isPostgres()) await query('LOCK TABLE sw_approval_delegations IN SHARE ROW EXCLUSIVE MODE', [], tx);
    const rows = await query(`SELECT * FROM sw_approval_delegations
      WHERE status='active' AND starts_at<$1 AND ends_at>$2`, [input.endsAt, input.startsAt], tx);
    checkGraph(input, owner, rows);
    const id = randomUUID();
    const now = new Date().toISOString();
    const status = input.endsAt <= now ? 'expired' : 'active';
    await query(`INSERT INTO sw_approval_delegations
      (id,delegator_user_id,delegate_user_id,domains,starts_at,ends_at,reason,status,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, owner, input.delegateUserId, JSON.stringify(input.domains),
      input.startsAt, input.endsAt, input.reason, status, now], tx);
    const { reason, ...details } = input;
    await audit(actor.userId, 'delegationsCreate', id, { ...details, delegatorUserId: owner, status }, tx);
    return { id, ...input, delegatorUserId: owner, status, createdAt: now };
  }

  async function cancel(actor: McpToolActor, values: unknown, tx: object) {
    const { id } = revoke.parse(values);
    const [row] = await query('SELECT delegator_user_id FROM sw_approval_delegations WHERE id=$1', [id], tx);
    if (!row || (row.delegator_user_id !== actor.userId && !actor.roles.some(privileged))) throw denied();
    const now = new Date().toISOString();
    const [updated] = await query(`UPDATE sw_approval_delegations SET status='revoked',revoked_at=$1
      WHERE id=$2 AND status='active' AND ends_at>$1 RETURNING id`, [now, id], tx);
    if (!updated) throw conflict();
    await audit(actor.userId, 'delegationsRevoke', id, { status: 'revoked', revokedAt: now }, tx);
    return { id, status: 'revoked', revokedAt: now };
  }
  // Keep per-attempt metadata until the lease update and its audit commit together.
  const dispatchAudits = new WeakMap<Readonly<NotificationMessage>, { action: string; details: object }>();
  return { query, identity, audit, resolve, create, cancel, isPostgres, dispatchAudits };
}
