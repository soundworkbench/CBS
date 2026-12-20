import { describe, expect, it, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { signoffActions } from '../src/server/plm/signoff-actions';
import { hasRdAccount, isSignoffSession } from '../src/server/plm/signoff-access';
import { nextReminderDelay, reminderSettings, runReminders, saveRule, scheduleReminders } from '../src/server/plm/signoff-reminders';

function fixture() {
  const key = 'a'.repeat(64);
  const directory = { active: true, member_key: key, linked_user_id: null as string | number | null, display_name: '测试甲' };
  const node = { nodeId: 'n1', status: 'pending', assigneeMemberKey: key, assigneeName: '测试甲', roleLabel: '质量', required: true };
  const other = { ...node, nodeId: 'n2', assigneeMemberKey: 'b'.repeat(64), assigneeName: '测试乙' };
  const row = { id: 1, ecr_no: 'ECR-1', status: 'in_review', title: '样品换料', applicant_user_id: '2',
    submitted_by_user_id: '3', review_nodes_json: [node, other], external_record_id: 'private' };
  const audit: any[] = [];
  const sent: any[] = [];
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
    rd_escalation_logs: {
      findOne: async ({ where }: any) => sent.find(r => r.dedupe_key === where.dedupe_key),
      create: async (values: any) => { sent.push(values); return values; },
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
        return [options.bind.includes(key) || (directory.linked_user_id && options.bind[0] === directory.linked_user_id)
          ? [directory] : []];
      },
    },
    resolveFeishuRecipient: async (k: string) => k === key ? 'demo-target' : null,
  };
  const actions = signoffActions(db);
  const state: any = { currentUser: { id: 8, nickname: '测试甲', roles: ['admin'] },
    feishuOidcSignoff: { userId: 8, memberKey: key } };
  async function call(name: string, body?: object, ecrId = 'ECR-1') {
    // Each simulated request needs its own state for the host's request-local role cache.
    const ctx: any = { db, state: { ...state }, action: { params: { ecrId } },
      request: { method: body ? 'POST' : 'GET', body }, status: 200 };
    await actions[name](ctx, async () => {});
    return ctx;
  }
  return { db, row, node, other, directory, state, call, sent, audit, models, transaction };
}

const decision = { ecrNo: 'ECR-1', nodeId: 'n1', decision: 'approved', comment: '已核对' };
describe('personal ECR signoff', () => {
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
    const { call, row, audit } = fixture();
    row[field] = '8';
    expect((await call('plmEcrSignoffDecision', decision)).body.code).toBe('SOD_VIOLATION');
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
    const { db, node, other, directory, models } = fixture();
    other.status = 'approved';
    Object.assign(node, { assigneeUserId: '8' });
    directory.linked_user_id = 8;
    models.users = { findOne: vi.fn(async () => ({ feishuOpenId: 'demo-target' })) };
    await saveRule(db, { version: 0, immediate: true, daily: true, dry_run: false }, '3');
    const options = { env: { RD_ECR_SIGNOFF_REMINDER_ENABLED: 'true' }, now: new Date('2026-12-18T01:00:00Z') };
    await runReminders(db, 'daily', {}, options);
    expect(models.users.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: '8' } }));
    directory.linked_user_id = 9;
    await runReminders(db, 'daily', {}, options);
    expect(models.users.findOne).toHaveBeenCalledTimes(1);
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
    const { db, other, sent } = fixture();
    other.status = 'approved';
    const transport = vi.fn(async () => ({ status: 200 }));
    const env = { RD_APP_BASE_URL: 'https://workbench.example.com', RD_ECR_SIGNOFF_REMINDER_ENABLED: 'true',
      RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_NOTIFY_ALLOWLIST: 'demo-target' };
    const options = { env, transport, now: new Date('2026-12-19T15:59:00Z') };
    const input = { ecrNo: 'ECR-1' };
    expect(await runReminders(db, 'immediate', input, options)).toMatchObject({ dry_run: true, pending: 1 });
    const rule = { version: 0, immediate: true, daily: true, dry_run: false, workdaysOnly: false };
    await saveRule(db, rule, '3');
    await expect(saveRule(db, rule, '3')).rejects.toMatchObject({ status: 409 });
    await runReminders(db, 'daily', {}, { ...options, env: {} });
    await runReminders(db, 'manual', {}, options);
    expect(transport).not.toHaveBeenCalled();
    expect(await runReminders(db, 'immediate', input, options)).toMatchObject({ pending: 1, sent: 1 });
    expect(sent[0]).toMatchObject({ recipient_open_id: null, deep_link: 'https://workbench.example.com/plm/plm/ecn/signoff/ECR-1' });
    expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ sent: 0, skipped: 1 });
    options.now = new Date('2026-12-19T16:00:00Z');
    expect(await runReminders(db, 'daily', {}, options)).toMatchObject({ sent: 1 });
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
