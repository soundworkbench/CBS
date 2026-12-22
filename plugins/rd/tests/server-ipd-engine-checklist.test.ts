import type { Database } from '@nocobase/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import {
  DEFAULT_IPD_TEMPLATE_KEY, addNodeComment, approveTrGate, bindNodeDeliverable, createNativeProject,
  evaluateSingleAutoPlmRule, seedIpdTemplatesAndPreReview, togglePreReviewItem, updateWorkflowNode,
} from '../src/server/ipd/index';
import {
  HW_ACTOR, PDT_ACTOR, PMO_APPROVER_ACTOR, TR_EXPERT_ACTOR, createSchemaEnforcingMockDb,
} from './server-ipd-engine-test-helpers';

describe('IPD Native Engine — Core Schema, Seeding, Project Lifecycle & Artifact Validation', () => {
  let mockDb: ReturnType<typeof createSchemaEnforcingMockDb>;
  let db: Database;

  beforeEach(() => {
    mockDb = createSchemaEnforcingMockDb();
    db = mockDb as unknown as Database;
  });

  // ==================== 4. Meegle Read-Only 409, Optimistic Lock & Artifact Validation (P1-6) ====================

  describe('Meegle Read-Only, Artifact Eligibility Validation (P1-6) & Anti-Spoofing', () => {
    it('allows local checklist and deliverable updates while retaining PLM checks on a synced project', async () => {
      await db.getCollection('rd_projects')!.model.create({
        work_item_id: '7000000001',
        name: 'Sample Kit（飞书只读）',
        line_name: '光学采集系统',
        source: 'meegle',
        grade: 'A',
        stage: '验证',
        status: 'open',
        lock_version: 1,
      });
      await db.getCollection('rd_workflow_nodes')!.model.create({
        project_work_item_id: '7000000001',
        node_key: 'gate_tr5',
        name: 'DVT 研发交付评审',
        node_type: 'gate',
        status: 'pre_review',
        source: 'meegle',
        owner_role: 'TR评审专家',
        lock_version: 1,
      });
      await db.getCollection('rd_prereview_checklists')!.model.create({
        project_work_item_id: '7000000001',
        node_key: 'gate_tr5',
        item_key: 'crit_dvt_01',
        stage: 'DVT',
        sort_order: 1,
        title: 'EMC测试通过',
        is_veto: false,
        check_mode: 'manual',
        verdict: 'pending',
        is_checked: false,
      });

      await expect(
        updateWorkflowNode(
          db,
          { projectId: '7000000001', nodeKey: 'gate_tr5', expectedLockVersion: 1, status: 'blocked' },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE', status: 409 });

      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: '7000000001',
            nodeKey: 'gate_tr5',
            deliverableName: 'BOM清单',
            artifactKind: 'ebom_baseline',
            artifactRefId: 'BL-DVT-001',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      await expect(
        addNodeComment(
          db,
          { projectId: '7000000001', nodeKey: 'gate_tr5', body: '测试评论' },
          HW_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE', status: 409 });

      await expect(
        togglePreReviewItem(
          db,
          { projectId: '7000000001', nodeKey: 'gate_tr5', itemKey: 'crit_dvt_01', verdict: 'pass' },
          TR_EXPERT_ACTOR,
        ),
      ).resolves.toMatchObject({ nodeLockVersion: 2, criterion: { verdict: 'pass', isChecked: true },
        auditLog: { action: 'checklist_toggled' } });

      await expect(bindNodeDeliverable(db, {
        projectId: '7000000001', nodeKey: 'gate_tr5', expectedLockVersion: 2,
        deliverableName: '本地说明书', artifactKind: 'document', artifactRefId: 'DOC-1',
      }, PDT_ACTOR)).resolves.toMatchObject({
        nodeLockVersion: 3, auditLog: { action: 'deliverable_bound' },
        deliverable: { artifactRefId: 'DOC-1' },
      });

      await expect(
        approveTrGate(db, '7000000001', 'gate_tr5', PMO_APPROVER_ACTOR, {
          decision: 'approve',
          expectedLockVersion: 1,
        }),
      ).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE', status: 409 });
    });

    it('validates PLM artifact existence, project match, stage_tag, lifecycle, expiry & caller role on bindNodeDeliverable (P1-6)', async () => {
      await seedIpdTemplatesAndPreReview(db);
      const created = await createNativeProject(
        db,
        {
          name: 'GRID831 工业光学相机',
          lineName: '光学成像',
          grade: 'A',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
          planningProductCode: '5016008888',
        },
        PDT_ACTOR,
      );
      const pid = created.project.workItemId;

      // Seed real PLM records: one other-project baseline, one lower-stage EVT baseline, one valid DVT baseline, one expired package
      await db.getCollection('rd_plm_bom_baselines')!.model.create({
        baseline_no: 'BL-OTHER-9999',
        material: '5016009999',
        name: '他项目基线',
        stage_tag: 'DVT',
      });
      await db.getCollection('rd_plm_bom_baselines')!.model.create({
        baseline_no: 'BL-EVT-8888',
        material: '5016008888',
        name: 'EVT 基线',
        stage_tag: 'EVT',
      });
      await db.getCollection('rd_plm_bom_baselines')!.model.create({
        baseline_no: 'BL-DVT-8888',
        material: '5016008888',
        name: 'DVT 基线',
        stage_tag: 'DVT',
      });
      await db.getCollection('rd_plm_release_packages')!.model.create({
        pkg_no: 'PKG-EXPIRED',
        supplier_name: '供应商A',
        sap_codes_json: ['5016008888'],
        status: 'active',
        expires_at: new Date('2020-01-01T00:00:00Z'),
        download_count: 0,
        max_downloads: 5,
      });

      // Unauthorized role (硬件工程师 is neither gate_tr5 owner TR评审专家 nor PMO/PDT) -> 403
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            deliverableName: 'BOM清单',
            artifactKind: 'ebom_baseline',
            artifactRefId: 'BL-DVT-8888',
          },
          HW_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHORIZED', status: 403 });

      // Nonexistent baseline -> 409 ARTIFACT_NOT_ELIGIBLE
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            deliverableName: 'BOM清单',
            artifactKind: 'ebom_baseline',
            artifactRefId: 'BL-FAKE-000',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      // Other project's baseline -> 409 ARTIFACT_NOT_ELIGIBLE
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            deliverableName: 'BOM清单',
            artifactKind: 'ebom_baseline',
            artifactRefId: 'BL-OTHER-9999',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      // EVT baseline on DVT gate -> 409 ARTIFACT_NOT_ELIGIBLE
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            deliverableName: 'BOM清单',
            artifactKind: 'ebom_baseline',
            artifactRefId: 'BL-EVT-8888',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      // Expired release package -> 409 ARTIFACT_NOT_ELIGIBLE
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr6',
            deliverableName: '产品资料',
            artifactKind: 'release_package',
            artifactRefId: 'PKG-EXPIRED',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      // Valid DVT baseline succeeds, bumps node lock_version, updates progress_done & missing_deliverables_count
      const initialMissing = Number(
        (await db.getCollection('rd_projects')!.model.findOne({ where: { work_item_id: pid } }))!
          .toJSON().missing_deliverables_count,
      );
      const bound = await bindNodeDeliverable(
        db,
        {
          projectId: pid,
          nodeKey: 'gate_tr5',
          deliverableName: 'BOM清单',
          artifactKind: 'ebom_baseline',
          artifactRefId: 'BL-DVT-8888',
          autoCheckRule: 'ebom_frozen',
        },
        PDT_ACTOR,
      );
      expect(bound.progressDone).toBe(1);
      expect(bound.nodeLockVersion).toBe(2);
      expect(bound.deliverable.lastVerifiedStatus).toBe('pass');
      const updatedMissing = Number(
        (await db.getCollection('rd_projects')!.model.findOne({ where: { work_item_id: pid } }))!
          .toJSON().missing_deliverables_count,
      );
      expect(updatedMissing).toBe(initialMissing - 1);
    });

    it('blocks manual spoofing of red PLM auto-rules, rejects misconfigured auto_plm, and scrubs PII in comments', async () => {
      await seedIpdTemplatesAndPreReview(db);
      const created = await createNativeProject(
        db,
        {
          name: 'GRID841 光学检测仪',
          lineName: '光学成像',
          grade: 'A',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
          planningProductCode: '5016006300',
        },
        PDT_ACTOR,
      );
      const pid = created.project.workItemId;

      await db.getCollection('rd_plm_quality_issues')!.model.create({
        issue_no: 'QI-630-01',
        title: 'EMC 超标',
        project_work_item_id: pid,
        material: '5016006300',
        stage: 'DVT',
        severity: 'S0致命',
        status: 'open',
      });

      const dvtList = (
        await db.getCollection('rd_prereview_checklists')!.model.findAll({
          where: { project_work_item_id: pid, node_key: 'gate_tr5' },
        })
      ).map((r) => r.toJSON());
      const critAuto = dvtList.find((c) => c.auto_rule === 'dvt_critical_zero')!;

      await expect(
        togglePreReviewItem(
          db,
          { projectId: pid, nodeKey: 'gate_tr5', itemKey: String(critAuto.item_key), verdict: 'pass' },
          TR_EXPERT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'AUTO_RULE_BLOCKED', status: 409 });

      // Null userId & unauthorized role rejected on togglePreReviewItem and updateWorkflowNode (P2-3)
      await expect(
        togglePreReviewItem(
          db,
          { projectId: pid, nodeKey: 'gate_tr5', itemKey: String(critAuto.item_key), verdict: 'fail' },
          { userId: null, role: 'anyone' },
        ),
      ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHENTICATED', status: 403 });

      await expect(
        togglePreReviewItem(
          db,
          { projectId: pid, nodeKey: 'gate_tr5', itemKey: String(critAuto.item_key), verdict: 'fail' },
          HW_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHORIZED', status: 403 });

      await expect(
        updateWorkflowNode(
          db,
          { projectId: pid, nodeKey: 'charter_biz_brief', expectedLockVersion: 1, status: 'pre_review' },
          { userId: null, role: '产品经理' },
        ),
      ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHENTICATED', status: 403 });

      // Misconfigured check_mode='auto_plm' with null auto_rule -> 409 AUTO_RULE_MISCONFIGURED (P2-9)
      await db.getCollection('rd_prereview_checklists')!.model.create({
        project_work_item_id: pid,
        node_key: 'gate_tr5',
        item_key: 'crit_dvt_broken_auto',
        stage: 'DVT',
        sort_order: 99,
        title: '缺规则自动项',
        is_veto: false,
        check_mode: 'auto_plm',
        auto_rule: null,
        verdict: 'pending',
        is_checked: false,
      });
      await expect(
        togglePreReviewItem(
          db,
          { projectId: pid, nodeKey: 'gate_tr5', itemKey: 'crit_dvt_broken_auto', verdict: 'pass' },
          TR_EXPERT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'AUTO_RULE_MISCONFIGURED', status: 409 });

      // PII comment rejected
      await expect(
        addNodeComment(
          db,
          { projectId: pid, nodeKey: 'gate_tr5', body: '请联系 ' + ['ou', 'fixture0000cdef'].join('_') + ' 处理' },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PII_VIOLATION', status: 400 });
    });

    it('regression probe [P1-R1]: project without planning_product_code CANNOT bind another product baseline or spoof dvt_critical_zero via fake dvt_report', async () => {
      await seedIpdTemplatesAndPreReview(db);
      const unlinkedProj = await createNativeProject(
        db,
        { name: 'CRY-NO-CODE 试探项目', lineName: '光学成像', grade: 'A', templateKey: DEFAULT_IPD_TEMPLATE_KEY },
        PDT_ACTOR,
      );
      const pid = unlinkedProj.project.workItemId;

      // Another product's real frozen DVT baseline exists in the same DB
      await db.getCollection('rd_plm_bom_baselines')!.model.create({
        baseline_no: 'BL-OTHER-DVT',
        material: '5016000999',
        name: '他产品 DVT 基线',
        stage_tag: 'DVT',
      });

      // Probe 1: binding another product's baseline without planning_product_code MUST fail with 409 ARTIFACT_NOT_ELIGIBLE
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            deliverableName: 'BOM清单',
            artifactKind: 'ebom_baseline',
            artifactRefId: 'BL-OTHER-DVT',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      // Probe 2: binding a made-up dvt_report ref without planning_product_code MUST fail with 409 ARTIFACT_NOT_ELIGIBLE
      await expect(
        bindNodeDeliverable(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            deliverableName: '软件功能测试报告',
            artifactKind: 'dvt_report',
            artifactRefId: 'FAKE-RPT-999',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ARTIFACT_NOT_ELIGIBLE', status: 409 });

      // Verify BOTH ebom_frozen AND dvt_critical_zero remain FAIL-CLOSED (PLM_LINK_MISSING)
      const projRow = (
        await db.getCollection('rd_projects')!.model.findOne({ where: { work_item_id: pid } })
      )!.toJSON();
      const nodeRow = (
        await db
          .getCollection('rd_workflow_nodes')!
          .model.findOne({ where: { project_work_item_id: pid, node_key: 'gate_tr5' } })
      )!.toJSON();

      const mpRow = (await db.getCollection('rd_workflow_nodes')!.model.findOne({
        where: { project_work_item_id: pid, node_key: 'gate_tr6' },
      }))!.toJSON();
      const ebomEval = await evaluateSingleAutoPlmRule(db, projRow, mpRow, 'ebom_frozen');
      expect(ebomEval.passed).toBe(false);
      expect(ebomEval.code).toBe('PLM_LINK_MISSING');

      const dvtEval = await evaluateSingleAutoPlmRule(db, projRow, nodeRow, 'dvt_critical_zero');
      expect(dvtEval.passed).toBe(false);
      expect(dvtEval.code).toBe('PLM_LINK_MISSING');
    });
  });
});
