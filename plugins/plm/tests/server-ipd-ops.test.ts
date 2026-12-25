import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  buildEcrEscalationMetadata,
  createIpdIssue,
  createIpdOpsActions,
  createIpdTask,
  createIpdTimesheet,
  deleteIpdTask,
  deleteIpdTimesheet,
  escalateIpdIssueToEcr,
  IPD_OPS_COLLECTION_NAMES,
  listIpdIssues,
  listIpdTasks,
  listIpdTimesheetDepartments,
  listIpdTimesheets,
  MAX_WBS_DEPTH,
  scanWorkItemsSyncPii,
  summarizeIpdTimesheets,
  transitionIpdIssue,
  updateIpdIssue,
  updateIpdTask,
  updateIpdTimesheet,
} from '../src/server/ipd-ops/index';
import { CACHED_READ_ACTION_SPECS, RdReadCache } from '../src/server/read-cache';
import type { WorkbenchActor } from '../src/server/auth-helpers';

import { createMockDb } from './ipd-ops-fixture';
import { createIpdRequirement } from '../src/server/ipd-ops/requirements-service';
import { createIpdRisk } from '../src/server/ipd-ops/risks-service';
import { forProjectViewer } from '../src/server/project-scope';
const HW_ACTOR: WorkbenchActor = { userId: 'user-hw-01', name: '硬件工程师' };
const SW_ACTOR: WorkbenchActor = { userId: 'user-sw-02', name: '软件工程师' };
const ADMIN_ACTOR: WorkbenchActor = { userId: 'user-admin-00', name: 'PDT经理' };

describe('IPD Ops Collections Schema', () => {
  it('projects only creation fields and reserves codes from hidden projects', async () => {
    const source = createMockDb(['rd_ipd_requirements', 'rd_ipd_risks', 'rd_projects']);
    const model = (name: string): {
      create(values: Record<string, string>): Promise<unknown>;
      findAll(options: { attributes: string[] }): Promise<unknown[]>;
    } => source.getCollection(name).model;
    await model('rd_projects').create({ work_item_id: 'A', project_owner_user_id: '17' });
    await model('rd_projects').create({ work_item_id: 'B' });
    const db = forProjectViewer(source, { userId: '17', roles: ['rd_member'] });
    const actor = { userId: '17', name: '成员甲' };
    const input = { projectId: 'A', title: '测试条目' };
    const now = Date.UTC(2026, 0, 1);
    for (const [table, column, prefix, fields, create, key] of [
      ['rd_ipd_requirements', 'req_code', 'REQ', ['id', 'parent_req_id', 'project_id'], createIpdRequirement, 'reqCode'],
      ['rd_ipd_tasks', 'task_code', 'TSK', ['id', 'parent_task_id', 'project_id', 'source_system',
        'external_item_type', 'external_work_item_id'], createIpdTask, 'taskCode'],
      ['rd_ipd_risks', 'risk_code', 'RSK', ['project_id'], createIpdRisk, 'riskCode'],
    ] as const) {
      const target = model(table);
      await target.create({ project_id: 'B', [column]: prefix + '-2026-099' });
      const reads = vi.spyOn(target, 'findAll');
      expect(await create(db, input, actor, now)).toMatchObject({ [key]: prefix + '-2026-100' });
      expect(reads).toHaveBeenCalledWith(expect.objectContaining({
        raw: true, transaction: expect.anything(), attributes: expect.arrayContaining([column, ...fields]),
      }));
      expect(reads).toHaveBeenCalledWith(expect.objectContaining({ raw: true, attributes: [column] }));
      for (const [options] of reads.mock.calls) {
        expect(options.attributes).not.toContain('description');
        expect(options.attributes).not.toContain('title');
      }
    }
  });

  it('registers rd_ipd_tasks, rd_ipd_issues, and rd_ipd_timesheets', () => {
    expect(IPD_OPS_COLLECTION_NAMES).toEqual([
      'rd_ipd_tasks',
      'rd_ipd_issues',
      'rd_ipd_timesheets',
    ]);
  });
});

