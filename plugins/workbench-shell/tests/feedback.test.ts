import { randomInt, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { MCP_DOMAIN_COVERAGE_MANIFEST, serverAttachments, serverMcpRegistry } from '../src/server';
import { FEEDBACK_COLLECTION } from '../src/server/feedback';
import type { FeedbackItem } from '../src/shared/feedback';
import { notificationBindings } from '../src/shared/server-registry';
import { shellFixture, type Issued } from './shell-fixture';

const report = { domainId: 'demo', category: 'bug', description: 'Unable to save' };
const next = async () => undefined;
const codeIndex = 'CREATE UNIQUE INDEX IF NOT EXISTS sw_feedback_items_code_uidx ON sw_feedback_items (code)';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});

it('declares both unique code constraints and skips the PostgreSQL guard on SQLite', async () => {
  const { definitions, indexes, sequelize, session, events } = await shellFixture();
  expect(definitions.get(FEEDBACK_COLLECTION)).toContainEqual(expect.objectContaining({ name: 'code', unique: true }));
  expect(indexes.get(FEEDBACK_COLLECTION)).toContainEqual({
    name: 'sw_feedback_items_code_uidx', fields: ['code'], unique: true,
  });
  const query = vi.spyOn(sequelize, 'query');
  events.emit('afterSync');
  await session('feedbackCreate', report);
  expect(query.mock.calls.map(([sql]) => sql)).not.toContain(codeIndex);
});

it('repairs a missing PostgreSQL code index before the first transaction and retries duplicate codes', async () => {
  const { sql, sequelize, session } = await shellFixture();
  // Reproduce a synced table with no uniqueness on code in the in-memory database.
  sql.exec(`CREATE TABLE legacy_feedback AS SELECT * FROM sw_feedback_items;
    DROP TABLE sw_feedback_items;
    ALTER TABLE legacy_feedback RENAME TO sw_feedback_items;`);
  sequelize.getDialect = () => 'postgres';
  const query = vi.spyOn(sequelize, 'query');
  const transaction = vi.spyOn(sequelize, 'transaction');
  const suffix = vi.mocked<(max: number) => number>(randomInt);
  suffix.mockReturnValueOnce(1).mockReturnValueOnce(1).mockReturnValueOnce(2);
  const first = await session<FeedbackItem>('feedbackCreate', report);
  const second = await session<FeedbackItem>('feedbackCreate', report);
  expect(query.mock.calls[0]).toEqual([codeIndex]);
  expect(query.mock.invocationCallOrder[0]).toBeLessThan(transaction.mock.invocationCallOrder[0]!);
  expect(query.mock.calls.filter(([statement]) => statement === codeIndex)).toHaveLength(1);
  const inserts = query.mock.calls.filter(([statement]) => statement.includes('ON CONFLICT (code) DO NOTHING'));
  expect(inserts.map(([, options]) => options?.bind?.[1])).toEqual([first.code, first.code, second.code]);
  expect(second.code).not.toBe(first.code);
  expect(sql.prepare('SELECT code FROM sw_feedback_items ORDER BY code').all())
    .toEqual([{ code: first.code }, { code: second.code }]);
});

it('shares pending afterSync DDL with feedback creation and retries after failure outside the transaction', async () => {
  const { sequelize, events, session } = await shellFixture();
  sequelize.getDialect = () => 'postgres';
  const query = vi.spyOn(sequelize, 'query').mockRejectedValueOnce(new Error('Index unavailable'));
  const transaction = vi.spyOn(sequelize, 'transaction');
  events.emit('afterSync');
  expect(query.mock.calls).toEqual([[codeIndex]]);
  await expect(session('feedbackCreate', report)).rejects.toThrow('500');
  expect(transaction).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(1);
  await expect(session('feedbackCreate', report)).resolves.toMatchObject({ description: report.description });
  expect(query.mock.calls[1]).toEqual([codeIndex]);
  expect(transaction).toHaveBeenCalledTimes(1);
});

