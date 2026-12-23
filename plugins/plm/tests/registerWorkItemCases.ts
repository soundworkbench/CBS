import { weeklyBoardSnapshots, weeklyHistory } from '../src/server/weekly';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { createIpdIssue, listIpdIssues, updateIpdIssue } from '../src/server/ipd-ops/issues-service';
import { createIpdTimesheet, updateIpdTimesheet, deleteIpdTimesheet } from '../src/server/ipd-ops/timesheet-service';
import { createIpdRisk, updateIpdRisk, deleteIpdRisk, listIpdRisks } from '../src/server/ipd-ops/risks-service';
import { createIpdRequirement, listIpdRequirements, updateIpdRequirement } from '../src/server/ipd-ops/requirements-service';
import { RD_PROJECTS_ADDITIVE_FIELDS } from '../src/server/ipd/collections';
import { updateIpdProject } from '../src/server/ipd/ipd-engine-service';
import { bulkEditWorkItems } from '../src/server/power-ux/bulk-edit-service';
import { syncMeegleToDb } from '../src/server/rd-service';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { ensureWritebackSchema } from '../src/server/meegle-writeback/schema';
import { validateEnvelope, type Row } from '../src/server/meegle-writeback/contract';
import { ackWriteback, claimWriteback, toggleWriteback, writebackStatus } from '../src/server/meegle-writeback/worker';
import type { WritebackFixture } from './server-meegle-writeback.test';
import { insertEvents } from '../src/server/meegle-writeback/enqueue';

