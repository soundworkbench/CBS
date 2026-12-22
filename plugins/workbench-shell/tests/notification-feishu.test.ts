import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serverNotifications } from '../src/server';
import { shellFixture } from './shell-fixture';

const env = vi.hoisted((): NodeJS.ProcessEnv => ({}));
vi.mock('../src/server/notification-feishu', async importOriginal => {
  const real = await importOriginal<typeof import('../src/server/notification-feishu')>();
  return { feishuAdapter: (service, audits) => real.feishuAdapter(service, audits, env) } satisfies typeof real;
});

const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
const input = { domain: 'tasks', objectId: 'task-1', eventType: 'mention', recipientUserId: '1',
  title: 'Review', summary: 'Pending', channel: 'feishu', dedupeKey: 'card', actionUrl: '/tasks/1' } as const;
const mapping = { userId: '1', channel: 'feishu', externalIdType: 'open_id', externalId: 'ou_demo', source: 'test' } as const;
const apiBase = 'https://open.feishu.cn/open-apis';
const authUrl = apiBase + '/auth/v3/tenant_access_token/internal';
const messageUrl = apiBase + '/im/v1/messages?receive_id_type=';
const response = (data: object, status = 200) => Response.json(data, { status });
const grant = (token = 'mock-first') => response({ code: 0, tenant_access_token: token, expire: 120 });
const body = (i: number) => JSON.parse(String(request.mock.calls[i]![1].body));

