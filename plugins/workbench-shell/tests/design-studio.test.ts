import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBootstrap } from '../src/client/recovery';
import { WorkbenchShellPlugin, serverWorkbenchRegistry, type Handler, type HostApp, type HostDatabase } from '../src/server';
import * as studio from '../src/server/design-studio';
import { allowlistTable } from '../src/server/admin-allowlist';
import { DESIGN_SYSTEM_VIEWER, isDesignSystemPath } from '../src/shared/design-system';

const origin = 'https://studio.example.com';
const secret = 'test-' + 's'.repeat(32);
const internal = { 'x-studio-internal-secret': secret };
const env = {
  NODE_ENV: 'production', WB_DESIGN_STUDIO_ORIGIN: origin + '/', WB_DESIGN_STUDIO_INTERNAL_SECRET: secret,
  WB_DESIGN_STUDIO_ARTIFACTS: ' alpha, , beta, ',
};
const admin = { currentUser: { id: '1' }, currentRole: 'admin' };
const viewer = { currentUser: { id: '2' }, currentRole: '__union__', currentRoles: [DESIGN_SYSTEM_VIEWER] };
const designPages = ['studio', 'foundation', 'collection', 'record', 'feed', 'metrics', 'standards'];
const next = async () => undefined;
const databases: DatabaseSync[] = [];
const register = studio.registerDesignStudio;
type Context = Parameters<Handler>[0];

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const db of databases.splice(0)) db.close();
});

async function fixture(config: NodeJS.ProcessEnv = env, authManager?: HostApp['authManager']) {
  vi.spyOn(studio, 'registerDesignStudio').mockImplementationOnce((app, db) => register(app, db, config));
  const sql = new DatabaseSync(':memory:');
  databases.push(sql);
  const users = new Map<string, Record<string, unknown>>([
    ['1', { id: 1, nickname: 'Member', status: 'active', isActive: true }],
    ['2', { id: 2, nickname: '设计样例', status: 'active' }],
  ]);
  const grants = new Map([['1', ['admin']], ['2', [DESIGN_SYSTEM_VIEWER]]]);
  const findOne = vi.fn(async ({ filterByTk, fields }: { filterByTk: string; fields: string[] }) => {
    const row = users.get(filterByTk);
    return row && Object.fromEntries(fields.map(field => [field, row[field]]));
  });
  const db = {
    collection: () => ({ model: { findByPk: async () => ({ favorites: ['/hub'], defaultHome: '/hub' }) } }),
    getCollection: () => ({ model: { rawAttributes: {
      status: {}, isActive: {}, disabled: {}, banned: {}, email: {}, username: {},
      employeeNo: {}, feishuOpenId: {}, tokenVersion: {}, sessionsRevokedAt: {},
    } } }),
    getRepository: (name: string) => name === 'users' ? { findOne } : {
      find: async ({ filter }: { filter: { userId: string } }) =>
        grants.get(filter.userId)?.map(roleName => ({ roleName })) ?? [],
    },
    sequelize: {
      getDialect: () => 'sqlite',
      query: async (query: string, { bind }: { bind: string[] }) => {
        const statement = sql.prepare(query);
        return bind.length ? statement.all(Object.fromEntries(bind.map((value, i) => ['$' + (i + 1), value]))) : statement.all();
      },
    },
  } as unknown as HostDatabase;
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const use = vi.fn<HostApp['resourceManager']['use']>();
  const allow = vi.fn<HostApp['acl']['allow']>();
  const koa = vi.fn<NonNullable<HostApp['use']>>();
  const app = { acl: { allow }, resourceManager: { define, use }, use: koa, authManager };
  const resolveMenus = vi.fn(async () => []);
  serverWorkbenchRegistry(app).register({
    id: 'hub', group: 'strategy', shortName: 'Hub', basePath: '/hub', menus: [], resolveMenus,
  });
  serverWorkbenchRegistry(app).register({
    id: 'rd', group: 'core-process', shortName: 'PLM', basePath: '/plm', requiredRoles: ['rd_pmo', 'rd_member'],
    menus: [{ key: 'projects', path: '/plm/projects', label: 'Projects', requiredRoles: ['rd_pmo'] }],
  });
  await Object.assign(new WorkbenchShellPlugin(), { app, db }).load();
  const actions = define.mock.calls[0]![0].actions;
  const guard = use.mock.calls.find(([, order]) => order.before === 'setCurrentRole')![0];
  async function call(name: string, method: string, body?: unknown, headers: Record<string, unknown> = {}, state?: Context['state']) {
    const response: Record<string, string> = {};
    const ctx: Context = {
      state, request: { method, body }, headers, action: { resourceName: 'workbenchShell', actionName: name },
      body: undefined, set(key, value) { response[key] = value; }, throw(status): never { throw new Error(String(status)); },
    };
    await guard(ctx, () => actions[name]!(ctx, next));
    expect(ctx.withoutDataWrapping).toBe(true);
    expect(response['Cache-Control']).toBe('no-store');
    expect(JSON.stringify([ctx.body, response])).not.toContain(secret);
    return { status: ctx.status, body: ctx.body, headers: response };
  }
  async function bootstrap(state: Context['state'] = admin) {
    const { body } = await call('bootstrap', 'GET', undefined, {}, state);
    return parseBootstrap((body as { data: unknown }).data);
  }
  async function issue(state: Context['state'] = admin, artifactId: string | null = null, headers: Record<string, string> = {}) {
    const { status, body } = await call('studioTicket', 'POST', { artifactId }, headers, state);
    expect(status).toBe(200);
    expect(body).toEqual({
      ticket: expect.stringMatching(/^[a-f0-9]{64}$/), exchangeUrl: origin + '/session/exchange',
      studioOrigin: origin, expiresIn: 60, artifactId,
    });
    return (body as { ticket: string }).ticket;
  }
  async function exchange(ticket: string, studioOrigin = origin) {
    const { status, body } = await call('studioExchange', 'POST', { ticket, studioOrigin }, internal);
    expect(status).toBe(200);
    expect(body).toMatchObject({ sessionId: expect.stringMatching(/^[a-f0-9]{64}$/), expiresIn: 28800 });
    return body as { sessionId: string };
  }
  const authorize = (sessionId: string, extra: Record<string, unknown> = {}) => call('studioAuthorize', 'GET', undefined, {
    ...internal, 'x-studio-session': sessionId, 'x-original-method': 'GET', 'x-original-uri': '/assets/icon.svg', ...extra,
  });
  async function signOut(state: Context['state'] = admin, status = 204) {
    const ctx: Context = {
      state, request: { method: 'POST' }, action: { resourceName: 'auth', actionName: 'signOut' },
      body: undefined, set: vi.fn(), throw(code): never { throw new Error(String(code)); },
    };
    return guard(ctx, async () => {
      ctx.state = undefined;
      ctx.status = status;
      return 'host response';
    });
  }
  async function publicSignOut(options: Partial<Context>, after?: Context['state']) {
    const ctx: Context = {
      path: '/api/auth:signOut', request: { method: 'POST' }, body: undefined,
      set: vi.fn(), throw(code): never { throw new Error(String(code)); }, ...options,
    };
    return koa.mock.calls[0]![0](ctx, async () => {
      ctx.state = after;
      ctx.status = 200;
      return 'host response';
    });
  }
  return { sql, users, grants, allow, resolveMenus, findOne, call, bootstrap, issue, exchange, authorize, signOut, publicSignOut };
}