describe('Unified WBS Tasks Service (rd_ipd_tasks)', () => {
  it('round trips multiline task text with partial edits, length limits and optimistic locking', async () => {
    const db = createMockDb();
    const data = { projectId: 'PRJ-A', title: '验收任务', description: '步骤一\n步骤二', progress: '待测\n复测' };
    const task = await createIpdTask(db, data, HW_ACTOR);
    expect(task).toMatchObject(data);
    const patch = { progress: '通过', lockVersion: task.lockVersion };
    expect(await updateIpdTask(db, task.id, patch, HW_ACTOR)).toMatchObject({ ...data, progress: '通过' });
    await expect(updateIpdTask(db, task.id, { ...patch, description: '旧版本' }, HW_ACTOR))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect((await listIpdTasks(db)).tree[0]).toMatchObject({ ...data, progress: '通过' });
    await expect(createIpdTask(db, { ...data, description: '长'.repeat(4001) }, HW_ACTOR))
      .rejects.toMatchObject({ code: 'INVALID_IPD_TASK' });
  });

  it('builds parent-child WBS tree with depth and rollup hints', async () => {
    const db = createMockDb();
    const root = await createIpdTask(
      db,
      { projectId: 'PRJ-A', phase: 'DVT', title: 'DVT 整机验证', priority: 'P0', status: 'in_progress' },
      ADMIN_ACTOR,
    );
    const c1 = await createIpdTask(
      db,
      { parentTaskId: root.id, projectId: 'PRJ-A', title: '电源复测', status: 'done' },
      HW_ACTOR,
    );
    const c2 = await createIpdTask(
      db,
      { parentTaskId: root.id, projectId: 'PRJ-A', title: '固件提测', taskType: 'test_submit', status: 'blocked' },
      SW_ACTOR,
    );

    const listed = await listIpdTasks(db, { projectId: 'PRJ-A' });
    expect(listed.tree[0]!.children.map((c) => c.id)).toEqual([c1.id, c2.id]);
    expect(listed.tree[0]!.rollupHint?.suggestedStatus).toBe('blocked');

    await updateIpdTask(db, c2.id, { status: 'done', lockVersion: c2.lockVersion }, SW_ACTOR);
    const afterDone = await listIpdTasks(db, { projectId: 'PRJ-A' });
    expect(afterDone.tree[0]!.rollupHint?.suggestedStatus).toBe('done');
  });

  it('[P1-1] rejects cross-project parent links on create, update, and parent projectId change', async () => {
    const db = createMockDb();
    const pA = await createIpdTask(db, { projectId: 'PRJ-A', title: '项目 A 父任务' }, HW_ACTOR);
    const pB = await createIpdTask(db, { projectId: 'PRJ-B', title: '项目 B 任务' }, HW_ACTOR);

    // Create under parent in another project -> 400 CROSS_PROJECT_PARENT_FORBIDDEN
    await expect(
      createIpdTask(db, { projectId: 'PRJ-B', parentTaskId: pA.id, title: '跨项目子任务' }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'CROSS_PROJECT_PARENT_FORBIDDEN' });

    // Update parentTaskId to task in another project -> 400 CROSS_PROJECT_PARENT_FORBIDDEN
    await expect(
      updateIpdTask(db, pB.id, { parentTaskId: pA.id, lockVersion: pB.lockVersion }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'CROSS_PROJECT_PARENT_FORBIDDEN' });

    // Create valid child under pA, then try moving pA to PRJ-B -> 400 CROSS_PROJECT_PARENT_FORBIDDEN
    await createIpdTask(db, { projectId: 'PRJ-A', parentTaskId: pA.id, title: '同项目子任务' }, HW_ACTOR);
    await expect(
      updateIpdTask(db, pA.id, { projectId: 'PRJ-B', lockVersion: pA.lockVersion }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'CROSS_PROJECT_PARENT_FORBIDDEN' });
  });

  it('[P1-2] serializes concurrent opposing reparents in a transaction to prevent 2-cycles', async () => {
    const db = createMockDb();
    const a = await createIpdTask(db, { projectId: 'PRJ-RACE', title: '任务 A' }, HW_ACTOR);
    const b = await createIpdTask(db, { projectId: 'PRJ-RACE', title: '任务 B' }, HW_ACTOR);
    const txBefore = db.txCount;

    const results = await Promise.allSettled([
      updateIpdTask(db, a.id, { parentTaskId: b.id, lockVersion: a.lockVersion }, HW_ACTOR),
      updateIpdTask(db, b.id, { parentTaskId: a.id, lockVersion: b.lockVersion }, SW_ACTOR),
    ]);

    expect(db.txCount).toBeGreaterThanOrEqual(txBefore + 2);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ status: 400, code: 'TASK_CYCLE_DETECTED' });

    // Tree remains intact (both tasks visible, zero vanished cycle)
    const listed = await listIpdTasks(db, { projectId: 'PRJ-RACE' });
    expect(listed.tree).toHaveLength(1);
    expect(listed.tree[0]!.children).toHaveLength(1);
  });

  it('rejects self-parent, ancestor cycles, depth > MAX_WBS_DEPTH, invalid dates, and lock conflicts', async () => {
    const db = createMockDb();
    const t1 = await createIpdTask(db, { projectId: 'PRJ-1', title: 'T1' }, HW_ACTOR);
    const t2 = await createIpdTask(db, { projectId: 'PRJ-1', parentTaskId: t1.id, title: 'T2' }, HW_ACTOR);
    const t3 = await createIpdTask(db, { projectId: 'PRJ-1', parentTaskId: t2.id, title: 'T3' }, HW_ACTOR);

    await expect(
      updateIpdTask(db, t1.id, { parentTaskId: t1.id, lockVersion: 1 }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'TASK_CYCLE_DETECTED' });

    await expect(
      updateIpdTask(db, t1.id, { parentTaskId: t3.id, lockVersion: 1 }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'TASK_CYCLE_DETECTED' });

    // Invalid calendar date (P2-6)
    await expect(
      createIpdTask(db, { projectId: 'PRJ-1', title: 'Bad date', plannedStart: '2026-13-45' }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_IPD_TASK' });

    // Depth limit on create (P2-4)
    let cursorId = t3.id;
    for (let depth = 3; depth < MAX_WBS_DEPTH; depth++) {
      const next = await createIpdTask(
        db,
        { projectId: 'PRJ-1', parentTaskId: cursorId, title: `Depth-${depth}` },
        HW_ACTOR,
      );
      cursorId = next.id;
    }
    await expect(
      createIpdTask(db, { projectId: 'PRJ-1', parentTaskId: cursorId, title: 'Too Deep' }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'TASK_DEPTH_EXCEEDED' });

    // Optimistic lock 409
    await updateIpdTask(db, t1.id, { title: 'T1-v2', lockVersion: 1 }, HW_ACTOR);
    await expect(
      updateIpdTask(db, t1.id, { title: 'T1-stale', lockVersion: 1 }, SW_ACTOR),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });

  it('guards cascade delete by role and version inside a transaction', async () => {
    const db = createMockDb();
    const p = await createIpdTask(db, { projectId: 'PRJ-1', title: '父任务' }, HW_ACTOR);
    const c = await createIpdTask(db, { projectId: 'PRJ-1', parentTaskId: p.id, title: '子任务' }, HW_ACTOR);

    await expect(deleteIpdTask(db, p.id, { actorId: HW_ACTOR.userId!, expectedLockVersion: 1 })).rejects.toMatchObject({
      status: 409,
      code: 'TASK_HAS_CHILDREN',
    });
    await expect(
      deleteIpdTask(db, p.id, { cascade: true, actorId: HW_ACTOR.userId!, expectedLockVersion: 1, actorRoles: ['rd_member'] }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    const res = await deleteIpdTask(db, p.id, {
      cascade: true,
      actorRoles: ['root'], actorId: ADMIN_ACTOR.userId!,
      expectedLockVersion: p.lockVersion,
    });
    expect(res.deletedIds.sort((a, b) => a - b)).toEqual([p.id, c.id]);
  });

  it('defaults listIpdTasks to recent-first ordering and supports sortBy modes & phase filter', async () => {
    const db = createMockDb();
    const oldDone = await createIpdTask(
      db,
      { projectId: 'PRJ-SORT', phase: '立项', title: '历史已完成任务', status: 'done', plannedEnd: '2025-01-10' },
      HW_ACTOR,
      Date.parse('2025-01-01T00:00:00.000Z'),
    );
    const laterDue = await createIpdTask(
      db,
      { projectId: 'PRJ-SORT', phase: '验证', title: '较晚截止任务', status: 'todo', plannedEnd: '2027-01-20' },
      HW_ACTOR,
      Date.parse('2026-12-10T00:00:00.000Z'),
    );
    const soonerDue = await createIpdTask(
      db,
      { projectId: 'PRJ-SORT', phase: '开发', title: '近期紧急任务', status: 'in_progress', plannedEnd: '2026-12-20' },
      SW_ACTOR,
      Date.parse('2026-12-15T00:00:00.000Z'),
    );
    const undated = await createIpdTask(
      db,
      { projectId: 'PRJ-SORT', phase: '开发', title: '无截止日新任务', status: 'todo' },
      SW_ACTOR,
      Date.parse('2026-12-24T00:00:00.000Z'),
    );

    const recentList = await listIpdTasks(db, { projectId: 'PRJ-SORT' });
    expect(recentList.tree.map((t) => t.id)).toEqual([soonerDue.id, laterDue.id, undated.id, oldDone.id]);

    const dueAscList = await listIpdTasks(db, { projectId: 'PRJ-SORT', sortBy: 'due_asc' });
    expect(dueAscList.tree.map((t) => t.id)).toEqual([oldDone.id, soonerDue.id, laterDue.id, undated.id]);

    const phaseFiltered = await listIpdTasks(db, { projectId: 'PRJ-SORT', phase: '开发' });
    expect(phaseFiltered.tree.map((t) => t.id)).toEqual([soonerDue.id, undated.id]);
  });
});

describe('Unified Issues / Defects / Complaints Service (rd_ipd_issues)', () => {
  it('keeps the assigned user and department in issue lists while omitting complaint owner IDs', async () => {
    const db = createMockDb();
    const model = db.getCollection('rd_ipd_issues').model;
    const owner = { owner_user_id: HW_ACTOR.userId, owner_name: HW_ACTOR.name, owner_department_name: '测试组' };
    model.findAll = async ({ attributes }: { attributes: string[] }) =>
      ['hardware_dvt', 'customer_complaint'].map(source_type => {
        const row = { source_type, ...owner };
        return Object.fromEntries(Object.entries(row).filter(([key]) => attributes.includes(key)));
      });
    const { items } = await listIpdIssues(db);
    expect(items[0]).toMatchObject({ ownerUserId: HW_ACTOR.userId, ownerDepartmentName: '测试组' });
    expect(items[1]).not.toHaveProperty('ownerUserId');
  });

  it('supports source faceting, state machine, S0/S1 rootCause gate, and rejects linkedEcrNo on update [P1-5]', async () => {
    const db = createMockDb();
    const s0 = await createIpdIssue(
      db,
      { projectId: 'PRJ-A', productCode: '7001001369', sourceType: 'hardware_dvt', severity: 'S0', title: '高低温重启' },
      HW_ACTOR,
    );
    await createIpdIssue(
      db,
      { projectId: 'PRJ-A', sourceType: 'customer_complaint', severity: 'S2', title: '底噪偏移' },
      SW_ACTOR,
    );

    const listed = await listIpdIssues(db, { projectId: 'PRJ-A' });
    expect(listed.countsBySource).toEqual({
      hardware_dvt: 1,
      software_bug: 0,
      customer_complaint: 1,
      risk: 0,
    });

    // [P1-5] Generic update MUST reject linkedEcrNo
    await expect(
      updateIpdIssue(db, s0.id, { linkedEcrNo: 'ECR-FAKE-001', lockVersion: 1 } as any, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_IPD_ISSUE_UPDATE' });

    // Invalid state jump: open -> verifying
    await expect(
      transitionIpdIssue(db, s0.id, { targetStatus: 'verifying', lockVersion: 1 }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_ISSUE_TRANSITION' });

    // [P2-12] Closing S0/S1 without rootCause fails
    await expect(
      transitionIpdIssue(db, s0.id, { targetStatus: 'closed', lockVersion: 1 }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'ROOT_CAUSE_REQUIRED' });

    // Closing S0 with rootCause succeeds
    const closed = await transitionIpdIssue(
      db,
      s0.id,
      { targetStatus: 'closed', rootCause: '电源电容低温容值衰减', lockVersion: 1 },
      HW_ACTOR,
    );
    expect(closed.status).toBe('closed');
  });

  it('[P1-4] fails closed without ECR hook, validates explicitEcrNo, and prevents concurrent duplicate ECRs', async () => {
    const db = createMockDb();
    const issue = await createIpdIssue(
      db,
      { projectId: 'PRJ-A', productCode: '7001009034', sourceType: 'hardware_dvt', severity: 'S0', title: '屏蔽罩弹片失效', rootCause: '弹片厚度不足' },
      HW_ACTOR,
    );

    expect(buildEcrEscalationMetadata(issue).eligible).toBe(true);

    // Without hook & without explicitEcrNo -> 501 ECR_ESCALATION_UNAVAILABLE (never fabricates fake ECR!)
    await expect(
      escalateIpdIssueToEcr(db, issue.id, { lockVersion: issue.lockVersion }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 501, code: 'ECR_ESCALATION_UNAVAILABLE' });

    // Missing lockVersion rejected by strict schema
    await expect(
      escalateIpdIssueToEcr(db, issue.id, {}, HW_ACTOR, Date.now(), async () => ({ ecrNo: 'ECR-2026-001' })),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_ECR_ESCALATION' });

    // Non-existent explicitEcrNo rejected with 404
    await expect(
      escalateIpdIssueToEcr(
        db,
        issue.id,
        { lockVersion: issue.lockVersion, explicitEcrNo: 'ECR-9999-999' },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 404, code: 'ECR_NOT_FOUND' });

    // Concurrent double escalation: hook MUST only be called ONCE (zero orphan ECR)
    const hookSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { ecrNo: 'ECR-2026-088' };
    });
    const results = await Promise.allSettled([
      escalateIpdIssueToEcr(db, issue.id, { lockVersion: 1 }, HW_ACTOR, Date.now(), hookSpy),
      escalateIpdIssueToEcr(db, issue.id, { lockVersion: 1 }, SW_ACTOR, Date.now(), hookSpy),
    ]);
    expect(hookSpy).toHaveBeenCalledTimes(1);
    const fulfilled = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0]!.value.issue.linkedEcrNo).toBe('ECR-2026-088');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason.status).toBe(409);

    // Existing rd_plm_ecrs row succeeds with explicitEcrNo
    const issue2 = await createIpdIssue(
      db,
      { projectId: 'PRJ-A', sourceType: 'software_bug', severity: 'S1', title: '需关联已有 ECR' },
      SW_ACTOR,
    );
    await db.getCollection('rd_plm_ecrs').model.create({ ecr_no: 'ECR-2026-101' });
    const linked = await escalateIpdIssueToEcr(
      db,
      issue2.id,
      { lockVersion: 1, explicitEcrNo: 'ECR-2026-101' },
      SW_ACTOR,
    );
    expect(linked.ecrNo).toBe('ECR-2026-101');
  });

  it('initializes countsBySource from runtimeSettings(db).issue_source and counts custom source types without dropping', async () => {
    const db = createMockDb(['rd_admin_configs']);
    await db.getCollection('rd_admin_configs').model.create({
      module: 'issue_source',
      payload: [
        { option_code: 'hardware_dvt', label: '研发问题', tone: 'info', enabled: true },
        { option_code: 'software_bug', label: '软研缺陷', tone: 'info', enabled: true },
        { option_code: 'customer_complaint', label: '客户投诉', tone: 'warn', enabled: true },
        { option_code: 'risk', label: '项目风险', tone: 'warn', enabled: true },
        { option_code: 'field_audit', label: '现场巡检', tone: 'info', enabled: true },
        { option_code: 'factory_line', label: '产线抽检', tone: 'ok', enabled: true },
      ],
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-CUSTOM-1',
      source_type: 'field_audit',
      severity: 'S2',
      project_id: 'PRJ-CUSTOM',
      product_code: 'P-100',
      title: '现场巡检外壳划伤',
      status: 'open',
      owner_name: '硬件工程师',
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-ADHOC-1',
      source_type: 'legacy_import',
      severity: 'S3',
      project_id: 'PRJ-CUSTOM',
      product_code: 'P-100',
      title: '历史导入来源问题',
      status: 'open',
      owner_name: '软件工程师',
    });

    const listed = await listIpdIssues(db, { projectId: 'PRJ-CUSTOM' });
    expect(listed.countsBySource).toEqual({
      hardware_dvt: 0,
      software_bug: 0,
      customer_complaint: 0,
      risk: 0,
      field_audit: 1,
      factory_line: 0,
      legacy_import: 1,
    });
  });
});

describe('Lightweight Daily Timesheet Service (rd_ipd_timesheets)', () => {
  it('[P1-3] serializes concurrent same-day submits in a transaction to enforce 24h cap', async () => {
    const db = createMockDb();
    const txBefore = db.txCount;

    const payload = {
      entryDate: '2026-12-10',
      projectId: 'PRJ-DEMO5104',
      projectName: 'DEMO5104 检测仪平台',
      department: '硬件研发部',
      workType: 'debug' as const,
      hours: 16,
      summary: '并发现场联调',
    };

    const results = await Promise.allSettled([
      createIpdTimesheet(db, payload, HW_ACTOR),
      createIpdTimesheet(db, payload, HW_ACTOR),
    ]);

    expect(db.txCount).toBeGreaterThanOrEqual(txBefore + 2);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ status: 400, code: 'HOURS_LIMIT_EXCEEDED' });
  });

  it('[P1-6] enforces read & write isolation for non-admins while allowing admin org rollups', async () => {
    const db = createMockDb();
    const hwEntry = await createIpdTimesheet(
      db,
      {
        entryDate: '2026-12-08',
        projectId: 'PRJ-DEMO5104',
        projectName: 'DEMO5104 检测仪平台',
        department: '硬件研发部',
        workType: 'onsite_support',
        hours: 6,
        onsiteType: 'domestic',
        transitHours: 2,
        onsiteAllowanceEligible: true,
        summary: '现场联调',
      },
      HW_ACTOR,
    );
    await createIpdTimesheet(
      db,
      {
        entryDate: '2026-12-09',
        projectId: 'PRJ-DEMO5106',
        projectName: 'DEMO5106 工业测试设备',
        department: '软件研发部',
        workType: 'coding',
        hours: 8,
        summary: '固件开发',
      },
      SW_ACTOR,
    );

    // Non-admin listing without filter sees ONLY own entries
    const hwList = await listIpdTimesheets(db, {}, HW_ACTOR, ['rd_member']);
    expect(hwList.total).toBe(1);
    expect(hwList.items[0]!.submittedByUserId).toBe(HW_ACTOR.userId);

    // Non-admin requesting another user's entries or summary -> 403 FORBIDDEN
    await expect(
      listIpdTimesheets(db, { submittedByUserId: SW_ACTOR.userId! }, HW_ACTOR, ['rd_member']),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    await expect(
      summarizeIpdTimesheets(
        db,
        { period: 'week', anchorDate: '2026-12-10', submittedByUserId: SW_ACTOR.userId! },
        Date.now(),
        HW_ACTOR,
        ['rd_member'],
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    // Non-admin summary without filter is scoped to self (8h, not 16h)
    const hwSummary = await summarizeIpdTimesheets(
      db,
      { period: 'week', anchorDate: '2026-12-10' },
      Date.now(),
      HW_ACTOR,
      ['rd_member'],
    );
    expect(hwList.scope).toBe('self');
    expect(hwSummary.scope).toBe('self');
    expect(hwSummary.totalHours).toBe(8);
    expect(hwSummary.onsiteEligibleDays).toBe(1);

    // Admin sees full org/project rollup (16h across 2 projects)
    const adminSummary = await summarizeIpdTimesheets(
      db,
      { period: 'week', anchorDate: '2026-12-10' },
      Date.now(),
      ADMIN_ACTOR,
      ['root'],
    );
    expect(adminSummary.scope).toBe('all');
    expect(adminSummary.totalHours).toBe(16);
    expect(adminSummary.byProject).toHaveLength(2);

    // Cross-user write/delete blocked; optimistic lock conflict enforced (P2-5)
    await expect(
      updateIpdTimesheet(db, hwEntry.id, { hours: 5 }, SW_ACTOR, ['rd_member']),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(
      deleteIpdTimesheet(db, hwEntry.id, SW_ACTOR, ['rd_member']),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    const v2 = await updateIpdTimesheet(
      db,
      hwEntry.id,
      { hours: 7, lockVersion: 1 },
      HW_ACTOR,
      ['rd_member'],
    );
    expect(v2.lockVersion).toBe(2);
    await expect(
      updateIpdTimesheet(db, hwEntry.id, { hours: 5, lockVersion: 1 }, HW_ACTOR, ['rd_member']),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });
});

describe('NocoBase Resourcer Actions (createIpdOpsActions)', () => {
  function makeCtx(options: {
    userId?: string;
    roles?: string[];
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  }) {
    return {
      state: {
        currentUser: options.userId
          ? { id: options.userId, nickname: '硬件工程师', roles: options.roles ?? [] }
          : undefined,
      },
      request: { query: options.query ?? {}, body: options.body ?? {} },
      action: { params: {} },
      status: 200,
      body: undefined as any,
      withoutDataWrapping: false,
    } as any;
  }

  it('enforces timesheet read isolation and sanitizes 500 errors in actions', async () => {
    const db = createMockDb(['rolesUsers']);
    await db.getCollection('rolesUsers').model.create({ userId: SW_ACTOR.userId, roleName: 'rd_member' });
    const actions = createIpdOpsActions(db);
    const noop = async () => {};

    await createIpdTimesheet(
      db,
      {
        entryDate: '2026-12-10',
        projectId: 'PRJ-1',
        projectName: '项目 1',
        department: '硬件研发部',
        workType: 'design',
        hours: 8,
        summary: '原理图评审',
      },
      HW_ACTOR,
    );

    // SW user calling ipdTimesheetList via action gets 0 rows (isolated from HW_ACTOR)
    const listCtx = makeCtx({ userId: SW_ACTOR.userId!, roles: ['rd_member'] });
    await actions.ipdTimesheetList!(listCtx, noop);
    expect(listCtx.status).toBe(200);
    expect(listCtx.body.data.total).toBe(0);

    // SW user explicitly requesting HW_ACTOR's userId -> 403 FORBIDDEN
    const forbiddenCtx = makeCtx({
      userId: SW_ACTOR.userId!,
      roles: ['rd_member'],
      query: { submittedByUserId: HW_ACTOR.userId! },
    });
    await actions.ipdTimesheetList!(forbiddenCtx, noop);
    expect(forbiddenCtx.status).toBe(403);
    expect(forbiddenCtx.body.code).toBe('FORBIDDEN');

    // Sanitized 500 error (P2-2): raw Sequelize/PG message is never leaked
    const brokenDb = {
      getCollection() {
        throw new Error('relation "secret_pg_table" violates constraint');
      },
    } as any;
    const brokenActions = createIpdOpsActions(brokenDb);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errCtx = makeCtx({ userId: 'u-1' });
    await brokenActions.ipdTasksList!(errCtx, noop);
    errSpy.mockRestore();
    expect(errCtx.status).toBe(500);
    expect(errCtx.body.message).not.toContain('secret_pg_table');
  });

  it('ipdTimesheetDepartmentsList rejects anonymous/guest (401), aggregates zero-PII org/profile/history departments, and caches user-scoped in RdReadCache ipd namespace', async () => {
    const synthPhoneA = ['138', '0013', '8000'].join('');
    const synthPhoneB = ['138', '1234', '5678'].join('');
    const synthPhoneC = ['139', '1234', '5678'].join('');
    const db = createMockDb(['rolesUsers']);
    await db.getCollection('rolesUsers').model.create({ userId: HW_ACTOR.userId, roleName: 'rd_member' });
    const extraCols = new Map<string, Array<Record<string, any>>>();
    extraCols.set('ont_entities', [
      {
        entity_id: 'org-center-1',
        entity_type: 'organization',
        canonical_code: 'RD_CENTER',
        display_name: '研发中心',
        status: 'active',
        expired_at: null,
        attrs_json: {},
      },
      {
        entity_id: 'dept-hw-1',
        entity_type: 'department',
        canonical_code: 'DEPT_HW',
        display_name: '硬件工程部',
        status: 'active',
        expired_at: null,
        attrs_json: { parent_code: 'RD_CENTER' },
      },
      {
        entity_id: 'dept-sw-1',
        entity_type: 'org_unit',
        canonical_code: 'DEPT_SW',
        display_name: '软件平台部',
        status: 'active',
        expired_at: null,
        attrs_json: { parent_name: '研发中心' },
      },
      {
        entity_id: 'dept-pii-leak',
        entity_type: 'department',
        canonical_code: 'BAD_PII',
        display_name: `engineer@example.com ${synthPhoneA}`,
        status: 'active',
        expired_at: null,
        attrs_json: {},
      },
      {
        entity_id: 'dept-archived',
        entity_type: 'department',
        canonical_code: 'DEPT_OLD',
        display_name: '已归档部门',
        status: 'archived',
        expired_at: null,
        attrs_json: {},
      },
    ]);
    extraCols.set('users', [
      {
        id: 'user-hw-01',
        department: '硬件工程部',
        email: 'hw@example.com',
        phone: synthPhoneB,
      },
      {
        id: 'user-sw-02',
        department: '嵌入式固件组',
        email: 'sw@example.com',
        phone: synthPhoneC,
      },
    ]);
    const baseGetCollection = db.getCollection.bind(db);
    db.getCollection = (name: string) => {
      if (extraCols.has(name)) {
        return {
          name,
          model: {
            async findAll() {
              return extraCols.get(name)!.map((r) => ({ ...r, toJSON: () => structuredClone(r) }));
            },
          },
        };
      }
      return baseGetCollection(name);
    };

    // Historical free-text department + duplicate of ontology department
    await createIpdTimesheet(
      db,
      {
        entryDate: '2026-12-08',
        projectId: 'PRJ-A',
        projectName: '声学平台 A',
        department: '老声学实验室(历史)',
        workType: 'design',
        hours: 4,
        summary: '历史部门测试',
      },
      HW_ACTOR,
    );
    await createIpdTimesheet(
      db,
      {
        entryDate: '2026-12-09',
        projectId: 'PRJ-A',
        projectName: '声学平台 A',
        department: '硬件工程部',
        workType: 'design',
        hours: 4,
        summary: '重复部门去重验证',
      },
      HW_ACTOR,
    );

    const actions = createIpdOpsActions(db);
    const noop = async () => {};

    // 1. Anonymous & guest -> 401 UNAUTHORIZED
    const anonCtx = makeCtx({});
    await actions.ipdTimesheetDepartmentsList!(anonCtx, noop);
    expect(anonCtx.status).toBe(401);
    expect(anonCtx.body.code).toBe('UNAUTHORIZED');

    await expect(
      listIpdTimesheetDepartments(db, { userId: 'guest', name: 'Guest' }),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

    // 2. Authenticated HW user gets deduplicated zero-PII list + matched defaultDepartment
    const hwCtx = makeCtx({ userId: HW_ACTOR.userId!, roles: ['rd_member'] });
    await actions.ipdTimesheetDepartmentsList!(hwCtx, noop);
    expect(hwCtx.status).toBe(200);
    const hwPayload = hwCtx.body.data;
    expect(hwPayload.defaultDepartment).toBe('硬件工程部');
    const names = hwPayload.departments.map((d: any) => d.name);
    expect(names).toContain('硬件工程部');
    expect(names).toContain('软件平台部');
    expect(names).toContain('嵌入式固件组');
    expect(names).toContain('老声学实验室(历史)');
    expect(names).not.toContain('已归档部门');
    expect(names.filter((n: string) => n === '硬件工程部')).toHaveLength(1);
    const hwDept = hwPayload.departments.find((d: any) => d.name === '硬件工程部');
    expect(hwDept).toMatchObject({ code: 'DEPT_HW', parentName: '研发中心', source: 'ontology' });

    // Zero PII guaranteed in serialized response
    expect(scanWorkItemsSyncPii(hwPayload)).toEqual([]);
    const rawJson = JSON.stringify(hwPayload);
    expect(rawJson).not.toContain('example.com');
    expect(rawJson).not.toContain(synthPhoneB);
    expect(rawJson).not.toContain(synthPhoneC);
    expect(rawJson).not.toContain(synthPhoneA);

    // 3. Fallback standard department list when ontology has no org rows
    const emptyDb = createMockDb();
    const fallbackRes = await listIpdTimesheetDepartments(emptyDb, HW_ACTOR, {
      viewerDepartmentHint: 'rd_software',
    });
    expect(fallbackRes.departments.length).toBeGreaterThanOrEqual(7);
    expect(fallbackRes.departments.every((d) => d.source === 'default')).toBe(true);
    expect(fallbackRes.defaultDepartment).toBe('软件研发部');

    // 4. RdReadCache spec & user-scoped isolation in 'ipd' namespace
    expect(CACHED_READ_ACTION_SPECS.ipdTimesheetDepartmentsList).toEqual({
      namespaces: ['ipd'],
      userScoped: true,
    });
    const cache = new RdReadCache();
    const cachedList = cache.wrap('ipdTimesheetDepartmentsList', actions.ipdTimesheetDepartmentsList!, db);
    const cachedCreate = cache.wrap('ipdTimesheetCreate', actions.ipdTimesheetCreate!, db);

    const c1 = makeCtx({ userId: HW_ACTOR.userId!, roles: ['rd_member'] });
    const c2 = makeCtx({ userId: SW_ACTOR.userId!, roles: ['rd_member'] });
    await cachedList(c1, noop);
    await cachedList(c2, noop);
    expect(c1.body.data.defaultDepartment).toBe('硬件工程部');
    expect(c2.body.data.defaultDepartment).toBe('嵌入式固件组');

    const c1Hit = makeCtx({ userId: HW_ACTOR.userId!, roles: ['rd_member'] });
    await cachedList(c1Hit, noop);
    expect(cache.getStats().hits).toBe(1);

    // Creating a timesheet with a new historical department invalidates 'ipd' cache
    const createCtx = makeCtx({
      userId: HW_ACTOR.userId!,
      roles: ['rd_member'],
      body: {
        entryDate: '2026-12-11',
        projectId: 'PRJ-A',
        projectName: '声学平台 A',
        department: '声学前沿探索组',
        workType: 'testing',
        hours: 2,
        summary: '新部门缓存失效验证',
      },
    });
    await cachedCreate(createCtx, noop);
    const c1After = makeCtx({ userId: HW_ACTOR.userId!, roles: ['rd_member'] });
    await cachedList(c1After, noop);
    expect(c1After.body.data.departments.map((d: any) => d.name)).toContain('声学前沿探索组');
  });

  it('executes real PostgreSQL (PGlite) read-only queries against public.ont_entities, public.ont_entity_relations, and public.users.department', async () => {
    const pg = new PGlite();
    const synthPgPhoneA = ['138', '0000', '1111'].join('');
    const synthPgPhoneB = ['139', '0000', '2222'].join('');
    try {
      await pg.exec(`
        CREATE TABLE public.ont_entities (
          entity_id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          canonical_code TEXT NOT NULL,
          display_name TEXT NOT NULL,
          owner_line TEXT,
          status TEXT,
          attrs_json JSONB,
          expired_at TIMESTAMPTZ
        );
        CREATE TABLE public.ont_entity_relations (
          from_entity_id TEXT NOT NULL,
          to_entity_id TEXT NOT NULL,
          relation_type TEXT NOT NULL,
          expired_at TIMESTAMPTZ
        );
        CREATE TABLE public.users (
          id TEXT PRIMARY KEY,
          department TEXT,
          email TEXT,
          phone TEXT
        );
        INSERT INTO public.ont_entities (entity_id, entity_type, canonical_code, display_name, status, attrs_json)
        VALUES
          ('ent_org_rd', 'organization', 'ORG-RD', '研发中心', 'active', '{}'::jsonb),
          ('ent_dept_hw', 'department', 'DEPT-HW', '硬件工程部', 'active', '{}'::jsonb),
          ('ent_dept_alg', 'org_unit', 'DEPT-ALG', '算法研究组', 'active', '{}'::jsonb);
        INSERT INTO public.ont_entity_relations (from_entity_id, to_entity_id, relation_type)
        VALUES
          ('ent_dept_hw', 'ent_org_rd', 'BELONGS_TO_ORG'),
          ('ent_org_rd', 'ent_dept_alg', 'PARENT_OF');
        INSERT INTO public.users (id, department, email, phone)
        VALUES
          ('42', '算法研究组', 'algo@example.com', '${synthPgPhoneA}'),
          ('43', '制造工艺部', 'mfg@example.com', '${synthPgPhoneB}');
      `);

      const pgDb = {
        sequelize: {
          getDialect: () => 'postgres',
          async query(sql: string, opts?: { bind?: unknown[] }) {
            const res = await pg.query(sql, opts?.bind as any[]);
            return [res.rows, res];
          },
        },
        getCollection: () => null,
      } as any;

      const result = await listIpdTimesheetDepartments(pgDb, { userId: '42', name: '算法工程师' });
      expect(result.defaultDepartment).toBe('算法研究组');
      expect(result.departments.find((d) => d.code === 'DEPT-HW')).toEqual({
        code: 'DEPT-HW',
        name: '硬件工程部',
        parentName: '研发中心',
        source: 'ontology',
      });
      expect(result.departments.find((d) => d.code === 'DEPT-ALG')).toEqual({
        code: 'DEPT-ALG',
        name: '算法研究组',
        parentName: '研发中心',
        source: 'ontology',
      });
      expect(result.departments.some((d) => d.name === '制造工艺部' && d.source === 'profile')).toBe(true);
      expect(scanWorkItemsSyncPii(result)).toEqual([]);
      expect(JSON.stringify(result)).not.toContain('example.com');
      expect(JSON.stringify(result)).not.toContain(synthPgPhoneA);
    } finally {
      await pg.close();
    }
  }, 15_000);
});
