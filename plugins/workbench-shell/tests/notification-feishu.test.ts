import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerNotifications } from '../src/server/notifications';
import type { McpDatabase } from '../src/server/mcp-keys';
import { serverNotifications } from '../src/shared/server-registry';
import { shellFixture } from './shell-fixture';

const env = vi.hoisted((): NodeJS.ProcessEnv => ({}));
vi.mock('../src/server/notification-feishu', async importOriginal => {
  const { feishuAdapter } = await importOriginal<typeof import('../src/server/notification-feishu')>();
  return { feishuAdapter: (store: Parameters<typeof feishuAdapter>[0]) => feishuAdapter(store, env) };
});

const root = 'https://open.feishu.cn/open-apis/';
const auth = root + 'auth/v3/tenant_access_token/internal';
const messages = root + 'im/v1/messages?receive_id_type=';
const token = (value = 'synthetic-token') => ({ code: 0, tenant_access_token: value, expire: 7200 });
const http = vi.fn(async (url: string, _options: RequestInit) =>
  Response.json(url === auth ? token() : { code: 0 }));
const request = {
  domain: 'planning', eventType: 'approval_request' as const, objectId: 'task-1', channel: 'feishu',
  recipientUserId: '1', dedupeKey: 'test', title: 'Review', summary: 'Review summary', actionUrl: '/tasks/1?tab=review',
};
const open = { userId: 1, channel: 'feishu', externalIdType: 'open_id' as const, externalId: 'ou_sample', source: 'sync' };
const union = { ...open, externalIdType: 'union_id' as const, externalId: 'on_other' };
const enabled = { WORKBENCH_NOTIFY_FEISHU_ENABLED: 'true' };
const live = { ...enabled, WORKBENCH_NOTIFY_FEISHU_DRY_RUN: 'false' };
const all = { ...live, WORKBENCH_NOTIFY_FEISHU_ALLOW_ALL: 'true' };
const config = { FEISHU_APP_ID: 'synthetic-app', FEISHU_APP_SECRET: 'synthetic-secret' };

beforeEach(() => {
  vi.stubGlobal('fetch', http);
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  for (const key of Object.keys(env)) delete env[key];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  http.mockReset();
});

async function setup(settings: NodeJS.ProcessEnv, mapped = true) {
  Object.assign(env, settings);
  const fixture = await shellFixture();
  const api = serverNotifications(fixture.app);
  if (mapped) await api.upsertUserChannelIdentity(open);
  const audits = () => fixture.sql.prepare(`SELECT after_json FROM sw_governance_audit_logs
    WHERE action='notificationsFeishuDispatch' ORDER BY id`).all().map(row => JSON.parse(String(row.after_json)));
  return { ...fixture, api, audits };
}

it.each([
  ['disabled_dry_run', { ...config, ...all, WORKBENCH_NOTIFY_FEISHU_ENABLED: '1' }, true],
  ['disabled_dry_run', {}, true],
  ['dry_run', { ...config, ...enabled }, true],
  ['dry_run', { ...config, ...enabled, WORKBENCH_NOTIFY_FEISHU_DRY_RUN: '0' }, true],
  ['empty_allowlist_dry_run', { ...live, ...config, WORKBENCH_NOTIFY_FEISHU_ALLOW_ALL: '1', WORKBENCH_NOTIFY_FEISHU_ALLOWLIST: ' , ' }, true],
  ['blocked_non_allowlist', { ...live, ...config, WORKBENCH_NOTIFY_FEISHU_ALLOWLIST: '11' }, true],
  ['blocked_non_allowlist', { ...live, ...config, WORKBENCH_NOTIFY_FEISHU_ALLOWLIST: 'ou_sample2' }, true],
  ['missing_identity', { ...all, ...config }, false],
  ['missing_credentials', { ...all, FEISHU_APP_ID: 'synthetic-app' }, true],
  ['missing_credentials', { ...all, FEISHU_APP_SECRET: 'synthetic-secret' }, true],
] as const)('suppresses %s permanently without contacting the network', async (mode, settings, mapped) => {
  const { api, sql, audits } = await setup(settings, mapped);
  const result = await api.send(request);
  expect(result).toMatchObject({ status: 'suppressed', retryCount: 0 });
  expect(sql.prepare('SELECT sent_at,next_attempt_at,error_message FROM sw_notification_deliveries').get())
    .toEqual({ sent_at: null, next_attempt_at: null, error_message: null });
  vi.advanceTimersByTime(86_400_000);
  expect(await api.dispatchDue()).toEqual([]);
  expect(await api.send(request)).toEqual(result);
  expect(audits()).toEqual([expect.objectContaining({ deliveryMode: mode })]);
  expect(http).not.toHaveBeenCalled();
});

