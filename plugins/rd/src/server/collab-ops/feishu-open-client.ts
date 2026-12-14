import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';

export const FEISHU_OPEN_BASE_URL = 'https://open.feishu.cn';
export const FEISHU_TOKEN_ENDPOINT = `${FEISHU_OPEN_BASE_URL}/open-apis/auth/v3/tenant_access_token/internal`;
export const FEISHU_IM_MESSAGES_ENDPOINT = `${FEISHU_OPEN_BASE_URL}/open-apis/im/v1/messages`;

const DEFAULT_TOKEN_TTL_SEC = 7200;
const MAX_REFRESH_BUFFER_MS = 300_000;
const REPLAY_WINDOW_SEC = 300;
const MIN_HMAC_SECRET_BYTES = 32;

interface CachedTenantToken {
  token: string;
  expiresAtMs: number;
  refreshBeforeMs: number;
}

const tokenCache = new Map<string, CachedTenantToken>();

export function resetFeishuTokenCacheForTests(): void {
  tokenCache.clear();
}

export type FeishuReceiveIdType = 'open_id' | 'union_id';

export function detectFeishuReceiveIdType(
  receiveId: string,
  explicitType?: FeishuReceiveIdType,
): FeishuReceiveIdType {
  if (explicitType === 'open_id' || explicitType === 'union_id') {
    return explicitType;
  }
  return receiveId.trim().startsWith('on_') ? 'union_id' : 'open_id';
}

export function buildFeishuImMessagesUrl(
  receiveId: string,
  explicitType?: FeishuReceiveIdType,
): string {
  const idType = detectFeishuReceiveIdType(receiveId, explicitType);
  return `${FEISHU_IM_MESSAGES_ENDPOINT}?receive_id_type=${idType}`;
}

export function hasFeishuAppDirectAuth(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const staticToken = String(env.RD_FEISHU_TENANT_ACCESS_TOKEN ?? '').trim();
  if (staticToken) return true;
  const appId = String(env.FEISHU_APP_ID ?? '').trim();
  const appSecret = String(env.FEISHU_APP_SECRET ?? '').trim();
  return Boolean(appId && appSecret);
}

function buildTokenCacheKey(appId: string, appSecret: string): string {
  const secretDigest = createHash('sha256').update(appSecret, 'utf8').digest('hex').slice(0, 16);
  return `${appId}:${secretDigest}`;
}

export interface ResolveFeishuTokenOptions {
  fetchFn?: typeof fetch;
  nowMs?: number;
}

/**
 * Resolves a Feishu `tenant_access_token`:
 * 1. Backward compatible with static `RD_FEISHU_TENANT_ACCESS_TOKEN`.
 * 2. Otherwise fetches & caches an in-process token using `FEISHU_APP_ID` + `FEISHU_APP_SECRET`
 *    with an early-refresh buffer before expiry.
 * Security: NEVER logs `app_secret` or `tenant_access_token`.
 */
export async function resolveFeishuTenantAccessToken(
  env: Record<string, string | undefined> = process.env,
  options: ResolveFeishuTokenOptions = {},
): Promise<string | null> {
  const staticToken = String(env.RD_FEISHU_TENANT_ACCESS_TOKEN ?? '').trim();
  if (staticToken) {
    return staticToken;
  }

  const appId = String(env.FEISHU_APP_ID ?? '').trim();
  const appSecret = String(env.FEISHU_APP_SECRET ?? '').trim();
  if (!appId || !appSecret) {
    return null;
  }

  const nowMs = options.nowMs ?? Date.now();
  const cacheKey = buildTokenCacheKey(appId, appSecret);
  const cached = tokenCache.get(cacheKey);
  if (cached && nowMs < cached.expiresAtMs - cached.refreshBeforeMs) {
    return cached.token;
  }

  const doFetch = options.fetchFn ?? fetch;
  const res = await doFetch(FEISHU_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      app_id: appId,
      app_secret: appSecret,
    }),
  });
  if (!res.ok) {
    throw new Error(`Feishu tenant_access_token request failed with HTTP ${res.status}`);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const code = typeof json.code === 'number' ? json.code : 0;
  const token = typeof json.tenant_access_token === 'string' ? json.tenant_access_token.trim() : '';
  if (code !== 0 || !token) {
    throw new Error(`Feishu tenant_access_token response invalid (code=${code})`);
  }

  const expireSecRaw = Number(json.expire);
  const expireSec =
    Number.isFinite(expireSecRaw) && expireSecRaw > 0 ? expireSecRaw : DEFAULT_TOKEN_TTL_SEC;
  const expireMs = expireSec * 1000;
  const refreshBeforeMs = Math.min(MAX_REFRESH_BUFFER_MS, Math.floor(expireMs / 4));

  tokenCache.set(cacheKey, {
    token,
    expiresAtMs: nowMs + expireMs,
    refreshBeforeMs,
  });

  return token;
}

