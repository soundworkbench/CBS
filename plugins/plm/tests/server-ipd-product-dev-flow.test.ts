import { describe, expect, it, beforeEach, vi } from 'vitest';
import type { Database } from '@nocobase/database';

vi.mock('@nocobase/database', () => ({
  defineCollection: <T,>(def: T): T => def,
}));
import {
  DEFAULT_IPD_TEMPLATE_KEY,
  DEFAULT_IPD_PDP_TEMPLATE,
  loadIpdTemplate,
  IPD_ADDITIVE_MIGRATION_SQL,
  PRODUCT_DEV_FLOW_DELIVERABLES,
  PRODUCT_DEV_FLOW_NODES,
  PRODUCT_DEV_FLOW_PHASES,
  PRODUCT_DEV_FLOW_TEMPLATE,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  RD_PROJECTS_ADDITIVE_FIELDS,
  RD_WORKFLOW_NODES_ADDITIVE_FIELDS,
  createNativeProject,
  rematchLegacyProjectsToTemplate,
  resolveLegacyStageMapping,
  rollbackProjectTemplateRematch,
  seedIpdTemplatesAndPreReview,
  updateIpdProject,
  updateWorkflowNode,
} from '../src/server/ipd/index';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { IpdPhaseKeySchema, PRODUCT_DEV_FLOW_ROLES } from '../src/shared/ipd/index';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import { buildSnapshotFromDb } from '../src/server/project-snapshot';
import { forProjectViewer, invalidateMembership, projectScope } from '../src/server/project-scope';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { getStageBaseline } from '../src/server/ipd/stage-baseline-service';
import { PROJECT_STAGES, summarizeStages } from '../src/shared/projectStages';
import {
  PDT_ACTOR,
  createSchemaEnforcingMockDb,
} from './server-ipd-engine-test-helpers';

const ADMIN_ACTOR = { userId: 'u_admin_01', role: 'admin' };
const PROJECT_MANAGER_ACTOR = { userId: 'u_proj_mgr_01', role: '项目经理' };

