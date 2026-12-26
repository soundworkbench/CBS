import { afterEach, expect, it, vi } from 'vitest';
import type { Handler } from '../src/server';
import * as studio from '../src/server/design-studio';
import type { FeedbackItem } from '../src/shared/feedback';
import {
  serverAttachments, serverBlueprintRegistry, serverNotifications, serverSecurityGuard, serverWorkbenchRegistry,
  type AttachmentMetadata, type NotificationAdapter,
} from '../src/shared/server-registry';
import { shellFixture } from './shell-fixture';

type Shell = Awaited<ReturnType<typeof shellFixture>>;
type State = Parameters<Handler>[0]['state'];
const next = async () => undefined;
const base = ['bootstrap', 'pending', 'search', 'preferences', 'runtimeConfig'];
const extensions = [
  'mcp', 'mcpListKeys', 'mcpCreateKey', 'mcpRevokeKey', 'mcpListAudit', 'mcpCatalog',
  'adminListRoles', 'adminListMembers', 'adminSetMemberRoles', 'adminListAllowlist', 'adminUpsertAllowlist',
  'adminToggleAllowlist', 'adminAuditOverview', 'adminPlatformOverview', 'adminDriftAudit',
  'adminUpsertRoleException', 'adminRevokeRoleException',
  'attachmentsList', 'attachmentsRegister', 'attachmentsGet', 'attachmentsThumbnail', 'attachmentsDelete',
  'delegationsList', 'delegationsCreate', 'delegationsRevoke', 'notificationsList', 'notificationsRemind',
  'notificationsDispatchDue', 'securityGuardEventsList', 'securityGuardSummary',
  'blueprintsList', 'blueprintGet', 'blueprintAsset',
  'feedbackCreate', 'feedbackListMine', 'feedbackList', 'feedbackGet', 'feedbackTriage',
  'platformConfigRuntime', 'platformConfigList', 'platformConfigChange', 'platformConfigHistory', 'platformConfigRollback',
  'studioTicket', 'studioLogout', 'studioExchange', 'studioAuthorize',
];
const names = [...base, ...extensions];
const publicNames = ['runtimeConfig', 'mcp', 'studioExchange', 'studioAuthorize'];
const sessionNames = names.filter(name => !publicNames.includes(name));
const posts = new Set([
  'preferences', 'mcp', 'mcpCreateKey', 'mcpRevokeKey', 'adminSetMemberRoles', 'adminUpsertAllowlist',
  'adminToggleAllowlist', 'adminUpsertRoleException', 'adminRevokeRoleException', 'attachmentsRegister',
  'attachmentsDelete', 'delegationsCreate', 'delegationsRevoke', 'notificationsRemind', 'notificationsDispatchDue',
  'feedbackCreate', 'feedbackTriage', 'platformConfigChange', 'platformConfigRollback',
  'studioTicket', 'studioExchange', 'studioLogout',
]);
const member = { currentUser: { id: '1' }, currentRole: 'member' };
const editor = { ...member, currentRole: 'editor' };
const dispatcher = 'shell_notifications_dispatcher';
const dispatchKey = { currentUser: { id: '3' }, currentRole: 'admin', authTokenRole: dispatcher, isApiKey: true };
const origin = 'https://studio.example.com';
const internal = { 'x-studio-internal-secret': 'test-studio-local' };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function studioFixture() {
  const register = studio.registerDesignStudio;
  vi.spyOn(studio, 'registerDesignStudio').mockImplementationOnce((app, db) => register(app, db, {
    WB_DESIGN_STUDIO_ORIGIN: origin, WB_DESIGN_STUDIO_INTERNAL_SECRET: internal['x-studio-internal-secret'],
    WB_DESIGN_STUDIO_ARTIFACTS: 'alpha,beta',
  }));
  return shellFixture();
}

