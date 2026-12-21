import type { Database } from '@nocobase/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import {
  DEFAULT_IPD_PDP_TEMPLATE,
  DEFAULT_IPD_TEMPLATE_KEY,
  IPD_ADDITIVE_FIELDS_BY_COLLECTION,
  IPD_ADDITIVE_MIGRATION_SQL,
  IPD_COLLECTION_NAMES,
  IPD_COLLECTIONS,
  IPD_STANDARD_PDP_NODES,
  PMO_ACTIVE_PREREVIEW_GATES,
  PMO_DEV_GUARDRAILS,
  PMO_PREREVIEW_CRITERIA,
  PMO_PREREVIEW_DELIVERABLES,
  RD_PROJECTS_ADDITIVE_FIELDS,
  RD_WORKFLOW_NODES_ADDITIVE_FIELDS,
  addNodeComment,
  applyIpdAdditiveSchemaMigration,
  approveTrGate,
  bindNodeDeliverable,
  createNativeProject,
  evaluateSingleAutoPlmRule,
  normalizeIpdNodeStatus,
  runInTransaction,
  seedIpdTemplatesAndPreReview,
  togglePreReviewItem,
  updateWorkflowNode,
} from '../src/server/ipd/index';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import { listIpdReviewCriteria } from '../src/server/ipd-ops/reviews-service';
import type { IpdPreReviewCriterionTemplate, IpdTemplateNode } from '../src/shared/ipd';
import {
  HW_ACTOR,
  PDT_ACTOR,
  PMO_APPROVER_ACTOR,
  TR_EXPERT_ACTOR,
  createSchemaEnforcingMockDb,
} from './server-ipd-engine-test-helpers';

