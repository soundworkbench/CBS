import { createHash, createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalQuery, canonicalRequest, createNonceStore, sign } from '../src/server/workpartner-auth';
import { checkedSource, isPublicAddress } from '../src/server/workpartner-attachments';
import { CALL_PATH, TOOLS_PATH } from '../src/server/workpartner-http';
import type { Row } from './deal-fixture';
import { CLIENT, partnerFixture, SYNTHETIC_KEY, union, type PartnerFixture } from './workpartner-fixture';

let f: PartnerFixture;
beforeAll(async () => { f = await partnerFixture(); }, 30_000);
beforeEach(() => f.start());
afterAll(() => f.pg.close());

const failure = (status: number, code: string) => ({ status, body: { error: { code } } });

describe('signature', () => {
  it('signs exactly nine lines with the plain text of the key', () => {
    const body = Buffer.from('{"tool":"示例"}');
    const canonical = canonicalRequest({ method: 'post', path: CALL_PATH, query: 'b=2&a=&b=1&a=x%20y&c=%2A', body },
      { clientId: CLIENT, timestamp: '1700000000', nonce: 'n'.repeat(16), unionId: union(4) });
    expect(canonical.split('\n')).toEqual(['v1', 'POST', CALL_PATH, 'a=&a=x%20y&b=1&b=2&c=%2A', CLIENT, '1700000000', 'n'.repeat(16),
      union(4), createHash('sha256').update(body).digest('hex')]);
    expect(sign(SYNTHETIC_KEY, canonical)).toBe(createHmac('sha256', SYNTHETIC_KEY).update(canonical).digest('hex'));
    expect(sign(SYNTHETIC_KEY, canonical)).not.toBe(createHmac('sha256', Buffer.from(SYNTHETIC_KEY, 'hex')).update(canonical).digest('hex'));
    const empty = canonicalRequest({ method: 'GET', path: TOOLS_PATH, query: '', body: Buffer.alloc(0) },
      { clientId: CLIENT, timestamp: '1', nonce: 'n', unionId: 'u' }).split('\n');
    expect(empty).toHaveLength(9);
    expect(empty[3]).toBe('');
    expect(empty[8]).toBe(createHash('sha256').digest('hex'));
    expect(canonicalQuery("k=!'()*~&k=+")).toBe('k=%20&k=%21%27%28%29%2A~');
  });

  it('lists the three tools and leaves every other path alone', async () => {
    const { status, body } = await f.send({ query: 'z=1&a=2' });
    expect(status).toBe(200);
    expect((body.tools as Row[]).map(tool => tool.name)).toEqual(['crm_resolve_and_draft_followup', 'crm_commit_followup', 'crm_undo_followup']);
    await expect(f.send({ path: '/api/crmWorkbench:access' })).resolves.toMatchObject({ passed: true });
    await expect(f.send({ method: 'POST' })).resolves.toMatchObject(failure(405, 'METHOD_NOT_ALLOWED'));
  });

  it('answers 401 without a valid, fresh and unused signature', async () => {
    const unsigned = Object.fromEntries(['client-id', 'timestamp', 'nonce', 'signature'].map(name => ['x-partner-' + name, undefined]));
    await expect(f.send({ headers: { ...unsigned, 'x-user-union-id': undefined } })).resolves.toMatchObject({ status: 401 });
    // A plain union ID proves nothing.
    await expect(f.send({ headers: unsigned })).resolves.toMatchObject(failure(401, 'PARTNER_UNAUTHENTICATED'));
    await expect(f.send({ headers: { 'x-user-union-id': union(1) } })).resolves.toMatchObject(failure(401, 'PARTNER_SIGNATURE_INVALID'));
    await expect(f.send({ headers: { 'x-partner-signature': 'v1=' + '0'.repeat(64) } })).resolves.toMatchObject({ status: 401 });
    await expect(f.send({ headers: { 'x-partner-client-id': 'other-client' } })).resolves.toMatchObject({ status: 401 });
    await expect(f.send({ nonce: 'short' })).resolves.toMatchObject({ status: 401 });
    const moved = (seconds: number) => new Date(f.state.clock.getTime() + seconds * 1_000);
    for (const seconds of [-301, 301]) {
      await expect(f.send({ at: moved(seconds) })).resolves.toMatchObject(failure(401, 'PARTNER_REQUEST_EXPIRED'));
    }
    for (const seconds of [-300, 300]) await expect(f.send({ at: moved(seconds) })).resolves.toMatchObject({ status: 200 });
    const nonce = 'synthetic-nonce-0001';
    const answers = await Promise.all([f.send({ nonce }), f.send({ nonce })]);
    expect(answers.map(answer => answer.status).sort()).toEqual([200, 401]);
    await expect(f.send({ nonce })).resolves.toMatchObject(failure(401, 'PARTNER_REQUEST_REPLAYED'));
  });

  it('accepts blanks around a header and keeps a nonce used after a refused request', async () => {
    await expect(f.send({ headers: { 'x-user-union-id': '  ' + union(4) + ' ' } })).resolves.toMatchObject({ status: 200 });
    const nonce = 'synthetic-nonce-0002';
    await expect(f.call('crm_deals_advance', {}, { nonce })).resolves.toMatchObject(failure(403, 'TOOL_NOT_ALLOWED'));
    await expect(f.call('crm_deals_advance', {}, { nonce })).resolves.toMatchObject({ status: 401 });
  });

  it('stays closed with 503 while a required setting is missing or malformed', async () => {
    const wrong: Row[] = [{ CBS_WP_CRM_HMAC_SECRET: undefined }, { CBS_WP_CRM_HMAC_SECRET: 'short' }, { CBS_WP_CRM_HMAC_CLIENT_ID: undefined },
      { CBS_WP_CRM_HMAC_MAX_SKEW_SECONDS: 'soon' }];
    for (const change of wrong) {
      const before = { ...f.env };
      Object.assign(f.env, change);
      await expect(f.send()).resolves.toMatchObject(failure(503, 'PARTNER_AUTH_UNAVAILABLE'));
      Object.assign(f.env, before);
    }
    f.env.CBS_WP_CRM_HMAC_MAX_SKEW_SECONDS = '10';
    await expect(f.send({ at: new Date(f.state.clock.getTime() - 11_000) })).resolves.toMatchObject({ status: 401 });
  });

  it('removes expired nonces only', async () => {
    await f.nonces.consume(CLIENT, 'nonce-that-is-over', 600);
    await f.nonces.consume(CLIENT, 'nonce-still-in-use', 600);
    await f.pg.exec("UPDATE crm_wp_hmac_nonces SET expires_at = now() - interval '1 second' WHERE nonce = 'nonce-that-is-over'");
    await f.nonces.purge();
    expect(await f.rows('SELECT nonce FROM crm_wp_hmac_nonces')).toEqual([{ nonce: 'nonce-still-in-use' }]);
    vi.useFakeTimers();
    try {
      const store = createNonceStore(f.db);
      store.start();
      store.start();
      expect(vi.getTimerCount()).toBe(1);
      store.stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('members', () => {
  it('refuses unknown, unauthorized and read-only members with 403', async () => {
    await expect(f.send({ user: 99 })).resolves.toMatchObject(failure(403, 'IDENTITY_NOT_MAPPED'));
    await expect(f.send({ user: 9 })).resolves.toMatchObject({ status: 403 });
    // A mapping that the directory does not confirm is worth nothing.
    await f.pg.exec("UPDATE sw_user_channel_identities SET user_id = '1' WHERE id = '4'");
    await expect(f.send()).resolves.toMatchObject(failure(403, 'IDENTITY_NOT_MAPPED'));
    await expect(f.send({ user: 5 })).resolves.toMatchObject({ status: 200 });
    await f.configure('platform', 'rbac_policies', { rules: [] });
    await expect(f.send({ user: 5 })).resolves.toMatchObject(failure(403, 'CRM_ACTION_DENIED'));
  });

  it('drafts, continues without any identity argument and takes back', async () => {
    const account = await f.account(4, { name: '上海晨光示例有限公司' });
    const other = await f.account(4, { name: '远山示例有限公司' });
    const text = '今天拜访晨光示例和远山示例，沟通了测试需求。下一步：下周寄送样机';
    const { status, body } = await f.call('crm_resolve_and_draft_followup', { text });
    expect(status).toBe(200);
    const draft = body.result as Row;
    expect(draft).toMatchObject({ status: 'pending', next_action: '下周寄送样机', selected_entity_key: null, replayed: false });
    expect(JSON.stringify(draft.candidates)).not.toContain('晨光示例');

    const { elements } = (draft.card_payload as { body: { elements: Row[] } }).body;
    const values = elements.flatMap(item => (item.behaviors as { value: Row }[] | undefined) ?? []).map(item => item.value);
    expect(values).toHaveLength(4);
    for (const value of values) {
      expect(value).toMatchObject({ tool: 'crm_commit_followup', draft_id: draft.draft_id, owner_union_id: union(4) });
    }
    expect(elements[1]).toMatchObject({ tag: 'select_static', name: 'selected_entity_key', behaviors: [{ value: { action: 'select_entity' } }] });
    expect(values.slice(1).map(value => [value.mode, value.explicit_confirm]))
      .toEqual([['commit', true], ['followup_only', false], ['discard', false]]);

    const commit = { draft_id: draft.draft_id, mode: 'commit', explicit_confirm: true };
    await expect(f.call('crm_commit_followup', commit)).resolves.toMatchObject(failure(422, 'ENTITY_AMBIGUOUS'));
    for (const name of ['union_id', 'owner_union_id']) {
      await expect(f.call('crm_commit_followup', { ...commit, [name]: union(4) })).resolves.toMatchObject({ status: 400 });
    }
    // Another member cannot use the button, even with a signature of their own.
    await expect(f.call('crm_commit_followup', { ...commit, selected_entity_key: 'account:' + account.id }, { user: 5 }))
      .resolves.toMatchObject({ status: 403 });
    const done = await f.call('crm_commit_followup', {
      ...commit, selected_entity_key: 'account:' + account.id, overrides: { selected_entity_key: 'account:' + other.id },
    });
    expect(done).toMatchObject({ status: 200, body: { result: { status: 'committed', entity: { entity_key: 'account:' + other.id } } } });
    expect(await f.follow(account.id)).toBeNull();
    const followup_id = done.body.result!.followup_id;
    await expect(f.call('crm_undo_followup', { followup_id }, { user: 5 })).resolves.toMatchObject({ status: 403 });
    await expect(f.call('crm_undo_followup', { followup_id })).resolves.toMatchObject({ status: 200, body: { result: { status: 'undone' } } });
    expect(await f.follow(other.id)).toBeNull();
  });

  it('answers a repeated request ID with the same draft and logs without content', async () => {
    await f.account(4, { name: '晨光示例有限公司' });
    const mobile = ['138', '0013', '8001'].join('');
    const headers = { 'x-request-id': 'request-0001' };
    const text = '电话沟通晨光示例的报价，联系 ' + mobile;
    const [a, b] = await Promise.all([1, 2].map(() => f.call('crm_resolve_and_draft_followup', { text }, { headers })));
    expect(a.body.result!.draft_id).toBe(b.body.result!.draft_id);
    expect(JSON.stringify(a.body)).not.toContain(mobile);
    await expect(f.call('crm_resolve_and_draft_followup', { text: text + '。' }, { headers })).resolves.toMatchObject(failure(409, 'IDEMPOTENCY_CONFLICT'));
    expect(await f.rows('SELECT draft_id FROM crm_wp_followup_drafts')).toHaveLength(1);

    await f.send({ headers: { 'x-partner-signature': undefined } });
    const log = await f.log();
    expect(log.map(row => row.status)).toEqual(['ok', 'error', 'denied']);
    const written = JSON.stringify(log);
    for (const secret of [mobile, '晨光', union(4), SYNTHETIC_KEY, 'v1=']) expect(written).not.toContain(secret);
  });

  it('rejects malformed and oversized calls and reports attachments as unavailable', async () => {
    await f.account(4, { name: '晨光示例有限公司' });
    const post = (body: string) => f.send({ method: 'POST', path: CALL_PATH, body });
    await expect(post('{')).resolves.toMatchObject(failure(400, 'INVALID_JSON'));
    await expect(post('{"tool":"crm_undo_followup","user":1}')).resolves.toMatchObject({ status: 400 });
    await expect(post(' '.repeat(300_000))).resolves.toMatchObject(failure(413, 'PAYLOAD_TOO_LARGE'));
    const text = '拜访晨光示例并演示方案';
    const attachments = [{ url: 'https://files.example.com/a.png' }];
    await expect(f.call('crm_resolve_and_draft_followup', { text, attachments })).resolves.toMatchObject(failure(503, 'ATTACHMENT_SIGNER_UNAVAILABLE'));
    expect(await f.rows('SELECT draft_id FROM crm_wp_followup_drafts')).toEqual([]);
    await expect(f.call('crm_resolve_and_draft_followup', { text })).resolves.toMatchObject({ status: 200, body: { result: { status: 'pending' } } });
  });
});

describe('reserved attachment check', () => {
  const at = (...addresses: string[]) => async () => addresses.map(address => ({ address }));
  const refused = { status: 400, code: 'ATTACHMENT_SOURCE_FORBIDDEN' };

  it('takes listed HTTPS hosts on public addresses only', async () => {
    const hosts = ['files.example.com'];
    await expect(checkedSource('https://files.example.com/a', hosts, at('8.8.8.8'))).resolves.toMatchObject({ addresses: ['8.8.8.8'], redirect: 'error' });
    for (const url of ['http://files.example.com/a', 'https://other.example.com/a', 'https://files.example.com:8443/a',
      'https://files.example.com.example.net/a', 'file:///a', 'nonsense']) {
      await expect(checkedSource(url, hosts, at('8.8.8.8')), url).rejects.toMatchObject(refused);
    }
    await expect(checkedSource('https://files.example.com/a', hosts, at('8.8.8.8', '10.0.0.1'))).rejects.toMatchObject(refused);
    await expect(checkedSource('https://files.example.com/a', hosts, at())).rejects.toMatchObject(refused);
    for (const address of ['127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::',
      'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '2002:a00:1::', '64:ff9b::a00:1', 'nonsense']) expect(isPublicAddress(address), address).toBe(false);
    expect(isPublicAddress('2606:4700::1')).toBe(true);
  });
});
