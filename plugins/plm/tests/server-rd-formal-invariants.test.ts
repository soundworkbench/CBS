import { PGlite } from '@electric-sql/pglite';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createMockDb } from './ipd-ops-fixture';
import { forProjectViewer, invalidateMembership, ProjectScope } from '../src/server/project-scope';
import { getWorkboxSummary } from '../src/server/workbox/workbox-service';
import { createIpdTask, listIpdTasks } from '../src/server/ipd-ops/tasks-service';
import { createCommercialLoopActions } from '../src/server/commercial-loop/actions';
import { createPreResearchActions, PRE_RESEARCH_ACTION_NAMES } from '../src/server/pre-research/actions';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName, listVisibleMcpToolsForContext } from '../src/server/mcp';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import { deleteIpdProject, deleteIpdTask } from '../src/server/ipd-ops/soft-delete';
import { searchCommandPalette } from '../src/server/power-ux/command-search-service';
import { softDeleteDdl } from '../src/server/ipd-ops/soft-delete-schema';
import { buildWorkboxDdlStatements } from '../src/server/workbox/collections';
import { signoffEcrReviewNode } from '../src/server/plm/ecr-review-service';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { trackItem } from '../src/server/meegle-writeback/item-edits';
import * as writeback from '../src/server/meegle-writeback/enqueue';
import { fingerprint } from '../src/server/meegle-writeback/contract';
import { buildGitVaultDdlStatements } from '../src/server/git-vault/ddl';
import { lockVaultFile, unlockVaultFile } from '../src/server/git-vault/service';
import { downloadVaultFile } from '../src/server/plm/vault-version-service';

