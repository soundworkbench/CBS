import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { deliveryService } from '../../workbench-shell/src/server/notification-delivery';
import { notificationStore } from '../../workbench-shell/src/server/notification-store';
import { notification, serverNotifications, type DeliveryReceipt, type NotificationInput } from '../../workbench-shell/src/shared/notifications';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { signoffActions } from '../src/server/plm/signoff-actions';
import { hasRdAccount, isSignoffSession } from '../src/server/plm/signoff-access';
import { ensureOrgDirectory } from '../src/server/plm/org-directory';
import { nextReminderDelay, reminderSettings, runReminders, saveRule, scheduleReminders } from '../src/server/plm/signoff-reminders';

function fixture() {
  const key = 'a'.repeat(64);
  const directory = { active: true, member_key: key, linked_user_id: null as string | number | null, display_name: '测试甲' };
  const node = { nodeId: 'n1', status: 'pending', assigneeMemberKey: key, assigneeName: '测试甲', roleLabel: '质量', required: true };
  const other = { ...node, nodeId: 'n2', assigneeMemberKey: 'b'.repeat(64), assigneeName: '测试乙' };
  const row = { id: 1, ecr_no: 'ECR-1', status: 'in_review', title: '样品换料', applicant_user_id: '2',
    submitted_by_user_id: '3', review_nodes_json: [node, other], external_record_id: 'private' };
  const audit: any[] = [];
  const app = { resourceManager: {} };
  const send = vi.fn(async (message: NotificationInput): Promise<DeliveryReceipt> => {
    notification.parse(message);
    return { id: '1', status: message.channel === 'feishu' ? 'sent' : 'suppressed', retryCount: 0 };
  });
  notificationBindings(app).service = {
    send, resolveEffectiveApprover: vi.fn(), dispatchDue: vi.fn(), handleApproval: vi.fn(),
    upsertUserChannelIdentity: vi.fn(), resolveUserChannelIdentity: vi.fn(),
  };
  const options = { app, env: { RD_ECR_SIGNOFF_REMINDER_ENABLED: 'true' }, now: new Date('2026-12-18T01:00:00Z') };
  const models: Record<string, any> = {
    rd_plm_ecrs: {
      findOne: async ({ where }: any) => where.ecr_no === row.ecr_no || where.id === '1' ? row : null,
      findAll: async () => [row, { ...row, id: 2, is_historical_import: true }, { ...row, id: 3, status: 'draft' }],
      update: vi.fn(async values => Object.assign(row, values)),
    },
    rd_workbox_audit_logs: {
      create: vi.fn(async values => audit.unshift(values)),
      findOne: async ({ where }: any) => audit.find(r => r.action === where.action),
      findAll: async () => [{ action: 'sunset_control', created_at: new Date(), detail_json: { flags: { liveCards: true } } }],
    },
    rolesUsers: { findAll: async () => [] },
  };
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const db: any = {
    getCollection: (name: string) => models[name] && { model: models[name] },
    sequelize: {
      getDialect: () => 'postgres', transaction: (fn: any) => fn(transaction),
      query: async (sql: string, options: any) => {
        if (!sql.includes('rd_org_directory_members')) return [[]];
        return [options.bind.includes(key) || (sql.includes('display_name=$1') && options.bind[0] === directory.display_name)
          || (directory.linked_user_id && options.bind[0] === directory.linked_user_id)
          ? [directory] : []];
      },
    },
  };
  const actions = signoffActions(db);
  const state: any = { currentUser: { id: 8, nickname: '测试甲', roles: ['admin'] },
    feishuOidcSignoff: { userId: 8, memberKey: key } };
  async function call(name: string, body?: object, ecrId = 'ECR-1') {
    // Each simulated request needs its own state for the host's request-local role cache.
    const ctx: any = { db, app, state: { ...state }, action: { params: { ecrId } },
      request: { method: body ? 'POST' : 'GET', body }, status: 200 };
    await actions[name](ctx, async () => {});
    return ctx;
  }
  return { db, row, node, other, directory, state, call, send, options, audit, models, transaction };
}

