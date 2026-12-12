import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionContext, NocoBaseApplication, NocoBaseRepository } from '@nocobase/server';
import {
  CALLBACK_PATH,
  STATE_COOKIE_NAME as LEGACY_STATE_COOKIE_NAME,
  TICKET_COOKIE_NAME as LEGACY_TICKET_COOKIE_NAME,
  base64UrlEncode,
  clearOidcCaches,
  computePkceChallenge,
  createWorkbenchOidcActions,
  deriveSigningKey,
  deterministicOidcUsername,
  evaluateAllowlist,
  loadOidcConfig,
  openToken,
  parseCookies,
  sealToken,
  verifyIdToken,
  type OidcPluginConfig,
  type OidcStatePayload,
} from '../src/server/index';
import { runMockTransaction } from './mocks/transaction';
import { buildLoginRedirectUrl, CLIENT_DEFAULT_RETURN_TO, computeCleanRedirectTarget, hasOidcCompleteSignal } from '../src/client/exchange';
import { safeReturnPath } from '../src/server/config';

const ISSUER = 'https://identity.example.com';
const APP_BASE = 'https://app.example.com';
const PILOT_BASE = 'https://pilot.example.com';
const CLIENT_ID = 'nocobase';
const CLIENT_SECRET = 'test-oidc-client-secret-2026';
const STATE_COOKIE_NAME = '__Host-' + LEGACY_STATE_COOKIE_NAME;
const TICKET_COOKIE_NAME = '__Host-' + LEGACY_TICKET_COOKIE_NAME;

it('normalizes and deduplicates app origins while ignoring malformed entries', () => {
  const config = loadOidcConfig({
    NOCOBASE_OIDC_APP_BASE_URL: ' HTTPS://APP.EXAMPLE.COM:443/ ',
    NOCOBASE_OIDC_ALLOWED_ORIGINS: [
      PILOT_BASE, `${PILOT_BASE}/`, APP_BASE, 'http://localhost:8080',
      `${APP_BASE}/admin`, 'https://path.example.com/./', 'https://path.example.com/%2e/',
      'https://query.example.com?', 'https://fragment.example.com#',
      'https://user@example.net', 'https://@empty-user.example.com',
      'ftp://files.example.com', 'https://port.example.com:99999', 'malformed',
      'https://empty-port.example.com:', 'https://leading-zero.example.com:0443',
      'https://odd-host.example.com.', 'https://-bad.example.com', 'https://127.1',
    ].join(','),
  });
  expect(config.appBaseUrl).toBe(APP_BASE);
  expect(config.allowedOrigins).toEqual([APP_BASE, PILOT_BASE, 'http://localhost:8080']);
});

it('fails closed when the primary app origin contains a path', () => {
  const config = loadOidcConfig({
    NOCOBASE_OIDC_APP_BASE_URL: `${APP_BASE}/admin`,
    NOCOBASE_OIDC_ALLOWED_ORIGINS: PILOT_BASE,
  });
  expect(config.appBaseUrl).toBe('');
  expect(config.allowedOrigins).toEqual([PILOT_BASE]);
});

it('accepts only local OIDC return destinations and preserves legitimate bookmarks', () => {
  const bookmark = '/workbench/archive/../today?tab=parts#row';
  expect(safeReturnPath(bookmark)).toBe('/workbench/today?tab=parts#row');
  expect(computeCleanRedirectTarget('/signin', new URLSearchParams({ redirect: bookmark }).toString()))
    .toBe('/workbench/today?tab=parts#row');
  for (const invalid of ['https://example.org/', '//example.org/', '/workbench/../' + '/']) {
    const search = new URLSearchParams({ redirect: invalid + '?oidc_complete=1' }).toString();
    expect(safeReturnPath(invalid)).toBe('/workbench');
    expect(hasOidcCompleteSignal(search)).toBe(false);
    expect(computeCleanRedirectTarget('/signin', search)).toBe('/workbench');
    expect(new URL(buildLoginRedirectUrl(search), APP_BASE).searchParams.get('returnTo')).toBe('/workbench');
  }
});

it.each(['/', '/admin', '/admin/'])('sends the default host route %s to the workbench entry', (redirect) => {
  const search = '?' + new URLSearchParams({ oidc_ticket: '1', redirect });
  expect(new URL(buildLoginRedirectUrl(search), APP_BASE).searchParams.get('returnTo')).toBe(CLIENT_DEFAULT_RETURN_TO);
  expect(computeCleanRedirectTarget('/signin', search)).toBe(CLIENT_DEFAULT_RETURN_TO);
});

it.each([
  '/admin/settings/users', '/admin/settings/plugin-manager?name=a%20b&view=~#details',
  '/admin?manage=1', '/admin/?nocobase_admin=1', '/hub/build', '/rd-workbench', '/insights',
])('preserves the login bookmark %s', (redirect) => {
  const search = '?' + new URLSearchParams({ oidc_ticket: '1', redirect });
  expect(new URL(buildLoginRedirectUrl(search), APP_BASE).searchParams.get('returnTo')).toBe(redirect);
  expect(computeCleanRedirectTarget('/signin', search)).toBe(redirect);
});

function createRsaKeyPair(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  return {
    kid,
    privateKey,
    jwk: {
      ...jwk,
      kid,
      use: 'sig',
      alg: 'RS256',
    },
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
  const signature = base64UrlEncode(signer.sign(privateKey));
  return `${signingInput}.${signature}`;
}

function makeConfig(overrides: Partial<OidcPluginConfig> = {}): OidcPluginConfig {
  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    authBaseUrl: ISSUER,
    appBaseUrl: APP_BASE,
    allowedOrigins: [APP_BASE],
    allowlistRaw: 'on_feishu_fixture,alice@example.com',
    defaultRole: 'rd_builder',
    defaultReturnTo: '/rd-workbench',
    appKey: 'nb-app-key-2026',
    nodeEnv: 'production',
    ...overrides,
  };
}