beforeEach(() => {
  vi.stubGlobal('fetch', request);
  request.mockReset().mockImplementation(async url => url === authUrl ? grant() : response({ code: 0 }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const key of Object.keys(env)) delete env[key];
});

async function setup() {
  const fixture = await shellFixture();
  const api = serverNotifications(fixture.app);
  const audits = () => fixture.sql.prepare(`SELECT after_json FROM sw_governance_audit_logs
    WHERE action='notificationsFeishuDispatch' ORDER BY id`).all().map(row => JSON.parse(String(row.after_json)));
  return { ...fixture, api, audits };
}

function enable(allowlist = '1') {
  Object.assign(env, {
    WORKBENCH_NOTIFY_FEISHU_ENABLED: 'true', WORKBENCH_NOTIFY_FEISHU_DRY_RUN: 'false',
    WORKBENCH_NOTIFY_FEISHU_ALLOWLIST: allowlist, FEISHU_APP_ID: 'mock-app', FEISHU_APP_SECRET: 'mock-secret',
  });
}

it('suppresses in gate order, never sends or schedules retries, and records only safe fields', async () => {
  const { api, audits, sql } = await setup();
  let sequence = 0;
  async function suppressed(deliveryMode: string, external = false) {
    const result = await api.send({ ...input, dedupeKey: 'gate-' + ++sequence });
    expect(result).toMatchObject({ status: 'suppressed', retryCount: 0 });
    expect(sql.prepare('SELECT sent_at,next_attempt_at,error_message FROM sw_notification_deliveries WHERE id=?')
      .get(result.id)).toEqual({ sent_at: null, next_attempt_at: null, error_message: null });
    expect(audits().at(-1)).toEqual({
      domain: input.domain, eventType: input.eventType, objectId: input.objectId,
      recipientUserId: '1', effectiveRecipientUserId: '1', deliveryMode,
      externalIdType: external ? 'open_id' : null, hasExternalId: external,
    });
  }
  await suppressed('disabled_dry_run');
  env.WORKBENCH_NOTIFY_FEISHU_ENABLED = 'true';
  await suppressed('dry_run');
  env.WORKBENCH_NOTIFY_FEISHU_DRY_RUN = 'false';
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = ' , ';
  env.WORKBENCH_NOTIFY_FEISHU_ALLOW_ALL = '1';
  await suppressed('empty_allowlist_dry_run');
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = '11';
  await suppressed('blocked_non_allowlist');
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = '1';
  await suppressed('missing_identity');
  await api.upsertUserChannelIdentity(mapping);
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = 'ou_other';
  await suppressed('blocked_non_allowlist', true);
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = 'ou_demo';
  await suppressed('missing_credentials', true);
  env.FEISHU_APP_ID = 'mock-app';
  await suppressed('missing_credentials', true);
  expect(await api.dispatchDue()).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});

it('validates bindings and membership, updates in place and rejects shared external identities', async () => {
  const { api, sql, roles } = await setup();
  await api.upsertUserChannelIdentity(mapping);
  const rows = () => sql.prepare('SELECT id FROM sw_user_channel_identities').all();
  const original = rows();
  expect(await api.resolveUserChannelIdentity(1, 'feishu')).toEqual(mapping);
  await expect(api.upsertUserChannelIdentity({ ...mapping, userId: 2 })).rejects.toThrow('conflict');
  await expect(api.upsertUserChannelIdentity({ ...mapping, externalId: 'on_wrong' })).rejects.toThrow();
  await expect(api.upsertUserChannelIdentity({ ...mapping, externalId: 'invalid' })).rejects.toThrow();
  roles.set('3', []);
  await expect(api.upsertUserChannelIdentity({ ...mapping, userId: 3, externalId: 'ou_extra' })).rejects.toThrow();
  const next = { ...mapping, externalIdType: 'union_id', externalId: 'on_demo' } as const;
  await api.upsertUserChannelIdentity(next);
  expect(rows()).toEqual(original);
  expect(await api.resolveUserChannelIdentity(1)).toEqual(next);
});

it('probes only declared host columns and trusted authenticator UUIDs without backfilling or crossing users', async () => {
  const { db, api, sql } = await setup();
  const findUsers = vi.fn(async () => [{ feishuOpenId: 'ou_host' }]);
  const findAuth = vi.fn(async () => [
    { userId: 2, authenticator: 'feishu', uuid: 'ou_other' },
    { userId: 1, authenticator: 'other', uuid: 'ou_wrong' },
    { userId: 1, authenticator: 'lark', uuid: 'invalid' },
    { userId: 1, authenticator: 'workbench-oidc', uuid: 'on_host' },
  ]);
  const original = db.getCollection.bind(db);
  vi.spyOn(db, 'getCollection').mockImplementation(name => {
    const result = original(name);
    Object.assign(result.model, name === 'users' ?
      { rawAttributes: { id: {}, feishuOpenId: {} }, findAll: findUsers } : { findAll: findAuth });
    return result;
  });
  expect(await api.resolveUserChannelIdentity(1)).toMatchObject({ externalId: 'ou_host', externalIdType: 'open_id' });
  expect(findUsers).toHaveBeenCalledWith(expect.objectContaining({ attributes: ['feishuOpenId'], where: { id: '1' } }));
  expect(findAuth).not.toHaveBeenCalled();
  findUsers.mockResolvedValue([]);
  expect(await api.resolveUserChannelIdentity(1)).toMatchObject({ externalId: 'on_host', externalIdType: 'union_id' });
  expect(sql.prepare('SELECT id FROM sw_user_channel_identities').all()).toEqual([]);
  await api.upsertUserChannelIdentity({ ...mapping, userId: 2, externalId: 'on_host', externalIdType: 'union_id' });
  expect(await api.resolveUserChannelIdentity(1)).toBeNull();
  await api.upsertUserChannelIdentity(mapping);
  expect(await api.resolveUserChannelIdentity(1)).toEqual(mapping);
  expect(findAuth).toHaveBeenCalledTimes(2);
});

it('sends schema 2.0 cards to allowlisted local or external IDs and refreshes the cached token early', async () => {
  const { api, audits, sql } = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  enable('2, 1');
  env.NOCOBASE_OIDC_APP_BASE_URL = 'https://example.com';
  await api.upsertUserChannelIdentity(mapping);
  const result = await api.send(input);
  expect(result.status).toBe('sent');
  expect(request.mock.calls.map(([url]) => url)).toEqual([authUrl, messageUrl + 'open_id']);
  expect(body(0)).toEqual({ app_id: 'mock-app', app_secret: 'mock-secret' });
  expect(request.mock.calls[1]![1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer mock-first' } });
  expect(body(1)).toMatchObject({ receive_id: 'ou_demo', msg_type: 'interactive', uuid: result.id });
  expect(JSON.parse(body(1).content)).toMatchObject({
    schema: '2.0', header: { template: 'indigo', title: { content: input.title } },
    body: { elements: [{ text: { content: input.summary } }, { tag: 'button', text: { content: '前往工作台处理' },
      behaviors: [{ type: 'open_url', default_url: 'https://example.com/tasks/1' }] }] },
  });
  expect(audits()).toEqual([{ domain: 'tasks', eventType: 'mention', objectId: 'task-1', recipientUserId: '1',
    effectiveRecipientUserId: '1', deliveryMode: 'sent', externalIdType: 'open_id', hasExternalId: true }]);
  env.NOCOBASE_OIDC_APP_BASE_URL = 'javascript:invalid';
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = 'ou_demo';
  vi.advanceTimersByTime(59_000);
  expect((await api.send({ ...input, dedupeKey: 'second' })).status).toBe('sent');
  expect(JSON.parse(body(2).content).body.elements).toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(3);
  env.WORKBENCH_NOTIFY_FEISHU_ALLOW_ALL = 'true';
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = '';
  vi.advanceTimersByTime(1_000);
  request.mockResolvedValueOnce(grant('mock-second'));
  expect((await api.send({ ...input, dedupeKey: 'third' })).status).toBe('sent');
  expect(request.mock.calls[3]![0]).toBe(authUrl);
  expect(request.mock.calls[4]![1].headers).toMatchObject({ Authorization: 'Bearer mock-second' });
  expect(JSON.stringify(sql.prepare('SELECT * FROM sw_governance_audit_logs').all())).not.toMatch(/ou_demo|mock-|Pending/);
});

it('gates a delegated approval on the effective recipient and sends to the matching union ID', async () => {
  const { api, session, audits } = await setup();
  enable('1,ou_demo');
  await api.upsertUserChannelIdentity(mapping);
  await api.upsertUserChannelIdentity({ ...mapping, userId: 2, externalId: 'on_delegate', externalIdType: 'union_id' });
  await session('delegationsCreate', { delegateUserId: '2', domains: ['tasks'],
    startsAt: '2020-01-01T00:00:00Z', endsAt: '2090-01-01T00:00:00Z' });
  const approval = { ...input, eventType: 'approval_request' } as const;
  expect((await api.send(approval)).status).toBe('suppressed');
  expect(request).not.toHaveBeenCalled();
  env.WORKBENCH_NOTIFY_FEISHU_ALLOWLIST = 'on_delegate';
  expect((await api.send({ ...approval, dedupeKey: 'delegate' })).status).toBe('sent');
  expect(request.mock.calls[1]![0]).toBe(messageUrl + 'union_id');
  expect(body(1).receive_id).toBe('on_delegate');
  expect(JSON.parse(body(1).content).header.template).toBe('orange');
  expect(audits().at(-1)).toMatchObject({ recipientUserId: '1', effectiveRecipientUserId: '2', externalIdType: 'union_id' });
});

it.each([230013, 230006, 230001, 230002, 99991672])('stops after permanent message error %i', async code => {
  const { api, audits, sql } = await setup();
  enable();
  vi.useFakeTimers({ toFake: ['Date'] });
  await api.upsertUserChannelIdentity(mapping);
  request.mockResolvedValueOnce(grant()).mockResolvedValueOnce(response({ code, msg: 'mock-private' }, code === 230013 ? 200 : 400));
  const failed = await api.send(input);
  expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
  expect(sql.prepare('SELECT status,retry_count,next_attempt_at,error_message FROM sw_notification_deliveries').get())
    .toEqual({ status: 'failed', retry_count: 1, next_attempt_at: null, error_message: `Delivery failed (feishu_${code})` });
  expect(audits()).toEqual([{
    domain: input.domain, eventType: input.eventType, deliveryMode: 'failed', externalIdType: 'open_id',
    hasExternalId: true, errorCode: `feishu_${code}`, permanent: true,
  }]);
  vi.advanceTimersByTime(86_400_000);
  expect(await api.dispatchDue()).toEqual([]);
  expect(await api.send(input)).toEqual(failed);
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  { code: 99991663, status: 400, errorCode: 'feishu_99991663' },
  { code: 99991664, status: 400, errorCode: 'feishu_99991664' },
  { code: 0, status: 500, errorCode: 'feishu_failed' },
  { code: 230013, status: 503, errorCode: 'feishu_230013' },
])('evicts the token on $status/$code and retries with a stable message UUID', async ({ code, status, errorCode }) => {
  const { api, audits, sql } = await setup();
  enable();
  vi.useFakeTimers({ toFake: ['Date'] });
  await api.upsertUserChannelIdentity(mapping);
  request.mockResolvedValueOnce(grant()).mockResolvedValueOnce(response({ code, msg: 'mock-private' }, status));
  const failed = await api.send(input);
  expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
  expect(await api.dispatchDue()).toEqual([]);
  expect(sql.prepare('SELECT error_message,next_attempt_at FROM sw_notification_deliveries').get()).toEqual({
    error_message: `Delivery failed (${errorCode})`, next_attempt_at: new Date(Date.now() + 30_000).toISOString(),
  });
  expect(audits()[0]).toMatchObject({ errorCode, permanent: false });
  vi.advanceTimersByTime(30_000);
  expect(await api.dispatchDue()).toEqual([{ ...failed, status: 'sent' }]);
  expect(request.mock.calls[2]![0]).toBe(authUrl);
  expect(body(3).uuid).toBe(failed.id);
  expect(sql.prepare('SELECT error_message,next_attempt_at FROM sw_notification_deliveries').get())
    .toEqual({ error_message: null, next_attempt_at: null });
  expect(audits().map(row => row.deliveryMode)).toEqual(['failed', 'sent']);
  expect(JSON.stringify(audits())).not.toMatch(/ou_demo|mock-/);
});

it('keeps authentication errors retryable and rejects untrusted message codes', async () => {
  const { api, audits, sql } = await setup();
  enable();
  vi.useFakeTimers({ toFake: ['Date'] });
  await api.upsertUserChannelIdentity(mapping);
  request.mockResolvedValueOnce(response({ code: 230013, msg: 'mock-private' }))
    .mockResolvedValueOnce(grant()).mockResolvedValueOnce(response({ code: '230013 mock-private' }));
  const failed = await api.send(input);
  const row = () => sql.prepare('SELECT error_message,next_attempt_at FROM sw_notification_deliveries').get();
  expect(row()).toEqual({ error_message: 'Delivery failed (feishu_auth_230013)',
    next_attempt_at: new Date(Date.now() + 30_000).toISOString() });
  expect(audits()[0]).toMatchObject({ errorCode: 'feishu_auth_230013', permanent: false });
  vi.advanceTimersByTime(30_000);
  expect(await api.dispatchDue()).toEqual([{ ...failed, retryCount: 2 }]);
  expect(request.mock.calls[1]![0]).toBe(authUrl);
  expect(row()).toEqual({ error_message: 'Delivery failed (feishu_failed)',
    next_attempt_at: new Date(Date.now() + 60_000).toISOString() });
  expect(audits()[1]).toMatchObject({ errorCode: 'feishu_failed', permanent: false });
  expect(JSON.stringify(audits())).not.toMatch(/ou_demo|mock-/);
});

it('keeps the generic error and exponential retry limit for unknown adapter failures', async () => {
  const { api, sql } = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  const adapter = vi.fn(async () => { throw new Error('mock-private'); });
  api.registerChannelAdapter('im_card', adapter);
  const failed = await api.send({ ...input, channel: 'im_card' });
  expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
  expect(sql.prepare('SELECT error_message FROM sw_notification_deliveries').get()?.error_message).toBe('Delivery failed');
  for (let attempt = 1; attempt < 6; attempt++) {
    vi.advanceTimersByTime(30_000 * 2 ** (attempt - 1) - 1);
    expect(await api.dispatchDue()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(await api.dispatchDue()).toEqual([{ ...failed, retryCount: attempt + 1 }]);
  }
  expect(sql.prepare('SELECT error_message,next_attempt_at FROM sw_notification_deliveries').get())
    .toEqual({ error_message: 'Delivery failed', next_attempt_at: null });
  expect(adapter).toHaveBeenCalledTimes(6);
});

it('retries transport and API failures without leaking upstream details, then respects a disabled gate', async () => {
  const { api, sql } = await setup();
  enable();
  vi.useFakeTimers({ toFake: ['Date'] });
  await api.upsertUserChannelIdentity(mapping);
  request.mockRejectedValueOnce(new Error('mock-private')).mockResolvedValueOnce(grant())
    .mockResolvedValueOnce(response({ code: 2, msg: 'mock-private' }));
  const failed = await api.send(input);
  expect(failed.status).toBe('failed');
  expect(sql.prepare('SELECT error_message FROM sw_notification_deliveries').get()?.error_message)
    .toBe('Delivery failed (feishu_auth_failed)');
  vi.advanceTimersByTime(30_000);
  expect(await api.dispatchDue()).toEqual([{ ...failed, retryCount: 2 }]);
  env.WORKBENCH_NOTIFY_FEISHU_ENABLED = 'false';
  vi.advanceTimersByTime(60_000);
  expect(await api.dispatchDue()).toEqual([{ ...failed, status: 'suppressed', retryCount: 2 }]);
  expect(sql.prepare('SELECT sent_at,next_attempt_at,error_message FROM sw_notification_deliveries').get())
    .toEqual({ sent_at: null, next_attempt_at: null, error_message: null });
  expect(request).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(sql.prepare('SELECT * FROM sw_governance_audit_logs').all())).not.toMatch(/ou_demo|mock-/);
});