describe('IPD Native Engine — Core Schema, Seeding, Project Lifecycle & Artifact Validation', () => {
  let mockDb: ReturnType<typeof createSchemaEnforcingMockDb>;
  let db: Database;

  beforeEach(() => {
    mockDb = createSchemaEnforcingMockDb();
    db = mockDb as unknown as Database;
  });

  // ==================== 1. Collections, Additive Fields & Migration (P1-7, P2-11) ====================

  describe('Collections, Additive Fields & Status Normalization', () => {
    it('registers 6 IPD collections AND attaches additive fields onto rd_projects & rd_workflow_nodes', async () => {
      expect(IPD_COLLECTION_NAMES).toEqual([
        'rd_ipd_templates',
        'rd_node_deliverables',
        'rd_node_comments',
        'rd_node_audit_logs',
        'rd_prereview_checklists',
        'rd_prereview_runs',
      ]);
      expect(IPD_COLLECTIONS).toHaveLength(6);

      const projCol = db.getCollection('rd_projects') as any;
      for (const f of RD_PROJECTS_ADDITIVE_FIELDS) {
        expect(projCol.hasField(f.name)).toBe(true);
      }

      const nodeCol = db.getCollection('rd_workflow_nodes') as any;
      for (const f of RD_WORKFLOW_NODES_ADDITIVE_FIELDS) {
        expect(nodeCol.hasField(f.name)).toBe(true);
      }
      expect(Object.keys(IPD_ADDITIVE_FIELDS_BY_COLLECTION)).toEqual([
        'rd_projects',
        'rd_workflow_nodes',
      ]);

      // Status enum extended to support native + legacy Meegle statuses
      const statusField = nodeCol.def.fields.find((f: any) => f.name === 'status');
      const enumVals = statusField.uiSchema.enum.map((e: any) => e.value);
      expect(enumVals).toEqual(
        expect.arrayContaining(['not_started', 'in_progress', 'pre_review', 'done', 'blocked', 'doing', 'finished']),
      );

      // Normalizer aligns Meegle doing/finished to native statuses
      expect(normalizeIpdNodeStatus('doing')).toBe('in_progress');
      expect(normalizeIpdNodeStatus('finished')).toBe('done');
      expect(normalizeIpdNodeStatus('pre_review')).toBe('pre_review');

      // Additive Postgres DDL migration skips SQLite (P2-1) and runs idempotently on Postgres
      expect(await applyIpdAdditiveSchemaMigration(db)).toBe(0);
      expect(mockDb._executedSqls).toHaveLength(0);

      const pgMock = createSchemaEnforcingMockDb({ dialect: 'postgres' });
      const pgCount = await applyIpdAdditiveSchemaMigration(pgMock as unknown as Database);
      expect(pgCount).toBe(IPD_ADDITIVE_MIGRATION_SQL.length);
      expect(pgMock._executedSqls.some((s) => s.includes('ADD COLUMN IF NOT EXISTS source'))).toBe(
        true,
      );
    });

    it('fails closed in runInTransaction when sequelize transaction engine is unavailable', async () => {
      const brokenDb = {} as unknown as Database;
      await expect(runInTransaction(brokenDb, async () => 'ok')).rejects.toMatchObject({
        code: 'TRANSACTION_UNAVAILABLE',
        status: 500,
      });
    });
  });

  // ==================== 2. PMO Seed & Template Graph Symmetry (P2-6) ====================

  describe('Example review Seed & Symmetric Template DAG', () => {
    it('encodes synthetic review graph with zero PII and 100% symmetric acyclic node graph', () => {
      expect(PMO_ACTIVE_PREREVIEW_GATES).toHaveLength(8);
      expect(PMO_PREREVIEW_DELIVERABLES).toHaveLength(64);
      expect(PMO_PREREVIEW_DELIVERABLES.filter((d) => d.isRequired)).toHaveLength(56);
      expect(PMO_PREREVIEW_CRITERIA).toHaveLength(104);
      expect(PMO_PREREVIEW_CRITERIA.filter((c) => c.isVeto)).toHaveLength(16);
      expect(
        PMO_PREREVIEW_CRITERIA.filter((c) => Boolean(c.crossStageRef)).map((c) => c.crossStageRef),
      ).toEqual([
        '需求:示例一',
        '总设计方案:示例二',
        '立项:示例三',
      ]);
      expect(PMO_DEV_GUARDRAILS).toHaveLength(16);
      expect(scanZeroPiiStrict(DEFAULT_IPD_PDP_TEMPLATE)).toEqual([]);

      // Verify exact bidirectional symmetry between predecessors and successors & forward DAG order
      const byKey = new Map(IPD_STANDARD_PDP_NODES.map((n) => [n.nodeKey, n]));
      for (const node of IPD_STANDARD_PDP_NODES) {
        for (const succKey of node.successors) {
          const succ = byKey.get(succKey);
          expect(succ, `missing successor ${succKey}`).toBeDefined();
          expect(succ!.predecessors, `${succKey} missing predecessor ${node.nodeKey}`).toContain(
            node.nodeKey,
          );
          expect(succ!.order).toBeGreaterThan(node.order);
        }
        for (const predKey of node.predecessors) {
          const pred = byKey.get(predKey);
          expect(pred, `missing predecessor ${predKey}`).toBeDefined();
          expect(pred!.successors, `${predKey} missing successor ${node.nodeKey}`).toContain(
            node.nodeKey,
          );
        }
      }
    });

    it('seeds Example review template idempotently', async () => {
      const first = await seedIpdTemplatesAndPreReview(db);
      expect(first.insertedTemplates).toBe(5);
      expect(new Set(first.templateKeys).size).toBe(5);
      expect(first.skippedTemplates).toBe(0);

      const second = await seedIpdTemplatesAndPreReview(db);
      expect(second.insertedTemplates).toBe(0);
      expect(second.skippedTemplates).toBe(5);
      expect(await db.getCollection('rd_ipd_templates')!.model.count()).toBe(5);
    });
  });

  describe('Review criteria bindings', () => {
    const criterion = PMO_PREREVIEW_CRITERIA[0];
    const gate = IPD_STANDARD_PDP_NODES.find(n => n.preReviewStage === criterion.stage)!;
    const nodes: IpdTemplateNode[] = ['first', 'second', 'other', 'unstaged', 'excluded'].map((nodeKey, order) => ({
      ...gate, nodeKey, order, predecessors: [], successors: [],
      preReviewStage: nodeKey === 'unstaged' ? undefined : gate.preReviewStage,
      mandatoryGrades: nodeKey === 'excluded' ? ['S'] : ['S', 'A'],
    }));
    const template = {
      ...DEFAULT_IPD_PDP_TEMPLATE, templateKey: 'review_flow', name: '设计评审流程',
      nodes, deliverables: [],
    };

    async function instantiate(criteria: IpdPreReviewCriterionTemplate[]) {
      await seedIpdTemplatesAndPreReview(db, [{ ...template, criteria }]);
      const created = await createNativeProject(db, {
        name: '设计评审项目', lineName: '研发', grade: 'A', templateKey: template.templateKey,
      }, PDT_ACTOR);
      const rows = await db.getCollection('rd_prereview_checklists')!.model.findAll({
        where: { project_work_item_id: created.project.workItemId },
      });
      expect(created.checklistItemCount).toBe(rows.length);
      return rows.map(row => {
        const { node_key, item_key } = row.toJSON();
        return [node_key, item_key];
      });
    }

    it('attaches each item once to its explicit nodes without broadcasting to same-stage peers', async () => {
      expect(await instantiate([
        { ...criterion, itemKey: 'single', nodeKey: 'first' },
        { ...criterion, itemKey: 'shared', nodeKeys: [' first ', 'second', 'second', 'excluded'] },
        { ...criterion, itemKey: 'both', nodeKey: 'second', nodeKeys: ['second', 'unstaged'] },
        { ...criterion, itemKey: 'unbound' },
      ])).toEqual([
        ['first', 'single'], ['first', 'shared'], ['second', 'shared'], ['second', 'both'], ['unstaged', 'both'],
      ]);
    });

    it('uses node mode even when only nodeKeys is present and no target is active', async () => {
      expect(await instantiate([criterion, { ...criterion, itemKey: 'optional', nodeKeys: ['excluded'] }])).toEqual([]);
    });

    it('keeps stage matching for legacy criteria and ignores blank bindings', async () => {
      expect(await instantiate([
        { ...criterion, itemKey: 'legacy' },
        { ...criterion, itemKey: 'blank', nodeKey: ' ', nodeKeys: ['', ' '] },
      ])).toEqual([
        ['first', 'legacy'], ['first', 'blank'], ['second', 'legacy'], ['second', 'blank'],
        ['other', 'legacy'], ['other', 'blank'],
      ]);
    });

    it('returns node metadata and excludes active examples by key and name from all lists', async () => {
      const metadata = {
        nodeKey: 'first', nodeCode: 'R1', nodeName: '方案评审', category: '设计',
        isVeto: true, criteriaPrompt: '核对方案版本',
      };
      await seedIpdTemplatesAndPreReview(db, [
        { ...DEFAULT_IPD_PDP_TEMPLATE, templateKey: 'PDP_DEMO_v2' },
        { ...DEFAULT_IPD_PDP_TEMPLATE, templateKey: 'sample', name: '流程示例' },
        { ...template, criteria: [{ ...criterion, ...metadata }] },
      ]);
      const list = await listIpdReviewCriteria(db);
      expect(list.criteria).toEqual([expect.objectContaining({ ...metadata, templateKey: template.templateKey })]);
      expect(list.byStage.flatMap(group => group.criteria)).toEqual(list.criteria);
      expect(list.vetoCriteriaCount).toBe(1);
      expect(list.deliverables).toEqual([]);
    });

    it('keeps examples when the only standard template is inactive', async () => {
      await seedIpdTemplatesAndPreReview(db, [DEFAULT_IPD_PDP_TEMPLATE, { ...template, isActive: false }]);
      const list = await listIpdReviewCriteria(db);
      expect(list.totalCriteria).toBe(DEFAULT_IPD_PDP_TEMPLATE.criteria.length);
      expect(list.criteria.every(item => item.templateKey === DEFAULT_IPD_TEMPLATE_KEY)).toBe(true);
    });

    it('does not refill an empty standard template from built-in examples', async () => {
      await seedIpdTemplatesAndPreReview(db, [{ ...template, criteria: [] }, DEFAULT_IPD_PDP_TEMPLATE]);
      expect(await listIpdReviewCriteria(db)).toMatchObject({ criteria: [], deliverables: [] });
    });
  });

  // ==================== 3. Native Project Creation, Tailoring & Guards (P2-8, P2-13) ====================

  describe('createNativeProject & S/A/B Tailoring', () => {
    beforeEach(async () => {
      await seedIpdTemplatesAndPreReview(db);
    });

    it('creates Grade S/A/B projects, enforces NAT- prefix, blocks inactive templates & PII', async () => {
      const gradeS = await createNativeProject(
        db,
        {
          workItemId: 'NAT-GRID8411-01',
          name: 'GRID8411 光学成像仪',
          lineName: '光学成像',
          grade: 'S',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
          planningProductCode: '5016001234',
        },
        PDT_ACTOR,
      );
      expect(gradeS.project.source).toBe('native');
      expect(gradeS.activeNodeCount).toBe(24);
      expect(gradeS.checklistItemCount).toBe(104);

      // Duplicate workItemId -> 409 PROJECT_ALREADY_EXISTS
      await expect(
        createNativeProject(
          db,
          {
            workItemId: 'NAT-GRID8411-01',
            name: '重复项目',
            lineName: '光学成像',
            grade: 'A',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_ALREADY_EXISTS', status: 409 });

      // Non-NAT workItemId (would collide with Meegle numeric IDs) -> 400 INVALID_INPUT
      await expect(
        createNativeProject(
          db,
          {
            workItemId: '7000000001',
            name: '非法编号项目',
            lineName: '光学成像',
            grade: 'A',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

      // Inactive template -> 409 TEMPLATE_INACTIVE
      await db.getCollection('rd_ipd_templates')!.model.create({
        template_key: 'pdp_legacy_v1',
        name: '已停用模板',
        category: 'PDP',
        version: '1.0',
        is_active: false,
      });
      await expect(
        createNativeProject(
          db,
          { name: '停用模板测试', lineName: '光学成像', grade: 'A', templateKey: 'pdp_legacy_v1' },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'TEMPLATE_INACTIVE', status: 409 });

      // PII in project name -> 400 PII_VIOLATION
      await expect(
        createNativeProject(
          db,
          { name: '光学仪联系 ' + ['138', '0000', '8000'].join('') + '', lineName: '光学成像', grade: 'A' },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PII_VIOLATION', status: 400 });

      // Grade B allows tailoring optional activity but locks mandatory gates
      const gradeB = await createNativeProject(
        db,
        {
          name: 'GRID512 衍生升级款',
          lineName: '光学仪器',
          grade: 'B',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
          tailoredOutNodeKeys: ['gate_tr5', 'dev_evt_proto'],
        },
        PDT_ACTOR,
      );
      expect(gradeB.nodes.find((n) => n.nodeKey === 'gate_tr5')?.isTailoredOut).toBe(false);
      expect(gradeB.nodes.find((n) => n.nodeKey === 'dev_evt_proto')?.isTailoredOut).toBe(true);
    });

    it('rejects post-creation tailoring of mandatory S/A activities and gates (P2-8)', async () => {
      const gradeA = await createNativeProject(
        db,
        { name: 'GRID721 标准仪', lineName: '光学仪器', grade: 'A', templateKey: DEFAULT_IPD_TEMPLATE_KEY },
        PDT_ACTOR,
      );
      const pid = gradeA.project.workItemId;

      // Mandatory Grade A activity (verify_dvt_test) cannot be tailored out post-creation
      await expect(
        updateWorkflowNode(
          db,
          {
            projectId: pid,
            nodeKey: 'verify_dvt_test',
            expectedLockVersion: 1,
            isTailoredOut: true,
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'MANDATORY_ACTIVITY_LOCKED', status: 409 });

      // Mandatory gate (gate_tr5) cannot be tailored out
      await expect(
        updateWorkflowNode(
          db,
          {
            projectId: pid,
            nodeKey: 'gate_tr5',
            expectedLockVersion: 1,
            isTailoredOut: true,
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'MANDATORY_GATE_LOCKED', status: 409 });
    });
  });

  // ==================== 4. Meegle Read-Only 409, Optimistic Lock & Artifact Validation (P1-6) ====================

  describe('Meegle Read-Only, Artifact Eligibility Validation (P1-6) & Anti-Spoofing', () => {
    it('rejects all writes on source="meegle" projects with 409 PROJECT_READONLY_MEEGLE', async () => {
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
      ).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE', status: 409 });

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
      ).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE', status: 409 });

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

      const ebomEval = await evaluateSingleAutoPlmRule(db, projRow, nodeRow, 'ebom_frozen');
      expect(ebomEval.passed).toBe(false);
      expect(ebomEval.code).toBe('PLM_LINK_MISSING');

      const dvtEval = await evaluateSingleAutoPlmRule(db, projRow, nodeRow, 'dvt_critical_zero');
      expect(dvtEval.passed).toBe(false);
      expect(dvtEval.code).toBe('PLM_LINK_MISSING');
    });
  });
});