describe('studio configuration and shell isolation', () => {
  it.each([
    {}, { ...env, WB_DESIGN_STUDIO_INTERNAL_SECRET: undefined }, { ...env, WB_DESIGN_STUDIO_INTERNAL_SECRET: '  ' },
    ...['', 'invalid', 'http://localhost:8080', 'http://studio.example.com', origin + '/app',
      origin + '/..', origin + '?q=x', origin + '#fragment', 'https://test@example.com']
      .map(WB_DESIGN_STUDIO_ORIGIN => ({ ...env, WB_DESIGN_STUDIO_ORIGIN })),
  ])('disables all endpoints for missing or invalid settings (%#)', async config => {
    const { bootstrap, call, findOne } = await fixture(config);
    expect((await bootstrap()).designStudio).toEqual({ enabled: false, origin: null });
    for (const action of ['studioTicket', 'studioExchange', 'studioAuthorize', 'studioLogout']) {
      const state = ['studioTicket', 'studioLogout'].includes(action) ? admin : undefined;
      expect(await call(action, action === 'studioAuthorize' ? 'GET' : 'POST', {}, {}, state))
        .toMatchObject({ status: 503, body: { code: 'STUDIO_DISABLED' } });
    }
    expect(findOne).not.toHaveBeenCalled();
  });

  it.each(['http://localhost:3100', 'http://127.0.0.1'])('allows development loopback %s', async url => {
    const { bootstrap } = await fixture({ ...env, NODE_ENV: 'development', WB_DESIGN_STUDIO_ORIGIN: url + '/' });
    expect((await bootstrap()).designStudio).toEqual({ enabled: true, origin: url });
  });

  it('omits only the studio menu when disabled for admins and isolated viewers', async () => {
    const { bootstrap } = await fixture({});
    for (const actor of [admin, viewer]) {
      const result = await bootstrap(actor);
      const design = result.domains.find(domain => domain.id === 'design');
      expect(design?.menus.map(item => item.key)).toEqual(designPages.slice(1));
      if (actor === viewer) {
        expect(result.domains).toEqual([design]);
        expect(result.defaultLandingPath).toBe('/design');
      }
    }
  });

  it('preserves only the public configuration across recovery and keeps the viewer out of business domains', async () => {
    const { bootstrap, resolveMenus } = await fixture();
    const result = await bootstrap(viewer);
    expect(result.designStudio).toEqual({ enabled: true, origin });
    expect(result.roles).toEqual([DESIGN_SYSTEM_VIEWER]);
    expect(result.domains.map(domain => domain.id)).toEqual(['design']);
    expect(result.domains[0]!.menus).toHaveLength(7);
    expect(result.domains[0]!.menus.map(item => item.key)).toEqual(designPages);
    expect(result.domains[0]!.menus.map(item => item.path)).toEqual(designPages.map(key => '/design?page=' + key));
    expect(result.defaultLandingPath).toBe('/design');
    expect(isDesignSystemPath('/design?page=studio')).toBe(true);
    expect(result.pending).toEqual({ count: 0, items: [] });
    expect(JSON.stringify(result)).not.toContain('hub');
    expect(resolveMenus).not.toHaveBeenCalled();
    const { designStudio, ...legacy } = await bootstrap();
    expect(designStudio).toEqual({ enabled: true, origin });
    expect(legacy.domains.find(domain => domain.id === 'design')?.menus).toEqual(result.domains[0]!.menus);
    expect(parseBootstrap(legacy)).toEqual(legacy);
    expect(parseBootstrap({ ...legacy, designStudio: { enabled: true, origin: 'javascript:void(0)' } }).designStudio)
      .toEqual({ enabled: false, origin: null });
  });

  it.each([['rd_pmo', DESIGN_SYSTEM_VIEWER], [DESIGN_SYSTEM_VIEWER, 'rd_pmo']])(
    'preserves PLM and binds studio to the design grant in either order (%s first)', async (first, second) => {
      const { grants, bootstrap, issue, exchange, authorize, resolveMenus } = await fixture();
      const currentRoles = [first, second];
      const actor = { ...viewer, currentRoles };
      grants.set('2', currentRoles);
      const result = await bootstrap(actor);
      expect(result.roles).toEqual(currentRoles);
      expect(result.domains.map(domain => domain.basePath).sort()).toEqual(['/design', '/hub', '/plm']);
      expect(result.domains.find(domain => domain.id === 'rd')?.menus.map(menu => menu.key)).toEqual(['projects']);
      expect(result.defaultLandingPath).toBe('/hub');
      expect(resolveMenus).toHaveBeenCalledOnce();
      const session = await exchange(await issue(actor));
      expect(session).toMatchObject({ role: DESIGN_SYSTEM_VIEWER });
      expect((await authorize(session.sessionId)).status).toBe(204);
    });

  it.each(['rd_member', 'crm_sales'])('denies active %s without a live design grant, including annotation reads and writes',
    async currentRole => {
      const { sql, grants, bootstrap, issue, exchange, authorize } = await fixture();
      const actor = { ...admin, currentRole };
      const mixed = { ...actor, currentRole: '__union__', currentRoles: [currentRole, DESIGN_SYSTEM_VIEWER] };
      grants.set('1', [currentRole]);
      await expect(issue(actor)).rejects.toThrow('403');
      sql.exec("CREATE TABLE rd_access_allowlist(user_id INTEGER, status TEXT); INSERT INTO rd_access_allowlist VALUES (1, 'active')");
      grants.set('1', mixed.currentRoles);
      await expect(issue(actor)).rejects.toThrow('403');
      const { sessionId } = await exchange(await issue(mixed));
      const annotation = (method: string) => authorize(sessionId, {
        'x-original-method': method, 'x-original-uri': '/api/spaces/alpha/annotations',
      });
      for (const method of ['GET', 'POST']) expect((await annotation(method)).status).toBe(204);
      grants.set('1', [currentRole]);
      for (const state of [actor, mixed]) {
        const result = await bootstrap(state);
        expect(result.roles).toEqual([currentRole]);
        expect(result.domains.map(domain => domain.id)).not.toContain('design');
        expect(result.designStudio).toEqual({ enabled: false, origin: null });
        await expect(issue(state)).rejects.toThrow('403');
      }
      await expect(authorize(sessionId)).rejects.toThrow('403');
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) await expect(annotation(method)).rejects.toThrow('403');
    });

  it('requires a host session for tickets and logout and verifies the internal secret before reading any token', async () => {
    const { allow, call, findOne } = await fixture();
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['studioTicket'], 'loggedIn');
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['studioLogout'], 'loggedIn');
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['studioExchange', 'studioAuthorize'], 'public');
    expect(allow.mock.calls.some(([, actions, access]) => access === 'public' && actions.includes('studioTicket'))).toBe(false);
    await expect(call('studioTicket', 'POST')).rejects.toThrow('401');
    await expect(call('studioLogout', 'POST')).rejects.toThrow('401');
    await expect(call('studioLogout', 'GET', {}, {}, admin)).rejects.toThrow('405');
    await expect(call('studioLogout', 'POST', {}, {}, { ...admin, isApiKey: true })).rejects.toThrow('403');
    for (const name of ['studioExchange', 'studioAuthorize']) {
      for (const value of [undefined, 'bad', 'x'.repeat(secret.length), [secret], secret + '\r\n']) {
        await expect(call(name, name === 'studioExchange' ? 'POST' : 'GET', {}, { 'x-studio-internal-secret': value }))
          .rejects.toThrow('403');
      }
    }
    await expect(call('studioTicket', 'GET', {}, {}, admin)).rejects.toThrow('405');
    await expect(call('studioExchange', 'GET', {}, internal)).rejects.toThrow('405');
    await expect(call('studioAuthorize', 'POST', {}, internal)).rejects.toThrow('405');
    expect(findOne).not.toHaveBeenCalled();
  });
});

