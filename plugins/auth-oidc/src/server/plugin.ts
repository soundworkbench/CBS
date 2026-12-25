import {
  Plugin,
  type ActionContext,
  type ActionHandler,
  type NocoBaseApplication,
  type NocoBaseDatabase,
  type NocoBaseLogger,
} from '@nocobase/server';
import { WorkbenchOidcAuth } from './auth-type';
import {
  deriveSigningKey,
  getCallbackUrl,
  getRequestHeader,
  isHttpsOrigin,
  isOidcConfigured,
  loadOidcConfig,
  resolveRequestOrigin,
  safeReturnPath,
  type OidcPluginConfig,
} from './config';
import {
  AUTH_TYPE,
  DISPLAY_NAME,
  SIGN_IN_LABEL,
  EXCHANGE_PATH,
  LOGIN_PATH,
  RESOURCE_NAME,
  STATE_COOKIE_NAME,
  STATE_COOKIE_PURPOSE,
  STATE_TTL_SECONDS,
  STATUS_PATH,
  TICKET_COOKIE_NAME,
  TICKET_COOKIE_PURPOSE,
  TICKET_TTL_SECONDS,
} from './constants';
import {
  buildCookieHeader,
  computePkceChallenge,
  countAllowlistEntries,
  exchangeAuthorizationCode,
  fetchOidcDiscovery,
  openToken,
  parseCookies,
  randomUrlSafe,
  safeStringEqual,
  sealToken,
  verifyIdToken,
  type OidcStatePayload,
  type OidcTicketCookiePayload,
} from './oidc';
import {
  DynamicAllowlistReadError,
  countActiveDynamicEntries,
  evaluateCombinedAllowlist,
  loadDynamicAllowlistEntries,
} from './dynamic-allowlist';
import { OneTimeTicketStore } from './ticket-store';
import { OidcProvisionError, provisionAndSignNocoBaseUser } from './user-provisioning';

export interface WorkbenchOidcActionDeps {
  app: NocoBaseApplication;
  getConfig?: () => OidcPluginConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
  ticketStore?: OneTimeTicketStore;
  logger?: NocoBaseLogger;
}

function getRequestMethod(ctx: ActionContext): string {
  return (ctx.request?.method || ctx.method || 'GET').toUpperCase();
}

function getQueryParam(ctx: ActionContext, name: string): string | undefined {
  const query = ctx.request?.query || ctx.query || {};
  const raw = query[name];
  if (Array.isArray(raw)) return raw[0];
  if (typeof raw === 'string') return raw;
  const actionParam = ctx.action?.params?.[name];
  return typeof actionParam === 'string' ? actionParam : undefined;
}

function setCookies(ctx: ActionContext, cookies: string | string[]): void {
  const list = Array.isArray(cookies) ? cookies : [cookies];
  ctx.set('Set-Cookie', list.length === 1 ? list[0] : list);
}

function setError(
  ctx: ActionContext,
  status: number,
  code: string,
  message: string,
): void {
  ctx.withoutDataWrapping = true;
  ctx.status = status;
  ctx.body = {
    error: {
      code,
      message,
    },
  };
}

function cookieSettings(name: string, origin: string, config: OidcPluginConfig) {
  const https = isHttpsOrigin(origin);
  return {
    name: https ? '__Host-' + name : name,
    secure: https || isHttpsOrigin(config.appBaseUrl) || config.nodeEnv === 'production',
  };
}