const decision = { ecrNo: 'ECR-1', nodeId: 'n1', decision: 'approved', comment: '已核对' };
describe('personal ECR signoff', () => {
  it('opens and signs by the exact assigned account before directory linking, rechecking employment on write', async () => {
    const { state, db, node, directory, call, models, audit } = fixture();
    delete state.feishuOidcSignoff;
    Object.assign(node, { assigneeUserId: 8 });
    const pg = new PGlite();
    try {
      db.sequelize.query = async (sql: string, { bind, transaction = pg }: any = {}) =>
        [(await transaction.query(sql, bind)).rows];
      db.sequelize.transaction = pg.transaction.bind(pg);
      await ensureOrgDirectory(db);
      const view = async () => (await call('plmEcrSignoffSummary')).body.data.reviewNodes;
      expect(await view()).toMatchObject([{ mine: true }, { mine: false }]);
      await pg.query(`INSERT INTO rd_org_directory_members (member_key, display_name, department_name, active)
        VALUES ($1, $2, '质量', true)`, [directory.member_key, directory.display_name]);
      expect(await view()).toMatchObject([{ mine: true }, { mine: false }]);
      await pg.exec('UPDATE rd_org_directory_members SET active=false');
      expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
      expect((await call('plmEcrSignoffSummary')).status).toBe(403);
      await pg.exec("UPDATE rd_org_directory_members SET active=true, linked_user_id='9'");
      expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
      expect((await call('plmEcrSignoffSummary')).status).toBe(403);
      expect(models.rd_plm_ecrs.update).not.toHaveBeenCalled();
      expect(audit).toHaveLength(0);
      await pg.exec('UPDATE rd_org_directory_members SET linked_user_id=NULL');
      expect((await call('plmEcrSignoffDecision', decision)).body.data).toEqual({ ok: true });
      expect(await view()).toMatchObject([{ mine: true, status: 'approved' }, { mine: false }]);
      expect(audit).toMatchObject([{ actor_user_id: '8' }]);
    } finally {
      await pg.close();
    }
  });
  it('resolves a member-only assignment by the unique verified digest and rejects ambiguous results', async () => {
    const { db, directory, call, audit, transaction } = fixture();
    const matches = [directory, { ...directory }];
    db.sequelize.query = vi.fn(async (_sql: string, { bind }: any) =>
      [bind[0] === directory.member_key ? matches : []]);
    expect((await call('plmEcrSignoffSummary')).status).toBe(403);
    expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
    expect(audit).toHaveLength(0);
    matches.pop();
    expect((await call('plmEcrSignoffSummary')).body.data.reviewNodes[0].mine).toBe(true);
    expect((await call('plmEcrSignoffDecision', decision)).body.data).toEqual({ ok: true });
    expect(db.sequelize.query).toHaveBeenCalledWith(expect.stringContaining('FOR SHARE'),
      { bind: [directory.member_key], transaction });
  });
  it.each([{ disabled: true }, { status: 'locked' }, { isActive: false }, { id: '08' }])(
    'rejects disabled or unrelated accounts even for a direct assignment (%j)', async fields => {
      const { state, node, call, audit } = fixture();
      delete state.feishuOidcSignoff;
      Object.assign(state.currentUser, fields);
      Object.assign(node, { assigneeUserId: '8' });
      expect((await call('plmEcrSignoffSummary')).status).toBe(403);
      expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
      expect(audit).toHaveLength(0);
    });
  it('rejects a conflicting explicit account even with the correct verified member key', async () => {
    const { node, call, audit } = fixture();
    Object.assign(node, { assigneeUserId: '9' });
    expect((await call('plmEcrSignoffSummary')).status).toBe(403);
    expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
    expect(audit).toHaveLength(0);
  });
  it('limits the host OIDC identity to its own pending and signed node and strips identifiers', async () => {
    const { db, state, call, models, transaction } = fixture();
    expect(await isSignoffSession({ state } as any, db)).toBe(true);
    expect(await hasRdAccount({ state } as any, db)).toBe(false);
    const view = (await call('plmEcrSignoffSummary', undefined, '1')).body.data;
    expect(view.reviewNodes.map((n: any) => n.mine)).toEqual([true, false]);
    expect(JSON.stringify(view)).not.toMatch(/UserId|MemberKey|private/);
    expect((await call('plmEcrSignoffSummary', undefined, 'ECR-2')).status).toBe(403);
    expect((await call('plmEcrSignoffDecision', { ...decision, ecrNo: 'ECR-2' })).status).toBe(403);
    expect((await call('plmEcrSignoffDecision', { ...decision, nodeId: 'n2' })).status).toBe(403);
    expect((await call('plmEcrSignoffDecision', { ...decision, isAdmin: true })).status).toBe(400);
    expect((await call('plmEcrSignoffDecision', decision)).body.data).toEqual({ ok: true });
    expect(models.rd_workbox_audit_logs.create).toHaveBeenCalledWith(
      expect.objectContaining({ actor_user_id: '8' }), { transaction });
    expect((await call('plmEcrSignoffSummary')).body.data.reviewNodes[0]).toMatchObject({ mine: true, status: 'approved' });
    expect((await call('plmEcrSignoffDecision', decision)).status).toBe(409);
    expect((await call('plmEcrReminderRun', {})).status).toBe(403);
  });
  it('rejects stale claims, inactive employees and name matches without a binding', async () => {
    const { state, directory, call, db } = fixture();
    state.feishuOidcSignoff.userId = 9;
    expect((await call('plmEcrSignoffSummary')).status).toBe(403);
    delete state.feishuOidcSignoff;
    expect((await call('plmEcrSignoffSummary')).status).toBe(403);
    directory.linked_user_id = '8';
    expect(await isSignoffSession({ state } as any, db)).toBe(true);
    expect((await call('plmEcrSignoffSummary')).status).toBe(200);
    directory.active = false;
    expect((await call('plmEcrSignoffSummary')).status).toBe(403);
    expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
  });
  it('accepts only the same numeric directory ID and rejects guest-only membership', async () => {
    const { directory, call, models, state } = fixture();
    directory.linked_user_id = 9;
    expect((await call('plmEcrSignoffSummary')).status).toBe(403);
    directory.linked_user_id = 8;
    expect((await call('plmEcrSignoffSummary')).status).toBe(200);
    models.rolesUsers.findAll = async () => [{ roleName: 'guest' }];
    state.currentUser = { id: 9 };
    state.feishuOidcSignoff.userId = directory.linked_user_id = 9;
    expect((await call('plmEcrSignoffDecision', decision)).status).toBe(403);
  });
  it.each(['applicant_user_id', 'submitted_by_user_id'] as const)('enforces SoD for %s', async field => {
    const { call, row, audit, state, node, models } = fixture();
    row[field] = '8';
    expect((await call('plmEcrSignoffDecision', decision)).body.code).toBe('SOD_VIOLATION');
    delete state.feishuOidcSignoff;
    Object.assign(node, { assigneeUserId: '8' });
    expect(await call('plmEcrSignoffDecision', decision)).toMatchObject({ status: 403, body: { code: 'SOD_VIOLATION' } });
    expect(models.rd_plm_ecrs.update).not.toHaveBeenCalled();
    expect(audit).toHaveLength(0);
  });
});