describe('studio sessions with the NocoBase JwtService prototype', () => {
  class JwtService {
    readonly token = 'signed-viewer';
    readonly jti = 'viewer-session';
    readonly blacklist = new Set<string>();
    readonly verify = undefined;
    readonly blacklistService = undefined;

    async decode(token: string) {
      if (token !== this.token) throw new Error('Invalid or expired token');
      return { userId: 2, jti: this.jti };
    }

    async block(value: string) {
      this.blacklist.add(value);
    }
  }

  async function openViewer() {
    const jwt = new JwtService();
    const { issue, exchange, authorize, publicSignOut } = await fixture(env, { jwt });
    const headers = { authorization: 'Bearer ' + jwt.token };
    const { sessionId } = await exchange(await issue(viewer, null, headers));
    expect((await authorize(sessionId)).status).toBe(204);
    return { jwt, headers, publicSignOut, authorizeViewer: () => authorize(sessionId) };
  }

  it.each(['bearer', 'cookie'])('revokes the viewer on public sign-out with only a %s', async source => {
    const { jwt, headers, publicSignOut, authorizeViewer } = await openViewer();
    const options = source === 'bearer' ? { headers } : {
      cookies: { get: (name: string) => name === 'nocobase_token' ? jwt.token : undefined },
    };
    expect(await publicSignOut(options)).toBe('host response');
    await expect(authorizeViewer()).rejects.toThrow('401');
  });

  it('ignores forged and expired sign-out tokens without revoking the viewer', async () => {
    const { publicSignOut, authorizeViewer } = await openViewer();
    const forged = 'fake.' + Buffer.from('{"userId":2}').toString('base64url') + '.invalid';
    for (const token of [forged, 'expired-viewer']) {
      expect(await publicSignOut({ headers: { authorization: 'Bearer ' + token } })).toBe('host response');
      expect((await authorizeViewer()).status).toBe(204);
    }
  });

  it.each(['token', 'jti'] as const)('denies a host-blocked %s even when decode succeeds', async key => {
    const { jwt, authorizeViewer } = await openViewer();
    await jwt.block(jwt[key]);
    await expect(authorizeViewer()).rejects.toThrow('401');
  });

  it('prefers verify and checks both blacklist stores when both APIs exist', async () => {
    const decode = vi.fn();
    const verify = vi.fn(() => ({ userId: 2, jti: 'viewer-session' }));
    const blacklistService = new Set<string>();
    const jwt = { verify, decode, blacklist: new Set<string>(), blacklistService };
    const { issue, exchange, authorize } = await fixture(env, { jwt });
    const { sessionId } = await exchange(await issue(viewer, null, { authorization: 'Bearer signed-viewer' }));
    expect((await authorize(sessionId)).status).toBe(204);
    blacklistService.add('viewer-session');
    await expect(authorize(sessionId)).rejects.toThrow('401');
    expect(verify).toHaveBeenCalledTimes(2);
    expect(decode).not.toHaveBeenCalled();
  });
});

