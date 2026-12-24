import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings, notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { notification, type NotificationInput } from '../../workbench-shell/src/shared/notifications';
import { AI_PREREVIEW_STAGE_CODES } from '../src/shared/ai-prereview';
import { DEFAULT_IPD_NODE_REVIEW_ROLES, DEFAULT_IPD_REVIEW_ROLES } from '../src/shared/ipd';
import { configCollections } from '../src/server/admin-config/collections';
import { registerAiPrereviewCollections } from '../src/server/ai-prereview/collections';
import { FORMAL_REVIEW_COLLECTIONS } from '../src/server/ipd/agent-collections';
import { registerDeliverableDomain } from '../src/server/ipd/deliverable-attachments';
import { getFormalReview, signFormalReview, startFormalReview } from '../src/server/ipd/formal-review';
import { rounds, signatures } from '../src/server/ipd/formal-review-state';
import { getProjectTeam, saveProjectTeam } from '../src/server/ipd/project-team-service';
import {
  getReviewRolePolicy,
  PROJECT_TEAM_COLLECTION,
  saveReviewRolePolicy,
} from '../src/server/ipd/review-role-policy-service';
import { listIpdTemplatesAdmin } from '../src/server/ipd/template-admin-service';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { forProjectViewer } from '../src/server/project-scope';
import { makeAccessCtx } from './fixtures/access-control-db';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pmoActor = { userId: '7', role: 'PMO', roles: ['rd_pmo'] };
const memberActor = { userId: '8', role: 'rd_member', roles: ['rd_member'] };
const reviewer2Actor = { userId: '9', role: 'rd_member', roles: ['rd_member'] };
const viewerActor = { userId: '10', role: 'rd_viewer', roles: ['rd_viewer'] };

async function setupFixture(nodeKey: (typeof AI_PREREVIEW_STAGE_CODES)[number] = 'node_1_13') {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  registerAiPrereviewCollections(db);
  for (const def of configCollections) db.collection(def);
  const model = (table: string) => db.getCollection(table)!.model;
  const rows = (table: string) => mock._tables.get(table)!;

  const projectId = 'PRJ-875';
  const foreignProjectId = 'PRJ-OTHER';
  const [template] = await listIpdTemplatesAdmin(db);

  const project = await model('rd_projects').create({
    work_item_id: projectId,
    name: '示例声学项目',
    source: 'native',
    status: 'open',
    template_key: template.templateKey,
    project_members: [{ userId: '7' }, { userId: '8' }, { userId: '9' }],
  });
  await model('rd_projects').create({
    work_item_id: foreignProjectId,
    name: '外部隔离项目',
    source: 'native',
    status: 'open',
    template_key: template.templateKey,
    project_members: [{ userId: '99' }],
  });

  await model('rd_workflow_nodes').create({
    project_work_item_id: projectId,
    node_key: nodeKey,
    name: '市场立项评审',
    node_type: 'gate',
    status: 'in_progress',
    lock_version: 1,
    source: 'native',
    raw_json: { preReviewStage: '立项', deliverables: ['市场立项评审决议'] },
  });

  for (const userId of ['7', '8', '9', '10', '11', '12']) {
    const roleName = userId === '7' ? 'rd_pmo' : userId === '10' ? 'rd_viewer' : 'rd_member';
    await model('rolesUsers').create({ userId, roleName });
  }

  for (const item_key of ['c_veto', 'c_reg']) {
    await model('rd_prereview_checklists').create({
      project_work_item_id: projectId,
      node_key: nodeKey,
      item_key,
      title: item_key === 'c_veto' ? '立项商业价值核验' : '市场需求完整性',
      is_veto: item_key === 'c_veto',
      verdict: 'pass',
    });
  }

  await model('rd_ai_prereview_runs').create({
    project_id: project.id,
    project_code: projectId,
    stage_code: nodeKey,
    overall_verdict: 'ready',
    veto_fail_count: 0,
    mandatory_missing_count: 0,
    readiness_score: 96,
    created_at: new Date(1000),
  });

  const app = { resourceManager: {} };
  const send = vi.fn(async (message: NotificationInput) => {
    notification.parse(message);
    return { id: 'notice', status: 'sent' as const, retryCount: 0 };
  });
  notificationBindings(app).service = {
    send,
    dispatchDue: vi.fn(),
    handleApproval: vi.fn(),
    resolveEffectiveApprover: vi.fn(),
    resolveUserChannelIdentity: vi.fn(),
    upsertUserChannelIdentity: vi.fn(),
  };

  const files = db.collection({
    name: 'sw_attachments',
    fields: ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
      .map(name => ({ name, type: 'string' })),
  }).model;
  const store = new Map<string, Buffer>();
  const unregister = registerDeliverableDomain(app.resourceManager, db);
  attachmentBindings(app).service = {
    register: async (_, upload) => {
      const id = randomUUID();
      store.set(id, Buffer.from(upload.contentBase64, 'base64'));
      await files.create({
        id,
        filename: upload.filename,
        entity_type: upload.entityType,
        entity_id: upload.entityId,
        domain: upload.domain,
        visibility: upload.visibility,
        deleted_at: null,
      });
      return { ...upload, id } as any;
    },
    delete: vi.fn(async (_ctx, { id }) => {
      store.delete(id);
      return { id };
    }),
    list: vi.fn(),
    thumbnail: vi.fn(),
    get: vi.fn(),
  };

  return { db, app, send, rows, model, projectId, foreignProjectId, nodeKey, store, unregister };
}