it('routes by effective user or external ID, reuses and refreshes the token and sends only card content', async () => {
  const { api, sql, audits } = await setup({ ...live, ...config, WORKBENCH_NOTIFY_FEISHU_ALLOWLIST: '2, 1',
    WORKBENCH_PUBLIC_BASE_URL: 'https://example.test' });
  const result = await api.send({ ...request, payload: { hidden: 'internal' } });
  expect(result.status).toBe('sent');
  expect(http).toHaveBeenCalledTimes(2);
  expect(http.mock.calls[0]).toEqual([auth, expect.objectContaining({
    method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
    body: JSON.stringify({ app_id: config.FEISHU_APP_ID, app_secret: config.FEISHU_APP_SECRET }),
  })]);
  const [url, options] = http.mock.calls[1]!;
  expect(url).toBe(messages + 'open_id');
  expect(options.headers).toMatchObject({ Authorization: 'Bearer synthetic-token' });
  const body = JSON.parse(String(options.body));
  expect(body).toMatchObject({ receive_id: open.externalId, uuid: result.id, msg_type: 'interactive' });
  expect(body.content).not.toContain('internal');
  expect(JSON.parse(body.content)).toMatchObject({
    schema: '2.0', header: { template: 'orange', title: { content: request.title } },
    body: { elements: [{ text: { content: request.summary } }, { tag: 'button', text: { content: '前往工作台处理' },
      behaviors: [{ type: 'open_url', default_url: 'https://example.test/tasks/1?tab=review' }] }] },
  });
  expect(audits()).toEqual([{
    domain: 'planning', eventType: 'approval_request', objectId: 'task-1', recipientUserId: '1',
    effectiveRecipientUserId: '1', deliveryMode: 'live', externalIdType: 'open_id', hasExternalId: true,
  }]);
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = 'on_other, ou_sample';
  env.WORKBENCH_PUBLIC_BASE_URL = 'file:///invalid';
  expect((await api.send({ ...request, dedupeKey: 'second', eventType: 'mention' })).status).toBe('sent');
  expect(http).toHaveBeenCalledTimes(3);
  const second = JSON.parse(JSON.parse(String(http.mock.calls[2]![1].body)).content);
  expect(second.body.elements).toHaveLength(1);
  expect(second.header.template).toBe('indigo');
  await api.upsertUserChannelIdentity(union);
  vi.advanceTimersByTime(7140_000);
  expect((await api.send({ ...request, dedupeKey: 'third', eventType: 'status_change' })).status).toBe('sent');
  expect(http.mock.calls.map(([url]) => url)).toEqual([auth, messages + 'open_id', messages + 'open_id', auth, messages + 'union_id']);
  expect(JSON.parse(String(http.mock.calls[4]![1].body))).toMatchObject({ receive_id: union.externalId });
  expect(JSON.stringify(sql.prepare('SELECT * FROM sw_governance_audit_logs').all()))
    .not.toMatch(/ou_sample|on_other|synthetic|Review|internal/);
});

it('does not use the original approver allowlist or identity for a delegation', async () => {
  const { session, api, audits } = await setup({ ...live, ...config, WORKBENCH_NOTIFY_FEISHU_ALLOWLIST: '1,ou_sample' });
  await api.upsertUserChannelIdentity({ ...union, userId: 2 });
  await session('delegationsCreate', { delegateUserId: 2, domains: ['planning'],
    startsAt: '2020-01-01T00:00:00Z', endsAt: '2090-01-01T00:00:00Z' });
  expect((await api.send(request)).status).toBe('suppressed');
  expect(http).not.toHaveBeenCalled();
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = '2';
  expect((await api.send({ ...request, dedupeKey: 'delegate' })).status).toBe('sent');
  expect(JSON.parse(String(http.mock.calls[1]![1].body)).receive_id).toBe(union.externalId);
  expect(audits()[1]).toMatchObject({ recipientUserId: '1', effectiveRecipientUserId: '2' });
});

