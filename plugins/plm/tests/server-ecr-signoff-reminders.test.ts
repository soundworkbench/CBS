import { afterEach, expect, it, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { notificationBindings, type NotificationInput } from '../../workbench-shell/src/shared/server-registry';
import { notification } from '../../workbench-shell/src/shared/notifications';
import * as helpers from '../src/server/plm/ecr-review-helpers';
import { signoffEcrReviewNode } from '../src/server/plm/ecr-review-service';
import { reminderSettings } from '../src/server/plm/signoff-reminders';

afterEach(() => { vi.restoreAllMocks(); });

const actor = { userId: '8', name: '测试甲' };
const sign = { ecrNo: 'ECR-2026-0001', nodeId: 'qa', decision: 'approved', comment: '内部说明' };
const reviewer = { nodeId: 'qa', status: 'pending', assigneeName: actor.name, assigneeUserId: actor.userId };

function fixture(environment = true, enabled = true, dry_run = false) {
  const gate = vi.spyOn(helpers, 'isEcnAutoNotifyEnabled').mockReturnValue(environment);
  const app = { resourceManager: {} };
  const audit: any[] = [];
  const row: Record<string, any> = {
    id: 1, status: 'in_review', ecr_no: sign.ecrNo, title: '样品换料', applicant: '测试乙',
    target_materials_json: ['内部料号'], cycle_days_est: 4, after_change_plan: '内部方案',
    notify_departments_json: ['研发部', '测试部', '研发部'], review_nodes_json: [{ ...reviewer }],
  };
  const policy = { version: 1, immediate: false, daily: false, dry_run: true, departmentNotice: { enabled, dry_run } };
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const models: Record<string, any> = {
    rd_plm_ecrs: {
      findOne: vi.fn(async () => row),
      update: vi.fn(async (patch: object) => Object.assign(row, patch)),
    },
    rd_workbox_audit_logs: {
      create: vi.fn(async (entry: any) => { audit.push(entry); }),
      findOne: async () => ({ detail_json: policy }),
      findAll: async ({ where }: any) => audit.filter(entry => where.action.includes(entry.action)),
    },
  };
  const member = { displayName: '测试丙', departmentName: '研发部', active: true, linkedUserId: '31' };
  const people = [member, member, { ...member, departmentName: '测试部', linkedUserId: '32' },
    { ...member, departmentName: '研发部二组', linkedUserId: '33' }, { ...member, linkedUserId: null },
    { ...member, active: false, linkedUserId: '34' }, { ...member, linkedUserId: 'invalid' }];
  const committed = vi.fn();
  const db: any = {
    getCollection: (name: string) => ({ model: models[name] }),
    sequelize: {
      getDialect: () => 'postgres',
      transaction: async (work: any) => {
        const result = await work(transaction);
        committed();
        return result;
      },
      query: vi.fn(async (sql: string) => {
        if (sql.includes('WHERE linked_user_id=$1')) return [[]];
        return sql.includes('to_regclass') ? [[{ directory: true }]] : [people];
      }),
    },
  };
  const deliver = vi.fn();
  const send = vi.fn(async (message: NotificationInput) => {
    notification.parse(message);
    if (message.channel?.startsWith('rd_ecr_preview_')) return { id: '1', status: 'suppressed' as const, retryCount: 0 };
    deliver(message);
    return { id: '1', status: 'sent' as const, retryCount: 0 };
  });
  notificationBindings(app).service = {
    send, resolveEffectiveApprover: vi.fn(), dispatchDue: vi.fn(), handleApproval: vi.fn(),
    upsertUserChannelIdentity: vi.fn(), resolveUserChannelIdentity: vi.fn(),
  };
  const approve = () => signoffEcrReviewNode(db, sign, actor, { app });
  return { db, app, gate, audit, row, models, committed, send, deliver, approve, transaction };
}

it('delivers once after final commit, to distinct active linked members of exactly the selected departments', async () => {
  const { db, app, row, approve, send, committed, audit, models, transaction } = fixture();
  row.review_nodes_json.push({ ...reviewer, nodeId: 'rd', assigneeUserId: '9', assigneeName: '测试丁' });
  await signoffEcrReviewNode(db, { ...sign, nodeId: 'rd' }, { userId: '9', name: '测试丁' }, { app });
  expect(send).not.toHaveBeenCalled();
  expect(audit).toHaveLength(1);
  await approve();
  expect(models.rd_plm_ecrs.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: 'UPDATE', transaction }));
  expect(models.rd_workbox_audit_logs.create).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'ecr_department_notice' }), { transaction });
  expect(committed.mock.invocationCallOrder[1]).toBeLessThan(send.mock.invocationCallOrder[0]);
  expect(send.mock.calls.map(([m]) => m.recipientUserId)).toEqual(['31', '32']);
  const message = send.mock.calls[0][0];
  expect(message).toMatchObject({
    channel: 'inbox', eventType: 'status_change', objectId: sign.ecrNo, dedupeKey: 'rd:ecr:approved:ECR-2026-0001:31',
    actionUrl: '/plm/plm/ecn?subTab=ecr&ecrId=ECR-2026-0001',
    payload: { subject: '样品换料', summary: expect.stringContaining('4 天'), ecrNo: sign.ecrNo,
      dryRun: false, departmentCount: 2, departments: ['研发部', '测试部'] },
  });
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/测试[甲乙丙丁]|内部|assignee|applicant|memberKey/);
  const logs = (await reminderSettings(db)).logs;
  expect(logs).toMatchObject([{ trigger: 'department', departmentCount: 2, departments: ['研发部', '测试部'], dry_run: false },
    { trigger: 'delivery', sent: 2, failed: 0, skipped: 0 }]);
  await expect(approve()).rejects.toMatchObject({ status: 409 });
  row.status = 'in_review';
  row.review_nodes_json = [{ ...reviewer }];
  await approve();
  expect(audit.filter(entry => entry.action === 'ecr_department_notice')).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([[false, true, false], [true, false, false], [true, true, true], [false, false, true]])(
  'audits a preview without delivery for environment=%s enabled=%s dry_run=%s', async (env, enabled, dry) => {
    const { db, approve, send, deliver, audit, committed } = fixture(env, enabled, dry);
    await approve();
    expect(send).toHaveBeenCalledTimes(1);
    expect(committed.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
    expect(send.mock.calls[0][0]).toMatchObject({
      channel: expect.stringMatching(/^rd_ecr_preview_/), recipientUserId: actor.userId,
      dedupeKey: 'rd:ecr:preview:ECR-2026-0001:8',
      payload: { dryRun: true, departmentCount: 2, departments: ['研发部', '测试部'] },
    });
    expect(deliver).not.toHaveBeenCalled();
    // Only the locked signer lookup may run. No department or recipient lookup in preview.
    expect(db.sequelize.query).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('WHERE linked_user_id=$1 LIMIT 2 FOR SHARE'),
      { bind: [actor.userId], transaction: { LOCK: { UPDATE: 'UPDATE' } } },
    );
    expect(audit[0].detail_json).toMatchObject({ trigger: 'department', dry_run: true, subject: '样品换料',
      departmentCount: 2, departments: ['研发部', '测试部'] });
    expect(audit.at(-1).detail_json).toMatchObject({ trigger: 'delivery', suppressed: 1, sent: 0, failed: 0 });
  });