it('exposes only scoped session actions and rejects invalid methods, missing roles and forged reporters', async () => {
  const { guard, allow, context, actions, session, roles, sql } = await shellFixture();
  const names = ['feedbackCreate', 'feedbackListMine', 'feedbackList', 'feedbackGet', 'feedbackTriage'];
  expect(allow).toHaveBeenCalledWith('workbenchShell', names, 'loggedIn');
  for (const name of names) {
    const method = ['feedbackCreate', 'feedbackTriage'].includes(name) ? 'POST' : 'GET';
    await expect(actions[name]!({ ...context(name, method), state: undefined }, next)).rejects.toThrow('401');
    await expect(actions[name]!(context(name, method === 'GET' ? 'POST' : 'GET'), next)).rejects.toThrow('405');
  }
  for (const resourceName of [FEEDBACK_COLLECTION, 'users.' + FEEDBACK_COLLECTION]) {
    await expect(guard({ ...context('list', 'GET'), action: { resourceName } }, next)).rejects.toThrow('403');
  }
  for (const patch of [{ reporterUserId: '3' }, { category: 'unknown' }, { description: '  ' },
    { description: 'x'.repeat(4001) }, { attachmentIds: Array.from({ length: 4 }, () => randomUUID()) }]) {
    await expect(session('feedbackCreate', { ...report, ...patch })).rejects.toThrow('400');
  }
  roles.delete('1');
  await expect(session('feedbackCreate', report)).rejects.toThrow('403');
  expect(sql.prepare('SELECT * FROM sw_feedback_items').all()).toEqual([]);
});

it('assigns a unique dated code and bounds and sanitizes nested context before storage', async () => {
  const { session, sql } = await shellFixture();
  const phone = '138' + '0000' + '0000';
  const recentErrors = [...Array(11).fill('Failed'), {
    detail: ['Bearer test-private', 'Cookie: sid=hidden', { apiKey: 'hidden', phone, message: 'user@example.org' }],
  }];
  const created = await session<FeedbackItem>('feedbackCreate', {
    ...report, context: { path: '/demo?token=hidden', viewport: { width: 960, height: 720 },
      workbenchTitle: 'Demo', theme: 'dark', userAgent: 'a'.repeat(700), recentErrors },
  });
  expect(created).toMatchObject({
    id: expect.stringMatching(/^[a-f0-9-]{36}$/), code: expect.stringMatching(/^FB-\d{8}-[A-Z0-9]{4}$/),
    status: 'open', reporterUserId: '1', reporterRoles: ['member'], context: { path: '/demo', workbenchTitle: 'Demo' },
  });
  expect(created.context.userAgent).toHaveLength(512);
  expect(created.context.recentErrors).toHaveLength(10);
  const stored = String(sql.prepare('SELECT context_json FROM sw_feedback_items').get()!.context_json);
  expect(JSON.parse(stored)).toEqual(created.context);
  expect(stored).toContain('[redacted]');
  for (const value of ['hidden', 'test-private', phone, 'example.org', 'apiKey']) expect(stored).not.toContain(value);
  const other = await session<FeedbackItem>('feedbackCreate', report);
  expect(other.code).not.toBe(created.code);
  expect(sql.prepare("SELECT name FROM pragma_index_list('sw_feedback_items') WHERE [unique]=1").all())
    .toContainEqual({ name: 'sw_feedback_items_code_uidx' });
});

it('checks image type, ownership, domain and deletion for uploads, reads and binding', async () => {
  const { app, session, context, sql } = await shellFixture();
  const api = serverAttachments(app);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const files = new Map<string, Uint8Array>();
  api.useStorage({
    read: async key => files.get(key),
    async putIfAbsent(key, data) {
      if (files.has(key)) return false;
      files.set(key, data);
      return true;
    },
    async remove(key) { files.delete(key); },
  });
  const scope = { domain: 'feedback', entityType: 'feedback_item', entityId: 'draft' };
  const upload = { ...scope, filename: 'example.png', mimeType: 'image/png', contentBase64: png.toString('base64') };
  const owner = context('upload', 'POST');
  const other = context('read', 'GET', {}, '2');
  const admin = context('read', 'GET', {}, '3', 'admin');
  await expect(api.register(owner, { ...upload, entityType: 'other' })).rejects.toMatchObject({ status: 403 });
  await expect(api.register(owner, { ...upload, mimeType: 'text/plain', contentBase64: 'YWJj' }))
    .rejects.toMatchObject({ status: 403 });
  const { id } = await api.register(owner, upload);
  const input = { ...report, attachmentIds: [id] };
  expect(await api.list(owner, scope)).toMatchObject({ items: [{ id }] });
  expect(await api.list(other, scope)).toMatchObject({ items: [] });
  for (const action of ['get', 'thumbnail', 'delete'] as const) {
    await expect(api[action](other, { id })).rejects.toMatchObject({ status: 403 });
  }
  expect(await api.get(admin, { id })).toMatchObject({ record: { id } });
  expect(await api.thumbnail(admin, { id })).toMatchObject({ status: 'unsupported' });
  await expect(session('feedbackCreate', input, '2')).rejects.toThrow('403');
  await expect(session('feedbackCreate', input, '3', 'admin')).rejects.toThrow('403');
  await expect(session('feedbackCreate', { ...input, attachmentIds: [randomUUID()] })).rejects.toThrow('403');
  sql.exec("UPDATE sw_attachments SET domain='other'");
  await expect(session('feedbackCreate', input)).rejects.toThrow('403');
  sql.exec("UPDATE sw_attachments SET domain='feedback'");
  expect(await session('feedbackCreate', input)).toMatchObject({ attachmentIds: [id] });
  await api.delete(admin, { id });
  await expect(session('feedbackCreate', input)).rejects.toThrow('403');
  expect(sql.prepare('SELECT id FROM sw_feedback_items').all()).toEqual([{ id: expect.any(String) }]);
});

