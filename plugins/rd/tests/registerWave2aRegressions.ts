import { it, expect, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { COLLAB_SCAN_ALLOWED_ROLES, createCollabOpsActions } from '../src/server/collab-ops';
import { buildEcrEscalationMetadata, normalizeToSixChineseStage, syncMeegleWorkItemsToDb } from '../src/server/ipd-ops';
import type { SetupPlugin } from './server-wave2a-ipd8.test';

export function registerWave2aRegressions(setupPlugin: SetupPlugin) {
  it('aligns COLLAB_SCAN_ALLOWED_ROLES so admin/rd_builder/rd_pmo/root can run escalationScanRun while rd_member/rd_viewer get 403', async () => {
    expect([...COLLAB_SCAN_ALLOWED_ROLES]).toEqual(['rd_pmo', 'rd_builder', 'admin', 'root']);
    const { db, viewer, member, pmo, builder, admin } = await setupPlugin();
    const collabActions = createCollabOpsActions({ db } as any, { env: {} });

    const invokeScan = async (user: Record<string, any>) => {
      const ctx: any = {
        db,
        headers: {},
        request: { method: 'POST', headers: {}, query: {}, body: { dryRun: true } },
        action: { params: { values: { dryRun: true } } },
        state: { currentUser: user },
        status: 200,
        body: undefined,
      };
      await collabActions.escalationScanRun(ctx, async () => {});
      return ctx.status;
    };

    expect(await invokeScan(viewer)).toBe(403);
    expect(await invokeScan(member)).toBe(403);
    expect(await invokeScan(pmo)).toBe(200);
    expect(await invokeScan(builder)).toBe(200);
    expect(await invokeScan(admin)).toBe(200);
  });

  it('[P1-1 & P2-1] normalizes stages with word-boundary regexes (no GATE/FPGA/Sample/Compliance false matches) and scopes approval cards strictly by projectId', async () => {
    // P1-1: GATE-*, FPGA, Sample, Compliance must NEVER misclassify as 发布
    expect(normalizeToSixChineseStage('概念', 'GATE-01 需求评审')).toBe('概念');
    expect(normalizeToSixChineseStage('开发', 'FPGA 详细设计评审')).toBe('开发');
    expect(normalizeToSixChineseStage('验证', 'Sample 样机评审')).toBe('验证');
    expect(normalizeToSixChineseStage('计划', 'Compliance 合规评审')).toBe('计划');
    expect(normalizeToSixChineseStage('', 'GATE-01 FPGA Sample Compliance')).toBe('概念');
    // Word-boundary ASCII tokens still map cleanly
    expect(normalizeToSixChineseStage('MP')).toBe('发布');
    expect(normalizeToSixChineseStage('GA')).toBe('发布');
    expect(normalizeToSixChineseStage('PVT')).toBe('试产');
    expect(normalizeToSixChineseStage('', 'TR6')).toBe('试产');
    expect(normalizeToSixChineseStage('DVT')).toBe('验证');
    expect(normalizeToSixChineseStage('EVT')).toBe('开发');
    expect(normalizeToSixChineseStage('PDCP')).toBe('计划');

    // P2-1: Unscoped nodeKey approval card must NOT bleed across projects
    const { db, app, viewer } = await setupPlugin();
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-P1', project_members: ['只读观察者'],
      name: '项目一',
      source: 'native',
    });
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-P2', project_members: ['只读观察者'],
      name: '项目二',
      source: 'native',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-P1',
      node_key: 'gate_tr5',
      stage_label: '验证',
      lane_key: 'gate',
      node_type: 'gate',
      name: 'TR5 评审',
      code: 'TR5',
      status: 'pre_review',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-P2',
      node_key: 'gate_tr5',
      stage_label: '验证',
      lane_key: 'gate',
      node_type: 'gate',
      name: 'TR5 评审',
      code: 'TR5',
      status: 'pre_review',
    });
    // Unscoped card with target_id = 'gate_tr5' only + project-scoped card for NAT-P1 only
    await db.getCollection('rd_feishu_approval_cards').model.create({
      card_token: 'tok-unscoped',
      target_type: 'ipd_review',
      target_id: 'gate_tr5',
      title: '无项目前缀卡片',
      status: 'approved',
    });
    await db.getCollection('rd_feishu_approval_cards').model.create({
      card_token: 'tok-p1-scoped',
      target_type: 'ipd_review',
      target_id: 'NAT-P1:gate_tr5',
      title: '项目一 TR5 审批',
      status: 'pending',
    });

    const flows = await app.invokeAction('ipdReviewFlowsList', { user: viewer });
    const byProj = new Map<string, any>(flows.body.items.map((f: any) => [f.projectId, f]));
    expect(byProj.get('NAT-P1')?.approval.status).toBe('pending');
    expect(byProj.get('NAT-P2')?.approval.status).toBe('none');
  });

  it('[P1-2, P1-3 & P2-4] rejects PII (including hyphen/space formatted CN mobile) on ipdIssuesUpdate/Transition and blocks ECR escalation on meegle issues with 409', async () => {
    const { db, app, member } = await setupPlugin();

    const created = await app.invokeAction('ipdIssuesCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        projectId: 'NAT-2026-001',
        sourceType: 'customer_complaint',
        severity: 'S1',
        title: '现场采集噪声偏高',
      },
    });
    expect(created.status).toBe(201);

    // P2-4: formatted CN mobile numbers (hyphenated & spaced, built dynamically for hygiene)
    const hyphenPhone = ['138', '0013', '8000'].join('-');
    const spacedPhone = ['139', '1234', '5678'].join(' ');

    // P1-2: updateIpdIssue & transitionIpdIssue enforce Zero-PII -> 400 PII_REJECTED
    const updHyphen = await app.invokeAction('ipdIssuesUpdate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        id: created.body.id,
        rootCause: `回访电话 ${hyphenPhone}`,
        lockVersion: 1,
      },
    });
    expect(updHyphen.status).toBe(400);
    expect(updHyphen.raw.code).toBe('PII_REJECTED');

    const transSpaced = await app.invokeAction('ipdIssuesTransition', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        id: created.body.id,
        targetStatus: 'triaged',
        rootCause: `现场联系 ${spacedPhone}`,
        lockVersion: 1,
      },
    });
    expect(transSpaced.status).toBe(400);
    expect(transSpaced.raw.code).toBe('PII_REJECTED');

    // P1-3: meegle-sourced issue is ineligible in metadata & blocked 409 on escalateIpdIssueToEcr
    const meegleIssue = await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-MG11-9001',
      owner_user_id: String(member.id),
      source_type: 'customer_complaint',
      severity: 'S1',
      project_id: 'PRJ-MG-100',
      title: '外部同步客诉',
      status: 'open',
      source_system: 'meegle',
      external_work_item_id: '9001',
      external_item_type: '11',
      lock_version: 1,
    });
    const meta = buildEcrEscalationMetadata({
      id: meegleIssue.id,
      issueCode: 'ISS-MG11-9001',
      sourceType: 'customer_complaint',
      severity: 'S1',
      projectId: 'PRJ-MG-100',
      productCode: '',
      title: '外部同步客诉',
      reproSteps: '',
      rootCause: '',
      status: 'open',
      ownerName: '',
      linkedEcrNo: null,
      sourceSystem: 'meegle',
      lockVersion: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(meta.eligible).toBe(false);

    const escRes = await app.invokeAction('ipdIssuesEscalateEcr', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: meegleIssue.id, lockVersion: 1 },
    });
    expect(escRes.status).toBe(409);
    expect(escRes.raw.code).toBe('MEEGLE_RECORD_READONLY');
  });

  it('[P1-4 & P2-3] clears stale/cross-project parents on incremental re-sync and skips reserved NAT-* record codes across all 4 streams', async () => {
    const { db } = await setupPlugin();

    // Seed parent + child requirement & parent + child task in PRJ-MG-A
    await syncMeegleWorkItemsToDb(db as any, {
      requirements: [
        {
          externalWorkItemId: 'REQ-P1',
          externalItemType: '02',
          projectId: 'PRJ-MG-A',
          title: '父需求 A',
        },
        {
          externalWorkItemId: 'REQ-C1',
          externalItemType: '02',
          parentExternalWorkItemId: 'REQ-P1',
          projectId: 'PRJ-MG-A',
          title: '子需求 A1',
        },
        {
          externalWorkItemId: 'REQ-C2',
          externalItemType: '02',
          parentExternalWorkItemId: 'REQ-P1',
          projectId: 'PRJ-MG-A',
          title: '子需求 A2',
        },
      ],
      tasks: [
        {
          externalWorkItemId: 'T04-P1',
          externalItemType: '04',
          projectId: 'PRJ-MG-A',
          title: '父任务 A',
        },
        {
          externalWorkItemId: 'T12-C1',
          externalItemType: '12',
          externalParentWorkItemId: 'T04-P1',
          projectId: 'PRJ-MG-A',
          title: '子任务 A1',
        },
        {
          externalWorkItemId: 'T12-C2',
          externalItemType: '12',
          externalParentWorkItemId: 'T04-P1',
          projectId: 'PRJ-MG-A',
          title: '子任务 A2',
        },
      ],
    });

    const reqP1 = await db.getCollection('rd_ipd_requirements').model.findOne({
      where: { external_work_item_id: 'REQ-P1' },
    });
    const reqC1Before = await db.getCollection('rd_ipd_requirements').model.findOne({
      where: { external_work_item_id: 'REQ-C1' },
    });
    const reqC2Before = await db.getCollection('rd_ipd_requirements').model.findOne({
      where: { external_work_item_id: 'REQ-C2' },
    });
    expect(reqC1Before?.parent_req_id).toBe(reqP1?.id);
    expect(reqC2Before?.parent_req_id).toBe(reqP1?.id);

    const taskP1 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'T04-P1' },
    });
    const taskC1Before = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'T12-C1' },
    });
    const taskC2Before = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'T12-C2' },
    });
    expect(taskC1Before?.parent_task_id).toBe(taskP1?.id);
    expect(taskC2Before?.parent_task_id).toBe(taskP1?.id);

    // Re-sync: detach C1 (parent -> null), move C2 to PRJ-MG-B (cross-project!)
    await syncMeegleWorkItemsToDb(db as any, {
      requirements: [
        {
          externalWorkItemId: 'REQ-C1',
          externalItemType: '02',
          parentExternalWorkItemId: null,
          projectId: 'PRJ-MG-A',
          title: '子需求 A1（已解除父级）',
        },
        {
          externalWorkItemId: 'REQ-C2',
          externalItemType: '02',
          parentExternalWorkItemId: 'REQ-P1',
          projectId: 'PRJ-MG-B',
          title: '子需求 A2（跨项目迁移）',
        },
      ],
      tasks: [
        {
          externalWorkItemId: 'T12-C1',
          externalItemType: '12',
          externalParentWorkItemId: null,
          projectId: 'PRJ-MG-A',
          title: '子任务 A1（已解除父级）',
        },
        {
          externalWorkItemId: 'T12-C2',
          externalItemType: '12',
          externalParentWorkItemId: 'T04-P1',
          projectId: 'PRJ-MG-B',
          title: '子任务 A2（跨项目迁移）',
        },
      ],
    });

    expect(
      (await db.getCollection('rd_ipd_requirements').model.findOne({
        where: { external_work_item_id: 'REQ-C1' },
      }))?.parent_req_id,
    ).toBeNull();
    expect(
      (await db.getCollection('rd_ipd_requirements').model.findOne({
        where: { external_work_item_id: 'REQ-C2' },
      }))?.parent_req_id,
    ).toBeNull();
    expect(
      (await db.getCollection('rd_ipd_tasks').model.findOne({
        where: { external_work_item_id: 'T12-C1' },
      }))?.parent_task_id,
    ).toBeNull();
    expect(
      (await db.getCollection('rd_ipd_tasks').model.findOne({
        where: { external_work_item_id: 'T12-C2' },
      }))?.parent_task_id,
    ).toBeNull();

    // P2-3: Reserved NAT-* codes skipped across all 4 streams
    const natCodeRes = await syncMeegleWorkItemsToDb(db as any, {
      requirements: [
        {
          externalWorkItemId: 'MG-NAT-CODE-1',
          externalItemType: '02',
          reqCode: 'NAT-REQ-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生需求号',
        },
      ],
      risks: [
        {
          externalWorkItemId: 'MG-NAT-CODE-2',
          externalItemType: '03',
          riskCode: 'nat-rsk-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生风险号',
        },
      ],
      tasks: [
        {
          externalWorkItemId: 'MG-NAT-CODE-3',
          externalItemType: '04',
          taskCode: 'NAT-TSK-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生任务号',
        },
      ],
      issues: [
        {
          externalWorkItemId: 'MG-NAT-CODE-4',
          externalItemType: '06',
          issueCode: 'NAT-ISS-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生问题号',
        },
      ],
    });
    expect(natCodeRes.totals).toEqual({ inserted: 0, updated: 0, skipped: 4 });
  });

  it('[P2-2] validates numeric-string and invalid lockVersion on delete actions and enforces conditional native destroy', async () => {
    const { app, member } = await setupPlugin();

    const req = await app.invokeAction('ipdRequirementsCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { title: '可删需求', projectId: 'NAT-2026-001' },
    });
    const risk = await app.invokeAction('ipdRisksCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { title: '可删风险', projectId: 'NAT-2026-001' },
    });
    expect(req.status).toBe(201);
    expect(risk.status).toBe(201);

    // Invalid / non-positive lockVersion => 400 INVALID_LOCK_VERSION
    for (const badLock of ['abc', '0', '-2', 0]) {
      const badReqDel = await app.invokeAction('ipdRequirementsDelete', {
        method: 'POST',
        user: member,
        currentRole: 'rd_member',
        body: { id: req.body.id, lockVersion: badLock },
      });
      expect(badReqDel.status).toBe(400);
      expect(badReqDel.raw.code).toBe('INVALID_LOCK_VERSION');
    }

    // Valid numeric-string lockVersion ('1') succeeds cleanly
    const okReqDel = await app.invokeAction('ipdRequirementsDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: req.body.id, lockVersion: '1' },
    });
    expect(okReqDel.status).toBe(200);
    expect(okReqDel.body.deletedId).toBe(req.body.id);

    const okRiskDel = await app.invokeAction('ipdRisksDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: risk.body.id, lockVersion: '1' },
    });
    expect(okRiskDel.status).toBe(200);
    expect(okRiskDel.body.deletedId).toBe(risk.body.id);
  });
}
