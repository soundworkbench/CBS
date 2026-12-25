import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ActionContext, NocoBaseApplication } from '@nocobase/server';
import {
  DynamicAllowlistReadError,
  STATE_COOKIE_NAME as UNPREFIXED_STATE_COOKIE_NAME,
  base64UrlEncode,
  clearOidcCaches,
  createWorkbenchOidcActions,
  deriveSigningKey,
  evaluateCombinedAllowlist,
  loadDynamicAllowlistEntries,
  loadOidcConfig,
  sealToken,
  type DynamicAllowlistEntry,
  type OidcPluginConfig,
  type OidcStatePayload,
  type VerifiedIdTokenUser,
} from '../src/server/index';
import { runMockTransaction } from './mocks/transaction';

const ISSUER = 'https://identity.example.com';
const APP_BASE = 'https://work.example.com';
const CLIENT_ID = 'nocobase';
const CLIENT_SECRET = 'test-oidc-client-secret-2026';
const STATE_COOKIE_NAME = '__Host-' + UNPREFIXED_STATE_COOKIE_NAME;

function createRsaKeyPair(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  return {
    kid,
    privateKey,
    jwk: { ...jwk, kid, use: 'sig', alg: 'RS256' },
  };
}

function signJwt(
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  privateKey: KeyObject,
): string {
  const encodedHeader = base64UrlEncode(Buffer.from(JSON.stringify(header), 'utf8'));
  const encodedClaims = base64UrlEncode(Buffer.from(JSON.stringify(claims), 'utf8'));
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  return `${signingInput}.${base64UrlEncode(signer.sign(privateKey))}`;
}

function makeConfig(overrides: Partial<OidcPluginConfig> = {}): OidcPluginConfig {
  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    authBaseUrl: ISSUER,
    appBaseUrl: APP_BASE,
    allowedOrigins: [APP_BASE],
    allowlistRaw: 'env_union_user,env_user@example.com',
    defaultRole: 'rd_member',
    defaultReturnTo: '/rd-workbench',
    appKey: 'nb-app-key-2026',
    nodeEnv: 'production',
    ...overrides,
  };
}

function createMockContext(
  opts: { method?: string; query?: Record<string, string>; headers?: Record<string, string> } = {},
) {
  const responseHeaders = new Map<string, string | string[]>();
  let redirectedTo: string | null = null;
  const headers = { host: new URL(APP_BASE).host, ...opts.headers };
  const ctx: ActionContext = {
    request: {
      method: opts.method ?? 'GET',
      query: opts.query ?? {},
      headers,
      protocol: 'https',
    },
    method: opts.method ?? 'GET',
    query: opts.query ?? {},
    headers,
    status: 200,
    body: undefined,
    set(field: string, value: string | string[]) {
      responseHeaders.set(field.toLowerCase(), value);
    },
    redirect(url: string) {
      redirectedTo = url;
    },
  };
  return { ctx, getRedirect: () => redirectedTo };
}