function request(shell: Shell, name: string, state: State, input: Record<string, unknown> = {}, headers = {}) {
  const post = posts.has(name);
  return { ...shell.context(name, post ? 'POST' : 'GET', post ? input : undefined),
    state, query: post ? {} : input, headers, status: undefined as number | undefined };
}

async function invoke(...args: Parameters<typeof request>) {
  const [shell, name] = args;
  const ctx = request(...args);
  await shell.guard(ctx, () => shell.actions[name]!(ctx, next));
  return ctx;
}

function changes({ sql }: Shell) {
  return sql.prepare('SELECT total_changes() AS n').get()!.n;
}

function audit({ sql }: Shell) {
  return sql.prepare('SELECT * FROM sw_governance_audit_logs ORDER BY id').all();
}

function tool(name: string, args = {}) {
  return { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
}

it('publishes exactly five base and 47 extension actions with one ACL grant apiece', async () => {
  const { app, actions, allow } = await shellFixture();
  expect(base).toHaveLength(5);
  expect(extensions).toHaveLength(47);
  expect(app.resourceManager.define).toHaveBeenCalledOnce();
  const [resource] = app.resourceManager.define.mock.calls[0]!;
  expect(resource.name).toBe('workbenchShell');
  expect([...resource.only].sort()).toEqual([...names].sort());
  expect(Object.keys(actions).sort()).toEqual([...names].sort());
  const grants = allow.mock.calls.flatMap(([resource, actions, access]) =>
    actions.map((name: string) => [resource, name, access]));
  expect(grants.sort()).toEqual(names.map(name =>
    ['workbenchShell', name, publicNames.includes(name) ? 'public' : 'loggedIn']).sort());
});

it('rejects missing sessions at the guard and each protected handler, and rechecks stale grants', async () => {
  const shell = await studioFixture();
  const { guard, actions, roles, logs } = shell;
  const before = changes(shell);
  for (const name of sessionNames) {
    const ctx = request(shell, name, undefined);
    await expect(guard(ctx, next), name).rejects.toThrow(/^401$/);
    await expect(actions[name]!(ctx, next), name).rejects.toThrow(/^401$/);
    expect(ctx.body, name).toBeUndefined();
  }
  expect(changes(shell)).toBe(before);
  roles.delete('1');
  for (const name of sessionNames) {
    // Logout permits a signed-in user to clear grants even after losing their role.
    const state = name === 'studioLogout' ? { ...member, isApiKey: true } : member;
    const input = name === 'notificationsRemind' ? reminder : {};
    await expect(invoke(shell, name, state, input), name).rejects.toThrow(/^403$/);
  }
  const adminNames = sessionNames.filter(name => name.startsWith('admin'));
  const mcpNames = sessionNames.filter(name => name.startsWith('mcp'));
  expect(audit(shell)).toMatchObject(adminNames.map(action => ({ action, status: 'denied', target_id: '' })));
  expect(logs()).toMatchObject(mcpNames.map(tool_name => ({ tool_name, status: 'denied' })));
  expect(changes(shell)).toBe(Number(before) + adminNames.length + mcpNames.length);
});

it('exposes public configuration without granting anonymous RPC or internal studio access', async () => {
  const shell = await studioFixture();
  const config = await invoke(shell, 'runtimeConfig', undefined);
  expect(config.body).toMatchObject({ data: { versionFingerprint: expect.any(String) } });
  expect(config.body).not.toHaveProperty('data.oidc');
  for (const name of ['studioExchange', 'studioAuthorize']) {
    await expect(invoke(shell, name, undefined)).rejects.toThrow(/^403$/);
  }
  expect(await invoke(shell, 'mcp', undefined, tool('shell_notifications_list')))
    .toMatchObject({ status: 401, body: { error: { message: 'Invalid bearer' } } });
  expect(shell.logs()).toMatchObject([{ status: 'denied', action_kind: 'protocol' }]);
});

const domain = { shortName: 'Demo', group: 'strategy' as const, menus: [] };

it('merges two registered inbox sources by round, preferring the viewer over delegated copies', async () => {
  const shell = await shellFixture();
  const registry = serverWorkbenchRegistry(shell.app);
  const common = { dedupeKey: 'demo:approval:42', label: 'Review', count: 2, round: 1 };
  const delegated = { ...common, id: 'delegated', path: '/queue/task', actionableByUserId: '1' };
  const direct = { ...common, id: 'direct', path: '/demo/task', actionableByUserId: '1' };
  const other = { ...direct, id: 'other', actionableByUserId: '2', round: 3 };
  const queue = vi.fn(async () => ({ count: 4, items: [delegated, { ...delegated, round: 2, id: 'again' }] }));
  const demo = vi.fn(async () => ({ count: 4, items: [direct, other] }));
  registry.register({ ...domain, id: 'queue', basePath: '/queue', pendingCountAdapter: queue });
  registry.register({ ...domain, id: 'demo', basePath: '/demo', pendingCountAdapter: demo });
  expect(await shell.session('pending')).toMatchObject({ count: 2, items: [
    { id: 'demo:direct', round: 1, count: 1, actionableByUserId: '1' },
    { id: 'queue:again', round: 2, count: 1, actionableByUserId: '1' },
  ] });
  expect(await shell.session('pending', {}, '2')).toMatchObject({
    count: 1, items: [{ id: 'demo:other', round: 3, count: 1, actionableByUserId: '2' }],
  });
  for (const adapter of [queue, demo]) {
    expect(adapter).toHaveBeenCalledWith({ userId: '1', roles: ['member'] });
    expect(adapter).toHaveBeenCalledWith({ userId: '2', roles: ['member'] });
  }
});

const reminder = { domain: 'demo', channel: 'capture', objectId: 'task-7', recipientUserId: '1',
  title: 'Review', dedupeKey: 'demo:task-7:r1' };

it('dispatches only due rows, recomputes the single hop at expiry and confines even an admin-owned dispatch key', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const shell = await shellFixture();
  const { roles, session, sql } = shell;
  const api = serverNotifications(shell.app);
  const capture = vi.fn<NotificationAdapter>().mockResolvedValue('sent')
    .mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  api.registerChannelAdapter('capture', capture);
  roles.set('3', ['admin', dispatcher]);
  const window = { startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30_000).toISOString(),
    domains: ['demo'], reason: 'Local coverage' };
  const first = await session<{ id: string }>('delegationsCreate', { ...window, delegateUserId: '2' });
  await session('delegationsCreate', { ...window, delegateUserId: '3', endsAt: new Date(Date.now() + 60_000).toISOString() }, '2');
  expect(await api.resolveEffectiveApprover('1', 'demo')).toBe('2');
  expect(await api.resolveEffectiveApprover('2', 'demo')).toBe('3');
  expect(await api.resolveEffectiveApprover('1', 'other')).toBe('1');
  const message = { ...reminder, eventType: 'approval_request' as const };
  const expired = await api.send(message);
  const active = await api.send({ ...message, recipientUserId: '2', dedupeKey: 'demo:task-7:r2' });
  expect([expired, active]).toMatchObject([{ status: 'failed', retryCount: 1 }, { status: 'failed', retryCount: 1 }]);
  capture.mockClear();
  vi.advanceTimersByTime(30_000);
  expect(await api.resolveEffectiveApprover('1', 'demo')).toBe('1');
  expect(await session('delegationsList')).toMatchObject({ items: [{ id: first.id, status: 'expired' }] });
  const dispatch = 'notificationsDispatchDue';
  const before = changes(shell);
  for (const name of names.filter(name => name !== dispatch)) {
    await expect(invoke(shell, name, dispatchKey), name).rejects.toThrow(/^403$/);
  }
  await expect(invoke(shell, dispatch, member)).rejects.toThrow(/^403$/);
  roles.set('3', ['admin']);
  await expect(invoke(shell, dispatch, dispatchKey)).rejects.toThrow(/^403$/);
  expect(changes(shell)).toBe(before);
  expect(capture).not.toHaveBeenCalled();
  roles.set('3', ['admin', dispatcher]);
  expect(await invoke(shell, dispatch, dispatchKey)).toMatchObject({
    status: 200, body: { data: { processed: 2, suppressed: 1, sent: 1, failed: 0 } },
  });
  expect((await invoke(shell, dispatch, dispatchKey)).body).toMatchObject({ data: { processed: 0 } });
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({ id: active.id, effectiveRecipientUserId: '3' }));
  expect(sql.prepare('SELECT * FROM sw_notification_deliveries ORDER BY dedupe_key').all()).toMatchObject([
    { id: expired.id, effective_recipient_user_id: '2', status: 'suppressed', sent_at: null, decision: null },
    { id: active.id, effective_recipient_user_id: '3', status: 'sent', retry_count: 1, decision: null },
  ]);
  expect(audit(shell)).toMatchObject([
    { action: 'delegationsCreate', target_id: first.id, actor_user_id: 1 },
    { action: 'delegationsCreate', actor_user_id: 2 },
  ]);
});

