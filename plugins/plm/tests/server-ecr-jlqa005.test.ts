import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import rdPlmEcrsCollection from '../src/server/collections/rd_plm_ecrs';
import {
  createEcr, dispatchEcrNotification, listEcrs, previewEcrNotification, signoffEcrReviewNode, transitionEcr,
} from '../src/server/plm/ecr-service';
import {
  createEcrMockDb, ACTOR_INIT, ACTOR_DQE, ACTOR_PM, ACTOR_PJM, ACTOR_OTHER,
} from './ecr-fixture';

describe('JL-QA-005 V1.5 Design Change Review (ECR) Backend', () => {
  const draftInput = { title: '代申请测试', targetMaterials: ['DEMO'], submitImmediately: false };

  it('defaults omitted and blank names to the authenticated actor on create and update', async () => {
    const db = createEcrMockDb();
    for (const applicantName of [undefined, '  ']) {
      const created = await createEcr(db, { ...draftInput, applicantName }, ACTOR_INIT);
      expect(created.applicant).toBe(ACTOR_INIT.name);
      const delegated = await createEcr(db, { ...draftInput, applicantName: '代办测试员' }, ACTOR_INIT);
      const { ecr } = await transitionEcr(db, {
        ecrNo: delegated.ecrNo, action: 'update_applicant', expectedApplicant: delegated.applicant, applicantName,
      }, ACTOR_INIT);
      expect(ecr.applicant).toBe(ACTOR_INIT.name);
    }
  });

  it('persists the form name independently of the initiator and audits both in the same transaction', async () => {
    const db = createEcrMockDb();
    const model = db.getCollection('rd_plm_ecrs').model;
    const insert = vi.spyOn(model, 'create');
    const update = vi.spyOn(model, 'update');
    const audit = vi.spyOn(db.getCollection('rd_workbox_audit_logs').model, 'create');
    const draft = await createEcr(db, {
      ...draftInput, applicantName: '  申请甲  ',
      reviewNodes: [{ role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId }],
    }, ACTOR_INIT);
    const ecrNo = draft.ecrNo;
    expect(draft).toMatchObject({ applicant: '申请甲', applicantUserId: ACTOR_INIT.userId });
    const creation = insert.mock.calls[0]![1] as { transaction: unknown };
    expect(creation.transaction).toBeTruthy();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      actor_user_id: ACTOR_INIT.userId, actor_name: ACTOR_INIT.name,
      detail_json: { ecrNo, action: 'create', applicantName: '申请甲' },
    }), creation);
    const change = { ecrNo, action: 'update_applicant', expectedApplicant: draft.applicant, applicantName: '申请乙' };
    await expect(transitionEcr(db, change, ACTOR_OTHER)).rejects.toMatchObject({ code: 'ECR_EDIT_FORBIDDEN' });
    const saved = await transitionEcr(db, change, ACTOR_INIT);
    expect(saved.ecr).toMatchObject({ status: 'draft', applicant: '申请乙', applicantUserId: ACTOR_INIT.userId });
    const edit = update.mock.calls[0]![1] as { transaction: unknown };
    expect(edit.transaction).toBeTruthy();
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({
      actor_user_id: ACTOR_INIT.userId, actor_name: ACTOR_INIT.name,
      detail_json: { ecrNo, action: 'update_applicant', applicantName: '申请乙' },
    }), { transaction: edit.transaction });
    await expect(transitionEcr(db, change, ACTOR_INIT)).rejects.toMatchObject({ code: 'ECR_EDIT_CONFLICT' });
    const submitted = await transitionEcr(db, { ecrNo, action: 'submit_review' }, ACTOR_INIT);
    expect(submitted.ecr.applicant).toBe('申请乙');
    expect((await listEcrs(db, { q: '申请乙' })).items[0]?.applicant).toBe('申请乙');
    await expect(transitionEcr(db, change, ACTOR_INIT)).rejects.toMatchObject({ code: 'INVALID_ECR_TRANSITION' });
    expect(audit).toHaveBeenCalledTimes(3);
  });

  it('rejects contact details, personal identifiers and forged initiators before writing', async () => {
    const db = createEcrMockDb();
    const draft = await createEcr(db, draftInput, ACTOR_INIT);
    for (const applicantName of ['demo@example.com', '138' + '0'.repeat(8), 'ou_' + 'a'.repeat(12), '7'.repeat(19)]) {
      await expect(createEcr(db, { ...draftInput, applicantName }, ACTOR_INIT))
        .rejects.toMatchObject({ code: 'INVALID_ECR_APPLICANT' });
      await expect(transitionEcr(db, {
        ecrNo: draft.ecrNo, action: 'update_applicant', expectedApplicant: draft.applicant, applicantName,
      }, ACTOR_INIT)).rejects.toMatchObject({ code: 'INVALID_ECR_APPLICANT' });
    }
    await expect(createEcr(db, draftInput, { ...ACTOR_INIT, name: 'demo@example.com' }))
      .rejects.toMatchObject({ code: 'INVALID_ECR_APPLICANT' });
    await expect(createEcr(db, { ...draftInput, applicantUserId: 'other' }, ACTOR_INIT))
      .rejects.toMatchObject({ code: 'INVALID_ECR_INPUT' });
    expect(db.tables.get('rd_plm_ecrs')).toHaveLength(1);
    expect(db.tables.get('rd_plm_ecrs')[0].applicant).toBe(ACTOR_INIT.name);
    expect(db.tables.get('rd_workbox_audit_logs')).toHaveLength(1);
  });

  it('ensures zero 23502 on old DB upgrade: all new fields allowNull: true with interface & uiSchema.title', async () => {
    const newFieldNames = [
      'apply_date',
      'project_name',
      'product_model',
      'before_change_desc',
      'after_change_plan',
      'rohs_compliant',
      'rd_test_result',
      'qa_test_result',
      'pilot_run_qty',
      'inventory_plan_json',
      'involves_certification',
      'notify_departments_json',
      'notify_status',
      'original_ecr_no',
      'external_table_key',
      'external_record_id',
      'is_historical_import',
      'review_nodes_json',
      'notified_at',
      'notified_by',
      'notify_payload_json',
      'submitted_by_user_id',
    ];

    const fieldsByName = new Map(
      ((rdPlmEcrsCollection as any).fields as Array<Record<string, any>>).map((f) => [f.name, f]),
    );

    for (const name of newFieldNames) {
      const def = fieldsByName.get(name);
      expect(def, `field ${name} must exist`).toBeDefined();
      expect(def!.allowNull, `field ${name} must have allowNull: true`).toBe(true);
      expect(typeof def!.interface).toBe('string');
      expect(def!.interface.length).toBeGreaterThan(0);
      expect(typeof def!.uiSchema?.title).toBe('string');
      expect(def!.uiSchema.title.length).toBeGreaterThan(0);
    }

    // Legacy row without any new columns should hydrate cleanly
    const db = createEcrMockDb();
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2025-001',
      title: '老库存量变更单',
      reason_type: '品质整改',
      target_materials_json: ['5016000010'],
      status: 'evaluating',
      applicant: '张工',
    });
    const list = await listEcrs(db);
    expect(list.total).toBe(1);
    expect(list.items[0]!.ecrNo).toBe('ECR-2025-001');
    expect(list.items[0]!.notifyStatus).toBe('unnotified');
    expect(list.items[0]!.isHistoricalImport).toBe(false);
    expect(list.items[0]!.reviewNodes).toEqual([]);
  });

  it('hard-blocks creating or submitting JL-QA-005 V1.5 without a DQE reviewer (422 DQE_REVIEWER_REQUIRED)', async () => {
    const db = createEcrMockDb();

    await expect(
      createEcr(
        db,
        {
          formMode: 'jl_qa_005',
          title: '缺少 DQE 会签节点的变更单',
          targetMaterials: '5016000010, 5016000011',
          reviewNodes: [{ role: 'rd_lead', assigneeName: '陈研发' }],
          submitImmediately: true,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'DQE_REVIEWER_REQUIRED' });

    // Saving draft without DQE is allowed, but submit_review must still hard-block!
    const draft = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '草稿态未指定 DQE',
        targetMaterials: '5016000010',
        reviewNodes: [{ role: 'rd_lead', assigneeName: '陈研发' }],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    expect(draft.status).toBe('draft');

    await expect(
      transitionEcr(db, { ecrNo: draft.ecrNo, action: 'submit_review' }, ACTOR_INIT),
    ).rejects.toMatchObject({ status: 422, code: 'DQE_REVIEWER_REQUIRED' });
  });

  it('auto-enforces DQE + Product Manager + Project Manager when involvesCertification is true and blocks unassigned placeholders', async () => {
    const db = createEcrMockDb();

    // 1. Submitting immediately without Product Manager / Project Manager must be hard-blocked (422 CERT_REVIEWER_REQUIRED)
    await expect(
      createEcr(
        db,
        {
          formMode: 'jl_qa_005',
          title: '防爆外壳改型涉及认证变更（缺少产品/项目经理）',
          productModel: 'SW-EX-300',
          targetMaterials: '5016000010,5016000020',
          involvesCertification: true,
          reviewNodes: [
            { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
          ],
          submitImmediately: true,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'CERT_REVIEWER_REQUIRED' });

    // 2. Placeholder names ("待指派...") must also be rejected on submission
    await expect(
      createEcr(
        db,
        {
          formMode: 'jl_qa_005',
          title: '防爆外壳改型涉及认证变更（待指派占位符）',
          targetMaterials: '5016000010',
          involvesCertification: true,
          reviewNodes: [
            { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
            { role: 'product_manager', assigneeName: '待指派产品经理' },
            { role: 'project_manager', assigneeName: '待指派项目经理' },
          ],
          submitImmediately: true,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'CERT_REVIEWER_REQUIRED' });

    // 3. Draft mode auto-populates locked mandatory roles, and submit_review still blocks until real assignees are set
    const certDraft = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '防爆外壳改型涉及认证变更（草稿）',
        productModel: 'SW-EX-300',
        targetMaterials: '5016000010,5016000020',
        involvesCertification: true,
        reviewNodes: [
          { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    expect(certDraft.status).toBe('draft');
    const draftRoles = (certDraft.reviewNodes ?? []).map((n) => n.role);
    expect(draftRoles).toContain('dqe');
    expect(draftRoles).toContain('product_manager');
    expect(draftRoles).toContain('project_manager');

    await expect(
      transitionEcr(db, { ecrNo: certDraft.ecrNo, action: 'submit_review' }, ACTOR_INIT),
    ).rejects.toMatchObject({ status: 422, code: 'CERT_REVIEWER_REQUIRED' });

    // 4. Providing real assignees for all three mandatory certification roles succeeds
    const created = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '防爆外壳改型涉及认证变更',
        productModel: 'SW-EX-300',
        targetMaterials: '5016000010,5016000020',
        involvesCertification: true,
        rohsCompliant: true,
        pilotRunQty: 20,
        inventoryPlan: {
          currentStock: 120,
          inTransitPo: 50,
          supplierWip: 30,
          disposition: '自然消耗后按批次切换',
        },
        reviewNodes: [
          { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
          { role: 'product_manager', assigneeName: ACTOR_PM.name, assigneeUserId: ACTOR_PM.userId },
          { role: 'project_manager', assigneeName: ACTOR_PJM.name, assigneeUserId: ACTOR_PJM.userId },
        ],
        submitImmediately: true,
      },
      ACTOR_INIT,
    );

    expect(created.status).toBe('in_review');
    expect(created.ecrNo).toMatch(/^ECR-\d{4}-\d{4}$/);
    expect(created.targetMaterials).toEqual(['5016000010', '5016000020']);
    expect(created.involvesCertification).toBe(true);

    const roles = (created.reviewNodes ?? []).map((n) => n.role);
    expect(roles).toContain('dqe');
    expect(roles).toContain('product_manager');
    expect(roles).toContain('project_manager');
    for (const node of created.reviewNodes ?? []) {
      expect(node.required).toBe(true);
      expect(node.lockedReason).toBeTruthy();
    }

    // 5. Defense-in-depth: even if a legacy DB row contains an unassigned/placeholder node, nobody can sign it off
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-9901',
      title: '遗留待指派节点测试单',
      reason_type: '品质整改',
      target_materials_json: ['5016000010'],
      status: 'in_review',
      applicant: ACTOR_INIT.name,
      is_historical_import: false,
      review_nodes_json: [
        {
          nodeId: 'n_placeholder',
          role: 'product_manager',
          roleLabel: '产品经理',
          assigneeName: '待指派产品经理',
          assigneeUserId: null,
          required: true,
          lockedReason: '涉及认证变更强制加签',
          status: 'pending',
          comment: null,
          signedAt: null,
          signedBy: null,
          signedByUserId: null,
        },
      ],
    });
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: 'ECR-2026-9901', nodeId: 'n_placeholder', decision: 'approved', comment: '越权代签' },
        ACTOR_OTHER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'REVIEW_NODE_UNASSIGNED' });
  });

  it('runs full state machine: draft -> in_review -> electronic signoff -> approved_pending_notify -> notified_archived, and supports rejection', async () => {
    const db = createEcrMockDb();

    // 1. Create as draft then submit_review
    const draft = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '主控板电源芯片二供替代',
        projectName: '声学平台二代',
        productModel: 'SW-A200',
        beforeChangeDesc: '原电源芯片交期 16 周',
        afterChangePlan: '导入 pin-to-pin 兼容二供',
        targetMaterials: ['5021000088'],
        rohsCompliant: true,
        rdTestResult: '纹波与温升测试全部通过',
        qaTestResult: '高低温循环 72h 通过',
        pilotRunQty: 15,
        involvesCertification: true,
        notifyDepartments: ['研发部', '质量部 (DQE/SQE)', '供应链/采购部'],
        reviewNodes: [
          { nodeId: 'n_dqe', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
          { nodeId: 'n_pm', role: 'product_manager', assigneeName: ACTOR_PM.name, assigneeUserId: ACTOR_PM.userId },
          { nodeId: 'n_pjm', role: 'project_manager', assigneeName: ACTOR_PJM.name, assigneeUserId: ACTOR_PJM.userId },
        ],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    expect(draft.status).toBe('draft');

    const submitted = await transitionEcr(
      db,
      { ecrNo: draft.ecrNo, action: 'submit_review' },
      ACTOR_INIT,
    );
    expect(submitted.ecr.status).toBe('in_review');

    // 1b. Generic approve action MUST NOT bypass required review nodes while in_review
    await expect(
      transitionEcr(db, { ecrNo: draft.ecrNo, action: 'approve', evalNote: '尝试跳过会签' }, ACTOR_DQE),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_ECR_TRANSITION' });

    // 2. Unauthorized user cannot sign someone else's node (403 SIGNOFF_FORBIDDEN)
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: draft.ecrNo, nodeId: 'n_dqe', decision: 'approved', comment: '尝试代签' },
        ACTOR_OTHER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SIGNOFF_FORBIDDEN' });

    // 3. Assigned reviewers sign off electronically with timestamps
    const s1 = await signoffEcrReviewNode(
      db,
      { ecrNo: draft.ecrNo, nodeId: 'n_dqe', decision: 'approved', comment: 'DQE 复核通过' },
      ACTOR_DQE,
    );
    expect(s1.ecr.status).toBe('in_review');
    expect(s1.signedNode.signedAt).toBeTruthy();
    expect(s1.allRequiredApproved).toBe(false);

    const s2 = await signoffEcrReviewNode(
      db,
      { ecrNo: draft.ecrNo, nodeId: 'n_pm', decision: 'approved', comment: '产品经理同意' },
      ACTOR_PM,
    );
    expect(s2.ecr.status).toBe('in_review');

    const s3 = await signoffEcrReviewNode(
      db,
      { ecrNo: draft.ecrNo, nodeId: 'n_pjm', decision: 'approved', comment: '项目经理同意' },
      ACTOR_PJM,
    );
    expect(s3.allRequiredApproved).toBe(true);
    expect(s3.ecr.status).toBe('approved_pending_notify');

    // 4. Preview notification: default safety switch OFF, Zero-PII mappings, direct deep link
    const preview = await previewEcrNotification(db, draft.ecrNo, { env: {} });
    expect(preview.autoNotifyEnabled).toBe(false);
    expect(preview.deepLink).toContain(draft.ecrNo);
    expect(preview.departmentMappings.length).toBe(3);
    expect(JSON.stringify(preview)).not.toContain('@');

    // 5. Dry-run and mark_notified archive without external send
    const dry = await dispatchEcrNotification(
      db,
      { ecrNo: draft.ecrNo, mode: 'dry_run' },
      ACTOR_INIT,
      { env: {} },
    );
    expect(dry.externalSent).toBe(false);
    expect(dry.blockedBySafetySwitch).toBe(true);
    expect(dry.ecr.status).toBe('approved_pending_notify');

    const archived = await dispatchEcrNotification(
      db,
      { ecrNo: draft.ecrNo, mode: 'mark_notified', note: '已同步各部门' },
      ACTOR_INIT,
      { env: {} },
    );
    expect(archived.externalSent).toBe(false);
    expect(archived.ecr.status).toBe('notified_archived');
    expect(archived.ecr.notifyStatus).toBe('notified');

    // 6. Rejection path: any node rejecting transitions ECR to rejected immediately
    const rejCase = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '将被 DQE 驳回的方案',
        targetMaterials: ['5021000099'],
        reviewNodes: [
          { nodeId: 'r_dqe', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
          { nodeId: 'r_rd', role: 'rd_lead', assigneeName: ACTOR_PM.name, assigneeUserId: ACTOR_PM.userId },
        ],
        submitImmediately: true,
      },
      ACTOR_INIT,
    );
    const rejRes = await signoffEcrReviewNode(
      db,
      { ecrNo: rejCase.ecrNo, nodeId: 'r_dqe', decision: 'rejected', comment: '可靠性验证不足，不予变更' },
      ACTOR_DQE,
    );
    expect(rejRes.ecr.status).toBe('rejected');
  });
});