function createDynamicMockApp(options?: {
  allowlistRows?: Array<Record<string, unknown>>;
  existingUsers?: Array<Record<string, unknown>>;
  existingRolesUsers?: Array<{ userId: number; roleName: string; default?: boolean }>;
  auditLogs?: Array<Record<string, unknown>>;
  simulateMissingTable?: boolean;
  simulateDbError?: Error;
  useRawSqlOnly?: boolean;
}) {
  let nextUserId = 200;
  const users: Array<Record<string, unknown>> = [...(options?.existingUsers ?? [])];
  const roles = new Set([
    'rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer', 'member',
    'design_system_viewer', 'ontology_reader', 'qms_viewer', 'crm_global_viewer',
  ]);
  const rolesUsers: Array<{ userId: number; roleName: string; default?: boolean }> = [
    ...(options?.existingRolesUsers ?? []),
  ];
  const auditLogs: Array<Record<string, unknown>> = [...(options?.auditLogs ?? [])];

  const usersRepo = {
    async findOne(q?: Record<string, unknown>) {
      const filter = (q?.filter ?? {}) as Record<string, unknown>;
      const found = users.find((u) => Object.entries(filter).every(([k, v]) => u[k] === v));
      if (!found) return null;
      return {
        ...found,
        roles: rolesUsers.filter((ru) => ru.userId === found.id).map((ru) => ({ name: ru.roleName })),
      };
    },
    async create({ values }: { values: Record<string, unknown> }) {
      const created = { id: ++nextUserId, ...values };
      users.push(created);
      return created;
    },
  };

  const allowlistRepo = {
    async findOne() {
      return null;
    },
    async find() {
      if (options?.simulateDbError) {
        throw options.simulateDbError;
      }
      if (options?.simulateMissingTable) {
        const err = new Error('relation "wb_access_allowlist" does not exist');
        (err as any).code = '42P01';
        throw err;
      }
      return options?.allowlistRows ?? [];
    },
    async create({ values }: { values: Record<string, unknown> }) {
      return values;
    },
  };

  const auditLogsRepo = {
    async findOne() {
      return null;
    },
    async find() {
      return auditLogs;
    },
    async create({ values }: { values: Record<string, unknown> }) {
      auditLogs.push(values);
      return values;
    },
  };

  const db: Record<string, unknown> = {
    getCollection(name: string) {
      if (name === 'users') return { repository: usersRepo };
      return undefined;
    },
    getRepository(name: string) {
      if (name === 'users') return usersRepo;
      if (name === 'roles') {
        return {
          async findOne(q?: Record<string, unknown>) {
            const rn = (q?.filter as Record<string, unknown> | undefined)?.name;
            return typeof rn === 'string' && roles.has(rn) ? { name: rn } : null;
          },
          async create({ values }: { values: Record<string, unknown> }) {
            return values;
          },
        };
      }
      if (name === 'rolesUsers') {
        return {
          async findOne() {
            return null;
          },
          async find(q?: Record<string, unknown>) {
            const uid = (q?.filter as Record<string, unknown> | undefined)?.userId;
            return rolesUsers.filter((ru) => ru.userId === uid);
          },
          async create({ values }: { values: Record<string, unknown> }) {
            const row = {
              userId: values.userId as number,
              roleName: values.roleName as string,
              default: Boolean(values.default),
            };
            rolesUsers.push(row);
            return row;
          },
        };
      }
      if (name === 'wb_access_allowlist' && !options?.useRawSqlOnly) {
        return allowlistRepo;
      }
      if (name === 'rd_access_audit_logs' && auditLogs.length > 0) {
        return auditLogsRepo;
      }
      return undefined;
    },
    sequelize: {
      transaction<T>(run: (transaction: object) => Promise<T>) {
        return runMockTransaction(run, users, rolesUsers);
      },
      query: vi.fn(async (sql?: string) => {
        if (sql && sql.includes('rd_access_audit_logs')) {
          return [auditLogs, {}];
        }
        if (options?.simulateDbError) {
          throw options.simulateDbError;
        }
        if (options?.simulateMissingTable) {
          const err = new Error('relation "wb_access_allowlist" does not exist');
          (err as any).code = '42P01';
          throw err;
        }
        return options?.allowlistRows ?? [];
      }),
    },
  };

  const app = {
    db,
    authManager: {
      jwt: { sign: vi.fn((p: Record<string, unknown>) => `jwt.${p.userId}`) },
      registerTypes: vi.fn(),
    },
    resourcer: { define: vi.fn() },
    acl: { allow: vi.fn() },
  } as unknown as NocoBaseApplication;

  return { app, users, rolesUsers };
}

beforeEach(() => {
  clearOidcCaches();
});