it.each([99991663, 99991664])('invalidates the cached token on %i and retries with the same uuid', async code => {
  const { api, sql, audits } = await setup({ ...all, ...config });
  http.mockResolvedValueOnce(Response.json(token())).mockResolvedValueOnce(Response.json({ code, msg: 'private detail' }));
  const failed = await api.send(request);
  expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
  vi.advanceTimersByTime(29_999);
  expect(await api.dispatchDue()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(await api.dispatchDue()).toEqual([{ ...failed, status: 'sent' }]);
  expect(http.mock.calls.map(([url]) => url)).toEqual([auth, messages + 'open_id', auth, messages + 'open_id']);
  expect(http.mock.calls[3]![1].body).toEqual(http.mock.calls[1]![1].body);
  expect(audits()).toHaveLength(2);
  expect(JSON.stringify(sql.prepare('SELECT * FROM sw_notification_deliveries').all())).not.toContain('private detail');
});

it('backs off on transport and HTTP errors, then stops if the gate closes', async () => {
  const { api, sql, audits } = await setup({ ...all, ...config });
  http.mockRejectedValueOnce(new Error('private detail')).mockResolvedValueOnce(Response.json(token()))
    .mockResolvedValueOnce(Response.json({ code: 0 }, { status: 500 }));
  const failed = await api.send(request);
  expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
  expect(sql.prepare('SELECT error_message FROM sw_notification_deliveries').get()).toEqual({ error_message: 'Delivery failed' });
  vi.advanceTimersByTime(30_000);
  expect(await api.dispatchDue()).toEqual([{ ...failed, retryCount: 2 }]);
  env.WORKBENCH_NOTIFY_FEISHU_DRY_RUN = 'true';
  vi.advanceTimersByTime(59_999);
  expect(await api.dispatchDue()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(await api.dispatchDue()).toEqual([{ ...failed, status: 'suppressed', retryCount: 2 }]);
  expect(audits().map(item => item.deliveryMode)).toEqual(['live', 'live', 'dry_run']);
  expect(JSON.stringify(audits())).not.toMatch(/private|synthetic|ou_sample/);
  expect(sql.prepare('SELECT sent_at,next_attempt_at,error_message FROM sw_notification_deliveries').get())
    .toEqual({ sent_at: null, next_attempt_at: null, error_message: null });
});

it('validates mappings and falls back only to declared columns and trusted host bindings without writing them', async () => {
  const { api, db, sql } = await setup({});
  const findByPk = vi.fn(async () => ({ feishuOpenId: 'ou_column' }));
  const findAll = vi.fn(async () => [
    { authenticatorName: 'other', uuid: 'ou_untrusted' },
    { authenticatorName: 'feishu', uuid: 'invalid' },
    { authenticatorName: 'workbench-oidc', uuid: 'on_binding' },
  ]);
  const columns: Record<string, object> = { feishuOpenId: {}, nickname: {} };
  const original = db.getCollection.bind(db);
  vi.spyOn(db, 'getCollection').mockImplementation(name => {
    const { model } = original(name);
    if (name === 'users') return { model: { ...model, rawAttributes: columns, findByPk } };
    return { model: { ...model, rawAttributes: { userId: {}, authenticatorName: {}, uuid: {} }, findAll } };
  });
  expect(await api.resolveUserChannelIdentity(1, 'feishu')).toEqual({ ...open, userId: '1' });
  expect(findByPk).not.toHaveBeenCalled();
  await expect(api.upsertUserChannelIdentity({ ...open, userId: 2 })).rejects.toThrow();
  await expect(api.upsertUserChannelIdentity({ ...open, externalId: 'on_wrong' })).rejects.toThrow();
  await expect(api.upsertUserChannelIdentity({ ...union, userId: 99 })).rejects.toThrow();
  expect(await api.resolveUserChannelIdentity(2)).toMatchObject({ externalIdType: 'open_id', externalId: 'ou_column' });
  expect(findByPk).toHaveBeenCalledWith('2', { attributes: ['feishuOpenId'], raw: true });
  delete columns.feishuOpenId;
  expect(await api.resolveUserChannelIdentity(2)).toMatchObject({ externalIdType: 'union_id', externalId: 'on_binding' });
  expect(findByPk).toHaveBeenCalledTimes(1);
  expect(findAll).toHaveBeenCalledWith({ attributes: ['authenticatorName', 'uuid'], where: { userId: '2' }, raw: true });
  findAll.mockResolvedValueOnce([{ authenticatorName: 'lark', uuid: open.externalId }]);
  expect(await api.resolveUserChannelIdentity(2)).toBeNull();
  expect(sql.prepare('SELECT user_id FROM sw_user_channel_identities').all()).toEqual([{ user_id: '1' }]);
});

it('does not overwrite an existing channel adapter', async () => {
  const { db } = await setup({}, false);
  const app = { resourceManager: { define: vi.fn(), use: vi.fn() }, acl: { allow: vi.fn() } };
  const api = serverNotifications(app);
  const adapter = vi.fn(async () => 'sent' as const);
  api.registerChannelAdapter('feishu', adapter);
  registerNotifications(app, db as unknown as McpDatabase);
  expect((await api.send(request)).status).toBe('sent');
  expect(adapter).toHaveBeenCalledOnce();
  expect(http).not.toHaveBeenCalled();
});
