import { createHash, createHmac } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import { createComment } from '../src/server/collab-ops/comments-service';
import { dispatchFeishuCardSafely } from '../src/server/collab-ops/feishu-dispatch-guard';
import {
  FEISHU_TOKEN_ENDPOINT,
  buildFeishuImMessagesUrl,
  resetFeishuTokenCacheForTests,
  resolveFeishuTenantAccessToken,
} from '../src/server/collab-ops/feishu-open-client';
import { createDefectFeishuActions } from '../src/server/defect-feishu/actions';
import {
  computeFeishuDuplexSignature,
  dispatchFeishuApprovalCard,
} from '../src/server/defect-feishu/feishu-duplex-service';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { signCardAction } from '../src/server/ipd/feishu-card-service';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { ensureRdPmoRoleExists, RD_PMO_ROLE_SEED } from '../src/server/plugin-schema-bootstrap';
import { createWave3Actions } from '../src/server/plugin-wave3-actions';
import { createWave4ReadinessActions } from '../src/server/wave4-readiness/actions';
import { SUNSET_MANAGER_ROLES, updateSunsetState } from '../src/server/wave4-readiness/sunset-controls';

const TEST_HMAC_SECRET = 'feishu-gray-loop-test-hmac-secret-at-least-32-bytes';
const TEST_ENCRYPT_KEY = 'feishu-gray-loop-encrypt-key-32-bytes';
const TEST_VERIFY_TOKEN = 'feishu-gray-loop-verify-token';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.some((item) => String(row[k]) === String(item))) return false;
      continue;
    }
    if (String(row[k]) !== String(v)) return false;
  }
  return true;
}

