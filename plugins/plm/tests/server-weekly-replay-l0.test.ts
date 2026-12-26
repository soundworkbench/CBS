import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';
import rdProjects from '../src/server/collections/rd_projects';
import rdWorkflowNodes from '../src/server/collections/rd_workflow_nodes';
import { RD_PROJECTS_ADDITIVE_FIELDS, rdNodeAuditLogsCollection } from '../src/server/ipd/collections';
import { updateIpdProject } from '../src/server/ipd/ipd-engine-service';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { IPD_OPS_COLLECTIONS, IPD_OPS_WAVE2A_COLLECTIONS } from '../src/server/ipd-ops/collections';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { listComplianceCerts, reportExpiry } from '../src/server/plm/compliance-service';
import { syncMeegleToDb } from '../src/server/rd-service';
import { captureWeekly, weeklyBoardSnapshots, weeklyDdl, weeklyHistory } from '../src/server/weekly';
import { makeAccessCtx } from './fixtures/access-control-db';
import { actors, clocks, pgFixture, projects, schemaFixture } from './helpers/cbs2-l0-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const { A, B } = projects;

it('P0-R07 / P1 / L0-P11 北京时间跨周重放，历史只读，迟到包不覆盖本地计划', async () => {
  const pg = new PGlite();
  try {
    const { db, model } = await pgFixture(pg, [
      { ...rdProjects, fields: [...rdProjects.fields, ...RD_PROJECTS_ADDITIVE_FIELDS] },
      rdWorkflowNodes, rdNodeAuditLogsCollection,
    ]);
    await pg.exec(weeklyDdl.join(';'));
    const { before, after } = clocks();
    const wire = (id: string, completed: string) => ({
      id, n: 'Project ' + id, tpl: '旧流程', st: '开发', fin: 0, ln: 'L', lv: '部门级', rt: 0,
      up: '2026-12-27', tst: 0, hasWf: 0, ws: null, rel: null, od: 0,
      field_90147d: completed, field_e73934: '上游计划', field_ec94b9: null, field_9385be: true,
    });
    const sync = (at: Date, suffix: string) => syncMeegleToDb(db, {
      mode: 'full', fetchedAt: at.toISOString(), roadmap: [], workflows: {},
      projects: [wire(A, 'A-' + suffix), wire(B, 'B-' + suffix)],
    });
    await sync(before, '旧');
    await updateIpdProject(db, { projectId: A, expectedLockVersion: 1, weekly: { nextPlan: '本地计划' } },
      actors.approver, before.getTime());
    await sync(after, '新');
    await pg.transaction(tx => captureWeekly(db, tx, A, after));
    const snapshots = async () => (await pg.query(
      'SELECT * FROM rd_project_weekly_snapshots ORDER BY project_id, week_start')).rows;
    const committed = await snapshots();
    expect(committed).toHaveLength(4);
    await sync(before, '迟到');
    expect(await model('rd_projects').findOne({ where: { work_item_id: A } })).toMatchObject({
      weekly_completed: 'A-新', weekly_next_plan: '本地计划', local_edited_fields: ['weekly_next_plan'],
      weekly_synced_at: after,
    });
    const oldWeek = '2026-12-21';
    const newWeek = '2026-12-28';
    for (const [projectId, prefix, nextPlan] of [[A, 'A', '本地计划'], [B, 'B', '上游计划']]) {
      const current = { completed: prefix + '-新', nextPlan, risks: null, required: true };
      const prior = { ...current, completed: prefix + '-旧' };
      expect(await weeklyHistory(db, projectId)).toEqual([
        { weekStart: newWeek, ...current }, { weekStart: oldWeek, ...prior },
      ]);
      expect(await weeklyBoardSnapshots(db, newWeek, [projectId])).toEqual([{ projectId, ...current }]);
      expect(await weeklyBoardSnapshots(db, oldWeek, [projectId])).toEqual([{ projectId, ...prior }]);
    }
    expect(await snapshots()).toEqual(committed);
  } finally {
    await pg.close();
  }
});

function workItems() {
  const fixture = schemaFixture();
  for (const def of [...IPD_OPS_COLLECTIONS, ...IPD_OPS_WAVE2A_COLLECTIONS]) fixture.db.collection(def);
  return fixture;
}

