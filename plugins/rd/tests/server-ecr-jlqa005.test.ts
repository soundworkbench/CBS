import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { ensureOrgDirectory, searchOrgDirectory, syncOrgDirectory } from '../src/server/plm/org-directory';
import rdPlmEcrsCollection from '../src/server/collections/rd_plm_ecrs';
import {
  createEcr,
  dispatchEcrNotification,
  importHistoricalEcrs,
  listEcrs,
  previewEcrNotification,
  signoffEcrReviewNode,
  transitionEcr,
  updateEcr,
} from '../src/server/plm/ecr-service';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createEcrMockDb() {
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    return {
      async findAll() {
        return [...getRows()];
      },
      async findOne(opts?: { where?: Record<string, any> }) {
        return getRows().find((r) => matchesWhere(r, opts?.where)) ?? null;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...values };
        getRows().push(row);
        return row;
      },
      async update(values: Record<string, any>, opts?: { where?: Record<string, any> }) {
        let count = 0;
        for (const r of getRows()) {
          if (matchesWhere(r, opts?.where)) {
            Object.assign(r, values, { updatedAt: new Date() });
            count++;
          }
        }
        return [count];
      },
    };
  }

  tables.set('users', [ACTOR_INIT, ACTOR_DQE, ACTOR_PM, ACTOR_PJM, ACTOR_OTHER, ACTOR_ADMIN]
    .map(actor => ({ id: actor.userId, nickname: actor.name })));
  const collections = new Map<string, any>();
  for (const name of [
    'users',
    'rd_workbox_audit_logs',
    'rd_plm_ecrs',
    'rd_workbox_audit_logs',
    'rd_plm_ecns',
    'rd_plm_parts',
    'rd_plm_bom_headers',
    'rd_plm_bom_rows',
    'rd_plm_compliance_certs',
    'rd_plm_quality_issues',
  ]) {
    collections.set(name, { model: makeModel(name) });
  }

  return {
    getCollection: (name: string) => collections.get(name),
    sequelize: {
      transaction: async <T>(fn: (tx: any) => Promise<T>) => fn({ LOCK: { UPDATE: 'UPDATE' } }),
    },
    tables,
  } as any;
}

