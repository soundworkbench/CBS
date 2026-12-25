import { notificationBindings, type NotificationInput } from '../../workbench-shell/src/shared/server-registry';
import { notification } from '../../workbench-shell/src/shared/notifications';
import { readInitialRoute } from '../src/client/components/workbenchRoutes';
import { reviewNodeCommentId } from '../src/shared/collab-ops/reviewNode';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { engineeringNotes } from './fixtures/engineering-notes';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  buildCollabOpsDdlStatements,
  COLLAB_OPS_ACTION_NAMES,
  COLLAB_OPS_COLLECTIONS,
  COLLAB_OPS_INDEX_NAMES,
  CollabOpsError,
  createCollabOpsActions,
  createComment,
  decideFeishuDeliveryMode,
  deleteComment,
  dispatchFeishuCardSafely,
  ensureCollabOpsTables,
  listComments,
  listEscalationLogs,
  registerCollabOpsCollections,
  resetEscalationScanStateForTests,
  runEscalationScan,
} from '../src/server/collab-ops/index';
import {
  COMMENT_DELETED_PLACEHOLDER,
  COMMENT_MAX_BODY_LENGTH,
  DEFAULT_WORKBENCH_BASE_URL,
} from '../src/shared/collab-ops/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (String(row[k]) !== String(v)) return false;
  }
  return true;
}

function createInMemoryCollabDb(options: {
  withRolesUsers?: boolean;
  simulate23505OnDedupeKeys?: Set<string>;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        if (name === 'rd_escalation_logs') {
          const dk = String(values.dedupe_key ?? '');
          if (options.simulate23505OnDedupeKeys?.has(dk)) {
            const err = new Error('duplicate key value violates unique constraint "uq_rd_escal_dedupe_key"');
            (err as any).code = '23505';
            throw err;
          }
          if (getRows().some((r) => r.dedupe_key === dk)) {
            const err = new Error('duplicate key value violates unique constraint "uq_rd_escal_dedupe_key"');
            (err as any).code = '23505';
            throw err;
          }
        }
        const now = new Date();
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count++;
          }
        }
        return [count];
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'memory',
      transaction: async (run: (tx: unknown) => Promise<unknown>) => run({ LOCK: { UPDATE: 'UPDATE' } }),
      query: vi.fn(async () => [[], 0]),
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    _rows(name: string) {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    },
  };

  registerCollabOpsCollections(db);
  for (const extra of [
    'rd_projects',
    'rd_workbox_audit_logs',
    'rd_tasks',
    'rd_ipd_tasks',
    'rd_issues',
    'rd_ipd_issues',
    'rd_workflow_nodes',
    'rd_plm_compliance_certs',
  ]) {
    db.collection({ name: extra, fields: [] });
  }
  if (options.withRolesUsers) {
    db.collection({ name: 'rolesUsers', fields: [] });
  }
  return db;
}

async function seedLiveCards(db: ReturnType<typeof createInMemoryCollabDb>, enabled = true) {
  db.collection({ name: 'rd_workbox_audit_logs', fields: [] });
  await db.getCollection('rd_workbox_audit_logs').model.create({
    action: 'sunset_control',
    actor_user_id: 303,
    actor_name: 'PDT经理',
    created_at: new Date('2026-12-10T07:00:00.000Z'),
    detail_json: {
      key: 'liveCards',
      enabled,
      reason: 'unit-test-live-cards',
      version: 1,
      before: false,
      flags: { allLogin: false, liveCards: enabled, nativeOnly: false, legacySync: true },
    },
  });
}

function makeActionCtx(params: {
  db: any;
  user?: Record<string, any> | null;
  currentRole?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}) {
  return {
    db: params.db,
    state: {
      currentUser: params.user ?? undefined,
      currentRole: params.currentRole,
    },
    headers: params.headers ?? {},
    request: {
      method: 'POST',
      headers: params.headers ?? {},
      query: params.query ?? {},
      body: params.body ?? {},
    },
    action: {
      params: {
        ...(params.query ?? {}),
        values: params.body,
      },
    },
    status: 200,
    body: undefined as any,
    withoutDataWrapping: false,
  };
}

describe('Schema, DDL & Index Guardrails', () => {
  it('keeps every collab-ops index name strictly <= 60 bytes and exports idempotent Postgres DDL', async () => {
    expect(COLLAB_OPS_COLLECTIONS.map((c) => c.name)).toEqual([
      'rd_comments',
      'rd_escalation_logs',
    ]);
    for (const idxName of COLLAB_OPS_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }
    for (const col of COLLAB_OPS_COLLECTIONS) {
      for (const idx of col.indexes ?? []) {
        expect(idx.name).toBeTruthy();
        expect(Buffer.byteLength(idx.name!, 'utf8')).toBeLessThanOrEqual(60);
      }
    }

    const statements = buildCollabOpsDdlStatements();
    expect(statements.length).toBeGreaterThanOrEqual(9);
    expect(statements.some((s) => s.includes('CREATE TABLE IF NOT EXISTS "rd_comments"'))).toBe(true);
    expect(statements.some((s) => s.includes('CREATE TABLE IF NOT EXISTS "rd_escalation_logs"'))).toBe(true);
    expect(statements.some((s) => s.includes('uq_rd_escal_dedupe_key'))).toBe(true);
    expect(statements.join('\n')).toContain('ALTER TABLE IF EXISTS "rd_comments" ADD COLUMN IF NOT EXISTS "project_id"');

    // Non-postgres returns 0 safely
    const memDb = createInMemoryCollabDb();
    const memRes = await ensureCollabOpsTables(memDb);
    expect(memRes.executed).toBe(0);

    // Postgres executes all idempotent statements
    const pgQueries: string[] = [];
    const pgDb: any = {
      sequelize: {
        getDialect: () => 'postgres',
        query: async (sql: string) => {
          pgQueries.push(sql);
        },
      },
    };
    const pgRes = await ensureCollabOpsTables(pgDb);
    expect(pgRes.executed).toBe(statements.length);
    expect(pgQueries).toEqual(statements);
  });
});

