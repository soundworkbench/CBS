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
    raw_json: { preReviewStage: '立项', deliverables: ['任务书评审决议'] },
  });

  const users = db.collection({ name: 'users', fields: [] }).model;
  for (const userId of ['7', '8', '9', '10', '11', '12']) {
    await users.create({ id: Number(userId) });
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

describe('Item #1287 评审人职责冲突策略', () => {
  const conflictRoles = [
    { roleKey: 'product_line_owner', reviewers: [{ userId: '7', displayName: '张鑫' }] },
    { roleKey: 'project_manager', reviewers: [{ userId: '7', displayName: '张鑫' }, { userId: '8', displayName: '张伟' }] },
    { roleKey: 'system_engineer', reviewers: [{ userId: '9', displayName: '李娜' }] },
  ];
  const conflictDisclosures = [
    { userId: '7', displayName: '张鑫', reasons: ['initiator', 'deliverable_uploader'],
      roleKeys: ['product_line_owner', 'project_manager'], roleNames: ['产品线负责人', '项目经理'] },
    { userId: '8', displayName: '张伟', reasons: ['veto_checker'],
      roleKeys: ['project_manager'], roleNames: ['项目经理'] },
  ];

  async function conflictFixture() {
    const f = await setupFixture();
    f.rows('rd_prereview_checklists')[0].checked_by_user_id = '8';
    await f.model('rd_node_deliverables').create({
      project_work_item_id: f.projectId, node_key: f.nodeKey, deliverable_name: '补充材料', bound_by_user_id: '7',
    });
    const setPolicy = async (reviewerConflictPolicy?: string) => {
      const { roles, nodePolicies } = await getReviewRolePolicy(f.db);
      return saveReviewRolePolicy(f.db, { roles, nodePolicies, reviewerConflictPolicy }, pmoActor);
    };
    const start = (roleAssessments: unknown = conflictRoles) => startFormalReview(f.db,
      { projectId: f.projectId, nodeKey: f.nodeKey, expectedLockVersion: 1, roleAssessments }, pmoActor, f.app);
    const vote = (roleKey: string, actor: typeof pmoActor) => signFormalReview(f.db,
      { projectId: f.projectId, nodeKey: f.nodeKey, roundNo: 1, roleKey, decision: 'yes' }, actor);
    return { ...f, setPolicy, start, vote };
  }

  it('策略默认允许兼任，可持久化，旧客户端省略字段时不重置，非法值和无权账号被拒绝', async () => {
    const { db, rows, setPolicy, unregister } = await conflictFixture();
    try {
      expect((await getReviewRolePolicy(db)).reviewerConflictPolicy).toBe('allow_with_notice');
      expect((await setPolicy('strict_block')).reviewerConflictPolicy).toBe('strict_block');
      expect((await setPolicy()).reviewerConflictPolicy).toBe('strict_block');
      expect((await getReviewRolePolicy(db)).reviewerConflictPolicy).toBe('strict_block');
      await expect(setPolicy('off')).rejects.toMatchObject({ status: 400 });
      const { roles, nodePolicies } = await getReviewRolePolicy(db);
      await expect(saveReviewRolePolicy(db, { roles, nodePolicies, reviewerConflictPolicy: 'allow_with_notice' }, memberActor))
        .rejects.toMatchObject({ status: 403 });
      const config = rows('rd_admin_configs').find(row => row.module === 'ipd_review_role_policy')!;
      delete (config.payload as Record<string, unknown>).reviewerConflictPolicy;
      expect((await getReviewRolePolicy(db)).reviewerConflictPolicy).toBe('allow_with_notice');
    } finally {
      unregister();
    }
  });

  it('默认策略下发起人、交付件绑定人和自检人可兼任并本人表决，快照和决议留痕，且不能代签', async () => {
    const { db, projectId, nodeKey, rows, store, setPolicy, start, vote, unregister } = await conflictFixture();
    try {
      const started = await start();
      expect(started.snapshot).toMatchObject({ reviewerConflictPolicy: 'allow_with_notice', conflictDisclosures });
      expect((rows(rounds)[0].snapshot_json as any).conflictDisclosures).toEqual(conflictDisclosures);
      // A later configuration change must not strand the reviewers of this round.
      await setPolicy('strict_block');
      for (const [roleKey, actor] of [['system_engineer', pmoActor], ['product_line_owner', memberActor]] as const) {
        await expect(vote(roleKey, actor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
      }
      await expect(signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey: 'system_engineer', decision: 'yes',
        reviewerUserId: '9' }, pmoActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
      await vote('product_line_owner', pmoActor);
      await vote('project_manager', pmoActor);
      await vote('project_manager', memberActor);
      const last = await vote('system_engineer', reviewer2Actor);
      expect(last.roleAssessments?.map(role => role.decision)).toEqual(['yes', 'yes', 'yes']);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, overallDecision: 'pass' }, pmoActor);
      const archived = [...store.values()][0].toString('utf8');
      expect(archived).toContain('## 兼任留痕说明');
      expect(archived).toContain('张鑫（原因：本轮发起人、交付件绑定人；涉及角色：产品线负责人、项目经理）');
      expect(archived).toContain('张伟（原因：否决项自检人；涉及角色：项目经理）');
      expect(archived).not.toContain('李娜（原因');
    } finally {
      unregister();
    }
  });

  it('发起人兼任时也可签本人的评审要素', async () => {
    const { db, projectId, nodeKey, start, unregister } = await conflictFixture();
    try {
      await start([conflictRoles[0]]);
      const sign = (itemKey: string, actor: typeof pmoActor) => signFormalReview(db,
        { projectId, nodeKey, roundNo: 1, itemKey, verdict: 'pass' }, actor);
      await expect(sign('c_veto', memberActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
      await sign('c_veto', pmoActor);
      expect((await sign('c_reg', pmoActor)).report?.passed).toBe(true);
    } finally {
      unregister();
    }
  });

  it('严格互斥时列出每位冲突人员、原因和角色，调整后可发起且仍禁止代签', async () => {
    const { rows, send, setPolicy, start, vote, unregister } = await conflictFixture();
    try {
      await setPolicy('strict_block');
      await expect(start()).rejects.toMatchObject({
        status: 409, code: 'REVIEWER_CONFLICT', details: { conflictDisclosures },
        message: '存在职责冲突，请调整对应角色评审人：' +
          '张鑫（原因：本轮发起人、交付件绑定人；涉及角色：产品线负责人、项目经理）、' +
          '张伟（原因：否决项自检人；涉及角色：项目经理）',
      });
      expect(rows(rounds)).toHaveLength(0);
      expect(send).not.toHaveBeenCalled();
      expect((await start([conflictRoles[2]])).snapshot).toMatchObject({ conflictDisclosures: [] });
      await expect(vote('system_engineer', pmoActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
      await expect(vote('system_engineer', memberActor)).rejects.toMatchObject({ status: 403, code: 'REVIEW_FORBIDDEN' });
    } finally {
      unregister();
    }
  });

  it('未绑定评委、账号无效或未启用时指出具体角色和人员', async () => {
    const { start, unregister } = await conflictFixture();
    try {
      await expect(start([{ roleKey: 'sales' }, { roleKey: 'project_manager' }])).rejects.toMatchObject({
        status: 400, message: '以下评审角色尚未绑定评审人：销售、项目经理，请至少指定一位后再发起',
      });
      await expect(start([{ roleKey: 'sales', roleName: '销售', reviewers: [{ userId: 'bad id', displayName: '王磊' }] }]))
        .rejects.toMatchObject({ status: 400, message: expect.stringContaining('王磊（销售）') });
      await expect(start(['sales', 'project_manager'].map(roleKey =>
        ({ roleKey, reviewers: [{ userId: '99', displayName: '王磊' }] })))).rejects.toMatchObject({
        code: 'REVIEWER_UNAVAILABLE', message: expect.stringContaining('「王磊（销售、项目经理）」'),
      });
    } finally {
      unregister();
    }
  });
});

describe('首次登录后目录尚未关联账号的评审人', () => {
  const key = (char: string) => char.repeat(64);
  const member = (char: string, displayName: string, linkedUserId: string | null = null) =>
    ({ memberKey: key(char), displayName, departmentName: '市场部', active: true, linkedUserId });

  async function linkFixture(directory?: ReturnType<typeof member>[]) {
    const f = await setupFixture();
    const names: Record<number, string> = { 8: '邵步进', 9: '李娜', 11: '王磊', 12: '王磊' };
    for (const user of f.rows('users')) user.nickname = names[Number(user.id)];
    if (directory) {
      Object.assign(f.db.sequelize, {
        getDialect: () => 'postgres',
        query: async (sql: string) => {
          if (sql.includes('to_regclass')) return [[{ directory: 'rd_org_directory_members' }]];
          return [sql.includes('FROM rd_org_directory_members') ? directory : []];
        },
      });
    }
    const input = (reviewers: object[]) => ({
      projectId: f.projectId, nodeKey: f.nodeKey, expectedLockVersion: 1,
      roleAssessments: [{ roleKey: 'marketing_manager', reviewers }],
    });
    const start = (reviewers: object[], extra: object = {}) =>
      startFormalReview(f.db, { ...input(reviewers), ...extra }, pmoActor, f.app);
    return { ...f, input, start };
  }

  it('唯一同名已启用账号自动补齐后发起成功，且只能由本人表决', async () => {
    const { db, app, input, send, rows, projectId, nodeKey, unregister } = await linkFixture();
    try {
      const ctx = makeAccessCtx(db, { user: { id: 7 }, currentRole: 'rd_pmo',
        body: input([{ userId: null, memberId: null, displayName: '邵步进' }]) });
      ctx.request.method = 'POST';
      await createIpdEngineActions(db, {}, { app }).ipdFormalReviewStart(ctx, async () => {});
      // The start action answers 201 because it creates a round.
      expect(ctx.status).toBe(201);
      expect((rows(rounds)[0].snapshot_json as any).roleAssessments).toMatchObject([
        { reviewerIds: ['8'], reviewers: [{ userId: '8', displayName: '邵步进' }] },
      ]);
      expect(send.mock.calls.map(([message]) => message.recipientUserId)).toEqual(['8']);
      const vote = { projectId, nodeKey, roundNo: 1, roleKey: 'marketing_manager', decision: 'yes' };
      await expect(signFormalReview(db, vote, reviewer2Actor)).rejects.toMatchObject({ status: 403 });
      await signFormalReview(db, vote, memberActor);
    } finally {
      unregister();
    }
  });

  it('查无账号、同名歧义或账号停用时仍返回 400，退回整改同样补齐账号', async () => {
    const { start, rows, unregister } = await linkFixture();
    try {
      for (const displayName of ['赵远舟', '王磊']) {
        await expect(start([{ userId: null, displayName }])).rejects.toMatchObject({
          status: 400, code: 'REVIEWER_UNAVAILABLE', message: expect.stringContaining(`「${displayName}（市场经理）」`),
        });
      }
      // A rolled-back start replaces the stored rows, so look the account up each time.
      const setDisabled = (disabled: boolean) => { rows('users').find(row => row.id === 8)!.disabled = disabled; };
      setDisabled(true);
      await expect(start([{ displayName: '邵步进' }])).rejects.toMatchObject({ code: 'REVIEWER_UNAVAILABLE' });
      expect(rows(rounds)).toHaveLength(0);
      setDisabled(false);
      const failed = await start([{ displayName: '邵步进' }], { overallDecision: 'fail' });
      expect(failed.snapshot).toMatchObject({ roleAssessments: [{ reviewerIds: ['8'] }] });
    } finally {
      unregister();
    }
  });

  it('按目录成员定位账号，不把账号给同名、离职或名称不符的成员', async () => {
    const directory = [member('a', '邵步进'), member('b', '李娜', '9')];
    const { start, unregister } = await linkFixture(directory);
    const denied = (memberId = key('a')) => expect(start([{ memberId, displayName: '邵步进' }]))
      .rejects.toMatchObject({ code: 'REVIEWER_UNAVAILABLE' });
    try {
      directory.push(member('c', '邵步进'));
      await denied();
      directory[2] = member('c', '王芳', '8');
      await denied();
      directory.pop();
      directory[0].active = false;
      await denied();
      directory[0].active = true;
      await denied(key('b'));
      const started = await start([{ memberId: key('a') }, { memberId: key('b'), displayName: '李娜' }]);
      expect(started.snapshot).toMatchObject({ roleAssessments: [{ reviewerIds: ['8', '9'] }] });
    } finally {
      unregister();
    }
  });

  it('老团队记录读取、预填和再次保存时补齐账号', async () => {
    const { db, model, rows, projectId, nodeKey, unregister } = await linkFixture();
    try {
      await model(PROJECT_TEAM_COLLECTION).create({ project_id: projectId, role_key: 'marketing_manager',
        role_name: '市场经理', user_id: null, member_id: null, display_name: '邵步进', sort_order: 0 });
      const team = await getProjectTeam(db, { projectId });
      expect(team.members).toMatchObject([{ userId: '8' }]);
      expect(team.roles[0].members).toMatchObject([{ userId: '8' }]);
      const prefill = await getFormalReview(db, { projectId, nodeKey, prefill: true }, pmoActor);
      expect(prefill.presetRoleReviewers.find(r => r.roleKey === 'marketing_manager')?.reviewers)
        .toEqual([{ userId: '8', memberId: null, displayName: '邵步进' }]);
      expect(rows(PROJECT_TEAM_COLLECTION)[0].user_id).toBeNull();
      await saveProjectTeam(db, { projectId, members: [
        { roleKey: 'marketing_manager', userId: null, displayName: '邵步进' },
        { roleKey: 'marketing_manager', userId: '8', displayName: '邵步进' },
        { roleKey: 'sales', userId: null, displayName: '赵远舟' },
      ] }, pmoActor);
      expect(rows(PROJECT_TEAM_COLLECTION).map(row => row.user_id)).toEqual(['8', null]);
    } finally {
      unregister();
    }
  });
});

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

  it('Item #1272: 第 3 步仅按角色定人发起（默认 pending 绝不预选 yes），第 4 步承接每角色本人表决与整体评审结论（通过自动归档 / 不通过退回预审）', async () => {
    const { db, app, send, rows, projectId, nodeKey, store, unregister } = await setupFixture('node_1_13');
    try {
      // Step 3: start with roleAssessments WITHOUT decision or overallDecision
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
      expect(started.overallDecision).toBeNull();
      expect(started.reviewStepStatus).toBe('signoff');
      expect(started.roleAssessments?.every(r => r.decision === 'pending')).toBe(true);
      expect(send).toHaveBeenCalledTimes(2);

      // getFormalReview marks mine=true only for assigned reviewer
      const detailFor8 = await getFormalReview(db, { roundId: started.roundId }, memberActor);
      expect(detailFor8.canConclude).toBe(false);
      expect(detailFor8.roleAssessments?.find(r => r.roleKey === 'product_line_owner')?.mine).toBe(true);
      expect(detailFor8.roleAssessments?.find(r => r.roleKey === 'system_engineer')?.mine).toBe(false);
      expect(detailFor8.roleAssessments?.every(r => r.decision === 'pending')).toBe(true);

      const detailForPmo = await getFormalReview(db, { roundId: started.roundId }, pmoActor);
      expect(detailForPmo.canConclude).toBe(true);

      // Anti-proxy voting: user 8 cannot vote for system_engineer (user 9), and initiator cannot vote
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'system_engineer', decision: 'yes',
      }, memberActor)).rejects.toMatchObject({ status: 403 });
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes',
      }, pmoActor)).rejects.toMatchObject({ status: 403 });

      // Assigned reviewers vote for their own roles
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes' }, memberActor);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey: 'system_engineer', decision: 'no' }, reviewer2Actor);

      // Non-initiator cannot conclude
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'fail', reviewTodos: '待整改',
      }, memberActor)).rejects.toMatchObject({ status: 403 });

      // Step 4 overall conclusion: fail -> returns to Step 2 prereview with retained todos
      const concludedFail = await signFormalReview(db, {
        projectId,
        nodeKey,
        roundNo: 1,
        overallDecision: 'fail',
        reviewTodos: '补充热设计仿真\n核对备选器件',
      }, pmoActor);
      expect(concludedFail.status).toBe('returned');
      expect(concludedFail.overallDecision).toBe('fail');
      expect(concludedFail.reviewStepStatus).toBe('prereview');
      expect(concludedFail.reviewTodos).toEqual([{ text: '补充热设计仿真' }, { text: '核对备选器件' }]);
      expect(rows('rd_workflow_nodes')[0].status).toBe('in_progress');
      expect(store.size).toBe(0);

      // Round 2: start again -> vote yes -> Step 4 overall pass -> Step 5 auto-archive & node done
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
        projectId,
        nodeKey,
        roundNo: 2,
        overallDecision: 'pass',
        reviewTodos: '跟进试产夹具确认',
      }, pmoActor);
      expect(concludedPass.status).toBe('passed');
      expect(concludedPass.overallDecision).toBe('pass');
      expect(concludedPass.reviewStepStatus).toBe('summary');
      expect(concludedPass.report?.passed).toBe(true);
      expect(rows('rd_workflow_nodes')[0].status).toBe('done');
      expect(store.size).toBe(1);
      const archivedMd = [...store.values()][0].toString('utf8');
      expect(archivedMd).toContain('角色会签表决');
      expect(archivedMd).toContain('跟进试产夹具确认');
    } finally {
      unregister();
    }
  });

  it('Item #1304: 评审意见随本人表决保存、结束前可改、所有查看者可见并汇总到决议，禁止代填和隐私信息', async () => {
    const { db, app, rows, projectId, nodeKey, store, unregister } = await setupFixture('node_1_13');
    try {
      const role = (roleKey: string, userId: string, displayName: string) => ({ roleKey, reviewers: [{ userId, displayName }] });
      const roleAssessments = [role('product_line_owner', '8', '张伟'), role('system_engineer', '9', '李娜')];
      const start = { projectId, nodeKey, expectedLockVersion: 1 };
      await expect(startFormalReview(db, { ...start,
        roleAssessments: [{ ...roleAssessments[0], opinion: '代填意见' }, roleAssessments[1]] }, pmoActor, app))
        .rejects.toMatchObject({ status: 400 });
      const { roundId } = await startFormalReview(db, { ...start, roleAssessments }, pmoActor, app);
      const vote = (roleKey: string, actor: typeof pmoActor, more: Record<string, unknown> = {}) =>
        signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey, decision: 'yes', ...more }, actor);
      const opinions = async () => (await getFormalReview(db, { roundId }, pmoActor))
        .roleAssessments!.map(r => r.votes[0].opinion);

      await expect(vote('system_engineer', memberActor, { opinion: '代填意见' })).rejects.toMatchObject({ status: 403 });
      await expect(vote('product_line_owner', memberActor, { opinion: '联系 13' + '800138000' }))
        .rejects.toMatchObject({ code: 'PII_VIOLATION' });
      await expect(vote('product_line_owner', memberActor, { opinion: '长'.repeat(2001) })).rejects.toMatchObject({ status: 400 });
      expect(await opinions()).toEqual([undefined, undefined]);

      await vote('product_line_owner', memberActor, { decision: 'no', opinion: '目标市场需补充' });
      await vote('system_engineer', reviewer2Actor, { opinion: '方案可行' });
      expect(await opinions()).toEqual(['目标市场需补充', '方案可行']);
      await vote('product_line_owner', memberActor, { opinion: '目标市场已补充' });
      await vote('system_engineer', reviewer2Actor);
      expect(await opinions()).toEqual(['目标市场已补充', '方案可行']);
      await vote('system_engineer', reviewer2Actor, { opinion: '' });
      expect(await opinions()).toEqual(['目标市场已补充', undefined]);
      await vote('system_engineer', reviewer2Actor, { opinion: '接口已核对' });

      const done = await signFormalReview(db, { projectId, nodeKey, roundNo: 1, overallDecision: 'pass' }, pmoActor);
      expect(done.report?.roleAssessments?.map(r => r.votes?.[0].opinion)).toEqual(['目标市场已补充', '接口已核对']);
      const archived = [...store.values()][0].toString('utf8');
      expect(archived).toContain('# 任务书评审决议');
      expect(archived).toContain('评审意见（张伟）：目标市场已补充');
      expect(archived).toContain('评审意见（李娜）：接口已核对');
      expect(rows('rd_node_deliverables')[0].deliverable_name).toBe('任务书评审决议');
      await expect(vote('system_engineer', reviewer2Actor, { opinion: '事后修改' })).rejects.toMatchObject({ status: 409 });
    } finally {
      unregister();
    }
  });

  it('Item #1323: 严格会签校验默认开启（拦截 pending/no 并透出配置）、fail 不拦截、关闭开关允许提前通过', async () => {
    const { db, app, projectId, nodeKey, unregister } = await setupFixture('node_1_13');
    try {
      const initialPolicy = await getReviewRolePolicy(db);
      expect(initialPolicy.requireFullRoleSignoffWithoutReject).toBe(true);

      const prefill = await getFormalReview(db, { projectId, nodeKey, prefill: true }, pmoActor);
      expect(prefill.requireFullRoleSignoffWithoutReject).toBe(true);

      const started = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: 1,
        roleAssessments: [
          { roleKey: 'product_line_owner', reviewers: [{ userId: '8', displayName: '张伟' }] },
          { roleKey: 'system_engineer', reviewers: [{ userId: '9', displayName: '李娜' }] },
        ],
      }, pmoActor, app);

      const activeDetail = await getFormalReview(db, { roundId: started.roundId }, pmoActor);
      expect(activeDetail.requireFullRoleSignoffWithoutReject).toBe(true);
      expect(activeDetail.canConclude).toBe(true);

      // Both pending -> blocked with 409 naming roles
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'pass',
      }, pmoActor)).rejects.toMatchObject({
        status: 409,
        code: 'ROLE_SIGNOFF_INCOMPLETE',
        message: expect.stringContaining('产品线负责人'),
      });

      // One yes, one no -> still blocked with 409 naming rejected role
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes' }, memberActor);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey: 'system_engineer', decision: 'no' }, reviewer2Actor);
      await expect(signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'pass',
      }, pmoActor)).rejects.toMatchObject({
        status: 409,
        code: 'ROLE_SIGNOFF_INCOMPLETE',
        message: expect.stringContaining('系统工程师'),
      });

      // overallDecision='fail' is not blocked
      const failed = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'fail', reviewTodos: '补充方案',
      }, pmoActor);
      expect(failed.status).toBe('returned');

      // Turn off switch -> persists, exposes false, and allows early pass
      const savedPolicy = await saveReviewRolePolicy(db, {
        roles: initialPolicy.roles,
        nodePolicies: initialPolicy.nodePolicies,
        requireFullRoleSignoffWithoutReject: false,
      }, pmoActor);
      expect(savedPolicy.requireFullRoleSignoffWithoutReject).toBe(false);
      // Omitting field preserves saved value
      const preserved = await saveReviewRolePolicy(db, {
        roles: initialPolicy.roles,
        nodePolicies: initialPolicy.nodePolicies,
      }, pmoActor);
      expect(preserved.requireFullRoleSignoffWithoutReject).toBe(false);

      const round2 = await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: failed.nodeLockVersion,
        roleAssessments: [
          { roleKey: 'product_line_owner', reviewers: [{ userId: '8', displayName: '张伟' }] },
        ],
      }, pmoActor, app);
      const detail2 = await getFormalReview(db, { roundId: round2.roundId }, pmoActor);
      expect(detail2.requireFullRoleSignoffWithoutReject).toBe(false);

      const passedEarly = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 2, overallDecision: 'pass',
      }, pmoActor);
      expect(passedEarly.status).toBe('passed');
    } finally {
      unregister();
    }
  });

  it('Item #1323: 正式评审通过同事务激活首批后继节点并推进项目阶段至下一适用阶段', async () => {
    const { db, app, model, rows, projectId, nodeKey, unregister } = await setupFixture('node_1_13');
    try {
      await model('rd_projects').update({ stage: '立项', lock_version: 1 }, { where: { work_item_id: projectId } });
      await model('rd_workflow_nodes').update(
        { stage_key: 'charter', stage_label: '立项', raw_json: { preReviewStage: '立项', deliverables: ['任务书评审决议'], successors: ['node_2_1', 'node_2_2'] } },
        { where: { project_work_item_id: projectId, node_key: nodeKey } },
      );
      await model('rd_workflow_nodes').create({
        project_work_item_id: projectId, node_key: 'node_2_1', name: '市场需求调研',
        stage_key: 'concept', stage_label: '概念', node_type: 'activity', status: 'not_started',
        lock_version: 1, source: 'native', raw_json: { predecessors: ['node_1_13'] },
      });
      await model('rd_workflow_nodes').create({
        project_work_item_id: projectId, node_key: 'node_2_2', name: '已有开工日节点',
        stage_key: 'concept', stage_label: '概念', node_type: 'activity', status: 'not_started',
        actual_start: '2026-10-01', lock_version: 1, source: 'native', raw_json: { predecessors: ['node_1_13'] },
      });
      await model('rd_workflow_nodes').create({
        project_work_item_id: projectId, node_key: 'node_2_3', name: '待多前置节点',
        stage_key: 'concept', stage_label: '概念', node_type: 'activity', status: 'not_started',
        lock_version: 1, source: 'native', raw_json: { predecessors: ['node_1_13', 'node_2_1'] },
      });

      await startFormalReview(db, {
        projectId,
        nodeKey,
        expectedLockVersion: 1,
        roleAssessments: [{ roleKey: 'product_line_owner', reviewers: [{ userId: '8', displayName: '张伟' }] }],
      }, pmoActor, app);
      await signFormalReview(db, { projectId, nodeKey, roundNo: 1, roleKey: 'product_line_owner', decision: 'yes' }, memberActor);

      const concluded = await signFormalReview(db, {
        projectId, nodeKey, roundNo: 1, overallDecision: 'pass',
      }, pmoActor);
      expect(concluded.status).toBe('passed');
      expect(concluded.activatedNextNodeKeys).toEqual(['node_2_1', 'node_2_2']);
      expect(concluded.advancedStage).toBe('概念');

      const n21 = rows('rd_workflow_nodes').find(r => r.node_key === 'node_2_1')!;
      const n22 = rows('rd_workflow_nodes').find(r => r.node_key === 'node_2_2')!;
      const n23 = rows('rd_workflow_nodes').find(r => r.node_key === 'node_2_3')!;
      expect(n21.status).toBe('in_progress');
      expect(String(n21.actual_start)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(n22.status).toBe('in_progress');
      expect(n22.actual_start).toBe('2026-10-01');
      expect(n23.status).toBe('not_started');

      const proj = rows('rd_projects').find(r => r.work_item_id === projectId)!;
      expect(proj.stage).toBe('概念');
    } finally {
      unregister();
    }
  });
});