it('returns the same reminder receipt on replay without sending twice or accepting an approval', async () => {
  const shell = await shellFixture();
  const { app, session, sql } = shell;
  const api = serverNotifications(app);
  const capture = vi.fn<NotificationAdapter>().mockResolvedValue('sent');
  const decide = vi.fn(async () => true);
  api.registerChannelAdapter('capture', capture);
  api.registerDomain('demo', { decide });
  const receipt = await session<{ id: string }>('notificationsRemind', reminder);
  expect(receipt).toMatchObject({ status: 'sent', retryCount: 0 });
  const before = changes(shell);
  expect(await session('notificationsRemind', reminder)).toEqual(receipt);
  await expect(session('notificationsRemind', { ...reminder, objectId: 'other' })).rejects.toThrow(/^409$/);
  await expect(session('notificationsRemind', reminder, '2')).rejects.toThrow(/^403$/);
  await expect(api.handleApproval({ state: member }, { id: receipt.id, decision: 'approve' }))
    .rejects.toMatchObject({ status: 403 });
  expect(changes(shell)).toBe(before);
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({ ...reminder, id: receipt.id, eventType: 'reminder' }));
  expect(decide).not.toHaveBeenCalled();
  expect(sql.prepare('SELECT * FROM sw_notification_deliveries').all()).toMatchObject([
    { id: receipt.id, event_type: 'reminder', decision: null, status: 'sent', actor_user_id: '1' },
  ]);
  expect(audit(shell)).toMatchObject([{ action: 'notificationsRemind', target_id: receipt.id, status: 'ok' }]);
});

