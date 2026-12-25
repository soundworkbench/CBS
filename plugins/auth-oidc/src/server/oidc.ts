import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
  type JsonWebKey,
} from 'node:crypto';
import { DISCOVERY_CACHE_TTL_MS, OIDC_HTTP_TIMEOUT_MS } from './constants';

export type JwkKey = JsonWebKey & {
  kid?: string;
  use?: string;
  alg?: string;
};

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

export interface OidcStatePayload {
  state: string;
  origin: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  expiresAt: number;
}

export interface OidcTicketCookiePayload {
  ticketId: string;
  expiresAt: number;
}

export interface VerifiedIdTokenUser {
  sub: string;
  unionId: string;
  /** A subject fallback is valid for account lookup only, never for notification delivery. */
  unionIdFromSub?: true;
  name: string;
  email: string | null;
  emailVerified: boolean;
  picture: string | null;
  openId?: string | null;
  employeeNo?: string | null;
  department?: string | null;
  departments?: string[];
}

export interface AllowlistEvaluation {
  allowed: boolean;
  matchedBy?: 'union_id' | 'verified_email';
  code?: 'ALLOWLIST_EMPTY' | 'NOT_ALLOWLISTED' | 'EMAIL_UNVERIFIED' | 'OIDC_ALLOWLIST_DISABLED'
    | 'OIDC_DEFAULT_ROLE_INVALID';
  reason?: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const discoveryCache = new Map<string, CacheEntry<OidcDiscoveryDocument>>();
const jwksCache = new Map<string, CacheEntry<JwkKey[]>>();

export function clearOidcCaches(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

export function base64UrlEncode(input: Uint8Array | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function base64UrlDecode(value: string): Buffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export function randomUrlSafe(byteLength = 32): string {
  return base64UrlEncode(randomBytes(byteLength));
}

export function computePkceChallenge(codeVerifier: string): string {
  return base64UrlEncode(createHash('sha256').update(codeVerifier, 'utf8').digest());
}

export function deterministicOidcUsername(unionId: string): string {
  const hash = createHash('sha256').update(unionId.trim(), 'utf8').digest('hex').slice(0, 16);
  return `oidc_${hash}`;
}

export function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function hmacSign(payload: string, purpose: string, key: Buffer | string): string {
  return base64UrlEncode(
    createHmac('sha256', key).update(`${purpose}.${payload}`, 'utf8').digest(),
  );
}

export function sealToken(payload: unknown, purpose: string, key: Buffer | string): string {
  const keyLen = typeof key === 'string' ? Buffer.byteLength(key, 'utf8') : key.byteLength;
  if (keyLen < 32) {
    throw new Error('SIGNING_KEY_TOO_SHORT');
  }
  const encoded = base64UrlEncode(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signature = hmacSign(encoded, purpose, key);
  return `${encoded}.${signature}`;
}

export function openToken<T>(
  token: string | undefined,
  purpose: string,
  key: Buffer | string,
): T | null {
  if (!token) return null;
  const keyLen = typeof key === 'string' ? Buffer.byteLength(key, 'utf8') : key.byteLength;
  if (keyLen < 32) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expected = hmacSign(encoded, purpose, key);
  if (!safeStringEqual(signature, expected)) {
    return null;
  }

  try {
    return JSON.parse(base64UrlDecode(encoded).toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function buildCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function parseCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      out[key] = val;
    }
  }
  return out;
}

export function parseAllowlist(allowlistRaw: string): {
  unionIds: Set<string>;
  emails: Set<string>;
} {
  const unionIds = new Set<string>();
  const emails = new Set<string>();

  const entries = allowlistRaw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  for (const entry of entries) {
    if (entry.includes('*')) continue;
    if (entry.includes('@')) {
      const lower = entry.toLowerCase();
      const atIndex = lower.indexOf('@');
      if (atIndex > 0 && lower.indexOf('@', atIndex + 1) === -1) {
        const domain = lower.slice(atIndex + 1);
        if (domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.')) {
          emails.add(lower);
        }
      }
    } else if (!entry.includes('.')) {
      unionIds.add(entry);
    }
  }

  return { unionIds, emails };
}

export function countAllowlistEntries(allowlistRaw: string): number {
  const parsed = parseAllowlist(allowlistRaw);
  return parsed.unionIds.size + parsed.emails.size;
}

/**
 * Strictly fail-closed allowlist evaluation:
 * - Empty allowlist => ALWAYS denied (403)
 * - Exact match on Feishu union_id or sub
 * - Exact lowercase match on email ONLY when email_verified === true
 * - Wildcards and bare domains are rejected
 */
export function evaluateAllowlist(
  user: {
    sub?: string;
    unionId: string;
    email: string | null;
    emailVerified: boolean;
  },
  allowlistRaw: string,
): AllowlistEvaluation {
  const { unionIds, emails } = parseAllowlist(allowlistRaw);
  if (unionIds.size === 0 && emails.size === 0) {
    return {
      allowed: false,
      code: 'ALLOWLIST_EMPTY',
      reason: 'NOCOBASE_OIDC_ALLOWLIST 未配置，系统已默认拒绝访问。',
    };
  }

  const trimmedUnionId = user.unionId.trim();
  const trimmedSub = user.sub?.trim() || '';
  if (
    (trimmedUnionId && unionIds.has(trimmedUnionId)) ||
    (trimmedSub && unionIds.has(trimmedSub))
  ) {
    return { allowed: true, matchedBy: 'union_id' };
  }

  if (user.emailVerified === true && user.email) {
    const normalizedEmail = user.email.trim().toLowerCase();
    if (emails.has(normalizedEmail)) {
      return { allowed: true, matchedBy: 'verified_email' };
    }
  }

  if (user.email && !user.emailVerified) {
    return {
      allowed: false,
      code: 'EMAIL_UNVERIFIED',
      reason: '当前账号邮箱尚未通过验证且未命中飞书账号白名单，暂无法登录。',
    };
  }

  return {
    allowed: false,
    code: 'NOT_ALLOWLISTED',
    reason: '当前账号暂未开通访问权限，请联系管理员加入白名单。',
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OIDC_HTTP_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchOidcDiscovery(
  authBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<OidcDiscoveryDocument> {
  const cached = discoveryCache.get(authBaseUrl);
  if (cached && cached.expiresAt > nowMs) {
    return cached.value;
  }

  const discoveryUrl = `${authBaseUrl}/.well-known/openid-configuration`;
  const { ok, data } = await fetchJsonWithTimeout(discoveryUrl, { method: 'GET' }, fetchImpl);
  if (!ok || !data || typeof data !== 'object') {
    throw new Error('OIDC_DISCOVERY_FAILED');
  }

  const doc = data as Record<string, unknown>;
  const issuer = typeof doc.issuer === 'string' ? doc.issuer.trim() : '';
  const authorization_endpoint =
    typeof doc.authorization_endpoint === 'string' ? doc.authorization_endpoint.trim() : '';
  const token_endpoint =
    typeof doc.token_endpoint === 'string' ? doc.token_endpoint.trim() : '';
  const jwks_uri =
    typeof doc.jwks_uri === 'string' && doc.jwks_uri.trim()
      ? doc.jwks_uri.trim()
      : `${authBaseUrl}/oidc/jwks`;

  if (!issuer || !authorization_endpoint || !token_endpoint) {
    throw new Error('OIDC_DISCOVERY_INVALID');
  }

  const value: OidcDiscoveryDocument = {
    issuer,
    authorization_endpoint,
    token_endpoint,
    jwks_uri,
  };
  discoveryCache.set(authBaseUrl, {
    value,
    expiresAt: nowMs + DISCOVERY_CACHE_TTL_MS,
  });
  return value;
}

export async function fetchJwksKeys(
  jwksUri: string,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
  forceRefresh = false,
): Promise<JwkKey[]> {
  if (!forceRefresh) {
    const cached = jwksCache.get(jwksUri);
    if (cached && cached.expiresAt > nowMs) {
      return cached.value;
    }
  }

  const { ok, data } = await fetchJsonWithTimeout(jwksUri, { method: 'GET' }, fetchImpl);
  if (
    !ok ||
    !data ||
    typeof data !== 'object' ||
    !Array.isArray((data as { keys?: unknown }).keys)
  ) {
    throw new Error('OIDC_JWKS_FAILED');
  }

  const keys = (data as { keys: JwkKey[] }).keys;
  jwksCache.set(jwksUri, {
    value: keys,
    expiresAt: nowMs + DISCOVERY_CACHE_TTL_MS,
  });
  return keys;
}

function decodeJwtSegment(segment: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(base64UrlDecode(segment).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('INVALID_JWT_SEGMENT');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error('INVALID_JWT_FORMAT');
  }
}

export async function verifyIdToken(
  idToken: string,
  options: {
    expectedIssuer: string;
    expectedAudience: string;
    expectedNonce: string;
    jwksUri: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  },
): Promise<VerifiedIdTokenUser> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now();
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('INVALID_JWT_FORMAT');
  }

  const header = decodeJwtSegment(parts[0]);
  const claims = decodeJwtSegment(parts[1]);

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new Error('INVALID_JWT_ALG_OR_KID');
  }

  if (claims.iss !== options.expectedIssuer) {
    throw new Error('INVALID_JWT_ISS');
  }

  const audValid =
    claims.aud === options.expectedAudience ||
    (Array.isArray(claims.aud) && claims.aud.includes(options.expectedAudience));
  if (!audValid) {
    throw new Error('INVALID_JWT_AUD');
  }

  if (
    Array.isArray(claims.aud) &&
    claims.aud.length > 1 &&
    claims.azp !== undefined &&
    claims.azp !== options.expectedAudience
  ) {
    throw new Error('INVALID_JWT_AZP');
  }

  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp * 1000 <= nowMs) {
    throw new Error('JWT_EXPIRED');
  }

  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || claims.nbf * 1000 > nowMs) {
      throw new Error('JWT_NOT_YET_VALID');
    }
  }

  if (
    typeof claims.nonce !== 'string' ||
    !claims.nonce ||
    !safeStringEqual(claims.nonce, options.expectedNonce)
  ) {
    throw new Error('INVALID_JWT_NONCE');
  }

  if (typeof claims.sub !== 'string' || !claims.sub.trim()) {
    throw new Error('INVALID_JWT_SUB');
  }

  let keys = await fetchJwksKeys(options.jwksUri, fetchImpl, nowMs, false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchJwksKeys(options.jwksUri, fetchImpl, nowMs, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('JWKS_KID_NOT_FOUND');
  }

  if (jwk.kty !== 'RSA') {
    throw new Error('INVALID_JWK_KTY');
  }
  if (jwk.use && jwk.use !== 'sig') {
    throw new Error('INVALID_JWK_USE');
  }
  if (jwk.alg && jwk.alg !== 'RS256') {
    throw new Error('INVALID_JWK_ALG');
  }

  let signatureValid = false;
  try {
    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signatureBytes = base64UrlDecode(parts[2]);
    signatureValid = verify('RSA-SHA256', signingInput, publicKey, signatureBytes);
  } catch {
    throw new Error('INVALID_JWT_SIGNATURE');
  }

  if (!signatureValid) {
    throw new Error('INVALID_JWT_SIGNATURE');
  }

  const sub = claims.sub.trim();
  const claimedUnionId = typeof claims.union_id === 'string' ? claims.union_id.trim() : '';
  const unionId = claimedUnionId || sub;
  const name =
    typeof claims.name === 'string' && claims.name.trim()
      ? claims.name.trim()
      : unionId;
  const email =
    typeof claims.email === 'string' && claims.email.trim()
      ? claims.email.trim()
      : null;
  const emailVerified = claims.email_verified === true;
  const picture =
    typeof claims.picture === 'string' && claims.picture.trim()
      ? claims.picture.trim()
      : null;

  const verified: VerifiedIdTokenUser = { sub, unionId, name, email, emailVerified, picture };
  if (!claimedUnionId) verified.unionIdFromSub = true;
  if (typeof claims.open_id === 'string' && claims.open_id.trim()) {
    verified.openId = claims.open_id.trim();
  }
  const rawEmployeeNo =
    typeof claims.employee_no === 'string' && claims.employee_no.trim()
      ? claims.employee_no.trim()
      : typeof claims.employee_id === 'string' && claims.employee_id.trim()
        ? claims.employee_id.trim()
        : null;
  if (rawEmployeeNo) {
    verified.employeeNo = rawEmployeeNo;
  }
  const rawDept =
    typeof claims.department === 'string' && claims.department.trim()
      ? claims.department.trim()
      : typeof claims.dept === 'string' && claims.dept.trim()
        ? claims.dept.trim()
        : null;
  if (rawDept) {
    verified.department = rawDept;
  }
  const rawDepts = Array.isArray(claims.departments)
    ? claims.departments
    : Array.isArray(claims.department_names)
      ? claims.department_names
      : null;
  if (rawDepts) {
    const cleanDepts = rawDepts
      .filter((d): d is string => typeof d === 'string' && Boolean(d.trim()))
      .map((d) => d.trim());
    if (cleanDepts.length > 0) {
      verified.departments = cleanDepts;
    }
  }

  return verified;
}

export async function exchangeAuthorizationCode(options: {
  tokenEndpoint: string;
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  codeVerifier: string;
  fetchImpl?: typeof fetch;
}): Promise<{ idToken: string; accessToken?: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: options.code,
    redirect_uri: options.redirectUri,
    client_id: options.clientId,
    client_secret: options.clientSecret,
    code_verifier: options.codeVerifier,
  });

  const res = await fetchJsonWithTimeout(
    options.tokenEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
    fetchImpl,
  );

  const payload = res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : null;
  const idToken = payload && typeof payload.id_token === 'string' ? payload.id_token : '';
  if (!res.ok || !idToken) {
    throw new Error('OIDC_TOKEN_EXCHANGE_FAILED');
  }
  const accessToken =
    payload && typeof payload.access_token === 'string' ? payload.access_token : undefined;

  return { idToken, accessToken };
}