it('L0-P59 五类入站同步保留本地维护，工时回执按外部编号去重', async () => {
  const { db, model, rows } = workItems();
  const { before, after } = clocks();
  await model('rd_projects').create({ work_item_id: A, name: 'Project A', source: 'meegle', data_source: 'live' });
  const sheet = { projectId: A, externalItemType: '05', externalWorkItemId: 'S1', hours: 3 };
  await model('rd_ipd_timesheets').create({
    project_id: A, submitted_by_user_id: actors.member.userId, entry_date: '2026-12-27', source_system: 'meegle',
    external_item_type: '05', external_work_item_id: 'S1', hours: 1, total_hours: 1, lock_version: 1,
  });
  const item = { projectId: A, title: '初始条目' };
  const requirement = { ...item, externalItemType: '02', externalWorkItemId: 'R1' };
  const risk = { ...item, externalItemType: '03', externalWorkItemId: 'K1' };
  const task = { ...item, externalItemType: '04', externalWorkItemId: 'T1' };
  const issue = { ...item, externalItemType: '06', externalWorkItemId: 'I1' };
  const initial = await syncMeegleWorkItemsToDb(db, {
    requirements: [requirement], risks: [risk], tasks: [task], issues: [issue], timesheets: [sheet],
  }, before.getTime());
  expect(initial.totals).toEqual({ inserted: 4, updated: 1, skipped: 0 });
  const edit = (table: string, values: Record<string, unknown>) =>
    model(table).update(values, { where: { project_id: A } });
  await edit('rd_ipd_requirements', { title: '本地需求', local_edited_fields: ['title'] });
  const owner = { owner_user_id: actors.member.userId, owner_name: '本地负责人' };
  await edit('rd_ipd_risks', { ...owner, mitigation_plan: '本地缓解方案', local_edited_fields: ['owner_user_id', 'mitigation_plan'] });
  await edit('rd_ipd_tasks', { status: 'done', actual_end: '2026-12-27', local_edited_fields: ['status'] });
  await edit('rd_ipd_issues', { ...owner, root_cause: '本地根因', local_edited_fields: ['owner_name'] });
  const unbound = { ...sheet, externalWorkItemId: 'S2' };
  const replay = () => syncMeegleWorkItemsToDb(db, {
    requirements: [{ ...requirement, status: '已发布', title: '上游需求' }],
    risks: [{ ...risk, mitigationPlan: '上游方案', riskLevel: 'high', ownerName: null }],
    tasks: [{ ...task, title: '远端任务', status: 'todo', actualEnd: null }],
    issues: [{ ...issue, status: 'fixing', rootCause: '上游根因', ownerName: null }],
    timesheets: [sheet, unbound, unbound],
  }, after.getTime());
  for (let i = 0; i < 2; i++) {
    const result = await replay();
    expect(result.totals).toEqual({ inserted: 0, updated: 5, skipped: 2 });
    expect(result.streams.timesheets).toEqual({ inserted: 0, updated: 1, skipped: 2, deferredExternalWorkItemIds: ['S2'] });
    expect(rows('rd_ipd_requirements')).toMatchObject([{ title: '本地需求', status: 'pending_requester_acceptance' }]);
    expect(rows('rd_ipd_risks')).toMatchObject([{ ...owner, mitigation_plan: '本地缓解方案', risk_level: 'high' }]);
    expect(rows('rd_ipd_tasks')).toMatchObject([{ title: '远端任务', status: 'done', actual_end: '2026-12-27' }]);
    expect(rows('rd_ipd_issues')).toMatchObject([{ ...owner, status: 'fixing', root_cause: '本地根因' }]);
    expect(rows('rd_ipd_timesheets')).toMatchObject([{
      external_work_item_id: 'S1', hours: 3, total_hours: 3, submitted_by_user_id: actors.member.userId,
    }]);
  }
});

describe('L0-P24 单条关闭问题', () => {
  it.each(['S0', 'S1'])('%s 两个入口均要求根因，拒绝后状态及版本保持不变', async severity => {
    const { db, model, rows } = workItems();
    const actions = createIpdOpsActions(db);
    const issue = await model('rd_ipd_issues').create({
      project_id: A, source_type: 'hardware_dvt', issue_code: 'L0-' + severity, severity,
      title: '测试问题', status: 'open', root_cause: '', lock_version: 1,
    });
    for (const name of ['ipdIssuesUpdate', 'ipdIssuesTransition']) {
      const field = name === 'ipdIssuesUpdate' ? 'status' : 'targetStatus';
      const ctx = makeAccessCtx(db, {
        user: { id: Number(actors.builder.userId), roles: [actors.builder.role] },
        body: { id: issue.id, lockVersion: 1, [field]: 'closed' },
      });
      await actions[name](ctx, async () => {});
      expect(ctx.status).toBe(400);
      expect(ctx.body).toMatchObject({ code: 'ROOT_CAUSE_REQUIRED' });
      expect(rows('rd_ipd_issues')).toMatchObject([{ status: 'open', lock_version: 1 }]);
    }
  });
});

it('L0-P39 / L0-P55 认证到期按北京自然日计算，外部证号优先', async () => {
  const { db, model } = schemaFixture();
  const now = clocks().workday.getTime();
  const cases = [
    [91, 'valid'], [90, 'expiring_soon'], [0, 'expiring_soon'], [-1, 'expired'],
  ] as const;
  for (const [daysRemaining, status] of cases) {
    const expiry = new Date(now + daysRemaining * 86_400_000 - 10 * 3_600_000);
    expect(reportExpiry(expiry, now)).toEqual({ daysRemaining, status });
    await model('rd_plm_compliance_certs').create({
      cert_no: 'LOCAL-' + daysRemaining, external_cert_no: daysRemaining === 0 ? null : 'EXT-' + daysRemaining,
      expires_at: expiry, cert_type: 'CE', material: 'PART-' + daysRemaining,
    });
  }
  const list = await listComplianceCerts(db, {}, now);
  expect(list).toMatchObject({ total: 4, validCount: 1, expiringSoonCount: 2, expiredCount: 1 });
  for (const [daysRemaining, status] of cases) {
    expect(list.items.find(c => c.material === 'PART-' + daysRemaining)).toMatchObject({
      daysRemaining, status, certNo: daysRemaining === 0 ? 'LOCAL-0' : 'EXT-' + daysRemaining,
    });
  }
});