describe('Issue #875 Batch 1 后端底座：项目团队、评审角色配置与正式评审流转', () => {
  it('所有新 PG 索引均显式命名且长度 <= 55 字节', () => {
    const teamCol = FORMAL_REVIEW_COLLECTIONS.find(c => c.name === PROJECT_TEAM_COLLECTION) as any;
    expect(teamCol).toBeTruthy();
    expect(Array.isArray(teamCol.indexes)).toBe(true);
    expect(teamCol.indexes.length).toBeGreaterThan(0);
    for (const idx of teamCol.indexes) {
      expect(typeof idx.name).toBe('string');
      expect(idx.name.length).toBeGreaterThan(0);
      expect(Buffer.byteLength(idx.name, 'utf8')).toBeLessThanOrEqual(55);
    }
  });

  it('项目团队成员支持每角色一人或多人读写、去重、审计、ProjectScope 隔离与只读角色拦截', async () => {
    const { db, rows, projectId, foreignProjectId, unregister } = await setupFixture();
    try {
      const saved = await saveProjectTeam(db, {
        projectId,
        members: [
          { roleKey: 'product_line_owner', userId: '8', memberId: 'M-8', displayName: '张伟' },
          { roleKey: 'system_engineer', userId: '9', memberId: 'M-9', displayName: '李娜' },
          { roleKey: 'system_engineer', userId: '11', memberId: 'M-11', displayName: '王磊' },
          // duplicate entry should be deduplicated
          { roleKey: 'system_engineer', userId: '9', memberId: 'M-9', displayName: '李娜' },
        ],
      }, pmoActor);

      expect(saved.members).toHaveLength(3);
      expect(saved.roles.find(r => r.roleKey === 'system_engineer')?.members).toHaveLength(2);
      expect(saved.members[0].roleName).toBe('产品线负责人');
      expect(rows('rd_node_audit_logs')).toHaveLength(1);
      expect(rows('rd_node_audit_logs')[0].action).toBe('project_team_saved');

      const fetched = await getProjectTeam(db, { projectId });
      expect(fetched.members.map(m => m.userId)).toEqual(['8', '9', '11']);

      // Member added via team binding gains ProjectScope visibility for that project,
      // while remaining blocked (403) on foreign projects
      const scopedUser11 = forProjectViewer(db, { userId: '11', roles: ['rd_member'] });
      const visible = await getProjectTeam(scopedUser11, { projectId });
      expect(visible.members).toHaveLength(3);
      await expect(getProjectTeam(scopedUser11, { projectId: foreignProjectId }))
        .rejects.toMatchObject({ status: 403 });
      await expect(saveProjectTeam(scopedUser11, { projectId: foreignProjectId, members: [] }, { userId: '11', role: 'rd_member', roles: ['rd_member'] }))
        .rejects.toMatchObject({ status: 403 });

      // Read-only viewer cannot save team members
      await expect(saveProjectTeam(db, { projectId, members: [] }, viewerActor))
        .rejects.toMatchObject({ status: 403 });
    } finally {
      unregister();
    }
  });

  it('评审角色字典与 8 个核心节点预设配置：全研发可读、仅管理员/PMO 可写持久化并支持乐观锁', async () => {
    const { db, unregister } = await setupFixture();
    try {
      const initial = await getReviewRolePolicy(db);
      expect(initial.version).toBe(0);
      expect(initial.roles.length).toBe(DEFAULT_IPD_REVIEW_ROLES.length);
      expect(Object.keys(initial.nodePolicies).sort()).toEqual([...AI_PREREVIEW_STAGE_CODES].sort());
      expect(initial.nodePolicies.node_1_13).toEqual([
        'product_line_owner',
        'general_manager',
        'sales',
        'project_manager',
        'marketing_manager',
        'product_manager',
        'system_engineer',
      ]);

      // Non-admin/PMO rejected with 403
      await expect(saveReviewRolePolicy(db, {
        roles: initial.roles,
        nodePolicies: initial.nodePolicies,
      }, memberActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_POLICY_FORBIDDEN' });

      // PMO can update and persist
      const updated = await saveReviewRolePolicy(db, {
        roles: [...initial.roles, { roleKey: 'compliance_rep', roleName: '合规代表', enabled: true, sortOrder: 180 }],
        nodePolicies: {
          ...DEFAULT_IPD_NODE_REVIEW_ROLES,
          node_1_13: ['product_line_owner', 'project_manager', 'system_engineer', 'compliance_rep'],
        },
        expectedVersion: 0,
      }, pmoActor);
      expect(updated.version).toBe(1);
      expect(updated.nodePolicies.node_1_13).toContain('compliance_rep');

      const reloaded = await getReviewRolePolicy(db);
      expect(reloaded.version).toBe(1);
      expect(reloaded.nodePolicies.node_1_13).toEqual([
        'product_line_owner', 'project_manager', 'system_engineer', 'compliance_rep',
      ]);

      // Stale expectedVersion returns 409 conflict
      await expect(saveReviewRolePolicy(db, {
        roles: updated.roles,
        nodePolicies: updated.nodePolicies,
        expectedVersion: 0,
      }, pmoActor)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

      // Action-level check: rd_viewer can GET policy, cannot POST policy
      const actions = createIpdEngineActions(db);
      const getCtx = makeAccessCtx(db, { user: { id: 10 }, currentRole: 'rd_viewer' });
      getCtx.request.method = 'GET';
      await actions.ipdReviewRolePolicyGet(getCtx, async () => {});
      expect(getCtx.status).toBe(200);
      expect((getCtx.body as any).data.version).toBe(1);

      const postCtx = makeAccessCtx(db, {
        user: { id: 8 },
        currentRole: 'rd_member',
        body: { roles: updated.roles, nodePolicies: updated.nodePolicies },
      });
      postCtx.request.method = 'POST';
      await actions.ipdReviewRolePolicySave(postCtx, async () => {});
      expect(postCtx.status).toBe(403);
    } finally {
      unregister();
    }
  });

  it('ipdFormalReviewGet 预填充自动按角色从项目团队带出评审人；overallDecision=pass 进入会签并聚合发卡与第 5 步自动归档', async () => {
    const { db, app, send, rows, projectId, nodeKey, store, unregister } = await setupFixture('node_1_13');
    try {
      await saveProjectTeam(db, {
        projectId,
        members: [
          { roleKey: 'product_line_owner', userId: '8', displayName: '张伟' },
          { roleKey: 'system_engineer', userId: '9', displayName: '李娜' },
          { roleKey: 'project_manager', userId: '8', displayName: '张伟' },
        ],
      }, pmoActor);

      // Prefill before any round exists
      const prefill = await getFormalReview(db, { projectId, nodeKey, prefill: true }, pmoActor);
      expect(prefill.status).toBe('not_started');
      expect(prefill.roundNo).toBe(0);
      expect(prefill.presetRoleReviewers.map(r => r.roleKey)).toEqual(DEFAULT_IPD_NODE_REVIEW_ROLES.node_1_13);
      expect(prefill.presetRoleReviewers.find(r => r.roleKey === 'product_line_owner')?.reviewers).toEqual([
        { userId: '8', memberId: null, displayName: '张伟' },
      ]);
      expect(prefill.presetRoleReviewers.find(r => r.roleKey === 'system_engineer')?.reviewers).toEqual([
        { userId: '9', memberId: null, displayName: '李娜' },
      ]);

      // Start formal review with roleAssessments + overallDecision: 'pass' + reviewTodos (no manual assignments needed)
      const started = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: 1,
        overallDecision: 'pass',
        roleAssessments: [
          {
            roleKey: 'product_line_owner',
            reviewers: [{ userId: '8', displayName: '张伟' }],
            decision: 'yes',
          },
          {
            roleKey: 'system_engineer',
            reviewerIds: ['9'],
            reviewers: [{ userId: '9', displayName: '李娜' }],
            decision: 'yes',
          },
          {
            roleKey: 'project_manager',
            reviewerIds: ['8'],
            decision: 'yes',
          },
        ],
        reviewTodos: [
          { text: '补充关键器件交期评估', owner: '李娜', dueDate: '2026-12-30' },
        ],
      }, pmoActor, app);

      expect(started.roundNo).toBe(1);
      expect(started.overallDecision).toBe('pass');
      expect(started.reviewStepStatus).toBe('signoff');
      // Unique reviewers aggregated: user 8 and user 9 -> 2 Feishu cards
      expect(started.notifications).toMatchObject({ sent: 2, failed: 0 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(rows(signatures)).toHaveLength(4); // 2 criteria x 2 unique reviewers

      // Anti-proxy-signing still enforced
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, itemKey: 'c_veto', verdict: 'pass', reviewerUserId: '8',
      }, reviewer2Actor)).rejects.toMatchObject({ status: 403 });

      // Complete signoff -> step 5 auto summary & archive
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, itemKey: 'c_veto', verdict: 'pass' }, memberActor);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, itemKey: 'c_reg', verdict: 'pass' }, memberActor);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, itemKey: 'c_veto', verdict: 'pass' }, reviewer2Actor);
      const finished = await signFormalReview(db, { projectId, nodeKey, roundNo: 1, itemKey: 'c_reg', verdict: 'pass' }, reviewer2Actor);

      expect(finished.report?.passed).toBe(true);
      expect(rows('rd_workflow_nodes')[0].status).toBe('done');
      expect(store.size).toBe(1);

      const detail = await getFormalReview(db, { roundId: started.roundId }, pmoActor);
      expect(detail.overallDecision).toBe('pass');
      expect(detail.reviewTodos).toEqual([{ text: '补充关键器件交期评估', owner: '李娜', dueDate: '2026-12-30' }]);
      expect(detail.presetRoleReviewers.length).toBe(7);
    } finally {
      unregister();
    }
  });

  it('overallDecision=fail 不进入会签、不发飞书卡片、持久化不通过结论与评审待办，并回退至 2. 实时预审，整改后可重审通过', async () => {
    const { db, app, send, rows, projectId, nodeKey, unregister } = await setupFixture('node_1_13');
    try {
      const failed = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: 1,
        overallDecision: 'fail',
        roleAssessments: [
          { roleKey: 'product_line_owner', reviewerIds: ['8'], decision: 'yes' },
          { roleKey: 'system_engineer', reviewerIds: ['9'], decision: 'no' },
        ],
        reviewTodos: '1. 补充系统架构风险分析\n2. 核对目标成本区间',
      }, pmoActor, app);

      expect(failed.roundNo).toBe(1);
      expect(failed.status).toBe('returned');
      expect(failed.overallDecision).toBe('fail');
      expect(failed.reviewStepStatus).toBe('prereview');
      expect(failed.notifications).toEqual({ sent: 0, failed: 0, queued: 0, suppressed: 0 });
      expect(send).not.toHaveBeenCalled();
      expect(rows(signatures)).toHaveLength(0);
      expect(rows(rounds)).toHaveLength(1);
      expect(rows(rounds)[0].status).toBe('returned');
      expect(rows('rd_workflow_nodes')[0].status).toBe('in_progress');
      expect((rows('rd_workflow_nodes')[0].raw_json as any).reviewStepStatus).toBe('prereview');

      const detail = await getFormalReview(db, { projectId, nodeKey }, pmoActor);
      expect(detail.status).toBe('returned');
      expect(detail.overallDecision).toBe('fail');
      expect(detail.reviewStepStatus).toBe('prereview');
      expect(detail.reviewTodos).toEqual([
        { text: '1. 补充系统架构风险分析' },
        { text: '2. 核对目标成本区间' },
      ]);
      expect(detail.roleAssessments?.find(r => r.roleKey === 'system_engineer')?.decision).toBe('no');

      // After rectification, round 2 with overallDecision: 'pass' succeeds and enters signoff
      const round2 = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: failed.nodeLockVersion,
        overallDecision: 'pass',
        roleAssessments: [
          { roleKey: 'product_line_owner', reviewerIds: ['8'], decision: 'yes' },
          { roleKey: 'system_engineer', reviewerIds: ['9'], decision: 'yes' },
        ],
      }, pmoActor, app);

      expect(round2.roundNo).toBe(2);
      expect(round2.reviewStepStatus).toBe('signoff');
      expect(round2.notifications).toMatchObject({ sent: 2, failed: 0 });
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      unregister();
    }
  });

  it('第 3 步仅定人发起不预选结论，第 4 步按角色本人 √ 是/× 否表决并由有权角色提交整体通过归档或不通过退回第 2 步', async () => {
    const { db, app, send, rows, projectId, nodeKey, store, unregister } = await setupFixture('node_1_13');
    try {
      // Step 3: Start without per-role decision or overallDecision
      const started = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: 1,
        roleAssessments: [
          { roleKey: 'product_line_owner', reviewers: [{ userId: '8', displayName: '张伟' }] },
          { roleKey: 'system_engineer', reviewers: [{ userId: '9', displayName: '李娜' }] },
        ],
      }, pmoActor, app);

      expect(started.roundNo).toBe(1);
      expect(started.status).toBe('pending');
      expect(started.reviewStepStatus).toBe('signoff');
      expect(started.roleAssessments?.every(r => r.decision === 'pending')).toBe(true);
      expect(send).toHaveBeenCalledTimes(2);

      // getFormalReview decorates mine / myDecision / canConclude per actor
      const pmoView = await getFormalReview(db, { roundId: started.roundId }, pmoActor);
      expect(pmoView.canConclude).toBe(true);
      expect(pmoView.roleAssessments?.every(r => r.mine === false && r.decision === 'pending')).toBe(true);

      const reviewer1View = await getFormalReview(db, { roundId: started.roundId }, memberActor);
      expect(reviewer1View.canConclude).toBe(false);
      expect(reviewer1View.roleAssessments?.find(r => r.roleKey === 'product_line_owner')?.mine).toBe(true);
      expect(reviewer1View.roleAssessments?.find(r => r.roleKey === 'system_engineer')?.mine).toBe(false);

      // Strict self-only voting: initiator & other reviewers rejected with 403
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes',
      }, pmoActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes',
      }, reviewer2Actor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes', reviewerUserId: '8',
      }, reviewer2Actor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });

      // Bound reviewers save their own √ 是 / × 否 votes
      const vote1 = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes',
      }, memberActor);
      expect(vote1.report).toBeNull();
      expect(vote1.roleAssessments?.find(r => r.roleKey === 'product_line_owner')?.decision).toBe('yes');

      const vote2 = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'system_engineer', decision: 'no',
      }, reviewer2Actor);
      expect(vote2.report).toBeNull();
      expect(vote2.roleAssessments?.find(r => r.roleKey === 'system_engineer')?.decision).toBe('no');

      // Regular reviewer cannot submit overall conclusion
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'fail', reviewTodos: '补充热设计方案',
      }, memberActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });

      // PMO submits overall fail + reviewTodos -> returns to Step 2 prereview
      const concludedFail = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'fail', reviewTodos: '补充热设计方案\n核对成本目标',
      }, pmoActor);
      expect(concludedFail.status).toBe('returned');
      expect(concludedFail.overallDecision).toBe('fail');
      expect(concludedFail.reviewStepStatus).toBe('prereview');
      expect(concludedFail.reviewTodos).toEqual([{ text: '补充热设计方案' }, { text: '核对成本目标' }]);
      expect(rows('rd_workflow_nodes')[0].status).toBe('in_progress');
      expect((rows('rd_workflow_nodes')[0].raw_json as any).reviewStepStatus).toBe('prereview');

      // Round 2: start again -> both vote yes -> PMO concludes pass -> Step 5 auto-archive & node done
      const round2 = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: concludedFail.nodeLockVersion,
        roleAssessments: [
          { roleKey: 'product_line_owner', reviewers: [{ userId: '8', displayName: '张伟' }] },
          { roleKey: 'system_engineer', reviewers: [{ userId: '9', displayName: '李娜' }] },
        ],
      }, pmoActor, app);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 2, roleKey: 'product_line_owner', decision: 'yes' }, memberActor);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 2, roleKey: 'system_engineer', decision: 'yes' }, reviewer2Actor);

      const concludedPass = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 2, overallDecision: 'pass', reviewTodos: '跟踪样机验证排期',
      }, pmoActor);
      expect(concludedPass.status).toBe('passed');
      expect(concludedPass.reviewStepStatus).toBe('summary');
      expect(concludedPass.report?.passed).toBe(true);
      expect(rows('rd_workflow_nodes')[0].status).toBe('done');
      expect(store.size).toBe(1);
    } finally {
      unregister();
    }
  });
});
