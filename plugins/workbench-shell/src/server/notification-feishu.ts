import type { NotificationAdapter, NotificationMessage, UserChannelIdentity } from '../shared/server-registry';
import type { notificationStore } from './notification-store';

const endpoint = 'https://open.feishu.cn/open-apis/';
const colors = { approval_request: 'orange', reminder: 'blue', mention: 'indigo', status_change: 'turquoise' };

function destination(path: string | undefined, env: NodeJS.ProcessEnv) {
  if (!path || !/^\/(?!\/)[^\\\s\x00-\x1f]*$/.test(path)) return;
  for (const value of [env.WORKBENCH_PUBLIC_BASE_URL, env.APP_PUBLIC_URL, env.RD_APP_BASE_URL]) {
    if (!value || !/^https?:\/\//i.test(value)) continue;
    try {
      const base = new URL(value);
      const target = new URL(path, base);
      if (!base.username && !base.password && target.origin === base.origin) return target.href;
    } catch {
      // An invalid optional base must not prevent delivery of the text.
    }
  }
}

function card(message: Readonly<NotificationMessage>, env: NodeJS.ProcessEnv) {
  const url = destination(message.actionUrl, env);
  const plain = (content: string) => ({ tag: 'plain_text', content });
  return {
    schema: '2.0',
    header: { template: colors[message.eventType], title: plain(message.title) },
    body: { elements: [
      { tag: 'div', text: plain(message.summary || message.title) },
      ...url ? [{ tag: 'button', type: 'primary', text: plain('前往工作台处理'),
        behaviors: [{ type: 'open_url', default_url: url }] }] : [],
    ] },
  };
}

type Token = { value: string; refreshAt: number };
type Credentials = { appId: string; secret: string };

function feishuClient() {
  let cached: Token | undefined;
  let refreshing: Promise<Token> | undefined;
  let credentials: Credentials | undefined;

  async function post(path: string, body: object, token?: Token) {
    try {
      const response = await fetch(endpoint + path, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json', ...token && { Authorization: 'Bearer ' + token.value } },
        body: JSON.stringify(body),
      });
      const json = await response.json() as Record<string, unknown>;
      if ((json.code === 99991663 || json.code === 99991664) && cached === token) cached = undefined;
      if (response.ok && json.code === 0) return json;
    } catch {
      // Transport errors and response bodies can contain credentials or recipient identifiers.
    }
    throw new Error('Feishu request failed');
  }

  async function refresh(config: Credentials) {
    const start = Date.now();
    const result = await post('auth/v3/tenant_access_token/internal', { app_id: config.appId, app_secret: config.secret });
    const { tenant_access_token: value, expire } = result;
    if (typeof value !== 'string' || !value.trim() || typeof expire !== 'number' || !Number.isFinite(expire) || expire <= 0) {
      throw new Error('Invalid Feishu token response');
    }
    const token = { value, refreshAt: start + (expire - Math.min(60, expire / 10)) * 1000 };
    if (credentials === config) cached = token;
    return token;
  }

  function accessToken(config: Credentials) {
    if (credentials?.appId !== config.appId || credentials.secret !== config.secret) {
      credentials = config;
      refreshing = cached = undefined;
    }
    if (cached && Date.now() < cached.refreshAt) return cached;
    const current = credentials;
    refreshing ??= refresh(current).finally(() => {
      if (current === credentials) refreshing = undefined;
    });
    return refreshing;
  }

  return async (config: Credentials, identity: UserChannelIdentity, id: string, content: object) => {
    const token = await accessToken(config);
    await post('im/v1/messages?receive_id_type=' + identity.externalIdType, {
      receive_id: identity.externalId, msg_type: 'interactive', content: JSON.stringify(content), uuid: id,
    }, token);
  };
}

export function feishuAdapter(store: ReturnType<typeof notificationStore>, env = process.env): NotificationAdapter {
  const send = feishuClient();
  return async message => {
    const { domain, eventType, objectId, recipientUserId, effectiveRecipientUserId } = message;
    let identity: UserChannelIdentity | null = null;
    async function audit(deliveryMode: string) {
      await store.audit('0', 'notificationsFeishuDispatch', message.id, {
        domain, eventType, objectId, recipientUserId, effectiveRecipientUserId, deliveryMode,
        externalIdType: identity?.externalIdType ?? null, hasExternalId: !!identity,
      });
    }
    async function suppress(mode: string) {
      await audit(mode);
      return 'suppressed' as const;
    }

    if (env.WORKBENCH_NOTIFY_FEISHU_ENABLED !== 'true') return suppress('disabled_dry_run');
    if (env.WORKBENCH_NOTIFY_FEISHU_DRY_RUN !== 'false') return suppress('dry_run');
    const all = env.WORKBENCH_NOTIFY_FEISHU_ALLOW_ALL === 'true';
    const allowed = new Set((env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST ?? '').split(',').map(id => id.trim()).filter(Boolean));
    if (!all && !allowed.size) return suppress('empty_allowlist_dry_run');
    const byUser = all || allowed.has(effectiveRecipientUserId);
    if (!byUser && ![...allowed].some(id => /^o[un]_/.test(id))) return suppress('blocked_non_allowlist');
    try {
      identity = await store.resolveUserChannelIdentity(effectiveRecipientUserId, 'feishu');
    } catch {
      await audit('identity_lookup_failed');
      throw new Error('Feishu identity lookup failed');
    }
    if (!byUser && (!identity || !allowed.has(identity.externalId))) return suppress('blocked_non_allowlist');
    if (!identity) return suppress('missing_identity');
    const appId = env.FEISHU_APP_ID?.trim();
    const secret = env.FEISHU_APP_SECRET?.trim();
    if (!appId || !secret) return suppress('missing_credentials');

    // Record the attempt before leaving the process, including attempts that fail upstream.
    await audit('live');
    await send({ appId, secret }, identity, message.id, card(message, env));
    return 'sent';
  };
}