export interface SendFeishuDirectCardParams {
  receiveId: string;
  receiveIdType?: FeishuReceiveIdType;
  card: unknown;
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  nowMs?: number;
}

export async function sendFeishuDirectCard(
  params: SendFeishuDirectCardParams,
): Promise<{ messageId?: string; status: number }> {
  const env = params.env ?? process.env;
  const cleanReceiveId = params.receiveId.trim();
  if (!cleanReceiveId) {
    throw new Error('Feishu direct message requires a non-empty receive_id');
  }
  const token = await resolveFeishuTenantAccessToken(env, {
    fetchFn: params.fetchFn,
    nowMs: params.nowMs,
  });
  if (!token) {
    throw new Error('Feishu direct app credentials or tenant_access_token not configured');
  }

  const url = buildFeishuImMessagesUrl(cleanReceiveId, params.receiveIdType);
  const doFetch = params.fetchFn ?? fetch;
  const res = await doFetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      receive_id: cleanReceiveId,
      msg_type: 'interactive',
      content: JSON.stringify(params.card),
    }),
  });
  if (!res.ok) {
    throw new Error(`Feishu IM API returned HTTP ${res.status}`);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (typeof json.code === 'number' && json.code !== 0) {
    throw new Error(`Feishu IM API rejected message (code=${json.code})`);
  }
  return {
    messageId: typeof json?.data?.message_id === 'string' ? json.data.message_id : undefined,
    status: res.status,
  };
}