const png = Buffer.from('89504e470d0a1a0a', 'hex');
const upload = { domain: 'feedback', entityType: 'feedback_item', entityId: 'draft',
  filename: 'sample.png', mimeType: 'image/png', contentBase64: png.toString('base64') };

function memoryFiles(shell: Shell) {
  const api = serverAttachments(shell.app);
  const files = new Map<string, Uint8Array>();
  const read = vi.fn(async (key: string) => files.get(key));
  const putIfAbsent = vi.fn(async (key: string, data: Uint8Array) => {
    if (files.has(key)) return false;
    files.set(key, data);
    return true;
  });
  const remove = vi.fn(async (key: string) => { files.delete(key); });
  api.useStorage({ read, putIfAbsent, remove });
  return { api, read, putIfAbsent, remove };
}

it('rechecks domain access before upload, download and cached thumbnail reads after role loss', async () => {
  const shell = await shellFixture();
  const { api, read, putIfAbsent, remove } = memoryFiles(shell);
  api.registerDomain('demo', { canAccess: actor => actor.roles.includes('editor') });
  api.registerDomain('other', { canAccess: actor => actor.roles.includes('member') });
  const thumbnail = Buffer.concat([png, Buffer.from('preview')]);
  const render = vi.fn(async () => thumbnail);
  api.registerRenderer('image/png', render);
  const input = { ...upload, domain: 'demo', entityType: 'task', entityId: '42', visibility: 'domain' };
  const result = await invoke(shell, 'attachmentsRegister', editor, input);
  const { data } = result.body as { data: AttachmentMetadata };
  expect(data).toMatchObject({ domain: 'demo', entityId: '42', uploadedBy: '1', thumbnailStatus: 'pending' });
  const { id, sha256 } = data;
  expect((await invoke(shell, 'attachmentsGet', editor, { id })).body).toEqual(png);
  expect((await invoke(shell, 'attachmentsThumbnail', editor, { id })).body).toEqual(thumbnail);
  expect(shell.sql.prepare('SELECT * FROM sw_attachments').all()).toMatchObject([
    { id, sha256, storage_key: 'file-' + id, thumbnail_status: 'ready', thumbnail_key: 'thumb-' + sha256 + '-256-png' },
  ]);
  expect(audit(shell)).toMatchObject([{ action: 'attachmentsRegister', actor_user_id: 1, target_id: id }]);
  expect(JSON.parse(String(audit(shell)[0]!.after_json))).toEqual({ domain: 'demo', sha256, sizeBytes: png.length });
  const before = changes(shell);
  read.mockClear();
  await expect(invoke(shell, 'attachmentsRegister', editor, { ...input, domain: 'other' })).rejects.toThrow(/^403$/);
  shell.roles.set('1', ['member']);
  for (const state of [{ ...member, currentUser: { id: '2' } }, member, editor]) {
    await expect(invoke(shell, 'attachmentsRegister', state, input)).rejects.toThrow(/^403$/);
    for (const name of ['attachmentsGet', 'attachmentsThumbnail', 'attachmentsDelete']) {
      await expect(invoke(shell, name, state, { id }), name).rejects.toThrow(/^403$/);
    }
  }
  expect(changes(shell)).toBe(before);
  expect(read).not.toHaveBeenCalled();
  expect(putIfAbsent).toHaveBeenCalledTimes(2);
  expect(remove).not.toHaveBeenCalled();
  expect(render).toHaveBeenCalledOnce();
});