it('isolates reads, enforces active admin grants and counts statuses within the filtered scope', async () => {
  const { session } = await shellFixture();
  const { id, code } = await session<FeedbackItem>('feedbackCreate', report);
  await session('feedbackCreate', { ...report, description: 'Save 50%' }, '2');
  await session('feedbackCreate', { ...report, domainId: 'other', category: 'suggestion' }, '2');
  await expect(session('feedbackGet', { id }, '2')).rejects.toThrow('403');
  await expect(session('feedbackList')).rejects.toThrow('403');
  await expect(session('feedbackList', {}, '3', 'member')).rejects.toThrow('403');
  await expect(session('feedbackTriage', { id, status: 'closed' })).rejects.toThrow('403');
  expect(await session('feedbackGet', { id })).toMatchObject({ id });
  expect(await session('feedbackGet', { id }, '3', 'admin')).toMatchObject({ id });
  for (const limit of [0, 51, '1.5']) await expect(session('feedbackListMine', { limit })).rejects.toThrow('400');
  expect(await session('feedbackListMine')).toMatchObject({ total: 1, items: [{ id }] });
  expect(await session('feedbackListMine', { limit: '1' }, '2')).toMatchObject({ total: 2, hasMore: true });
  expect(await session('feedbackListMine', {}, '3', 'admin')).toMatchObject({ total: 0 });
  const list = (query: object) => session('feedbackList', { ...query }, '3', 'admin');
  await session('feedbackTriage', { id, status: 'in_progress' }, '3', 'admin');
  expect(await list({ domainId: 'demo', status: 'in_progress', q: 'save' })).toMatchObject({
    total: 1, items: [{ id }], summary: { in_progress: 1, open: 1, closed: 0, resolved: 0 },
  });
  expect(await list({ q: code })).toMatchObject({ total: 1, items: [{ id }] });
  expect(await list({ q: '%' })).toMatchObject({ total: 1 });
  expect(await list({ category: 'suggestion' })).toMatchObject({ total: 1, items: [{ domainId: 'other' }] });
  expect(await list({ limit: 1, offset: 2 })).toMatchObject({ total: 3, hasMore: false });
});