vi.mock('@nocobase/database', () => ({ defineCollection: (schema: unknown) => schema }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pg = new PGlite();
afterAll(async () => { await pg.close(); });

const project = { projectId: 'A', confirmName: '隔离样机', lockVersion: 1 };
const admin = { actorId: '9', actorRoles: ['admin'], expectedLockVersion: 1 };
const member = { userId: '2', name: '示例乙', roles: ['rd_member'] };
async function projectFixture(source: string | null = 'native') {
  invalidateMembership();
  const db = createMockDb(['rd_projects', 'rd_workflow_nodes', 'rd_node_audit_logs', 'rd_node_deliverables',
    'rd_ipd_risks', 'rd_ipd_requirements', 'rd_plm_files', 'rd_approval_delegations', 'users', 'rolesUsers']);
  const model = (table: string) => db.getCollection(table).model;
  await model('rd_projects').create({ work_item_id: project.projectId, name: project.confirmName,
    lock_version: 1, source, data_source: source, project_manager_user_id: '1' });
  await model('users').create({ id: 1, nickname: '示例甲' });
  await model('users').create({ id: 2, nickname: member.name });
  return { db, model };
}

async function assignment() {
  const { db, model } = await projectFixture();
  const assign = (title: string, assigneeUserId: string) => createIpdTask(db,
    { projectId: 'A', title, assigneeUserId, ownerRole: '项目经理' }, { userId: '1', name: '示例甲' });
  const mine = await assign('执行样机测试', '2');
  const sibling = await assign('同项目保密任务', '1');
  invalidateMembership();
  const viewer = { ...member, displayName: member.name };
  return { db, model, mine, sibling, viewer, scoped: forProjectViewer(db, viewer) };
}

describe('1 · assignment grants only the assigned task', () => {
  const forbidden = { status: 403, code: 'PROJECT_FORBIDDEN' };
  it('keeps project membership, listing and direct reads closed after assignment', async () => {
    const { db, scoped, viewer } = await assignment();
    expect((await new ProjectScope(db, viewer).visible()).codes.has('A')).toBe(false);
    const projects = scoped.getCollection('rd_projects')!.model;
    expect(await projects.findAll()).toEqual([]);
    await expect(projects.findOne({ where: { work_item_id: 'A' } })).rejects.toMatchObject(forbidden);
    await expect(listIpdTasks(scoped, { projectId: 'A' })).rejects.toMatchObject(forbidden);
  });

  it('exposes exactly one task in both lists and denies lateral reads and deletion', async () => {
    const { db, scoped, mine, sibling, model } = await assignment();
    expect((await listIpdTasks(scoped)).flat.map(t => t.id)).toEqual([mine.id]);
    const summary = await getWorkboxSummary(scoped, member);
    expect(summary.myTasks.map(t => t.id)).toEqual(['task:' + mine.id]);
    expect(JSON.stringify(summary)).not.toMatch(/同项目保密任务|隔离样机/);
    await expect(scoped.getCollection('rd_ipd_tasks')!.model.findOne({ where: { id: sibling.id } }))
      .rejects.toMatchObject(forbidden);
    await expect(deleteIpdTask(db, mine.id, { actorId: member.userId, actorRoles: member.roles, expectedLockVersion: 1 }))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(await model('rd_ipd_tasks').findOne({ where: { id: mine.id } })).toMatchObject({ lock_version: 1 });
  });
});

const email = ['fixture-canary', 'example.invalid'].join('@');
function request(db: any, role: string | null, method = 'GET') {
  const currentUser = role ? { id: '8', roles: [role], email, username: 'fixture-canary' } : null;
  return { db, state: { currentUser, currentRole: 'admin' }, headers: { 'x-role': 'admin' },
    request: { method, body: {}, query: {} }, status: 0, body: undefined } as any;
}

function expectPrivate(body: unknown) {
  expect(scanZeroPiiStrict(body)).toEqual([]);
  expect(JSON.stringify(body)).not.toMatch(/fixture-canary|restricted-sample|npv_?k|771234|storage_rel_path/i);
  expect(body).not.toHaveProperty('data');
}

describe('2 · confidential records stay private across REST and MCP', () => {
  it.each([null, 'rd_member', 'rd_admin', 'plm_admin'])('ignores asserted financial privileges for %s', async role => {
    const db = createMockDb(['rolesUsers', 'rd_business_cases', 'rd_post_launch_reviews']);
    if (role) await db.getCollection('rolesUsers').model.create({ userId: '8', roleName: role });
    const cases = db.getCollection('rd_business_cases').model;
    await cases.create({ title: 'restricted-sample', npv_k: 771234, email });
    const reads = vi.spyOn(cases, 'findAll');
    const actions = createCommercialLoopActions(db);
    for (const action of [actions.businessCasesList, actions.businessCaseGet, actions.plrList]) {
      const ctx = request(db, role);
      await action(ctx, async () => {});
      expect(ctx.status).toBe(role ? 403 : 401);
      expect(ctx.body.error.code).toBe(role ? 'FORBIDDEN_FINANCIAL_ACCESS' : 'UNAUTHENTICATED');
      expectPrivate(ctx.body);
    }
    expect(reads).not.toHaveBeenCalled();
  });

  it.each([null, 'rd_member', 'admin', 'root'])('denies every private research operation for %s', async role => {
    const db = createMockDb();
    const actions = createPreResearchActions(db);
    for (const name of PRE_RESEARCH_ACTION_NAMES) {
      const ctx = request(db, role, name.includes('Upsert') ? 'POST' : 'GET');
      await actions[name](ctx, async () => {});
      if (role && name === 'preResearchAccess') {
        expect(ctx.body.data).toEqual({ allowed: false });
        expect(scanZeroPiiStrict(ctx.body)).toEqual([]);
      } else {
        expect(ctx.status).toBe(role ? 403 : 401);
        expect(ctx.body.error.code).toBe(role ? 'FORBIDDEN' : 'UNAUTHENTICATED');
        expectPrivate(ctx.body);
      }
    }
    expect(db.txCount).toBe(0);
  });

  it.each(['admin', 'rd_member'])('denies both discovery and direct MCP invocation for %s outside its scope', async role => {
    const auth = { userId: '8', numericUserId: 8, displayName: 'fixture-canary', roles: [role],
      keyId: 'fixture', keyName: '', keyPrefix: '', ...computeMcpCapabilitiesFromRoles([role], true) };
    const hidden = ['rd_pre_research_list_topics', 'rd_pre_research_list_documents',
      'rd_pre_research_get_document', 'rd_pre_research_upsert_record'];
    if (role === 'rd_member') hidden.push('biz_cases_list', 'biz_case_get', 'biz_plr_list');
    const visible = listVisibleMcpToolsForContext(auth).map(tool => tool.name);
    expect(visible.length).toBeGreaterThan(0);
    for (const name of hidden) {
      expect(visible).not.toContain(name);
      const tool = getMcpToolByName(name)!;
      await expect(tool.execute(createMockDb(), { userId: '1' }, auth, new AbortController().signal))
        .rejects.toMatchObject({ status: 403, code: name.startsWith('biz_') ? 'FORBIDDEN_FINANCIAL_ROLE' : 'FORBIDDEN' });
    }
  });
});

describe('3 · deletion is restricted and removes every visible reference', () => {
  it.each([null, 'unknown', 'meegle'])('protects projects and tasks of origin %s even from administrators', async source => {
    const { db, model } = await projectFixture(source);
    const readonly = { status: 403, code: 'MEEGLE_RECORD_READONLY' };
    await expect(deleteIpdProject(db, project, admin)).rejects.toMatchObject(readonly);
    const task = await model('rd_ipd_tasks').create({ source_system: source, project_id: 'A', lock_version: 1 });
    await expect(deleteIpdTask(db, task.id, admin)).rejects.toMatchObject(readonly);
    for (const table of ['rd_projects', 'rd_ipd_tasks']) {
      expect(await model(table).findOne()).toMatchObject({ lock_version: 1 });
      expect((await model(table).findOne()).deleted_at).toBeFalsy();
    }
    for (const table of ['rd_node_audit_logs', 'rd_workbox_audit_logs']) expect(await model(table).findAll()).toEqual([]);
  });

  it.each([
    ['rd_ipd_requirements', { project_id: 'A' }],
    ['rd_node_deliverables', { project_work_item_id: 'A' }],
    ['rd_plm_ecrs', { affected_products_json: ['A'] }],
  ] as const)('refuses deletion with a live %s reference', async (table, link) => {
    const { db, model } = await projectFixture();
    await model(table).create(link);
    await expect(deleteIpdProject(db, project, admin)).rejects.toMatchObject({ status: 409, code: 'PROJECT_NOT_EMPTY' });
    expect((await model('rd_projects').findOne()).deleted_at).toBeFalsy();
    expect(await model('rd_node_audit_logs').findAll()).toEqual([]);
  });

  it('retains tombstones but removes task and project from lists, counts, workbox and search', async () => {
    const { db, model } = await projectFixture();
    const task = await createIpdTask(db, { projectId: 'A', title: '样机检查', assigneeUserId: '2' },
      { userId: '1', name: '示例甲' });
    const search = async () => (await searchCommandPalette(db, { q: '样机' },
      { userId: '9', ownerUserId: 9, name: '示例管理员', roles: ['admin'] })).groups;
    expect(await search()).toMatchObject({ projects: [{ title: '隔离样机' }], tasks: [{ title: '样机检查' }] });
    expect((await listIpdTasks(db)).total).toBe(1);
    expect((await getWorkboxSummary(db, member)).myTasks).toHaveLength(1);
    await expect(deleteIpdProject(db, project, admin)).rejects.toMatchObject({ code: 'PROJECT_NOT_EMPTY' });
    await deleteIpdTask(db, task.id, admin);
    await deleteIpdProject(db, project, admin);
    for (const table of ['rd_projects', 'rd_ipd_tasks']) {
      expect(await model(table).findOne()).toMatchObject({ deleted_at: expect.any(Date), lock_version: 2 });
    }
    expect(await listIpdTasks(db)).toMatchObject({ total: 0, flat: [] });
    expect((await getWorkboxSummary(db, member)).myTasks).toEqual([]);
    expect(await search()).toMatchObject({ projects: [], tasks: [] });
  });
});

describe('4 · ECR separation of duties, notice replay and audit integrity', () => {
  const sign = { ecrNo: 'ECR-2026-0001', nodeId: 'qa', decision: 'approved' };
  const pending = { status: 'in_review', review_nodes_json: [
    { nodeId: 'qa', status: 'pending', assigneeName: '示例乙', assigneeUserId: '2' },
  ] };
  async function reviewFixture(extra = {}) {
    const db = createMockDb();
    const ecr = db.getCollection('rd_plm_ecrs').model;
    const audit = db.getCollection('rd_workbox_audit_logs').model;
    await ecr.create({ ...pending, ecr_no: sign.ecrNo, title: '样机换料', applicant: '示例甲',
      applicant_user_id: '1', submitted_by_user_id: '3', notify_departments_json: ['研发部', '研发部'], ...extra });
    const app = { resourceManager: {} };
    const send = vi.fn(async () => ({ id: '1', status: 'suppressed' as const, retryCount: 0 }));
    notificationBindings(app).service = { send, resolveEffectiveApprover: vi.fn(), dispatchDue: vi.fn(),
      handleApproval: vi.fn(), upsertUserChannelIdentity: vi.fn(), resolveUserChannelIdentity: vi.fn() };
    const approve = () => signoffEcrReviewNode(db, sign, member, { app, isAdmin: true });
    return { approve, send, audit, ecr };
  }

  it.each(['applicant_user_id', 'submitted_by_user_id'])('blocks even an assigned administrator matching %s', async key => {
    const { approve, send, audit, ecr } = await reviewFixture({ [key]: '2' });
    await expect(approve()).rejects.toMatchObject({ code: 'SOD_VIOLATION', status: 403 });
    expect(await ecr.findOne()).toMatchObject(pending);
    expect(await audit.findAll()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('claims the final notice once across duplicate requests and a reopened review', async () => {
    const { approve, send, audit, ecr } = await reviewFixture();
    await expect(approve()).resolves.toMatchObject({ ecr: { status: 'approved_pending_notify' } });
    const stamp = (await ecr.findOne()).notify_payload_json.departmentNotice;
    expect(stamp).toBeTruthy();
    await expect(approve()).rejects.toMatchObject({ code: 'INVALID_ECR_STATE', status: 409 });
    await ecr.update(pending, { where: { ecr_no: sign.ecrNo } });
    await approve();
    expect((await ecr.findOne()).notify_payload_json.departmentNotice).toBe(stamp);
    expect(await audit.findAll({ where: { action: 'ecr_department_notice' } }))
      .toMatchObject([{ detail_json: { departmentCount: 1, dry_run: true } }]);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      dedupeKey: 'rd:ecr:preview:ECR-2026-0001:2', recipientUserId: '2',
    }));
  });

  it('blocks UPDATE and DELETE from first workbox creation through schema replay', async () => {
    await pg.exec('CREATE TABLE rd_node_audit_logs (action text, actor_user_id bigint, actor_name text)');
    const install = async () => {
      for (const sql of [...softDeleteDdl, ...buildWorkboxDdlStatements('postgres')]) await pg.exec(sql);
    };
    await install();
    const events = {
      rd_node_audit_logs: ['project_deleted'],
      rd_workbox_audit_logs: ['ipd_task_deleted', 'ipd_issue_deleted', 'ipd_risk_deleted', 'ipd_task_assignment',
        'ipd_task_delivery', 'plmEcrNodeSignoff', 'ecr_department_notice', 'ecr_department_delivery'],
    };
    for (const [table, actions] of Object.entries(events)) {
      for (const action of actions) {
        await pg.query(`INSERT INTO ${table}(action,actor_user_id,actor_name) VALUES ($1,2,'fixture')`, [action]);
      }
    }
    for (const phase of ['fresh', 'reinstalled']) {
      if (phase === 'reinstalled') await install();
      for (const [table, actions] of Object.entries(events)) {
        for (const action of actions) {
          for (const statement of [`UPDATE ${table} SET action='other',actor_user_id=3`, `DELETE FROM ${table}`]) {
            await expect(pg.query(statement + ' WHERE action=$1', [action]), phase + ' ' + action)
              .rejects.toMatchObject({ code: 'P0001', message: expect.stringContaining('immutable') });
          }
        }
        const rows = await pg.query(`SELECT action FROM ${table} WHERE actor_user_id=2`);
        expect(rows.rows).toHaveLength(actions.length);
      }
    }
  });
});

describe('5 · inbound sync never overwrites a newer edit or reflects an echo', () => {
  it('retains local risk assignment while accepting an unrelated upstream change', async () => {
    const db = createMockDb(['rd_ipd_risks']);
    const risks = db.getCollection('rd_ipd_risks').model;
    const sync = (title: string) => syncMeegleWorkItemsToDb(db, {
      risks: [{ externalWorkItemId: 'K1', projectId: 'P1', title, ownerName: '示例甲', riskLevel: 'high' }],
    });
    await sync('初版');
    const row = await risks.findOne();
    const patch = { owner_name: '示例乙', owner_user_id: '2' };
    trackItem('risk', row, patch, member);
    await risks.update(patch, { where: { id: row.id } });
    await sync('新版');
    expect(await risks.findAll()).toMatchObject([{ id: row.id, title: '新版', owner_name: '示例乙', owner_user_id: '2',
      local_edited_by: '2', local_edited_fields: expect.arrayContaining(['owner_name', 'owner_user_id']) }]);
  });

  it.each(['P0', 'P2'])('consumes only explicit matching fields and preserves a newer priority of %s', async priority => {
    const db = createMockDb();
    const tasks = db.getCollection('rd_ipd_tasks').model;
    const sync = (patch = {}) => syncMeegleWorkItemsToDb(db, { tasks: [
      { projectId: 'P1', externalItemType: '04', externalWorkItemId: 'T1', title: '上游旧值', ...patch },
    ] });
    await sync();
    const pushed = { title: '本地标题', priority: 'P0' };
    await tasks.update({ ...pushed, priority, local_edited_fields: ['priority', 'title'],
      last_pushed_fields_json: pushed, last_echo_fingerprint: fingerprint(pushed) },
    { where: { external_work_item_id: 'T1' } });
    const outbound = vi.spyOn(writeback, 'enqueueEdits');
    try {
      await sync({ priority: 'P3' });
      expect(await tasks.findOne()).toMatchObject({ title: pushed.title, priority, last_pushed_fields_json: pushed,
        local_edited_fields: ['priority', 'title'] });
      await sync({ title: pushed.title });
      expect(await tasks.findOne()).toMatchObject({ priority, last_pushed_fields_json: { priority: 'P0' },
        last_echo_fingerprint: fingerprint({ priority: 'P0' }), local_edited_fields: ['priority'] });
      for (let replay = 0; replay < 2; replay++) {
        await sync(pushed);
        expect(await tasks.findAll()).toMatchObject([{ title: pushed.title, priority,
          local_edited_fields: priority === 'P0' ? [] : ['priority'], last_echo_fingerprint: null }]);
        expect((await tasks.findOne()).last_pushed_fields_json).toEqual({});
      }
      await sync({ priority: 'P1' });
      expect((await tasks.findOne()).priority).toBe(priority === 'P0' ? 'P1' : priority);
      expect(outbound).not.toHaveBeenCalled();
    } finally {
      outbound.mockRestore();
    }
  });
});

describe('6 · exclusive checkout and controlled originals', () => {
  const file = { spaceKey: 'fixture', filePath: 'cad/part.step' };
  const writer = (id: number) => ({ userId: String(id), numericUserId: id, roleLabel: 'rd_member',
    effectiveRoles: ['rd_member'], rolesVerifiedFromDb: true });

  it('allows exactly one winner when both branches observe an unlocked file', async () => {
    for (const sql of buildGitVaultDdlStatements()) await pg.exec(sql);
    const db = createMockDb(['rd_plm_vault_locks']);
    const locks = db.getCollection('rd_plm_vault_locks').model;
    // Hold both lookups at the same snapshot to force the unique-index conflict path.
    let release!: () => void;
    const bothRead = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    locks.findOne = async ({ where }: { where: { active_key: string } }) => {
      const result = await pg.query('SELECT * FROM rd_plm_vault_locks WHERE active_key=$1', [where.active_key]);
      if (++reads === 2) release();
      await bothRead;
      return result.rows[0];
    };
    locks.create = async (values: Record<string, unknown>) => {
      const cols = Object.keys(values).join(',');
      return (await pg.query(`INSERT INTO rd_plm_vault_locks (${cols})
        SELECT ${cols} FROM jsonb_populate_record(NULL::rd_plm_vault_locks,$1::jsonb) RETURNING *`,
      [JSON.stringify(values)])).rows[0];
    };
    const results = await Promise.allSettled([1, 2].map(id =>
      lockVaultFile(db, { ...file, branchName: 'design-' + id }, writer(id))));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({
      reason: { code: 'FILE_LOCK_CONFLICT', status: 409 },
    });
    const winner = results[0].status === 'fulfilled' ? 1 : 2;
    await expect(unlockVaultFile(db, { ...file, force: true }, writer(3 - winner)))
      .rejects.toMatchObject({ code: 'FORBIDDEN_UNLOCK', status: 403 });
    const active = await pg.query("SELECT owner_user_id::int AS owner FROM rd_plm_vault_locks WHERE status='active'");
    expect(active.rows).toEqual([{ owner: winner }]);
  });

  it.each(['../escape.step', 'cad/../escape.step', 'cad\\..\\escape.step', 'cad/.git/config'])(
    'rejects unsafe path %s before taking a lock', async filePath => {
      const db = createMockDb(['rd_plm_vault_locks']);
      await expect(lockVaultFile(db, { ...file, filePath }, writer(1)))
        .rejects.toMatchObject({ status: 400, code: 'INVALID_FILE_PATH' });
      expect(await db.getCollection('rd_plm_vault_locks').model.findAll()).toEqual([]);
    });

  it('rejects an unverified writer and denies anonymous and member downloads before file lookup', async () => {
    const db = createMockDb(['rd_plm_files', 'rd_plm_vault_locks']);
    const lookup = vi.spyOn(db, 'getCollection');
    await expect(lockVaultFile(db, file, { ...writer(1), rolesVerifiedFromDb: false }))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_WRITE_ROLE' });
    for (const actor of [undefined, member]) {
      await expect(downloadVaultFile(db, 'restricted-sample', false, {}, actor))
        .rejects.toMatchObject({ status: 403, code: 'VAULT_DOWNLOAD_DENIED' });
    }
    expect(lookup).not.toHaveBeenCalled();
  });
});