function createGrayLoopMockDb(seed: Record<string, Array<Record<string, any>>> = {}) {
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
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (opts.order?.[0]?.[1] === 'DESC') {
          rows = [...rows].reverse();
        }
        if (typeof opts.limit === 'number') {
          rows = rows.slice(0, opts.limit);
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async count(opts: Record<string, any> = {}) {
        return getRows().filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const row = {
          id: values.id ?? autoId++,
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
      query: vi.fn(async () => [[], 0]),
      async transaction(fn: (tx: unknown) => Promise<unknown>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    collection(def: { name: string }) {
      const col = { name: def.name, model: makeModel(def.name) };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    _removeCollection(name: string) {
      collections.delete(name);
    },
    _rows(name: string) {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    },
  };

  for (const [name, rows] of Object.entries(seed)) {
    db.collection({ name });
    db._rows(name).push(...rows.map((r) => structuredClone(r)));
  }

  return db as Database & {
    _removeCollection(name: string): void;
    _rows(name: string): Array<Record<string, any>>;
  };
}

function makeCtx(params: {
  db: Database;
  user?: Record<string, unknown> | null;
  body?: Record<string, unknown>;
  rawBody?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  method?: string;
}) {
  const ctx: any = {
    db: params.db,
    state: {
      currentUser: params.user ?? null,
    },
    request: {
      method: params.method ?? 'POST',
      headers: params.headers ?? {},
      body: params.body ?? {},
      rawBody: params.rawBody,
      query: params.query ?? {},
    },
    action: { params: { values: params.body ?? {} } },
    headers: params.headers ?? {},
    status: 200,
    body: undefined,
    set: vi.fn(),
  };
  return ctx;
}

function seedLiveCardsEnabled(db: ReturnType<typeof createGrayLoopMockDb>) {
  if (!db.getCollection('rd_workbox_audit_logs')) {
    db.collection({ name: 'rd_workbox_audit_logs', fields: [] });
  }
  db._rows('rd_workbox_audit_logs').push({
    id: 1,
    action: 'sunset_control',
    actor_user_id: 11,
    actor_name: 'PMO',
    created_at: new Date(),
    detail_json: {
      key: 'liveCards',
      enabled: true,
      reason: 'gray-stage-1',
      version: 1,
      before: false,
      flags: { allLogin: false, liveCards: true, nativeOnly: false, legacySync: true },
    },
  });
}

function computeLarkSignature(timestamp: string, nonce: string, encryptKey: string, rawBody: string): string {
  return createHash('sha256')
    .update(`${timestamp}${nonce}${encryptKey}${rawBody}`, 'utf8')
    .digest('hex');
}

describe('Feishu Gray Stage-1 Closure (5 Blockers + Audit Fail-Closed + Role Parity)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    resetFeishuTokenCacheForTests();
  });

  afterEach(() => {
    resetFeishuTokenCacheForTests();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('Blocker 1 & 2: Wave3 reads process.env by default, enforces send RBAC (401/403), and Fail-Closed when audit tables are missing/failing', async () => {
    const db = createGrayLoopMockDb({
      users: [
        { id: 11, nickname: 'PMO治理员', feishuOpenId: 'ou_pmo_001' },
        { id: 12, nickname: '研发成员', feishuOpenId: 'ou_member_002' },
        { id: 13, nickname: '构建负责人', feishuOpenId: 'ou_builder_003' },
      ],
      rolesUsers: [
        { userId: 11, roleName: 'rd_pmo' },
        { userId: 12, roleName: 'rd_member' },
        { userId: 13, roleName: 'rd_builder' },
      ],
      rd_comments: [],
      rd_escalation_logs: [],
      rd_feishu_approval_cards: [],
      rd_plm_ecrs: [{ id: 1, ecr_no: 'ECR-GRAY-01', title: '散热改进', status: 'evaluating', applicant_user_id: '12', applicant: '研发成员' }],
      rd_projects: [{ id: 1, work_item_id: 'PRJ-GRAY-01', name: '灰度项目', source: 'native' }],
      rd_workflow_nodes: [{ id: 1, project_work_item_id: 'PRJ-GRAY-01', node_key: 'act_hw', name: '硬件设计', stage_label: 'EVT', owner_role: '硬件工程师', lock_version: 1, status: 'in_progress' }],
      rd_node_audit_logs: [],
    });

    // Runtime process.env passthrough (no `{ env: {} }` masking in createWave3Actions)
    process.env.RD_FEISHU_NOTIFY_LIVE = 'true';
    process.env.RD_FEISHU_NOTIFY_ALLOWLIST = 'ou_pmo_001';

    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, data: { message_id: 'om_should_not_send' } }),
    }));
    const wave3 = createWave3Actions(db, { fetchFn: fetchSpy as any });

    // 1. Audit table `rd_workbox_audit_logs` missing -> commentsCreate & feishuApprovalDispatch & ipdFeishuCardSend MUST Fail-Closed (zero outbound)
    const commentCtx = makeCtx({
      db,
      user: { id: 12, nickname: '研发成员' },
      body: {
        entityType: 'task',
        entityId: 'TSK-1',
        body: '请 @PMO治理员 核查',
        mentions: [{ userId: '11', displayName: 'PMO治理员', feishuOpenId: 'ou_pmo_001' }],
      },
    });
    await wave3.commentsCreate(commentCtx, async () => {});
    expect(commentCtx.status).toBe(201);
    expect(commentCtx.body.data.dispatches[0].deliveryMode).toBe('dry_run');
    expect(commentCtx.body.data.dispatches[0].sent).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // `escalationLogsList` sees runtime process.env liveEnabled=true via createWave3Actions()
    const logsCtx = makeCtx({ db, user: { id: 11, nickname: 'PMO治理员' } });
    await wave3.escalationLogsList(logsCtx, async () => {});
    expect(logsCtx.status).toBe(200);
    expect(logsCtx.body.data.policySnapshot.liveEnabled).toBe(true);
    expect(logsCtx.body.data.policySnapshot.allowlistCount).toBe(1);

    // Audit table `rd_workbox_audit_logs` missing -> dispatchFeishuApprovalCard stays dry_run, zero outbound
    const dispatchRes = await dispatchFeishuApprovalCard(
      db,
      { targetType: 'plm_ecr', targetId: 'ECR-GRAY-01', title: '无审计表阻断', approverUserId: 11, approverOpenId: 'ou_pmo_001' },
      { userId: '13', name: '构建负责人' },
      { env: { RD_FEISHU_TENANT_ACCESS_TOKEN: 'tok_static', RD_FEISHU_APPROVAL_ALLOWLIST: 'ou_pmo_001' }, fetchFn: fetchSpy as any },
    );
    expect(dispatchRes.delivered).toBe(false);
    expect(dispatchRes.card.deliveryMode).toBe('dry_run');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Audit table `rd_workbox_audit_logs` missing -> updateSunsetState throws Fail-Closed
    await expect(
      updateSunsetState(db, { userId: '11', name: 'PMO', roles: ['rd_pmo'], numericUserId: 11 }, {
        key: 'liveCards', enabled: true, reason: '尝试开启', version: 0,
      }),
    ).rejects.toMatchObject({ status: 500 });

    // ipdFeishuCardSend RBAC: anonymous -> 401, rd_member -> 403, missing rd_node_audit_logs -> 500 zero outbound
    const ipdActions = createIpdEngineActions(db, {
      RD_FEISHU_TENANT_ACCESS_TOKEN: 'tok_static',
      RD_FEISHU_APPROVAL_ALLOWLIST: 'ou_pmo_001',
    }, { fetchFn: fetchSpy as any });

    const anonSend = makeCtx({ db, user: null, body: {} });
    await ipdActions.ipdFeishuCardSend(anonSend, async () => {});
    expect(anonSend.status).toBe(401);

    const memberSend = makeCtx({
      db,
      user: { id: 12, nickname: '研发成员' },
      body: { projectId: 'PRJ-GRAY-01', nodeKey: 'act_hw', cardKind: 'node_assignment', expectedLockVersion: 1 },
    });
    await ipdActions.ipdFeishuCardSend(memberSend, async () => {});
    expect(memberSend.status).toBe(403);

    // Missing rd_node_audit_logs -> 500 Fail-Closed, zero fetch
    seedLiveCardsEnabled(db);
    db._removeCollection('rd_node_audit_logs');
    const missingAuditSend = makeCtx({
      db,
      user: { id: 11, nickname: 'PMO治理员' },
      body: {
        projectId: 'PRJ-GRAY-01',
        nodeKey: 'act_hw',
        cardKind: 'node_assignment',
        targetUserId: '11',
        targetOpenId: 'ou_pmo_001',
        expectedLockVersion: 1,
      },
    });
    await ipdActions.ipdFeishuCardSend(missingAuditSend, async () => {});
    expect(missingAuditSend.status).toBe(500);
    expect(fetchSpy).not.toHaveBeenCalled();

    // rd_escalation_logs write failure -> dispatchFeishuCardSafely throws before transport/fetch
    const escalCol = db.getCollection('rd_escalation_logs')!;
    escalCol.model.create = vi.fn().mockRejectedValue(new Error('DB write failed'));
    await expect(
      dispatchFeishuCardSafely(
        db,
        {
          dedupeKey: 'fail-write-1',
          entityType: 'task',
          entityId: 'TSK-1',
          escalationLevel: 'L1_soon',
          recipientName: 'PMO',
          recipientOpenId: 'ou_pmo_001',
          deepLink: '/rd/tasks',
          card: { schema: '2.0', config: { wide_screen_mode: true }, header: { template: 'blue', title: { tag: 'plain_text', content: 't' } }, body: { elements: [] } },
        },
        { env: { RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_pmo_001', RD_FEISHU_TENANT_ACCESS_TOKEN: 'tok_static' }, fetchFn: fetchSpy as any },
      ),
    ).rejects.toThrow('DB write failed');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Blocker 2 (#816): rd_builder and rd_pmo share identical authorization on full timesheet export and sunset controls', async () => {
    expect(SUNSET_MANAGER_ROLES.has('rd_builder')).toBe(true);
    expect(SUNSET_MANAGER_ROLES.has('rd_pmo')).toBe(true);
    expect(SUNSET_MANAGER_ROLES.has('rd_member')).toBe(false);

    const db = createGrayLoopMockDb({
      rolesUsers: [
        { userId: 11, roleName: 'rd_pmo' },
        { userId: 12, roleName: 'rd_member' },
        { userId: 13, roleName: 'rd_builder' },
      ],
      rd_workbox_audit_logs: [],
      rd_ipd_timesheets: [
        { id: 1, submitted_by_user_id: '12', project_id: 'P1', project_name: '项目甲', hours: 4, entry_date: '2026-12-01', onsite_type: 'none', onsite_allowance_eligible: false },
        { id: 2, submitted_by_user_id: '13', project_id: 'P2', project_name: '项目乙', hours: 6, entry_date: '2026-12-02', onsite_type: 'none', onsite_allowance_eligible: false },
      ],
    });
    const actions: Record<string, any> = { ...createWave4ReadinessActions(db), ...createIpdOpsActions(db) };

    for (const managerId of [11, 13]) {
      const expCtx = makeCtx({ db, user: { id: managerId }, query: { month: '2026-12' }, method: 'GET' });
      await actions.ipdTimesheetExport(expCtx, async () => {});
      expect(expCtx.status).toBe(200);
      expect(expCtx.body).toContain('项目甲');
      expect(expCtx.body).toContain('项目乙');

      const ctrlCtx = makeCtx({ db, user: { id: managerId }, method: 'GET' });
      await actions.feishuSunsetControls(ctrlCtx, async () => {});
      expect(ctrlCtx.status).toBe(200);
    }

    const memberExpCtx = makeCtx({ db, user: { id: 12 }, query: { month: '2026-12' }, method: 'GET' });
    await actions.ipdTimesheetExport(memberExpCtx, async () => {});
    expect(memberExpCtx.body).toContain('项目甲');
    expect(memberExpCtx.body).not.toContain('项目乙');

    const memberCtrlCtx = makeCtx({ db, user: { id: 12 }, method: 'GET' });
    await actions.feishuSunsetControls(memberCtrlCtx, async () => {});
    expect(memberCtrlCtx.status).toBe(403);
  });

  it('Blocker 3: official open.feishu.cn IM endpoint (open_id & union_id), cached tenant_access_token with early refresh, and single-user direct approval card dispatch', async () => {
    const apiBase = 'https://open.feishu.cn/open-apis';
    const openIdUrl = `${apiBase}/im/v1/messages?receive_id_type=open_id`;
    const unionIdUrl = `${apiBase}/im/v1/messages?receive_id_type=union_id`;
    expect(FEISHU_TOKEN_ENDPOINT).toBe(`${apiBase}/auth/v3/tenant_access_token/internal`);
    expect(buildFeishuImMessagesUrl('ou_abc123')).toBe(openIdUrl);
    expect(buildFeishuImMessagesUrl('on_xyz789')).toBe(unionIdUrl);

    let tokenCalls = 0;
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === FEISHU_TOKEN_ENDPOINT) {
        tokenCalls++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: 0,
            tenant_access_token: `t-mock-token-${tokenCalls}`,
            expire: 1000,
          }),
        } as any;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ code: 0, data: { message_id: 'om_direct_001' } }),
      } as any;
    });

    const appEnv = {
      FEISHU_APP_ID: 'cli_test_app',
      FEISHU_APP_SECRET: 'secret_test_do_not_log',
      RD_FEISHU_NOTIFY_LIVE: 'true',
      RD_FEISHU_NOTIFY_ALLOWLIST: 'ou_allow_1,on_allow_2',
      RD_FEISHU_APPROVAL_ALLOWLIST: 'ou_allow_1',
    };

    const t0 = 1_760_000_000_000;
    const tok1 = await resolveFeishuTenantAccessToken(appEnv, { fetchFn: mockFetch as any, nowMs: t0 });
    const tok2 = await resolveFeishuTenantAccessToken(appEnv, { fetchFn: mockFetch as any, nowMs: t0 + 100_000 });
    expect(tok1).toBe('t-mock-token-1');
    expect(tok2).toBe('t-mock-token-1');
    expect(tokenCalls).toBe(1);

    // Within early-refresh buffer (expire=1000s => buffer=250s => refresh at >=750s)
    const tok3 = await resolveFeishuTenantAccessToken(appEnv, { fetchFn: mockFetch as any, nowMs: t0 + 800_000 });
    expect(tok3).toBe('t-mock-token-2');
    expect(tokenCalls).toBe(2);

    // Static token backward compatibility takes precedence without calling auth endpoint
    const staticTok = await resolveFeishuTenantAccessToken(
      { ...appEnv, RD_FEISHU_TENANT_ACCESS_TOKEN: 'static_legacy_token' },
      { fetchFn: mockFetch as any, nowMs: t0 },
    );
    expect(staticTok).toBe('static_legacy_token');
    expect(tokenCalls).toBe(2);

    const db = createGrayLoopMockDb({
      rd_escalation_logs: [],
      rd_feishu_approval_cards: [],
      rd_plm_ecrs: [{ id: 1, ecr_no: 'ECR-DIRECT-1', title: '单人直发测试', status: 'evaluating', applicant_user_id: '12', applicant: '研发成员' }],
      rd_projects: [{ id: 1, work_item_id: 'PRJ-DIRECT-1', name: '直发项目', source: 'native' }],
      rd_workflow_nodes: [{ id: 1, project_work_item_id: 'PRJ-DIRECT-1', node_key: 'act_sw', name: '软件联调', stage_label: 'DVT', owner_role: '软件工程师', lock_version: 1, status: 'in_progress' }],
      rd_node_audit_logs: [],
      rolesUsers: [{ userId: 11, roleName: 'rd_pmo' }],
    });
    seedLiveCardsEnabled(db);

    // Collab-ops defaultFeishuTransport sends union_id to official open.feishu.cn URL
    const escalOutcome = await dispatchFeishuCardSafely(
      db,
      {
        dedupeKey: 'direct-union-1',
        entityType: 'task',
        entityId: 'TSK-9',
        escalationLevel: 'L1_soon',
        recipientName: '研发骨干',
        recipientOpenId: 'on_allow_2',
        deepLink: '/rd/tasks',
        card: { schema: '2.0', config: { wide_screen_mode: true }, header: { template: 'blue', title: { tag: 'plain_text', content: '通知' } }, body: { elements: [] } },
      },
      { env: appEnv, fetchFn: mockFetch as any, now: new Date(t0 + 801_000) },
    );
    expect(escalOutcome.sent).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      unionIdUrl,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer t-mock-token-2' }),
      }),
    );

    // dispatchFeishuApprovalCard single-user direct mode: allowlisted -> sent; non-allowlisted -> dry_run zero outbound
    const callsBefore = mockFetch.mock.calls.length;
    const blockedApproval = await dispatchFeishuApprovalCard(
      db,
      { targetType: 'plm_ecr', targetId: 'ECR-DIRECT-1', title: '非白名单拦截', approverUserId: 11, approverOpenId: 'ou_not_in_list' },
      { userId: '13', name: '构建负责人' },
      { env: appEnv, fetchFn: mockFetch as any, nowMs: t0 + 802_000 },
    );
    expect(blockedApproval.delivered).toBe(false);
    expect(blockedApproval.card.deliveryMode).toBe('dry_run');
    expect(mockFetch.mock.calls.length).toBe(callsBefore);

    const directApproval = await dispatchFeishuApprovalCard(
      db,
      { targetType: 'plm_ecr', targetId: 'ECR-DIRECT-1', title: '白名单单人直发', approverUserId: 11, approverOpenId: 'ou_allow_1' },
      { userId: '13', name: '构建负责人' },
      { env: appEnv, fetchFn: mockFetch as any, nowMs: t0 + 803_000 },
    );
    expect(directApproval.delivered).toBe(true);
    expect(directApproval.card.deliveryMode).toBe('allowlist_sent');
    expect(mockFetch).toHaveBeenLastCalledWith(
      openIdUrl,
      expect.objectContaining({ method: 'POST' }),
    );

    // ipdFeishuCardSend single-user direct mode
    const ipdActions = createIpdEngineActions(db, appEnv, { fetchFn: mockFetch as any });
    const ipdDirectCtx = makeCtx({
      db,
      user: { id: 11, nickname: 'PMO' },
      body: {
        projectId: 'PRJ-DIRECT-1',
        nodeKey: 'act_sw',
        cardKind: 'node_assignment',
        targetUserId: '11',
        targetOpenId: 'ou_allow_1',
        expectedLockVersion: 1,
      },
    });
    await ipdActions.ipdFeishuCardSend(ipdDirectCtx, async () => {});
    expect(ipdDirectCtx.status).toBe(200);
    expect(ipdDirectCtx.body.data.delivered).toBe(true);
    expect(ipdDirectCtx.body.data.deliveryMode).toBe('allowlist_sent');
  });

  it('Blocker 4: url_verification handshake (200/401) and native Feishu card callback (X-Lark-Signature + open_id DB mapping + SoD + already_decided)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const db = createGrayLoopMockDb({
      users: [
        { id: 11, nickname: 'PMO审批人', feishuOpenId: 'ou_pmo_approver' },
        { id: 12, nickname: '申请人', feishuUnionId: 'on_applicant_self' },
      ],
      rolesUsers: [
        { userId: 11, roleName: 'rd_pmo' },
        { userId: 12, roleName: 'rd_pmo' },
      ],
      rd_feishu_approval_cards: [],
      rd_plm_ecrs: [
        { id: 1, ecr_no: 'ECR-CB-01', title: '原生回调回写', status: 'evaluating', applicant_user_id: '12', applicant: '申请人' },
      ],
      rd_projects: [{ id: 1, work_item_id: 'PRJ-CB-01', name: '回调项目', source: 'native' }],
      rd_workflow_nodes: [
        { id: 1, project_work_item_id: 'PRJ-CB-01', node_key: 'act_hw', name: '硬件验证', stage_label: 'DVT', owner_role: 'PMO', lock_version: 1, status: 'pending' },
      ],
      rd_node_audit_logs: [],
    });

    const cbEnv = {
      RD_FEISHU_VERIFICATION_TOKEN: TEST_VERIFY_TOKEN,
      RD_FEISHU_ENCRYPT_KEY: TEST_ENCRYPT_KEY,
      RD_FEISHU_CARD_HMAC_SECRET: TEST_HMAC_SECRET,
    };

    const defectActions = createDefectFeishuActions(db, { env: cbEnv });
    const ipdActions = createIpdEngineActions(db, cbEnv);

    // 1. url_verification handshake on BOTH callbacks: valid token -> 200 { challenge }, bad token -> 401
    for (const handler of [defectActions.feishuApprovalCallback, ipdActions.ipdFeishuCardCallback]) {
      const okPayload = { type: 'url_verification', challenge: 'chal_ok_123', token: TEST_VERIFY_TOKEN };
      const okCtx = makeCtx({ db, body: okPayload, rawBody: JSON.stringify(okPayload) });
      await handler(okCtx, async () => {});
      expect(okCtx.status).toBe(200);
      expect(okCtx.body).toEqual({ challenge: 'chal_ok_123' });

      const badPayload = { type: 'url_verification', challenge: 'chal_bad', token: 'wrong_token' };
      const badCtx = makeCtx({ db, body: badPayload, rawBody: JSON.stringify(badPayload) });
      await handler(badCtx, async () => {});
      expect(badCtx.status).toBe(401);
    }

    // 2. Native Feishu interactive card callback on feishuApprovalCallback with X-Lark-Signature
    const card = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecr', targetId: 'ECR-CB-01', title: '原生回调验证', requestedMode: 'dry_run' },
        { userId: '12', name: '申请人' },
        { env: cbEnv },
      )
    ).card;

    // Applicant clicking via union_id -> mapped to user #12 -> SoD blocks with 403!
    const selfPayload = {
      schema: '2.0',
      event: {
        operator: { union_id: 'on_applicant_self' },
        action: { value: { cardToken: card.cardToken, decision: 'approve' } },
      },
    };
    const selfRaw = JSON.stringify(selfPayload);
    const selfSig = computeLarkSignature(String(nowSec), 'nonce-self', TEST_ENCRYPT_KEY, selfRaw);
    const selfCtx = makeCtx({
      db,
      body: selfPayload,
      rawBody: selfRaw,
      headers: {
        'x-lark-request-timestamp': String(nowSec),
        'x-lark-request-nonce': 'nonce-self',
        'x-lark-signature': selfSig,
      },
    });
    await defectActions.feishuApprovalCallback(selfCtx, async () => {});
    expect(selfCtx.status).toBe(403);

    // Independent PMO clicking via open_id -> mapped to user #11 -> applied (200), repeat click -> already_decided (200)
    const pmoPayload = {
      schema: '2.0',
      event: {
        operator: { open_id: 'ou_pmo_approver' },
        action: { value: { cardToken: card.cardToken, decision: 'approve' }, form_value: { comment: '同意放行' } },
      },
    };
    const pmoRaw = JSON.stringify(pmoPayload);
    const pmoSig = computeLarkSignature(String(nowSec), 'nonce-pmo', TEST_ENCRYPT_KEY, pmoRaw);
    const pmoCtx1 = makeCtx({
      db,
      body: pmoPayload,
      rawBody: pmoRaw,
      headers: {
        'x-lark-request-timestamp': String(nowSec),
        'x-lark-request-nonce': 'nonce-pmo',
        'x-lark-signature': pmoSig,
      },
    });
    await defectActions.feishuApprovalCallback(pmoCtx1, async () => {});
    expect(pmoCtx1.status).toBe(200);
    expect(pmoCtx1.body.data.outcome).toBe('applied');

    const pmoCtx2 = makeCtx({
      db,
      body: pmoPayload,
      rawBody: pmoRaw,
      headers: {
        'x-lark-request-timestamp': String(nowSec),
        'x-lark-request-nonce': 'nonce-pmo',
        'x-lark-signature': pmoSig,
      },
    });
    await defectActions.feishuApprovalCallback(pmoCtx2, async () => {});
    expect(pmoCtx2.status).toBe(200);
    expect(pmoCtx2.body.data.outcome).toBe('already_decided');
    expect(pmoCtx2.body.data.idempotent).toBe(true);

    // 3. Native Feishu interactive card callback on ipdFeishuCardCallback with X-Lark-Signature & dual Feishu identifiers (open_id + Feishu tenant user_id != local users.id)
    const signedAction = signCardAction(
      {
        action: 'update_status',
        projectId: 'PRJ-CB-01',
        nodeKey: 'act_hw',
        expectedLockVersion: 1,
        targetUserId: '11',
        targetStatus: 'in_progress',
      },
      TEST_HMAC_SECRET,
    );
    const ipdNativePayload = {
      schema: '2.0',
      event: {
        operator: { open_id: 'ou_pmo_approver', user_id: 'feishu_emp_9001' },
        action: { value: signedAction },
        context: { open_message_id: 'om_ipd_001' },
      },
    };
    const ipdRaw = JSON.stringify(ipdNativePayload);
    const ipdSig = computeLarkSignature(String(nowSec), 'nonce-ipd', TEST_ENCRYPT_KEY, ipdRaw);
    const ipdCbCtx = makeCtx({
      db,
      body: ipdNativePayload,
      rawBody: ipdRaw,
      headers: {
        'x-lark-request-timestamp': String(nowSec),
        'x-lark-request-nonce': 'nonce-ipd',
        'x-lark-signature': ipdSig,
      },
    });
    await ipdActions.ipdFeishuCardCallback(ipdCbCtx, async () => {});
    expect(ipdCbCtx.status).toBe(200);
    expect(ipdCbCtx.body.data.outcome).toBe('applied');
    expect(db._rows('rd_workflow_nodes')[0]?.status).toBe('in_progress');

    // Conflicting gateway operatorUserId vs open_id DB mapping -> 403 ACTOR_IDENTITY_CONFLICT
    const conflictPayload = {
      open_id: 'ou_pmo_approver',
      operatorUserId: '12',
      action: signedAction,
    };
    const conflictRaw = JSON.stringify(conflictPayload);
    const conflictSig = computeLarkSignature(String(nowSec), 'nonce-conflict', TEST_ENCRYPT_KEY, conflictRaw);
    const conflictCtx = makeCtx({
      db,
      body: conflictPayload,
      rawBody: conflictRaw,
      headers: {
        'x-lark-request-timestamp': String(nowSec),
        'x-lark-request-nonce': 'nonce-conflict',
        'x-lark-signature': conflictSig,
      },
    });
    await ipdActions.ipdFeishuCardCallback(conflictCtx, async () => {});
    expect(conflictCtx.status).toBe(403);
    expect(conflictCtx.body.error?.code).toBe('ACTOR_IDENTITY_CONFLICT');

    // Custom HMAC mode on ipdFeishuCardCallback with expired timestamp -> 401
    const expiredTs = String(nowSec - 400);
    const expiredHmac = computeFeishuDuplexSignature(TEST_HMAC_SECRET, expiredTs, 'n-exp', ipdRaw);
    const expiredCtx = makeCtx({
      db,
      body: ipdNativePayload,
      rawBody: ipdRaw,
      headers: {
        'x-feishu-timestamp': expiredTs,
        'x-feishu-nonce': 'n-exp',
        'x-feishu-signature': expiredHmac,
      },
    });
    const hmacOnlyIpd = createIpdEngineActions(db, { RD_FEISHU_CARD_HMAC_SECRET: TEST_HMAC_SECRET });
    await hmacOnlyIpd.ipdFeishuCardCallback(expiredCtx, async () => {});
    expect(expiredCtx.status).toBe(401);
  });

  it('Blocker 5: ensureRdPmoRoleExists creates rd_pmo idempotently and makes zero modifications if already present', async () => {
    const db = createGrayLoopMockDb({ roles: [] });

    const first = await ensureRdPmoRoleExists(db);
    expect(first).toEqual({ ensured: true, created: true });
    expect(db._rows('roles')).toHaveLength(1);
    expect(db._rows('roles')[0]).toMatchObject({
      name: RD_PMO_ROLE_SEED.name,
      title: RD_PMO_ROLE_SEED.title,
    });

    // Mutate existing title to confirm second call performs ZERO modification
    db._rows('roles')[0]!.title = '自定义 PMO 标题';
    const second = await ensureRdPmoRoleExists(db);
    expect(second).toEqual({ ensured: true, created: false });
    expect(db._rows('roles')).toHaveLength(1);
    expect(db._rows('roles')[0]!.title).toBe('自定义 PMO 标题');
  });
});