describe('IPD Product Dev Flow (6 stages / 144 nodes / 17 reviews / 179 deliverables)', () => {
  let mock: ReturnType<typeof createSchemaEnforcingMockDb>;
  let db: Database;

  beforeEach(() => {
    mock = createSchemaEnforcingMockDb();
    db = mock as unknown as Database;
  });

  it('validates project list changes before writing and returns the locked snapshot with all six overrides', async () => {
    mock.collection({ name: 'users', fields: [{ name: 'nickname', type: 'string' }] });
    await mock.getCollection('users').model.create({ id: 41, nickname: '成员乙' });
    await mock.getCollection('rd_projects').model.create({
      work_item_id: 'LIST-A', name: '样例项目', source: 'meegle', data_source: 'live', lock_version: 4,
      template_key: PRODUCT_DEV_FLOW_TEMPLATE_KEY, stage: '立项', line_name: '历史线', is_key_project: false,
      raw_json: { project: { n: '样例项目', st: '立项', lv: '部门级' }, roadmap: { st: '立项' } },
    });
    const input = { projectId: 'LIST-A', expectedLockVersion: 4, localOnly: true } as const;
    for (const patch of [
      { name: '  ' }, { stage: '试产' }, { lpdtRoleCode: '目录外成员' },
      { projectLevel: 'company' as const, isKeyProject: false }, { productLine: '公研', lineName: '其他线' },
    ]) {
      await expect(updateIpdProject(db, { ...input, ...patch }, PDT_ACTOR)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    await expect(updateIpdProject(db, { ...input, name: ['demo', 'example.org'].join('@') }, PDT_ACTOR))
      .rejects.toMatchObject({ code: 'PII_VIOLATION' });
    const outsider = forProjectViewer(db, { userId: 'other', roles: ['rd_member'] });
    await expect(updateIpdProject(outsider, { ...input, name: '范围外' }, PDT_ACTOR))
      .rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    expect(mock._tables.get('rd_node_audit_logs')).toHaveLength(0);
    const { project } = await updateIpdProject(db, {
      ...input, name: '  新项目  ', productLine: '公研', projectLevel: 'company',
      projectCategory: '维护中', stage: '验证', lpdtRoleCode: '41',
    }, PDT_ACTOR);
    expect(project).toMatchObject({
      name: '新项目', lineName: '公研', stage: '验证', projectCategory: '维护中', lpdtRoleCode: '成员乙',
      isKeyProject: true, lockVersion: 5,
      localEditedFields: ['is_key_project', 'line_name', 'lpdt_role_code', 'name', 'project_category', 'stage'],
    });
    expect(mock._tables.get('rd_projects')![0].raw_json).toMatchObject({
      project: { n: '新项目', ln: '公研', lv: '公司级', st: '验证', category: '维护中', lpdtRoleCode: '成员乙' },
      roadmap: { lv: '公司级', st: '验证' },
    });
    await expect(updateIpdProject(db, { ...input, name: '过期修改' }, PDT_ACTOR)).rejects.toMatchObject({ status: 409 });
    expect(mock._tables.get('rd_node_audit_logs')).toHaveLength(1);
    const second = await updateIpdProject(db, { ...input, expectedLockVersion: 5, projectLevel: 'department' }, PDT_ACTOR);
    expect(second.project).toMatchObject({ isKeyProject: false, lockVersion: 6 });
    expect(mock._tables.get('rd_projects')![0].raw_json).toMatchObject({ project: { lv: '部门级' } });
  });

  describe('1. New Standard Template Definition & Cleanups', () => {
    it('loads 6 stages (13/17/24/25/43/22), 144 nodes, 13 summaries, 17 reviews, 179 deliverables, 14 roles', () => {
      expect(PRODUCT_DEV_FLOW_TEMPLATE.templateKey).toBe('ipd_product_dev_flow_20260923');
      expect(PRODUCT_DEV_FLOW_TEMPLATE.name).toBe('产品开发流程');
      expect(PRODUCT_DEV_FLOW_PHASES).toHaveLength(6);
      expect(PRODUCT_DEV_FLOW_NODES).toHaveLength(144);
      expect(PRODUCT_DEV_FLOW_NODES.filter((n) => n.isSummary)).toHaveLength(13);
      expect(PRODUCT_DEV_FLOW_NODES.filter((n) => n.nodeType === 'gate')).toHaveLength(17);
      expect(PRODUCT_DEV_FLOW_DELIVERABLES).toHaveLength(179);
      expect(PRODUCT_DEV_FLOW_ROLES).toHaveLength(14);

      const stageCounts = PRODUCT_DEV_FLOW_PHASES.map(
        (p) => PRODUCT_DEV_FLOW_NODES.filter((n) => n.phaseKey === p.key).length,
      );
      expect(stageCounts).toEqual([13, 17, 24, 25, 43, 22]);
    });

    it('cleans xx placeholders, fixes 4.17 typo, adds 5.24 -> 6.12 dependency, and has zero PII', () => {
      const serialized = JSON.stringify(PRODUCT_DEV_FLOW_TEMPLATE);
      expect(serialized).not.toMatch(/Axx|Bxx|xx客户/i);
      expect(serialized).not.toContain('销售一指禅');
      expect(scanZeroPiiStrict(PRODUCT_DEV_FLOW_TEMPLATE)).toEqual([]);

      const node27 = PRODUCT_DEV_FLOW_NODES.find((n) => n.code === '2.7');
      const node28 = PRODUCT_DEV_FLOW_NODES.find((n) => n.code === '2.8');
      const node31 = PRODUCT_DEV_FLOW_NODES.find((n) => n.code === '3.1');
      const node417 = PRODUCT_DEV_FLOW_NODES.find((n) => n.code === '4.17');
      const node524 = PRODUCT_DEV_FLOW_NODES.find((n) => n.code === '5.24');
      const node612 = PRODUCT_DEV_FLOW_NODES.find((n) => n.code === '6.12');

      expect(node27?.name).toBe('重点客户 A 需求调研');
      expect(node28?.name).toBe('重点客户 B 需求调研');
      expect(node31?.name).toBe('目标客户需求验证');
      expect(node417?.deliverables?.some((d) => d.includes('销售一纸禅'))).toBe(true);
      expect(node612?.predecessors).toContain('node_5_24');
      expect(node524?.successors).toContain('node_6_12');
    });

    it('serves all seven legacy phases for fresh and previously seeded templates', async () => {
      const expected = PROJECT_STAGES.map(({ key, label }, i) => ({ key, label, order: i + 1 }));
      expect(expected.map(p => IpdPhaseKeySchema.parse(p.key))).toEqual([
        'charter', 'concept', 'plan', 'develop', 'verify', 'pilot', 'release',
      ]);
      expect(DEFAULT_IPD_PDP_TEMPLATE.phases).toEqual(expected);
      expect(DEFAULT_IPD_PDP_TEMPLATE.nodes.at(-1)?.phaseKey).toBe('release');
      await seedIpdTemplatesAndPreReview(db);
      const stored = mock._tables.get('rd_ipd_templates')!.find(r => r.template_key === DEFAULT_IPD_TEMPLATE_KEY)!;
      expect(stored.phases_json).toEqual(expected);
      stored.phases_json = [...PRODUCT_DEV_FLOW_PHASES];
      const ctx: any = {};
      await createIpdEngineActions(db, {}).ipdTemplates(ctx, async () => {});
      const { templates, defaultTemplateKey } = ctx.body.data;
      expect(defaultTemplateKey).toBe(PRODUCT_DEV_FLOW_TEMPLATE_KEY);
      expect(templates[0].phases).toEqual(PRODUCT_DEV_FLOW_PHASES);
      expect(templates[7].templateKey).toBe('ipd_public_rd_task_v1');
      expect(templates[8].templateKey).toBe('ipd_v1_standard');
      expect(templates[8].phases).toEqual(expected);
      expect((await loadIpdTemplate(db, DEFAULT_IPD_TEMPLATE_KEY))?.phases).toEqual(expected);
      expect(stored.phases_json).toHaveLength(6);
    });

    it('defaults createNativeProject to ipd_product_dev_flow_20260923 while preserving legacy pdp_demo_v1', async () => {
      await seedIpdTemplatesAndPreReview(db);

      const newFlow = await createNativeProject(
        db,
        {
          workItemId: 'NAT-NEWFLOW-01',
          name: '新模板默认项目',
          lineName: '数采传感',
          grade: 'S',
        },
        PDT_ACTOR,
      );
      expect(newFlow.project.templateKey).toBe(PRODUCT_DEV_FLOW_TEMPLATE_KEY);
      expect(newFlow.nodes).toHaveLength(144);

      const legacyFlow = await createNativeProject(
        db,
        {
          workItemId: 'NAT-LEGACY-01',
          name: '旧模板保留项目',
          lineName: '数采传感',
          grade: 'S',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
        },
        PDT_ACTOR,
      );
      expect(legacyFlow.project.templateKey).toBe(DEFAULT_IPD_TEMPLATE_KEY);
      expect(legacyFlow.nodes).toHaveLength(24);
    });
  });

  describe('Native project creation', () => {
    const milestonePlannedEnds = {
      node_1_13: '2027-01-12', node_2_17: '2027-02-12', node_3_22: '2027-03-12',
      node_4_17: '2027-04-12', node_5_24: '2027-05-12', node_6_15: '2027-06-12',
    };
    const input = { name: '合成排期项目', lineName: '数采传感', grade: 'S' as const, milestonePlannedEnds };

    it('keeps a member’s new project private across invalidation and reads all six dates after commit', async () => {
      await seedIpdTemplatesAndPreReview(db);
      const actor = { userId: 'member-a', role: 'rd_member' };
      const viewer = { userId: actor.userId, roles: [actor.role], displayName: '成员甲' };
      const workItemId = 'NAT-BC-42';
      const projects = mock.getCollection('rd_projects').model;
      await projects.create({ work_item_id: 'NAT-BC-41', name: '其他项目', created_by_user_id: 'member-b' });
      const scoped = forProjectViewer(db, viewer);
      const nodes = mock.getCollection('rd_workflow_nodes').model;
      const insertNodes = nodes.bulkCreate.bind(nodes);
      const readProjects = projects.findAll.bind(projects);
      let committed = false;
      // The mock shares table storage. Outside the transaction only committed rows are visible.
      projects.findAll = async (opts: { transaction?: unknown; attributes?: string[] }) => {
        const rows = await readProjects(opts);
        if (opts?.transaction) return rows;
        if (opts?.attributes) expect(opts.attributes).toContain('created_by_user_id');
        return rows.filter((row: { work_item_id: string }) => committed || row.work_item_id !== workItemId);
      };
      nodes.bulkCreate = async (items: unknown[], opts: { transaction: object }) => {
        const rows = await insertNodes(items, opts);
        invalidateMembership();
        const concurrent = forProjectViewer(db, viewer);
        expect((await projectScope(concurrent)!.visible()).codes.has(workItemId)).toBe(false);
        expect(await projectScope(scoped)!.allows('rd_projects', { work_item_id: workItemId }, {})).toBe(false);
        return rows;
      };

      const result = await createNativeProject(scoped, { ...input, workItemId, lpdtRoleCode: '经理乙' }, actor);
      committed = true;
      expect(result.nodes).toHaveLength(144);
      expect(result.checklistItemCount).toBeGreaterThan(0);
      expect(result.auditLog.action).toBe('project_created');
      expect(projectScope(scoped)!.denied).toBe(false);
      const project = mock._tables.get('rd_projects')!.find(row => row.work_item_id === workItemId)!;
      expect(project).toMatchObject({
        lpdt_role_code: '经理乙', created_by_user_id: actor.userId, planned_release_date: milestonePlannedEnds.node_6_15,
      });
      project.raw_json = {};
      const stored = mock._tables.get('rd_workflow_nodes')!.filter(row => row.project_work_item_id === workItemId);
      expect(stored).toHaveLength(144);
      expect(stored.filter(row => row.planned_end !== null)).toHaveLength(6);
      for (const [nodeKey, date] of Object.entries(milestonePlannedEnds)) {
        expect(stored.find(row => row.node_key === nodeKey)).toMatchObject({ node_type: 'gate', planned_end: date });
      }
      const next = forProjectViewer(db, viewer);
      expect(await next.getCollection('rd_projects')!.model.findAll()).toMatchObject([{ work_item_id: workItemId }]);
      const detail = await loadIpdProjectDetail(next, workItemId);
      expect(detail.nodes).toHaveLength(144);
      const expected = Object.entries(milestonePlannedEnds).map(([nodeKey, plannedEnd]) => ({ nodeKey, plannedEnd }));
      expect(detail.project.planCompletionSummary?.stageBaselines).toMatchObject(expected);
      expect((await getStageBaseline(next, workItemId)).stageBaselines).toMatchObject(expected);
      const forbidden = { status: 403, code: 'PROJECT_FORBIDDEN' };
      await expect(loadIpdProjectDetail(next, 'NAT-BC-41')).rejects.toMatchObject(forbidden);
      await expect(createNativeProject(next, { ...input, workItemId: 'NAT-BC-41' }, actor)).rejects.toMatchObject(forbidden);
      const outsider = forProjectViewer(db, { userId: 'member-b', roles: [actor.role] });
      await expect(loadIpdProjectDetail(outsider, workItemId)).rejects.toMatchObject(forbidden);
    });

    it('preserves explicit release dates and ignores reviews absent from the selected template', async () => {
      await seedIpdTemplatesAndPreReview(db);
      const plannedReleaseDate = '2027-07-12';
      const legacy = await createNativeProject(db, { ...input, templateKey: DEFAULT_IPD_TEMPLATE_KEY, plannedReleaseDate }, PDT_ACTOR);
      expect(legacy.project.plannedReleaseDate).toBe(plannedReleaseDate);
      expect(legacy.nodes).toHaveLength(24);
      expect(legacy.nodes.every(node => node.plannedEnd === null)).toBe(true);
      const partial = await createNativeProject(db, {
        ...input, plannedReleaseDate, milestonePlannedEnds: { node_6_15: milestonePlannedEnds.node_6_15 },
      }, PDT_ACTOR);
      expect(partial.project.plannedReleaseDate).toBe(plannedReleaseDate);
      expect(partial.nodes.filter(node => node.plannedEnd)).toMatchObject([
        { nodeKey: 'node_6_15', plannedEnd: milestonePlannedEnds.node_6_15 },
      ]);
    });

    it('rejects invalid calendar dates, timestamp values and non-review keys before writing', async () => {
      const invalid: Record<string, string>[] = [
        { node_1_13: '2027-02-29' }, { node_1_13: '2027-03-01T12:00:00Z' }, { node_1_1: '2027-03-01' },
      ];
      for (const dates of invalid) {
        await expect(createNativeProject(db, { ...input, milestonePlannedEnds: dates }, PDT_ACTOR))
          .rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });
      }
      expect(mock._tables.get('rd_projects')).toHaveLength(0);
    });
  });

  describe('2. Node Skipped (不适用) Status & 13 Summary Parent Aggregation', () => {
    it('allows project manager to skip/restore child nodes and auto-aggregates summary parent progress', async () => {
      await seedIpdTemplatesAndPreReview(db);
      const created = await createNativeProject(
        db,
        {
          workItemId: 'NAT-SKIP-01',
          name: '跳过聚合测试项目',
          lineName: '声像噪声',
          grade: 'S',
        },
        PDT_ACTOR,
      );

      // Summary node 6.1 has 4 children: 6.1.1, 6.1.2, 6.1.3, 6.1.4
      const summary61Init = created.nodes.find((n) => n.nodeKey === 'node_6_1');
      expect(summary61Init?.isSummary).toBe(true);
      expect(summary61Init?.progressTotal).toBe(4);
      expect(summary61Init?.progressDone).toBe(0);

      // Project manager marks 6.1.4 as skipped (not applicable)
      const skipped = await updateWorkflowNode(
        db,
        {
          projectId: 'NAT-SKIP-01',
          nodeKey: 'node_6_1_4',
          expectedLockVersion: 1,
          status: 'skipped',
        },
        PROJECT_MANAGER_ACTOR,
      );
      expect(skipped.node.status).toBe('skipped');

      // Complete 6.1.1 -> summary 6.1 should now be 1/3 (excluding skipped 6.1.4)
      await updateWorkflowNode(
        db,
        { projectId: 'NAT-SKIP-01', nodeKey: 'node_6_1_1', expectedLockVersion: 1, status: 'in_progress' },
        PROJECT_MANAGER_ACTOR,
      );
      const finish = { projectId: 'NAT-SKIP-01', nodeKey: 'node_6_1_1', expectedLockVersion: 2, status: 'done' } as const;
      await expect(updateWorkflowNode(db, finish, PROJECT_MANAGER_ACTOR))
        .rejects.toMatchObject({ status: 409, code: 'REQUIRED_DELIVERABLES_PENDING' });
      await db.getCollection('rd_node_deliverables')!.model.create({
        project_work_item_id: finish.projectId, node_key: finish.nodeKey,
        deliverable_name: '硬件生产资料、PCB工艺文件等', is_required: true,
        artifact_kind: 'document', artifact_ref_id: 'hardware-docs', status: 'verified', last_verified_status: 'pass',
      });
      await updateWorkflowNode(db, finish, PROJECT_MANAGER_ACTOR);

      const nodeCol = db.getCollection('rd_workflow_nodes')!;
      const summaryAfterSkip = (await nodeCol.model.findOne({
        where: { project_work_item_id: 'NAT-SKIP-01', node_key: 'node_6_1' },
      })) as any;
      expect(summaryAfterSkip.progress_total).toBe(3);
      expect(summaryAfterSkip.progress_done).toBe(1);
      expect(summaryAfterSkip.status).toBe('in_progress');

      // Restore 6.1.4 back to not_started -> summary total returns to 4
      const restored = await updateWorkflowNode(
        db,
        {
          projectId: 'NAT-SKIP-01',
          nodeKey: 'node_6_1_4',
          expectedLockVersion: 2,
          status: 'not_started',
        },
        PROJECT_MANAGER_ACTOR,
      );
      expect(restored.node.status).toBe('not_started');

      const summaryAfterRestore = (await nodeCol.model.findOne({
        where: { project_work_item_id: 'NAT-SKIP-01', node_key: 'node_6_1' },
      })) as any;
      expect(summaryAfterRestore.progress_total).toBe(4);
      expect(summaryAfterRestore.progress_done).toBe(1);

      // Snapshot stage summary uses 6 stages and excludes skipped nodes
      const snap = await buildSnapshotFromDb(db, Date.now(), 'full');
      const proj = snap.projects.find((p) => p.id === 'NAT-SKIP-01');
      expect(proj?.templateKey).toBe(PRODUCT_DEV_FLOW_TEMPLATE_KEY);
      expect(proj?.stageSummaries).toHaveLength(6);
      expect(summarizeStages(snap.workflows['NAT-SKIP-01']!.nodes, PRODUCT_DEV_FLOW_TEMPLATE_KEY)).toHaveLength(6);
    });
  });

  describe('3. Parameterized Legacy Rematch, Soft Archive, 8 Business Tables & Rollback', () => {
    function registerBusinessTables(mockDb: ReturnType<typeof createSchemaEnforcingMockDb>) {
      const specs: Array<{ name: string; fk: string }> = [
        { name: 'rd_ipd_tasks', fk: 'project_id' },
        { name: 'rd_ipd_requirements', fk: 'project_id' },
        { name: 'rd_ipd_issues', fk: 'project_id' },
        { name: 'rd_ipd_risks', fk: 'project_id' },
        { name: 'rd_ipd_timesheets', fk: 'project_id' },
        { name: 'rd_product_project_links', fk: 'project_work_item_id' },
        { name: 'rd_project_weekly_snapshots', fk: 'project_id' },
      ];
      for (const spec of specs) {
        if (!mockDb.getCollection(spec.name)) {
          mockDb.collection({
            name: spec.name,
            fields: [
              { type: 'string', name: spec.fk, allowNull: true },
              { type: 'string', name: 'title', allowNull: true },
            ],
          });
        }
      }
    }

    it.each(['rd_member', 'PMO', 'PDT经理', 'LPDT'])('denies %s both operations before project lookup', async role => {
      const actor = { userId: 'u_member', role, authorizedRoles: ['admin'] };
      const denied = { code: 'ACTOR_UNAUTHORIZED', status: 403 };
      await expect(rematchLegacyProjectsToTemplate(db, { projectIds: ['UNKNOWN'] }, actor))
        .rejects.toMatchObject(denied);
      await expect(rollbackProjectTemplateRematch(db, { projectId: 'UNKNOWN' }, actor))
        .rejects.toMatchObject(denied);
    });

    it('maps all legacy stages accurately according to the 6-stage rule matrix', () => {
      expect(resolveLegacyStageMapping('立项').mappingRule).toBe('charter_to_stage1');
      expect(resolveLegacyStageMapping('概念').mappingRule).toBe('concept_to_stage2');
      expect(resolveLegacyStageMapping('计划').mappingRule).toBe('plan_to_stage3');
      expect(resolveLegacyStageMapping('开发EVT').mappingRule).toBe('develop_to_stage4');
      expect(resolveLegacyStageMapping('验证DVT').mappingRule).toBe('verify_to_stage5');
      expect(resolveLegacyStageMapping('试产PVT').mappingRule).toBe('pvt_to_stage6_front_half');
      expect(resolveLegacyStageMapping('发布MP', 'open', '进行中').mappingRule).toBe('mp_open_to_stage6_back_half');
      expect(resolveLegacyStageMapping('发布MP', 'done', '已结项').mappingRule).toBe('mp_closed_all_done');
    });

    it('supports dry-run, forward migration with soft-archive, 8 business tables zero-loss, and rollback', async () => {
      await seedIpdTemplatesAndPreReview(db);
      registerBusinessTables(mock);

      // Seed a legacy project at 试产PVT and another at 发布MP (进行中)
      const pvtProj = await createNativeProject(
        db,
        {
          workItemId: 'NAT-REMATCH-PVT',
          name: '合成试产存量项目',
          lineName: '数采传感',
          grade: 'S',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
        },
        PDT_ACTOR,
      );
      await db.getCollection('rd_projects')!.model.update(
        { stage: '试产PVT' },
        { where: { work_item_id: pvtProj.project.workItemId } },
      );

      // Seed rows in all 8 non-workflow business tables for NAT-REMATCH-PVT
      await db.getCollection('rd_ipd_tasks')!.model.create({ project_id: 'NAT-REMATCH-PVT', title: 'WBS-1' });
      await db.getCollection('rd_ipd_requirements')!.model.create({ project_id: 'NAT-REMATCH-PVT', title: 'REQ-1' });
      await db.getCollection('rd_ipd_issues')!.model.create({ project_id: 'NAT-REMATCH-PVT', title: 'BUG-1' });
      await db.getCollection('rd_ipd_risks')!.model.create({ project_id: 'NAT-REMATCH-PVT', title: 'RISK-1' });
      await db.getCollection('rd_prereview_runs')!.model.create({
        run_key: 'run_keep_1',
        project_work_item_id: 'NAT-REMATCH-PVT',
        node_key: 'gate_tr5',
        stage: 'DVT',
        status: 'completed',
        pass_count: 1,
        fail_count: 0,
        pending_count: 0,
        veto_failed_count: 0,
        summary_text: 'ok',
        trigger_role: 'PMO',
        started_at: new Date(),
      });
      await db.getCollection('rd_ipd_timesheets')!.model.create({ project_id: 'NAT-REMATCH-PVT', title: 'TS-1' });
      await db.getCollection('rd_product_project_links')!.model.create({ project_work_item_id: 'NAT-REMATCH-PVT', title: 'LINK-1' });
      await db.getCollection('rd_project_weekly_snapshots')!.model.create({ project_id: 'NAT-REMATCH-PVT', title: 'WK-1' });

      const projectRaw = () => mock._tables.get('rd_projects')!
        .find(row => row.work_item_id === pvtProj.project.workItemId)!.raw_json;
      const originalRaw = structuredClone(projectRaw());

      // 1. Default dryRun=true makes zero mutations
      const dryRes = await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-REMATCH-PVT'] },
        ADMIN_ACTOR,
      );
      expect(dryRes.dryRun).toBe(true);
      expect(dryRes.items[0]?.legacyNodesArchived).toBe(24);
      expect(dryRes.items[0]?.newNodesCreated).toBe(144);
      expect(dryRes.items[0]?.businessCountsBefore).toEqual({
        tasks: 1,
        requirements: 1,
        issues: 1,
        risks: 1,
        reviews: 1,
        timesheets: 1,
        bomAndFiles: 1,
        weeklySnapshots: 1,
      });
      expect(mock._tables.get('rd_workflow_nodes')!.filter((r) => r.project_work_item_id === 'NAT-REMATCH-PVT')).toHaveLength(24);

      // 2. Forward migration (dryRun=false)
      const execRes = await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-REMATCH-PVT'], dryRun: false, reason: '标准流程升级' },
        ADMIN_ACTOR,
      );
      expect(execRes.dryRun).toBe(false);
      expect(mock._locksAcquired).toContainEqual({
        table: 'rd_projects', where: { work_item_id: pvtProj.project.workItemId },
      });
      expect(projectRaw()).toMatchObject({
        workflowMeta: { stages: PRODUCT_DEV_FLOW_PHASES.map(phase => phase.label) },
      });
      expect(execRes.items[0]?.businessDataIntact).toBe(true);
      expect(execRes.items[0]?.businessCountsAfter).toEqual(execRes.items[0]?.businessCountsBefore);

      // Legacy 24 nodes soft-archived (zero physical DELETE), 144 new active nodes created -> 168 total rows
      const allNodesAfter = mock._tables
        .get('rd_workflow_nodes')!
        .filter((r) => r.project_work_item_id === 'NAT-REMATCH-PVT');
      const archivedLegacy = allNodesAfter.filter((r) => r.archived === true);
      const activeNew = allNodesAfter.filter((r) => r.archived !== true);
      expect(archivedLegacy).toHaveLength(24);
      expect(archivedLegacy.every((r) => r.legacy_snapshot_id === execRes.items[0]?.legacySnapshotId)).toBe(true);
      expect(activeNew).toHaveLength(144);

      // Verify PVT mapping: stages 1-5 done, 6.1.1 active (in_progress), 6.10 not_started
      expect(activeNew.find((r) => r.node_key === 'node_5_24')?.status).toBe('done');
      expect(activeNew.find((r) => r.node_key === 'node_6_1_1')?.status).toBe('in_progress');
      expect(activeNew.find((r) => r.node_key === 'node_6_10')?.status).toBe('not_started');

      // 3. Rollback restores legacy 24 nodes and keeps all 8 business tables intact
      const rbRes = await rollbackProjectTemplateRematch(
        db,
        { projectId: 'NAT-REMATCH-PVT', reason: '验收回滚测试' },
        ADMIN_ACTOR,
      );
      expect(rbRes.restoredTemplateKey).toBe(DEFAULT_IPD_TEMPLATE_KEY);
      expect(rbRes.restoredStage).toBe('试产PVT');
      expect(rbRes.restoredLegacyNodes).toBe(24);
      expect(rbRes.archivedRematchedNodes).toBe(144);
      expect(rbRes.businessDataIntact).toBe(true);
      expect(projectRaw()).toEqual(originalRaw);

      const activeAfterRb = mock._tables
        .get('rd_workflow_nodes')!
        .filter((r) => r.project_work_item_id === 'NAT-REMATCH-PVT' && r.archived !== true);
      expect(activeAfterRb).toHaveLength(24);
    });

    it('rejects mismatched rollback snapshot, incomplete legacy node snapshots, and duplicate PVT rematch without corrupting data', async () => {
      await seedIpdTemplatesAndPreReview(db);
      registerBusinessTables(mock);

      const pvtProj = await createNativeProject(
        db,
        {
          workItemId: 'NAT-REMATCH-GUARD',
          name: '重匹配防呆与回滚校验项目',
          lineName: '数采传感',
          grade: 'S',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
        },
        PDT_ACTOR,
      );
      await db.getCollection('rd_projects')!.model.update(
        { stage: '试产PVT' },
        { where: { work_item_id: pvtProj.project.workItemId } },
      );

      // Step 1: dryRun generates preview snapshot A
      const dryRes = await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-REMATCH-GUARD'], dryRun: true },
        ADMIN_ACTOR,
      );
      const snapshotA = dryRes.items[0]!.legacySnapshotId;

      // Step 2: real execution generates snapshot B
      const execRes = await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-REMATCH-GUARD'], dryRun: false },
        ADMIN_ACTOR,
      );
      const snapshotB = execRes.items[0]!.legacySnapshotId;
      expect(snapshotB).not.toBe(snapshotA);

      // Step 3: rollback with dryRun snapshot A must fail with 409 ROLLBACK_SNAPSHOT_MISMATCH and mutate nothing
      await expect(
        rollbackProjectTemplateRematch(
          db,
          { projectId: 'NAT-REMATCH-GUARD', legacySnapshotId: snapshotA },
          ADMIN_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ROLLBACK_SNAPSHOT_MISMATCH', status: 409 });

      const activeAfterBadRb = mock._tables
        .get('rd_workflow_nodes')!
        .filter((r) => r.project_work_item_id === 'NAT-REMATCH-GUARD' && r.archived !== true);
      expect(activeAfterBadRb).toHaveLength(144);
      const projAfterBadRb = mock._tables
        .get('rd_projects')!
        .find((r) => r.work_item_id === 'NAT-REMATCH-GUARD') as any;
      expect(projAfterBadRb.rematch_rollback_json?.legacySnapshotId).toBe(snapshotB);

      // Step 4: duplicate rematch on already-rematched PVT project (stage='发布') must fail with 409
      // and must NOT mark 6.1..6.9 as done or overwrite original rollback metadata
      await expect(
        rematchLegacyProjectsToTemplate(
          db,
          { projectIds: ['NAT-REMATCH-GUARD'], dryRun: false },
          ADMIN_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_ALREADY_ON_TARGET_TEMPLATE', status: 409 });

      const activeAfterDup = mock._tables
        .get('rd_workflow_nodes')!
        .filter((r) => r.project_work_item_id === 'NAT-REMATCH-GUARD' && r.archived !== true);
      expect(activeAfterDup).toHaveLength(144);
      expect(activeAfterDup.find((r) => r.node_key === 'node_6_1_1')?.status).toBe('in_progress');
      expect(activeAfterDup.find((r) => r.node_key === 'node_6_9')?.status).toBe('not_started');
      expect(activeAfterDup.find((r) => r.node_key === 'node_6_10')?.status).toBe('not_started');
      const projAfterDup = mock._tables
        .get('rd_projects')!
        .find((r) => r.work_item_id === 'NAT-REMATCH-GUARD') as any;
      expect(projAfterDup.rematch_rollback_json?.legacySnapshotId).toBe(snapshotB);
      expect(projAfterDup.rematch_rollback_json?.previousStage).toBe('试产PVT');

      // Step 5: if archived legacy snapshot rows are incomplete, rollback must abort without archiving active nodes
      const archivedRows = mock._tables
        .get('rd_workflow_nodes')!
        .filter((r) => r.project_work_item_id === 'NAT-REMATCH-GUARD' && r.legacy_snapshot_id === snapshotB);
      const originalFirstSnapshotId = archivedRows[0]!.legacy_snapshot_id;
      archivedRows[0]!.legacy_snapshot_id = 'corrupted_snapshot_id';

      await expect(
        rollbackProjectTemplateRematch(
          db,
          { projectId: 'NAT-REMATCH-GUARD', legacySnapshotId: snapshotB },
          ADMIN_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'ROLLBACK_SNAPSHOT_NODES_MISMATCH', status: 409 });

      expect(
        mock._tables
          .get('rd_workflow_nodes')!
          .filter((r) => r.project_work_item_id === 'NAT-REMATCH-GUARD' && r.archived !== true),
      ).toHaveLength(144);

      // Restore corrupted row and verify genuine rollback with snapshot B succeeds cleanly
      const corruptedRow = mock._tables
        .get('rd_workflow_nodes')!
        .find((r) => r.project_work_item_id === 'NAT-REMATCH-GUARD' && r.legacy_snapshot_id === 'corrupted_snapshot_id');
      expect(corruptedRow).toBeDefined();
      corruptedRow!.legacy_snapshot_id = originalFirstSnapshotId;
      const validRb = await rollbackProjectTemplateRematch(
        db,
        { projectId: 'NAT-REMATCH-GUARD', legacySnapshotId: snapshotB },
        ADMIN_ACTOR,
      );
      expect(validRb.restoredLegacyNodes).toBe(24);
      expect(validRb.restoredStage).toBe('试产PVT');
      expect(validRb.restoredTemplateKey).toBe(DEFAULT_IPD_TEMPLATE_KEY);

      // Restored legacy nodes must have residual archivedOriginalNodeKey / legacySnapshotId stripped from raw_json
      const restoredNodes = mock._tables
        .get('rd_workflow_nodes')!
        .filter((r) => r.project_work_item_id === 'NAT-REMATCH-GUARD' && r.archived !== true);
      expect(restoredNodes).toHaveLength(24);
      for (const row of restoredNodes) {
        const raw = (row.raw_json ?? {}) as Record<string, unknown>;
        expect(raw).not.toHaveProperty('archivedOriginalNodeKey');
        expect(raw).not.toHaveProperty('legacySnapshotId');
      }
    });

    it('uses native permissions and rollups for rematched nodes on a live project', async () => {
      await seedIpdTemplatesAndPreReview(db);
      registerBusinessTables(mock);
      const projectId = 'MEE-LIVE-01';
      await db.getCollection('rd_projects')!.model.create({
        work_item_id: projectId, name: '流程迁移样例', source: 'meegle', data_source: 'live',
        stage: '立项', grade: 'S', status: 'open', template_key: DEFAULT_IPD_TEMPLATE_KEY, lock_version: 1,
      });
      await db.getCollection('rd_workflow_nodes')!.model.create({
        project_work_item_id: projectId, node_key: 'legacy', source: 'meegle', lock_version: 1,
      });
      await rematchLegacyProjectsToTemplate(db, { projectIds: [projectId], dryRun: false }, ADMIN_ACTOR);
      const input = { projectId, nodeKey: 'node_6_1_4', expectedLockVersion: 1, status: 'skipped' as const };
      await expect(updateWorkflowNode(db, input, { userId: 'u_member', role: 'rd_member' }, 'rd_member'))
        .rejects.toMatchObject({ code: 'ACTOR_UNAUTHORIZED' });
      const result = await updateWorkflowNode(db, input, PROJECT_MANAGER_ACTOR);
      expect(result.node).toMatchObject({ status: 'skipped', source: 'native', lockVersion: 2 });
      expect(result.node.syncState).toBeUndefined();
      expect(await db.getCollection('rd_workflow_nodes')!.model.findOne({
        where: { project_work_item_id: projectId, node_key: 'node_6_1' },
      })).toMatchObject({ progress_total: 3 });
    });

    it('allows node skip/status transitions on rematched meegle projects while preserving PR #194 row-level ACL and blocking non-rematched meegle projects', async () => {
      await seedIpdTemplatesAndPreReview(db);
      registerBusinessTables(mock);

      // Seed a meegle project on legacy template + a rematched meegle project on new template
      await createNativeProject(
        db,
        {
          workItemId: 'NAT-MEE-SKIP-01',
          name: '重匹配飞书项目',
          lineName: '数采传感',
          grade: 'S',
          templateKey: DEFAULT_IPD_TEMPLATE_KEY,
        },
        PDT_ACTOR,
      );
      await db.getCollection('rd_projects')!.model.update(
        { source: 'meegle', project_members: ['项目经理甲'] },
        { where: { work_item_id: 'NAT-MEE-SKIP-01' } },
      );

      // Before rematch: meegle project is still readonly (409 PROJECT_READONLY_MEEGLE)
      await expect(
        updateWorkflowNode(
          db,
          { projectId: 'NAT-MEE-SKIP-01', nodeKey: 'charter_biz_brief', expectedLockVersion: 1, status: 'skipped' },
          PROJECT_MANAGER_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_READONLY_MEEGLE', status: 409 });

      // Rematch to new workbench template (source remains 'meegle')
      await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-MEE-SKIP-01'], dryRun: false },
        ADMIN_ACTOR,
      );

      // Now skip, restore, and status transition succeed on the rematched meegle project
      const skipped = await updateWorkflowNode(
        db,
        { projectId: 'NAT-MEE-SKIP-01', nodeKey: 'node_6_1_4', expectedLockVersion: 1, status: 'skipped' },
        PROJECT_MANAGER_ACTOR,
      );
      expect(skipped.node.status).toBe('skipped');

      const restored = await updateWorkflowNode(
        db,
        { projectId: 'NAT-MEE-SKIP-01', nodeKey: 'node_6_1_4', expectedLockVersion: 2, status: 'not_started' },
        PROJECT_MANAGER_ACTOR,
      );
      expect(restored.node.status).toBe('not_started');

      const started = await updateWorkflowNode(
        db,
        { projectId: 'NAT-MEE-SKIP-01', nodeKey: 'node_6_1_4', expectedLockVersion: 3, status: 'in_progress' },
        PROJECT_MANAGER_ACTOR,
      );
      expect(started.node.status).toBe('in_progress');

      // PR #194 row-level ACL: non-member scoped DB denies access to NAT-MEE-SKIP-01 with 403 PROJECT_FORBIDDEN
      const outsiderDb = forProjectViewer(db, { userId: 'u_outsider', displayName: '非成员乙', roles: ['rd_member'] });
      await expect(
        updateWorkflowNode(
          outsiderDb,
          { projectId: 'NAT-MEE-SKIP-01', nodeKey: 'node_6_1_4', expectedLockVersion: 4, status: 'done' },
          PROJECT_MANAGER_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN', status: 403 });
      expect(projectScope(outsiderDb)?.denied).toBe(true);
    });

    it('enforces requireTemplateName & excludeTest rematch guards and supports batch projectIds rollback', async () => {
      await seedIpdTemplatesAndPreReview(db);
      registerBusinessTables(mock);

      for (const id of ['NAT-BATCH-A', 'NAT-BATCH-B', 'NAT-BATCH-TEST']) {
        await createNativeProject(
          db,
          {
            workItemId: id,
            name: `批量合成项目-${id}`,
            lineName: '数采传感',
            grade: 'S',
            templateKey: DEFAULT_IPD_TEMPLATE_KEY,
          },
          PDT_ACTOR,
        );
      }
      await db.getCollection('rd_projects')!.model.update(
        { template_name: '产品开发流程' },
        { where: { work_item_id: 'NAT-BATCH-A' } },
      );
      await db.getCollection('rd_projects')!.model.update(
        { template_name: '产品开发流程' },
        { where: { work_item_id: 'NAT-BATCH-B' } },
      );
      await db.getCollection('rd_projects')!.model.update(
        { template_name: '产品开发流程', raw_json: { tst: 1 } },
        { where: { work_item_id: 'NAT-BATCH-TEST' } },
      );

      // Guard 1: excludeTest defaults to true and rejects test project
      await expect(
        rematchLegacyProjectsToTemplate(
          db,
          { projectIds: ['NAT-BATCH-TEST'], dryRun: true },
          ADMIN_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_TEST_EXCLUDED', status: 409 });

      // Explicit excludeTest: false allows dryRun on test project
      const testAllowed = await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-BATCH-TEST'], dryRun: true, excludeTest: false },
        ADMIN_ACTOR,
      );
      expect(testAllowed.processedCount).toBe(1);

      // Guard 2: requireTemplateName rejects mismatched template_name
      await expect(
        rematchLegacyProjectsToTemplate(
          db,
          { projectIds: ['NAT-BATCH-A'], dryRun: true, requireTemplateName: '其他模板' },
          ADMIN_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'PROJECT_TEMPLATE_NAME_MISMATCH', status: 409 });

      // Matching requireTemplateName succeeds for batch rematch
      const batchRematch = await rematchLegacyProjectsToTemplate(
        db,
        { projectIds: ['NAT-BATCH-A', 'NAT-BATCH-B'], dryRun: false, requireTemplateName: '产品开发流程', excludeTest: true },
        ADMIN_ACTOR,
      );
      expect(batchRematch.processedCount).toBe(2);

      // Batch rollback via projectIds restores both projects and cleans raw_json metadata
      const batchRb = await rollbackProjectTemplateRematch(
        db,
        { projectIds: ['NAT-BATCH-A', 'NAT-BATCH-B'], reason: '批量回滚验收' },
        ADMIN_ACTOR,
      );
      expect(batchRb.dryRun).toBe(false);
      expect(batchRb.processedCount).toBe(2);
      expect(batchRb.items.map((i) => i.projectId)).toEqual(['NAT-BATCH-A', 'NAT-BATCH-B']);
      for (const pid of ['NAT-BATCH-A', 'NAT-BATCH-B']) {
        const activeNodes = mock._tables
          .get('rd_workflow_nodes')!
          .filter((r) => r.project_work_item_id === pid && r.archived !== true);
        expect(activeNodes).toHaveLength(24);
        for (const row of activeNodes) {
          const raw = (row.raw_json ?? {}) as Record<string, unknown>;
          expect(raw).not.toHaveProperty('archivedOriginalNodeKey');
          expect(raw).not.toHaveProperty('legacySnapshotId');
        }
      }
    });
  });

  describe('4. Old DB Upgrade Safety (Zero SQLSTATE 23502)', () => {
    it('ensures all newly added DB columns are allowNull: true with interface + uiSchema.title and nullable DDL', () => {
      const newProjectFields = ['rematch_rollback_json'];
      const newNodeFields = [
        'parent_node_key',
        'is_summary',
        'plan_level',
        'archived',
        'legacy_snapshot_id',
      ];

      for (const name of newProjectFields) {
        const field = RD_PROJECTS_ADDITIVE_FIELDS.find((f) => f.name === name);
        expect(field, `missing project field ${name}`).toBeDefined();
        expect(field?.allowNull).toBe(true);
        expect(field?.interface).toBeTruthy();
        expect(field?.uiSchema?.title).toBeTruthy();
      }

      for (const name of newNodeFields) {
        const field = RD_WORKFLOW_NODES_ADDITIVE_FIELDS.find((f) => f.name === name);
        expect(field, `missing node field ${name}`).toBeDefined();
        expect(field?.allowNull).toBe(true);
        expect(field?.interface).toBeTruthy();
        expect(field?.uiSchema?.title).toBeTruthy();
      }

      const newColumns = [...newProjectFields, ...newNodeFields];
      for (const col of newColumns) {
        const stmt = IPD_ADDITIVE_MIGRATION_SQL.find((s) => s.includes(`ADD COLUMN IF NOT EXISTS ${col}`));
        expect(stmt, `missing ALTER TABLE for ${col}`).toBeDefined();
        expect(stmt).not.toMatch(/NOT NULL/i);
      }
    });
  });
});
