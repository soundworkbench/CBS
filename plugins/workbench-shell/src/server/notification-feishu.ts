import type { NotificationAdapter, NotificationMessage, serverNotifications, UserChannelIdentity } from '../shared/server-registry';
import { DeliveryError } from './notification-delivery';
import type { notificationStore } from './notification-store';

const base = 'https://open.feishu.cn/open-apis';
const permanentCodes = new Set([230013, 230006, 230001, 230002, 99991672]);
const templates = { approval_request: 'orange', reminder: 'blue', mention: 'indigo', status_change: 'turquoise' };
type Message = Readonly<NotificationMessage>;
type IdentityResolver = Pick<ReturnType<typeof serverNotifications>, 'resolveUserChannelIdentity'>;
type DispatchAudits = ReturnType<typeof notificationStore>['dispatchAudits'];

function actionLink(env: NodeJS.ProcessEnv, path?: string) {
  if (!path || !/^\/(?!\/)[^\\\s\x00-\x1f]*$/.test(path)) return;
  for (const site of [env.WORKBENCH_PUBLIC_BASE_URL, env.NOCOBASE_OIDC_APP_BASE_URL, env.APP_PUBLIC_URL, env.RD_APP_BASE_URL]) {
    if (!site || !URL.canParse(site)) continue;
    const url = new URL(site);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      return new URL(path, url).href;
    }
  }
}

function card(message: Message, env: NodeJS.ProcessEnv) {
  const text = (content: string) => ({ tag: 'plain_text', content });
  const link = actionLink(env, message.actionUrl);
  const elements: object[] = [{ tag: 'div', text: text(message.summary || message.title) }];
  if (link) elements.push({
    tag: 'button', type: 'primary', text: text('前往工作台处理'),
    behaviors: [{ type: 'open_url', default_url: link }],
  });
  return {
    schema: '2.0', header: { template: templates[message.eventType], title: text(message.title) },
    body: { elements },
  };
}

async function post(path: string, body: object, token?: string) {
  const response = await fetch(base + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  });
  const json: Record<string, unknown> = await response.json().catch(() => null) ?? {};
  const code = typeof json.code === 'number' && Number.isInteger(json.code) && json.code > 0 && json.code <= 99_999_999
    ? json.code : undefined;
  return { ok: response.ok && json.code === 0, json, code, status: response.status };
}

async function authenticate(appId: string, secret: string) {
  const start = Date.now();
  const { ok, json, code } = await post('/auth/v3/tenant_access_token/internal', { app_id: appId, app_secret: secret });
  const token = json.tenant_access_token;
  if (!ok || typeof token !== 'string' || !token.trim()) {
    throw new DeliveryError(code ? `feishu_auth_${code}` : 'feishu_auth_failed');
  }
  const ttl = typeof json.expire === 'number' ? json.expire : 0;
  return { token, refreshAt: start + Math.max(0, ttl - 60) * 1000 };
}

function transport(env: NodeJS.ProcessEnv) {
  // Share an in-flight refresh within this app only. A late failure cannot evict a newer token.
  interface Entry {
    appId: string;
    secret: string;
    request: ReturnType<typeof authenticate>;
    refreshAt: number;
  }
  let cache: Entry | undefined;
  return async (message: Message, identity: UserChannelIdentity, appId: string, secret: string) => {
    if (!cache || cache.appId !== appId || cache.secret !== secret || Date.now() >= cache.refreshAt) {
      cache = { appId, secret, request: authenticate(appId, secret), refreshAt: Infinity };
    }
    const entry = cache;
    const { token, refreshAt } = await entry.request.catch(error => {
      if (cache === entry) cache = undefined;
      throw error instanceof DeliveryError ? error : new DeliveryError('feishu_auth_failed');
    });
    entry.refreshAt = refreshAt;
    const { ok, code, status } = await post('/im/v1/messages?receive_id_type=' + identity.externalIdType, {
      receive_id: identity.externalId, msg_type: 'interactive', content: JSON.stringify(card(message, env)), uuid: message.id,
    }, token);
    if (!ok) {
      if ((code === 99991663 || code === 99991664 || status >= 500) && cache === entry) cache = undefined;
      const permanent = status !== 429 && status < 500 && code !== undefined && permanentCodes.has(code);
      throw new DeliveryError(code ? `feishu_${code}` : 'feishu_failed', permanent);
    }
  };
}

export function feishuAdapter(service: IdentityResolver, audits: DispatchAudits,
  env: NodeJS.ProcessEnv = process.env): NotificationAdapter {
  const send = transport(env);
  return async message => {
    const { domain, eventType, objectId, recipientUserId, effectiveRecipientUserId } = message;
    let identity: UserChannelIdentity | null = null;
    let deliveryMode = 'failed';
    let failure: DeliveryError | undefined;
    function suppress(reason: string) {
      deliveryMode = reason;
      return 'suppressed' as const;
    }
    try {
      if (env.WORKBENCH_NOTIFY_FEISHU_ENABLED !== 'true') return suppress('disabled_dry_run');
      if (env.WORKBENCH_NOTIFY_FEISHU_DRY_RUN !== 'false') return suppress('dry_run');
      const all = env.WORKBENCH_NOTIFY_FEISHU_ALLOW_ALL === 'true';
      const allowed = new Set((env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST ?? '').split(',').map(s => s.trim()).filter(Boolean));
      if (!all && !allowed.size) return suppress('empty_allowlist_dry_run');
      const allowedUser = all || allowed.has(effectiveRecipientUserId);
      if (!allowedUser && ![...allowed].some(id => /^(ou|on)_/.test(id))) return suppress('blocked_non_allowlist');
      identity = await service.resolveUserChannelIdentity(effectiveRecipientUserId, 'feishu');
      if (!allowedUser && (!identity || !allowed.has(identity.externalId))) return suppress('blocked_non_allowlist');
      if (!identity) return suppress('missing_identity');
      const appId = env.FEISHU_APP_ID?.trim();
      const secret = env.FEISHU_APP_SECRET?.trim();
      if (!appId || !secret) return suppress('missing_credentials');
      await send(message, identity, appId, secret);
      deliveryMode = 'sent';
      return 'sent';
    } catch (error) {
      if (error instanceof DeliveryError) failure = error;
      throw failure ?? new Error('Feishu delivery failed');
    } finally {
      audits.set(message, { action: 'notificationsFeishuDispatch', details: {
        domain, eventType, deliveryMode,
        ...(deliveryMode === 'failed' ? { errorCode: failure?.sanitizedCode ?? null, permanent: failure?.permanent ?? false }
          : { objectId, recipientUserId, effectiveRecipientUserId }),
        externalIdType: identity?.externalIdType ?? null, hasExternalId: !!identity,
      } });
    }
  };
}