describe('studio ticket and session lifecycle', () => {
  it('keeps identities and artifact bindings separate even for a union viewer with another privileged grant', async () => {
    const { grants, issue, exchange, authorize } = await fixture();
    const currentRoles = ['root', DESIGN_SYSTEM_VIEWER];
    grants.set('2', currentRoles);
    const first = await issue(admin, 'alpha');
    const second = await issue({ ...viewer, currentRoles });
    const regular = await exchange(first);
    const design = await exchange(second);
    expect(first).not.toBe(second);
    expect(regular.sessionId).not.toBe(design.sessionId);
    expect(regular).toMatchObject({ userId: '1', role: 'admin', displayName: 'Member', artifactId: 'alpha' });
    expect(design).toMatchObject({ userId: '2', role: DESIGN_SYSTEM_VIEWER, displayName: '设计样例', artifactId: null });
    expect(await authorize(design.sessionId)).toEqual({
      status: 204, body: undefined, headers: {
        'Cache-Control': 'no-store', 'X-Studio-User-Id': '2', 'X-Studio-Role': DESIGN_SYSTEM_VIEWER,
        'X-Studio-Display-Name': encodeURIComponent('设计样例'),
      },
    });
    expect((await authorize(regular.sessionId)).headers['X-Studio-User-Id']).toBe('1');
    await expect(authorize(regular.sessionId, { 'x-studio-artifact': 'beta' })).rejects.toThrow('403');
    await expect(authorize(first)).rejects.toThrow('401');
    await expect(exchange(design.sessionId)).rejects.toThrow('401');
  });

  it('consumes once under concurrent exchange and burns mismatched tickets', async () => {
    const { issue, exchange } = await fixture();
    const ticket = await issue();
    const results = await Promise.allSettled([exchange(ticket), exchange(ticket)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: new Error('401') });
    const wrong = await issue();
    await expect(exchange(wrong, origin + '/')).rejects.toThrow('401');
    await expect(exchange(wrong)).rejects.toThrow('401');
  });

  it('expires tickets at 60 seconds and sessions at 8 hours independently of scheduled cleanup', async () => {
    vi.useFakeTimers();
    const { issue, exchange, authorize } = await fixture();
    const ticket = await issue();
    const other = await issue();
    vi.setSystemTime(Date.now() + 59_999);
    const { sessionId } = await exchange(ticket);
    vi.setSystemTime(Date.now() + 1);
    await expect(exchange(other)).rejects.toThrow('401');
    vi.setSystemTime(Date.now() + 28_799_998);
    expect((await authorize(sessionId)).status).toBe(204);
    vi.setSystemTime(Date.now() + 1);
    await expect(authorize(sessionId)).rejects.toThrow('401');
    vi.advanceTimersByTime(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects malformed input, unassigned roles, keys and disallowed artifacts', async () => {
    const { call, issue, exchange, authorize } = await fixture();
    for (const body of [{ artifactId: 1 }, { artifactId: '' }, { artifactId: '../alpha' }, { role: 'root' }]) {
      await expect(call('studioTicket', 'POST', body, {}, admin)).rejects.toThrow('400');
    }
    await expect(issue(admin, 'other')).rejects.toThrow('403');
    await expect(issue({ ...admin, currentRole: 'root' })).rejects.toThrow('403');
    await expect(issue({ ...admin, isApiKey: true })).rejects.toThrow('403');
    const { sessionId } = await exchange(await issue());
    await expect(authorize(sessionId, { 'x-studio-artifact': 'other' })).rejects.toThrow('403');
    expect((await authorize(sessionId, { 'x-studio-artifact': 'beta' })).status).toBe(204);
  });

  it('allows arbitrary valid IDs with an empty list and supports an omitted artifact', async () => {
    const { issue, exchange, authorize, call } = await fixture({ ...env, WB_DESIGN_STUDIO_ARTIFACTS: ' ,  ,' });
    const { sessionId } = await exchange(await issue(admin, 'other'));
    expect((await authorize(sessionId, { 'x-studio-artifact': 'other' })).status).toBe(204);
    expect((await call('studioTicket', 'POST', {}, {}, admin)).body).toMatchObject({ artifactId: null });
  });

  it('immediately denies disabled, departed, banned, deleted and role-revoked users', async () => {
    const { users, grants, issue, exchange, authorize } = await fixture();
    const { sessionId } = await exchange(await issue(viewer));
    const original = users.get('2')!;
    for (const change of [{ status: 'resigned' }, { status: 'locked' }, { isActive: 0 }, { disabled: true }, { banned: true }]) {
      users.set('2', { ...original, ...change });
      await expect(authorize(sessionId)).rejects.toThrow('403');
      await expect(issue(viewer)).rejects.toThrow('403');
    }
    users.delete('2');
    await expect(authorize(sessionId)).rejects.toThrow('403');
    users.set('2', original);
    grants.set('2', ['root']);
    await expect(authorize(sessionId)).rejects.toThrow('403');
  });

  it('rechecks linked employment on every request', async () => {
    const { sql, issue, exchange, authorize } = await fixture();
    sql.exec("CREATE TABLE rd_org_directory_members(linked_user_id TEXT, active INTEGER); INSERT INTO rd_org_directory_members VALUES ('1', 1)");
    const { sessionId } = await exchange(await issue());
    expect((await authorize(sessionId)).status).toBe(204);
    sql.exec('UPDATE rd_org_directory_members SET active=0');
    await expect(authorize(sessionId)).rejects.toThrow('403');
    await expect(issue()).rejects.toThrow('403');
  });

  it.each(['root', 'admin'])('allows active %s only in the absence of an explicit denial', async currentRole => {
    const { sql, grants, issue, exchange, authorize, bootstrap } = await fixture();
    const actor = { ...admin, currentRole };
    grants.set('1', [currentRole]);
    expect((await bootstrap(actor)).domains.map(domain => domain.id)).toContain('design');
    sql.exec('CREATE TABLE rd_access_allowlist(identifier_type TEXT, identifier_value TEXT, status TEXT)');
    const { sessionId } = await exchange(await issue(actor));
    grants.set('1', ['member', currentRole]);
    await expect(issue({ ...admin, currentRole: 'member' })).rejects.toThrow('403');
    expect(await authorize(sessionId)).toMatchObject({ status: 204, headers: { 'X-Studio-Role': currentRole } });
    sql.exec("INSERT INTO rd_access_allowlist VALUES ('user_id', '1', 'disabled')");
    await expect(authorize(sessionId)).rejects.toThrow('403');
    await expect(issue(actor)).rejects.toThrow('403');
  });

  it.each(['feishu_open_id', 'feishu_union_id', 'union_id', 'open_id', 'external_id'])(
    'checks only the current OIDC member’s exact channel IDs against %s on every request', async kind => {
      const { sql, issue, exchange, authorize } = await fixture();
      sql.exec(`CREATE TABLE sw_user_channel_identities(user_id VARCHAR, external_id TEXT);
        INSERT INTO sw_user_channel_identities VALUES ('1', NULL), ('1', ' '), ('1', 'OtherId'),
          ('1', '  MixedCase '), ('2', 'DifferentUser');
        CREATE TABLE rd_access_allowlist(identifier_type TEXT, identifier_value TEXT, status TEXT);
        INSERT INTO rd_access_allowlist VALUES ('feishu_open_id', 'DifferentUser', 'disabled'),
          ('feishu_open_id', 'mixedcase', 'disabled'), ('open_id', '', 'disabled'), ('email', 'MixedCase', 'disabled')`);
      sql.prepare("INSERT INTO rd_access_allowlist VALUES (?, ' MixedCase  ', 'disabled')").run(kind);
      await expect(issue()).rejects.toThrow('403');
      sql.exec("UPDATE rd_access_allowlist SET status='active' WHERE identifier_value=' MixedCase  '");
      const { sessionId } = await exchange(await issue());
      expect((await authorize(sessionId)).status).toBe(204);
      sql.exec(`UPDATE rd_access_allowlist SET status='disabled' WHERE identifier_value=' MixedCase  ';
        INSERT INTO rd_access_allowlist VALUES ('external_id', 'OtherId', 'active')`);
      await expect(authorize(sessionId)).rejects.toThrow('403');
      await expect(issue()).rejects.toThrow('403');
    });

  it.each(['disabled', 'inactive', 'revoked'])('rejects %s entries even for an isolated viewer or another active match', async status => {
    const { sql, users, issue, exchange, authorize } = await fixture();
    sql.exec(`CREATE TABLE rd_access_allowlist(identifier_type TEXT, identifier_value TEXT, status TEXT);
      INSERT INTO rd_access_allowlist VALUES ('email', 'member@example.com', 'active'),
        ('email', 'viewer@example.com', 'active'), ('department', 'design', 'active');
      CREATE TABLE rd_org_directory_members(linked_user_id TEXT, department_name TEXT, active INTEGER);
      INSERT INTO rd_org_directory_members VALUES ('1', 'Design', 1), ('2', 'Design', 1)`);
    users.get('1')!.email = 'Member@example.com';
    users.get('2')!.username = 'viewer@example.com';
    const first = await exchange(await issue());
    const second = await exchange(await issue(viewer));
    expect((await authorize(first.sessionId)).status).toBe(204);
    expect((await authorize(second.sessionId)).headers['X-Studio-Role']).toBe(DESIGN_SYSTEM_VIEWER);
    sql.prepare("UPDATE rd_access_allowlist SET status=? WHERE identifier_type='email'").run(status);
    await expect(issue()).rejects.toThrow('403');
    await expect(issue(viewer)).rejects.toThrow('403');
    await expect(authorize(first.sessionId)).rejects.toThrow('403');
    await expect(authorize(second.sessionId)).rejects.toThrow('403');
  });

  it('enforces explicit denials against administrators and isolated viewers', async () => {
    const { sql, grants, issue, exchange, authorize } = await fixture();
    grants.set('2', [DESIGN_SYSTEM_VIEWER]);
    sql.exec(`CREATE TABLE rd_access_allowlist(user_id INTEGER, status TEXT);
      INSERT INTO rd_access_allowlist VALUES (1, 'active'), (3, 'disabled')`);
    const regular = await exchange(await issue());
    const design = await exchange(await issue(viewer));
    expect((await authorize(regular.sessionId)).status).toBe(204);
    expect((await authorize(design.sessionId)).headers['X-Studio-Role']).toBe(DESIGN_SYSTEM_VIEWER);
    sql.exec("UPDATE rd_access_allowlist SET status='revoked' WHERE user_id=1; INSERT INTO rd_access_allowlist VALUES (2, 'revoked')");
    await expect(issue()).rejects.toThrow('403');
    await expect(authorize(regular.sessionId)).rejects.toThrow('403');
    await expect(issue(viewer)).rejects.toThrow('403');
    await expect(authorize(design.sessionId)).rejects.toThrow('403');
  });

  it('also enforces the configured allowlist on hosts using the shell table name', async () => {
    const { sql, issue, exchange, authorize } = await fixture();
    const table = allowlistTable();
    sql.exec(`CREATE TABLE "${table}" (user_id TEXT, status TEXT);
      INSERT INTO "${table}" VALUES ('1', 'active')`);
    const { sessionId } = await exchange(await issue());
    sql.exec(`UPDATE "${table}" SET status='disabled'`);
    await expect(authorize(sessionId)).rejects.toThrow('403');
    await expect(issue()).rejects.toThrow('403');
  });

  it('matches only live, typed identifiers and linked departments', async () => {
    const { sql, users, issue, exchange, authorize } = await fixture();
    sql.exec(`CREATE TABLE rd_access_allowlist(identifier_type TEXT, identifier_value TEXT, status TEXT);
      CREATE TABLE rd_org_directory_members(linked_user_id TEXT, department_name TEXT, active INTEGER);
      INSERT INTO rd_org_directory_members VALUES ('1', 'Design', 1)`);
    Object.assign(users.get('1')!, { employeeNo: 'abc', feishuOpenId: 'MixedCase' });
    const insert = sql.prepare("INSERT INTO rd_access_allowlist VALUES (?, ?, 'active')");
    for (const [kind, value] of [['employee_no', 'ABC'], ['feishu_open_id', 'MixedCase'], ['department', 'design']] as const) {
      insert.run(kind, value);
      const session = await exchange(await issue());
      expect((await authorize(session.sessionId)).status).toBe(204);
      sql.exec("UPDATE rd_access_allowlist SET status='disabled'");
      await expect(authorize(session.sessionId)).rejects.toThrow('403');
      await expect(issue()).rejects.toThrow('403');
      sql.exec('DELETE FROM rd_access_allowlist');
    }
    insert.run('feishu_open_id', 'mixedcase');
    sql.exec("UPDATE rd_access_allowlist SET status='disabled'");
    expect(await issue()).toBeTruthy();
    users.get('1')!.feishuOpenId = 'mixedcase';
    await expect(issue()).rejects.toThrow('403');
  });

  it.each(['signOut', 'studioLogout'])('revokes all and only the caller’s sessions and unused tickets on %s', async action => {
    const { call, signOut, issue, exchange, authorize } = await fixture();
    const first = await exchange(await issue(admin, 'alpha'));
    const second = await exchange(await issue(admin, 'beta'));
    const unused = [await issue(), await issue()];
    const other = await exchange(await issue(viewer));
    const otherTicket = await issue(viewer);
    expect((await authorize(first.sessionId)).status).toBe(204);
    if (action === 'signOut') {
      expect(await signOut({ currentUser: { id: 1 } })).toBe('host response');
    } else {
      await expect(call(action, 'POST', { userId: '2' }, {}, admin)).rejects.toThrow('400');
      expect((await call(action, 'POST', {}, {}, admin)).status).toBe(204);
    }
    await expect(authorize(first.sessionId)).rejects.toThrow('401');
    await expect(authorize(second.sessionId)).rejects.toThrow('401');
    for (const ticket of unused) await expect(exchange(ticket)).rejects.toThrow('401');
    expect((await authorize(other.sessionId)).status).toBe(204);
    expect(await exchange(otherTicket)).toMatchObject({ userId: '2' });
    expect((await authorize((await exchange(await issue())).sessionId)).status).toBe(204);
  });

  it('does not invalidate the current session if host sign-out fails', async () => {
    const { signOut, issue, exchange, authorize } = await fixture();
    const { sessionId } = await exchange(await issue());
    await signOut(admin, 500);
    expect((await authorize(sessionId)).status).toBe(204);
  });

  it('revokes on public POST sign-out with only auth.check or a downstream identity', async () => {
    const verify = vi.fn();
    const { issue, exchange, authorize, publicSignOut } = await fixture(env, { jwt: { verify } });
    const first = await exchange(await issue());
    const second = await exchange(await issue(viewer));
    const check = vi.fn(async () => ({ id: 1 }));
    expect(await publicSignOut({ auth: { check }, headers: { authorization: 'Bearer unused' } })).toBe('host response');
    expect(check).toHaveBeenCalledOnce();
    expect(verify).not.toHaveBeenCalled();
    await expect(authorize(first.sessionId)).rejects.toThrow('401');
    expect((await authorize(second.sessionId)).status).toBe(204);
    await publicSignOut({ request: { method: 'GET' } }, viewer);
    await expect(authorize(second.sessionId)).rejects.toThrow('401');
  });

  it('uses only a verified bearer or host cookie when public sign-out has no currentUser', async () => {
    const verify = vi.fn(async (token: string) => {
      if (token !== 'signed-member') throw new Error('Invalid signature');
      return { userId: 1 };
    });
    const { issue, exchange, authorize, publicSignOut } = await fixture(env, { jwt: { verify } });
    const check = async () => { throw new Error('No authenticator'); };
    const first = await exchange(await issue());
    const forged = 'fake.' + Buffer.from('{"userId":1}').toString('base64url') + '.invalid';
    expect(await publicSignOut({ auth: { check }, headers: { authorization: 'Bearer ' + forged },
      cookies: { get: () => 'signed-member' } })).toBe('host response');
    expect(verify).toHaveBeenCalledExactlyOnceWith(forged);
    expect((await authorize(first.sessionId)).status).toBe(204);
    await publicSignOut({ auth: { check }, headers: { authorization: 'Bearer signed-member' } });
    await expect(authorize(first.sessionId)).rejects.toThrow('401');
    const second = await exchange(await issue());
    await publicSignOut({ cookies: { get: name => name === 'nocobase_token' ? 'signed-member' : undefined } });
    await expect(authorize(second.sessionId)).rejects.toThrow('401');
  });

  it('burns only sessions backed by a blacklisted CBS token without a local sign-out event', async () => {
    const blocked = new Set<string>();
    const { issue, exchange, authorize, findOne } = await fixture(env, { jwt: { blacklistService: blocked } });
    const cookie = 'other=value; nocobase_token=cookie-member; theme=light';
    const bearer = await exchange(await issue(admin, null, { authorization: 'Bearer bearer-member', cookie }));
    const other = await exchange(await issue(admin, null, { cookie }));
    expect(JSON.stringify([bearer, other, await authorize(bearer.sessionId)])).not.toMatch(/bearer-member|cookie-member/);
    blocked.add('bearer-member');
    findOne.mockClear();
    await expect(authorize(bearer.sessionId)).rejects.toThrow('401');
    expect(findOne).not.toHaveBeenCalled();
    expect((await authorize(other.sessionId)).status).toBe(204);
    blocked.clear();
    await expect(authorize(bearer.sessionId)).rejects.toThrow('401');
    blocked.add('cookie-member');
    await expect(authorize(other.sessionId)).rejects.toThrow('401');
  });

  it('checks JWT validity and ownership on each authorization and never restores invalid sessions', async () => {
    const verify = vi.fn(async (_token: string) => ({ userId: 1 }));
    const isBlacklisted = vi.fn(async () => false);
    const { issue, exchange, authorize } = await fixture(env, { jwt: { verify, blacklistService: { isBlacklisted } } });
    const open = async () => (await exchange(await issue(admin, null, { authorization: 'Bearer sample-member' }))).sessionId;
    const sessionId = await open();
    expect((await authorize(sessionId)).status).toBe(204);
    expect(verify).toHaveBeenCalledExactlyOnceWith('sample-member');
    verify.mockRejectedValueOnce(new Error('expired sample-member'));
    await expect(authorize(sessionId)).rejects.toThrow(/^401$/);
    await expect(authorize(sessionId)).rejects.toThrow('401');
    verify.mockResolvedValueOnce({ userId: 2 });
    await expect(authorize(await open())).rejects.toThrow('401');
    isBlacklisted.mockResolvedValueOnce(true);
    await expect(authorize(await open())).rejects.toThrow('401');
    expect(verify).toHaveBeenCalledTimes(3);
  });

  it('cannot finish a pending ticket or authorization after logout', async () => {
    const { findOne, signOut, issue, exchange, authorize } = await fixture();
    const { sessionId } = await exchange(await issue());
    let resume!: () => void;
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const delayed = async () => { await wait; return { id: 1 }; };
    findOne.mockClear().mockImplementationOnce(delayed).mockImplementationOnce(delayed);
    const results = Promise.allSettled([issue(), authorize(sessionId)]);
    await vi.waitFor(() => expect(findOne).toHaveBeenCalledTimes(2));
    await signOut();
    resume();
    expect(await results).toEqual(Array(2).fill({ status: 'rejected', reason: new Error('401') }));
  });

  it.each(['tokenVersion', 'sessionsRevokedAt'])('invalidates prior grants when the host changes %s', async field => {
    const { users, issue, exchange, authorize } = await fixture();
    const user = users.get('1')!;
    user[field] = field === 'tokenVersion' ? 1 : null;
    const { sessionId } = await exchange(await issue());
    expect((await authorize(sessionId)).status).toBe(204);
    user[field] = field === 'tokenVersion' ? 2 : new Date();
    await expect(authorize(sessionId)).rejects.toThrow('401');
    expect((await authorize((await exchange(await issue())).sessionId)).status).toBe(204);
  });

  it('validates original request headers and encodes live names for the response', async () => {
    const { users, issue, exchange, authorize, call } = await fixture();
    const { sessionId } = await exchange(await issue());
    await expect(call('studioAuthorize', 'GET', undefined, internal)).rejects.toThrow('401');
    await expect(authorize('0'.repeat(64))).rejects.toThrow('401');
    for (const uri of [undefined, '../', '/a/../b', '/a/%2e%2E/b', '/%252e%252e', '//host', '/a\r\nb', '/%0d%0A']) {
      await expect(authorize(sessionId, { 'x-original-uri': uri })).rejects.toThrow('403');
    }
    for (const method of [undefined, 'TRACE', 'CONNECT', 'GET\r\n']) {
      await expect(authorize(sessionId, { 'x-original-method': method })).rejects.toThrow('403');
    }
    await expect(authorize(sessionId, { 'x-studio-artifact': 'alpha\r\n' })).rejects.toThrow('403');
    const name = '设计\r\nX-Injected: unsafe';
    users.get('1')!.nickname = name;
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const result = await authorize(sessionId, { 'x-original-method': method, 'x-original-uri': '/api/items?q=%E6%B5%8B' });
      expect(result.status).toBe(204);
      expect(result.headers['X-Studio-Display-Name']).toBe(encodeURIComponent(name));
      expect(result.headers).not.toHaveProperty('X-Injected');
    }
  });
});