function createMockContext(opts: {
  method?: string;
  query?: Record<string, string>;
  headers?: ActionContext['headers'];
  protocol?: string;
} = {}) {
  const responseHeaders = new Map<string, string | string[]>();
  let redirectedTo: string | null = null;
  const headers = { host: new URL(APP_BASE).host, ...opts.headers };
  const ctx: ActionContext = {
    request: {
      method: opts.method ?? 'GET',
      query: opts.query ?? {},
      headers,
      protocol: opts.protocol ?? 'https',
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
  return {
    ctx,
    getRedirect: () => redirectedTo,
    getSetCookies: (): string[] => {
      const raw = responseHeaders.get('set-cookie');
      if (!raw) return [];
      return Array.isArray(raw) ? raw : [raw];
    },
    getHeader: (name: string) => responseHeaders.get(name.toLowerCase()),
  };
}

function extractCookiePair(setCookies: string[], name: string): string | undefined {
  for (const header of setCookies) {
    const first = header.split(';')[0]?.trim();
    if (first?.startsWith(`${name}=`)) {
      return first;
    }
  }
  return undefined;
}

function createMockApp(options?: {
  existingUsers?: Array<Record<string, unknown>>;
  existingRoles?: string[];
  existingRolesUsers?: Array<{ userId: number; roleName: string; default?: boolean }>;
  autoAttachMemberOnCreate?: boolean;
  allowlistRows?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
  signNewToken?: (userId: number | string) => string | Promise<string>;
}) {
  let nextUserId = 100;
  const users: Array<Record<string, unknown>> = [...(options?.existingUsers ?? [])];
  const roles = new Set<string>(options?.existingRoles ?? ['rd_builder', 'member', 'root']);
  const rolesUsers: Array<{ userId: number; roleName: string; default?: boolean }> = [
    ...(options?.existingRolesUsers ?? []),
  ];
  const allowlistRows = options?.allowlistRows ?? [];

  const usersRepo = {
    async findOne(q?: Record<string, unknown>) {
      const filter = (q?.filter ?? {}) as Record<string, unknown>;
      const found = users.find((u) =>
        Object.entries(filter).every(([k, v]) => u[k] === v),
      );
      if (!found) return null;
      const userRoles = rolesUsers
        .filter((ru) => ru.userId === found.id)
        .map((ru) => ({ name: ru.roleName }));
      return { ...found, roles: userRoles };
    },
    create: vi.fn<NocoBaseRepository['create']>(async ({ values }) => {
      const created = { id: ++nextUserId, ...values };
      users.push(created);
      if (options?.autoAttachMemberOnCreate) {
        rolesUsers.push({ userId: created.id, roleName: 'member', default: true });
      }
      return created;
    }),
  };

  const bindRole = vi.fn<NocoBaseRepository['create']>(async ({ values }) => {
    const row = {
      userId: values.userId as number,
      roleName: values.roleName as string,
      default: Boolean(values.default),
    };
    rolesUsers.push(row);
    return row;
  });
  const commitTransaction = vi.fn();
  const findGovernanceAudit = vi.fn(async () => options?.auditLogs ?? []);

  const signNewTokenMock = options?.signNewToken ? vi.fn(options.signNewToken) : undefined;
  const jwtSignMock = vi.fn((payload: Record<string, unknown>) => `nb.jwt.user-${payload.userId}`);

  const app: NocoBaseApplication = {
    db: {
      sequelize: {
        async transaction(run) {
          const result = await runMockTransaction(run, users, rolesUsers);
          commitTransaction();
          return result;
        },
      },
      getCollection(name: string) {
        if (name === 'users') {
          return { repository: usersRepo };
        }
        return undefined;
      },
      getRepository(name: string) {
        if (name === 'users') {
          return usersRepo;
        }
        if (name === 'roles') {
          return {
            async findOne(q?: Record<string, unknown>) {
              const roleName = (q?.filter as Record<string, unknown> | undefined)?.name;
              return typeof roleName === 'string' && roles.has(roleName)
                ? { name: roleName }
                : null;
            },
            async create({ values }) {
              if (typeof values.name === 'string') roles.add(values.name);
              return values;
            },
          };
        }
        if (name === 'rolesUsers') {
          return {
            async findOne(q?: Record<string, unknown>) {
              const filter = (q?.filter ?? {}) as Record<string, unknown>;
              return (
                rolesUsers.find((ru) =>
                  Object.entries(filter).every(
                    ([k, v]) => (ru as Record<string, unknown>)[k] === v,
                  ),
                ) ?? null
              );
            },
            async find(q?: Record<string, unknown>) {
              const filter = (q?.filter ?? {}) as Record<string, unknown>;
              return rolesUsers.filter((ru) =>
                Object.entries(filter).every(
                  ([k, v]) => (ru as Record<string, unknown>)[k] === v,
                ),
              );
            },
            create: bindRole,
          };
        }
        if (name === 'wb_access_allowlist') {
          return {
            async findOne() { return null; },
            async find() { return allowlistRows; },
            async create({ values }) { return values; },
          };
        }
        if (name === 'rd_access_audit_logs') {
          return {
            async findOne() { return null; },
            find: findGovernanceAudit,
            async create({ values }) { return values; },
          };
        }
        return undefined;
      },
    },
    authManager: {
      jwt: {
        sign: jwtSignMock,
      },
      get: signNewTokenMock
        ? vi.fn(async () => ({
            signNewToken: signNewTokenMock,
          }))
        : undefined,
      registerTypes: vi.fn(),
    },
    resourcer: {
      define: vi.fn(),
    },
    acl: {
      allow: vi.fn(),
    },
  };

  return { app, users, rolesUsers, usersRepo, bindRole, commitTransaction, findGovernanceAudit, signNewTokenMock, jwtSignMock };
}

beforeEach(() => {
  clearOidcCaches();
});

describe('RS256 JWKS verification (node:crypto native)', () => {
  const key1 = createRsaKeyPair('workbench-kid-1');
  const key2 = createRsaKeyPair('workbench-kid-2');
  const nowMs = 1_770_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);

  function mockJwksFetch(keys: Array<Record<string, unknown>>): typeof fetch {
    return vi.fn(async () => new Response(JSON.stringify({ keys }), { status: 200 })) as unknown as typeof fetch;
  }

  it('accepts a valid RS256 ID token and extracts union_id and verified email', async () => {
    const idToken = signJwt(
      { alg: 'RS256', typ: 'JWT', kid: key1.kid },
      {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: 'sub_001',
        union_id: 'on_feishu_fixture',
        name: 'Test Account',
        email: 'fixture@example.com',
        email_verified: true,
        nonce: 'nonce-abc',
        nbf: nowSec - 10,
        exp: nowSec + 300,
      },
      key1.privateKey,
    );

    const verified = await verifyIdToken(idToken, {
      expectedIssuer: ISSUER,
      expectedAudience: CLIENT_ID,
      expectedNonce: 'nonce-abc',
      jwksUri: `${ISSUER}/oidc/jwks`,
      fetchImpl: mockJwksFetch([key1.jwk]),
      nowMs,
    });

    expect(verified).toEqual({
      sub: 'sub_001',
      unionId: 'on_feishu_fixture',
      name: 'Test Account',
      email: 'fixture@example.com',
      emailVerified: true,
      picture: null,
    });
  });

  it('rejects ID token signed with a different RSA key', async () => {
    const forged = signJwt(
      { alg: 'RS256', typ: 'JWT', kid: key1.kid },
      {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: 'on_feishu_fixture',
        nonce: 'nonce-abc',
        exp: nowSec + 300,
      },
      key2.privateKey,
    );

    await expect(
      verifyIdToken(forged, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl: mockJwksFetch([key1.jwk]),
        nowMs,
      }),
    ).rejects.toThrow('INVALID_JWT_SIGNATURE');
  });

  it('rejects expired token, future nbf, wrong aud, wrong iss, wrong nonce, and non-RS256 alg', async () => {
    const baseClaims = {
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: 'on_feishu_fixture',
      nonce: 'nonce-abc',
      exp: nowSec + 300,
    };
    const fetchImpl = mockJwksFetch([key1.jwk]);

    const expired = signJwt({ alg: 'RS256', kid: key1.kid }, { ...baseClaims, exp: nowSec - 1 }, key1.privateKey);
    await expect(
      verifyIdToken(expired, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl,
        nowMs,
      }),
    ).rejects.toThrow('JWT_EXPIRED');

    const notYetValid = signJwt(
      { alg: 'RS256', kid: key1.kid },
      { ...baseClaims, nbf: nowSec + 60 },
      key1.privateKey,
    );
    await expect(
      verifyIdToken(notYetValid, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl,
        nowMs,
      }),
    ).rejects.toThrow('JWT_NOT_YET_VALID');

    const wrongAud = signJwt(
      { alg: 'RS256', kid: key1.kid },
      { ...baseClaims, aud: 'other-client' },
      key1.privateKey,
    );
    await expect(
      verifyIdToken(wrongAud, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl,
        nowMs,
      }),
    ).rejects.toThrow('INVALID_JWT_AUD');

    const wrongIss = signJwt(
      { alg: 'RS256', kid: key1.kid },
      { ...baseClaims, iss: 'https://evil.example' },
      key1.privateKey,
    );
    await expect(
      verifyIdToken(wrongIss, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl,
        nowMs,
      }),
    ).rejects.toThrow('INVALID_JWT_ISS');

    const wrongNonce = signJwt(
      { alg: 'RS256', kid: key1.kid },
      { ...baseClaims, nonce: 'wrong-nonce' },
      key1.privateKey,
    );
    await expect(
      verifyIdToken(wrongNonce, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl,
        nowMs,
      }),
    ).rejects.toThrow('INVALID_JWT_NONCE');

    const badAlg = signJwt({ alg: 'HS256', kid: key1.kid }, baseClaims, key1.privateKey);
    await expect(
      verifyIdToken(badAlg, {
        expectedIssuer: ISSUER,
        expectedAudience: CLIENT_ID,
        expectedNonce: 'nonce-abc',
        jwksUri: `${ISSUER}/oidc/jwks`,
        fetchImpl,
        nowMs,
      }),
    ).rejects.toThrow('INVALID_JWT_ALG_OR_KID');
  });

  it('refreshes JWKS cache when encountering a rotated kid', async () => {
    let callCount = 0;
    const rotatingFetch = vi.fn(async () => {
      callCount += 1;
      const keys = callCount === 1 ? [key1.jwk] : [key1.jwk, key2.jwk];
      return new Response(JSON.stringify({ keys }), { status: 200 });
    }) as unknown as typeof fetch;

    const token1 = signJwt(
      { alg: 'RS256', kid: key1.kid },
      { iss: ISSUER, aud: CLIENT_ID, sub: 'on_1', nonce: 'n1', exp: nowSec + 300 },
      key1.privateKey,
    );
    await verifyIdToken(token1, {
      expectedIssuer: ISSUER,
      expectedAudience: CLIENT_ID,
      expectedNonce: 'n1',
      jwksUri: `${ISSUER}/oidc/jwks`,
      fetchImpl: rotatingFetch,
      nowMs,
    });
    expect(callCount).toBe(1);

    const token2 = signJwt(
      { alg: 'RS256', kid: key2.kid },
      { iss: ISSUER, aud: CLIENT_ID, sub: 'on_2', nonce: 'n2', exp: nowSec + 300 },
      key2.privateKey,
    );
    const verified2 = await verifyIdToken(token2, {
      expectedIssuer: ISSUER,
      expectedAudience: CLIENT_ID,
      expectedNonce: 'n2',
      jwksUri: `${ISSUER}/oidc/jwks`,
      fetchImpl: rotatingFetch,
      nowMs: nowMs + 1000,
    });
    expect(callCount).toBe(2);
    expect(verified2.unionId).toBe('on_2');
  });
});