export function createWorkbenchOidcActions(deps: WorkbenchOidcActionDeps): {
  login: ActionHandler;
  callback: ActionHandler;
  exchange: ActionHandler;
  status: ActionHandler;
  ticketStore: OneTimeTicketStore;
} {
  const getConfig = deps.getConfig ?? (() => loadOidcConfig());
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const ticketStore = deps.ticketStore ?? new OneTimeTicketStore();
  const logger = deps.logger ?? deps.app.logger;

  const login: ActionHandler = async (ctx, next) => {
    const config = getConfig();
    ctx.set('Cache-Control', 'no-store');
    const requestOrigin = resolveRequestOrigin(ctx, config);
    if (requestOrigin === null) {
      setError(ctx, 400, 'OIDC_ORIGIN_NOT_ALLOWED', '当前请求来源未开通统一认证');
      await next();
      return;
    }
    if (!isOidcConfigured(config)) {
      setError(
        ctx,
        503,
        'OIDC_NOT_CONFIGURED',
        '飞书统一认证环境变量尚未完整配置（缺少 NOCOBASE_OIDC_CLIENT_SECRET 等必需配置）',
      );
      await next();
      return;
    }

    let dynamicAllowlist;
    try {
      dynamicAllowlist = await loadDynamicAllowlistEntries(deps.app.db, logger, config.allowlistTable);
    } catch (err) {
      if (err instanceof DynamicAllowlistReadError) {
        setError(ctx, err.status, err.code, err.message);
        await next();
        return;
      }
      throw err;
    }
    const totalActiveAllowlistCount =
      countAllowlistEntries(config.allowlistRaw) +
      countActiveDynamicEntries(dynamicAllowlist.entries);

    if (totalActiveAllowlistCount === 0) {
      setError(
        ctx,
        403,
        'ALLOWLIST_EMPTY',
        'NOCOBASE_OIDC_ALLOWLIST 未配置且无有效动态白名单条目，系统已默认拒绝登录。',
      );
      await next();
      return;
    }

    try {
      const nowMs = now();
      const discovery = await fetchOidcDiscovery(config.authBaseUrl, fetchImpl, nowMs);
      const signingKey = deriveSigningKey(config);

      const state = randomUrlSafe(24);
      const nonce = randomUrlSafe(24);
      const codeVerifier = randomUrlSafe(32);
      const codeChallenge = computePkceChallenge(codeVerifier);
      const returnTo = safeReturnPath(getQueryParam(ctx, 'returnTo'), config.defaultReturnTo);

      const stateCookieValue = sealToken(
        {
          state,
          origin: requestOrigin,
          nonce,
          codeVerifier,
          returnTo,
          expiresAt: nowMs + STATE_TTL_SECONDS * 1000,
        } satisfies OidcStatePayload,
        STATE_COOKIE_PURPOSE,
        signingKey,
      );

      const callbackUrl = getCallbackUrl(config, requestOrigin);
      const authorizeUrl = new URL(discovery.authorization_endpoint);
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('client_id', config.clientId);
      authorizeUrl.searchParams.set('redirect_uri', callbackUrl);
      authorizeUrl.searchParams.set('scope', 'openid email profile');
      authorizeUrl.searchParams.set('state', state);
      authorizeUrl.searchParams.set('nonce', nonce);
      authorizeUrl.searchParams.set('code_challenge', codeChallenge);
      authorizeUrl.searchParams.set('code_challenge_method', 'S256');

      const stateCookie = cookieSettings(STATE_COOKIE_NAME, requestOrigin, config);
      setCookies(
        ctx,
        buildCookieHeader(stateCookie.name, stateCookieValue, STATE_TTL_SECONDS, stateCookie.secure),
      );
      ctx.withoutDataWrapping = true;
      ctx.status = 302;
      ctx.redirect(authorizeUrl.toString());
    } catch (err) {
      logger?.error?.('[workbench-oidc] login initiation failed', err);
      setError(ctx, 502, 'OIDC_DISCOVERY_ERROR', '无法连接统一认证服务，请稍后重试');
    }
    await next();
  };

  const callback: ActionHandler = async (ctx, next) => {
    const config = getConfig();
    ctx.set('Cache-Control', 'no-store');
    const requestOrigin = resolveRequestOrigin(ctx, config);
    if (requestOrigin === null) {
      setError(ctx, 400, 'OIDC_ORIGIN_NOT_ALLOWED', '当前请求来源未开通统一认证');
      await next();
      return;
    }
    const stateCookie = cookieSettings(STATE_COOKIE_NAME, requestOrigin, config);
    const ticketCookie = cookieSettings(TICKET_COOKIE_NAME, requestOrigin, config);
    const clearStateCookie = buildCookieHeader(stateCookie.name, '', 0, stateCookie.secure);
    const clearTicketCookie = buildCookieHeader(ticketCookie.name, '', 0, ticketCookie.secure);

    if (!isOidcConfigured(config)) {
      setCookies(ctx, [clearStateCookie, clearTicketCookie]);
      setError(ctx, 503, 'OIDC_NOT_CONFIGURED', '飞书统一认证环境变量尚未完整配置');
      await next();
      return;
    }

    const oidcError = getQueryParam(ctx, 'error');
    const nowMs = now();
    const stateParam = getQueryParam(ctx, 'state');
    const codeParam = getQueryParam(ctx, 'code');
    const cookies = parseCookies(getRequestHeader(ctx, 'cookie'));
    const signingKey = deriveSigningKey(config);
    const savedState = openToken<OidcStatePayload>(
      cookies[stateCookie.name],
      STATE_COOKIE_PURPOSE,
      signingKey,
    );

    if (
      !savedState ||
      typeof savedState.expiresAt !== 'number' ||
      savedState.expiresAt <= nowMs ||
      !stateParam ||
      !safeStringEqual(stateParam, savedState.state)
    ) {
      setCookies(ctx, [clearStateCookie, clearTicketCookie]);
      setError(ctx, 401, 'OIDC_STATE_INVALID', '登录状态已失效或校验失败，请重新发起登录');
      await next();
      return;
    }

    if (savedState.origin !== requestOrigin) {
      setCookies(ctx, [clearStateCookie, clearTicketCookie]);
      setError(ctx, 400, 'OIDC_STATE_INVALID', '登录来源校验失败，请重新发起登录');
      await next();
      return;
    }

    if (oidcError || !codeParam) {
      setCookies(ctx, [clearStateCookie, clearTicketCookie]);
      if (oidcError) {
        const safeErrCode = oidcError.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'oidc_error';
        const redirectTarget = new URL('/signin', `${requestOrigin}/`);
        redirectTarget.searchParams.set('oidc_error', safeErrCode);
        ctx.withoutDataWrapping = true;
        ctx.status = 302;
        ctx.redirect(redirectTarget.toString());
      } else {
        setError(ctx, 401, 'OIDC_STATE_INVALID', '登录状态已失效或校验失败，请重新发起登录');
      }
      await next();
      return;
    }

    try {
      const discovery = await fetchOidcDiscovery(config.authBaseUrl, fetchImpl, nowMs);
      const callbackUrl = getCallbackUrl(config, requestOrigin);
      const { idToken } = await exchangeAuthorizationCode({
        tokenEndpoint: discovery.token_endpoint,
        code: codeParam,
        redirectUri: callbackUrl,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        codeVerifier: savedState.codeVerifier,
        fetchImpl,
      });

      const verified = await verifyIdToken(idToken, {
        expectedIssuer: discovery.issuer,
        expectedAudience: config.clientId,
        expectedNonce: savedState.nonce,
        jwksUri: discovery.jwks_uri,
        fetchImpl,
        nowMs,
      });

      const dynamicAllowlist = await loadDynamicAllowlistEntries(deps.app.db, logger, config.allowlistTable);
      const allowCheck = evaluateCombinedAllowlist(
        verified,
        config.allowlistRaw,
        dynamicAllowlist.entries,
      );
      if (!allowCheck.allowed) {
        if (allowCheck.code === 'OIDC_DEFAULT_ROLE_INVALID') {
          logger?.error?.('[workbench-oidc] OIDC_DEFAULT_ROLE_INVALID: unsafe allowlist default_role blocked sign-in');
        }
        setCookies(ctx, [clearStateCookie, clearTicketCookie]);
        setError(
          ctx,
          403,
          allowCheck.code || 'OIDC_ACCESS_DENIED',
          allowCheck.reason || '当前账号暂未开通访问权限，请联系管理员加入白名单。',
        );
        await next();
        return;
      }

      const effectiveDefaultRole = allowCheck.defaultRole ?? config.defaultRole;
      const { token, user } = await provisionAndSignNocoBaseUser(
        {
          db: deps.app.db,
          authManager: deps.app.authManager,
          ctx,
          logger,
        },
        verified,
        effectiveDefaultRole,
      );

      const { ticketId, expiresAt } = ticketStore.issue({ token, user, origin: requestOrigin }, nowMs);
      const sealedTicket = sealToken(
        { ticketId, expiresAt } satisfies OidcTicketCookiePayload,
        TICKET_COOKIE_PURPOSE,
        signingKey,
      );

      setCookies(ctx, [
        clearStateCookie,
        buildCookieHeader(ticketCookie.name, sealedTicket, TICKET_TTL_SECONDS, ticketCookie.secure),
      ]);

      // The URL signals completion. The redeemable ticket stays in the HttpOnly cookie.
      const destination = new URL('/signin', `${requestOrigin}/`);
      destination.searchParams.set('oidc_ticket', '1');
      destination.searchParams.set('redirect', safeReturnPath(savedState.returnTo, config.defaultReturnTo));

      ctx.withoutDataWrapping = true;
      ctx.status = 302;
      ctx.redirect(destination.toString());
    } catch (err) {
      setCookies(ctx, [clearStateCookie, clearTicketCookie]);
      if (err instanceof DynamicAllowlistReadError) {
        logger?.error?.('[workbench-oidc] callback blocked due to allowlist DB error:', err.code);
        setError(ctx, err.status, err.code, err.message);
      } else if (err instanceof OidcProvisionError) {
        logger?.warn?.('[workbench-oidc] callback provisioning blocked:', err.code);
        setError(ctx, err.status, err.code, err.message);
      } else {
        logger?.error?.('[workbench-oidc] callback verification failed', err);
        setError(ctx, 401, 'OIDC_VERIFY_FAILED', '身份令牌签名或声明校验失败，请重新登录');
      }
    }
    await next();
  };

  const exchange: ActionHandler = async (ctx, next) => {
    const config = getConfig();
    ctx.set('Cache-Control', 'no-store');
    const requestOrigin = resolveRequestOrigin(ctx, config);
    if (requestOrigin === null) {
      setError(ctx, 400, 'OIDC_ORIGIN_NOT_ALLOWED', '当前请求来源未开通统一认证');
      await next();
      return;
    }
    const ticketCookie = cookieSettings(TICKET_COOKIE_NAME, requestOrigin, config);
    const clearTicketCookie = buildCookieHeader(ticketCookie.name, '', 0, ticketCookie.secure);

    if (getRequestMethod(ctx) !== 'POST') {
      setError(ctx, 405, 'METHOD_NOT_ALLOWED', '仅支持 POST 请求换取登录凭证');
      await next();
      return;
    }

    if (!isOidcConfigured(config)) {
      setCookies(ctx, clearTicketCookie);
      setError(ctx, 503, 'OIDC_NOT_CONFIGURED', '飞书统一认证环境变量尚未完整配置');
      await next();
      return;
    }

    const originHeader = getRequestHeader(ctx, 'origin');
    if (originHeader !== undefined && originHeader !== requestOrigin) {
      setError(ctx, 403, 'OIDC_ORIGIN_FORBIDDEN', '非法跨站请求来源');
      await next();
      return;
    }

    // Always clear the one-time ticket cookie on exchange attempt
    setCookies(ctx, clearTicketCookie);

    const nowMs = now();
    const cookies = parseCookies(getRequestHeader(ctx, 'cookie'));
    const signingKey = deriveSigningKey(config);
    const ticketPayload = openToken<OidcTicketCookiePayload>(
      cookies[ticketCookie.name],
      TICKET_COOKIE_PURPOSE,
      signingKey,
    );

    if (
      !ticketPayload ||
      typeof ticketPayload.expiresAt !== 'number' ||
      ticketPayload.expiresAt <= nowMs
    ) {
      setError(ctx, 401, 'OIDC_TICKET_INVALID', '登录票据无效或已过期，请重新登录');
      await next();
      return;
    }

    const consumed = ticketStore.consume(ticketPayload.ticketId, requestOrigin, nowMs);
    if (!consumed) {
      setError(ctx, 401, 'OIDC_TICKET_REPLAYED', '登录票据已使用或已失效，请重新登录');
      await next();
      return;
    }

    ctx.status = 200;
    ctx.body = {
      token: consumed.token,
      user: consumed.user,
      authenticator: AUTH_TYPE,
    };
    await next();
  };

  const status: ActionHandler = async (ctx, next) => {
    const config = getConfig();
    ctx.set('Cache-Control', 'no-store');
    const effectiveOrigin = resolveRequestOrigin(ctx, config) ?? config.appBaseUrl;
    const configured = isOidcConfigured(config);
    let allowlistConfigured = false;
    let dynamicAllowlistAvailable = false;
    let dynamicAllowlistError = false;
    try {
      const dynamicAllowlist = await loadDynamicAllowlistEntries(deps.app.db, logger, config.allowlistTable);
      dynamicAllowlistAvailable = dynamicAllowlist.available;
      allowlistConfigured =
        countAllowlistEntries(config.allowlistRaw) +
          countActiveDynamicEntries(dynamicAllowlist.entries) >
        0;
    } catch (err) {
      if (err instanceof DynamicAllowlistReadError) {
        dynamicAllowlistError = true;
        allowlistConfigured = false;
      } else {
        throw err;
      }
    }
    ctx.status = 200;
    ctx.body = {
      authenticatorName: AUTH_TYPE,
      configured,
      allowlistConfigured,
      dynamicAllowlistAvailable,
      ...(dynamicAllowlistError ? { dynamicAllowlistError: true } : {}),
      loginPath: LOGIN_PATH,
      callbackUrl: getCallbackUrl(config, effectiveOrigin),
      allowedOriginsCount: config.allowedOrigins.length,
      exchangePath: EXCHANGE_PATH,
      statusPath: STATUS_PATH,
    };
    await next();
  };

  return { login, callback, exchange, status, ticketStore };
}