describe('OIDC dynamic allowlist evaluation & fallback rules', () => {
  const baseUser: VerifiedIdTokenUser = {
    sub: 'sub_trial_01',
    unionId: 'union_trial_01',
    openId: 'open_trial_01',
    name: '研发试用成员',
    email: 'trial.member@example.com',
    emailVerified: true,
    picture: null,
    employeeNo: 'RD-3001',
    department: '声学研发部',
  };

  it('allows active dynamic entries (email, feishu_open_id, employee_no, department) even when env allowlist is empty', () => {
    const cases: DynamicAllowlistEntry[] = [
      { identifierType: 'email', identifierValue: 'trial.member@example.com', defaultRole: 'rd_member', status: 'active' },
      { identifierType: 'feishu_open_id', identifierValue: 'open_trial_01', defaultRole: 'rd_viewer', status: 'active' },
      { identifierType: 'employee_no', identifierValue: 'RD-3001', defaultRole: 'rd_pmo', status: 'active' },
      { identifierType: 'department', identifierValue: '声学研发部', defaultRole: 'rd_member', status: 'active' },
    ];

    for (const entry of cases) {
      const res = evaluateCombinedAllowlist(baseUser, '', [entry]);
      expect(res.allowed, entry.identifierType).toBe(true);
      expect(res.matchedSource).toBe('dynamic');
      expect(res.defaultRole).toBe(entry.defaultRole);
    }

    // Unverified email MUST still be rejected
    const unverifiedRes = evaluateCombinedAllowlist(
      { ...baseUser, emailVerified: false, openId: null, employeeNo: null, department: null },
      '',
      [cases[0]],
    );
    expect(unverifiedRes.allowed).toBe(false);
    expect(unverifiedRes.code).toBe('EMAIL_UNVERIFIED');
  });

  it('ALWAYS blocks explicit status=disabled even when user is present in env allowlist', () => {
    const envUser: VerifiedIdTokenUser = {
      sub: 'env_union_user',
      unionId: 'env_union_user',
      name: 'Env User',
      email: 'env_user@example.com',
      emailVerified: true,
      picture: null,
    };

    const disabledEntry: DynamicAllowlistEntry = {
      identifierType: 'email',
      identifierValue: 'env_user@example.com',
      defaultRole: 'rd_member',
      status: 'disabled',
    };

    const res = evaluateCombinedAllowlist(
      envUser,
      'env_union_user,env_user@example.com',
      [disabledEntry],
    );
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('OIDC_ALLOWLIST_DISABLED');
  });

  it('gracefully falls back when physical wb_access_allowlist table is missing (PG 42P01)', async () => {
    const { app } = createDynamicMockApp({ simulateMissingTable: true });
    const loaded = await loadDynamicAllowlistEntries(app.db);
    expect(loaded).toEqual({ available: false, entries: [] });

    // SQL fallback path also handles missing table cleanly
    const sqlMissing = createDynamicMockApp({ simulateMissingTable: true, useRawSqlOnly: true });
    const loadedSql = await loadDynamicAllowlistEntries(sqlMissing.app.db);
    expect(loadedSql).toEqual({ available: false, entries: [] });
  });

  it.each(['', 'trial.list', 'trial-list', ' trial_list', 'trial_list\n', 'trial_list"', 'a'.repeat(64)])(
    'rejects invalid allowlist table %j before touching the database or provider',
    async (table) => {
      const { app } = createDynamicMockApp();
      const repository = vi.spyOn(app.db!, 'getRepository');
      const fetchImpl = vi.fn();
      const config = loadOidcConfig({ NOCOBASE_OIDC_ALLOWLIST_TABLE: table });
      const actions = createWorkbenchOidcActions({
        app, getConfig: () => makeConfig({ allowlistTable: config.allowlistTable }), fetchImpl,
      });
      const request = createMockContext();
      await actions.login(request.ctx, async () => {});
      expect(request.ctx.status).toBe(503);
      expect(request.ctx.body).toMatchObject({ error: { code: 'OIDC_ALLOWLIST_UNAVAILABLE' } });
      expect(repository).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it('passes a valid custom table to repository and raw SQL fallbacks', async () => {
    const { app } = createDynamicMockApp({ useRawSqlOnly: true });
    const repository = vi.spyOn(app.db!, 'getRepository');
    const query = app.db!.sequelize!.query!;
    await expect(loadDynamicAllowlistEntries(app.db, undefined, 'Trial_access_2')).resolves.toMatchObject({
      available: true,
    });
    expect(repository).toHaveBeenCalledWith('Trial_access_2');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM "Trial_access_2"'), { type: 'SELECT' });
  });

  it('requires a database read even when a static allowlist is configured', async () => {
    const { app } = createDynamicMockApp({ useRawSqlOnly: true });
    app.db.sequelize = {};
    const fetchImpl = vi.fn();
    const actions = createWorkbenchOidcActions({
      app, getConfig: () => makeConfig({ allowlistRaw: 'member@example.com' }), fetchImpl,
    });
    const request = createMockContext();
    await actions.login(request.ctx, async () => {});
    expect(request.ctx.status).toBe(503);
    expect(request.ctx.body).toMatchObject({ error: { code: 'OIDC_ALLOWLIST_UNAVAILABLE' } });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(loadDynamicAllowlistEntries(undefined)).rejects.toBeInstanceOf(DynamicAllowlistReadError);
  });

  it('rejects a malformed database response', async () => {
    const { app } = createDynamicMockApp({ useRawSqlOnly: true });
    app.db.sequelize!.query = async () => undefined;
    await expect(loadDynamicAllowlistEntries(app.db)).rejects.toBeInstanceOf(DynamicAllowlistReadError);
  });

  it('strips privileged root/admin default_role from dynamic DB rows', async () => {
    const { app } = createDynamicMockApp({
      allowlistRows: [
        {
          identifier_type: 'email',
          identifier_value: 'trial.member@example.com',
          default_role: 'root',
          status: 'active',
        },
      ],
    });
    const loaded = await loadDynamicAllowlistEntries(app.db);
    expect(loaded.available).toBe(true);
    expect(loaded.entries).toHaveLength(1);
    expect(loaded.entries[0].defaultRole).toBeNull();
    expect(evaluateCombinedAllowlist(baseUser, baseUser.unionId, loaded.entries)).toMatchObject({
      allowed: false, code: 'OIDC_DEFAULT_ROLE_INVALID',
    });
  });

  it('blocks overlapping unsafe rules only for the identities they match', () => {
    const exact: DynamicAllowlistEntry = {
      identifierType: 'email', identifierValue: baseUser.email!, defaultRole: 'rd_viewer', status: 'active',
    };
    const department: DynamicAllowlistEntry = {
      identifierType: 'department', identifierValue: baseUser.department!, defaultRole: 'admin', status: 'active',
    };
    expect(evaluateCombinedAllowlist(baseUser, '', [exact, department])).toMatchObject({
      allowed: false, code: 'OIDC_DEFAULT_ROLE_INVALID',
    });
    expect(evaluateCombinedAllowlist({ ...baseUser, department: null }, '', [exact, department])).toMatchObject({
      allowed: true, defaultRole: 'rd_viewer',
    });
  });
});

describe('OIDC login/callback/status end-to-end with dynamic allowlist', () => {
  const key1 = createRsaKeyPair('dyn-kid-1');
  const nowMs = 1_770_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);

  function buildOidcFetch(idToken: string): typeof fetch {
    return vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/oidc/auth`,
            token_endpoint: `${ISSUER}/oidc/token`,
            jwks_uri: `${ISSUER}/oidc/jwks`,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/oidc/token')) {
        return new Response(JSON.stringify({ id_token: idToken }), { status: 200 });
      }
      if (url.endsWith('/oidc/jwks')) {
        return new Response(JSON.stringify({ keys: [key1.jwk] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;
  }

  async function runCallbackWithClaims(
    app: NocoBaseApplication,
    config: OidcPluginConfig,
    claims: Record<string, unknown>,
  ) {
    const idToken = signJwt(
      { alg: 'RS256', kid: key1.kid },
      {
        iss: ISSUER,
        aud: CLIENT_ID,
        nonce: 'nonce-dyn',
        exp: nowSec + 300,
        ...claims,
      },
      key1.privateKey,
    );
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl: buildOidcFetch(idToken),
      now: () => nowMs,
    });
    const stateCookie = sealToken(
      {
        state: 'state-dyn',
        origin: config.appBaseUrl,
        nonce: 'nonce-dyn',
        codeVerifier: 'verifier-dyn',
        returnTo: '/rd-workbench',
        expiresAt: nowMs + 60_000,
      } satisfies OidcStatePayload,
      'workbench-nb-oidc-state-v1',
      deriveSigningKey(config),
    );
    const req = createMockContext({
      query: { code: 'auth-code-1', state: 'state-dyn' },
      headers: { cookie: `${STATE_COOKIE_NAME}=${stateCookie}` },
    });
    await actions.callback(req.ctx, async () => {});
    return { req, actions };
  }

  const claims = {
    sub: 'subject_01', union_id: 'on_trial_01', email: 'env_user@example.com', email_verified: true,
  };

  it.each(['admin', ' ROOT ', 'unknown_role', '  ', 42])(
    'denies invalid default_role %j before provisioning even with static access and rd_member fallback',
    async (default_role) => {
      const { app, users, rolesUsers } = createDynamicMockApp({
        allowlistRows: [{ identifier_type: 'email', identifier_value: claims.email, default_role }],
      });
      const error = vi.fn();
      app.logger = { error };
      const create = vi.spyOn(app.db.getRepository('users')!, 'create');
      const { req, actions } = await runCallbackWithClaims(app, makeConfig(), claims);
      expect(req.ctx.status).toBe(403);
      expect(req.ctx.body).toMatchObject({ error: { code: 'OIDC_DEFAULT_ROLE_INVALID' } });
      expect(error).toHaveBeenCalledWith(expect.stringContaining('OIDC_DEFAULT_ROLE_INVALID'));
      expect(create).not.toHaveBeenCalled();
      expect(users).toEqual([]);
      expect(rolesUsers).toEqual([]);
      expect(app.authManager.jwt.sign).not.toHaveBeenCalled();
      expect(app.db.sequelize!.query).not.toHaveBeenCalled();
      expect(actions.ticketStore.size()).toBe(0);
    },
  );

  it('denies an invalid role on a returning account before signing or syncing identities', async () => {
    const { app, users } = createDynamicMockApp({
      existingUsers: [{ id: 55, username: 'legacy', email: claims.email }],
      allowlistRows: [{ identifierType: 'email', identifierValue: claims.email, defaultRole: 'admin' }],
    });
    const { req } = await runCallbackWithClaims(app, makeConfig(), claims);
    expect(req.ctx.body).toMatchObject({ error: { code: 'OIDC_DEFAULT_ROLE_INVALID' } });
    expect(users).toHaveLength(1);
    expect(app.authManager.jwt.sign).not.toHaveBeenCalled();
    expect(app.db.sequelize!.query).not.toHaveBeenCalled();
  });

  it.each([
    ['design_system_viewer', 'design_system_viewer'],
    ['ontology_reader', 'ontology_reader'],
    ['qms_viewer', 'qms_viewer'],
    ['crm_global_viewer', 'crm_global_viewer'],
    ['pmo', 'rd_pmo'],
    [null, 'rd_member'],
  ])('provisions only the expected role for default_role %j', async (default_role, expected) => {
    const { app, users, rolesUsers } = createDynamicMockApp({
      allowlistRows: [{ identifier_type: 'email', identifier_value: claims.email, default_role }],
    });
    const { req } = await runCallbackWithClaims(app, makeConfig(), claims);
    expect(req.ctx.status).toBe(302);
    expect(users).toHaveLength(1);
    expect(rolesUsers).toEqual([{ userId: users[0].id, roleName: expected, default: true }]);
  });

  it('never provisions a privileged environment default', async () => {
    const { app, users, rolesUsers } = createDynamicMockApp();
    const { req } = await runCallbackWithClaims(app, makeConfig({ defaultRole: 'root' }), claims);
    expect(req.ctx.body).toMatchObject({ error: { code: 'OIDC_DEFAULT_ROLE_INVALID' } });
    expect(users).toEqual([]);
    expect(rolesUsers).toEqual([]);
  });

  function identityFixture(app: NocoBaseApplication) {
    const sql = new DatabaseSync(':memory:');
    onTestFinished(() => sql.close());
    sql.exec(`CREATE TABLE sw_user_channel_identities (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, channel TEXT NOT NULL, external_id_type TEXT NOT NULL,
      external_id TEXT NOT NULL, source TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (user_id, channel), UNIQUE (channel, external_id_type, external_id)
    )`);
    app.db.sequelize!.query = async (statement, options) => {
      if (!('bind' in options)) throw new Error('Expected bound identity values');
      const values = Object.fromEntries(options.bind.map((value, index) => ['$' + (index + 1), value]));
      return sql.prepare(statement).run(values);
    };
    const rows = () => sql.prepare('SELECT * FROM sw_user_channel_identities').all();
    return { sql, rows };
  }

  it('inserts and refreshes one Feishu identity across successful logins', async () => {
    const { app, users } = createDynamicMockApp();
    const { sql, rows } = identityFixture(app);
    const login = () => runCallbackWithClaims(app, makeConfig(), claims);
    expect((await login()).req.ctx.status).toBe(302);
    const expected = {
      user_id: String(users[0].id), channel: 'feishu', external_id_type: 'union_id',
      external_id: claims.union_id, source: 'auth_oidc_login', updated_at: expect.any(String),
    };
    expect(rows()).toMatchObject([expected]);
    const id = rows()[0].id;
    sql.exec("UPDATE sw_user_channel_identities SET external_id_type='open_id', external_id='ou_old', source='legacy'");
    expect((await login()).req.ctx.status).toBe(302);
    expect(rows()).toEqual([{ ...expected, id }]);
    expect(users).toHaveLength(1);
  });

  it('repairs a missing identity for a legacy account without changing local roles', async () => {
    const local = { userId: 55, roleName: 'member', default: true };
    const { app, users, rolesUsers } = createDynamicMockApp({
      existingUsers: [{ id: 55, username: 'legacy', email: claims.email }],
      existingRolesUsers: [local],
    });
    const { rows } = identityFixture(app);
    expect((await runCallbackWithClaims(app, makeConfig(), claims)).req.ctx.status).toBe(302);
    expect(rows()).toMatchObject([{ user_id: '55', external_id: claims.union_id }]);
    expect(users).toHaveLength(1);
    expect(rolesUsers).toEqual([local]);
  });

  it('does not take a union ID already owned by another account', async () => {
    const { app } = createDynamicMockApp();
    const error = vi.fn();
    app.logger = { error };
    const { sql, rows } = identityFixture(app);
    sql.prepare(`INSERT INTO sw_user_channel_identities VALUES
      ('existing', '55', 'feishu', 'union_id', ?, 'legacy', '2026-01-01')`).run(claims.union_id);
    const before = rows();
    expect((await runCallbackWithClaims(app, makeConfig(), claims)).req.ctx.status).toBe(302);
    expect(rows()).toEqual(before);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('sw_user_channel_identities'));
  });

  it.each([undefined, '  ', 42])('never registers the subject when union_id is %j', async (union_id) => {
    const { app } = createDynamicMockApp();
    const { req } = await runCallbackWithClaims(app, makeConfig(), { ...claims, union_id });
    expect(req.ctx.status).toBe(302);
    expect(app.db.sequelize!.query).not.toHaveBeenCalled();
  });

  it.each([
    ['42P01', 'table missing'],
    ['08006', 'write failed'],
    ['23505', 'identity conflict'],
  ])('logs identity write failure %s without leaking data or blocking sign-in', async (code, reason) => {
    const { app } = createDynamicMockApp();
    const error = vi.fn();
    app.logger = { error };
    vi.mocked(app.db.sequelize!.query!).mockRejectedValueOnce(
      Object.assign(new Error('query failed for ' + claims.union_id), { original: { code } }),
    );
    const { req, actions } = await runCallbackWithClaims(app, makeConfig(), claims);
    expect(req.ctx.status).toBe(302);
    expect(actions.ticketStore.size()).toBe(1);
    expect(error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sw_user_channel_identities: ' + reason));
    expect(String(error.mock.calls)).not.toContain(claims.union_id);
  });

  it('allows dynamic active user with empty env allowlist and provisions configured default_role', async () => {
    const { app, rolesUsers } = createDynamicMockApp({
      allowlistRows: [
        {
          identifier_type: 'email',
          identifier_value: 'new.trial@example.com',
          default_role: 'rd_viewer',
          status: 'active',
        },
      ],
    });
    const config = makeConfig({ allowlistRaw: '' });
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl: buildOidcFetch(''),
      now: () => nowMs,
    });

    // login succeeds even with empty env allowlist because dynamic allowlist is active
    const loginReq = createMockContext();
    await actions.login(loginReq.ctx, async () => {});
    expect(loginReq.ctx.status).toBe(302);

    // status reports allowlistConfigured=true & dynamicAllowlistAvailable=true
    const statusReq = createMockContext();
    await actions.status(statusReq.ctx, async () => {});
    expect((statusReq.ctx.body as any).allowlistConfigured).toBe(true);
    expect((statusReq.ctx.body as any).dynamicAllowlistAvailable).toBe(true);

    // callback provisions user with dynamic entry's default_role (`rd_viewer`)
    const { req } = await runCallbackWithClaims(app, config, {
      sub: 'trial_sub_01',
      email: 'new.trial@example.com',
      email_verified: true,
      name: '试用观察员',
    });
    expect(req.ctx.status).toBe(302);
    expect(req.getRedirect()).toContain('oidc_ticket=1');
    expect(rolesUsers.some((ru) => ru.roleName === 'rd_viewer')).toBe(true);
  });

  it('blocks env-listed user immediately when marked status=disabled in wb_access_allowlist', async () => {
    const { app } = createDynamicMockApp({
      allowlistRows: [
        {
          identifier_type: 'email',
          identifier_value: 'env_user@example.com',
          default_role: 'rd_member',
          status: 'disabled',
        },
      ],
    });
    const config = makeConfig({ allowlistRaw: 'env_user@example.com' });
    const { req } = await runCallbackWithClaims(app, config, {
      sub: 'env_sub_01',
      email: 'env_user@example.com',
      email_verified: true,
      name: '被停用成员',
    });
    expect(req.ctx.status).toBe(403);
    expect((req.ctx.body as any).error?.code).toBe('OIDC_ALLOWLIST_DISABLED');
  });

  it('falls back cleanly to env allowlist when wb_access_allowlist table does not exist yet', async () => {
    const { app } = createDynamicMockApp({ simulateMissingTable: true });
    const config = makeConfig({ allowlistRaw: 'env_user@example.com' });

    const { req } = await runCallbackWithClaims(app, config, {
      sub: 'env_sub_fallback',
      email: 'env_user@example.com',
      email_verified: true,
      name: '现有白名单成员',
    });
    expect(req.ctx.status).toBe(302);
    expect(req.getRedirect()).toContain('oidc_ticket=1');
  });

  it('fails closed (503) on non-42P01 DB errors even when user is in env allowlist', async () => {
    const permErr = Object.assign(new Error('permission denied for table wb_access_allowlist'), {
      code: '42501',
    });
    const timeoutErr = new Error('canceling statement due to statement timeout');

    for (const dbErr of [permErr, timeoutErr]) {
      const { app } = createDynamicMockApp({ simulateDbError: dbErr });
      const config = makeConfig({ allowlistRaw: 'env_user@example.com' });

      await expect(loadDynamicAllowlistEntries(app.db)).rejects.toBeInstanceOf(
        DynamicAllowlistReadError,
      );

      // Login must fail closed with 503
      const actions = createWorkbenchOidcActions({
        app,
        getConfig: () => config,
        fetchImpl: buildOidcFetch(''),
        now: () => nowMs,
      });
      const loginReq = createMockContext();
      await actions.login(loginReq.ctx, async () => {});
      expect(loginReq.ctx.status).toBe(503);
      expect((loginReq.ctx.body as any).error?.code).toBe('OIDC_ALLOWLIST_UNAVAILABLE');

      // Callback must fail closed with 503 (never issuing session for env allowlisted user)
      const { req } = await runCallbackWithClaims(app, config, {
        sub: 'env_sub_during_outage',
        email: 'env_user@example.com',
        email_verified: true,
        name: '停用账号尝试故障绕过',
      });
      expect(req.ctx.status).toBe(503);
      expect((req.ctx.body as any).error?.code).toBe('OIDC_ALLOWLIST_UNAVAILABLE');
      expect(req.getRedirect()).toBeNull();

      // Status reports error fail-closed
      const statusReq = createMockContext();
      await actions.status(statusReq.ctx, async () => {});
      expect((statusReq.ctx.body as any).allowlistConfigured).toBe(false);
      expect((statusReq.ctx.body as any).dynamicAllowlistError).toBe(true);
    }

    // Raw SQL path also fails closed on non-42P01 errors
    const sqlErrApp = createDynamicMockApp({
      simulateDbError: permErr,
      useRawSqlOnly: true,
    });
    await expect(loadDynamicAllowlistEntries(sqlErrApp.app.db)).rejects.toBeInstanceOf(
      DynamicAllowlistReadError,
    );
  });

  it.each(['getRepository', 'getCollection'] as const)(
    'returns a 503 from login and callback when the allowlist %s accessor throws',
    async (accessor) => {
      const { app } = createDynamicMockApp({ useRawSqlOnly: true });
      const dbError = Object.assign(new Error('database connection unavailable'), { code: '08006' });
      const originalAccessor = app.db[accessor]!.bind(app.db);
      Object.assign(app.db, {
        [accessor](name: string) {
          if (name === 'wb_access_allowlist') throw dbError;
          return originalAccessor(name);
        },
      });

      await expect(loadDynamicAllowlistEntries(app.db)).rejects.toMatchObject({
        code: 'OIDC_ALLOWLIST_UNAVAILABLE',
        status: 503,
        cause: dbError,
      });

      const config = makeConfig({ allowlistRaw: 'trial.member@example.org' });
      const actions = createWorkbenchOidcActions({
        app,
        getConfig: () => config,
        fetchImpl: buildOidcFetch(''),
        now: () => nowMs,
      });
      const login = createMockContext();
      await actions.login(login.ctx, async () => {});
      expect(login.ctx.status).toBe(503);

      const { req, actions: callbackActions } = await runCallbackWithClaims(app, config, {
        sub: 'test_trial_subject',
        email: 'trial.member@example.org',
        email_verified: true,
      });
      expect(req.ctx.status).toBe(503);
      expect(req.getRedirect()).toBeNull();
      expect(callbackActions.ticketStore.size()).toBe(0);
    },
  );

  it('does NOT restore revoked rd_builder role when existing user re-logs in via OIDC', async () => {
    const { app, rolesUsers } = createDynamicMockApp({
      allowlistRows: [
        {
          identifier_type: 'email',
          identifier_value: 'demoted.builder@example.com',
          default_role: 'rd_builder',
          status: 'active',
        },
      ],
    });
    const config = makeConfig({ allowlistRaw: '', defaultRole: 'rd_builder' });
    const claims = {
      sub: 'sub_demoted_builder',
      email: 'demoted.builder@example.com',
      email_verified: true,
      name: '曾任管理员',
    };

    // 1. First-time OIDC login creates user and binds initial `rd_builder`
    const first = await runCallbackWithClaims(app, config, claims);
    expect(first.req.ctx.status).toBe(302);
    expect(rolesUsers.map((r) => r.roleName)).toEqual(['rd_builder']);

    // 2. Governance panel downgrades user from `rd_builder` -> `rd_member`
    rolesUsers.splice(0, rolesUsers.length, {
      userId: rolesUsers[0].userId,
      roleName: 'rd_member',
      default: true,
    });

    // 3. User re-logs in via OIDC while allowlist rule STILL has default_role='rd_builder'
    const second = await runCallbackWithClaims(app, config, claims);
    expect(second.req.ctx.status).toBe(302);

    // Role MUST stay `rd_member`; `rd_builder` MUST NOT be restored!
    const afterRoles = rolesUsers.map((r) => r.roleName);
    expect(afterRoles).toEqual(['rd_member']);
    expect(afterRoles).not.toContain('rd_builder');

    // 4. Even if ALL workbench roles are revoked (leaving empty roles), re-login MUST NOT restore `rd_builder`
    rolesUsers.splice(0, rolesUsers.length);
    const third = await runCallbackWithClaims(app, config, claims);
    expect(third.req.ctx.status).toBe(302);
    expect(rolesUsers).toHaveLength(0);
  });

  it('does NOT restore revoked role on legacy email-linked user with governance audit history', async () => {
    const { app, rolesUsers } = createDynamicMockApp({
      existingUsers: [
        { id: 55, username: 'legacy_staff', nickname: 'Staff', email: 'legacy.revoked@example.com' },
      ],
      existingRolesUsers: [],
      auditLogs: [
        {
          id: 700,
          event_type: 'role_revoked',
          target_user_id: 55,
          target_identifier: 'user:55',
        },
      ],
      allowlistRows: [
        {
          identifier_type: 'email',
          identifier_value: 'legacy.revoked@example.com',
          default_role: 'rd_builder',
          status: 'active',
        },
      ],
    });
    const config = makeConfig({ allowlistRaw: '', defaultRole: 'rd_builder' });
    const { req } = await runCallbackWithClaims(app, config, {
      sub: 'sub_legacy_55',
      email: 'legacy.revoked@example.com',
      email_verified: true,
      name: '历史撤销账号',
    });
    expect(req.ctx.status).toBe(302);
    expect(rolesUsers).toHaveLength(0);
  });
});
