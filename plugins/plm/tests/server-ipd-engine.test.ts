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
  applyIpdAdditiveSchemaMigration,
  createNativeProject,
  normalizeIpdNodeStatus,
  runInTransaction,
  seedIpdTemplatesAndPreReview,
  updateWorkflowNode,
} from '../src/server/ipd/index';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import { listIpdReviewCriteria } from '../src/server/ipd-ops/reviews-service';
import type { IpdPreReviewCriterionTemplate, IpdTemplateNode } from '../src/shared/ipd';
import {
  PDT_ACTOR,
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
      expect(first.insertedTemplates).toBe(9);
      expect(new Set(first.templateKeys).size).toBe(9);
      expect(first.templateKeys).toContain('ipd_public_rd_task_v1');
      expect(first.skippedTemplates).toBe(0);

      const second = await seedIpdTemplatesAndPreReview(db);
      expect(second.insertedTemplates).toBe(0);
      expect(second.skippedTemplates).toBe(9);
      expect(await db.getCollection('rd_ipd_templates')!.model.count()).toBe(9);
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

    it('Item #1323: 原生/重匹配/历史导入本地节点均可更新排期与责任人，保留日期/PII 校验、审计与关口直置拦截', async () => {
      const created = await createNativeProject(
        db,
        { name: 'GRID880 排期校验款', lineName: '光学仪器', grade: 'A', templateKey: DEFAULT_IPD_TEMPLATE_KEY },
        PDT_ACTOR,
      );
      const pid = created.project.workItemId;
      const activity = created.nodes.find((n) => n.nodeType === 'activity')!;

      const updated = await updateWorkflowNode(
        db,
        {
          projectId: pid,
          nodeKey: activity.nodeKey,
          expectedLockVersion: 1,
          plannedStart: '2026-09-01',
          plannedEnd: '2026-09-15',
          actualStart: '2026-09-02',
          actualEnd: '2026-09-14',
          ownerRole: '系统工程师',
          ownerName: '陈明',
        },
        PDT_ACTOR,
      );
      expect(updated.node).toMatchObject({
        plannedStart: '2026-09-01',
        plannedEnd: '2026-09-15',
        actualStart: '2026-09-02',
        actualEnd: '2026-09-14',
        ownerRole: '系统工程师',
        ownerName: '陈明',
      });
      expect(updated.auditLog.action).toBe('node_updated');

      // Date range & PII checks
      await expect(
        updateWorkflowNode(
          db,
          {
            projectId: pid,
            nodeKey: activity.nodeKey,
            expectedLockVersion: 2,
            plannedStart: '2026-09-20',
            plannedEnd: '2026-09-10',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

      await expect(
        updateWorkflowNode(
          db,
          {
            projectId: pid,
            nodeKey: activity.nodeKey,
            expectedLockVersion: 2,
            ownerName: ['tester', 'example.invalid'].join('@'),
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PII_VIOLATION', status: 400 });

      // Historical imported local review node & rematched local node support schedule + owner fields
      const projModel = db.getCollection('rd_projects')!.model;
      const nodeModel = db.getCollection('rd_workflow_nodes')!.model;
      await projModel.create({
        work_item_id: 'MEEGLE-HIST-1',
        name: '历史导入测试项目',
        source: 'meegle',
        status: 'open',
        template_key: 'ipd_product_dev_flow_20260923',
      });
      await nodeModel.create({
        project_work_item_id: 'MEEGLE-HIST-1',
        node_key: 'node_2_17',
        name: '市场评审',
        node_type: 'gate',
        status: 'in_progress',
        lock_version: 1,
        source: 'meegle',
      });
      await nodeModel.create({
        project_work_item_id: 'MEEGLE-HIST-1',
        node_key: 'node_2_1',
        name: '重匹配本地活动',
        node_type: 'activity',
        status: 'not_started',
        lock_version: 1,
        source: 'native',
      });

      const histGate = await updateWorkflowNode(
        db,
        {
          projectId: 'MEEGLE-HIST-1',
          nodeKey: 'node_2_17',
          expectedLockVersion: 1,
          plannedStart: '2026-10-01',
          plannedEnd: '2026-10-10',
          actualStart: '2026-10-02',
          actualEnd: '2026-10-09',
          ownerRole: '市场经理',
          ownerName: '周敏',
        },
        PDT_ACTOR,
      );
      expect(histGate.node).toMatchObject({
        plannedStart: '2026-10-01',
        plannedEnd: '2026-10-10',
        actualStart: '2026-10-02',
        actualEnd: '2026-10-09',
        ownerRole: '市场经理',
        ownerName: '周敏',
      });

      // Still blocks directly setting a review gate to done
      await expect(
        updateWorkflowNode(
          db,
          {
            projectId: 'MEEGLE-HIST-1',
            nodeKey: 'node_2_17',
            expectedLockVersion: 2,
            status: 'done',
          },
          PDT_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'TR_GATE_REQUIRES_APPROVAL', status: 409 });

      const rematchedAct = await updateWorkflowNode(
        db,
        {
          projectId: 'MEEGLE-HIST-1',
          nodeKey: 'node_2_1',
          expectedLockVersion: 1,
          plannedStart: '2026-10-11',
          plannedEnd: '2026-10-20',
          ownerRole: '研发代表',
          ownerName: '林涛',
        },
        PDT_ACTOR,
      );
      expect(rematchedAct.node).toMatchObject({
        plannedStart: '2026-10-11',
        plannedEnd: '2026-10-20',
        ownerRole: '研发代表',
        ownerName: '林涛',
      });
    });
  });
});
