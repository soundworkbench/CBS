import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { ensureOrgDirectory, searchOrgDirectory, syncOrgDirectory } from '../src/server/plm/org-directory';
import {
  createEcr, signoffEcrReviewNode, transitionEcr, updateEcr,
} from '../src/server/plm/ecr-service';
import {
  createEcrMockDb, ACTOR_INIT, ACTOR_DQE, ACTOR_PM, ACTOR_PJM, ACTOR_OTHER, ACTOR_ADMIN,
} from './ecr-fixture';

describe('ECR identity and draft access', () => {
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

    // 3. Same-name different-account user cannot impersonate bound DQE (403 SIGNOFF_FORBIDDEN)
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
    ).rejects.toMatchObject({ status: 403, code: 'SIGNOFF_FORBIDDEN' });

    // 4. Legacy DB row with assigneeUserId=null cannot be signed off by name match (403 SIGNOFF_FORBIDDEN)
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
    ).rejects.toMatchObject({ status: 403, code: 'SIGNOFF_FORBIDDEN' });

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
      await expect(signoffEcrReviewNode(db, sign, added)).rejects.toMatchObject({ status: 403, code: 'SIGNOFF_FORBIDDEN' });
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
        .rejects.toMatchObject({ status: 400, code: 'INVALID_ECR_SIGNOFF' });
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
