import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';

export const FEISHU_OPEN_BASE_URL = 'https://open.feishu.cn/open-apis';
export const FEISHU_TOKEN_ENDPOINT = `${FEISHU_OPEN_BASE_URL}/auth/v3/tenant_access_token/internal`;
export const FEISHU_IM_MESSAGES_ENDPOINT = `${FEISHU_OPEN_BASE_URL}/im/v1/messages`;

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

interface FeishuResponse {
  code?: unknown;
  tenant_access_token?: unknown;
  expire?: unknown;
  data?: { message_id?: unknown };
}

export async function confirmFeishuResponse(res: Response): Promise<FeishuResponse> {
  if (!res.ok) throw new Error(`Feishu API returned HTTP ${res.status}`);
  const json: FeishuResponse | null = await res.json().catch(() => null);
  if (json?.code !== 0) throw new Error('Feishu API did not confirm success');
  return json;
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
  const json = await confirmFeishuResponse(res);
  const token = typeof json.tenant_access_token === 'string' ? json.tenant_access_token.trim() : '';
  if (!token) throw new Error('Feishu tenant_access_token response invalid');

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
  const json = await confirmFeishuResponse(res);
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

const bindingColumns = {
  open_id: ['feishuOpenId', 'feishu_open_id', 'open_id', 'openId'],
  union_id: ['feishuUnionId', 'feishu_union_id', 'union_id', 'unionId'],
  // Feishu tenant user_id is not the local primary key.
  user_id: ['feishuUserId', 'feishu_user_id'],
} as const;

type ExternalId = keyof typeof bindingColumns;
type CallbackActor =
  | { ok: true; userId: string; displayName: string; openId?: string; unionId?: string }
  | { ok: false; code: 'ACTOR_NOT_FOUND' | 'ACTOR_IDENTITY_CONFLICT'; message: string };

async function findBoundAccounts(db: Database, kind: ExternalId, value: string): Promise<Set<string>> {
  const users = db.getCollection('users')?.model;
  const ids = new Set<string>();
  if (users?.findAll) {
    for (const column of bindingColumns[kind]) {
      if (users.rawAttributes && !Object.hasOwn(users.rawAttributes, column)) continue;
      const rows = await users.findAll({ where: { [column]: value }, attributes: ['id'], limit: 2 });
      for (const row of rows) {
        const id = String(toPlainRecord(row).id ?? '').trim();
        if (id) ids.add(id);
      }
    }
  }

  // An unrelated identity provider can issue the same uuid. Only trust Feishu bindings.
  const auth = db.getCollection('usersAuthenticators')?.model;
  if (auth?.findAll) {
    const rows = await auth.findAll({ where: { uuid: value } });
    for (const row of rows) {
      const binding = toPlainRecord(row);
      const provider = String(binding.authenticator ?? binding.authenticatorName ?? '').toLowerCase();
      if (provider !== 'feishu' && provider !== 'lark') continue;
      const id = String(binding.userId ?? binding.user_id ?? '').trim();
      if (id) ids.add(id);
    }
  }
  return ids;
}

/** Reconcile only claims from the signed request. A session can constrain, never supply, the actor. */
export async function resolveFeishuCallbackActor(
  db: Database,
  body: Record<string, any>,
  sessionUserId?: string,
): Promise<CallbackActor> {
  const missing = { ok: false, code: 'ACTOR_NOT_FOUND', message: '飞书回调操作人未绑定有效的研发工作台账号' } as const;
  const conflict = { ok: false, code: 'ACTOR_IDENTITY_CONFLICT', message: '飞书回调操作人标识与数据库用户映射不一致' } as const;
  const operators = [body.event?.operator, body.operator, body];
  const localIds = new Set<string>();
  for (const claim of [body.actorUserId, body.event?.operatorUserId, ...operators.map(op => op?.operatorUserId)]) {
    if (claim == null) continue;
    if (typeof claim !== 'string' && !Number.isSafeInteger(claim)) return conflict;
    const local = String(claim).trim();
    if (!local) return conflict;
    localIds.add(local);
  }

  const external: Partial<Record<ExternalId, string>> = {};
  const aliases = { open_id: body.actorOpenId, union_id: body.actorUnionId, user_id: undefined };
  for (const kind of Object.keys(bindingColumns) as ExternalId[]) {
    for (const claim of [aliases[kind], ...operators.map(op => op?.[kind])]) {
      if (claim == null) continue;
      if (typeof claim !== 'string' || !claim.trim() || claim.length > 120) return missing;
      if (external[kind] && external[kind] !== claim.trim()) return conflict;
      external[kind] = claim.trim();
    }
  }

  // Native card clicks need a Feishu binding, even when a gateway supplied a local claim.
  const kinds = Object.keys(external) as ExternalId[];
  if (!kinds.length && (body.event || body.action?.value)) return missing;
  try {
    for (const kind of kinds) {
      const ids = await findBoundAccounts(db, kind, external[kind]!);
      if (!ids.size) return missing;
      for (const id of ids) localIds.add(id);
      if (localIds.size > 1) return conflict;
    }
    if (!localIds.size) return missing;
    if (sessionUserId) localIds.add(sessionUserId);
    if (localIds.size !== 1) return conflict;
    const [userId] = localIds;
    const numericId = Number(userId);
    const id = Number.isSafeInteger(numericId) && String(numericId) === userId ? numericId : userId;
    const user = await db.getCollection('users')?.model?.findOne({ where: { id } });
    if (!user) return missing;
    const plain = toPlainRecord(user);
    if (String(plain.id) !== userId) return missing;
    const displayName = [plain.nickname, plain.username].find(v => typeof v === 'string' && v.trim());
    return {
      ok: true, userId, displayName: displayName?.trim() || `用户#${userId}`,
      openId: external.open_id, unionId: external.union_id,
    };
  } catch {
    // A partial result cannot prove that all supplied identifiers agree.
    return missing;
  }
}
