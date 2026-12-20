import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { McpToolActor } from '../shared/mcp-registry';
import { redactText } from './mcp-privacy';
import { activeRoleScope, resolveGrantedRoles, type RoleState } from './roles';

const KEYS = 'sw_mcp_api_keys';
const LEGACY = 'rd_mcp_api_keys';
const AUDIT = 'sw_mcp_audit_logs';
export const privateMcpCollections = new Set([KEYS, AUDIT, LEGACY]);
type KeyTable = typeof KEYS | typeof LEGACY;
type Row = Record<string, unknown>;
type Transaction = object;

export interface McpDatabase {
  collection(definition: object): unknown;
  getCollection(name: string): { model: { sync(options: object): Promise<unknown> } };
  getRepository(name: 'users'): { findOne(options: object): Promise<{ id: string | number; nickname?: string } | null> };
  getRepository(name: 'rolesUsers'): { find(options: object): Promise<{ roleName: string }[]> };
  sequelize: {
    getDialect(): string;
    transaction<T>(run: (tx: Transaction) => Promise<T>): Promise<T>;
    query(sql: string, options?: { type: 'SELECT'; bind: unknown[]; transaction?: Transaction }): Promise<Row[]>;
  };
}

function field(name: string, type = 'string', allowNull = false) {
  return { name, type, allowNull };
}

export function registerMcpCollections(db: McpDatabase) {
  const base = (name: string) => ({
    name, tableName: name, autoGenId: false, timestamps: false, createdAt: false, updatedAt: false,
  });
  const id = () => ({ ...field('id', 'integer'), primaryKey: true, autoIncrement: true });
  db.collection({
    ...base(KEYS),
    indexes: [
      { name: 'sw_mcp_api_keys_user_id_revoked_at_expires_at', fields: ['user_id', 'revoked_at', 'expires_at'] },
    ],
    fields: [
      id(), { ...field('key_id'), unique: true }, field('key_prefix'), field('secret_hash'),
      field('user_id', 'bigInt'), field('name'), field('expires_at', 'date'), field('revoked_at', 'date', true),
      field('revoked_by', 'bigInt', true), { ...field('revoke_reason'), defaultValue: '' },
      field('last_used_at', 'date', true), { ...field('call_count', 'bigInt'), defaultValue: 0 }, field('created_at', 'date'),
    ],
  });
  db.collection({
    ...base(AUDIT),
    indexes: [
      { name: 'sw_mcp_audit_logs_user_id_created_at', fields: ['user_id', 'created_at'] },
      { name: 'sw_mcp_audit_logs_key_id_created_at', fields: ['key_id', 'created_at'] },
      { name: 'sw_mcp_audit_logs_status_created_at', fields: ['status', 'created_at'] },
    ],
    fields: [
      id(), field('key_id'), field('user_id', 'bigInt'), field('domain_id'), field('tool_name'),
      field('action_kind'), field('target_entity'), field('target_id'), field('status'), field('denied_reason'),
      field('duration_ms', 'integer'), field('created_at', 'date'),
    ],
  });
}

export async function syncMcpCollections(db: McpDatabase) {
  for (const table of [KEYS, AUDIT]) {
    await db.getCollection(table).model.sync({ force: false, alter: false });
  }
  const sql = db.sequelize;
  if (sql.getDialect() === 'postgres') {
    await sql.query(`CREATE OR REPLACE FUNCTION sw_mcp_reject_mutation() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'MCP audit is append-only'; END; $$`);
    await sql.query(`DO $$ BEGIN
      CREATE TRIGGER sw_mcp_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON sw_mcp_audit_logs
      FOR EACH STATEMENT EXECUTE FUNCTION sw_mcp_reject_mutation();
      EXCEPTION WHEN duplicate_object THEN NULL;
    END; $$`);
  } else if (sql.getDialect() === 'sqlite') {
    for (const op of ['UPDATE', 'DELETE']) {
      await sql.query(`CREATE TRIGGER IF NOT EXISTS sw_mcp_no_${op} BEFORE ${op} ON sw_mcp_audit_logs
        BEGIN SELECT RAISE(ABORT, 'MCP audit is append-only'); END`);
    }
  } else {
    throw new Error('Unsupported MCP audit database');
  }
}