it('audits changes atomically, rejects stale versions and notifies distinct targeted recipients after commit', async () => {
  const { session, roles, sql } = await shellFixture();
  roles.set('1', ['member', 'demo_admin']);
  roles.set('2', ['demo_admin', 'root']);
  roles.set('3', ['admin', 'root']);
  roles.set('4', ['other_admin']);
  const { id, updatedAt } = await session<FeedbackItem>('feedbackCreate', report);
  const deliveries = () => sql.prepare('SELECT recipient_user_id,event_type FROM sw_notification_deliveries ORDER BY recipient_user_id').all();
  expect(deliveries()).toEqual([
    { recipient_user_id: '2', event_type: 'reminder' }, { recipient_user_id: '3', event_type: 'reminder' },
  ]);
  const change = { id, status: 'resolved', resolutionNote: 'Fixed', assigneeUserId: '2', expectedUpdatedAt: updatedAt };
  const result = await session<FeedbackItem>('feedbackTriage', change, '3', 'admin');
  expect(result).toMatchObject({ id, status: 'resolved', resolvedBy: '3', resolvedAt: result.updatedAt,
    assigneeUserId: '2', resolutionNote: 'Fixed' });
  expect(deliveries()[0]).toEqual({ recipient_user_id: '1', event_type: 'status_change' });
  await expect(session('feedbackTriage', change, '3', 'admin')).rejects.toThrow('409');
  const logs = sql.prepare("SELECT * FROM sw_governance_audit_logs WHERE target_type='feedback_item' ORDER BY id").all();
  expect(logs).toMatchObject([{ action: 'feedbackCreate', actor_user_id: 1, target_id: id },
    { action: 'feedbackTriage', actor_user_id: 3, target_id: id }]);
  expect(JSON.parse(String(logs[1]!.before_json)).status).toBe('open');
  expect(JSON.parse(String(logs[1]!.after_json)).status).toBe('resolved');
  expect(JSON.stringify(logs)).not.toContain(report.description);
  sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON sw_governance_audit_logs BEGIN SELECT RAISE(ABORT,'failed'); END");
  await expect(session('feedbackTriage', { id, status: 'closed' }, '3', 'admin')).rejects.toThrow('500');
  await expect(session('feedbackCreate', report)).rejects.toThrow('500');
  expect(sql.prepare('SELECT status FROM sw_feedback_items').all()).toEqual([{ status: 'resolved' }]);
  expect(deliveries()).toHaveLength(3);
});

it('keeps committed reports and status changes when delivery fails', async () => {
  const { session, app, roles } = await shellFixture();
  roles.set('2', ['demo_admin']);
  const attempts: string[] = [];
  notificationBindings(app).service!.send = async input => {
    attempts.push(String(input.recipientUserId));
    throw new Error('Unavailable');
  };
  const { id } = await session<FeedbackItem>('feedbackCreate', report);
  await session('feedbackTriage', { id, status: 'closed' }, '3', 'admin');
  expect(await session('feedbackGet', { id })).toMatchObject({ status: 'closed', resolvedBy: '3' });
  expect(attempts).toEqual(['2', '1']);
});

it('enforces personal and administrator scope across all four MCP tools, including revoked grants', async () => {
  const { issue, rpc, session, app, roles } = await shellFixture();
  const { token } = await issue();
  const { token: admin } = await session<Issued>('mcpCreateKey', { name: 'Local', ttlDays: 30 }, '3', 'admin');
  const [list, get, create, triage] = MCP_DOMAIN_COVERAGE_MANIFEST.domains.feedback;
  const call = (key: string, name: string, args = {}) => rpc(key, {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
  });
  async function result(key: string, name: string, args = {}) {
    const { status, body } = await call(key, name, args);
    expect(status).toBe(200);
    return JSON.parse((body as { result: { content: [{ text: string }] } }).result.content[0].text);
  }
  const { id } = await result(token, create, report);
  const other = await session<FeedbackItem>('feedbackCreate', report, '2');
  expect(await result(token, list)).toMatchObject({ items: [{ id }], total: 1, summary: { open: 1 } });
  expect(await result(admin, list)).toMatchObject({ total: 2 });
  expect(await result(token, get, { id })).toMatchObject({ reporterUserId: '1' });
  expect(await call(token, get, { id: other.id })).toMatchObject({ body: { error: {} } });
  expect(await result(admin, get, { id: other.id })).toMatchObject({ reporterUserId: '2' });
  expect(await call(token, triage, { id, status: 'closed' })).toMatchObject({ status: 403 });
  expect(await result(admin, triage, { id, status: 'closed' })).toMatchObject({ resolvedBy: '3' });
  const actor = { userId: '3', roles: ['admin'], numericUserId: 3, displayName: '', keyName: '', keyId: '', keyPrefix: '' };
  const tool = serverMcpRegistry(app).resolveTool(triage, actor);
  if (tool.status !== 'ok') throw new Error('Missing feedback triage tool');
  roles.set('3', ['member']);
  await expect(tool.tool.execute({ id, status: 'open' }, { actor, signal: new AbortController().signal }))
    .rejects.toMatchObject({ status: 403 });
  expect(await call(admin, triage, { id, status: 'open' })).toMatchObject({ status: 403 });
  expect(await result(admin, list)).toMatchObject({ total: 0 });
});