it('keeps free-form department values out of the audit and the shell payload', async () => {
  const { row, approve, audit, send } = fixture(false);
  row.notify_departments_json = [' 研发部 ', '测试甲', '测试甲 ', '自定义组', ''];
  await approve();
  const { departments, departmentCount } = audit[0].detail_json;
  expect(departmentCount).toBe(3);
  expect(departments).toEqual(['研发部', expect.stringMatching(/^部门编号-/), expect.stringMatching(/^部门编号-/)]);
  expect(new Set(departments).size).toBe(3);
  expect(send.mock.calls[0][0].payload?.departments).toEqual(departments);
  expect(JSON.stringify([audit[0], audit.at(-1), send.mock.calls])).not.toMatch(/测试甲|自定义组/);
});

it.each(['测试甲的方案', '口令与内部说明', '负责人变更'])('replaces unsafe subjects in both delivery and audit', async title => {
  const { row, approve, send, audit } = fixture();
  row.title = title;
  await approve();
  expect(send.mock.calls[0][0].payload?.subject).toBe('工程变更评审');
  expect(JSON.stringify(audit[0])).not.toContain(title);
});

it.each([{ status: 'notified_archived' }, { is_historical_import: true }])('blocks archived and historical ECRs', async fields => {
  const { row, approve, send, audit } = fixture();
  Object.assign(row, fields);
  await expect(approve()).rejects.toMatchObject({ status: 409 });
  expect(send).not.toHaveBeenCalled();
  expect(audit).toHaveLength(0);
});

it('does not broadcast to fallback departments when none were selected', async () => {
  const { row, approve, send, audit } = fixture();
  row.notify_departments_json = [];
  await approve();
  expect(send).not.toHaveBeenCalled();
  expect(audit[0].detail_json).toMatchObject({ dry_run: true, departmentCount: 0 });
});

it.each(['rejected', 'pending'] as const)('requires every approval before dispatch (%s)', async state => {
  const { row, app, db, send, audit } = fixture();
  if (state === 'pending') row.review_nodes_json.push({ ...reviewer, nodeId: 'extra', required: false });
  await signoffEcrReviewNode(db, { ...sign, decision: state === 'rejected' ? state : 'approved' }, actor, { app });
  expect(send).not.toHaveBeenCalled();
  expect(audit.map(entry => entry.action)).toEqual(['plmEcrNodeSignoff']);
});

it('does not dispatch after a failed commit or after the switch is revoked', async () => {
  const { approve, committed, send } = fixture();
  committed.mockImplementationOnce(() => { throw new Error('rollback'); });
  await expect(approve()).rejects.toThrow('rollback');
  expect(send).not.toHaveBeenCalled();
  const revoked = fixture();
  revoked.committed.mockImplementationOnce(() => revoked.gate.mockReturnValue(false));
  await revoked.approve();
  expect(revoked.send).not.toHaveBeenCalled();
  expect(revoked.audit.at(-1).detail_json.skipped).toBe(1);
});

it('keeps a committed signature and audits partial failure without exposing provider details', async () => {
  const { approve, send, audit } = fixture();
  send.mockRejectedValueOnce(new Error('内部错误'));
  await expect(approve()).resolves.toMatchObject({ ok: true });
  expect(audit.at(-1).detail_json).toMatchObject({ sent: 1, failed: 1 });
  expect(JSON.stringify(audit)).not.toContain('内部错误');
});
