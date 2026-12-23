import { it, expect, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops';
import type { SetupPlugin } from './server-wave2a-ipd8.test';

export function registerScheduleAndSync(setupPlugin: SetupPlugin) {
  it('supports excludeRisk & rd_issue filter on ipdIssuesList, mine filter on ipdTasksList, and taskId/taskCode on timesheets', async () => {
    const { db, app, member, viewer } = await setupPlugin();

    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-001',
      source_type: 'risk',
      severity: 'S1',
      project_id: 'PRJ-X',
      title: '历史风险遗留记录',
      status: 'open',
      lock_version: 1,
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-002',
      source_type: 'hardware_dvt',
      severity: 'S1',
      project_id: 'PRJ-X',
      title: '电源纹波超标',
      status: 'open',
      external_item_type: '10',
      lock_version: 1,
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-003',
      source_type: 'software_bug',
      severity: 'S2',
      project_id: 'PRJ-X',
      title: '固件重启偶发卡死',
      status: 'open',
      external_item_type: '06',
      lock_version: 1,
    });

    const allIssues = await app.invokeAction('ipdIssuesList', { user: viewer });
    expect(allIssues.body.total).toBe(3);

    const withoutRisk = await app.invokeAction('ipdIssuesList', {
      user: viewer,
      query: { excludeRisk: 'true' },
    });
    expect(withoutRisk.body.total).toBe(2);
    expect(withoutRisk.body.items.every((i: any) => i.sourceType !== 'risk')).toBe(true);

    const rdIssueOnly = await app.invokeAction('ipdIssuesList', {
      user: viewer,
      query: { sourceType: 'rd_issue', excludeRisk: 'true' },
    });
    expect(rdIssueOnly.body.total).toBe(1);
    expect(rdIssueOnly.body.items[0].issueCode).toBe('ISS-2026-002');

    // Create task with additive fields + mine filter + timesheet task binding
    const t1 = await app.invokeAction('ipdTasksCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        projectId: 'NAT-2026-001',
        title: '核心驱动开发',
        estimatedHours: 24,
        loggedHours: 8,
        assigneeUserId: '102',
        requirementId: 'REQ-2026-001',
      },
    });
    expect(t1.status).toBe(201);
    expect(t1.body.estimatedHours).toBe(24);
    expect(t1.body.loggedHours).toBe(8);
    expect(t1.body.assigneeUserId).toBe('102');

    const mineTasks = await app.invokeAction('ipdTasksList', {
      user: member,
      query: { mine: 'true' },
    });
    expect(mineTasks.body.total).toBe(1);

    const ts = await app.invokeAction('ipdTimesheetCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        entryDate: '2026-06-15',
        projectId: 'NAT-2026-001',
        projectName: '声学平台研发',
        department: '软件与算法组',
        workType: 'coding',
        hours: 4,
        summary: '完成驱动初始化与单测',
        taskId: t1.body.id,
        taskCode: t1.body.taskCode,
      },
    });
    expect(ts.status).toBe(201);
    expect(ts.body.taskId).toBe(t1.body.id);
    expect(ts.body.taskCode).toBe(t1.body.taskCode);
  });

  it('aggregates ipdReviewFlowsList and returns 6 pure Chinese stages in ipdReviewCriteriaList', async () => {
    const { db, app, viewer } = await setupPlugin();

    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-2026-010', project_members: ['只读观察者'],
      name: '便携声学仪 Pro',
      line_name: '便携仪器',
      source: 'native',
      data_source: 'native',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      stage_key: 'verify',
      stage_label: 'DVT',
      lane_key: 'gate',
      node_type: 'gate',
      name: 'TR5 样机验证评审',
      code: 'TR5',
      status: 'pre_review',
      owner_role: 'TR评审专家',
      owner_name: '质量代表',
      delay_days: 2,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'activity_dev_1',
      stage_label: '开发',
      lane_key: 'eng',
      node_type: 'activity',
      name: '普通研发活动',
      status: 'in_progress',
    });
    await db.getCollection('rd_node_deliverables').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      deliverable_name: 'BOM清单',
      artifact_kind: 'ebom_baseline',
      artifact_ref_id: 'BOM-001',
      is_required: true,
      last_verified_status: 'pass',
    });
    await db.getCollection('rd_node_deliverables').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      deliverable_name: 'DVT 测试报告',
      artifact_kind: 'dvt_report',
      artifact_ref_id: 'DVT-001',
      is_required: true,
      last_verified_status: 'pending',
    });
    await db.getCollection('rd_prereview_checklists').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      item_key: 'crit_dvt_03',
      stage: 'DVT',
      title: '致命缺陷清零',
      is_veto: true,
      verdict: 'fail',
    });
    await db.getCollection('rd_feishu_approval_cards').model.create({
      card_token: 'tok-review-001',
      target_type: 'ipd_review',
      target_id: 'NAT-2026-010:gate_tr5',
      title: 'TR5 评审审批',
      status: 'pending',
    });

    const flows = await app.invokeAction('ipdReviewFlowsList', {
      user: viewer,
      query: { stage: '验证' },
    });
    expect(flows.status).toBe(200);
    expect(flows.body.total).toBe(1);
    const gate = flows.body.items[0];
    expect(gate.stage).toBe('验证');
    expect(gate.deliverables.completenessPct).toBe(50);
    expect(gate.prereview.vetoStatus).toBe('veto_blocked');
    expect(gate.prereview.vetoFailedCount).toBe(1);
    expect(gate.approval.status).toBe('pending');
    expect(flows.body.facets.byStage['验证']).toBe(1);

    const criteria = await app.invokeAction('ipdReviewCriteriaList', {
      user: viewer,
      query: { vetoOnly: 'true' },
    });
    expect(criteria.status).toBe(200);
    expect(criteria.body.stages).toEqual(['概念', '计划', '开发', '验证', '试产', '发布']);
    expect(criteria.body.byStage).toHaveLength(6);
    expect(criteria.body.criteria.length).toBeGreaterThan(0);
    expect(criteria.body.criteria.every((c: any) => c.isVeto === true)).toBe(true);
  });

  it('projects 6-week member & team load heatmap with normal/full/overload classification and task breakdown', async () => {
    const { db, app, viewer } = await setupPlugin();

    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-SCH-1', project_members: ['只读观察者'],
      name: '声呐主机迭代',
      source: 'native',
    });
    await db.getCollection('rd_dept_capacity_budgets').model.create({
      dept_code: 'software',
      dept_name: '软件与算法组',
      year_month: '2026-06',
      headcount_fte: 1,
      available_hours: 168,
    });
    // Week 1 (2026-06-08 ~ 2026-06-14): 50h => 125% overload (>100%)
    // Week 2 (2026-06-15 ~ 2026-06-21): 36h => 90% full (85%-100%)
    // Week 3 (2026-06-22 ~ 2026-06-28): 20h => 50% normal (<=85%)
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-SCH-1',
      project_id: 'PRJ-SCH-1',
      title: '算法管线优化',
      status: 'in_progress',
      priority: 'P0',
      owner_role: '软件工程师',
      assignee_name: '架构工程师A',
      assignee_user_id: '201',
      planned_start: '2026-06-08',
      planned_end: '2026-06-12',
      estimated_hours: 50,
    });
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-SCH-2',
      project_id: 'PRJ-SCH-1',
      title: '接口联调',
      status: 'todo',
      priority: 'P1',
      owner_role: '软件工程师',
      assignee_name: '架构工程师A',
      assignee_user_id: '201',
      planned_start: '2026-06-15',
      planned_end: '2026-06-19',
      estimated_hours: 36,
    });
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-SCH-3',
      project_id: 'PRJ-SCH-1',
      title: '性能压测',
      status: 'todo',
      priority: 'P2',
      owner_role: '软件工程师',
      assignee_name: '架构工程师A',
      assignee_user_id: '201',
      planned_start: '2026-06-22',
      planned_end: '2026-06-26',
      estimated_hours: 20,
    });

    const memberLoad = await app.invokeAction('ipdScheduleWeeklyLoad', {
      user: viewer,
      query: { startDate: '2026-06-08', groupBy: 'member' },
    });
    expect(memberLoad.status).toBe(200);
    expect(memberLoad.body.weeks).toHaveLength(6);
    expect(memberLoad.body.rows).toHaveLength(1);

    const row = memberLoad.body.rows[0];
    expect(row.cells[0].loadLevel).toBe('overload');
    expect(row.cells[0].utilizationPct).toBe(125);
    expect(row.cells[0].tasks).toHaveLength(1);
    expect(row.cells[0].tasks[0].taskCode).toBe('TSK-SCH-1');
    expect(row.cells[1].loadLevel).toBe('full');
    expect(row.cells[1].utilizationPct).toBe(90);
    expect(row.cells[2].loadLevel).toBe('normal');
    expect(row.cells[2].utilizationPct).toBe(50);

    const teamLoad = await app.invokeAction('ipdScheduleWeeklyLoad', {
      user: viewer,
      query: { startDate: '2026-06-08', groupBy: 'team', deptCode: 'software' },
    });
    expect(teamLoad.status).toBe(200);
    expect(teamLoad.body.rows).toHaveLength(1);
    expect(teamLoad.body.rows[0].budgetConfigured).toBe(true);
    expect(teamLoad.body.rows[0].cells[0].loadLevel).toBe('overload');
  });

  it('enforces syncMeegleWorkItems auth (405/401/403/token/admin), cross-batch 04->12 linking, 06/10/11 3-in-1 upsert, NAT-* protection, strict whitelist & Zero-PII 400 PII_REJECTED', async () => {
    const { db, app, member, pmo, builder, admin } = await setupPlugin();
    process.env.RD_SYNC_TOKEN = 'test-sync-token-wave2a-secret';

    // 1. Non-POST => 405
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'GET',
          headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
        })
      ).status,
    ).toBe(405);

    // 2. Anonymous without token => 401
    expect(
      (await app.invokeAction('syncMeegleWorkItems', { method: 'POST', body: {} })).status,
    ).toBe(401);

    // 3. Ordinary rd_member & rd_pmo without token (even with forged X-Role: admin) => 403
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: member,
          headers: { 'x-role': 'admin' },
          body: {},
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: pmo,
          body: {},
        })
      ).status,
    ).toBe(403);

    // 4. DB-verified admin / rd_builder => 200
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: admin,
          body: { batchId: 'b-admin', watermark: 'wm-0' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: builder,
          body: { batchId: 'b-builder', watermark: 'wm-1' },
        })
      ).status,
    ).toBe(200);

    // 5. Seed native project & native task to verify hard native protection
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-NATIVE-KEEP',
      project_id: 'NAT-2026-999',
      title: '受保护原生任务',
      source_system: 'native',
      lock_version: 1,
    });

    // 6. Batch 1 via RD_SYNC_TOKEN: 02 requirement + 03 risk + 04 parent task + 06/10/11 issues + NAT-* skip
    const batch1 = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        batchId: 'batch-001',
        watermark: '2026-06-15T10:00:00Z',
        requirements: [
          {
            externalWorkItemId: 'MG-REQ-1',
            externalItemType: '02',
            projectId: 'PRJ-MG-100',
            title: '支持多通道并发采集',
            reqLayer: 'product',
            source: '客户需求',
            priority: 'P0',
            status: '已规划',
            ownerName: '产品经理',
          },
          {
            externalWorkItemId: 'MG-REQ-NAT',
            externalItemType: '02',
            projectId: 'NAT-2026-999',
            title: '试图写入原生项目需求',
          },
        ],
        risks: [
          {
            externalWorkItemId: 'MG-RSK-1',
            externalItemType: '03',
            projectId: 'PRJ-MG-100',
            title: '关键物料供货周期风险',
            riskLevel: 'high',
            status: 'mitigating',
          },
        ],
        tasks: [
          {
            externalWorkItemId: 'MG-T04-100',
            externalItemType: '04',
            projectId: 'PRJ-MG-100',
            title: '一级任务：整机联调',
            priority: 'P0',
            status: 'in_progress',
            estimatedHours: 40,
          },
          {
            externalWorkItemId: 'MG-T-NAT',
            externalItemType: '04',
            projectId: 'NAT-2026-999',
            taskCode: 'TSK-NATIVE-KEEP',
            title: '试图覆盖原生任务',
          },
        ],
        issues: [
          {
            externalWorkItemId: 'MG-ISS-06',
            externalItemType: '06',
            projectId: 'PRJ-MG-100',
            title: '上位机波形渲染抖动',
            severity: 'S1',
          },
          {
            externalWorkItemId: 'MG-ISS-10',
            externalItemType: '10',
            projectId: 'PRJ-MG-100',
            title: '整机EMC辐射余量不足',
            severity: 'S0',
          },
          {
            externalWorkItemId: 'MG-ISS-11',
            externalItemType: '11',
            projectId: 'PRJ-MG-100',
            productCode: 'PRD-X100',
            title: '现场使用高温漂移反馈',
            severity: 'S1',
            reproSteps: '环境温度 55C 连续运行 4 小时后出现漂移',
          },
        ],
      },
    });
    expect(batch1.status).toBe(200);
    expect(batch1.body.batchId).toBe('batch-001');
    expect(batch1.body.watermark).toBe('2026-06-15T10:00:00Z');
    expect(batch1.body.streams.requirements).toEqual({ inserted: 1, updated: 0, skipped: 1 });
    expect(batch1.body.streams.risks).toEqual({ inserted: 1, updated: 0, skipped: 0 });
    expect(batch1.body.streams.tasks).toMatchObject({ inserted: 1, updated: 0, skipped: 1 });
    expect(batch1.body.streams.issues).toEqual({ inserted: 3, updated: 0, skipped: 0 });

    // Verify 3-in-1 source_type mapping
    const syncedIssues = await db.getCollection('rd_ipd_issues').model.findAll({});
    const issueMap = new Map<string, Record<string, any>>(
      syncedIssues.map((r: any) => [String(r.external_item_type), r]),
    );
    expect(issueMap.get('06')?.source_type).toBe('software_bug');
    expect(issueMap.get('10')?.source_type).toBe('hardware_dvt');
    expect(issueMap.get('11')?.source_type).toBe('customer_complaint');

    // Verify native task untouched
    const nativeTask = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { task_code: 'TSK-NATIVE-KEEP' },
    });
    expect(nativeTask?.title).toBe('受保护原生任务');
    expect(nativeTask?.source_system).toBe('native');

    // 7. Batch 2 (Cross-batch 04 -> 12 parent linking + non-destructive preservation of Batch 1!)
    const batch2 = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        batchId: 'batch-002',
        tasks: [
          {
            externalWorkItemId: 'MG-T12-101',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-T04-100',
            projectId: 'PRJ-MG-100',
            title: '二级子任务：电源模块复测',
            estimatedHours: 12,
          },
          // Also arrive out-of-order: subtask arrives before its parent MG-T04-200
          {
            externalWorkItemId: 'MG-T12-201',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-T04-200',
            projectId: 'PRJ-MG-100',
            title: '二级子任务：先到后挂接',
          },
        ],
      },
    });
    expect(batch2.status).toBe(200);
    expect(batch2.body.streams.tasks).toEqual({
      inserted: 2,
      updated: 0,
      skipped: 0,
      linkedParents: 1,
    });

    const parentTask100 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T04-100' },
    });
    const childTask101 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T12-101' },
    });
    expect(childTask101?.parent_task_id).toBe(parentTask100?.id);

    // Batch 3: Parent MG-T04-200 arrives later => retroactively links MG-T12-201!
    const batch3 = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        tasks: [
          {
            externalWorkItemId: 'MG-T04-200',
            externalItemType: '04',
            projectId: 'PRJ-MG-100',
            title: '一级任务：后到达父任务',
          },
        ],
      },
    });
    expect(batch3.status).toBe(200);
    expect(batch3.body.streams.tasks.linkedParents).toBe(1);
    const parentTask200 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T04-200' },
    });
    const childTask201 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T12-201' },
    });
    expect(childTask201?.parent_task_id).toBe(parentTask200?.id);
    // Batch 1 requirement & risk still exist (strictly non-destructive!)
    expect((await db.getCollection('rd_ipd_requirements').model.findAll({})).length).toBe(1);
    expect((await db.getCollection('rd_ipd_risks').model.findAll({})).length).toBe(1);

    // 8. Cycle prevention during task sync
    const cycleRes = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        tasks: [
          {
            externalWorkItemId: 'MG-CYC-A',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-CYC-B',
            projectId: 'PRJ-MG-100',
            title: '循环节点A',
          },
          {
            externalWorkItemId: 'MG-CYC-B',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-CYC-A',
            projectId: 'PRJ-MG-100',
            title: '循环节点B',
          },
        ],
      },
    });
    expect(cycleRes.status).toBe(200);
    const cycA = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-CYC-A' },
    });
    const cycB = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-CYC-B' },
    });
    expect(cycA?.parent_task_id === cycB?.id && cycB?.parent_task_id === cycA?.id).toBe(false);

    // 9. Zero-PII Gate (400 PII_REJECTED) on 11 complaints: forbidden keys & embedded patterns
    const piiKeyComplaint = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        issues: [
          {
            externalWorkItemId: 'MG-ISS-11-PII1',
            externalItemType: '11',
            projectId: 'PRJ-MG-100',
            title: '客诉记录含禁用字段',
            customer_name: '脱敏前客户名',
          },
        ],
      },
    });
    expect(piiKeyComplaint.status).toBe(400);
    expect(piiKeyComplaint.raw.code).toBe('PII_REJECTED');

    // Construct sensitive test patterns dynamically to keep repo privacy-hygiene clean
    const fakePhone = ['138', '0013', '8000'].join('');
    const fakeEmail = ['client', '@', 'example', '.com'].join('');
    const fakeCnId = ['110101', '19900101', '1234'].join('');
    const fakeOpenId = ['ou', '_', 'a1b2c3d4e5f6g7'].join('');

    for (const badText of [
      `联系号码 ${fakePhone}`,
      `反馈邮箱 ${fakeEmail}`,
      `证件号 ${fakeCnId}`,
      `飞书标识 ${fakeOpenId}`,
    ]) {
      const piiTextRes = await app.invokeAction('syncMeegleWorkItems', {
        method: 'POST',
        headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
        body: {
          issues: [
            {
              externalWorkItemId: 'MG-ISS-11-PII2',
              externalItemType: '11',
              projectId: 'PRJ-MG-100',
              title: '客诉记录含正文PII',
              reproSteps: badText,
            },
          ],
        },
      });
      expect(piiTextRes.status).toBe(400);
      expect(piiTextRes.raw.code).toBe('PII_REJECTED');
    }

    // 10. Strict whitelist (.strict()) rejects unwhitelisted free-text blobs on 11 complaints & 10 issues
    const unknownKeyComplaint = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        issues: [
          {
            externalWorkItemId: 'MG-ISS-11-EXTRA',
            externalItemType: '11',
            projectId: 'PRJ-MG-100',
            title: '客诉含未白名单备注字段',
            rawCustomerMemo: '未经允许的附加备注',
          },
        ],
      },
    });
    expect(unknownKeyComplaint.status).toBe(400);
    expect(unknownKeyComplaint.raw.code).toBe('INVALID_SYNC_PAYLOAD');

    // 11. Batch cap enforcement (>500 per stream)
    const oversizedTasks = Array.from({ length: 501 }, (_, i) => ({
      externalWorkItemId: `OVER-${i}`,
      externalItemType: '04',
      projectId: 'PRJ-MG-100',
      title: `超限任务 ${i}`,
    }));
    await expect(syncMeegleWorkItemsToDb(db as any, { tasks: oversizedTasks })).rejects.toMatchObject({
      status: 400,
      code: 'BATCH_LIMIT_EXCEEDED',
    });
  });
}