it('binds only the reporter’s upload and commits one version, audit and status event per triage', async () => {
  const shell = await shellFixture();
  const { session, sql, roles, app } = shell;
  memoryFiles(shell);
  roles.set('3', ['admin', 'root', 'demo_admin']);
  const file = await invoke(shell, 'attachmentsRegister', member, upload);
  const attachmentIds = [(file.body as { data: AttachmentMetadata }).data.id];
  const report = { domainId: 'demo', category: 'bug', description: 'Local report', attachmentIds };
  const before = changes(shell);
  await expect(session('feedbackCreate', report, '2')).rejects.toThrow(/^403$/);
  expect(changes(shell)).toBe(before);
  const created = await session<FeedbackItem>('feedbackCreate', report);
  const { id, updatedAt } = created;
  expect(created).toMatchObject({ reporterUserId: '1', status: 'open', attachmentIds });
  const triage = { id, status: 'resolved', assigneeUserId: '2', expectedUpdatedAt: updatedAt, resolutionNote: 'Local fix' };
  const open = changes(shell);
  await expect(session('feedbackTriage', triage, '3', 'member')).rejects.toThrow(/^403$/);
  expect(changes(shell)).toBe(open);
  const resolved = await session<FeedbackItem>('feedbackTriage', triage, '3', 'admin');
  expect(resolved.updatedAt > updatedAt).toBe(true);
  expect(resolved).toMatchObject({ id, status: 'resolved', resolvedBy: '3', resolvedAt: resolved.updatedAt,
    attachmentIds, assigneeUserId: '2', resolutionNote: triage.resolutionNote });
  const committed = changes(shell);
  await expect(session('feedbackTriage', triage, '3', 'admin')).rejects.toThrow(/^409$/);
  await expect(session('feedbackGet', { id }, '2')).rejects.toThrow(/^403$/);
  expect(await session('feedbackGet', { id })).toEqual(resolved);
  const events = sql.prepare('SELECT * FROM sw_notification_deliveries ORDER BY rowid').all();
  expect(events).toMatchObject([
    { object_id: id, recipient_user_id: '3', event_type: 'reminder', status: 'sent', decision: null },
    { object_id: id, recipient_user_id: '1', event_type: 'status_change', status: 'sent', decision: null,
      dedupe_key: ['feedback', id, 'status_change', '1', resolved.updatedAt].join(':') },
  ]);
  const api = serverNotifications(app);
  const decide = vi.fn(async () => true);
  api.registerDomain('demo', { decide });
  for (const event of events) {
    const state = { ...member, currentUser: { id: event.recipient_user_id } };
    await expect(api.handleApproval({ state }, { id: String(event.id), decision: 'approve' }))
      .rejects.toMatchObject({ status: 403 });
  }
  expect(decide).not.toHaveBeenCalled();
  expect(changes(shell)).toBe(committed);
  const history = audit(shell);
  expect(history).toMatchObject([
    { action: 'attachmentsRegister', target_id: attachmentIds[0] },
    { action: 'feedbackCreate', target_id: id, actor_user_id: 1, created_at: updatedAt },
    { action: 'notificationsRemind', target_id: events[0]!.id, actor_user_id: 0 },
    { action: 'feedbackTriage', target_id: id, actor_user_id: 3, created_at: resolved.updatedAt },
  ]);
  expect(JSON.parse(String(history[3]!.before_json))).toMatchObject({ code: created.code, status: 'open' });
  expect(JSON.parse(String(history[3]!.after_json))).toMatchObject({ status: 'resolved', assigneeUserId: '2' });
  expect(JSON.stringify(history)).not.toMatch(/Local report|Local fix|sample\.png/);
});

