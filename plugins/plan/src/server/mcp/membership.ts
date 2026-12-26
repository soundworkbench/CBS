/** Identity owned by a verified, signed Planning session. */
const TOKEN_URL = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal';
const API_ROOT = 'https://open.feishu.cn/open-apis';
const TTL = 300000;
const TIMEOUT = 4000;
type Config = {
    appId: string;
    appSecret: string;
};
type Cache = {
    expires: number;
    allowed: boolean;
};
const cache = new Map<string, Cache>();
const refresh = new Map<string, Promise<Cache | undefined>>();
let tokenCache: {
    key: string;
    token: string;
    expires: number;
} | undefined;
function config(): Config | null {
    const appId = process.env.FEISHU_APP_ID;
    const appSecret = process.env.FEISHU_APP_SECRET;
    return appId && appSecret ? { appId, appSecret } : null;
}
async function fetchJson(input: string, init: RequestInit): Promise<{
    response: Response;
    body: unknown;
}> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);
    try {
        const response = await fetch(input, { ...init, signal: controller.signal, cache: 'no-store', redirect: 'error' });
        const body = await response.json();
        return { response, body };
    }
    finally {
        clearTimeout(timer);
    }
}
async function token(value: Config): Promise<string> {
    const now = Date.now();
    if (tokenCache?.key === value.appId && tokenCache.expires > now)
        return tokenCache.token;
    const { response, body } = await fetchJson(TOKEN_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: value.appId, app_secret: value.appSecret }),
    });
    const data = body as Record<string, unknown>;
    if (!response.ok || data.code !== 0 || typeof data.tenant_access_token !== 'string' ||
        typeof data.expire !== 'number' || data.expire <= 0)
        throw new Error('bad token');
    tokenCache = { key: value.appId, token: data.tenant_access_token, expires: now + Math.max(0, data.expire * 1000 - 60000) };
    return data.tenant_access_token;
}
async function load(value: Config, unionId: string, started: number): Promise<Cache> {
    const access = await token(value);
    const url = new URL(`${API_ROOT}/application/v6/applications/${encodeURIComponent(value.appId)}/visibility/check_white_black_list`);
    url.searchParams.set('user_id_type', 'union_id');
    const { response, body } = await fetchJson(url.href, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ user_ids: [unionId] }),
    });
    const envelope = body as Record<string, unknown>;
    if (!response.ok || envelope.code !== 0 || !envelope.data || typeof envelope.data !== 'object')
        throw new Error('bad visibility');
    const list = (envelope.data as Record<string, unknown>).user_visibility_list;
    if (!Array.isArray(list) || list.length !== 1)
        throw new Error('bad visibility list');
    const user = list[0] as Record<string, unknown> | null;
    if (!user || user.user_id !== unionId || typeof user.in_white_list !== 'boolean' || typeof user.in_black_list !== 'boolean')
        throw new Error('bad user visibility');
    return { expires: started + TTL, allowed: user.in_white_list && !user.in_black_list };
}
/** Checks the verified owner's app visibility; failures deny and stale results are never used. */
export async function isPlanningMember(unionId: string): Promise<boolean> {
    if (!unionId || unionId.length > 256 || /\s/.test(unionId))
        return false;
    // 访客只看访客配置：账号删除或过期后，已有会话在下一次请求即失效。
    if (unionId.startsWith("guest:"))
        return false;
    const value = config();
    if (!value)
        return false;
    const now = Date.now();
    const key = JSON.stringify([value.appId, unionId]);
    const cached = cache.get(key);
    if (cached && cached.expires > now)
        return cached.allowed;
    for (const [cacheKey, entry] of cache)
        if (entry.expires <= now)
            cache.delete(cacheKey);
    let pending = refresh.get(key);
    if (!pending) {
        pending = load(value, unionId, now).then(result => { cache.set(key, result); return result; }).catch(() => undefined).finally(() => { refresh.delete(key); });
        refresh.set(key, pending);
    }
    const current = await pending;
    return Boolean(current && current.expires > Date.now() && current.allowed);
}
export function clearPlanningAccessCache(): void { cache.clear(); tokenCache = undefined; refresh.clear(); }