export async function ensureDefaultOidcAuthenticator(
  db: NocoBaseDatabase,
  logger?: NocoBaseLogger,
): Promise<{ created: boolean; skipped?: string }> {
  const repo = db.getRepository('authenticators');
  if (!repo) {
    return { created: false, skipped: 'AUTHENTICATORS_REPO_UNAVAILABLE' };
  }

  const existing = await repo.findOne({
    filter: { name: AUTH_TYPE },
  });
  if (existing) {
    return { created: false };
  }

  await repo.create({
    values: {
      name: AUTH_TYPE,
      authType: AUTH_TYPE,
      title: SIGN_IN_LABEL,
      description: DISPLAY_NAME,
      enabled: true,
      options: {
        public: {
          loginPath: LOGIN_PATH,
          buttonTitle: SIGN_IN_LABEL,
        },
      },
    },
  });

  logger?.info?.(`[workbench-oidc] Created default "${AUTH_TYPE}" authenticator record`);
  return { created: true };
}

export class PluginAuthOidcServer extends Plugin {
  public readonly ticketStore = new OneTimeTicketStore();

  async load(): Promise<void> {
    this.app.authManager.registerTypes(AUTH_TYPE, {
      auth: WorkbenchOidcAuth,
      title: DISPLAY_NAME,
    });

    const actions = createWorkbenchOidcActions({
      app: this.app,
      ticketStore: this.ticketStore,
      logger: this.log ?? this.app.logger,
    });

    this.app.resourcer.define({
      name: RESOURCE_NAME,
      actions: {
        login: actions.login,
        callback: actions.callback,
        exchange: actions.exchange,
        status: actions.status,
      },
    });

    this.app.acl.allow(RESOURCE_NAME, ['login', 'callback', 'exchange', 'status'], 'public');

    // Also ensure default authenticator idempotently after app start
    if (typeof this.app.on === 'function') {
      this.app.on('afterStart', async () => {
        try {
          await ensureDefaultOidcAuthenticator(this.db, this.log ?? this.app.logger);
        } catch (err) {
          (this.log ?? this.app.logger)?.warn?.(
            '[workbench-oidc] ensureDefaultOidcAuthenticator on afterStart skipped:',
            err,
          );
        }
      });
    }
  }

  async afterEnable(): Promise<void> {
    try {
      await ensureDefaultOidcAuthenticator(this.db, this.log ?? this.app.logger);
    } catch (err) {
      (this.log ?? this.app.logger)?.warn?.(
        '[workbench-oidc] ensureDefaultOidcAuthenticator on afterEnable failed:',
        err,
      );
    }
  }
}

export default PluginAuthOidcServer;