it('rechecks a personal tool grant and key, redacts denials and never reruns the revoked write', async () => {
  const execute = vi.fn(async () => ({ saved: true }));
  const name = 'demo.save';
  const shell = await shellFixture({
    domainId: 'demo', namespacePrefixes: ['demo.'], canAccess: actor => actor.roles.includes('member'),
    tools: [{ name, description: 'Save', tier: 'controlled_write', inputSchema: { type: 'object' },
      canAccess: actor => actor.roles.includes('editor'), execute }],
  });
  const { issue, rpc, roles, session, logs, sql } = shell;
  const { key: { keyId }, token } = await issue();
  const call = () => rpc(token, tool(name, { note: 'private input' }));
  expect(await call()).toMatchObject({ status: 200, body: { result: { content: [{ text: '{"saved":true}' }] } } });
  roles.set('1', ['member']);
  const denied = await call();
  expect(denied).toMatchObject({ status: 403, body: { error: { message: 'Access denied' } } });
  expect(logs().at(-1)).toMatchObject({ key_id: keyId, user_id: 1, domain_id: 'demo', tool_name: name,
    action_kind: 'write', status: 'denied', denied_reason: 'Access denied' });
  roles.set('1', ['member', 'editor']);
  expect(await session('mcpRevokeKey', { keyId })).toMatchObject({ key: { keyId, status: 'revoked', revokedBy: '1' } });
  const stats = () => sql.prepare('SELECT call_count, last_used_at, revoked_at FROM sw_mcp_api_keys WHERE key_id=?').get(keyId);
  const revoked = stats();
  expect(revoked).toMatchObject({ call_count: 2, revoked_at: expect.any(String) });
  const inactive = await call();
  expect(inactive).toMatchObject({ status: 401, body: { error: { message: 'Inactive key' } } });
  expect(logs().at(-1)).toMatchObject({ key_id: keyId, status: 'denied', denied_reason: 'Inactive key' });
  expect(stats()).toEqual(revoked);
  expect(execute).toHaveBeenCalledOnce();
  const output = JSON.stringify([logs(), denied, inactive]);
  expect(output).not.toContain(token);
  expect(output).not.toContain('private input');
});