const ACTOR_INIT = { userId: 'u_init', name: '张工' };
const ACTOR_DQE = { userId: 'u_dqe', name: '李质量' };
const ACTOR_PM = { userId: 'u_pm', name: '王产品' };
const ACTOR_PJM = { userId: 'u_pjm', name: '赵项目' };
const ACTOR_OTHER = { userId: 'u_other', name: '路人甲' };
const ACTOR_ADMIN = { userId: 'u_admin', name: '管理员' };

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

    // 2. Unauthorized user cannot sign someone else's node (403 REVIEW_NODE_FORBIDDEN)
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: draft.ecrNo, nodeId: 'n_dqe', decision: 'approved', comment: '尝试代签' },
        ACTOR_OTHER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'REVIEW_NODE_FORBIDDEN' });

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

  it('archives 92 records with 91 numbers and skips every unchanged row on reverse replay', async () => {
    const db = createEcrMockDb();
    const departments = ['质量工程', '采购计划', '生产中心', '销售', '声像噪声产品线', '数采产品线', '电声产品线'];
    const records = Array.from({ length: 92 }, (_, i) => ({
      externalTableKey: 'table-a',
      externalRecordId: 'row-' + i,
      ecrNo: String(26000001 + (i % 91)),
      title: '历史变更概要 ' + i,
      beforeChangeDesc: '型号 DEMO-' + i + ' 的原方案',
      afterChangePlan: '修订说明 ' + i,
      notifyDepartments: departments,
    }));
    const first = await importHistoricalEcrs(db, { records }, ACTOR_INIT, Date.UTC(2026, 0, 1));
    expect(first).toMatchObject({ created: 92, updated: 0, skipped: 0, externalNotificationsSent: 0 });
    expect(new Set(first.items.map(e => e.ecrNo)).size).toBe(92);
    expect(new Set(first.items.map(e => e.originalEcrNo)).size).toBe(91);
    expect(first.items.every(e => e.isHistoricalImport && e.status === 'notified_archived' &&
      e.notifyStatus === 'notified' && !e.reviewNodes?.length && e.productModel === null)).toBe(true);
    const pair = await listEcrs(db, { q: records[0].ecrNo }, {});
    expect(pair.autoNotifyEnabled).toBe(false);
    expect(pair.total).toBe(2);
    expect(pair.items.map(e => e.title)).toEqual([records[0].title, records[91].title]);
    expect((await listEcrs(db, { q: 'demo-91' })).items).toEqual([pair.items[1]]);

    const update = vi.spyOn(db.getCollection('rd_plm_ecrs').model, 'update');
    const replay = await importHistoricalEcrs(db, { records: [...records].reverse() }, ACTOR_OTHER, Date.UTC(2026, 4, 3));
    expect(replay).toMatchObject({ created: 0, updated: 0, skipped: 92, externalNotificationsSent: 0 });
    expect(update).not.toHaveBeenCalled();
    expect(replay.items).toEqual([...first.items].reverse());
    expect((await listEcrs(db)).total).toBe(92);

    const env = { RD_ECN_AUTO_NOTIFY_ENABLED: 'true' };
    for (const ecr of pair.items) {
      for (const mode of ['dry_run', 'mark_notified']) {
        const result = await dispatchEcrNotification(db, { ecrNo: ecr.ecrNo, mode }, ACTOR_INIT, { env });
        expect(result).toMatchObject({ autoNotifyEnabled: true, externalSent: false, blockedBySafetySwitch: true });
        expect(result.preview.departmentMappings.map(d => d.department)).toEqual(departments);
        expect(result.preview.departmentMappings.every(d => d.deliveryMode === 'live_disabled')).toBe(true);
        expect(result.preview.feishuCard.title).toContain(ecr.title);
        expect(result.preview.deepLink).toContain(ecr.ecrNo);
      }
    }
    expect(update).not.toHaveBeenCalled();
  });

  it('isolates identical record IDs across tables and only updates the matching source', async () => {
    const db = createEcrMockDb();
    const record = { externalRecordId: 'same', ecrNo: '26001234', title: '来源一' };
    const importFrom = (externalTableKey: string, title: string) =>
      importHistoricalEcrs(db, { externalTableKey, records: [{ ...record, title }] }, ACTOR_INIT);
    const a = await importFrom('table-a', '来源一');
    const b = await importFrom('table-b', '来源二');
    expect(a.created).toBe(1);
    expect(b.created).toBe(1);
    expect(b.items[0].ecrNo).not.toBe(a.items[0].ecrNo);
    const change = await importFrom('table-b', '修订二');
    expect(change).toMatchObject({ created: 0, updated: 1, items: [{ id: b.items[0].id, title: '修订二' }] });
    expect((await importFrom('table-a', '来源一')).items).toEqual(a.items);
    expect((await importFrom('table-b', '修订二')).skipped).toBe(1);
    expect((await listEcrs(db)).total).toBe(2);
  });

  it('upgrades populated PostgreSQL columns and imports duplicates under both unique indexes', async () => {
    const pg = new PGlite();
    try {
      const schema = rdPlmEcrsCollection as any;
      const index = schema.indexes.find((i: any) => i.unique && i.fields.join(',') === 'external_table_key,external_record_id');
      expect(index).toBeDefined();
      await pg.exec(`
        CREATE TABLE rd_plm_ecrs (id serial PRIMARY KEY, ecr_no text UNIQUE NOT NULL, external_record_id text, payload jsonb);
        INSERT INTO rd_plm_ecrs (ecr_no) VALUES ('OLD-1'), ('OLD-2');
        ALTER TABLE rd_plm_ecrs ADD COLUMN external_table_key text, ADD COLUMN original_ecr_no text;
        CREATE UNIQUE INDEX source_key ON rd_plm_ecrs (${index.fields.join(',')});
      `);
      const model = {
        findAll: async ({ transaction }: any) => (await transaction.query(
          'SELECT id, ecr_no, payload FROM rd_plm_ecrs ORDER BY id',
        )).rows.map(({ id, ecr_no, payload }: any) => ({ id, ecr_no, ...payload })),
        create: async (row: any, { transaction }: any) => {
          const result = await transaction.query(
            `INSERT INTO rd_plm_ecrs (ecr_no, external_table_key, external_record_id, original_ecr_no, payload)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [row.ecr_no, row.external_table_key, row.external_record_id, row.original_ecr_no, JSON.stringify(row)],
          );
          return { ...row, id: result.rows[0].id };
        },
      };
      const db = {
        getCollection: () => ({ model }),
        sequelize: {
          getDialect: () => 'postgres',
          transaction: pg.transaction.bind(pg),
          query: (sql: string, { transaction }: any) => transaction.query(sql),
        },
      } as any;
      const records = ['one', 'two'].map(id => ({
        externalTableKey: 'sample', externalRecordId: id, ecrNo: '26000001', title: '变更 ' + id,
      }));
      expect((await importHistoricalEcrs(db, { records }, ACTOR_INIT)).created).toBe(2);
      expect((await importHistoricalEcrs(db, { records }, ACTOR_INIT)).skipped).toBe(2);
      expect((await pg.query('SELECT ecr_no, original_ecr_no FROM rd_plm_ecrs ORDER BY id')).rows).toEqual([
        { ecr_no: 'OLD-1', original_ecr_no: null },
        { ecr_no: 'OLD-2', original_ecr_no: null },
        { ecr_no: '26000001', original_ecr_no: '26000001' },
        { ecr_no: '26000001-H2', original_ecr_no: '26000001' },
      ]);
    } finally {
      await pg.close();
    }
  });

  it('imports 2026 historical ECRs idempotently, marks isHistoricalImport=true, skips review todo, and sends zero external notifications', async () => {
    const db = createEcrMockDb();
    const payload = {
      records: [
        {
          externalRecordId: 'HIST-2026-0001',
          ecrNo: 'ECR-2026-0001',
          title: '2026 历史归档变更单 A',
          applicant: '历史工程师',
          applyDate: '2026-01-15',
          productModel: 'SW-100',
          targetMaterials: '5010000001, 5010000002',
          rohsCompliant: true,
        },
      ],
    };

    const first = await importHistoricalEcrs(db, payload, ACTOR_INIT);
    expect(first.created).toBe(1);
    expect(first.updated).toBe(0);
    expect(first.externalNotificationsSent).toBe(0);
    expect(first.items[0]!.isHistoricalImport).toBe(true);
    expect(first.items[0]!.status).toBe('notified_archived');
    expect(first.items[0]!.notifyStatus).toBe('notified');

    // Re-importing same externalRecordId must upsert idempotently without duplicating rows
    const second = await importHistoricalEcrs(
      db,
      {
        records: [
          {
            ...payload.records[0]!,
            title: '2026 历史归档变更单 A（幂等更新）',
          },
        ],
      },
      ACTOR_INIT,
    );
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    expect(second.externalNotificationsSent).toBe(0);

    const all = await listEcrs(db);
    expect(all.total).toBe(1);
    expect(all.items[0]!.title).toBe('2026 历史归档变更单 A（幂等更新）');

    // Historical imports cannot be signed off
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: 'ECR-2026-0001', nodeId: 'any', decision: 'approved' },
        ACTOR_DQE,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'HISTORICAL_IMPORT_READONLY' });

    // Importing a new external record with the same ecrNo as a live in_review ECR MUST be rejected (409) and leave live ECR intact
    const liveEcr = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '在审现网变更单（禁止被历史导入覆盖）',
        targetMaterials: ['5021000088'],
        reviewNodes: [
          { nodeId: 'live_dqe', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: true,
      },
      ACTOR_INIT,
    );
    expect(liveEcr.status).toBe('in_review');

    await expect(
      importHistoricalEcrs(
        db,
        {
          records: [
            {
              externalRecordId: 'HIST-2026-COLLISION',
              ecrNo: liveEcr.ecrNo,
              title: '恶意撞号历史记录',
              targetMaterials: '5010000099',
            },
          ],
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'HISTORICAL_IMPORT_CONFLICT' });

    const afterCollision = (await listEcrs(db)).items.find((item) => item.ecrNo === liveEcr.ecrNo);
    expect(afterCollision).toBeDefined();
    expect(afterCollision!.status).toBe('in_review');
    expect(afterCollision!.isHistoricalImport).toBe(false);
    expect(afterCollision!.reviewNodes?.length).toBe(1);
    expect(afterCollision!.reviewNodes?.[0]?.nodeId).toBe('live_dqe');
  });

  it('blocks name-only impersonation, unbound review nodes, and applicant self-signoff (SoD)', async () => {
    const db = createEcrMockDb();

    // 1. Submitting a review node with name only (missing assigneeUserId) must be hard-blocked (422)
    await expect(
      createEcr(
        db,
        {
          formMode: 'jl_qa_005',
          title: '未绑定用户 ID 的会签单',
          targetMaterials: ['5021000088'],
          reviewNodes: [{ role: 'dqe', assigneeName: ACTOR_DQE.name }],
          submitImmediately: true,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'REVIEW_NODE_USER_ID_REQUIRED' });

    // 2. Applicant assigning themselves as DQE must be hard-blocked (403 SOD_VIOLATION)
    await expect(
      createEcr(
        db,
        {
          formMode: 'jl_qa_005',
          title: '申请人自填 DQE 尝试自批',
          targetMaterials: ['5021000088'],
          reviewNodes: [{ role: 'dqe', assigneeName: ACTOR_INIT.name, assigneeUserId: ACTOR_INIT.userId }],
          submitImmediately: true,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });

    // 3. Same-name different-account user cannot impersonate bound DQE (403 REVIEW_NODE_FORBIDDEN)
    const boundEcr = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '同名不同账号防代签测试',
        targetMaterials: ['5021000088'],
        reviewNodes: [
          { nodeId: 'n_dqe_bound', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: true,
      },
      ACTOR_INIT,
    );
    const sameNameImpostor = { userId: 'u_dqe_impostor', name: ACTOR_DQE.name };
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: boundEcr.ecrNo, nodeId: 'n_dqe_bound', decision: 'approved', comment: '同名代签' },
        sameNameImpostor,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'REVIEW_NODE_FORBIDDEN' });

    // 4. Legacy DB row with assigneeUserId=null cannot be signed off by name match (403 REVIEW_NODE_UNBOUND_USER)
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-9902',
      title: '未绑定 ID 的遗留会签单',
      reason_type: '品质整改',
      target_materials_json: ['5016000010'],
      status: 'in_review',
      applicant: ACTOR_INIT.name,
      applicant_user_id: ACTOR_INIT.userId,
      is_historical_import: false,
      review_nodes_json: [
        {
          nodeId: 'n_unbound',
          role: 'dqe',
          roleLabel: '质量人员 (DQE)',
          assigneeName: ACTOR_DQE.name,
          assigneeUserId: null,
          required: true,
          status: 'pending',
        },
      ],
    });
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: 'ECR-2026-9902', nodeId: 'n_unbound', decision: 'approved', comment: '凭姓名代签' },
        ACTOR_DQE,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'REVIEW_NODE_UNBOUND_USER' });

    // 5. Defense-in-depth: even if DB row has applicant assigned to a node, applicant self-signoff is blocked (403 SOD_VIOLATION)
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-9903',
      title: '申请人自签防线测试',
      reason_type: '品质整改',
      target_materials_json: ['5016000010'],
      status: 'in_review',
      applicant: ACTOR_INIT.name,
      applicant_user_id: ACTOR_INIT.userId,
      is_historical_import: false,
      review_nodes_json: [
        {
          nodeId: 'n_self',
          role: 'dqe',
          roleLabel: '质量人员 (DQE)',
          assigneeName: ACTOR_INIT.name,
          assigneeUserId: ACTOR_INIT.userId,
          required: true,
          status: 'pending',
        },
      ],
    });
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: 'ECR-2026-9903', nodeId: 'n_self', decision: 'approved', comment: '自签自批' },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });
  });

  it('blocks non-owner draft submission (403 ECR_EDIT_FORBIDDEN / ECR_DRAFT_FORBIDDEN) and submitter self-approval SoD (403 SOD_VIOLATION)', async () => {
    const db = createEcrMockDb();
    const draft = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '他人草稿防越权提交与提交人自审拦截',
        targetMaterials: ['5021000088'],
        reviewNodes: [
          { nodeId: 'n_dqe_sod', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    expect(draft.submittedByUserId).toBeNull();

    // 1. Ordinary member B cannot submit draft created by A via transitionEcr OR updateEcr
    await expect(
      transitionEcr(db, { ecrNo: draft.ecrNo, action: 'submit_review' }, ACTOR_OTHER),
    ).rejects.toMatchObject({ status: 403, code: 'ECR_EDIT_FORBIDDEN' });
    await expect(
      transitionEcr(db, { ecrNo: draft.ecrNo, action: 'submit' }, ACTOR_OTHER),
    ).rejects.toMatchObject({ status: 403, code: 'ECR_EDIT_FORBIDDEN' });
    await expect(
      updateEcr(
        db,
        {
          ecrNo: draft.ecrNo,
          formMode: 'jl_qa_005',
          title: '非创建者尝试经由 updateEcr 直接提交他人草稿',
          targetMaterials: ['5021000088'],
          reviewNodes: [
            { nodeId: 'n_dqe_sod', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
          ],
          submitImmediately: true,
        },
        ACTOR_OTHER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ECR_DRAFT_FORBIDDEN' });

    // 2. Admin/PMO cannot submit a draft while assigning themselves as a reviewer (SoD at assignment, both transitionEcr & updateEcr)
    await expect(
      transitionEcr(
        db,
        {
          ecrNo: draft.ecrNo,
          action: 'submit_review',
          reviewNodes: [
            { nodeId: 'n_dqe_self', role: 'dqe', assigneeName: ACTOR_ADMIN.name, assigneeUserId: ACTOR_ADMIN.userId },
          ],
        },
        ACTOR_ADMIN,
        { isAdminOrPmo: true },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });
    await expect(
      updateEcr(
        db,
        {
          ecrNo: draft.ecrNo,
          formMode: 'jl_qa_005',
          title: draft.title,
          targetMaterials: ['5021000088'],
          reviewNodes: [
            { nodeId: 'n_dqe_self', role: 'dqe', assigneeName: ACTOR_ADMIN.name, assigneeUserId: ACTOR_ADMIN.userId },
          ],
          submitImmediately: true,
        },
        ACTOR_ADMIN,
        { isAdminOrPmo: true },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });

    // 3. Admin/PMO submits A's draft on behalf with independent DQE C -> records submittedByUserId
    const delegated = await transitionEcr(
      db,
      { ecrNo: draft.ecrNo, action: 'submit_review' },
      ACTOR_ADMIN,
      { isAdminOrPmo: true },
    );
    expect(delegated.ecr.status).toBe('in_review');
    expect(delegated.ecr.applicantUserId).toBe(ACTOR_INIT.userId);
    expect(delegated.ecr.submittedByUserId).toBe(ACTOR_ADMIN.userId);

    // 4. Actual submitter (even with isAdmin: true) MUST NOT sign off the submitted ECR (403 SOD_VIOLATION)
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: draft.ecrNo, nodeId: 'n_dqe_sod', decision: 'approved', comment: '提交人越权自审' },
        ACTOR_ADMIN,
        { isAdmin: true },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });

    // 5. Original creator A also remains blocked from signing off
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: draft.ecrNo, nodeId: 'n_dqe_sod', decision: 'approved', comment: '原创建人自审' },
        ACTOR_INIT,
        { isAdmin: true },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });

    // 6. Independent reviewer C can sign off normally
    const signed = await signoffEcrReviewNode(
      db,
      { ecrNo: draft.ecrNo, nodeId: 'n_dqe_sod', decision: 'approved', comment: '独立 DQE 复核通过' },
      ACTOR_DQE,
    );
    expect(signed.ecr.status).toBe('approved_pending_notify');

    // 7. Legacy submit -> approve path also blocks actual submitter self-approval
    const legacyDraft = await createEcr(
      db,
      { title: '传统评估草稿代提交 SoD', targetMaterials: ['5021000088'], submitImmediately: false },
      ACTOR_INIT,
    );
    const legacySubmitted = await transitionEcr(
      db,
      { ecrNo: legacyDraft.ecrNo, action: 'submit' },
      ACTOR_ADMIN,
      { isAdminOrPmo: true },
    );
    expect(legacySubmitted.ecr.submittedByUserId).toBe(ACTOR_ADMIN.userId);
    await expect(
      transitionEcr(db, { ecrNo: legacyDraft.ecrNo, action: 'approve' }, ACTOR_ADMIN, { isAdminOrPmo: true }),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });

    // 8. Admin/PMO submitting draft via updateEcr also records submittedByUserId and blocks self-signoff
    const delegatedDraft = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '管理员经由 updateEcr 代提交 SoD 校验',
        targetMaterials: ['5021000088'],
        reviewNodes: [
          { nodeId: 'n_dqe_upd', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    const delegatedViaUpdate = await updateEcr(
      db,
      {
        ecrNo: delegatedDraft.ecrNo,
        formMode: 'jl_qa_005',
        title: delegatedDraft.title,
        targetMaterials: ['5021000088'],
        reviewNodes: [
          { nodeId: 'n_dqe_upd', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: true,
      },
      ACTOR_ADMIN,
      { isAdminOrPmo: true },
    );
    expect(delegatedViaUpdate.status).toBe('in_review');
    expect(delegatedViaUpdate.submittedByUserId).toBe(ACTOR_ADMIN.userId);
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: delegatedDraft.ecrNo, nodeId: 'n_dqe_upd', decision: 'approved', comment: '代提交人自审' },
        ACTOR_ADMIN,
        { isAdmin: true },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });
  });

  it('supports editing all fields of a saved ECR draft and submitting it to in_review (#215)', async () => {
    const db = createEcrMockDb();

    // 1. Save initial draft without bound DQE assignee
    const draft = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '外壳防水圈草稿',
        reasonType: '品质整改',
        applyDate: '2026-12-16',
        projectName: '声学平台一代',
        productModel: 'SW-A100',
        beforeChangeDesc: '旧防水圈压缩量偏小',
        afterChangePlan: '改为加厚氟胶圈',
        targetMaterials: ['5016000010'],
        rohsCompliant: false,
        rdTestResult: '初测通过',
        qaTestResult: '',
        pilotRunQty: 5,
        inventoryPlan: { currentStock: 100, inTransitPo: 20, supplierWip: 0, disposition: '自然切换' },
        involvesCertification: false,
        notifyDepartments: ['研发部'],
        reviewNodes: [{ role: 'dqe', assigneeName: '', assigneeUserId: null, required: true }],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    expect(draft.status).toBe('draft');

    // 2. Non-applicant non-admin cannot edit draft (403 ECR_DRAFT_FORBIDDEN)
    await expect(
      updateEcr(
        db,
        {
          ecrNo: draft.ecrNo,
          formMode: 'jl_qa_005',
          title: '越权篡改草稿',
          targetMaterials: ['5016000010'],
          submitImmediately: false,
        },
        ACTOR_OTHER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ECR_DRAFT_FORBIDDEN' });

    // 3. Applicant updates all draft fields & saves draft again (still draft, including clearing qaTestResult)
    const updatedDraft = await updateEcr(
      db,
      {
        ecrNo: draft.ecrNo,
        formMode: 'jl_qa_005',
        title: '外壳防水圈公差与材质升级',
        reasonType: '工艺优化',
        applyDate: '2026-12-18',
        projectName: '声学平台二代',
        productModel: 'SW-A200',
        beforeChangeDesc: '旧防水圈高温老化后渗水',
        afterChangePlan: '升级为耐高温氟胶圈并调整槽深',
        targetMaterials: ['5016000010', '5016000022'],
        rohsCompliant: true,
        rdTestResult: 'IP67 连续 72h 浸泡无渗水',
        qaTestResult: '高低温循环复测通过',
        pilotRunQty: 20,
        inventoryPlan: {
          currentStock: 80,
          inTransitPo: 10,
          supplierWip: 15,
          disposition: '旧料隔离退库，新批次切换',
        },
        involvesCertification: true,
        notifyDepartments: ['研发部', '质量部 (DQE/SQE)', '生产制造部'],
        reviewNodes: [
          { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId, required: true },
          { role: 'product_manager', assigneeName: '', assigneeUserId: null, required: true },
          { role: 'project_manager', assigneeName: '', assigneeUserId: null, required: true },
        ],
        submitImmediately: false,
      },
      ACTOR_INIT,
    );
    expect(updatedDraft.status).toBe('draft');
    expect(updatedDraft.title).toBe('外壳防水圈公差与材质升级');
    expect(updatedDraft.reasonType).toBe('工艺优化');
    expect(updatedDraft.projectName).toBe('声学平台二代');
    expect(updatedDraft.productModel).toBe('SW-A200');
    expect(updatedDraft.targetMaterials).toEqual(['5016000010', '5016000022']);
    expect(updatedDraft.rohsCompliant).toBe(true);
    expect(updatedDraft.pilotRunQty).toBe(20);
    expect(updatedDraft.involvesCertification).toBe(true);
    expect(updatedDraft.inventoryPlan?.disposition).toBe('旧料隔离退库，新批次切换');
    expect(updatedDraft.notifyDepartments).toEqual(['研发部', '质量部 (DQE/SQE)', '生产制造部']);

    // 4. Submitting draft without mandatory cert reviewers fails with 422 CERT_REVIEWER_REQUIRED
    await expect(
      updateEcr(
        db,
        {
          ecrNo: draft.ecrNo,
          formMode: 'jl_qa_005',
          title: updatedDraft.title,
          targetMaterials: updatedDraft.targetMaterials,
          involvesCertification: true,
          reviewNodes: [
            { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId, required: true },
          ],
          submitImmediately: true,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'CERT_REVIEWER_REQUIRED' });

    // 5. Submitting draft with complete bound reviewers transitions draft -> in_review
    const submitted = await updateEcr(
      db,
      {
        ecrNo: draft.ecrNo,
        formMode: 'jl_qa_005',
        title: '外壳防水圈公差与材质升级（正式提交）',
        reasonType: '工艺优化',
        targetMaterials: ['5016000010', '5016000022'],
        involvesCertification: true,
        reviewNodes: [
          { role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId, required: true },
          { role: 'product_manager', assigneeName: ACTOR_PM.name, assigneeUserId: ACTOR_PM.userId, required: true },
          { role: 'project_manager', assigneeName: ACTOR_PJM.name, assigneeUserId: ACTOR_PJM.userId, required: true },
        ],
        submitImmediately: true,
      },
      ACTOR_INIT,
    );
    expect(submitted.status).toBe('in_review');
    expect(submitted.title).toBe('外壳防水圈公差与材质升级（正式提交）');
    expect(submitted.reviewNodes).toHaveLength(3);

    // 6. Once in_review, updateEcr must reject edits (409 INVALID_ECR_STATE)
    await expect(
      updateEcr(
        db,
        {
          ecrNo: draft.ecrNo,
          formMode: 'jl_qa_005',
          title: '评审中尝试改稿',
          targetMaterials: ['5016000010'],
          submitImmediately: false,
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_ECR_STATE' });
  });
});

describe('company directory and ECR identities', () => {
  const quality = { memberKey: 'a'.repeat(64), displayName: '周检验', departmentName: '品控部', active: true };
  const product = { memberKey: 'b'.repeat(64), displayName: ACTOR_PM.name, departmentName: '产品部', active: true };
  const reviewer = { role: 'dqe', assigneeName: quality.displayName, assigneeMemberKey: quality.memberKey };
  const input = { title: '目录会签', targetMaterials: ['5016000010'], reviewNodes: [reviewer] };

  it('rejects extra fields, raw identifiers, contact details and duplicate keys before storage', async () => {
    const db = createEcrMockDb();
    const tx = vi.spyOn(db.sequelize, 'transaction');
    for (const invalid of [
      { phone: 'hidden' }, { open_id: 'hidden' }, { email: 'hidden' }, { idCard: 'hidden' },
      { displayName: '周A' }, { memberKey: 'ou_' + 'x'.repeat(32) },
      { departmentName: 'test@example.org' }, { departmentName: '测试' + '1'.repeat(18) },
      { linkedUserId: '1'.repeat(17) + 'X' },
    ]) {
      await expect(syncOrgDirectory(db, { items: [{ ...quality, ...invalid }] }))
        .rejects.toMatchObject({ code: 'INVALID_DIRECTORY_BATCH' });
    }
    await expect(syncOrgDirectory(db, { items: [quality, quality] }))
      .rejects.toMatchObject({ code: 'INVALID_DIRECTORY_BATCH' });
    expect(tx).not.toHaveBeenCalled();
  });

  it('bootstraps twice, upserts atomically and resolves active members before assigning or signing', async () => {
    const pg = new PGlite();
    const db = createEcrMockDb();
    db.sequelize = {
      getDialect: () => 'postgres',
      transaction: pg.transaction.bind(pg),
      query: async (sql: string, { transaction = pg, bind }: any = {}) => [(await transaction.query(sql, bind)).rows],
    };
    try {
      await ensureOrgDirectory(db);
      await ensureOrgDirectory(db);
      const sync = (...items: unknown[]) => syncOrgDirectory(db, { items });
      const audit = db.getCollection('rd_workbox_audit_logs').model;
      const spy = vi.spyOn(audit, 'create');
      const users = db.getCollection('users').model;
      const lookup = vi.spyOn(users, 'findAll');
      await users.create({ nickname: 'bad@example.org' });
      expect(await sync(quality, product)).toMatchObject({ changed: 2 });
      expect(await sync(quality, product)).toMatchObject({ changed: 0, unchanged: 2 });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ detail_json: { changed: 2 } }),
        expect.objectContaining({ transaction: expect.anything() }));
      expect((await pg.query('SELECT * FROM rd_org_directory_members WHERE member_key=$1', [quality.memberKey])).rows)
        .toEqual([{ member_key: quality.memberKey, display_name: quality.displayName, department_name: quality.departmentName,
          active: true, linked_user_id: null }]);
      expect(await searchOrgDirectory(db, '品控')).toEqual({ total: 1, items: [{
        name: quality.displayName, memberKey: quality.memberKey, departmentName: '品控部', userId: null,
      }] });
      expect(await searchOrgDirectory(db, '王')).toMatchObject({ total: 1, items: [{
        memberKey: product.memberKey, userId: ACTOR_PM.userId,
      }] });
      expect(await searchOrgDirectory(db, '李')).toMatchObject({ total: 1, items: [{ userId: ACTOR_DQE.userId }] });
      expect((await searchOrgDirectory(db, 'bad')).total).toBe(0);
      expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ attributes: ['id', 'nickname'] }));
      const other = { ...product, memberKey: 'c'.repeat(64), departmentName: '业务部' };
      await sync(other);
      expect((await searchOrgDirectory(db, '产品部')).items[0].userId).toBeNull();
      await sync({ ...product, linkedUserId: ACTOR_PM.userId });
      expect((await searchOrgDirectory(db, '王')).total).toBe(2);
      await expect(sync({ ...other, linkedUserId: ACTOR_PM.userId })).rejects.toMatchObject({ status: 422 });

      const created = await createEcr(db, input, ACTOR_INIT);
      expect(created.status).toBe('in_review');
      expect(created.reviewNodes?.[0]).toMatchObject({ ...reviewer, assigneeUserId: null, status: 'pending' });
      const draft = await createEcr(db, { ...input, submitImmediately: false }, ACTOR_INIT);
      const submitted = await transitionEcr(db, { ecrNo: draft.ecrNo, action: 'submit_review' }, ACTOR_INIT);
      expect(submitted.ecr.reviewNodes?.[0]).toMatchObject({ ...reviewer, assigneeUserId: null });
      const sign = { ecrNo: created.ecrNo, nodeId: created.reviewNodes![0].nodeId, decision: 'approved' };
      await users.create({ id: '77', nickname: quality.displayName });
      const added = { userId: '77', name: quality.displayName };
      await expect(signoffEcrReviewNode(db, sign, added)).rejects.toMatchObject({ code: 'REVIEW_NODE_UNBOUND_USER' });
      const linked = await createEcr(db, input, ACTOR_INIT);
      expect(linked.reviewNodes?.[0].assigneeUserId).toBe('77');
      await expect(createEcr(db, input, added)).rejects.toMatchObject({ code: 'SOD_VIOLATION' });
      await expect(createEcr(db, { ...input, reviewNodes: [{ ...reviewer, assigneeUserId: ACTOR_PM.userId }] }, ACTOR_INIT))
        .rejects.toMatchObject({ code: 'INVALID_DIRECTORY_REVIEWER' });
      await sync({ ...quality, linkedUserId: added.userId });
      const delegated = await createEcr(db, { ...input, submitImmediately: false }, ACTOR_INIT);
      const { ecr } = await transitionEcr(db, { ecrNo: delegated.ecrNo, action: 'submit_review' },
        ACTOR_ADMIN, { isAdminOrPmo: true });
      const delegatedSign = { ecrNo: ecr.ecrNo, nodeId: ecr.reviewNodes![0].nodeId, decision: 'approved' };
      for (const actor of [ACTOR_ADMIN, ACTOR_INIT]) {
        await expect(signoffEcrReviewNode(db, delegatedSign, actor, { isAdmin: actor === ACTOR_ADMIN }))
          .rejects.toMatchObject({ status: 403, code: 'SOD_VIOLATION' });
      }
      await expect(signoffEcrReviewNode(db, delegatedSign, added))
        .resolves.toMatchObject({ ecr: { status: 'approved_pending_notify' } });
      await expect(signoffEcrReviewNode(db, sign, ACTOR_OTHER, { isAdmin: true }))
        .rejects.toMatchObject({ code: 'REVIEW_NODE_FORBIDDEN' });
      await expect(signoffEcrReviewNode(db, sign, added)).resolves.toMatchObject({
        ecr: { reviewNodes: [{ assigneeUserId: '77', status: 'approved' }] },
      });
      spy.mockRejectedValueOnce(new Error('audit unavailable'));
      await expect(sync({ ...quality, active: false })).rejects.toThrow('audit unavailable');
      expect((await searchOrgDirectory(db, '品控')).total).toBe(1);
      await sync({ ...quality, active: false });
      expect((await searchOrgDirectory(db, '周')).total).toBe(0);
      await expect(createEcr(db, input, ACTOR_INIT)).rejects.toMatchObject({ code: 'INVALID_DIRECTORY_REVIEWER' });
    } finally {
      await pg.close();
    }
  });
});