describe('Allowlist fail-closed evaluation', () => {
  it('strictly fails closed when allowlist is empty or only contains wildcards/bare domains', () => {
    const user = {
      unionId: 'on_feishu_fixture',
      email: 'fixture@example.com',
      emailVerified: true,
    };
    expect(evaluateAllowlist(user, '').allowed).toBe(false);
    expect(evaluateAllowlist(user, '   ,  ').allowed).toBe(false);
    expect(evaluateAllowlist(user, '*@example.com,example.com,@example.com').allowed).toBe(false);
  });

  it('rejects unverified email even when present in allowlist', () => {
    const res = evaluateAllowlist(
      {
        unionId: 'on_unknown_user',
        email: 'alice@example.com',
        emailVerified: false,
      },
      'alice@example.com',
    );
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('EMAIL_UNVERIFIED');
  });

  it('allows exact union_id or verified lowercase email', () => {
    expect(
      evaluateAllowlist(
        { unionId: 'on_feishu_fixture', email: null, emailVerified: false },
        'on_feishu_fixture,alice@example.com',
      ),
    ).toEqual({ allowed: true, matchedBy: 'union_id' });

    expect(
      evaluateAllowlist(
        { unionId: 'on_other', email: 'ALICE@Example.com', emailVerified: true },
        'on_feishu_fixture,alice@example.com',
      ),
    ).toEqual({ allowed: true, matchedBy: 'verified_email' });
  });
});