it('fails closed on policy errors and reports the denial without a watermark or exception details', async () => {
  const shell = await shellFixture();
  const api = serverSecurityGuard(shell.app);
  const input = { domain: 'demo', actionType: 'export' as const, resourceType: 'task', resourceId: '42' };
  const policy = vi.fn(async () => { throw new Error('private policy detail'); });
  api.registerPolicyHook('demo', policy);
  await expect(api.evaluateResourceAccess({ state: member }, input))
    .rejects.toMatchObject({ status: 403, reason_code: 'POLICY_ERROR' });
  expect(policy).toHaveBeenCalledOnce();
  const before = changes(shell);
  for (const name of ['securityGuardEventsList', 'securityGuardSummary']) {
    await expect(shell.session(name)).rejects.toThrow(/^403$/);
  }
  const events = await shell.session('securityGuardEventsList', {}, '3', 'admin');
  expect(events).toMatchObject({ items: [{ ...input, actorUserId: '1', actorRoles: ['member'],
    decision: 'deny', reasonCode: 'POLICY_ERROR', watermarkDigest: null }] });
  expect(await shell.session('securityGuardSummary', {}, '3', 'admin')).toMatchObject({
    byDecision: { deny: 1, allow: 0, rate_limited: 0 }, blockedByDomain: { demo: 1 },
  });
  expect(JSON.stringify(shell.sql.prepare('SELECT * FROM sw_security_guard_events').all())).not.toContain('private policy detail');
  expect(changes(shell)).toBe(before);
});

it('rechecks blueprint visibility for detail, asset and both summary transports after revocation', async () => {
  const shell = await shellFixture();
  const { app, roles, session, issue, rpc } = shell;
  const id = 'demo';
  const spec = { id, title: 'Demo', updatedAt: '2026-01-01', version: 'v2', nodes: [] };
  serverWorkbenchRegistry(app).register({ ...domain, id, basePath: '/demo', requiredRoles: ['editor'] });
  serverBlueprintRegistry(app).register(spec);
  const { token } = await issue();
  const summary = () => rpc(token, tool('shell_blueprints_summary', { workbenchId: id }));
  const asset = { workbench: id, file: 'missing.png' };
  const list = await session<unknown[]>('blueprintsList', {}, '1', 'editor');
  expect(list).toMatchObject([{ id, name: spec.title, version: 'v2', needsEvidenceCount: 0 }]);
  expect(await session('blueprintGet', { id }, '1', 'editor')).toEqual(spec);
  // An authorized request reaches the missing file. Hidden domains must never reveal its existence.
  await expect(session('blueprintAsset', asset, '1', 'editor')).rejects.toThrow(/^404$/);
  expect(await summary()).toMatchObject({ status: 200, body: { result: { content: [{ text: JSON.stringify(list[0]) }] } } });
  expect(await session('blueprintsList')).toEqual([]);
  roles.set('1', ['member']);
  const before = changes(shell);
  for (const role of ['editor', 'member']) {
    await expect(session('blueprintGet', { id }, '1', role)).rejects.toThrow(/^403$/);
    await expect(session('blueprintAsset', asset, '1', role)).rejects.toThrow(/^403$/);
  }
  await expect(session('blueprintsList', {}, '1', 'editor')).rejects.toThrow(/^403$/);
  expect(await session('blueprintsList')).toEqual([]);
  expect(changes(shell)).toBe(before);
  expect(await summary()).toMatchObject({ status: 200, body: { result: { content: [{ text: 'null' }] } } });
});

