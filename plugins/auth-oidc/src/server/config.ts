import { hkdfSync } from 'node:crypto';
import type { ActionContext } from '@nocobase/server';
import { localReturnUrl, relativeReturnUrl } from '../return-url';
import {
  CALLBACK_PATH,
  DEFAULT_ALLOWED_ORIGINS,
  DEFAULT_ALLOWLIST_TABLE,
  SIGNING_NAMESPACE,
  DEFAULT_APP_BASE_URL,
  DEFAULT_AUTH_BASE_URL,
  DEFAULT_CLIENT_ID,
  DEFAULT_RETURN_TO,
  DEFAULT_ROLE,
} from './constants';

export interface OidcPluginConfig {
  clientId: string;
  clientSecret: string;
  authBaseUrl: string;
  appBaseUrl: string;
  allowedOrigins: string[];
  allowlistRaw: string;
  allowlistTable?: string;
  defaultRole: string;
  defaultReturnTo: string;
  appKey: string;
  nodeEnv: string;
}

function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function parseOrigin(value: string): string | null {
  if (!/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d+)?\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname.startsWith('[') &&
        (url.hostname.length > 253 || !url.hostname.split('.').every(
          (label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
        ))) return null;
    const authority = value.replace(/\/$/, '').toLowerCase();
    const defaultPort = url.protocol === 'https:' ? ':443' : ':80';
    if (authority !== url.origin && authority !== url.origin + defaultPort) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function loadOidcConfig(env: NodeJS.ProcessEnv = process.env): OidcPluginConfig {
  const appBaseUrl = parseOrigin((env.NOCOBASE_OIDC_APP_BASE_URL || DEFAULT_APP_BASE_URL).trim()) ?? '';
  const originValues = [
    appBaseUrl,
    ...DEFAULT_ALLOWED_ORIGINS,
    ...(env.NOCOBASE_OIDC_ALLOWED_ORIGINS ?? '').split(','),
  ];
  const allowedOrigins = new Set<string>();
  for (const value of originValues) {
    const origin = parseOrigin(value.trim());
    if (origin) allowedOrigins.add(origin);
  }
  return {
    clientId: (env.NOCOBASE_OIDC_CLIENT_ID || DEFAULT_CLIENT_ID).trim() || DEFAULT_CLIENT_ID,
    clientSecret: (env.NOCOBASE_OIDC_CLIENT_SECRET || '').trim(),
    authBaseUrl: stripTrailingSlashes(env.NOCOBASE_OIDC_AUTH_BASE_URL || DEFAULT_AUTH_BASE_URL),
    appBaseUrl,
    allowedOrigins: [...allowedOrigins],
    allowlistTable: env.NOCOBASE_OIDC_ALLOWLIST_TABLE ?? DEFAULT_ALLOWLIST_TABLE,
    allowlistRaw: (env.NOCOBASE_OIDC_ALLOWLIST || '').trim(),
    defaultRole: (env.NOCOBASE_OIDC_DEFAULT_ROLE || DEFAULT_ROLE).trim() || DEFAULT_ROLE,
    defaultReturnTo: safeReturnPath(env.NOCOBASE_OIDC_RETURN_TO) || DEFAULT_RETURN_TO,
    appKey: (env.APP_KEY || '').trim(),
    nodeEnv: (env.NODE_ENV || 'production').trim(),
  };
}

export function isOidcConfigured(config: OidcPluginConfig): boolean {
  return Boolean(
    config.clientId &&
      config.clientSecret &&
      config.authBaseUrl &&
      config.appBaseUrl,
  );
}

/**
 * Derives a 32-byte cookie-signing key via HKDF-SHA256 from NOCOBASE_OIDC_CLIENT_SECRET
 * (optionally mixed with NocoBase's APP_KEY). Fails closed when clientSecret is missing.
 */
export function deriveSigningKey(config: OidcPluginConfig): Buffer {
  if (!config.clientSecret) {
    throw new Error('OIDC_CLIENT_SECRET_MISSING');
  }
  const ikm = config.appKey
    ? `${config.clientSecret}:${config.appKey}`
    : config.clientSecret;
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(ikm, 'utf8'),
      Buffer.from(SIGNING_NAMESPACE + '-nocobase-oidc-v1', 'utf8'),
      Buffer.from('cookie-hmac-key', 'utf8'),
      32,
    ),
  );
}

export function isHttpsOrigin(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function getRequestHeader(ctx: ActionContext, name: string): string | string[] | undefined {
  const fields = ctx.req?.headersDistinct?.[name];
  if (fields) return fields.length === 1 ? fields[0] : fields;
  for (const headers of [ctx.request?.headers, ctx.headers]) {
    for (const [key, value] of Object.entries(headers ?? {})) {
      if (key.toLowerCase() === name && value !== undefined) return value;
    }
  }
  return ctx.get?.(name) || undefined;
}

export function resolveRequestOrigin(ctx: ActionContext, config: OidcPluginConfig): string | null {
  const host = getRequestHeader(ctx, 'host');
  if (typeof host !== 'string') return null;
  const forwardedHost = getRequestHeader(ctx, 'x-forwarded-host');
  if (forwardedHost !== undefined && forwardedHost !== host) return null;

  const forwardedProto = getRequestHeader(ctx, 'x-forwarded-proto');
  const protocol = forwardedProto ?? (ctx.request?.secure ? 'https' : ctx.request?.protocol);
  if (protocol !== 'http' && protocol !== 'https') return null;
  const origin = `${protocol}://${host}`;
  return config.allowedOrigins.includes(origin) ? origin : null;
}

export function getCallbackUrl(config: OidcPluginConfig, origin = config.appBaseUrl): string {
  return origin ? `${origin}${CALLBACK_PATH}` : '';
}

export function safeReturnPath(path: string | undefined, fallback = DEFAULT_RETURN_TO): string {
  const url = localReturnUrl(path);
  return url ? relativeReturnUrl(url) : fallback;
}