describe('Full PKCE S256 + state cookie + one-time HttpOnly ticket exchange flow', () => {
  const rsaKey = createRsaKeyPair('workbench-prod-key');
  const baseNowMs = 1_770_000_000_000;

  function makeOidcFetch(options: {
    claims: (nonce: string) => Record<string, unknown>;
    onTokenRequest?: (params: URLSearchParams) => void;
    latestNonce: () => string;
  }): typeof fetch {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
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
      if (url.endsWith('/oidc/jwks')) {
        return new Response(JSON.stringify({ keys: [rsaKey.jwk] }), { status: 200 });
      }
      if (url.endsWith('/oidc/token')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        options.onTokenRequest?.(params);
        const nowSec = Math.floor(baseNowMs / 1000);
        const idToken = signJwt(
          { alg: 'RS256', kid: rsaKey.kid },
          {
            iss: ISSUER,
            aud: CLIENT_ID,
            nonce: options.latestNonce(),
            exp: nowSec + 300,
            ...options.claims(options.latestNonce()),
          },
          rsaKey.privateKey,
        );
        return new Response(JSON.stringify({ id_token: idToken, access_token: 'at_123' }), {
          status: 200,
        });
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;
  }

  it.each([APP_BASE, PILOT_BASE])('binds login, callback and single-use exchange to %s', async (origin) => {
    const config = makeConfig({ allowedOrigins: [APP_BASE, PILOT_BASE] });
    const otherOrigin = origin === APP_BASE ? PILOT_BASE : APP_BASE;
    const host = new URL(origin).host;
    const otherHost = new URL(otherOrigin).host;
    const headers: Record<string, string> = origin === APP_BASE
      ? { host }
      : { host, 'X-Forwarded-Host': host, 'X-Forwarded-Proto': 'https' };
    const protocol = origin === APP_BASE ? 'https' : 'http';
    const { app, users, rolesUsers } = createMockApp();
    let capturedNonce = '';
    const capturedTokenRequests: URLSearchParams[] = [];

    const fetchImpl = makeOidcFetch({
      latestNonce: () => capturedNonce,
      onTokenRequest: (p) => {
        capturedTokenRequests.push(p);
      },
      claims: () => ({
        sub: 'sub_fixture',
        union_id: 'on_feishu_fixture',
        name: 'Test User',
        email: 'fixture@example.com',
        email_verified: true,
      }),
    });

    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl,
      now: () => baseNowMs,
    });

    // 1. Login start
    const returnTo = '/rd-workbench?tab=parts#row';
    const loginReq = createMockContext({ method: 'GET', query: { returnTo }, headers, protocol });
    await actions.login(loginReq.ctx, async () => {});

    expect(loginReq.ctx.status).toBe(302);
    const authorizeUrl = new URL(loginReq.getRedirect()!);
    expect(authorizeUrl.origin).toBe(ISSUER);
    expect(authorizeUrl.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(authorizeUrl.searchParams.get('redirect_uri')).toBe(`${origin}${CALLBACK_PATH}`);
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const codeChallenge = authorizeUrl.searchParams.get('code_challenge')!;
    const state = authorizeUrl.searchParams.get('state')!;
    capturedNonce = authorizeUrl.searchParams.get('nonce')!;

    const stateSetCookie = loginReq.getSetCookies()[0]!;
    expect(stateSetCookie).toContain(`${STATE_COOKIE_NAME}=`);
    expect(stateSetCookie).toContain('HttpOnly');
    expect(stateSetCookie).toContain('SameSite=Lax');
    expect(stateSetCookie).toContain('Secure');
    expect(stateSetCookie).not.toMatch(/;\s*Domain=/i);

    const stateCookiePair = extractCookiePair(loginReq.getSetCookies(), STATE_COOKIE_NAME)!;
    const rawStateToken = parseCookies(stateCookiePair)[STATE_COOKIE_NAME];
    const openedState = openToken<OidcStatePayload>(
      rawStateToken,
      'workbench-nb-oidc-state-v1',
      deriveSigningKey(config),
    )!;
    expect(openedState.origin).toBe(origin);
    expect(computePkceChallenge(openedState.codeVerifier)).toBe(codeChallenge);

    const crossOriginState = createMockContext({
      query: { code: 'auth-code-999', state },
      headers: { host: otherHost, cookie: stateCookiePair },
    });
    await actions.callback(crossOriginState.ctx, async () => {});
    expect(crossOriginState.ctx.status).toBe(400);
    expect(crossOriginState.ctx.body).toMatchObject({ error: { code: 'OIDC_STATE_INVALID' } });
    expect(capturedTokenRequests).toHaveLength(0);
    expect(actions.ticketStore.size()).toBe(0);

    // 2. Callback
    const cbReq = createMockContext({
      method: 'GET',
      query: { code: 'auth-code-999', state },
      headers: { ...headers, cookie: stateCookiePair },
      protocol,
    });
    await actions.callback(cbReq.ctx, async () => {});

    expect(cbReq.ctx.status).toBe(302);
    expect(capturedTokenRequests[0]?.get('code_verifier')).toBe(openedState.codeVerifier);
    expect(capturedTokenRequests[0]?.get('redirect_uri')).toBe(`${origin}${CALLBACK_PATH}`);

    const redirectLocation = new URL(cbReq.getRedirect()!);
    expect(redirectLocation.origin).toBe(origin);
    expect(redirectLocation.pathname).toBe('/signin');
    expect([...redirectLocation.searchParams]).toEqual([['oidc_ticket', '1'], ['redirect', returnTo]]);
    expect(hasOidcCompleteSignal(redirectLocation.search)).toBe(true);
    expect(computeCleanRedirectTarget(redirectLocation.pathname, redirectLocation.search)).toBe(returnTo);

    // Verify HttpOnly ticket cookie issued and state cookie cleared
    const cbCookies = cbReq.getSetCookies();
    const ticketCookieHeader = cbCookies.find((c) => c.startsWith(`${TICKET_COOKIE_NAME}=`))!;
    expect(ticketCookieHeader).toContain('HttpOnly');
    expect(ticketCookieHeader).toContain('SameSite=Lax');
    expect(ticketCookieHeader).toContain('Secure');
    expect(ticketCookieHeader).toContain('Max-Age=60');
    expect(ticketCookieHeader).not.toMatch(/;\s*Domain=/i);
    const clearedStateHeader = cbCookies.find((c) => c.startsWith(`${STATE_COOKIE_NAME}=`))!;
    expect(clearedStateHeader).toContain('Max-Age=0');

    // Verify user provisioned with deterministic username + default role rd_builder
    expect(users).toHaveLength(1);
    expect(users[0].username).toBe(deterministicOidcUsername('on_feishu_fixture'));
    expect(rolesUsers).toEqual([{ userId: users[0].id, roleName: 'rd_builder', default: true }]);

    const ticketCookiePair = extractCookiePair(cbCookies, TICKET_COOKIE_NAME)!;
    const crossOriginTicket = createMockContext({
      method: 'POST',
      headers: { host: otherHost, origin: otherOrigin, cookie: ticketCookiePair },
    });
    await actions.exchange(crossOriginTicket.ctx, async () => {});
    expect(crossOriginTicket.ctx.status).toBe(401);
    expect(crossOriginTicket.ctx.body).toMatchObject({ error: { code: 'OIDC_TICKET_REPLAYED' } });

    for (const badOrigin of [otherOrigin, `${origin}/path`, '', [origin, otherOrigin]]) {
      const mismatch = createMockContext({
        method: 'POST',
        headers: { ...headers, cookie: ticketCookiePair, origin: badOrigin },
        protocol,
      });
      await actions.exchange(mismatch.ctx, async () => {});
      expect(mismatch.ctx.status).toBe(403);
      expect(mismatch.ctx.body).toMatchObject({ error: { code: 'OIDC_ORIGIN_FORBIDDEN' } });
      expect(mismatch.getSetCookies()).toEqual([]);
    }
    expect(actions.ticketStore.size()).toBe(1);

    const exchanges = Array.from({ length: 2 }, () => createMockContext({
      method: 'POST', headers: { ...headers, cookie: ticketCookiePair, origin }, protocol,
    }));
    await Promise.all(exchanges.map(({ ctx }) => actions.exchange(ctx, async () => {})));
    expect(exchanges.map(({ ctx }) => ctx.status).sort()).toEqual([200, 401]);
    const ex1 = exchanges.find(({ ctx }) => ctx.status === 200)!;
    const ex2 = exchanges.find(({ ctx }) => ctx.status === 401)!;

    expect(ex1.ctx.status).toBe(200);
    expect(ex1.getHeader('cache-control')).toBe('no-store');
    expect(ex1.getSetCookies()[0]).toContain(`${TICKET_COOKIE_NAME}=;`);
    expect(ex1.getSetCookies()[0]).toContain('Max-Age=0');
    expect(ex1.ctx.body).toEqual({
      token: `nb.jwt.user-${users[0].id}`,
      user: {
        id: users[0].id,
        username: deterministicOidcUsername('on_feishu_fixture'),
        nickname: 'Test User',
        email: 'fixture@example.com',
      },
      authenticator: 'workbench-oidc',
    });

    expect((ex2.ctx.body as { error: { code: string } }).error.code).toBe('OIDC_TICKET_REPLAYED');
  });

  it.each([
    {},
    { host: 'untrusted.example.com' },
    { 'x-forwarded-host': 'app.example.com', 'x-forwarded-proto': 'https' },
    { host: 'untrusted.example.com', 'x-forwarded-host': 'app.example.com', 'x-forwarded-proto': 'https' },
    { host: 'app.example.com', 'x-forwarded-host': 'app.example.com, untrusted.example.com' },
    { host: 'app.example.com', 'x-forwarded-host': 'untrusted.example.com, app.example.com' },
    { host: 'app.example.com', 'x-forwarded-host': ', app.example.com' },
    { host: 'app.example.com', 'x-forwarded-host': ['app.example.com', 'app.example.com'] },
    { host: 'app.example.com, untrusted.example.com' },
    { host: 'app.example.com:8443' },
    { host: 'app.example.com.untrusted.example.com' },
    { host: ['app.example.com', 'untrusted.example.com'].join('@') },
    { host: 'app.example.com/', 'x-forwarded-proto': 'https' },
    { host: 'app.example.com', 'x-forwarded-proto': 'http' },
    { host: 'app.example.com', 'x-forwarded-proto': 'http, https' },
    { host: 'app.example.com', 'x-forwarded-proto': 'https, http' },
    { host: 'app.example.com', 'x-forwarded-proto': ['https', 'https'] },
  ])('rejects an unlisted request origin on every authentication endpoint (%j)', async (headers) => {
    const { app } = createMockApp();
    const fetchImpl = vi.fn<typeof fetch>();
    const actions = createWorkbenchOidcActions({ app, fetchImpl, getConfig: () => makeConfig() });
    for (const name of ['login', 'callback', 'exchange'] as const) {
      const request = createMockContext({
        method: name === 'exchange' ? 'POST' : 'GET', headers: { host: undefined, ...headers },
      });
      await actions[name](request.ctx, async () => {});
      expect(request.ctx.status).toBe(400);
      expect(request.ctx.body).toMatchObject({ error: { code: 'OIDC_ORIGIN_NOT_ALLOWED' } });
      expect(request.getRedirect()).toBeNull();
      expect(request.getSetCookies()).toEqual([]);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects an ambiguous raw Host even when Node presents a single parsed value', async () => {
    const { app } = createMockApp();
    const request = createMockContext();
    request.ctx.req = { headersDistinct: { host: ['app.example.com', 'untrusted.example.com'] } };
    const actions = createWorkbenchOidcActions({ app, getConfig: () => makeConfig() });
    await actions.login(request.ctx, async () => {});
    expect(request.ctx.status).toBe(400);
    expect(request.getSetCookies()).toEqual([]);
  });

  it('uses the external HTTPS scheme over an HTTP upstream only when the proxy preserves it', async () => {
    const { app } = createMockApp();
    const actions = createWorkbenchOidcActions({ app, getConfig: () => makeConfig({ allowedOrigins: [APP_BASE, PILOT_BASE] }) });
    for (const origin of [APP_BASE, PILOT_BASE]) {
      const host = new URL(origin).host;
      for (const forwardedHost of [{}, { 'x-forwarded-host': host }]) {
        const request = createMockContext({
          headers: { host, ...forwardedHost, 'x-forwarded-proto': 'https' }, protocol: 'http',
        });
        await actions.status(request.ctx, async () => {});
        expect(request.ctx.body).toMatchObject({ callbackUrl: `${origin}${CALLBACK_PATH}` });
        expect(request.getHeader('cache-control')).toBe('no-store');
      }
      for (const forwardedProto of [{}, { 'x-forwarded-proto': 'http' }]) {
        const request = createMockContext({ headers: { host, ...forwardedProto }, protocol: 'http' });
        await actions.login(request.ctx, async () => {});
        expect(request.ctx.status).toBe(400);
        expect(request.getSetCookies()).toEqual([]);
      }
    }
  });

  it('reports the allowed callback origin and falls back to the primary for other requests', async () => {
    const { app } = createMockApp();
    const config = makeConfig({ allowedOrigins: [APP_BASE, PILOT_BASE] });
    const actions = createWorkbenchOidcActions({ app, getConfig: () => config });
    for (const [host, expected] of [
      ['pilot.example.com', PILOT_BASE],
      ['untrusted.example.com', APP_BASE],
      [undefined, APP_BASE],
    ] as const) {
      const request = createMockContext({ headers: { host } });
      await actions.status(request.ctx, async () => {});
      expect(request.ctx.status).toBe(200);
      expect(request.ctx.body).toMatchObject({ callbackUrl: `${expected}${CALLBACK_PATH}`, allowedOriginsCount: 2 });
      expect(request.ctx.body).not.toHaveProperty('allowedOrigins');
      expect(request.ctx.body).not.toHaveProperty('clientSecret');
    }
  });

  it('rejects a legacy signed state without an issuing origin', async () => {
    const { app } = createMockApp();
    const config = makeConfig();
    const fetchImpl = vi.fn<typeof fetch>();
    const actions = createWorkbenchOidcActions({ app, getConfig: () => config, fetchImpl, now: () => baseNowMs });
    const legacy = sealToken(
      { state: 'old-state', nonce: 'old-nonce', codeVerifier: 'old-verifier',
        returnTo: '/workbench', expiresAt: baseNowMs + 60_000 },
      'workbench-nb-oidc-state-v1',
      deriveSigningKey(config),
    );
    for (const [name, status] of [[LEGACY_STATE_COOKIE_NAME, 401], [STATE_COOKIE_NAME, 400]] as const) {
      const request = createMockContext({
        query: { state: 'old-state', code: 'auth-code' },
        headers: { host: 'app.example.com', cookie: `${name}=${legacy}` },
      });
      await actions.callback(request.ctx, async () => {});
      expect(request.ctx.status).toBe(status);
      expect(request.ctx.body).toMatchObject({ error: { code: 'OIDC_STATE_INVALID' } });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects tampered state cookie, expired state cookie, and mismatched state param', async () => {
    let nowMs = baseNowMs;
    const config = makeConfig();
    const { app } = createMockApp();
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl: makeOidcFetch({
        latestNonce: () => 'n',
        claims: () => ({ sub: 'on_feishu_fixture' }),
      }),
      now: () => nowMs,
    });

    const loginReq = createMockContext({ method: 'GET' });
    await actions.login(loginReq.ctx, async () => {});
    const authorizeUrl = new URL(loginReq.getRedirect()!);
    const state = authorizeUrl.searchParams.get('state')!;
    const stateCookiePair = extractCookiePair(loginReq.getSetCookies(), STATE_COOKIE_NAME)!;

    // Tampered cookie signature
    const tampered = createMockContext({
      method: 'GET',
      query: { code: 'c1', state },
      headers: { cookie: `${stateCookiePair}tampered` },
    });
    await actions.callback(tampered.ctx, async () => {});
    expect(tampered.ctx.status).toBe(401);

    // Mismatched state param
    const wrongState = createMockContext({
      method: 'GET',
      query: { code: 'c1', state: 'wrong-state-value' },
      headers: { cookie: stateCookiePair },
    });
    await actions.callback(wrongState.ctx, async () => {});
    expect(wrongState.ctx.status).toBe(401);

    // Expired state cookie (> 10m)
    nowMs = baseNowMs + 10 * 60 * 1000 + 1;
    const expiredState = createMockContext({
      method: 'GET',
      query: { code: 'c1', state },
      headers: { cookie: stateCookiePair },
    });
    await actions.callback(expiredState.ctx, async () => {});
    expect(expiredState.ctx.status).toBe(401);
  });

  it('fails closed (403) when allowlist is empty or user is not allowlisted, and (503) when secret is missing', async () => {
    const { app } = createMockApp();

    // Missing client secret => 503
    const missingSecretActions = createWorkbenchOidcActions({
      app,
      getConfig: () => makeConfig({ clientSecret: '' }),
    });
    const r503 = createMockContext({ method: 'GET' });
    await missingSecretActions.login(r503.ctx, async () => {});
    expect(r503.ctx.status).toBe(503);

    // Empty allowlist => 403 on login
    const emptyAllowlistActions = createWorkbenchOidcActions({
      app,
      getConfig: () => makeConfig({ allowlistRaw: '' }),
    });
    const r403Login = createMockContext({ method: 'GET' });
    await emptyAllowlistActions.login(r403Login.ctx, async () => {});
    expect(r403Login.ctx.status).toBe(403);

    // Unverified email / non-allowlisted user => 403 on callback
    let capturedNonce = '';
    const config = makeConfig({ allowlistRaw: 'alice@example.com' });
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl: makeOidcFetch({
        latestNonce: () => capturedNonce,
        claims: () => ({
          sub: 'on_not_allowed',
          email: 'alice@example.com',
          email_verified: false,
        }),
      }),
      now: () => baseNowMs,
    });

    const loginReq = createMockContext({ method: 'GET' });
    await actions.login(loginReq.ctx, async () => {});
    const authUrl = new URL(loginReq.getRedirect()!);
    capturedNonce = authUrl.searchParams.get('nonce')!;
    const stateCookiePair = extractCookiePair(loginReq.getSetCookies(), STATE_COOKIE_NAME)!;

    const cbReq = createMockContext({
      method: 'GET',
      query: { code: 'c1', state: authUrl.searchParams.get('state')! },
      headers: { cookie: stateCookiePair },
    });
    await actions.callback(cbReq.ctx, async () => {});
    expect(cbReq.ctx.status).toBe(403);
    expect(cbReq.getRedirect()).toBeNull();
  });

  it('rejects expired ticket cookie, cross-origin exchange, and non-POST exchange', async () => {
    let nowMs = baseNowMs;
    const config = makeConfig();
    const { app } = createMockApp();
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      now: () => nowMs,
    });

    const { ticketId, expiresAt } = actions.ticketStore.issue(
      {
        token: 'nb.jwt.1',
        user: { id: 1, username: 'oidc_1', nickname: 'Test', email: null },
        origin: APP_BASE,
      },
      nowMs,
    );
    const sealed = sealToken(
      { ticketId, expiresAt },
      'workbench-nb-oidc-ticket-v1',
      deriveSigningKey(config),
    );

    // Wrong HTTP method -> 405
    const wrongMethod = createMockContext({
      method: 'GET',
      headers: { cookie: `${TICKET_COOKIE_NAME}=${sealed}` },
    });
    await actions.exchange(wrongMethod.ctx, async () => {});
    expect(wrongMethod.ctx.status).toBe(405);

    // Cross-origin -> 403
    const badOrigin = createMockContext({
      method: 'POST',
      headers: {
        cookie: `${TICKET_COOKIE_NAME}=${sealed}`,
        origin: 'https://evil.example',
      },
    });
    await actions.exchange(badOrigin.ctx, async () => {});
    expect(badOrigin.ctx.status).toBe(403);

    // Expired ticket (> 60s) -> 401
    nowMs = baseNowMs + 61_000;
    const expired = createMockContext({
      method: 'POST',
      headers: {
        cookie: `${TICKET_COOKIE_NAME}=${sealed}`,
        origin: APP_BASE,
      },
    });
    await actions.exchange(expired.ctx, async () => {});
    expect(expired.ctx.status).toBe(401);
  });

  it('refuses email-only linking to root/admin accounts (403)', async () => {
    const rootConfig = makeConfig({ allowlistRaw: 'admin@example.com' });
    const rootSetup = createMockApp({
      existingUsers: [{ id: 1, username: 'nocobase', nickname: 'Super Admin', email: 'admin@example.com' }],
      existingRolesUsers: [{ userId: 1, roleName: 'root', default: true }],
    });
    let capturedNonce = '';
    const rootActions = createWorkbenchOidcActions({
      app: rootSetup.app,
      getConfig: () => rootConfig,
      fetchImpl: makeOidcFetch({
        latestNonce: () => capturedNonce,
        claims: () => ({
          sub: 'on_attacker_or_new_feishu',
          name: 'Admin Feishu',
          email: 'admin@example.com',
          email_verified: true,
        }),
      }),
      now: () => baseNowMs,
    });

    const loginRoot = createMockContext({ method: 'GET' });
    await rootActions.login(loginRoot.ctx, async () => {});
    const authUrlRoot = new URL(loginRoot.getRedirect()!);
    capturedNonce = authUrlRoot.searchParams.get('nonce')!;
    const rootStateCookie = extractCookiePair(loginRoot.getSetCookies(), STATE_COOKIE_NAME)!;

    const cbRoot = createMockContext({
      method: 'GET',
      query: { code: 'c-root', state: authUrlRoot.searchParams.get('state')! },
      headers: { cookie: rootStateCookie },
    });
    await rootActions.callback(cbRoot.ctx, async () => {});
    expect(cbRoot.ctx.status).toBe(403);
    expect((cbRoot.ctx.body as { error: { code: string } }).error.code).toBe(
      'OIDC_ADMIN_EMAIL_LINK_FORBIDDEN',
    );
    expect(cbRoot.getRedirect()).toBeNull();
    expect(rootActions.ticketStore.size()).toBe(0);
  });

  async function loginWithVerifiedEmail(
    app: NocoBaseApplication,
    email: string,
    subject: string,
  ) {
    let capturedNonce = '';
    const config = makeConfig({ allowlistRaw: '', defaultRole: 'rd_viewer' });
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl: makeOidcFetch({
        latestNonce: () => capturedNonce,
        claims: () => ({
          sub: subject,
          name: '研发试用成员',
          email,
          email_verified: true,
        }),
      }),
      now: () => baseNowMs,
    });

    const login = createMockContext({ method: 'GET' });
    await actions.login(login.ctx, async () => {});
    expect(login.ctx.status).toBe(302);
    const authUrl = new URL(login.getRedirect()!);
    capturedNonce = authUrl.searchParams.get('nonce')!;
    const callback = createMockContext({
      query: { code: 'test-code', state: authUrl.searchParams.get('state')! },
      headers: { cookie: extractCookiePair(login.getSetCookies(), STATE_COOKIE_NAME)! },
    });
    await actions.callback(callback.ctx, async () => {});
    return { callback, actions };
  }

  it.each([
    { auditHistory: 'without an audit record', auditLogs: [] },
    {
      auditHistory: 'with a governance revocation',
      auditLogs: [{ event_type: 'role_revoked', target_user_id: 42 }],
    },
  ])('preserves local roles for an email-linked user $auditHistory', async ({ auditLogs }) => {
    const email = 'legacy.member@example.org';
    const memberRole = { userId: 42, roleName: 'member', default: true };
    const setup = createMockApp({
      existingUsers: [{ id: 42, username: 'local_member', nickname: '研发成员', email }],
      existingRolesUsers: [memberRole],
      allowlistRows: [
        { identifier_type: 'email', identifier_value: email, default_role: 'rd_builder', status: 'active' },
      ],
      auditLogs,
    });

    const { callback } = await loginWithVerifiedEmail(setup.app, email, 'test_legacy_subject');

    expect(callback.ctx.status).toBe(302);
    expect(setup.jwtSignMock).toHaveBeenCalledWith({ userId: 42 });
    expect(setup.users).toHaveLength(1);
    expect(setup.rolesUsers).toEqual([memberRole]);
    expect(setup.bindRole).not.toHaveBeenCalled();
    expect(setup.findGovernanceAudit).not.toHaveBeenCalled();
  });

  it('fails closed before any writes on a first login or retry without transactions', async () => {
    const email = 'new.member@example.org';
    const setup = createMockApp({
      autoAttachMemberOnCreate: true,
      allowlistRows: [
        { identifier_type: 'email', identifier_value: email, default_role: 'rd_builder', status: 'active' },
      ],
      signNewToken: () => 'policy.signed.token',
    });

    for (const sequelize of [undefined, {}]) {
      setup.app.db.sequelize = sequelize;
      const { callback, actions } = await loginWithVerifiedEmail(setup.app, email, 'test_new_subject');

      expect(callback.ctx.status).toBe(503);
      expect(callback.ctx.body).toMatchObject({ error: { code: 'OIDC_PROVISIONING_TRANSACTION_REQUIRED' } });
      expect(callback.getRedirect()).toBeNull();
      expect(actions.ticketStore.size()).toBe(0);
    }

    expect(setup.usersRepo.create).not.toHaveBeenCalled();
    expect(setup.bindRole).not.toHaveBeenCalled();
    expect(setup.users).toEqual([]);
    expect(setup.rolesUsers).toEqual([]);
    expect(setup.signNewTokenMock).not.toHaveBeenCalled();
    expect(setup.jwtSignMock).not.toHaveBeenCalled();
  });

  it('rolls back failed first role binding, allows retry, and preserves later downgrades', async () => {
    const email = 'new.member@example.org';
    const setup = createMockApp({
      autoAttachMemberOnCreate: true,
      allowlistRows: [
        { identifier_type: 'email', identifier_value: email, default_role: 'rd_builder', status: 'active' },
      ],
    });
    const { app, users, usersRepo, rolesUsers, bindRole, commitTransaction, jwtSignMock } = setup;

    bindRole.mockRejectedValueOnce(new Error('Transient role binding failure'));
    const first = await loginWithVerifiedEmail(app, email, 'test_new_subject');
    expect(first.callback.ctx.status).toBeGreaterThanOrEqual(400);
    expect(first.callback.getRedirect()).toBeNull();
    expect(first.actions.ticketStore.size()).toBe(0);
    expect(jwtSignMock).not.toHaveBeenCalled();
    expect(users).toEqual([]);
    expect(rolesUsers).toEqual([]);
    expect(usersRepo.create).toHaveBeenCalledOnce();
    expect(bindRole).toHaveBeenCalledOnce();
    expect(commitTransaction).not.toHaveBeenCalled();

    const retry = await loginWithVerifiedEmail(app, email, 'test_new_subject');
    expect(retry.callback.ctx.status).toBe(302);
    expect(retry.actions.ticketStore.size()).toBe(1);
    expect(users).toHaveLength(1);
    const userId = Number(users[0].id);
    expect(jwtSignMock).toHaveBeenCalledOnce();
    expect(jwtSignMock).toHaveBeenCalledWith({ userId });
    expect(rolesUsers.map((role) => role.roleName)).toEqual(['member', 'rd_builder']);
    expect(usersRepo.create).toHaveBeenCalledTimes(2);
    expect(bindRole).toHaveBeenCalledTimes(2);
    for (const [index, [options]] of usersRepo.create.mock.calls.entries()) {
      expect(options.transaction).toBeDefined();
      expect(bindRole.mock.calls[index][0].transaction).toBe(options.transaction);
    }
    expect(commitTransaction).toHaveBeenCalledOnce();
    expect(commitTransaction.mock.invocationCallOrder[0]).toBeLessThan(
      jwtSignMock.mock.invocationCallOrder[0],
    );

    const downgraded = { userId, roleName: 'member', default: true };
    rolesUsers.splice(0, rolesUsers.length, downgraded);
    delete app.db.sequelize;
    const relogin = await loginWithVerifiedEmail(app, email, 'test_new_subject');
    expect(relogin.callback.ctx.status).toBe(302);
    expect(rolesUsers).toEqual([downgraded]);
    expect(bindRole).toHaveBeenCalledTimes(2);
  });

  it('fails new account provisioning when the configured default role is absent', async () => {
    const email = 'new.member@example.org';
    const setup = createMockApp({
      existingRoles: ['member'],
      allowlistRows: [
        { identifier_type: 'email', identifier_value: email, default_role: 'rd_builder', status: 'active' },
      ],
    });

    const { callback, actions } = await loginWithVerifiedEmail(setup.app, email, 'test_new_subject');

    expect(callback.ctx.status).toBe(503);
    expect(callback.ctx.body).toMatchObject({ error: { code: 'OIDC_DEFAULT_ROLE_UNAVAILABLE' } });
    expect(actions.ticketStore.size()).toBe(0);
    expect(setup.jwtSignMock).not.toHaveBeenCalled();
    expect(setup.users).toEqual([]);
  });

  it('mints JWT via BaseAuth signNewToken when available and attaches rd_builder even after member auto-bind', async () => {
    const config = makeConfig({ allowlistRaw: 'on_new_builder' });
    const setup = createMockApp({
      autoAttachMemberOnCreate: true,
      signNewToken: (uid) => `policy.signed.token.${uid}`,
    });
    let capturedNonce = '';
    const actions = createWorkbenchOidcActions({
      app: setup.app,
      getConfig: () => config,
      fetchImpl: makeOidcFetch({
        latestNonce: () => capturedNonce,
        claims: () => ({
          sub: 'on_new_builder',
          name: '新研发成员',
          email: 'builder@example.com',
          email_verified: true,
        }),
      }),
      now: () => baseNowMs,
    });

    const loginReq = createMockContext({ method: 'GET' });
    await actions.login(loginReq.ctx, async () => {});
    const authUrl = new URL(loginReq.getRedirect()!);
    capturedNonce = authUrl.searchParams.get('nonce')!;
    const stateCookie = extractCookiePair(loginReq.getSetCookies(), STATE_COOKIE_NAME)!;

    const cbReq = createMockContext({
      method: 'GET',
      query: { code: 'c-builder', state: authUrl.searchParams.get('state')! },
      headers: { cookie: stateCookie },
    });
    await actions.callback(cbReq.ctx, async () => {});
    expect(cbReq.ctx.status).toBe(302);

    // BaseAuth.signNewToken was used instead of raw authManager.jwt.sign
    expect(setup.signNewTokenMock).toHaveBeenCalledTimes(1);
    expect(setup.signNewTokenMock).toHaveBeenCalledWith(setup.users[0].id);
    expect(setup.jwtSignMock).not.toHaveBeenCalled();

    // rd_builder was attached even though NocoBase auto-attached 'member' during user create
    expect(setup.rolesUsers).toEqual([
      { userId: setup.users[0].id, roleName: 'member', default: true },
      { userId: setup.users[0].id, roleName: 'rd_builder', default: true },
    ]);

    // Exchange returns the policy-signed token
    const ticketCookie = extractCookiePair(cbReq.getSetCookies(), TICKET_COOKIE_NAME)!;
    const exReq = createMockContext({
      method: 'POST',
      headers: { cookie: ticketCookie, origin: APP_BASE },
    });
    await actions.exchange(exReq.ctx, async () => {});
    expect(exReq.ctx.status).toBe(200);
    expect((exReq.ctx.body as { token: string }).token).toBe(`policy.signed.token.${setup.users[0].id}`);
  });

  it('prevents open redirects via malicious returnTo and never leaks secrets or allowlist in status', async () => {
    const config = makeConfig({
      clientSecret: 'test-secret-value-never-expose',
      allowlistRaw: 'on_secret_union_id,alice@example.com',
    });
    const { app } = createMockApp();
    const actions = createWorkbenchOidcActions({
      app,
      getConfig: () => config,
      fetchImpl: makeOidcFetch({
        latestNonce: () => 'n',
        claims: () => ({ sub: 'on_secret_union_id' }),
      }),
      now: () => baseNowMs,
    });

    // Open redirect attempts must fall back to /rd-workbench
    for (const badReturnTo of ['https://evil.example/phish', '//evil.example', '/\\evil']) {
      const loginReq = createMockContext({ method: 'GET', query: { returnTo: badReturnTo } });
      await actions.login(loginReq.ctx, async () => {});
      expect(loginReq.ctx.status).toBe(302);
      const stateCookiePair = extractCookiePair(loginReq.getSetCookies(), STATE_COOKIE_NAME)!;
      const rawStateToken = parseCookies(stateCookiePair)[STATE_COOKIE_NAME];
      const opened = openToken<OidcStatePayload>(
        rawStateToken,
        'workbench-nb-oidc-state-v1',
        deriveSigningKey(config),
      )!;
      expect(opened.returnTo).toBe('/rd-workbench');
    }

    // Status action exposes readiness booleans only — zero secret or allowlist values
    const statusReq = createMockContext({ method: 'GET' });
    await actions.status(statusReq.ctx, async () => {});
    expect(statusReq.ctx.status).toBe(200);
    const serialized = JSON.stringify(statusReq.ctx.body);
    expect(serialized).not.toContain('test-secret-value-never-expose');
    expect(serialized).not.toContain('on_secret_union_id');
    expect(serialized).not.toContain('alice@example.com');
    expect(statusReq.ctx.body).toEqual(
      expect.objectContaining({
        authenticatorName: 'workbench-oidc',
        configured: true,
        allowlistConfigured: true,
        callbackUrl: `${APP_BASE}${CALLBACK_PATH}`,
      }),
    );
  });
});