export class McpError extends Error {
  constructor(readonly status: number, reason: string, readonly code = -32000) {
    super(reason);
  }
}

export interface McpAudit {
  keyId: string;
  userId: string;
  domainId: string;
  toolName: string;
  actionKind: 'read' | 'write' | 'protocol' | 'admin_revoke';
  started: number;
  target?: KeyTable;
}

export function startAudit(toolName: string, actionKind: McpAudit['actionKind']): McpAudit {
  return { keyId: '', userId: '0', domainId: '', toolName, actionKind, started: Date.now() };
}

export async function appendAudit(db: McpDatabase, entry: McpAudit, error?: McpError, transaction?: Transaction) {
  const { keyId, userId, domainId, toolName, actionKind, target, started } = entry;
  const status = !error ? 'ok' : error.status >= 500 ? 'error' : 'denied';
  await db.sequelize.query(`INSERT INTO sw_mcp_audit_logs
    (key_id, user_id, domain_id, tool_name, action_kind, target_entity, target_id, status, denied_reason, duration_ms, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, {
    type: 'SELECT', transaction, bind: [
      keyId, userId, domainId, toolName, actionKind, target ?? '', target ? keyId : '', status,
      error?.message ?? '', Math.max(0, Date.now() - started), new Date().toISOString(),
    ],
  });
}

const bearer = /^Bearer +swb_mcp_([a-f0-9]{16})\.([A-Za-z0-9_-]{32,128})$/;
const keyIdSchema = z.string().regex(/^[a-f0-9]{16}$/);
const cleanText = (length: number) => z.string().trim().max(length).refine(value => redactText(value) === value);
const createInput = z.object({
  name: cleanText(80).refine(Boolean),
  ttlDays: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]),
}).strict();
const revokeInput = z.object({ keyId: keyIdSchema, reason: cleanText(200).optional() }).strict();
const page = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().nonnegative().max(1_000_000).default(0),
});
const keysQuery = page.extend({ scope: z.enum(['personal', 'team']).default('personal') }).strict();
const auditQuery = page.extend({
  keyId: keyIdSchema.optional(), userId: z.string().regex(/^[1-9]\d{0,18}$/).optional(),
  toolName: z.string().min(1).max(128).optional(), status: z.enum(['ok', 'error', 'denied']).optional(),
}).strict();

function hash(secret: string) {
  return 'sha256:' + createHash('sha256').update(secret, 'utf8').digest('hex');
}

function status(row: Row) {
  if (row.revoked_at != null) return 'revoked';
  return new Date(String(row.expires_at)).getTime() > Date.now() ? 'active' : 'expired';
}

function publicKey(row: Row) {
  return {
    id: row.id, keyId: row.key_id, keyPrefix: row.key_prefix, userId: String(row.user_id),
    name: redactText(String(row.name)), status: status(row), expiresAt: row.expires_at, revokedAt: row.revoked_at,
    revokedBy: row.revoked_by == null ? null : String(row.revoked_by), revokeReason: redactText(String(row.revoke_reason)),
    lastUsedAt: row.last_used_at, callCount: Number(row.call_count), createdAt: row.created_at,
    source: row.source === 'legacy' ? 'legacy' : 'primary',
  };
}

const columns = 'id,key_id,key_prefix,user_id,name,expires_at,revoked_at,revoked_by,revoke_reason,last_used_at,call_count,created_at';
const admin = (actor: McpToolActor) => actor.roles.some(role => role === 'root' || role === 'admin');

export function createMcpKeys(db: McpDatabase) {
  const sql = db.sequelize;
  const query = (statement: string, bind: unknown[] = [], transaction?: Transaction) =>
    sql.query(statement, { type: 'SELECT', bind, transaction });
  // The legacy plugin may be disabled while its issued keys still exist.
  async function tables(transaction?: Transaction): Promise<KeyTable[]> {
    const check = sql.getDialect() === 'postgres'
      ? "SELECT to_regclass('rd_mcp_api_keys') AS present"
      : "SELECT name AS present FROM sqlite_master WHERE type='table' AND name='rd_mcp_api_keys'";
    return (await query(check, [], transaction))[0]?.present ? [KEYS, LEGACY] : [KEYS];
  }

  async function lookup(keyId: string, transaction?: Transaction) {
    async function find(table: KeyTable) {
      const [row] = await query(`SELECT ${columns},secret_hash FROM ${table} WHERE key_id=$1`, [keyId], transaction);
      return row && { row, table };
    }
    const primary = await find(KEYS);
    if (primary) return primary;
    if ((await tables(transaction)).includes(LEGACY)) return find(LEGACY);
  }

  async function identity(userId: string, session?: RoleState, transaction?: Transaction): Promise<McpToolActor> {
    if (!/^[1-9]\d{0,18}$/.test(userId)) throw new McpError(401, 'Invalid identity');
    const user = await db.getRepository('users').findOne({
      filterByTk: userId, fields: ['id', 'nickname'], transaction, lock: transaction ? 'UPDATE' : undefined,
    });
    if (!user || String(user.id) !== userId) throw new McpError(401, 'Invalid identity');
    const grants = await db.getRepository('rolesUsers').find({ filter: { userId }, fields: ['roleName'], raw: true, transaction });
    const assigned = grants.map(g => g.roleName).filter(role =>
      typeof role === 'string' && role.trim() && !/^(guest|anonymous|__union__)$/i.test(role));
    const { activeRole, activeRoles, isApiKey } = activeRoleScope(session);
    const roles = session ? resolveGrantedRoles(activeRole, activeRoles, assigned, isApiKey) : assigned;
    if (isApiKey || !roles.length) throw new McpError(403, 'Verified session role required');
    return {
      userId, roles: Object.freeze(roles), numericUserId: Number.isSafeInteger(Number(userId)) ? Number(userId) : null,
      displayName: redactText(user.nickname || 'User ' + userId), keyId: '', keyName: '', keyPrefix: '',
    };
  }

  async function authenticate(header: unknown, audit: McpAudit) {
    const match = typeof header === 'string' && bearer.exec(header.trim());
    if (!match) throw new McpError(401, 'Invalid bearer');
    const keyId = audit.keyId = match[1]!;
    const found = await lookup(keyId);
    const stored = String(found?.row.secret_hash ?? '');
    if (!found || !/^sha256:[a-f0-9]{64}$/.test(stored) ||
        !timingSafeEqual(Buffer.from(hash(match[2]!)), Buffer.from(stored))) throw new McpError(401, 'Invalid bearer');
    const { row, table } = found;
    audit.userId = String(row.user_id);
    if (status(row) !== 'active') throw new McpError(401, 'Inactive key');
    const actor = await identity(audit.userId);
    const now = new Date().toISOString();
    const used = await query(`UPDATE ${table} SET last_used_at=$1,call_count=call_count+1
      WHERE key_id=$2 AND revoked_at IS NULL AND expires_at>$1 RETURNING key_id`, [now, keyId]);
    if (!used.length) throw new McpError(401, 'Inactive key');
    return Object.freeze({ ...actor, keyId, keyPrefix: String(row.key_prefix), keyName: redactText(String(row.name)) });
  }

  async function list(actor: McpToolActor, input: unknown) {
    const { scope, limit, offset } = keysQuery.parse(input);
    if (scope === 'team' && !admin(actor)) throw new McpError(403, 'Administrator required');
    const present = await tables();
    const source = present.includes(LEGACY)
      ? `SELECT ${columns},'primary' AS source FROM ${KEYS} UNION ALL SELECT ${columns},'legacy' AS source FROM ${LEGACY} WHERE NOT EXISTS (SELECT 1 FROM ${KEYS} p WHERE p.key_id=${LEGACY}.key_id)`
      : `SELECT ${columns},'primary' AS source FROM ${KEYS}`;
    const personal = scope === 'personal';
    const from = `FROM (${source}) AS keys_list${personal ? ' WHERE user_id=$1' : ''}`;
    const bind = personal ? [actor.userId] : [];
    const rows = await query(`SELECT * ${from} ORDER BY created_at DESC,key_id LIMIT ${limit} OFFSET ${offset}`, bind);
    const [counts] = await query(`SELECT COUNT(*) AS total,COUNT(CASE WHEN revoked_at IS NULL AND
      expires_at>$${bind.length + 1} THEN 1 END) AS active ${from}`, [...bind, new Date().toISOString()]);
    return { items: rows.map(publicKey), total: Number(counts!.total), activeCount: Number(counts!.active) };
  }

  async function create(actor: McpToolActor, input: unknown, audit: McpAudit, tx: Transaction) {
    const { name, ttlDays } = createInput.parse(input);
    // Serialize issuance for this owner across all gateway workers.
    if (sql.getDialect() === 'postgres') {
      await query('SELECT pg_advisory_xact_lock($1::bigint)', [actor.userId], tx);
    }
    const now = Date.now();
    let active = 0;
    for (const table of await tables(tx)) {
      const [count] = await query(`SELECT COUNT(*) AS n FROM ${table}
        WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>$2`, [actor.userId, new Date(now).toISOString()], tx);
      active += Number(count!.n);
    }
    if (active >= 10) throw new McpError(409, 'Active key limit reached');
    const keyId = audit.keyId = randomBytes(8).toString('hex');
    const secret = randomBytes(32).toString('base64url');
    audit.target = KEYS;
    const [row] = await query(`INSERT INTO sw_mcp_api_keys
      (key_id,key_prefix,secret_hash,user_id,name,expires_at,revoke_reason,call_count,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,'',0,$7) RETURNING ${columns}`, [
      keyId, 'swb_mcp_' + keyId.slice(0, 4) + '••••', hash(secret), actor.userId, name,
      new Date(now + ttlDays * 86_400_000).toISOString(), new Date(now).toISOString(),
    ], tx);
    return { token: 'swb_mcp_' + keyId + '.' + secret, key: publicKey(row!) };
  }

  async function revoke(actor: McpToolActor, input: unknown, audit: McpAudit, tx: Transaction) {
    const { keyId, reason } = revokeInput.parse(input);
    audit.keyId = keyId;
    const found = await lookup(keyId, tx);
    if (!found || (String(found.row.user_id) !== actor.userId && !admin(actor))) throw new McpError(404, 'Key not found');
    if (String(found.row.user_id) !== actor.userId) audit.actionKind = 'admin_revoke';
    audit.target = found.table;
    const [updated] = await query(`UPDATE ${found.table} SET revoked_at=$1,revoked_by=$2,revoke_reason=$3
      WHERE key_id=$4 AND user_id=$5 AND revoked_at IS NULL RETURNING ${columns}`,
    [new Date().toISOString(), actor.userId, reason ?? '', keyId, found.row.user_id], tx);
    const row = updated ?? (await lookup(keyId, tx))!.row;
    return { key: publicKey({ ...row, source: found.table === LEGACY ? 'legacy' : 'primary' }), alreadyRevoked: !updated };
  }

  async function listAudit(actor: McpToolActor, input: unknown) {
    if (!admin(actor)) throw new McpError(403, 'Administrator required');
    const { keyId, userId, toolName, status, limit, offset } = auditQuery.parse(input);
    const bind: string[] = [];
    const filters = Object.entries({ key_id: keyId, user_id: userId, tool_name: toolName, status })
      .flatMap(([column, value]) => value ? [column + '=$' + bind.push(value)] : []);
    const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
    const [count] = await query('SELECT COUNT(*) AS n FROM sw_mcp_audit_logs' + where, bind);
    const items = await query(`SELECT id,key_id AS "keyId",user_id AS "userId",domain_id AS "domainId",
      tool_name AS "toolName",action_kind AS "actionKind",target_entity AS "targetEntity",target_id AS "targetId",
      status,denied_reason AS "deniedReason",duration_ms AS "durationMs",created_at AS "createdAt"
      FROM sw_mcp_audit_logs${where} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`, bind);
    return { items, total: Number(count!.n) };
  }

  return { authenticate, identity, list, create, revoke, listAudit };
}