function timingSafeUtf8Equal(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  if (!expectedHex || !actualHex || expectedHex.length !== actualHex.length) return false;
  try {
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(actualHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function verifyFeishuVerificationToken(
  expectedToken: string | undefined,
  providedToken: unknown,
): boolean {
  const expected = String(expectedToken ?? '').trim();
  const actual = typeof providedToken === 'string' ? providedToken.trim() : '';
  if (!expected || !actual) return false;
  return timingSafeUtf8Equal(expected, actual);
}

export function verifyFeishuNativeLarkSignature(params: {
  timestamp: string;
  nonce: string;
  encryptKey: string;
  rawBody: string;
  signature: string;
  nowMs?: number;
}): boolean {
  const timestamp = (params.timestamp ?? '').trim();
  const nonce = (params.nonce ?? '').trim();
  const encryptKey = (params.encryptKey ?? '').trim();
  const signature = (params.signature ?? '').trim().toLowerCase();
  const rawBody = params.rawBody ?? '';
  if (!timestamp || !nonce || !encryptKey || !signature || !rawBody) return false;

  const tsSec = Number(timestamp);
  if (!Number.isFinite(tsSec) || tsSec <= 0) return false;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - tsSec) > REPLAY_WINDOW_SEC) return false;

  const expected = createHash('sha256')
    .update(`${timestamp}${nonce}${encryptKey}${rawBody}`, 'utf8')
    .digest('hex');
  return timingSafeHexEqual(expected, signature);
}

export function verifyCustomDuplexHmac(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  signature: string;
  nowMs?: number;
}): boolean {
  const secret = (params.secret ?? '').trim();
  if (!secret || Buffer.byteLength(secret, 'utf8') < MIN_HMAC_SECRET_BYTES) return false;
  const timestamp = (params.timestamp ?? '').trim();
  const nonce = (params.nonce ?? '').trim();
  const signature = (params.signature ?? '').trim().toLowerCase();
  const rawBody = params.rawBody ?? '';
  if (!timestamp || !nonce || !signature || !rawBody) return false;

  const tsSec = Number(timestamp);
  if (!Number.isFinite(tsSec) || tsSec <= 0) return false;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - tsSec) > REPLAY_WINDOW_SEC) return false;

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`, 'utf8')
    .digest('hex');
  return timingSafeHexEqual(expected, signature);
}

export type FeishuUrlVerificationResult =
  | { isUrlVerification: false }
  | { isUrlVerification: true; valid: true; challenge: string }
  | { isUrlVerification: true; valid: false; status: 401; code: string; message: string };

/**
 * Handles Feishu Open Platform `url_verification` handshake Fail-Closed:
 * requires valid `RD_FEISHU_VERIFICATION_TOKEN` OR valid request signature (X-Lark-Signature / HMAC).
 * Missing configuration or invalid token/signature ALWAYS fails with HTTP 401.
 */
export function handleFeishuUrlVerification(params: {
  body: Record<string, unknown> | null | undefined;
  rawBody: string;
  timestamp: string;
  nonce: string;
  signature: string;
  env?: Record<string, string | undefined>;
  hmacSecret?: string;
  nowMs?: number;
}): FeishuUrlVerificationResult {
  const body = params.body;
  if (!body || typeof body !== 'object' || body.type !== 'url_verification') {
    return { isUrlVerification: false };
  }

  const challenge = typeof body.challenge === 'string' ? body.challenge.trim() : '';
  if (!challenge) {
    return {
      isUrlVerification: true,
      valid: false,
      status: 401,
      code: 'URL_VERIFICATION_INVALID',
      message: '飞书 url_verification 缺少有效的 challenge 参数',
    };
  }

  const env = params.env ?? process.env;
  const tokenOk = verifyFeishuVerificationToken(env.RD_FEISHU_VERIFICATION_TOKEN, body.token);
  const encryptKey = String(env.RD_FEISHU_ENCRYPT_KEY ?? '').trim();
  const larkSigOk = encryptKey
    ? verifyFeishuNativeLarkSignature({
        timestamp: params.timestamp,
        nonce: params.nonce,
        encryptKey,
        rawBody: params.rawBody,
        signature: params.signature,
        nowMs: params.nowMs,
      })
    : false;
  const hmacSecret = String(params.hmacSecret ?? env.RD_FEISHU_CARD_HMAC_SECRET ?? '').trim();
  const hmacSigOk = hmacSecret
    ? verifyCustomDuplexHmac({
        secret: hmacSecret,
        timestamp: params.timestamp,
        nonce: params.nonce,
        rawBody: params.rawBody,
        signature: params.signature,
        nowMs: params.nowMs,
      })
    : false;

  if (!tokenOk && !larkSigOk && !hmacSigOk) {
    return {
      isUrlVerification: true,
      valid: false,
      status: 401,
      code: 'URL_VERIFICATION_UNAUTHORIZED',
      message: '飞书 url_verification 握手未通过校验（需配置并匹配 RD_FEISHU_VERIFICATION_TOKEN 或合法签名）',
    };
  }

  return {
    isUrlVerification: true,
    valid: true,
    challenge,
  };
}

function toPlainRecord(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? (row as any).toJSON()
    : { ...(row as Record<string, any>) };
}

export interface ResolvedFeishuDbUser {
  userId: string;
  displayName: string;
  matchedBy: 'users_open_id' | 'users_union_id' | 'authenticators' | 'user_id';
}

function extractUserDisplayName(plain: Record<string, any>, fallbackUserId: string): string {
  const candidates = [plain.nickname, plain.username];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return `用户#${fallbackUserId}`;
}

async function findUserByColumnCandidates(
  usersCol: any,
  columnNames: readonly string[],
  value: string,
): Promise<Record<string, any> | null> {
  if (!usersCol?.model || typeof usersCol.model.findOne !== 'function') return null;
  const rawAttrs = usersCol.model.rawAttributes as Record<string, unknown> | undefined;
  const searchableCols = rawAttrs
    ? columnNames.filter((col) => Object.prototype.hasOwnProperty.call(rawAttrs, col))
    : columnNames;

  for (const col of searchableCols) {
    try {
      const row = await usersCol.model.findOne({ where: { [col]: value } });
      if (row) return toPlainRecord(row);
    } catch {
      // Ignore missing column errors and continue trying next candidate
    }
  }
  return null;
}

