import rdPlmBomHeaders from '../src/server/collections/rd_plm_bom_headers';
import type { Database } from '@nocobase/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import {
  approveTrGate,
  bindNodeDeliverable,
  createNativeProject,
  evaluateTrGateReadiness,
  seedIpdTemplatesAndPreReview,
  togglePreReviewItem,
  updateWorkflowNode,
} from '../src/server/ipd/index';
import {
  HW_ACTOR,
  PDT_ACTOR,
  PMO_APPROVER_ACTOR,
  TR_EXPERT_ACTOR,
  createSchemaEnforcingMockDb,
  satisfyGateDeliverablesAndChecklist,
} from './server-ipd-engine-test-helpers';

describe('IPD Native Engine — TR Gate Readiness, SoD, Concurrency Locks & BFS Activation', () => {
  let mockDb: ReturnType<typeof createSchemaEnforcingMockDb>;
  let db: Database;

  beforeEach(async () => {
    mockDb = createSchemaEnforcingMockDb();
    db = mockDb as unknown as Database;
    await seedIpdTemplatesAndPreReview(db);
  });

  it('blocks TR readiness on pending non-veto criteria, missing required deliverables, unlinked PLM rules & empty checklists (P1-4, P1-5)', async () => {
    // Project WITHOUT planningProductCode (unlinked PLM -> must fail closed!)
    const unlinked = await createNativeProject(
      db,
      { name: 'CRY-UNLINKED 测试机', lineName: '光学成像', grade: 'A', templateKey: 'pdp_demo_v1' },
      PDT_ACTOR,
    );
    const pid = unlinked.project.workItemId;

    const tr5Verdict = await evaluateTrGateReadiness(db, pid, 'gate_tr5');
    expect(tr5Verdict.canPass).toBe(false);
    // Must emit PLM_LINK_MISSING for unlinked markups_closed / dvt_critical_zero
    expect(tr5Verdict.blockers.some((b) => b.code === 'PLM_LINK_MISSING')).toBe(true);
    // Must emit DELIVERABLE_MISSING_* for required DVT deliverables
    expect(tr5Verdict.blockers.some((b) => b.source === 'deliverable')).toBe(true);
    // Must emit CRITERION_PENDING_* for pending non-veto criteria
    expect(tr5Verdict.blockers.some((b) => b.code.startsWith('CRITERION_PENDING_'))).toBe(true);

    // Passing ONLY veto items on Charter while leaving non-veto items pending STILL blocks!
    await togglePreReviewItem(
      db,
      { projectId: pid, nodeKey: 'gate_charter', itemKey: 'crit_charter_03', verdict: 'pass' },
      PDT_ACTOR,
    );
    await togglePreReviewItem(
      db,
      { projectId: pid, nodeKey: 'gate_charter', itemKey: 'crit_charter_05', verdict: 'pass' },
      PDT_ACTOR,
    );
    const partialCharter = await evaluateTrGateReadiness(db, pid, 'gate_charter');
    expect(partialCharter.canPass).toBe(false);
    expect(partialCharter.vetoFailures).toHaveLength(0);
    expect(partialCharter.blockers.some((b) => b.code.startsWith('CRITERION_PENDING_'))).toBe(true);

    // Deleting all checklist rows on an active PMO stage must fail closed with CHECKLIST_NOT_INSTANTIATED
    await db
      .getCollection('rd_prereview_checklists')!
      .model.destroy({ where: { project_work_item_id: pid, node_key: 'gate_charter' } });
    const emptyChecklistVerdict = await evaluateTrGateReadiness(db, pid, 'gate_charter');
    expect(emptyChecklistVerdict.canPass).toBe(false);
    expect(emptyChecklistVerdict.blockers.some((b) => b.code === 'CHECKLIST_NOT_INSTANTIATED')).toBe(
      true,
    );
  });

  it('fails closed when a PLM collection is missing and isolates cross-project PLM data via real columns (P1-5)', async () => {
    const missingPlmDb = createSchemaEnforcingMockDb({
      skipPlmCollections: ['rd_plm_file_markups'],
    });
    const mdb = missingPlmDb as unknown as Database;
    await seedIpdTemplatesAndPreReview(mdb);
    const proj = await createNativeProject(
      mdb,
      {
        name: 'CRY-MISSING-COL',
        lineName: '光学成像',
        grade: 'A',
        templateKey: 'pdp_demo_v1',
        planningProductCode: '5016005555',
      },
      PDT_ACTOR,
    );
    const verdict = await evaluateTrGateReadiness(mdb, proj.project.workItemId, 'gate_tr5');
    expect(verdict.canPass).toBe(false);
    expect(verdict.blockers.some((b) => b.code === 'PLM_COLLECTION_MISSING')).toBe(true);

    // Cross-project isolation on real schema DB (no project_work_item_id on markups/packages!)
    const projA = await createNativeProject(
      db,
      { name: 'CRY-ISO-A', lineName: '光学成像', grade: 'A', templateKey: 'pdp_demo_v1', planningProductCode: '5016001111' },
      PDT_ACTOR,
    );
    await db.getCollection('rd_plm_file_markups')!.model.create({
      markup_no: 'MK-OTHER',
      file_id: 'VF-OTHER',
      sap_code: '5016002222',
      title: '他项目批注',
      status: 'open',
    });
    await db.getCollection('rd_plm_release_packages')!.model.create({
      pkg_no: 'PKG-OTHER',
      supplier_name: '供应商B',
      sap_codes_json: ['5016002222'],
      status: 'active',
      download_count: 0,
      max_downloads: 5,
    });
    await db.getCollection('rd_plm_bom_baselines')!.model.create({
      baseline_no: 'BL-A-DVT',
      material: '5016001111',
      name: '项目A DVT基线',
      stage_tag: 'DVT',
    });
    const aTr5 = await evaluateTrGateReadiness(db, projA.project.workItemId, 'gate_tr5');
    expect(aTr5.checks.find((c) => c.key === 'plm:markups_closed')?.status).toBe('pass');
    const aTr6 = await evaluateTrGateReadiness(db, projA.project.workItemId, 'gate_tr6');
    expect(aTr6.checks.find((c) => c.key === 'plm:vault_released')?.status).toBe('fail');
  });

  it('enforces approver authorization, no root bypass, Separation of Duties (SoD), pre_review status & LOCK.UPDATE concurrency (P1-2, P1-3, P2-4)', async () => {
    const created = await createNativeProject(
      db,
      {
        name: 'GRID7511 光学检测仪',
        lineName: '光学成像',
        grade: 'B',
        templateKey: 'pdp_demo_v1',
        planningProductCode: '5016007300',
      },
      PDT_ACTOR,
    );
    const pid = created.project.workItemId;

    // Seed valid DVT PLM records
    await db.getCollection('rd_plm_bom_baselines')!.model.create({
      baseline_no: 'BL-DVT-7300',
      material: '5016007300',
      name: 'GRID7511 DVT 冻结基线',
      stage_tag: 'DVT',
      row_count: 120,
    });
    await db.getCollection('rd_plm_files')!.model.create({
      file_id: 'VF-7300-STEP',
      sap_code: '5016007300',
      file_name: 'housing.step',
      file_category: 'step_3d',
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_file_markups')!.model.create({
      markup_no: 'MK-7300-01',
      file_id: 'VF-7300-STEP',
      sap_code: '5016007300',
      title: '卡扣间隙',
      status: 'resolved',
    });

    // Submitter (PDT_ACTOR) binds required deliverables and passes all DVT checklist items
    let lockVer = await satisfyGateDeliverablesAndChecklist({
      db,
      projectId: pid,
      nodeKey: 'gate_tr5',
      stage: 'DVT',
      materialCode: '5016007300',
      submitterActor: PDT_ACTOR,
      baselineNo: 'BL-DVT-7300',
      fileId: 'VF-7300-STEP',
    });

    // 1. Unauthorized role & 'root' MUST be rejected (403 APPROVER_ROLE_FORBIDDEN)
    await expect(
      approveTrGate(db, pid, 'gate_tr5', HW_ACTOR, {
        decision: 'approve',
        expectedLockVersion: lockVer,
      }),
    ).rejects.toMatchObject({ code: 'APPROVER_ROLE_FORBIDDEN', status: 403 });

    await expect(
      approveTrGate(
        db,
        pid,
        'gate_tr5',
        { userId: 'u_root', role: 'root' },
        { decision: 'approve', expectedLockVersion: lockVer },
      ),
    ).rejects.toMatchObject({ code: 'APPROVER_ROLE_FORBIDDEN', status: 403 });

    await expect(
      approveTrGate(
        db,
        pid,
        'gate_tr5',
        { userId: null, role: 'PMO' },
        { decision: 'approve', expectedLockVersion: lockVer },
      ),
    ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHENTICATED', status: 403 });

    // 2. Gate still in not_started -> MUST reject with 409 INVALID_GATE_STATUS (P2-4)
    await expect(
      approveTrGate(db, pid, 'gate_tr5', PMO_APPROVER_ACTOR, {
        decision: 'approve',
        expectedLockVersion: lockVer,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_GATE_STATUS', status: 409 });

    // Transition gate_tr5: not_started -> in_progress -> pre_review
    let upd = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr5', expectedLockVersion: lockVer, status: 'in_progress' },
      PDT_ACTOR,
    );
    upd = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr5', expectedLockVersion: upd.node.lockVersion, status: 'pre_review' },
      PDT_ACTOR,
    );
    lockVer = upd.node.lockVersion;

    // 3. Separation of Duties (SoD): PDT_ACTOR bound deliverables on gate_tr5 -> cannot self-approve! (403 SOD_VIOLATION)
    await expect(
      approveTrGate(db, pid, 'gate_tr5', PDT_ACTOR, {
        decision: 'approve',
        expectedLockVersion: lockVer,
      }),
    ).rejects.toMatchObject({ code: 'SOD_VIOLATION', status: 403 });

    // 4. Write-skew race guard (P1-3): concurrent checklist toggle bumps lock_version -> stale approver gets 409 VERSION_CONFLICT!
    const staleLockVer = lockVer;
    const toggled = await togglePreReviewItem(
      db,
      {
        projectId: pid,
        nodeKey: 'gate_tr5',
        itemKey: 'crit_dvt_02',
        verdict: 'fail',
        evidenceNote: '复测发现 EMC 异常',
      },
      TR_EXPERT_ACTOR,
    );
    expect(toggled.nodeLockVersion).toBe(staleLockVer + 1);

    await expect(
      approveTrGate(db, pid, 'gate_tr5', PMO_APPROVER_ACTOR, {
        decision: 'approve',
        expectedLockVersion: staleLockVer,
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 });

    // Re-pass crit_dvt_02 with latest lock version
    const repassed = await togglePreReviewItem(
      db,
      {
        projectId: pid,
        nodeKey: 'gate_tr5',
        itemKey: 'crit_dvt_02',
        expectedLockVersion: toggled.nodeLockVersion,
        verdict: 'pass',
        evidenceNote: '整改复测通过',
      },
      TR_EXPERT_ACTOR,
    );
    lockVer = repassed.nodeLockVersion;

    // 5. Independent PMO approver approves gate_tr5 on Grade B:
    //    - Acquires LOCK.UPDATE on rd_workflow_nodes
    //    - BFS skips tailored-out verify_pvt_pilot + gate_tr5a and activates BOTH release_early_sales AND release_mfg_pack! (P2-5)
    mockDb._locksAcquired.length = 0;
    const approved = await approveTrGate(db, pid, 'gate_tr5', PMO_APPROVER_ACTOR, {
      decision: 'approve',
      expectedLockVersion: lockVer,
      idempotencyKey: 'idem-tr5-approve-001',
      comment: '全部 DVT 交付件与 PLM 实数核验通过',
    });

    expect(approved.node.status).toBe('done');
    expect(mockDb._tables.get('rd_ipd_agent_events')).toMatchObject([{
      project_id: pid, node_key: 'gate_tr5', event_type: 'gate_decided',
      payload_json: { decision: 'approve', status: 'done' },
    }]);
    const replay = await approveTrGate(db, pid, 'gate_tr5', PMO_APPROVER_ACTOR, {
      decision: 'approve', expectedLockVersion: lockVer, idempotencyKey: 'idem-tr5-approve-001',
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(mockDb._tables.get('rd_ipd_agent_events')).toHaveLength(1);
    expect(
      mockDb._locksAcquired.some(
        (l) => l.table === 'rd_workflow_nodes' && l.where.node_key === 'gate_tr5',
      ),
    ).toBe(true);
    expect(approved.activatedNextNodeKeys.sort()).toEqual([
      'release_early_sales',
      'release_mfg_pack',
    ]);

    // 6. Post-approval edits to checklist items MUST be blocked (P2-9)
    await expect(
      togglePreReviewItem(
        db,
        { projectId: pid, nodeKey: 'gate_tr5', itemKey: 'crit_dvt_02', verdict: 'fail' },
        TR_EXPERT_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'NODE_ALREADY_DONE', status: 409 });

    // 7. Scoped idempotency key reuse on a different node MUST throw 409 IDEMPOTENCY_KEY_REUSED (P2-2)
    await expect(
      approveTrGate(db, pid, 'gate_tr6', PMO_APPROVER_ACTOR, {
        decision: 'approve',
        expectedLockVersion: 1,
        idempotencyKey: 'idem-tr5-approve-001',
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', status: 409 });

    // 8. Reopening a done gate: unauthorized role blocked, authorized TR approver succeeds with dedicated 'tr_reopened' audit action (P2-4)
    await expect(
      updateWorkflowNode(
        db,
        { projectId: pid, nodeKey: 'gate_tr5', expectedLockVersion: approved.node.lockVersion, status: 'in_progress' },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHORIZED', status: 403 });

    const reopened = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr5', expectedLockVersion: approved.node.lockVersion, status: 'in_progress' },
      PMO_APPROVER_ACTOR,
    );
    expect(reopened.node.status).toBe('in_progress');
    expect(reopened.auditLog.action).toBe('tr_reopened');
  });

  it('rejects document-kind spoofing of PLM-typed required deliverables (P2-2) and enforces MP vault_released', async () => {
    const created = await createNativeProject(
      db,
      {
        name: 'GRID9011 量产发布验证',
        lineName: '光学成像',
        grade: 'S',
        templateKey: 'pdp_demo_v1',
        planningProductCode: '5016008800',
      },
      PDT_ACTOR,
    );
    const pid = created.project.workItemId;

    // Binding an unverified 'document' named 'BOM清单' MUST NOT satisfy the ebom_baseline required deliverable (P2-2)
    await bindNodeDeliverable(
      db,
      {
        projectId: pid,
        nodeKey: 'gate_tr6',
        deliverableName: 'BOM清单',
        artifactKind: 'document',
        artifactRefId: 'DOC-FAKE-BOM',
      },
      PDT_ACTOR,
    );
    const mismatchVerdict = await evaluateTrGateReadiness(db, pid, 'gate_tr6');
    expect(
      mismatchVerdict.blockers.some((b) => b.code.startsWith('DELIVERABLE_KIND_MISMATCH_')),
    ).toBe(true);

    mockDb.collection(rdPlmBomHeaders);
    await db.getCollection('rd_plm_bom_headers')!.model.create({
      bom_key: 'SAP-8800', material: '5016008800', data_source: 'sap_live',
    });
    await db.getCollection('rd_plm_bom_baselines')!.model.create({
      baseline_no: 'BL-MP-8800',
      bom_key: 'SAP-8800',
      material: '5016008800',
      name: 'MP 受控基线',
      stage_tag: 'MP',
    });
    await db.getCollection('rd_plm_release_packages')!.model.create({
      pkg_no: 'PKG-MP-8800',
      supplier_name: '战略供应商A',
      sap_codes_json: ['5016008800'],
      status: 'active',
      expires_at: new Date(Date.now() + 86_400_000 * 30),
      download_count: 1,
      max_downloads: 5,
    });
    await db.getCollection('rd_plm_compliance_certs')!.model.create({
      cert_no: 'CERT-CE-8800',
      cert_type: 'CE',
      material: '5016008800',
      status: 'valid',
    });

    const lockVer = await satisfyGateDeliverablesAndChecklist({
      db,
      projectId: pid,
      nodeKey: 'gate_tr6',
      stage: 'MP',
      materialCode: '5016008800',
      submitterActor: PDT_ACTOR,
      baselineNo: 'BL-MP-8800',
      packageNo: 'PKG-MP-8800',
      certNo: 'CERT-CE-8800',
    });

    const verdict = await evaluateTrGateReadiness(db, pid, 'gate_tr6');
    expect(verdict.canPass).toBe(true);

    // Move to pre_review and reject via independent PMO approver
    let upd = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr6', expectedLockVersion: lockVer, status: 'in_progress' },
      PDT_ACTOR,
    );
    upd = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr6', expectedLockVersion: upd.node.lockVersion, status: 'pre_review' },
      PDT_ACTOR,
    );

    const rejected = await approveTrGate(db, pid, 'gate_tr6', PMO_APPROVER_ACTOR, {
      decision: 'reject',
      expectedLockVersion: upd.node.lockVersion,
      comment: '补充产线首件记录',
    });
    expect(rejected.node.status).toBe('blocked');
    expect(rejected.auditLog.action).toBe('tr_rejected');
  });

  it('accepts node-drawer submitted deliverables with real attachment or markdown while blocking empty, returned, blocked, and MP PLM mismatch cases', async () => {
    const created = await createNativeProject(
      db,
      {
        name: 'CRY-DRAWER-866 立项评审',
        lineName: '光学成像',
        grade: 'A',
        planningProductCode: '5016008660',
      },
      PDT_ACTOR,
    );
    const pid = created.project.workItemId;
    const nodeKey = 'node_1_13';
    const delivModel = db.getCollection('rd_node_deliverables')!.model;
    const checklistModel = db.getCollection('rd_prereview_checklists')!.model;
    await checklistModel.update(
      { verdict: 'pass' },
      { where: { project_work_item_id: pid, node_key: nodeKey } },
    );

    const initial = await evaluateTrGateReadiness(db, pid, nodeKey);
    const requiredDeliverableChecks = initial.checks.filter((c) => c.source === 'deliverable');
    expect(requiredDeliverableChecks.length).toBeGreaterThanOrEqual(2);
    const firstName = requiredDeliverableChecks[0]!.label.replace(/^必交交付件：/, '');
    const secondName = requiredDeliverableChecks[1]!.label.replace(/^必交交付件：/, '');

    // 1. Node drawer uploads real file -> status='submitted', last_verified_status='pending' (not yet AI-verified)
    await delivModel.create({
      project_work_item_id: pid,
      node_key: nodeKey,
      deliverable_name: firstName,
      artifact_kind: 'document',
      artifact_ref_id: `mcp-draft:${firstName}`,
      active_attachment_ids: ['att-charter-001'],
      content_markdown: '',
      status: 'submitted',
      last_verified_status: 'pending',
      is_required: true,
    });
    // 2. Second required deliverable submitted with non-empty markdown and empty last_verified_status
    await delivModel.create({
      project_work_item_id: pid,
      node_key: nodeKey,
      deliverable_name: secondName,
      artifact_kind: 'document',
      artifact_ref_id: `mcp-draft:${secondName}`,
      active_attachment_ids: [],
      content_markdown: '# 立项方案正文\n核心需求与预算已确认。',
      status: 'submitted',
      last_verified_status: '',
      is_required: true,
    });

    const submittedVerdict = await evaluateTrGateReadiness(db, pid, nodeKey);
    expect(
      submittedVerdict.blockers.filter((b) => b.code.startsWith('DELIVERABLE_MISSING_')),
    ).toHaveLength(0);
    expect(
      submittedVerdict.checks
        .filter((c) => c.source === 'deliverable')
        .every((c) => c.status === 'pass'),
    ).toBe(true);
    expect(submittedVerdict.canPass).toBe(true);

    // 3. Returned deliverable (status='returned') MUST still be blocked even with attachment & markdown
    await delivModel.update(
      { status: 'returned', last_verified_status: 'pending' },
      { where: { project_work_item_id: pid, node_key: nodeKey, deliverable_name: firstName } },
    );
    const returnedVerdict = await evaluateTrGateReadiness(db, pid, nodeKey);
    expect(returnedVerdict.canPass).toBe(false);
    expect(
      returnedVerdict.blockers.some(
        (b) => b.label === `必交交付件：${firstName}` && b.code.startsWith('DELIVERABLE_BLOCKED_'),
      ),
    ).toBe(true);

    // 4. Blocked deliverable (last_verified_status='block') MUST still be blocked even if status='submitted'
    await delivModel.update(
      { status: 'submitted', last_verified_status: 'block' },
      { where: { project_work_item_id: pid, node_key: nodeKey, deliverable_name: firstName } },
    );
    const blockedVerdict = await evaluateTrGateReadiness(db, pid, nodeKey);
    expect(blockedVerdict.canPass).toBe(false);
    expect(
      blockedVerdict.blockers.some(
        (b) => b.label === `必交交付件：${firstName}` && b.code.startsWith('DELIVERABLE_BLOCKED_'),
      ),
    ).toBe(true);

    // 5. Empty draft / empty content slot MUST still report DELIVERABLE_MISSING_*
    await delivModel.update(
      {
        status: 'draft',
        last_verified_status: 'pending',
        active_attachment_ids: [],
        content_markdown: '   ',
      },
      { where: { project_work_item_id: pid, node_key: nodeKey, deliverable_name: firstName } },
    );
    const emptyDraftVerdict = await evaluateTrGateReadiness(db, pid, nodeKey);
    expect(emptyDraftVerdict.canPass).toBe(false);
    expect(
      emptyDraftVerdict.blockers.some(
        (b) => b.label === `必交交付件：${firstName}` && b.code.startsWith('DELIVERABLE_MISSING_'),
      ),
    ).toBe(true);

    // 6. MP 6.15 PLM-controlled ebom_baseline still strictly requires artifact_kind='ebom_baseline' and non-block status
    await delivModel.create({
      project_work_item_id: pid,
      node_key: 'node_6_15',
      deliverable_name: 'BOM清单',
      artifact_kind: 'document',
      artifact_ref_id: 'mcp-draft:BOM清单',
      active_attachment_ids: ['att-fake-bom'],
      content_markdown: '# 普通文档假冒 BOM',
      status: 'submitted',
      last_verified_status: 'pending',
      is_required: true,
    });
    const mpMismatch = await evaluateTrGateReadiness(db, pid, 'node_6_15');
    expect(
      mpMismatch.blockers.some(
        (b) => b.label === '必交交付件：BOM清单' && b.code.startsWith('DELIVERABLE_KIND_MISMATCH_'),
      ),
    ).toBe(true);
  });
});