describe('P0 Night-Mode Anti-Disturbance Feishu Dispatch Guard', () => {
  it('defaults to dry_run when env is unset and NEVER calls external transport', async () => {
    const db = createInMemoryCollabDb();
    const transport = vi.fn(async () => ({ messageId: 'om_1', status: 200 }));

    const outcome = await dispatchFeishuCardSafely(
      db,
      {
        dedupeKey: '2026-12-10:task:T-1:L1_soon',
        entityType: 'task',
        entityId: 'T-1',
        escalationLevel: 'L1_soon',
        recipientName: '硬件工程师',
        recipientOpenId: 'ou_test_denied_001',
        deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=T-1`,
        card: {
          schema: '2.0',
          config: { wide_screen_mode: true },
          header: { template: 'blue', title: { tag: 'plain_text', content: '测试卡片' } },
          body: { elements: [] },
        },
      },
      { env: {}, transport },
    );

    expect(outcome.deliveryMode).toBe('dry_run');
    expect(outcome.sent).toBe(false);
    expect(transport).not.toHaveBeenCalled();
    expect(db._rows('rd_escalation_logs')).toHaveLength(1);
    expect(db._rows('rd_escalation_logs')[0].delivery_mode).toBe('dry_run');
  });

  it('treats empty allowlist under LIVE=true as dry_run and blocks non-allowlist recipients 100%', async () => {
    const db = createInMemoryCollabDb();
    await seedLiveCards(db);
    const transport = vi.fn(async () => ({ messageId: 'om_2', status: 200 }));

    // LIVE=true with NO allowlist => dry_run
    const noList = decideFeishuDeliveryMode({
      recipientOpenId: 'ou_colleague_999001',
      env: { RD_FEISHU_NOTIFY_LIVE: 'true' },
    });
    expect(noList.deliveryMode).toBe('dry_run');
    expect(noList.shouldTransmit).toBe(false);
    const direct = decideFeishuDeliveryMode({
      recipientOpenId: 'ou_policy_test',
      env: {
        RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_ALLOW_ALL: 'true',
        RD_FEISHU_WEBHOOK_URL: 'https://messages.example.org/test', RD_FEISHU_TENANT_ACCESS_TOKEN: 'test-token',
      },
    });
    expect(direct).toMatchObject({ deliveryMode: 'dry_run', shouldTransmit: false });

    // LIVE=true with explicit allowlist => allowlist hits sent, others 100% blocked
    const envWithList = {
      RD_FEISHU_NOTIFY_LIVE: 'true',
      RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_allowlist_test_001, ou_allowlist_test_002',
    };

    const blocked = await dispatchFeishuCardSafely(
      db,
      {
        dedupeKey: '2026-12-10:task:T-2:L2_overdue',
        entityType: 'task',
        entityId: 'T-2',
        escalationLevel: 'L2_overdue',
        recipientName: '结构工程师',
        recipientOpenId: 'ou_not_in_allowlist_999',
        deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=T-2`,
        card: {
          schema: '2.0',
          config: { wide_screen_mode: true },
          header: { template: 'orange', title: { tag: 'plain_text', content: '催办' } },
          body: { elements: [] },
        },
      },
      { env: envWithList, transport },
    );
    expect(blocked.deliveryMode).toBe('blocked_non_allowlist');
    expect(blocked.sent).toBe(false);
    expect(transport).not.toHaveBeenCalled();

    const allowed = await dispatchFeishuCardSafely(
      db,
      {
        dedupeKey: '2026-12-10:task:T-3:L2_overdue',
        entityType: 'task',
        entityId: 'T-3',
        escalationLevel: 'L2_overdue',
        recipientName: '硬件工程师',
        recipientOpenId: 'ou_allowlist_test_001',
        deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=T-3`,
        card: {
          schema: '2.0',
          config: { wide_screen_mode: true },
          header: { template: 'orange', title: { tag: 'plain_text', content: '催办' } },
          body: { elements: [] },
        },
      },
      { env: envWithList, transport },
    );
    expect(allowed.deliveryMode).toBe('allowlist_sent');
    expect(allowed.sent).toBe(true);
    expect(transport).toHaveBeenCalledTimes(1);

    // Explicit dryRun: true overrides even LIVE=true + ALLOW_ALL=true
    const forcedDryRun = await dispatchFeishuCardSafely(
      db,
      {
        dedupeKey: '2026-12-10:task:T-4:L3_manager',
        entityType: 'task',
        entityId: 'T-4',
        escalationLevel: 'L3_manager',
        recipientName: 'PDT经理',
        recipientOpenId: 'ou_allowlist_test_002',
        deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=T-4`,
        dryRun: true,
        card: {
          schema: '2.0',
          config: { wide_screen_mode: true },
          header: { template: 'red', title: { tag: 'plain_text', content: '升级催办' } },
          body: { elements: [] },
        },
      },
      {
        env: { RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_ALLOW_ALL: 'true' },
        transport,
      },
    );
    expect(forcedDryRun.deliveryMode).toBe('dry_run');
    expect(forcedDryRun.sent).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('Web stage review discussion notifications', () => {
  function setup() {
    const db = createInMemoryCollabDb({ withRolesUsers: true });
    const app = { resourceManager: {} };
    const sent: NotificationInput[] = [];
    const send = vi.fn(async (message: NotificationInput) => {
      sent.push(notification.parse(message));
      return { id: 'dispatch', status: 'suppressed' as const, retryCount: 0 };
    });
    notificationBindings(app).service = { send } as any;
    db.collection({ name: 'users' });
    db._rows('users').push({ id: 1, nickname: '成员甲' }, { id: 2, nickname: '成员乙' },
      { id: 3, nickname: '成员丙' }, { id: 4, nickname: '成员丁' }, { id: 5, nickname: '成员丙', disabled: true });
    db._rows('rolesUsers').push({ userId: 1, roleName: 'rd_member' });
    const project = { work_item_id: 'PA', name: '测试项目甲', source: 'native', lpdt_role_code: '成员丙' };
    const node = { project_work_item_id: 'PA', node_key: 'gate', name: '样机评审', node_type: 'gate',
      owner_name: '成员乙、成员甲', stage_label: '验证' };
    db._rows('rd_projects').push(project);
    db._rows('rd_workflow_nodes').push(node, { ...node, project_work_item_id: 'PB', owner_name: '成员丁' });
    const actions = createCollabOpsActions(db);
    async function post(body: string, extra = {}, key = 'gate') {
      const ctx = Object.assign(makeActionCtx({ db, user: { id: 1 }, body: {
        entityType: 'review_node', projectId: 'PA', entityId: reviewNodeCommentId('PA', key),
        entityTitle: '客户端标题', body, ...extra,
      } }), { app });
      await actions.commentsCreate(ctx as any, async () => {});
      expect(ctx.status).toBe(201);
      return ctx.body.data.comment;
    }
    return { db, sent, post, project, node };
  }

  it('resolves active, unique nicknames for unlinked owners and managers and opens the scoped thread', async () => {
    const { db, post, sent, project } = setup();
    db.sequelize.getDialect = () => 'postgres';
    db.sequelize.query.mockImplementation(async (sql: string) => sql.includes('to_regclass')
      ? [[{ directory: 'rd_org_directory_members' }]] : [[
        { displayName: '成员乙', linkedUserId: null, active: true },
        { displayName: '成员丙', linkedUserId: null, active: true },
      ]]);
    const comment = await post('建议复测' + '测'.repeat(500) + '尾标');
    expect(sent.map(m => m.recipientUserId)).toEqual(['2', '3']);
    expect(new Set(sent.map(m => m.dedupeKey)).size).toBe(2);
    const message = sent[0]!;
    expect(message).toMatchObject({ domain: 'rd', channel: 'feishu', eventType: 'mention' });
    for (const part of ['测试项目甲', '验证', '样机评审', '成员甲', '建议复测', '…']) expect(message.summary).toContain(part);
    expect(message.summary).not.toMatch(/尾标|客户端标题/);
    const [pathname, search] = message.actionUrl!.split('?');
    expect(readInitialRoute(undefined, { pathname, search, hash: '' })).toMatchObject({
      projectDetailId: 'PA', queryParams: { nodeKey: 'gate', commentId: String(comment.id) },
    });
    project.lpdt_role_code = '成员乙';
    await post('再次复测');
    expect(sent.map(m => m.recipientUserId)).toEqual(['2', '3', '2']);
    expect(sent[2].dedupeKey).not.toBe(message.dedupeKey);
  });

  it('targets only structured and text mentions, ignoring client channel ids and excluding the author', async () => {
    const { sent, post, db } = setup();
    await post('@成员甲 @成员丁 请核验', { mentions: [{ userId: 4, displayName: '成员丁', feishuOpenId: 'untrusted' }] });
    await post('@成员丁 请复查');
    expect(sent.map(m => m.recipientUserId)).toEqual(['4', '4']);
    expect(JSON.stringify(db._rows('rd_comments'))).not.toContain('untrusted');
    expect(db._rows('rd_escalation_logs')).toHaveLength(0);
  });

  it('audits self-only, ambiguous, disabled and preview cases without broadening the audience', async () => {
    const { db, post, sent } = setup();
    db._rows('users').push({ id: 6, nickname: '成员丁' }, { id: 7, nickname: '成员戊', active: false });
    await post('@成员甲 @成员丁 @成员戊 请核验');
    await post('预演', { dryRun: true });
    expect(sent).toEqual([]);
    expect(db._rows('rd_workbox_audit_logs').map((r: any) => r.detail_json)).toMatchObject([
      { status: 'skipped', reason: 'no_recipient', recipientCount: 0 },
      { status: 'skipped', reason: 'dry_run', recipientCount: 2 },
    ]);
  });

  it('keeps the original flow package thread and its own project owners', async () => {
    const { post, sent } = setup();
    const key = '验证|gate|样机评审';
    await post('活动包复核', {}, key);
    expect(sent.map(m => m.recipientUserId)).toEqual(['2', '3']);
    expect(sent[0].actionUrl).toContain('reviewPackage=' + encodeURIComponent(key));
  });
});

describe('Comments Service, XSS/Length, Zero-PII & Retract ACL', () => {
  it.each(['gate_tr5', 'gate_' + 'x'.repeat(76)])('keeps the same template key isolated across projects: %s', async node => {
    const db = createInMemoryCollabDb();
    const actor = { userId: '101', name: '工程师', roles: ['rd_member'] };
    const projectId = 'project-' + 'a'.repeat(60);
    db._rows('rd_projects').push(...[projectId, 'project-b'].map(work_item_id => ({ work_item_id, source: 'native' })));
    const first = { entityType: 'review_node', entityId: reviewNodeCommentId(projectId, node) };
    const second = { entityType: 'review_node', entityId: reviewNodeCommentId('project-b', node) };
    const result = await createComment(db, { ...first, projectId, body: '内部意见' }, actor);
    expect((await listComments(db, first)).items.map(item => item.body)).toEqual(['内部意见']);
    expect((await listComments(db, second)).items).toEqual([]);
    await expect(listComments(db, { ...first, entityId: node })).rejects.toMatchObject({ status: 400 });
    await expect(createComment(db, { ...first, projectId: 'project-b', body: '错误归属' }, actor))
      .rejects.toMatchObject({ status: 400 });
    await expect(createComment(db, { ...second, projectId: 'project-b', parentCommentId: result.comment.id,
      body: '跨项目回复' }, actor)).rejects.toThrow();
  });

  it('rejects review comments on a synchronized project before writing or notifying', async () => {
    const db = createInMemoryCollabDb({ withRolesUsers: true });
    db._rows('rd_projects').push({ work_item_id: 'P-1', source: 'meegle' });
    db._rows('rolesUsers').push({ userId: 101, roleName: 'rd_member' });
    const body = { projectId: 'P-1', entityType: 'review_node', entityId: reviewNodeCommentId('P-1', 'gate_tr5'),
      body: '评审记录', source: 'native' };
    const ctx = makeActionCtx({ db, user: { id: 101 }, body });
    await createCollabOpsActions({ db } as any).commentsCreate(ctx as any, async () => {});
    expect(ctx.status).toBe(409);
    expect(ctx.body.code).toBe('PROJECT_READONLY_MEEGLE');
    expect(db._rows('rd_comments')).toHaveLength(0);
    expect(db._rows('rd_escalation_logs')).toHaveLength(0);
  });

  it.each(['gate_tr5', 'gate_' + 'x'.repeat(76)])('checks current project ownership for author and admin retraction of %s', async node => {
    const db = createInMemoryCollabDb({ withRolesUsers: true });
    const projectId = 'project-' + 'a'.repeat(60);
    const project = { work_item_id: projectId, source: 'native' };
    db._rows('rd_projects').push(project, { work_item_id: 'other', source: 'native' });
    db._rows('rolesUsers').push({ userId: 101, roleName: 'rd_member' }, { userId: 102, roleName: 'admin' });
    const author = { userId: '101', name: '工程师', roles: ['rd_member'] };
    const input = { projectId, entityType: 'review_node', entityId: reviewNodeCommentId(projectId, node), body: '评审意见' };
    const actions = createCollabOpsActions({ db });
    const retract = async (id: number, userId: number) => {
      const ctx = makeActionCtx({ db, user: { id: userId }, body: { id, projectId: 'other', source: 'native' } });
      await actions.commentsDelete(ctx as any, async () => {});
      return ctx;
    };

    const { comment } = await createComment(db, input, author);
    const rows = db._rows('rd_comments');
    expect(rows[0]?.project_id).toBe(projectId);
    if (input.entityId.length <= 128) delete rows[0]!.project_id; // Previously stored composite key.
    project.source = 'meegle';
    for (const userId of [101, 102]) {
      const ctx = await retract(comment.id, userId);
      expect(ctx.status).toBe(409);
      expect(ctx.body.code).toBe('PROJECT_READONLY_MEEGLE');
      expect(rows[0]).toMatchObject({ is_deleted: false, body: input.body });
    }

    project.source = 'native';
    for (const userId of [101, 102]) {
      const id = userId === 101 ? comment.id : (await createComment(db, input, author)).comment.id;
      const ctx = await retract(id, userId);
      expect(ctx.status).toBe(200);
      expect(ctx.body.data.retracted).toBe(true);
      expect(rows).toContainEqual(expect.objectContaining({ id, is_deleted: true }));
    }
  });

  it('blocks retraction when a legacy node comment lacks a verifiable project', async () => {
    const db = createInMemoryCollabDb();
    const actor = { userId: '101', name: '工程师', roles: ['admin'] };
    const row = { id: 1, entity_type: 'review_node', entity_id: 'gate_tr5', is_deleted: false };
    db._rows('rd_comments').push(row);
    await expect(deleteComment(db, row.id, actor)).rejects.toMatchObject({ status: 409, code: 'INVALID_COMMENT_SCOPE' });
    expect(db._rows('rd_comments')[0]?.is_deleted).toBe(false);
  });

  it('only offers active colleague ids and display names from the workbench directory', async () => {
    const db = createInMemoryCollabDb({ withRolesUsers: true });
    db.collection({ name: 'users', fields: [] });
    db._rows('users').push({ id: 1 }, { id: 2, nickname: '工程师', employee_no: 'hidden' },
      { id: 3, disabled: true }, { id: 4 });
    db._rows('rolesUsers').push(...[1, 2, 3].map(userId => ({ userId, roleName: 'rd_member' })));
    const ctx = makeActionCtx({ db, user: { id: 1 }, query: {
      entityType: 'review_node', entityId: reviewNodeCommentId('project-a', 'gate_tr5'),
    } });
    await createCollabOpsActions({ db } as any).commentsList(ctx as any, async () => {});
    expect(ctx.body.data.mentionCandidates).toEqual([{ userId: '2', displayName: '工程师' }]);
  });

  it.each(engineeringNotes)('round-trips the exact engineering comment %j', async (body) => {
    const db = createInMemoryCollabDb();
    const target = { entityType: 'task', entityId: 'TASK-88' };
    const input = { ...target, body };
    const actor = { userId: '101', name: '硬件工程师', roles: ['rd_member'] };
    const created = await createComment(db, input, actor, { env: {} });
    const saved = db._rows('rd_comments');
    const page = await listComments(db, target);
    expect(input.body).toBe(body);
    expect(saved).toHaveLength(1);
    expect(saved[0].body).toBe(body);
    expect(created.comment.body).toBe(body);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.body).toBe(body);
    expect(created.dispatches).toHaveLength(0);
  });

  it('creates comments with @mention dedupe, Feishu deep-link preview, chronological paging, and retract ACL', async () => {
    const db = createInMemoryCollabDb();
    await seedLiveCards(db);
    const transport = vi.fn(async () => ({ messageId: 'om_3', status: 200 }));
    const actorA = { userId: '101', name: '硬件工程师', roles: ['rd_member'] };
    const actorB = { userId: '202', name: '测试负责人', roles: ['rd_member'] };
    const builder = { userId: '303', name: 'PDT经理', roles: ['rd_builder'] };

    const created1 = await createComment(
      db,
      {
        entityType: 'task',
        entityId: 'TASK-88',
        entityTitle: 'DVT 测量阵列联调',
        body: '请 @硬件工程师 和 @软件工程师 核查 <b>频响曲线</b> <script>alert(1)</script>',
        mentions: [
          { userId: '101', displayName: '硬件工程师', feishuOpenId: 'ou_allowlist_test_001' },
          { userId: '101', displayName: '硬件工程师', feishuOpenId: 'ou_allowlist_test_001' },
        ],
      },
      actorA,
      {
        env: {
          RD_FEISHU_NOTIFY_LIVE: 'true',
          RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_allowlist_test_001',
        },
        transport,
        now: new Date('2026-12-10T08:00:00.000Z'),
      },
    );

    // Script & HTML stripped, mentions deduplicated (1 structured + 1 parsed text mention)
    expect(created1.comment.body).not.toContain('<script>');
    expect(created1.comment.body).not.toContain('<b>');
    expect(created1.comment.body).toContain('频响曲线');
    expect(created1.comment.mentions).toHaveLength(2);
    expect(created1.dispatches).toHaveLength(2);
    expect(created1.dispatches[0]!.deliveryMode).toBe('allowlist_sent');
    expect(created1.dispatches[0]!.deepLink).toBe(
      `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=TASK-88&commentId=${created1.comment.id}`,
    );
    expect(created1.dispatches[1]!.deliveryMode).toBe('blocked_non_allowlist');
    expect(transport).toHaveBeenCalledTimes(1);

    // Ensure mentions_json strictly contains ONLY userId/displayName/feishuOpenId (no email/phone)
    const rawMentions = db._rows('rd_comments')[0].mentions_json;
    for (const m of rawMentions) {
      expect(Object.keys(m).sort()).toEqual(['displayName', 'feishuOpenId', 'userId']);
    }

    // Second comment chronologically later
    const created2 = await createComment(
      db,
      {
        entityType: 'task',
        entityId: 'TASK-88',
        parentCommentId: created1.comment.id,
        body: '已收到，今天下午输出测试数据。',
      },
      actorB,
      { env: {}, now: new Date('2026-12-10T09:00:00.000Z') },
    );

    // Chronological ascending pagination
    const page1 = await listComments(db, { entityType: 'task', entityId: 'TASK-88', page: 1, pageSize: 1 });
    expect(page1.total).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.items[0]!.id).toBe(created1.comment.id);

    // Cross-user retract by non-privileged user => 403 FORBIDDEN
    await expect(deleteComment(db, created1.comment.id, actorB)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });

    // Author retract => soft-deleted & masked in list
    const retracted1 = await deleteComment(db, created1.comment.id, actorA);
    expect(retracted1.retracted).toBe(true);
    expect(retracted1.comment.isDeleted).toBe(true);
    expect(retracted1.comment.body).toBe(COMMENT_DELETED_PLACEHOLDER);
    expect(retracted1.comment.mentions).toEqual([]);

    // rd_builder can retract another user's comment
    const retracted2 = await deleteComment(db, created2.comment.id, builder);
    expect(retracted2.retracted).toBe(true);
    expect(retracted2.comment.body).toBe(COMMENT_DELETED_PLACEHOLDER);

    const afterList = await listComments(db, { entityType: 'task', entityId: 'TASK-88' });
    expect(afterList.items.map((c) => c.body)).toEqual([
      COMMENT_DELETED_PLACEHOLDER,
      COMMENT_DELETED_PLACEHOLDER,
    ]);
  });

  it('rejects PII (email/phone), >4000-char body, and pure XSS script payloads', async () => {
    const db = createInMemoryCollabDb();
    const actor = { userId: '101', name: '研发工程师', roles: ['rd_member'] };

    await expect(
      createComment(db, { entityType: 'issue', entityId: 'ISS-1', body: '请联系 role@example.org 处理' }, actor),
    ).rejects.toMatchObject({ status: 400, code: 'PII_VIOLATION' });

    await expect(
      createComment(db, { entityType: 'issue', entityId: 'ISS-1', body: '联系电话 ' + ('1' + '3'.repeat(10)) + '' }, actor),
    ).rejects.toMatchObject({ status: 400, code: 'PII_VIOLATION' });

    await expect(
      createComment(
        db,
        { entityType: 'issue', entityId: 'ISS-1', body: 'a'.repeat(COMMENT_MAX_BODY_LENGTH + 1) },
        actor,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'COMMENT_BODY_TOO_LONG' });

    await expect(
      createComment(db, { entityType: 'issue', entityId: 'ISS-1', body: '<script>evil()</script>' }, actor),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_COMMENT_INPUT' });

    // Boundary: exact 4000 characters succeeds
    const exactMax = await createComment(
      db,
      { entityType: 'issue', entityId: 'ISS-1', body: '核'.repeat(COMMENT_MAX_BODY_LENGTH) },
      actor,
      { env: {} },
    );
    expect(exactMax.comment.body.length).toBe(COMMENT_MAX_BODY_LENGTH);
  });
});

describe('Overdue Escalation Scanner, Idempotency (23505) & Single-Flight Lock', () => {
  beforeEach(() => {
    resetEscalationScanStateForTests();
  });

  it.each(['missing', 'disabled', 'unreadable', 'no transport'])(
    'keeps an allowlisted escalation in dry_run with %s', async (condition) => {
      const db = createInMemoryCollabDb();
      if (condition !== 'missing') await seedLiveCards(db, condition !== 'disabled');
      if (condition === 'unreadable') {
        db.getCollection('rd_workbox_audit_logs').model.findAll = vi.fn().mockRejectedValue(new Error('offline'));
      }
      db._rows('rd_tasks').push({
        id: 1, task_code: 'T-POLICY', title: '策略验证', status: 'in_progress', due_date: '2026-12-08',
        assignee_name: '工程师', assignee_open_id: 'ou_policy_test',
      });
      const transport = vi.fn().mockResolvedValue({ status: 200 });
      const result = await runEscalationScan(db, { dryRun: false, asOfDate: '2026-12-10' }, {
        env: { RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_policy_test' },
        transport: condition === 'no transport' ? undefined : transport,
      });
      expect(result.dispatches).toMatchObject([{ deliveryMode: 'dry_run', sent: false }]);
      expect(db._rows('rd_escalation_logs')[0].delivery_mode).toBe('dry_run');
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it('scans all 4 domains, classifies L1/L2/L3 accurately, and deduplicates same-day reruns', async () => {
    const db = createInMemoryCollabDb();
    await seedLiveCards(db);
    const transport = vi.fn(async () => ({ messageId: 'om_escal', status: 200 }));

    // 1. rd_tasks: L1_soon (in 2 days), L2_overdue (2 days late), L3_manager (5 days late), closed (ignored), far future (ignored)
    db._rows('rd_tasks').push(
      { id: 1, task_code: 'T-SOON', title: '原理图复审', status: 'in_progress', due_date: '2026-12-12', assignee_name: '硬件工程师', assignee_open_id: 'ou_allowlist_test_001' },
      { id: 2, task_code: 'T-OVER2', title: 'EMC 预扫整改', status: 'in_progress', due_date: '2026-12-08', assignee_name: '测试负责人', assignee_open_id: 'ou_non_allowlist_777' },
      { id: 3, task_code: 'T-OVER5', title: '整机跌落验证', status: 'blocked', due_date: '2026-12-05', assignee_name: '结构工程师', manager_name: 'PDT经理', manager_open_id: 'ou_allowlist_test_001' },
      { id: 4, task_code: 'T-DONE', title: '已关闭任务', status: 'done', due_date: '2026-12-01', assignee_name: '硬件工程师' },
      { id: 5, task_code: 'T-FUTURE', title: '远期任务', status: 'todo', due_date: '2026-12-25', assignee_name: '硬件工程师' },
    );
    // 2. rd_issues: L2_overdue
    db._rows('rd_issues').push(
      { id: 11, issue_code: 'ISS-09', title: '低温启动偶发异常', status: 'fixing', due_date: '2026-12-09', owner_name: '软件工程师' },
    );
    // 3. rd_workflow_nodes: L3 via delay_days=6
    db._rows('rd_workflow_nodes').push(
      { id: 21, project_work_item_id: 'PRJ-1', node_key: 'TR4A', name: 'TR4A 试产准出评审', status: 'doing', delay_days: 6, owner_role: 'PDT经理' },
    );
    // 4. rd_plm_compliance_certs: L3_manager (expires today, within <=7d compliance cert escalation window)
    db._rows('rd_plm_compliance_certs').push(
      { id: 31, cert_no: 'EX-2026-88', cert_type: '防爆Ex', product_name: 'DEMO5101', expires_at: '2026-12-10' },
    );

    const env = {
      RD_FEISHU_NOTIFY_LIVE: 'true',
      RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_allowlist_test_001',
    };

    const run1 = await runEscalationScan(
      db,
      { dryRun: false, asOfDate: '2026-12-10' },
      { env, transport },
    );

    expect(run1.runDate).toBe('2026-12-10');
    expect(run1.candidatesFound).toBe(6);
    expect(run1.createdLogs).toBe(6);
    expect(run1.skippedDuplicateCount).toBe(0);
    expect(run1.levelBreakdown).toEqual({ L1_soon: 1, L2_overdue: 2, L3_manager: 3 });
    // Only the 2 items targeting ou_allowlist_test_001 are sent; non-allowlist are blocked
    expect(run1.deliveryBreakdown.allowlist_sent).toBe(2);
    expect(run1.deliveryBreakdown.blocked_non_allowlist).toBe(4);
    expect(transport).toHaveBeenCalledTimes(2);

    // Dedupe key strictly follows YYYY-MM-DD:type:id:level
    const dedupeKeys = db._rows('rd_escalation_logs').map((r: any) => r.dedupe_key);
    expect(dedupeKeys).toContain('2026-12-10:task:T-SOON:L1_soon');
    expect(dedupeKeys).toContain('2026-12-10:task:T-OVER2:L2_overdue');
    expect(dedupeKeys).toContain('2026-12-10:task:T-OVER5:L3_manager');
    expect(dedupeKeys).toContain('2026-12-10:issue:ISS-09:L2_overdue');
    expect(dedupeKeys).toContain('2026-12-10:review_node:PRJ-1:TR4A:L3_manager');
    expect(dedupeKeys).toContain('2026-12-10:compliance_cert:EX-2026-88:L3_manager');

    // Second run same day => 100% deduplicated, transport NOT called again
    const run2 = await runEscalationScan(
      db,
      { dryRun: false, asOfDate: '2026-12-10' },
      { env, transport },
    );
    expect(run2.createdLogs).toBe(0);
    expect(run2.skippedDuplicateCount).toBe(6);
    expect(transport).toHaveBeenCalledTimes(2);

    // Logs query filtering works
    const l3Logs = await listEscalationLogs(db, { escalationLevel: 'L3_manager' }, { env });
    expect(l3Logs.total).toBe(3);
    expect(l3Logs.policySnapshot.allowlistCount).toBe(1);
  });

  it('applies 90/30/7 default thresholds for compliance_cert and honors rd_admin_configs escalation_policy overrides', async () => {
    const db = createInMemoryCollabDb();
    db._rows('rd_plm_compliance_certs').push(
      { id: 41, cert_no: 'CERT-91D', cert_type: 'CE', product_name: 'P1', expires_at: '2027-03-11' },
      { id: 42, cert_no: 'CERT-60D', cert_type: 'CE', product_name: 'P2', expires_at: '2027-02-08' },
      { id: 43, cert_no: 'CERT-20D', cert_type: 'Ex', product_name: 'P3', expires_at: '2026-12-30' },
      { id: 44, cert_no: 'CERT-5D', cert_type: 'Ex', product_name: 'P4', expires_at: '2026-12-15' },
    );

    const defaultRun = await runEscalationScan(db, {
      dryRun: true,
      asOfDate: '2026-12-10',
      entityTypes: ['compliance_cert'],
    });
    expect(defaultRun.candidatesFound).toBe(3);
    expect(defaultRun.levelBreakdown).toEqual({ L1_soon: 1, L2_overdue: 1, L3_manager: 1 });
    const keys = db._rows('rd_escalation_logs').map((r: any) => r.dedupe_key);
    expect(keys).toContain('2026-12-10:compliance_cert:CERT-60D:L1_soon');
    expect(keys).toContain('2026-12-10:compliance_cert:CERT-20D:L2_overdue');
    expect(keys).toContain('2026-12-10:compliance_cert:CERT-5D:L3_manager');

    // Override escalation_policy via rd_admin_configs (PR #847 schema)
    const customDb = createInMemoryCollabDb();
    customDb.collection({ name: 'rd_admin_configs', fields: [] });
    customDb._rows('rd_admin_configs').push({
      module: 'escalation_policy',
      payload: {
        task: { warningDays: 10, overdueDays: 2, escalationDays: 5 },
        compliance_cert: { warningDays: 120, overdueDays: 45, escalationDays: 14 },
      },
    });
    customDb._rows('rd_tasks').push(
      { id: 51, task_code: 'T-7D-BEFORE', title: '提前7天预警任务', status: 'in_progress', due_date: '2026-12-17', assignee_name: '硬件工程师' },
      { id: 52, task_code: 'T-4D-OVER', title: '超期4天未升L3任务', status: 'in_progress', due_date: '2026-12-06', assignee_name: '硬件工程师' },
    );
    customDb._rows('rd_plm_compliance_certs').push(
      { id: 53, cert_no: 'CERT-100D', cert_type: 'RoHS', product_name: 'P5', expires_at: '2027-03-20' },
      { id: 54, cert_no: 'CERT-12D', cert_type: 'RoHS', product_name: 'P6', expires_at: '2026-12-22' },
    );

    const customRun = await runEscalationScan(customDb, {
      dryRun: true,
      asOfDate: '2026-12-10',
      entityTypes: ['task', 'compliance_cert'],
    });
    const customKeys = customDb._rows('rd_escalation_logs').map((r: any) => r.dedupe_key);
    expect(customKeys).toContain('2026-12-10:task:T-7D-BEFORE:L1_soon');
    expect(customKeys).toContain('2026-12-10:task:T-4D-OVER:L2_overdue');
    expect(customKeys).toContain('2026-12-10:compliance_cert:CERT-100D:L1_soon');
    expect(customKeys).toContain('2026-12-10:compliance_cert:CERT-12D:L3_manager');
    expect(customRun.candidatesFound).toBe(4);
  });

  it('handles PG 23505 unique conflict safely without sending duplicate Feishu cards and enforces single-flight lock', async () => {
    const db = createInMemoryCollabDb({
      simulate23505OnDedupeKeys: new Set(['2026-12-10:task:T-RACE:L2_overdue']),
    });
    await seedLiveCards(db);
    const transport = vi.fn(async () => ({ messageId: 'om_race', status: 200 }));
    db._rows('rd_tasks').push({
      id: 1,
      task_code: 'T-RACE',
      title: '并发去重测试任务',
      status: 'in_progress',
      due_date: '2026-12-08',
      assignee_name: '硬件工程师',
      assignee_open_id: 'ou_allowlist_test_001',
    });

    const raceRes = await runEscalationScan(
      db,
      { dryRun: false, asOfDate: '2026-12-10' },
      {
        env: { RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_allowlist_test_001' },
        transport,
      },
    );
    expect(raceRes.createdLogs).toBe(0);
    expect(raceRes.skippedDuplicateCount).toBe(1);
    expect(transport).not.toHaveBeenCalled();

    // Single-flight lock rejects overlapping concurrent scan with 409
    let releaseFirst!: () => void;
    const blockingDb = createInMemoryCollabDb();
    const origFindAll = blockingDb.getCollection('rd_tasks').model.findAll;
    blockingDb.getCollection('rd_tasks').model.findAll = async (opts: any) => {
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      return origFindAll(opts);
    };

    const p1 = runEscalationScan(blockingDb, { dryRun: true, entityTypes: ['task'], asOfDate: '2026-12-10' });
    await Promise.resolve();
    await expect(
      runEscalationScan(blockingDb, { dryRun: true, entityTypes: ['task'], asOfDate: '2026-12-10' }),
    ).rejects.toMatchObject({ status: 409, code: 'ESCALATION_SCAN_IN_FLIGHT' });

    releaseFirst();
    const settled = await p1;
    expect(settled.candidatesFound).toBe(0);
  });
});

describe('Actions Fail-Closed DB Auth & Safe Author Resolution', () => {
  beforeEach(() => {
    resetEscalationScanStateForTests();
  });

  it('rejects unauthenticated and guest callers with 401 across all 5 actions', async () => {
    const db = createInMemoryCollabDb({ withRolesUsers: true });
    const actions = createCollabOpsActions({ db } as any, { env: {} });

    expect(Object.keys(actions).sort()).toEqual([...COLLAB_OPS_ACTION_NAMES].sort());

    for (const actionName of COLLAB_OPS_ACTION_NAMES) {
      const ctx = makeActionCtx({ db, user: null });
      await actions[actionName](ctx as any, async () => {});
      expect(ctx.status).toBe(401);
      expect(ctx.body.code).toBe('UNAUTHORIZED');

      const guestCtx = makeActionCtx({ db, user: { id: 'guest', username: 'guest', isGuest: true } });
      await actions[actionName](guestCtx as any, async () => {});
      expect(guestCtx.status).toBe(401);
    }
  });

  it('ignores forged X-Role header using DB roles and never falls back to user.email for authorName', async () => {
    const db = createInMemoryCollabDb({ withRolesUsers: true });
    db._rows('rolesUsers').push(
      { userId: 501, roleName: 'rd_viewer' },
      { userId: 502, roleName: 'rd_member' },
      { userId: 503, roleName: 'rd_pmo' },
    );
    const actions = createCollabOpsActions({ db } as any, { env: {} });

    // Forged X-Role: admin on rd_viewer => 403 on escalationScanRun
    const forgedCtx = makeActionCtx({
      db,
      user: { id: 501, email: 'role@example.org', roles: ['admin'] },
      currentRole: 'admin',
      headers: { 'x-role': 'admin' },
      body: { dryRun: true },
    });
    await actions.escalationScanRun(forgedCtx as any, async () => {});
    expect(forgedCtx.status).toBe(403);
    expect(forgedCtx.body.code).toBe('FORBIDDEN');

    // Ordinary rd_member is denied 403 on governance escalation scan
    const memberDeniedCtx = makeActionCtx({
      db,
      user: { id: 502, nickname: '硬件工程师' },
      body: {},
    });
    await actions.escalationScanRun(memberDeniedCtx as any, async () => {});
    expect(memberDeniedCtx.status).toBe(403);
    expect(memberDeniedCtx.body.code).toBe('FORBIDDEN');

    // Authorized rd_pmo triggers scan (defaults to dryRun)
    const allowedScanCtx = makeActionCtx({
      db,
      user: { id: 503, nickname: 'PMO治理专员' },
      body: {},
    });
    await actions.escalationScanRun(allowedScanCtx as any, async () => {});
    expect(allowedScanCtx.status).toBe(200);
    expect(allowedScanCtx.body.data.dryRunRequested).toBe(true);

    // Comment created by user whose only identifier is email => authorName NEVER uses email
    const commentCtx = makeActionCtx({
      db,
      user: { id: 501, email: 'role@example.org', username: 'role@example.org' },
      body: {
        entityType: 'ecr',
        entityId: 'ECR-2026-01',
        body: '请确认变更影响范围。',
      },
    });
    await actions.commentsCreate(commentCtx as any, async () => {});
    expect(commentCtx.status).toBe(201);
    expect(commentCtx.body.data.comment.authorName).toBe('用户#501');
    expect(commentCtx.body.data.comment.authorName).not.toContain('@');
  });
});