async function findUserIdViaAuthenticators(
  db: Database,
  identifiers: readonly string[],
): Promise<string | null> {
  if (identifiers.length === 0) return null;
  const authCol = db?.getCollection?.('usersAuthenticators');
  if (authCol?.model && typeof authCol.model.findOne === 'function') {
    for (const uuid of identifiers) {
      try {
        const row = await authCol.model.findOne({ where: { uuid } });
        if (row) {
          const plain = toPlainRecord(row);
          const uid = String(plain.userId ?? plain.user_id ?? '').trim();
          if (uid) return uid;
        }
      } catch {
        // Ignore query error and continue
      }
    }
  } else if (typeof db?.getRepository === 'function') {
    try {
      const repo = db.getRepository('usersAuthenticators');
      if (repo && typeof repo.findOne === 'function') {
        for (const uuid of identifiers) {
          const row = await repo.findOne({ filter: { uuid } });
          if (row) {
            const plain = toPlainRecord(row);
            const uid = String(plain.userId ?? plain.user_id ?? '').trim();
            if (uid) return uid;
          }
        }
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

/**
 * Maps a verified Feishu callback operator (`open_id` / `union_id`) to a trusted NocoBase `users.id`
 * strictly via server-side database tables (`users` / `usersAuthenticators`).
 */
export async function resolveNocoBaseUserByFeishuIdentity(
  db: Database,
  identity: { openId?: string | null; unionId?: string | null; userId?: string | null },
): Promise<ResolvedFeishuDbUser | null> {
  const openId = typeof identity.openId === 'string' ? identity.openId.trim() : '';
  const unionId = typeof identity.unionId === 'string' ? identity.unionId.trim() : '';
  const explicitUserId = typeof identity.userId === 'string' ? identity.userId.trim() : '';
  const usersCol = db?.getCollection?.('users');

  if (openId && usersCol) {
    const row = await findUserByColumnCandidates(
      usersCol,
      ['feishuOpenId', 'feishu_open_id', 'open_id', 'openId'],
      openId,
    );
    if (row && row.id !== undefined && row.id !== null) {
      const uid = String(row.id).trim();
      if (uid) {
        return {
          userId: uid,
          displayName: extractUserDisplayName(row, uid),
          matchedBy: 'users_open_id',
        };
      }
    }
  }

  if (unionId && usersCol) {
    const row = await findUserByColumnCandidates(
      usersCol,
      ['feishuUnionId', 'feishu_union_id', 'union_id', 'unionId'],
      unionId,
    );
    if (row && row.id !== undefined && row.id !== null) {
      const uid = String(row.id).trim();
      if (uid) {
        return {
          userId: uid,
          displayName: extractUserDisplayName(row, uid),
          matchedBy: 'users_union_id',
        };
      }
    }
  }

  const authUid = await findUserIdViaAuthenticators(
    db,
    [openId, unionId].filter(Boolean),
  );
  if (authUid) {
    let displayName = `用户#${authUid}`;
    if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
      const numId = Number(authUid);
      const candidates: Array<string | number> =
        Number.isSafeInteger(numId) && String(numId) === authUid ? [authUid, numId] : [authUid];
      for (const cid of candidates) {
        const uRow = await usersCol.model.findOne({ where: { id: cid } });
        if (uRow) {
          displayName = extractUserDisplayName(toPlainRecord(uRow), authUid);
          break;
        }
      }
    }
    return {
      userId: authUid,
      displayName,
      matchedBy: 'authenticators',
    };
  }

  if (explicitUserId && usersCol?.model && typeof usersCol.model.findOne === 'function') {
    const numId = Number(explicitUserId);
    const candidates: Array<string | number> =
      Number.isSafeInteger(numId) && String(numId) === explicitUserId
        ? [explicitUserId, numId]
        : [explicitUserId];
    for (const cid of candidates) {
      const uRow = await usersCol.model.findOne({ where: { id: cid } });
      if (uRow) {
        const plain = toPlainRecord(uRow);
        const uid = String(plain.id ?? explicitUserId).trim();
        return {
          userId: uid,
          displayName: extractUserDisplayName(plain, uid),
          matchedBy: 'user_id',
        };
      }
    }
  }

  return null;
}