describe('ECR reminders', () => {
  it('authorizes department notice settings from the database and appends versioned audit records', async () => {
    const { state, models, call, audit } = fixture();
    delete state.feishuOidcSignoff;
    const user = state.currentUser;
    delete state.currentUser;
    const config = { version: 0, immediate: true, daily: true, dry_run: true,
      departmentNotice: { enabled: true, dry_run: false } };
    expect((await call('plmEcrReminderSettings')).status).toBe(401);
    expect((await call('plmEcrReminderConfigure', config)).status).toBe(401);
    state.currentUser = user;
    models.rolesUsers.findAll = async () => [{ roleName: 'rd_member' }];
    expect((await call('plmEcrReminderSettings')).status).toBe(403);
    expect((await call('plmEcrReminderConfigure', config)).status).toBe(403);
    expect(audit).toHaveLength(0);
    models.rolesUsers.findAll = async () => [{ roleName: 'admin' }];
    const settings = await call('plmEcrReminderSettings');
    expect(settings.status).toBe(200);
    expect(settings.body.data.rule.departmentNotice).toEqual({ enabled: false, dry_run: true });
    expect((await call('plmEcrReminderConfigure', { ...config, departmentNotice: { enabled: true } })).status).toBe(400);
    expect((await call('plmEcrReminderConfigure', config)).status).toBe(200);
    expect((await call('plmEcrReminderConfigure', config)).status).toBe(409);
    const preview = { enabled: true, dry_run: true };
    expect((await call('plmEcrReminderConfigure', { ...config, version: 1, departmentNotice: preview })).status).toBe(200);
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ action: 'ecr_signoff_rule', detail_json: { version: 2, departmentNotice: preview } });
    expect(audit[1]).toMatchObject({ actor_user_id: '8', detail_json: { version: 1, departmentNotice: config.departmentNotice } });
  });
  it('keeps signoff sessions out of management and records only safe operator labels', async () => {
    const { state, models, call, audit } = fixture();
    models.rolesUsers.findAll = async () => [{ roleName: 'admin' }];
    const rule = { version: 0, immediate: true, daily: true, dry_run: true };
    expect((await call('plmEcrReminderConfigure', rule)).status).toBe(403);
    expect(audit).toHaveLength(0);
    delete state.feishuOidcSignoff;
    expect((await call('plmEcrReminderConfigure', rule)).status).toBe(200);
    expect(audit[0]).toMatchObject({ actor_user_id: '8', actor_name: '测试甲' });
    state.currentUser.nickname = '<invalid>';
    expect((await call('plmEcrReminderConfigure', { ...rule, version: 1 })).status).toBe(200);
    expect(audit[0].actor_name).toBe('治理管理员');
  });
  it('matches numeric linked IDs to string assignments without redirecting mismatched reminders', async () => {
    const { db, node, other, directory, models, send, options } = fixture();
    other.status = 'approved';
    Object.assign(node, { assigneeUserId: '8' });
    directory.linked_user_id = 8;
    models.users = { findOne: vi.fn() };
    await saveRule(db, { version: 0, immediate: true, daily: true, dry_run: false }, '3');
    expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ sent: 1, skipped: 0 });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ recipientUserId: '8', channel: 'feishu', eventType: 'reminder' }));
    directory.linked_user_id = 9;
    expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ skipped: 1, missing_recipient_user_id: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(models.users.findOne).not.toHaveBeenCalled();
  });
  it('uses 09:00 Asia/Shanghai across calendar boundaries', () => {
    expect(nextReminderDelay(Date.parse('2026-12-31T00:59:59Z'))).toBe(1000);
    expect(nextReminderDelay(Date.parse('2026-12-31T01:00:00Z'))).toBe(86400000);
    const friday = Date.parse('2026-12-18T09:00:00+08:00');
    expect(friday + nextReminderDelay(friday)).toBe(Date.parse('2026-12-21T09:00:00+08:00'));
    expect(friday + nextReminderDelay(friday, false)).toBe(Date.parse('2026-12-19T09:00:00+08:00'));
    expect(nextReminderDelay(Date.parse('2026-12-20T00:59:59Z'))).toBe(86401000);
  });
  it('defaults new and legacy rules to weekdays, gating only scheduled runs', async () => {
    const { db, audit } = fixture();
    const rule = { version: 1, immediate: true, daily: true, dry_run: true };
    expect((await reminderSettings(db)).rule.workdaysOnly).toBe(true);
    audit.push({ action: 'ecr_signoff_rule', detail_json: rule });
    expect((await reminderSettings(db)).rule.workdaysOnly).toBe(true);
    const options = { env: { RD_ECR_SIGNOFF_REMINDER_ENABLED: 'true' }, now: new Date('2026-12-18T16:00:00Z') };
    expect(await runReminders(db, 'daily', {}, options)).toBeUndefined();
    expect(audit).toHaveLength(1);
    expect(await runReminders(db, 'manual', {}, options)).toMatchObject({ pending: 2 });
    expect(await runReminders(db, 'immediate', { ecrNo: 'ECR-1' }, options)).toMatchObject({ pending: 2 });
    await expect(saveRule(db, { ...rule, workdaysOnly: 'false' }, '3')).rejects.toMatchObject({ status: 400 });
    await saveRule(db, { ...rule, workdaysOnly: false }, '3');
    expect((await reminderSettings(db)).rule).toMatchObject({ version: 2, workdaysOnly: false });
    expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ pending: 2 });
  });
  it('replans the pending timer when the administrator enables weekend reminders', async () => {
    const { db } = fixture();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T09:00:00+08:00'));
    const stop = scheduleReminders(db, vi.fn());
    try {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersToNextTimerAsync();
      expect(new Date().toISOString()).toBe('2026-12-21T01:00:00.000Z');
      await vi.advanceTimersByTimeAsync(4 * 86400000);
      await saveRule(db, { version: 0, immediate: true, daily: true, dry_run: true, workdaysOnly: false }, '3');
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersToNextTimerAsync();
      expect(new Date().toISOString()).toBe('2026-12-26T01:00:00.000Z');
      stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });
  it('previews safely, skips signed nodes and reserves one delivery per node per local day', async () => {
    const { db, other, directory, options } = fixture();
    other.status = 'approved';
    directory.linked_user_id = '8';
    options.now = new Date('2026-12-19T15:59:00Z');
    const pg = new PGlite();
    try {
      await pg.exec(`CREATE TABLE sw_notification_deliveries (
        id text PRIMARY KEY, dedupe_key text UNIQUE, channel text, domain text, event_type text, object_id text,
        actor_user_id text, recipient_user_id text, effective_recipient_user_id text, title text, summary text,
        action_url text, payload_json jsonb, status text, retry_count int, created_at timestamptz,
        sent_at timestamptz, next_attempt_at timestamptz, claim_id text, error_message text);
        CREATE TABLE sw_approval_delegations (delegator_user_id text, delegate_user_id text, status text,
          starts_at timestamptz, ends_at timestamptz);
        CREATE TABLE sw_governance_audit_logs (actor_user_id text, action text, target_type text, target_id text,
          before_json jsonb, after_json jsonb, status text, created_at timestamptz)`);
      const shellDb: any = {
        getRepository: (name: string) => name === 'users' ? { findOne: async () => ({ id: '8' }) }
          : { find: async () => [{ roleName: 'member' }] },
        sequelize: {
          transaction: pg.transaction.bind(pg), getDialect: () => 'postgres',
          query: async (sql: string, { transaction = pg, bind }: any) => (await transaction.query(sql, bind)).rows,
        },
      };
      deliveryService(options.app, shellDb, notificationStore(shellDb));
      const shell = serverNotifications(options.app);
      const transport = vi.fn(async (_message: NotificationInput) => {});
      shell.registerChannelAdapter('feishu', transport);
      const input = { ecrNo: 'ECR-1' };
      expect(await runReminders(db, 'immediate', input, options)).toMatchObject({ dry_run: true, pending: 1, suppressed: 1 });
      const rule = { version: 0, immediate: true, daily: true, dry_run: false, workdaysOnly: false };
      await saveRule(db, rule, '3');
      await expect(saveRule(db, rule, '3')).rejects.toMatchObject({ status: 409 });
      expect(await runReminders(db, 'daily', {}, { ...options, env: {} })).toBeUndefined();
      expect(await runReminders(db, 'manual', {}, options)).toMatchObject({ dry_run: true, suppressed: 1 });
      expect(await shell.dispatchDue()).toEqual([]);
      expect(transport).not.toHaveBeenCalled();
      expect(await runReminders(db, 'immediate', input, options)).toMatchObject({ pending: 1, sent: 1 });
      expect(transport.mock.calls[0][0]).toMatchObject({
        channel: 'feishu', domain: 'rd', eventType: 'approval_request', recipientUserId: '8', objectId: 'ECR-1',
        actionUrl: '/plm/plm/ecn/signoff/ECR-1', title: '工程变更待会签', summary: expect.stringContaining('会签意见'),
      });
      expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ sent: 0, skipped: 1 });
      options.now = new Date('2026-12-19T16:00:00Z');
      expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ sent: 1 });
      expect(transport.mock.calls[1][0]).toMatchObject({ eventType: 'reminder', recipientUserId: '8' });
      expect(transport).toHaveBeenCalledTimes(2);
      const receipts = await pg.query('SELECT * FROM sw_notification_deliveries');
      expect(receipts.rows).toHaveLength(4);
      expect(JSON.stringify(receipts.rows)).not.toMatch(/recipient_open_id|open_id|union_id|测试[甲乙]|private/);
    } finally {
      await pg.close();
    }
  });
  it('uses only unique active directory names and continues to the bound user on a missing link', async () => {
    const { db, node, other, directory, options, send, audit } = fixture();
    Object.assign(node, { assigneeMemberKey: null });
    Object.assign(other, { assigneeMemberKey: null, assigneeUserId: '9' });
    await saveRule(db, { version: 0, immediate: false, daily: false, dry_run: false }, '3');
    const input = { ecrNo: 'ECR-1' };
    expect(await runReminders(db, 'immediate', input, options)).toBeUndefined();
    expect(await runReminders(db, 'daily', {}, options)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    const resend = () => runReminders(db, 'manual', { dry_run: false, actorId: '3' }, options);
    expect(await resend()).toMatchObject({ pending: 2, skipped: 1, sent: 1, failed: 0 });
    expect(audit[0].detail_json.missing_recipient_user_id).toBe(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'feishu', domain: 'rd', recipientUserId: '9', eventType: 'reminder', objectId: 'ECR-1',
    }));
    directory.linked_user_id = '8';
    expect(await resend()).toMatchObject({ sent: 2 });
    expect(send.mock.calls.map(([message]) => message.recipientUserId)).toEqual(['9', '8', '9']);
    directory.active = false;
    expect(await resend()).toMatchObject({ missing_recipient_user_id: 1 });
    directory.active = true;
    db.sequelize.query = vi.fn(async () => [[directory, { ...directory, linked_user_id: '10' }]]);
    expect(await resend()).toMatchObject({ missing_recipient_user_id: 1, sent: 1 });
    expect(db.sequelize.query).toHaveBeenCalledTimes(1);
  });
  it('keeps previews on the shell and private fields out of messages, responses and audits', async () => {
    const { db, row, node, other, state, models, directory, call, audit, options, send } = fixture();
    delete state.feishuOidcSignoff;
    models.rolesUsers.findAll = async () => [{ roleName: 'admin' }];
    const email = ['fixture', 'invalid.test'].join('@');
    const phone = ['138', '0000', '0000'].join('');
    const external = ['ou', 'on'].map(prefix => prefix + '_' + 'x'.repeat(20));
    row.title = [email, phone, ...external].join(' ');
    node.nodeId = email;
    directory.linked_user_id = '8';
    Object.assign(other, { assigneeMemberKey: null, assigneeUserId: phone });
    const response = await call('plmEcrReminderRun', { dry_run: false });
    expect(response.body.data).toMatchObject({ suppressed: 1, sent: 0, dry_run: true, missing_recipient_user_id: 1 });
    expect(send.mock.calls[0][0].channel).toMatch(/^rd_ecr_preview_/);
    await saveRule(db, { version: 0, immediate: true, daily: true, dry_run: false }, '3');
    Object.assign(other, { assigneeUserId: '9' });
    send.mockRejectedValueOnce(new Error(row.title)).mockResolvedValueOnce({ id: '2', status: 'suppressed', retryCount: 0 });
    const result = await runReminders(db, 'daily', {}, options);
    expect(result).toMatchObject({ dry_run: false, suppressed: 1, sent: 0, failed: 1 });
    const output = JSON.stringify([response.body, result, audit, send.mock.calls]);
    for (const value of [email, phone, ...external, node.assigneeMemberKey, '测试甲', '测试乙']) {
      expect(output).not.toContain(value);
    }
    expect(output).not.toMatch(/open_id|union_id|assignee|linked_user_id|private/);
  });
  it('rechecks the pending name before dispatching a legacy assignment', async () => {
    const { db, row, node, other, directory, models, options, send } = fixture();
    Object.assign(node, { assigneeMemberKey: null });
    directory.linked_user_id = '8';
    other.status = 'approved';
    models.rd_plm_ecrs.findOne = async () => ({ ...row, review_nodes_json: [{ ...node, assigneeName: '测试丙' }] });
    expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ skipped: 1 });
    expect(send).not.toHaveBeenCalled();
  });
});