export function registerWorkItemCases(fixture: WritebackFixture) {
  const { pg, TYPES, actor, project, fetchedAt, full, task, rows, jobs, receipt, push, enable, edit, db } = fixture;

describe('second batch of controlled work items', () => {
  const v3 = { contractVersion: '2026-12-path-a-v3' };
  const entities = 'RD_MEEGLE_WRITEBACK_V3_ENTITY_TYPES';
  const projects = 'RD_MEEGLE_WRITEBACK_V3_PROJECT_IDS';
  const external = 'RD_MEEGLE_WRITEBACK_V3_EXTERNAL_ITEM_IDS';
  const verifyCreate = (kind: string) => vi.stubEnv('RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_CREATE_VERIFIED', 'true');
  const issueCases = [
    ['hardware_dvt', 'issue', '10'], ['software_bug', 'defect', '06'],
  ] as const;
  const sheet = { entryDate: '2026-12-15', projectId: 'P1', projectName: 'Initial', department: 'Test',
    workType: 'testing', category: 'normal', hours: 3.5, transitHours: 1, summary: 'Verify' };
  const risk = { projectId: 'P1', title: 'Delivery', mitigationPlan: 'Check', riskLevel: 'high' };
  const req = { projectId: 'P1', externalItemType: '02', externalWorkItemId: 'R1', title: 'Initial' };
  beforeEach(async () => {
    const verified = {
      issue: 'title,priority,severity,repro_steps', defect: 'title,priority,severity,repro_steps',
      complaint: 'priority', risk: 'title,risk_level,mitigation_plan',
      timesheet: 'entry_date,hours,work_type,category,summary,project_id', requirement: 'title,priority,description',
    };
    vi.stubEnv(entities, Object.keys(verified).join(','));
    vi.stubEnv(projects, 'P1');
    vi.stubEnv(external, undefined);
    for (const [kind, fields] of Object.entries(verified)) {
      vi.stubEnv('RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_FIELDS', fields);
      vi.stubEnv('RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_TYPE_KEY', 'demo_' + kind);
    }
    await ensureWritebackSchema(db);
    await enable();
  });

  it('keeps v3 dormant for missing or invalid scope without interrupting v2', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    for (const [types, ids, items] of [
      [undefined, 'P1'], ['', 'P1'], ['requirement,task', 'P1'], ['requirement', undefined],
      ['requirement', ''], ['requirement', 'P1,*'], ['requirement', 'P1', ''],
      ['risk', 'P1'], ['requirement', 'P10'], ['requirement', 'P1', 'R10'],
    ]) {
      vi.stubEnv(entities, types);
      vi.stubEnv(projects, ids);
      vi.stubEnv(external, items);
      expect((await listIpdRequirements(db)).items[0].writebackEnabled).toBeFalsy();
      await expect(updateIpdRequirement(db, 1, { lockVersion: 1, priority: 'P0' }, actor))
        .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    expect(await jobs()).toEqual([]);
    expect(await rows('SELECT lock_version,local_edited_fields FROM rd_ipd_requirements'))
      .toEqual([{ lock_version: 1, local_edited_fields: [] }]);
    vi.stubEnv(projects, undefined);
    await edit();
    expect(await claimWriteback(db, v3)).toEqual([]);
    const [legacy] = await claimWriteback(db, {});
    expect(await claimWriteback(db, receipt(legacy))).toMatchObject([{ entity_type: 'project', permit_ms: 500 }]);
    await push(legacy);
  });

  it('rechecks scope before reservation, permit and expiry and retires only explicit priority echoes', async () => {
    vi.stubEnv(entities, 'requirement');
    vi.stubEnv(external, 'R1');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_FIELDS', 'priority');
    const sync = (patch: Row) => syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, ...patch }] });
    await sync({ priority: 'P0' });
    await updateIpdRequirement(db, 1, { lockVersion: 1, priority: 'P1' }, actor);
    const pending = await jobs();
    for (const [key, deny, allow] of [[entities, 'risk', 'requirement'], [projects, 'P2', 'P1'], [external, 'R2', 'R1']]) {
      vi.stubEnv(key, deny);
      expect(await claimWriteback(db, v3)).toEqual([]);
      expect(await jobs()).toEqual(pending);
      vi.stubEnv(key, allow);
    }
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ priority: 'P1' });
    vi.stubEnv(external, 'R2');
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toEqual([]);
    expect((await jobs())[0].permitted_at).toBeNull();
    await pg.exec("UPDATE rd_meegle_writeback_outbox SET lease_until=now()-interval '1 second'");
    const expired = await jobs();
    expect(await claimWriteback(db, v3)).toEqual([]);
    expect(await claimWriteback(db, {})).toEqual([]);
    expect(await jobs()).toEqual(expired);
    await pg.exec("UPDATE rd_meegle_writeback_outbox SET lease_until=now()+interval '1 minute'");
    vi.stubEnv(external, 'R1');
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    await sync({});
    const saved = async () => (await rows('SELECT * FROM rd_ipd_requirements'))[0];
    expect((await saved()).local_edited_fields).toEqual(['priority']);
    await sync({ priority: 'P1' });
    expect(await saved()).toMatchObject({ local_edited_fields: [], last_echo_fingerprint: null });
    expect(await jobs()).toHaveLength(1);
  });

  it('isolates risk updates and preserves local fields and newer edits through partial echoes', async () => {
    vi.stubEnv(entities, 'risk');
    vi.stubEnv(external, 'K1');
    verifyCreate('risk');
    const wire = { ...risk, externalWorkItemId: 'K1' };
    const sync = (patch: Row) => syncMeegleWorkItemsToDb(db, { risks: [{ ...wire, ...patch }] });
    await sync({});
    await createIpdRisk(db, risk, actor);
    expect((await listIpdRisks(db)).items.find(r => r.id === 1)?.writebackEnabled).toBe(true);
    const change = { title: 'Revised', riskLevel: 'medium', mitigationPlan: 'Review', description: 'Local',
      status: 'mitigating', lockVersion: 1 };
    await pg.exec("ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT reject_risk CHECK (entity_type <> 'risk')");
    try {
      await expect(updateIpdRisk(db, 1, change, actor)).rejects.toThrow('reject_risk');
    } finally {
      await pg.exec('ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT reject_risk');
    }
    const saved = async () => (await rows('SELECT * FROM rd_ipd_risks WHERE id=1'))[0];
    expect(await saved()).toMatchObject({ lock_version: 1, local_edited_fields: [] });
    expect(await jobs()).toEqual([]);
    await updateIpdRisk(db, 1, change, actor);
    expect(await claimWriteback(db, {})).toEqual([]);
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ name: 'Revised', risk_level: 'medium', mitigation_plan: 'Review' });
    expect(job.before_json).toEqual({ name: 'Delivery', risk_level: 'high', mitigation_plan: 'Check' });
    vi.stubEnv(projects, 'P2');
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toEqual([]);
    vi.stubEnv(projects, 'P1');
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    await updateIpdRisk(db, 1, { title: 'Newer', lockVersion: 2 }, actor);
    await syncMeegleWorkItemsToDb(db, { risks: [{ title: 'Revised', externalWorkItemId: 'K1' }] });
    expect(await saved()).toMatchObject({ title: 'Newer', last_pushed_fields_json: { risk_level: 'medium', mitigation_plan: 'Review' },
      local_edited_fields: ['description', 'mitigation_plan', 'risk_level', 'status', 'title'] });
    await sync({ title: 'Revised', riskLevel: 'medium', mitigationPlan: 'Review', description: 'Remote', status: 'closed' });
    expect(await saved()).toMatchObject({ title: 'Newer', description: 'Local', status: 'mitigating',
      local_edited_fields: ['description', 'status', 'title'], last_pushed_fields_json: {}, last_echo_fingerprint: null });
    expect(await jobs()).toHaveLength(2);
  });

  it('protects risk edits across full and partial sync with writeback enabled', async () => {
    const wire = { ...risk, externalWorkItemId: 'K2', riskType: 'technical', dueDate: '2030-01-02',
      description: 'Initial', status: 'monitoring', mitigationPlan: 'Test' };
    const sync = (entry: Row) => syncMeegleWorkItemsToDb(db, { risks: [entry] });
    await sync(wire);
    const patch = { projectId: 'P2', title: 'Local', riskLevel: 'low', riskType: 'resource',
      mitigationPlan: '', description: 'Notes', status: 'mitigating', dueDate: null };
    const saved = await updateIpdRisk(db, 1, { ...patch, lockVersion: 1 }, actor);
    expect(saved.localEditedFields).toEqual(['description', 'due_date', 'mitigation_plan', 'project_id',
      'risk_level', 'risk_type', 'status', 'title']);
    await sync({ ...wire, title: 'Local' });
    await sync({ externalWorkItemId: 'K2', title: 'Incoming' });
    const [row] = await rows('SELECT * FROM rd_ipd_risks');
    expect(row).toMatchObject({ project_id: 'P2', title: 'Local', risk_level: 'low', risk_type: 'resource',
      mitigation_plan: '', description: 'Notes', status: 'mitigating', due_date: null,
      local_edited_fields: saved.localEditedFields, lock_version: 4 });
    expect(await jobs()).toEqual([]);
  });

  it('requires requester confirmation, audits overrides and rolls back on audit failure', async () => {
    const other = { ...actor, userId: '1', roles: ['admin'] };
    const created = await createIpdRequirement(db, { title: 'Demo', projectId: 'P1', status: '已验证' }, actor);
    const update = (patch: Row, who = actor, verified: string[] = []) =>
      updateIpdRequirement(db, created.id, patch, who, Date.now(), verified);
    await expect(update({ lockVersion: 1, status: '已发布' })).rejects.toMatchObject({ status: 409 });
    const submitted = await update({ lockVersion: 1, acceptanceAction: 'submit' }, other);
    expect(submitted).toMatchObject({ status: 'pending_requester_acceptance', canAccept: false });
    const list = await listIpdRequirements(db, { status: 'pending_requester_acceptance' }, actor);
    expect(list.items[0].canAccept).toBe(true);
    expect(list.facets.byStatus.pending_requester_acceptance).toBe(1);
    await expect(update({ lockVersion: 2, acceptanceAction: 'accept' }, other)).rejects.toMatchObject({ status: 403 });
    await expect(update({ lockVersion: 2, status: '已发布' }, other)).rejects.toMatchObject({ status: 403 });
    await expect(update({ lockVersion: 2, acceptanceAction: 'return', returnReason: ' ' })).rejects.toMatchObject({ status: 400 });
    expect(await update({ lockVersion: 2, acceptanceAction: 'return', returnReason: ' Fix ' }))
      .toMatchObject({ status: '开发中', returnReason: 'Fix' });
    await update({ lockVersion: 3, acceptanceAction: 'submit' });
    const accept = { lockVersion: 4, acceptanceAction: 'accept' };
    await pg.exec("ALTER TABLE rd_requirement_acceptance_audit ADD CONSTRAINT fail_accept CHECK (action <> 'accept')");
    try {
      await expect(update(accept)).rejects.toThrow();
      expect((await rows('SELECT status FROM rd_ipd_requirements'))[0].status).toBe('pending_requester_acceptance');
    } finally {
      await pg.exec('ALTER TABLE rd_requirement_acceptance_audit DROP CONSTRAINT fail_accept');
    }
    expect((await update(accept, other, ['admin'])).status).toBe('已发布');
    await expect(update(accept)).rejects.toMatchObject({ status: 409 });
    const audit = await rows('SELECT * FROM rd_requirement_acceptance_audit ORDER BY id');
    expect(audit.map(a => a.action)).toEqual(['submit', 'return', 'submit', 'accept']);
    expect(audit[1]).toMatchObject({ reason: 'Fix', admin_override: false });
    expect(audit[3]).toMatchObject({ actor_user_id: '1', admin_override: true });
  });

  it('keeps imported closed records and protects pending acceptance without changing unrelated fields', async () => {
    const sync = (status: string, title: string) => syncMeegleWorkItemsToDb(db, {
      requirements: [{ ...req, status, title }, { ...req, externalWorkItemId: 'R2', status: '已发布' }],
    });
    await sync('开发中', 'Before');
    await sync('已发布', 'Submitted');
    await sync('开发中', 'After');
    const result = await listIpdRequirements(db, {}, { userId: '1', verifiedRoles: ['admin'] });
    expect(result.items.find(item => item.id === 1)).toMatchObject({
      title: 'After', status: 'pending_requester_acceptance', canAccept: true,
    });
    expect(result.items.find(item => item.id === 2)?.status).toBe('已发布');
  });

  it('requires an explicit nonempty list of verified fields', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    for (const fields of [undefined, '', ' ', 'title,unknown']) {
      vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_FIELDS', fields);
      expect((await listIpdRequirements(db)).items[0].writebackEnabled).toBeFalsy();
      await expect(updateIpdRequirement(db, 1, { lockVersion: 1, title: 'Blocked' }, actor))
        .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    expect(await jobs()).toEqual([]);
  });

  it('only advertises verified create choices when active', async () => {
    verifyCreate('issue');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_ISSUE_PRIORITY_OPTIONS', 'P0,P2');
    expect((await listIpdIssues(db, { projectId: 'P1' })).createOptions).toEqual({
      hardware_dvt: { priority: ['P0','P2'], severity: ['S0','S1','S2','S3'] },
    });
    await toggleWriteback(db, { enabled: false, version: 1, reason: 'stop' }, '1');
    expect((await listIpdIssues(db)).createOptions).toBeUndefined();
  });

  it('requires a fresh permit and releases only failed fields after terminal failure', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    await updateIpdRequirement(db, 1, { lockVersion: 1, priority: 'P0', title: 'New' }, actor);
    const [job] = await claimWriteback(db, v3);
    await expect(push(job)).rejects.toThrow();
    expect((await jobs())[0].status).toBe('claimed');
    await claimWriteback(db, { ...v3, ...receipt(job) });
    await ackWriteback(db, { ...receipt(job), success: false, durationMs: 1, errorCode: 'REMOTE_ERROR' });
    const saved = async () => (await rows('SELECT * FROM rd_ipd_requirements'))[0];
    expect((await saved()).local_edited_fields).toEqual(['priority','title']);
    await pg.exec('UPDATE rd_meegle_writeback_outbox SET next_retry_at=now()');
    const [retry] = await claimWriteback(db, v3);
    await expect(push(retry)).rejects.toThrow();
    await updateIpdRequirement(db, 1, { lockVersion: 2, title: 'Later' }, actor);
    await updateIpdRequirement(db, 1, { lockVersion: 3, title: 'New' }, actor);
    await ackWriteback(db, { ...receipt(retry), success: false, durationMs: 1, errorCode: 'UNKNOWN_RESULT' });
    expect((await saved()).local_edited_fields).toEqual(['title']);
    await syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, priority: 'P2' }] });
    expect(await saved()).toMatchObject({ title: 'New', priority: 'P2' });
    await toggleWriteback(db, { enabled: false, version: 1, reason: 'stop' }, '1');
    expect((await saved()).local_edited_fields).toEqual([]);
  });

  it.each([null, ''])('distinguishes omitted requirement links from explicit clears (%s)', async clear => {
    const child = { externalWorkItemId: 'R2', title: 'Child' };
    const sync = (patch: Row) => syncMeegleWorkItemsToDb(db, { requirements: [{ ...child, ...patch }] });
    await syncMeegleWorkItemsToDb(db, { requirements: [req, { ...child, projectId: 'P1',
      parentExternalWorkItemId: 'R1', reqLayer: 'system', source: '内部优化' }] });
    await updateIpdRequirement(db, 2, { priority: 'P0', lockVersion: 1 }, actor);
    const [job] = await claimWriteback(db, v3);
    await claimWriteback(db, { ...v3, ...receipt(job) });
    await push(job);
    const saved = async () => (await rows('SELECT * FROM rd_ipd_requirements WHERE id=2'))[0];
    expect((await sync({ projectId: 'P2' })).streams.requirements.deferredExternalWorkItemIds).toEqual(['R2']);
    expect((await sync({ priority: 'P0' })).streams.requirements.updated).toBe(1);
    expect(await saved()).toMatchObject({ project_id: 'P1', req_layer: 'system', source: '内部优化',
      parent_req_id: 1, local_edited_fields: [] });
    await sync({ projectId: undefined, parentExternalWorkItemId: undefined });
    expect(await saved()).toMatchObject({ project_id: 'P1', parent_req_id: 1 });
    await sync({ parentExternalWorkItemId: clear });
    expect(await saved()).toMatchObject({ project_id: 'P1', parent_req_id: null });
    await sync({ projectId: clear });
    expect((await saved()).project_id).toBeNull();
  });

  it('keeps native creates local by default even with all types enabled', async () => {
    for (const sourceType of ['customer_complaint', 'hardware_dvt', 'software_bug']) {
      await createIpdIssue(db, { title: 'Native', projectId: 'P1', sourceType }, actor);
    }
    await createIpdRisk(db, risk, actor);
    await createIpdTimesheet(db, sheet, actor);
    await createIpdRequirement(db, { projectId: 'P1', title: 'Local' }, actor);
    expect(await jobs()).toEqual([]);
    expect((await rows('SELECT * FROM rd_ipd_issues')).map(row => row.local_edited_fields)).toEqual([[], [], []]);
  });

  it('isolates the old worker and ignores malformed or colliding optional routes', async () => {
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_TYPE_KEY', TYPES.task);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_ISSUE_TYPE_KEY', 'invalid key');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_COMPLAINT_PRIORITY_FIELD_KEY', '_work_item_status');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_TIMESHEET_TYPE_KEY', undefined);
    await ensureWritebackSchema(db);
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    await updateIpdRequirement(db, 1, { priority: 'P0', lockVersion: 1 }, actor);
    await edit();
    expect(await writebackStatus(db)).toMatchObject({ effective: true, contractVersion: '2026-12-path-a-v2' });
    const [legacy] = await claimWriteback(db, { limit: 1 });
    expect(legacy.entity_type).toBe('project');
    expect(await claimWriteback(db, {})).toEqual([]);
    expect(await claimWriteback(db, { ...v3, ...receipt(legacy) })).toEqual([]);
    expect(await claimWriteback(db, receipt(legacy))).toMatchObject([{ permit_ms: 500 }]);
    const [next] = await claimWriteback(db, v3);
    expect(next.entity_type).toBe('requirement');
    expect(await claimWriteback(db, receipt(next))).toEqual([]);
    await push(legacy);
    expect((await jobs())[1].status).toBe('succeeded');
  });

  it('keeps native 8D records out of the Meegle priority edit path', async () => {
    const complaint = await createIpdIssue(db, {
      projectId: 'P1', title: 'Native complaint', sourceType: 'customer_complaint',
    }, actor);
    await expect(updateIpdIssue(db, complaint.id, { priority: 'P0', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'COMPLAINT_REQUIRED' });
    expect(await jobs()).toEqual([]);
    expect(await rows('SELECT lock_version, local_edited_fields FROM rd_ipd_issues'))
      .toEqual([{ lock_version: 1, local_edited_fields: [] }]);
  });

  it('keeps paged complaint facets scoped while returning verified writeback and creation options', async () => {
    verifyCreate('issue');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_ISSUE_PRIORITY_OPTIONS', 'P0,P2');
    await createIpdIssue(db, { projectId: 'P1', sourceType: 'customer_complaint', title: 'Native' }, actor);
    await syncMeegleWorkItemsToDb(db, { issues: ['C1', 'C2'].map(externalWorkItemId => ({
      projectId: 'P1', externalItemType: '11', externalWorkItemId, title: 'Synced', priority: 'P0',
    })) });
    const filter = { sourceType: 'customer_complaint', projectId: 'P1', page: 1, pageSize: 1 } as const;
    const native = await listIpdIssues(db, filter);
    expect(native).toMatchObject({ total: 1, complaintFacets: { projects: { P1: 1 } },
      items: [{ sourceSystem: 'native' }] });
    expect(native.items[0].writebackEnabled).toBeFalsy();
    const synced = await listIpdIssues(db, { ...filter, sourceSystem: 'meegle', page: 2 });
    expect(synced).toMatchObject({ total: 2, complaintFacets: { projects: { P1: 2 } },
      createOptions: { hardware_dvt: { priority: ['P0', 'P2'] } },
      items: [{ sourceSystem: 'meegle', writebackEnabled: true, writebackFields: ['priority'] }] });
    expect(await jobs()).toEqual([]);
  });

  it('only sends verified complaint priority and never uses synthetic text or defaults as echoes', async () => {
    const wire = { projectId: 'P1', externalItemType: '11', externalWorkItemId: 'C1', title: 'Generated' };
    const sync = (fields: Row) => syncMeegleWorkItemsToDb(db, { issues: [{ ...wire, ...fields }] });
    await sync({ priority: 'P0' });
    const change = (patch: Row) => updateIpdIssue(db, 1, { lockVersion: 1, ...patch }, actor);
    for (const patch of [{ title: 'Other' }, { reproSteps: 'Text' }, { rootCause: 'Text' },
      { severity: 'S2' }, { status: 'triaged' }, { priority: 'P3' }]) {
      await expect(change(patch)).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    await change({ priority: 'P1' });
    const [job] = await claimWriteback(db, v3);
    expect(job).toMatchObject({ entity_type: 'complaint', type_key: 'demo_complaint', operation: 'update' });
    expect(job.after_json).toEqual({ priority: 'P1' });
    expect(job.before_json).toEqual({ priority: 'P0' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    await sync({ title: 'Different', status: 'triaged' });
    expect((await rows('SELECT * FROM rd_ipd_issues'))[0]).toMatchObject({
      title: 'Generated', status: 'triaged', local_edited_fields: ['priority'], last_pushed_fields_json: { priority: 'P1' },
    });
    await sync({ priority: 'P1' });
    expect((await rows('SELECT * FROM rd_ipd_issues'))[0].local_edited_fields).toEqual([]);
    expect(await jobs()).toHaveLength(1);
  });

  it('enforces field, option and update switches before tracking and dispatch', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    const update = (patch: Row) => updateIpdRequirement(db, 1, { lockVersion: 1, ...patch }, actor);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_UPDATE_ENABLED', 'false');
    await expect(update({ title: 'Denied' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_UPDATE_ENABLED', 'true');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_FIELDS', 'priority');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_PRIORITY_OPTIONS', 'P0,P1');
    await expect(update({ title: 'Denied' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await expect(update({ priority: 'P2' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    expect((await rows('SELECT * FROM rd_ipd_requirements'))[0].local_edited_fields).toEqual([]);
    const hint = { writebackEnabled: true, writebackFields: ['priority'], writebackOptions: { priority: ['P0','P1'] } };
    expect((await listIpdRequirements(db)).items[0]).toMatchObject(hint);
    expect(await update({ priority: 'P0' })).toMatchObject(hint);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_PRIORITY_OPTIONS', 'P1');
    expect(await claimWriteback(db, v3)).toEqual([]);
    expect((await jobs())[0].status).toBe('dead_letter');
    expect((await rows('SELECT * FROM rd_ipd_requirements'))[0].local_edited_fields).toEqual([]);
    await syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, priority: 'P1' }] });
    expect((await rows('SELECT * FROM rd_ipd_requirements'))[0].priority).toBe('P1');
  });

  it.each(issueCases)('binds %s only to its own type and consumes explicit observations', async (sourceType, kind, code) => {
    verifyCreate(kind);
    const issue = await createIpdIssue(db, { projectId: 'P1', title: 'Fault', sourceType,
      reproSteps: 'Observe', severity: 'S2', priority: 'P0', rootCause: 'Internal', ownerName: 'tester-1' }, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job).toMatchObject({ operation: 'create', type_key: 'demo_' + kind, entity_type: kind, external_id: null });
    expect(job.after_json).toEqual({ name: 'Fault', description: 'Observe', severity: 'S2', priority: 'P0' });
    const wire = { externalWorkItemId: 'I1', externalItemType: code, projectId: 'P1', title: 'Fault' };
    const sync = (fields = {}) => syncMeegleWorkItemsToDb(db, { issues: [{ ...wire, ...fields }] });
    const delayed = (await sync()).streams.issues;
    expect(delayed.skipped).toBe(1);
    expect(delayed.deferredExternalWorkItemIds).toEqual(['I1']);
    await expect(push(job)).rejects.toThrow();
    await expect(push(job, 'I1')).rejects.toThrow();
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await expect(updateIpdIssue(db, issue.id, { sourceType: 'customer_complaint', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'WRITEBACK_PENDING' });
    await push(job, 'I1');
    expect((await listIpdIssues(db)).items[0]).toMatchObject({ id: issue.id, writebackEnabled: true });
    expect((await sync({ externalItemType: code === '10' ? '06' : '10' })).streams.issues.skipped).toBe(1);
    await sync({ severity: 'S2' });
    const get = async () => (await rows('SELECT * FROM rd_ipd_issues'))[0];
    expect(await get()).toMatchObject({ priority: 'P0', root_cause: 'Internal', external_item_type: code,
      status: 'open', local_edited_fields: ['priority', 'repro_steps'] });
    await sync({ status: 'open', priority: 'P0', reproSteps: 'Observe' });
    expect((await get()).local_edited_fields).toEqual([]);
    await expect(updateIpdIssue(db, issue.id, { status: 'triaged', lockVersion: 4 }, actor))
      .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    if (code === '10') {
      await expect(updateIpdIssue(db, issue.id, { priority: 'P3', lockVersion: 4 }, actor))
        .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    const priority = code === '06' ? 'P3' : 'P2';
    await updateIpdIssue(db, issue.id, { title: 'New', priority, lockVersion: 4 }, actor);
    const [update] = await claimWriteback(db, v3);
    expect(update.after_json).toEqual({ name: 'New', priority });
    expect(await claimWriteback(db, { ...v3, ...receipt(update) })).toMatchObject([{ permit_ms: 500 }]);
    await push(update);
    await sync({ title: 'New', priority, status: 'triaged' });
    await sync({ title: 'New' });
    expect((await get()).status).toBe('triaged');
    expect((await get()).last_echo_fingerprint).toBeNull();
    expect(await jobs()).toHaveLength(2);
  });

  it('updates requirements only and preserves newer edits across a partial echo', async () => {
    await createIpdRequirement(db, { projectId: 'P1', title: 'Local' }, actor);
    expect(await jobs()).toHaveLength(0);
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    const update = (lockVersion: number, fields: Row) => updateIpdRequirement(db, 2, { lockVersion, ...fields }, actor);
    await expect(update(1, { projectId: 'other' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await expect(update(1, { targetVersion: 'v1' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await update(1, { title: 'Revised', priority: 'P0', description: 'A'.repeat(400) });
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ name: 'Revised', priority: 'P0', description: 'A'.repeat(400) });
    await update(2, { title: 'Next' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    await syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, title: 'Revised', targetVersion: 'v1', description: '' }] });
    const [saved] = await rows('SELECT * FROM rd_ipd_requirements WHERE id=2');
    expect(saved).toMatchObject({ title: 'Next', target_version: 'v1', priority: 'P0', local_edited_fields: ['description','priority','title'] });
    expect(saved.last_pushed_fields_json).toEqual({ priority: 'P0', description: 'A'.repeat(400) });
    expect((await claimWriteback(db, v3))[0].after_json).toEqual({ name: 'Next' });
    expect(await jobs()).toHaveLength(2);
  });

  it('keeps sheet ownership local, respects the daily limit and merges numeric hour echoes', async () => {
    verifyCreate('timesheet');
    const created = await createIpdTimesheet(db, sheet, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ entry_date: sheet.entryDate, hours: 3.5, work_type: 'testing',
      category: 'normal', summary: 'Verify', project_id: 'P1' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await expect(deleteIpdTimesheet(db, created.id, actor)).rejects.toMatchObject({ code: 'WRITEBACK_PENDING' });
    await push(job, 'S1');
    await expect(deleteIpdTimesheet(db, created.id, actor)).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    const update = { hours: 4, lockVersion: 2 };
    const other = { ...actor, userId: '24' };
    await expect(updateIpdTimesheet(db, created.id, update, other)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(updateIpdTimesheet(db, created.id, update, other, ['admin'])).rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    await updateIpdTimesheet(db, created.id, update, actor);
    const [change] = await claimWriteback(db, v3);
    expect(change.after_json).toEqual({ hours: 4 });
    expect(await claimWriteback(db, { ...v3, ...receipt(change) })).toMatchObject([{ permit_ms: 500 }]);
    await push(change);
    const wire = { externalItemType: '05', externalWorkItemId: 'S1' };
    const sync = (fields: Row) => syncMeegleWorkItemsToDb(db, { timesheets: [{ ...wire, ...fields }] });
    await expect(sync({ submittedByUserId: '24' })).rejects.toMatchObject({ code: 'INVALID_SYNC_PAYLOAD' });
    expect((await sync({ externalWorkItemId: 'S2', hours: 1 })).totals.skipped).toBe(1);
    await sync({ hours: 4, entryDate: sheet.entryDate, summary: sheet.summary, projectId: 'P1', workType: 'testing' });
    const get = async () => (await rows('SELECT * FROM rd_ipd_timesheets'))[0];
    expect((await get()).local_edited_fields).toEqual(['category']);
    await sync({ category: 'normal' });
    expect((await get()).last_echo_fingerprint).toBeNull();
    expect((await sync({ hours: 24 })).totals.skipped).toBe(1);
    await sync({ hours: 6 });
    expect(Number((await get()).total_hours)).toBe(7);
    expect((await get()).submitted_by_user_id).toBe('23');
    expect(await jobs()).toHaveLength(2);
  });

  it('rechecks the risk binding, prevents deletes and rejects forged routing, keys and stale versions', async () => {
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_RISK_LEVEL_FIELD_KEY', 'rank');
    verifyCreate('risk');
    const created = await createIpdRisk(db, risk, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ name: 'Delivery', rank: 'high', mitigation_plan: 'Check' });
    await claimWriteback(db, { ...v3, ...receipt(job) });
    await expect(deleteIpdRisk(db, created.id)).rejects.toMatchObject({ code: 'WRITEBACK_PENDING' });
    await push(job, 'K1');
    await expect(updateIpdRisk(db, created.id, { status: 'closed', lockVersion: 2 }, actor))
      .resolves.toMatchObject({ status: 'closed', lockVersion: 3 });
    await expect(deleteIpdRisk(db, created.id)).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    vi.stubEnv(external, 'K2');
    const updated = await updateIpdRisk(db, created.id, { mitigationPlan: 'Recheck', lockVersion: 3 }, actor);
    expect(updated.writebackEnabled).toBeFalsy();
    expect(updated.localEditedFields).toEqual(expect.arrayContaining(['status', 'mitigation_plan']));
    expect(await jobs()).toHaveLength(1);
    // A queued update from a previous scope must stay pending outside the current pilot.
    const [original] = await jobs();
    vi.stubEnv(external, 'K1');
    await insertEvents(db, undefined, [{ ...original, external_id: 'K1', operation: 'update',
      idempotency_key: 'a'.repeat(64), local_version: 3 }]);
    vi.stubEnv(external, 'K2');
    expect(await claimWriteback(db, v3)).toEqual([]);
    expect((await jobs())[1]).toMatchObject({ status: 'pending', claim_token: null });
    await expect(updateIpdRisk(db, created.id, { title: 'Late', lockVersion: 2 }, actor))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const saved = (await jobs())[1];
    for (const patch of [{ operation: 'delete' }, { space_key: 'other' }, { meegle_type_key: 'demo_defect' },
      { after_json: { owner_name: 'tester-1' }, changed_fields_json: ['owner_name'] }]) {
      expect(() => validateEnvelope({ ...saved, ...patch })).toThrow();
    }
    await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET operation='delete' WHERE id=2")).rejects.toThrow();
    await pg.exec("UPDATE rd_ipd_risks SET external_item_type='10'");
    vi.stubEnv(external, 'K1');
    expect(await claimWriteback(db, v3)).toEqual([]);
    expect(await jobs()).toHaveLength(2);
  });

  it('denies unverified members and rolls back native creation if the outbox rejects an event', async () => {
    verifyCreate('issue');
    verifyCreate('risk');
    await expect(createIpdIssue(db, { projectId: 'P1', title: 'Test' }, { ...actor, userId: '99' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    expect(await rows('SELECT * FROM rd_ipd_issues')).toHaveLength(0);
    await pg.exec("ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT test_fail CHECK (status <> 'pending')");
    try {
      await expect(createIpdRisk(db, risk, actor)).rejects.toThrow();
      expect(await rows('SELECT * FROM rd_ipd_risks')).toHaveLength(0);
    } finally {
      await pg.exec('ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT test_fail');
    }
    expect(await jobs()).toHaveLength(0);
  });

  it('requires the route and both switches, excludes native projects and does not replay uncertain creates', async () => {
    verifyCreate('risk');
    await createIpdRisk(db, { ...risk, projectId: 'NAT-1' }, actor);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_TYPE_KEY', undefined);
    await createIpdRisk(db, risk, actor);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_TYPE_KEY', 'demo_risk');
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'false');
    await createIpdRisk(db, risk, actor);
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'true');
    await toggleWriteback(db, { version: 1, enabled: false, reason: 'stop' }, '1');
    await createIpdRisk(db, risk, actor);
    expect(await jobs()).toHaveLength(0);
    await toggleWriteback(db, { version: 2, enabled: true, reason: 'resume' }, '1');
    await createIpdRisk(db, risk, actor);
    const [job] = await claimWriteback(db, v3);
    await ackWriteback(db, { ...receipt(job), success: false, errorCode: 'TIMEOUT', durationMs: 50 });
    expect((await jobs())[0].status).toBe('dead_letter');
    expect(await claimWriteback(db, v3)).toEqual([]);
  });

  it('upgrades a v2 operation check in place and retains the field and type fences', async () => {
    await edit('Keep');
    await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT rd_wb_operation_v5,
      ADD CHECK ((operation='update' AND external_id IS NOT NULL) OR
        (operation='create_subtask' AND entity_type='subtask' AND parent_external_id IS NOT NULL));
      ALTER TABLE rd_meegle_writeback_outbox RENAME CONSTRAINT rd_wb_fields_v5 TO rd_wb_fields_v2`);
    await ensureWritebackSchema(db);
    await ensureWritebackSchema(db);
    expect((await writebackStatus(db)).contractVersion).toBe('2026-12-path-a-v2');
    expect((await writebackStatus(db)).itemContractVersion).toBe('2026-12-path-a-v3');
    verifyCreate('risk');
    await createIpdRisk(db, risk, actor);
    expect((await jobs()).map(j => j.operation)).toEqual(['update', 'create']);
    await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET meegle_type_key='demo_issue' WHERE id=2"))
      .rejects.toThrow('invalid writeback route');
    await expect(pg.exec(`UPDATE rd_meegle_writeback_outbox SET after_json='{"assignee":"tester-1"}' WHERE id=2`))
      .rejects.toThrow();
  });

  it('keeps bulk issue edits in the original transaction and never publishes the owner', async () => {
    await syncMeegleWorkItemsToDb(db, { issues: [{
      projectId: 'P1', title: 'Fault', externalItemType: '06', externalWorkItemId: 'I9',
    }] });
    await bulkEditWorkItems(db, { entityType: 'issues', ids: [1], patch: { severity: 'S2' } }, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job.entity_type).toBe('defect');
    expect(job.after_json).toEqual({ severity: 'S2' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    expect((await rows('SELECT * FROM rd_ipd_issues'))[0].local_edited_fields).toEqual(['severity']);
    expect(await rows('SELECT * FROM rd_meegle_writeback_audit')).toHaveLength(1);
  });
});

describe('项目周会同步', () => {
  const at = Date.parse(fetchedAt);
  const weekly = { completed: '评审完成', nextPlan: '开始验证', risks: '延期', required: false };
  const wire = { field_90147d: '评审完成', field_e73934: '开始验证', field_ec94b9: '延期', field_9385be: false };
  const sync = (fields: Row, time = fetchedAt) => syncMeegleToDb(db, {
    ...full('Initial'), fetchedAt: time, projects: [{ ...project, ...fields }],
  });
  const save = (changes: Row, expectedLockVersion = 1, time = at) =>
    updateIpdProject(db, { projectId: 'P1', expectedLockVersion, weekly: changes }, actor, time);
  const get = async () => (await rows('SELECT * FROM rd_projects'))[0];

  const v2 = { contractVersion: '2026-12-path-a-v2' };
  const capable = { ...v2, supportsWeekly: true };
  const weeklySwitch = 'RD_MEEGLE_WRITEBACK_WEEKLY_ENABLED';

  it('仅开全局双开关时周会仅落本地与当周快照，混合编辑仍可发送名称', async () => {
    vi.stubEnv(weeklySwitch, undefined);
    await enable();
    expect((await save(weekly)).project.weekly).toEqual(weekly);
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    expect(await jobs()).toEqual([]);
    expect(await claimWriteback(db, v2)).toEqual([]);
    expect(await claimWriteback(db, capable)).toEqual([]);
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 2, name: 'Renamed',
      weekly: { required: true } }, actor, at);
    const [job] = await claimWriteback(db, v2);
    expect(job.after_json).toEqual({ name: 'Renamed' });
    expect(job.before_json).toEqual({ name: 'Initial' });
    expect((await get()).weekly_required).toBe(true);
  });

  it('领取和发送前均校验独立开关及显式能力，旧客户端不能领取存量混合任务', async () => {
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 1, name: 'Renamed', weekly }, actor, at);
    expect(await claimWriteback(db, {})).toEqual([]);
    expect(await claimWriteback(db, v2)).toEqual([]);
    expect(await claimWriteback(db, { ...v2, supportsWeekly: false })).toEqual([]);
    vi.stubEnv(weeklySwitch, 'false');
    expect(await claimWriteback(db, capable)).toEqual([]);
    expect((await jobs())[0].status).toBe('pending');
    vi.stubEnv(weeklySwitch, 'true');
    const [job] = await claimWriteback(db, capable);
    expect(job.after_json).toEqual({ ...wire, name: 'Renamed' });
    expect(await claimWriteback(db, { ...v2, ...receipt(job) })).toEqual([]);
    vi.stubEnv(weeklySwitch, 'false');
    expect(await claimWriteback(db, { ...capable, ...receipt(job) })).toEqual([]);
    vi.stubEnv(weeklySwitch, 'true');
    expect(await claimWriteback(db, { ...capable, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
  });

  it.each([
    [true, true], [false, false], ['是', true], ['否', false], ['2xwb13xrj', true], ['fk956l6s0', false],
  ] as const)('入站与项目更新统一解析周会选项 %s', async (value, expected) => {
    await sync({ fields: [{ field_key: 'field_9385be', field_value: value }] });
    expect((await get()).weekly_required).toBe(expected);
    await save({ required: !expected }, 2);
    expect((await save({ required: value }, 3)).project.weekly?.required).toBe(expected);
    expect(await weeklyBoardSnapshots(db, '2026-12-14', ['P1'])).toMatchObject([{ projectId: 'P1', required: expected }]);
    expect(await weeklyBoardSnapshots(db, '2026-12-07', ['P1'])).toEqual([]);
    expect(await weeklyBoardSnapshots(db, '2026-12-14', ['P2'])).toEqual([]);
  });

  it('升级旧版 v3 白名单后保留待发项目，并允许四项周会字段入队', async () => {
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    await edit('Keep');
    await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox
      DROP CONSTRAINT rd_wb_fields_v5,
      ADD CONSTRAINT rd_wb_fields_v3 CHECK (entity_type <> 'project' OR (after_json - 'name') = '{}'::jsonb)`);
    await ensureWritebackSchema(db);
    await ensureWritebackSchema(db);
    await save(weekly, 2);
    expect(await jobs()).toMatchObject([
      { status: 'pending', after_json: { name: 'Keep' } },
      { status: 'pending', after_json: {
        weekly_completed: weekly.completed, weekly_next_plan: weekly.nextPlan,
        weekly_risks: weekly.risks, weekly_required: false,
      } },
    ]);
    await expect(pg.exec(`UPDATE rd_meegle_writeback_outbox SET after_json='{"field_a2baac":"bad"}' WHERE id=2`))
      .rejects.toThrow('rd_wb_fields_v5');
  });

  it('新列均可空且具备原生控件和标题，历史表隔离 REST', async () => {
    const added = RD_PROJECTS_ADDITIVE_FIELDS.filter(f => f.name.startsWith('weekly_'));
    expect(added).toHaveLength(5);
    for (const field of added) {
      expect(field.allowNull).toBe(true);
      expect(field.interface).toBeTruthy();
      expect(field.uiSchema?.title).toBeTruthy();
      expect((await get())[field.name]).toBeNull();
    }
    expect(RESTRICTED_REST_COLLECTION_NAMES).toContain('rd_project_weekly_snapshots');
    expect(READONLY_REST_COLLECTION_NAMES).not.toContain('rd_project_weekly_snapshots');
  });

  it('全量只认键，冲突同名不串号，同周幂等，跨周保留，旧包不回滚', async () => {
    const fields = [
      { field_key: 'field_a2baac', field_name: '下周计划', field_value: '同名干扰' },
      ...Object.entries(wire).map(([field_key, field_value]) => ({ field_key, field_value })),
    ];
    await sync({ fields });
    await sync({ fields });
    expect(await get()).toMatchObject({ weekly_next_plan: '开始验证', lock_version: 2, weekly_required: false });
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    await sync({ field_e73934: '试产' }, '2026-12-17T01:00:00Z');
    await sync({ field_9385be: '是', field_ec94b9: null }, '2026-12-20T16:00:00Z');
    await sync({ fields });
    expect(await weeklyHistory(db, 'P1')).toEqual([
      { ...weekly, nextPlan: '试产', required: true, risks: null, weekStart: '2026-12-21' },
      { ...weekly, nextPlan: '试产', weekStart: '2026-12-14' },
    ]);
    expect(await weeklyHistory(db, 'P2')).toEqual([]);
    expect(await get()).toMatchObject({ weekly_required: true, weekly_next_plan: '试产', weekly_risks: null });
    expect(await jobs()).toEqual([]);
  });

  it('回写只发白名单，增量只释放匹配回声，新本地修改保持保护', async () => {
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    const result = await save(weekly);
    expect(result.project.weekly).toEqual(weekly);
    const [job] = await claimWriteback(db, capable);
    expect(job.after_json).toEqual(wire);
    expect(job.changed_fields_json).toEqual(Object.keys(wire));
    expect(job.before_json).toEqual(Object.fromEntries(Object.keys(wire).map(key => [key, null])));
    await push(job);
    await save({ nextPlan: '复核' }, 2);
    await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: 'P1',
      workflow: { stages: ['A'], nodes: [] }, projectPatch: { ...project, field_9385be: 0, field_e73934: '开始验证' } });
    expect(await get()).toMatchObject({
      weekly_next_plan: '复核', weekly_required: false,
      local_edited_fields: ['weekly_completed', 'weekly_next_plan', 'weekly_risks'],
      last_pushed_fields_json: { weekly_completed: weekly.completed, weekly_risks: weekly.risks },
    });
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, nextPlan: '复核', weekStart: '2026-12-14' }]);
    const [second] = await claimWriteback(db, capable);
    expect(second.after_json).toEqual({ field_e73934: '复核' });
    await push(second);
    await sync({ ...wire, field_e73934: '复核' });
    expect((await get()).local_edited_fields).toEqual([]);
    expect(await jobs()).toHaveLength(2);
  });

  it('拒绝非法输入、重复键、越界与过期版本，不写审计和快照', async () => {
    for (const change of [{ field_a2baac: '禁止' }, { required: 'false' }, { risks: 'x'.repeat(4001) }]) {
      await expect(save(change)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    await expect(sync({ ...wire, fields: [{ field_key: 'field_e73934', field_value: '重复' }] }))
      .rejects.toMatchObject({ code: 'INVALID_SYNC_PAYLOAD' });
    await expect(save(weekly, 2)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toEqual([]);
    expect(await weeklyHistory(db, 'P1')).toEqual([]);
  });

  it('本地项目与关闭回写时正常留存长文本和清空记录', async () => {
    await save({ completed: '周'.repeat(300) });
    expect(await jobs()).toEqual([]);
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    await save({ completed: null }, 2);
    const [job] = await claimWriteback(db, capable);
    expect(job.before_json).toEqual({ field_90147d: '周'.repeat(300) });
    expect(job.after_json).toEqual({ field_90147d: null });
    await pg.exec("UPDATE rd_projects SET source='native',data_source='native'");
    await save(weekly, 3);
    expect(await jobs()).toHaveLength(1);
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toHaveLength(3);
  });
});
}