it('keeps business actions available only to a viewer with active business grants', async () => {
  const shell = await shellFixture();
  const role = 'design_system_viewer';
  const state = { ...member, currentRole: '__union__', currentRoles: [role, 'rd_member'] };
  shell.roles.set('1', state.currentRoles);
  expect((await invoke(shell, 'blueprintsList', state)).body).toEqual({ data: [] });
  shell.roles.set('1', [role]);
  await expect(invoke(shell, 'blueprintsList', state)).rejects.toThrow(/^403$/);
});

it('binds studio tickets to one exchange, a live role and artifact, and revokes only the signed-out user', async () => {
  vi.useFakeTimers();
  const shell = await studioFixture();
  const designer = { ...member, currentRole: 'design_system_viewer' };
  const admin = { ...member, currentRole: 'admin' };
  const other = { currentUser: { id: '2' }, currentRole: 'design_system_viewer' };
  shell.roles.set('1', ['member', 'editor', 'design_system_viewer']);
  shell.roles.set('2', ['design_system_viewer']);
  const ticket = async (state: State) => {
    const ctx = await invoke(shell, 'studioTicket', state, { artifactId: 'alpha' });
    expect(ctx).toMatchObject({ status: 200, body: { ticket: expect.stringMatching(/^[a-f0-9]{64}$/),
      studioOrigin: origin, artifactId: 'alpha', expiresIn: 60 } });
    return (ctx.body as { ticket: string }).ticket;
  };
  const exchange = (ticket: string, headers = internal) =>
    invoke(shell, 'studioExchange', undefined, { ticket, studioOrigin: origin }, headers);
  const open = async (state: typeof member) => {
    const code = await ticket(state);
    await expect(exchange(code, { 'x-studio-internal-secret': 'test-wrong' })).rejects.toThrow(/^403$/);
    const ctx = await exchange(code);
    expect(ctx).toMatchObject({ status: 200, body: { userId: state.currentUser.id, role: state.currentRole,
      artifactId: 'alpha', sessionId: expect.stringMatching(/^[a-f0-9]{64}$/) } });
    await expect(exchange(code)).rejects.toThrow(/^401$/);
    return (ctx.body as { sessionId: string }).sessionId;
  };
  const authorize = (sessionId: string, artifact = 'alpha', headers = internal) =>
    invoke(shell, 'studioAuthorize', undefined, {}, { ...headers, 'x-studio-session': sessionId,
      'x-studio-artifact': artifact, 'x-original-method': 'GET', 'x-original-uri': '/assets/frame' });
  await expect(ticket(editor)).rejects.toThrow(/^403$/);
  const first = await open(designer);
  const second = await open(other);
  await expect(authorize(first, 'alpha', { 'x-studio-internal-secret': 'test-wrong' })).rejects.toThrow(/^403$/);
  await expect(authorize(first, 'beta')).rejects.toThrow(/^403$/);
  const granted = await authorize(first);
  expect(granted.status).toBe(204);
  expect(granted.set).toHaveBeenCalledWith('X-Studio-User-Id', '1');
  expect(granted.set).toHaveBeenCalledWith('X-Studio-Role', 'design_system_viewer');
  shell.roles.set('1', ['member', 'admin']);
  await expect(ticket(designer)).rejects.toThrow(/^403$/);
  await expect(authorize(first)).rejects.toThrow(/^403$/);
  const pending = await ticket(admin);
  const current = await open(admin);
  await expect(invoke(shell, 'studioLogout', { ...member, isApiKey: true })).rejects.toThrow(/^403$/);
  expect((await authorize(current)).status).toBe(204);
  expect((await invoke(shell, 'studioLogout', member)).status).toBe(204);
  shell.roles.set('1', ['member', 'editor']);
  await expect(exchange(pending)).rejects.toThrow(/^401$/);
  await expect(authorize(current)).rejects.toThrow(/^401$/);
  await expect(authorize(first)).rejects.toThrow(/^401$/);
  const survivor = await authorize(second);
  expect(survivor.status).toBe(204);
  expect(survivor.set).toHaveBeenCalledWith('X-Studio-User-Id', '2');
});
