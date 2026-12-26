import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { McpToolActor } from '../shared/mcp-registry';
import { redactText } from './mcp-privacy';
import { activeRoleScope, resolveGrantedRoles, type RoleState } from './roles';
import { isDesignOnlyViewer, isDesignSystemViewer } from '../shared/design-system';

const KEYS = 'sw_mcp_api_keys';
const LEGACY = 'rd_mcp_api_keys';
const MIGRATED = 'sw_mcp_migrated_keys';
const AUDIT = 'sw_mcp_audit_logs';
export const privateMcpCollections = new Set([KEYS, AUDIT, LEGACY, MIGRATED]);
type KeyTable = typeof KEYS | typeof LEGACY | typeof MIGRATED;
const sources = { [KEYS]: 'primary', [LEGACY]: 'legacy', [MIGRATED]: 'migrated' } as const;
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
    ...base(MIGRATED),
    indexes: [
      { name: 'sw_mcp_migrated_keys_key_id_uidx', fields: ['key_id'], unique: true },
      { name: 'sw_mcp_migrated_keys_sha256_uidx', fields: ['token_sha256'], unique: true },
      { name: 'sw_mcp_migrated_keys_user_created_idx', fields: ['user_id', 'created_at'] },
    ],
    fields: [
      id(), { ...field('key_id'), unique: true, validate: { is: /^[a-f0-9]{16}$/ } },
      { ...field('key_prefix'), validate: { len: [8, 12] } },
      { ...field('token_sha256'), unique: true, validate: { is: /^[a-f0-9]{64}$/ } },
      field('user_id', 'bigInt'), { ...field('source_system'), defaultValue: 'migrated' }, field('name'),
      field('scopes_json', 'json', true), field('expires_at', 'date', true), field('revoked_at', 'date', true),
      field('revoked_by', 'string', true), field('revoke_reason', 'string', true), field('last_used_at', 'date', true),
      { ...field('call_count', 'integer'), defaultValue: 0 }, field('created_at', 'date'),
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
  for (const table of [KEYS, MIGRATED, AUDIT]) {
    await db.getCollection(table).model.sync({ force: false, alter: false });
  }
  const sql = db.sequelize;
  if (sql.getDialect() === 'postgres') {
    await sql.query('CREATE UNIQUE INDEX IF NOT EXISTS sw_mcp_migrated_keys_key_id_uidx ON sw_mcp_migrated_keys (key_id)');
    await sql.query('CREATE UNIQUE INDEX IF NOT EXISTS sw_mcp_migrated_keys_sha256_uidx ON sw_mcp_migrated_keys (token_sha256)');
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
  constructor(
    readonly status: number, reason: string,
    readonly code = status === 400 || status === 422 ? -32602 : -32000,
    readonly data?: Record<string, unknown>,
  ) {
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
  toolExecuted?: boolean;
}

export function startAudit(toolName: string, actionKind: McpAudit['actionKind']): McpAudit {
  return { keyId: '', userId: '0', domainId: '', toolName, actionKind, started: Date.now() };
}

export async function appendAudit(db: McpDatabase, entry: McpAudit, error?: McpError, transaction?: Transaction) {
  const { keyId, userId, domainId, toolName, actionKind, target, started } = entry;
  const denied = error && error.status < 500 && (!entry.toolExecuted || error.status === 403);
  const status = !error ? 'ok' : denied ? 'denied' : 'error';
  await db.sequelize.query(`INSERT INTO sw_mcp_audit_logs
    (key_id, user_id, domain_id, tool_name, action_kind, target_entity, target_id, status, denied_reason, duration_ms, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, {
    type: 'SELECT', transaction, bind: [
      keyId, userId, domainId, toolName, actionKind, target ?? '', target ? keyId : '', status,
      error?.message ?? '', Math.max(0, Date.now() - started), new Date().toISOString(),
    ],
  });
}

const bearer = /^Bearer\s+([^\s]+)$/i;
const nativeToken = /^swb_mcp_([a-f0-9]{16})\.([A-Za-z0-9_-]{32,128})$/;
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
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

function status(row: Row) {
  if (row.revoked_at != null) return 'revoked';
  if (row.source === 'migrated' && row.expires_at === null) return 'active';
  const expiry = row.expires_at instanceof Date ? row.expires_at : new Date(String(row.expires_at));
  return expiry.getTime() > Date.now() ? 'active' : 'expired';
}

function prefix(row: Row) {
  return row.source === 'migrated' ? String(row.key_prefix).slice(0, 12) : String(row.key_prefix);
}

function publicKey(row: Row) {
  return {
    id: row.id, keyId: row.key_id, keyPrefix: prefix(row), userId: String(row.user_id),
    name: redactText(String(row.name)), status: status(row), expiresAt: row.expires_at, revokedAt: row.revoked_at,
    revokedBy: row.revoked_by == null ? null : String(row.revoked_by), revokeReason: redactText(String(row.revoke_reason ?? '')),
    lastUsedAt: row.last_used_at, callCount: Number(row.call_count), createdAt: row.created_at,
    source: row.source ?? 'primary',
  };
}

const columns = 'id,key_id,key_prefix,user_id,name,expires_at,revoked_at,CAST(revoked_by AS TEXT) AS revoked_by,revoke_reason,last_used_at,call_count,created_at';
const admin = (actor: McpToolActor) => actor.roles.some(role => role === 'root' || role === 'admin');

export function createMcpKeys(db: McpDatabase) {
  const sql = db.sequelize;
  const query = (statement: string, bind: unknown[] = [], transaction?: Transaction) =>
    sql.query(statement, { type: 'SELECT', bind, transaction });
  async function tables(transaction?: Transaction): Promise<KeyTable[]> {
    const optional = [LEGACY, MIGRATED] as const;
    const check = sql.getDialect() === 'postgres'
      ? "SELECT to_regclass($1) AS legacy, to_regclass($2) AS migrated"
      : "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=$1) AS legacy, " +
        "EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=$2) AS migrated";
    const [found] = await query(check, [...optional], transaction);
    return [KEYS, ...optional.filter(table => found?.[sources[table]])];
  }

  // The same key ID must always resolve to the same owner for authentication and revocation.
  function unshadowed(table: KeyTable, present: KeyTable[]) {
    return present.slice(0, present.indexOf(table)).map(other =>
      `NOT EXISTS (SELECT 1 FROM ${other} p WHERE p.key_id=${table}.key_id)`).join(' AND ');
  }

  function keyList(present: KeyTable[]) {
    return present.map(table => {
      const where = unshadowed(table, present);
      return `SELECT ${columns},'${sources[table]}' AS source FROM ${table}${where ? ' WHERE ' + where : ''}`;
    }).join(' UNION ALL ');
  }

  async function lookup(keyId: string, purpose: 'authenticate' | 'revoke', transaction?: Transaction) {
    async function find(table: KeyTable) {
      const secret = purpose === 'authenticate' ? ',secret_hash' : '';
      const [row] = await query(`SELECT ${columns}${secret} FROM ${table} WHERE key_id=$1`, [keyId], transaction);
      return row && { row, table };
    }
    const primary = await find(KEYS);
    if (primary) return primary;
    for (const table of await tables(transaction)) {
      if (table === KEYS || (table === MIGRATED && purpose === 'authenticate')) continue;
      const found = await find(table);
      if (found) return found;
    }
  }

  async function identity(userId: string, session?: RoleState, transaction?: Transaction,
    purpose: 'business' | 'catalog' = 'business'): Promise<McpToolActor> {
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
    // Session actions also share this gate for attachments, notifications and administration.
    if (session && purpose === 'business' && isDesignOnlyViewer(roles)) throw new McpError(403, 'Read-only role');
    return {
      userId, roles: Object.freeze(roles), numericUserId: Number.isSafeInteger(Number(userId)) ? Number(userId) : null,
      displayName: redactText(user.nickname || 'User ' + userId), keyId: '', keyName: '', keyPrefix: '',
    };
  }

  async function verify(token: string, audit: McpAudit) {
    const match = nativeToken.exec(token);
    if (match) {
      audit.keyId = match[1]!;
      const found = await lookup(audit.keyId, 'authenticate');
      const stored = String(found?.row.secret_hash ?? '');
      if (found && /^sha256:[a-f0-9]{64}$/.test(stored) &&
          timingSafeEqual(Buffer.from('sha256:' + hash(match[2]!)), Buffer.from(stored))) return found;
    } else if (/^[A-Za-z0-9_-]{32,128}$/.test(token) && !token.startsWith('swb_mcp_')) {
      const present = await tables();
      if (present.includes(MIGRATED)) {
        const digest = hash(token);
        const [row] = await query(`SELECT ${columns},token_sha256,'migrated' AS source FROM ${MIGRATED}
          WHERE token_sha256=$1 AND ${unshadowed(MIGRATED, present)}`, [digest]);
        if (row && keyIdSchema.safeParse(row.key_id).success && /^[a-f0-9]{64}$/.test(String(row.token_sha256)) &&
            timingSafeEqual(Buffer.from(digest), Buffer.from(String(row.token_sha256)))) {
          audit.keyId = String(row.key_id);
          return { row, table: MIGRATED };
        }
      }
    }
    throw new McpError(401, 'Invalid bearer');
  }

  async function authenticate(header: unknown, audit: McpAudit) {
    const token = typeof header === 'string' && bearer.exec(header.trim())?.[1];
    if (!token) throw new McpError(401, 'Invalid bearer');
    const { row, table } = await verify(token, audit);
    const keyId = audit.keyId;
    audit.userId = String(row.user_id);
    if (status(row) !== 'active') throw new McpError(401, 'Inactive key');
    const actor = await identity(audit.userId);
    const now = new Date().toISOString();
    const migrated = table === MIGRATED;
    const condition = migrated ? 'token_sha256=$4 AND (expires_at IS NULL OR expires_at>$1)' : 'expires_at>$1';
    const used = await query(`UPDATE ${table} SET last_used_at=$1,call_count=call_count+1
      WHERE key_id=$2 AND user_id=$3 AND revoked_at IS NULL AND ${condition} RETURNING key_id`,
    [now, keyId, audit.userId, ...(migrated ? [row.token_sha256] : [])]);
    if (!used.length) throw new McpError(401, 'Inactive key');
    return Object.freeze({ ...actor, keyId, keyPrefix: prefix(row), keyName: redactText(String(row.name)) });
  }

  const activeCondition = (now: string) =>
    `revoked_at IS NULL AND (expires_at>${now} OR (source='migrated' AND expires_at IS NULL))`;

  async function list(actor: McpToolActor, input: unknown) {
    const { scope, limit, offset } = keysQuery.parse(input);
    if (scope === 'team' && !admin(actor)) throw new McpError(403, 'Administrator required');
    const source = keyList(await tables());
    const personal = scope === 'personal';
    const from = `FROM (${source}) AS keys_list${personal ? ' WHERE user_id=$1' : ''}`;
    const bind = personal ? [actor.userId] : [];
    const rows = await query(`SELECT * ${from} ORDER BY created_at DESC,key_id LIMIT ${limit} OFFSET ${offset}`, bind);
    const [counts] = await query(`SELECT COUNT(*) AS total,COUNT(CASE WHEN
      ${activeCondition('$' + (bind.length + 1))} THEN 1 END) AS active ${from}`, [...bind, new Date().toISOString()]);
    return { items: rows.map(publicKey), total: Number(counts!.total), activeCount: Number(counts!.active) };
  }

  async function create(actor: McpToolActor, input: unknown, audit: McpAudit, tx: Transaction) {
    if (isDesignSystemViewer(actor.roles)) throw new McpError(403, 'Read-only role');
    const { name, ttlDays } = createInput.parse(input);
    // Serialize issuance for this owner across all gateway workers.
    if (sql.getDialect() === 'postgres') {
      await query('SELECT pg_advisory_xact_lock($1::bigint)', [actor.userId], tx);
    }
    const now = Date.now();
    const [count] = await query(`SELECT COUNT(*) AS n FROM (${keyList(await tables(tx))}) AS keys_list
      WHERE user_id=$1 AND ${activeCondition('$2')}`, [actor.userId, new Date(now).toISOString()], tx);
    if (Number(count!.n) >= 10) throw new McpError(409, 'Active key limit reached');
    const keyId = audit.keyId = randomBytes(8).toString('hex');
    const secret = randomBytes(32).toString('base64url');
    audit.target = KEYS;
    const [row] = await query(`INSERT INTO sw_mcp_api_keys
      (key_id,key_prefix,secret_hash,user_id,name,expires_at,revoke_reason,call_count,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,'',0,$7) RETURNING ${columns}`, [
      keyId, 'swb_mcp_' + keyId.slice(0, 4) + '••••', 'sha256:' + hash(secret), actor.userId, name,
      new Date(now + ttlDays * 86_400_000).toISOString(), new Date(now).toISOString(),
    ], tx);
    return { token: 'swb_mcp_' + keyId + '.' + secret, key: publicKey(row!) };
  }

  async function revoke(actor: McpToolActor, input: unknown, audit: McpAudit, tx: Transaction) {
    const { keyId, reason } = revokeInput.parse(input);
    audit.keyId = keyId;
    const found = await lookup(keyId, 'revoke', tx);
    if (!found || (String(found.row.user_id) !== actor.userId && !admin(actor))) throw new McpError(404, 'Key not found');
    if (String(found.row.user_id) !== actor.userId) audit.actionKind = 'admin_revoke';
    audit.target = found.table;
    const [updated] = await query(`UPDATE ${found.table} SET revoked_at=$1,revoked_by=$2,revoke_reason=$3
      WHERE key_id=$4 AND user_id=$5 AND revoked_at IS NULL RETURNING ${columns}`,
    [new Date().toISOString(), actor.userId, reason ?? '', keyId, found.row.user_id], tx);
    const row = updated ?? (await lookup(keyId, 'revoke', tx))!.row;
    return { key: publicKey({ ...row, source: sources[found.table] }), alreadyRevoked: !updated };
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
