import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FORBIDDEN_TERM = '\u95e8\u7981';

import {
  buildWorkboxDdlStatements,
  createWorkboxActions,
  ensureWorkboxTables,
  getWorkboxSummary,
  listDelegations,
  listWorkboxAuditLogs,
  revokeDelegation,
  upsertDelegation,
  WORKBOX_ACTION_NAMES,
  WORKBOX_COLLECTIONS,
  type WorkboxActor,
} from '../src/server/workbox/index.js';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (String(row[k] ?? '') !== String(v ?? '')) return false;
  }
  return true;
}

function createMockWorkboxDb(options: {
  dialect?: 'postgres' | 'sqlite';
  tables?: Record<string, Array<Record<string, any>>>;
} = {}) {
  const dialect = options.dialect ?? 'postgres';
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const executedSql: string[] = [];
  const lockHistory: Array<{ table: string; lock: unknown }> = [];
  let autoId = 1;
  let txCount = 0;

  function registerTable(name: string, seed: Array<Record<string, any>> = []) {
    tables.set(
      name,
      seed.map((row) => ({
        id: row.id ?? autoId++,
        ...structuredClone(row),
      })),
    );
    const getRows = () => tables.get(name)!;
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    const col = {
      name,
      model: {
        async findAll(opts: Record<string, any> = {}) {
          if (opts.lock) lockHistory.push({ table: name, lock: opts.lock });
          let rows = getRows().filter((r) => matchesWhere(r, opts.where));
          if (Array.isArray(opts.order)) {
            rows = [...rows].sort((a, b) => {
              for (const [field, dir] of opts.order) {
                const av = a[field] instanceof Date ? a[field].getTime() : a[field];
                const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
                const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
                if (av === bv) continue;
                return (av > bv ? 1 : -1) * mult;
              }
              return 0;
            });
          }
          return rows.map(wrap);
        },
        async findOne(opts: Record<string, any> = {}) {
          if (opts.lock) lockHistory.push({ table: name, lock: opts.lock });
          const found = getRows().find((r) => matchesWhere(r, opts.where));
          return found ? wrap(found) : null;
        },
        async create(values: Record<string, any>) {
          const row = { id: autoId++, ...structuredClone(values) };
          getRows().push(row);
          return wrap(row);
        },
        async update(values: Record<string, any>, opts: Record<string, any> = {}) {
          let affected = 0;
          for (const row of getRows()) {
            if (matchesWhere(row, opts.where)) {
              Object.assign(row, structuredClone(values));
              affected += 1;
            }
          }
          return [affected];
        },
      },
    };
    collections.set(name, col);
    return col;
  }

  for (const [name, seed] of Object.entries(options.tables ?? {})) {
    registerTable(name, seed);
  }

  const db: any = {
    getCollection: (name: string) => collections.get(name),
    collection: (def: any) => {
      if (!collections.has(def.name)) {
        registerTable(def.name, []);
      }
      return collections.get(def.name);
    },
    getRepository: (name: string) => {
      const col = collections.get(name);
      if (!col) return null;
      return {
        find: async (opts: { filter?: Record<string, any> } = {}) =>
          col.model.findAll({ where: opts.filter }),
      };
    },
    sequelize: {
      getDialect: () => dialect,
      options: { dialect },
      async query(sql: string) {
        executedSql.push(sql);
        if (sql.includes('to_regclass')) return [[{ rel: null }]];
        if (sql.includes('sqlite_master')) return [[]];
        return [[]];
      },
      async transaction(fn: (tx: any) => Promise<any>) {
        txCount += 1;
        return fn({ id: `tx-${txCount}`, LOCK: { UPDATE: 'UPDATE' } });
      },
    },
  };

  return {
    db,
    tables,
    executedSql,
    lockHistory,
    getTxCount: () => txCount,
    registerTable,
  };
}

function createActionCtx(overrides: {
  user?: Record<string, any> | null;
  currentRole?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, any>;
} = {}) {
  const ctx: any = {
    state: {
      ...(overrides.user !== undefined ? { currentUser: overrides.user } : {}),
      ...(overrides.currentRole ? { currentRole: overrides.currentRole } : {}),
    },
    headers: overrides.headers ?? {},
    request: {
      headers: overrides.headers ?? {},
      query: overrides.query ?? {},
      body: overrides.body ?? {},
    },
    action: { params: {} },
    status: 200,
    body: undefined,
  };
  return ctx;
}

describe('Workbox Server — Collections, DDL & Index Guardrails', () => {
  it('enforces <=60-byte index names and idempotent Postgres + SQLite DDL', async () => {
    for (const col of WORKBOX_COLLECTIONS) {
      for (const idx of col.indexes ?? []) {
        expect(idx.name).toBeTruthy();
        expect(Buffer.byteLength(idx.name!, 'utf8')).toBeLessThanOrEqual(60);
      }
    }

    for (const dialect of ['postgres', 'sqlite'] as const) {
      const stmts = buildWorkboxDdlStatements(dialect);
      expect(stmts.length).toBeGreaterThanOrEqual(7);
      for (const sql of stmts) {
        expect(sql).toMatch(/IF NOT EXISTS/);
        const idxMatch = sql.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "([^"]+)"/);
        if (idxMatch) {
          expect(Buffer.byteLength(idxMatch[1], 'utf8')).toBeLessThanOrEqual(60);
        }
      }

      const harness = createMockWorkboxDb({ dialect });
      const first = await ensureWorkboxTables(harness.db);
      const second = await ensureWorkboxTables(harness.db);
      expect(first.dialect).toBe(dialect);
      expect(first.executed).toBe(stmts.length);
      expect(second.executed).toBe(stmts.length);
      expect(harness.db.getCollection('rd_approval_delegations')).toBeTruthy();
      expect(harness.db.getCollection('rd_workbox_audit_logs')).toBeTruthy();
    }
  });
});

describe('Workbox Server — Fail-Closed Auth & Spoofed X-Role Protection', () => {
  it('returns 401 for unauthenticated/guest callers on all 4 actions', async () => {
    const harness = createMockWorkboxDb({
      tables: { rd_approval_delegations: [], rd_workbox_audit_logs: [] },
    });
    const actions = createWorkboxActions({ db: harness.db });
    expect(Object.keys(actions).sort()).toEqual([...WORKBOX_ACTION_NAMES].sort());

    for (const actionName of WORKBOX_ACTION_NAMES) {
      const ctx = createActionCtx({ user: null });
      await actions[actionName](ctx, async () => {});
      expect(ctx.status).toBe(401);
      expect(ctx.body.code).toBe('UNAUTHENTICATED');
    }
  });

  it('rejects spoofed X-Role: root header without canonical DB role (403) and allows DB-verified rd_builder', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_approval_delegations: [],
        rd_workbox_audit_logs: [],
        rolesUsers: [
          { userId: '1001', roleName: 'member' },
          { userId: '7001', roleName: 'rd_builder' },
        ],
      },
    });
    const actions = createWorkboxActions({ db: harness.db });

    // Regular member spoofing X-Role: root and ctx.state.currentRole='root' trying to configure user 1002
    const spoofCtx = createActionCtx({
      user: { id: 1001, nickname: '硬件工程师', roles: ['root'] },
      currentRole: 'root',
      headers: { 'x-role': 'root' },
      body: {
        delegator_user_id: '1002',
        delegate_user_id: '1003',
        delegate_name: '测试负责人',
        scope: 'all',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-15T00:00:00.000Z',
      },
    });
    await actions.workboxDelegationUpsert(spoofCtx, async () => {});
    expect(spoofCtx.status).toBe(403);
    expect(spoofCtx.body.code).toBe('FORBIDDEN_DELEGATION_OWNER');

    // Spoofed list of another user's delegations is also 403
    const spoofListCtx = createActionCtx({
      user: { id: 1001, nickname: '硬件工程师' },
      headers: { 'x-role': 'root' },
      query: { delegatorUserId: '1002' },
    });
    await actions.workboxDelegationsList(spoofListCtx, async () => {});
    expect(spoofListCtx.status).toBe(403);

    // Canonical DB rd_builder user 7001 CAN configure delegation for user 1002
    const adminCtx = createActionCtx({
      user: { id: 7001, nickname: '研发管理员' },
      body: {
        delegator_user_id: '1002',
        delegator_name: '结构工程师',
        delegate_user_id: '1003',
        delegate_name: '测试负责人',
        scope: 'drawing_signoff',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-15T00:00:00.000Z',
      },
    });
    await actions.workboxDelegationUpsert(adminCtx, async () => {});
    expect(adminCtx.status).toBe(201);
    expect(adminCtx.body.data.delegator_user_id).toBe('1002');
  });
});

describe('Workbox Server — Delegation Rules, FOR UPDATE Overlap, CAS & Zero-PII Audit', () => {
  const actor1001: WorkboxActor = { userId: '1001', name: '硬件工程师', roles: ['member'] };
  const fixedNow = new Date('2026-12-10T08:00:00.000Z');

  it('blocks self-delegation (400), inverted window (400), and PII in fields (400)', async () => {
    const harness = createMockWorkboxDb({
      tables: { rd_approval_delegations: [], rd_workbox_audit_logs: [] },
    });

    await expect(
      upsertDelegation(
        harness.db,
        {
          delegate_user_id: '1001',
          delegate_name: '硬件工程师',
          scope: 'all',
          valid_from: '2026-12-10T00:00:00.000Z',
          valid_to: '2026-12-12T00:00:00.000Z',
        },
        actor1001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'SELF_DELEGATION_FORBIDDEN' });

    await expect(
      upsertDelegation(
        harness.db,
        {
          delegate_user_id: '1002',
          delegate_name: '结构工程师',
          scope: 'all',
          valid_from: '2026-12-12T00:00:00.000Z',
          valid_to: '2026-12-10T00:00:00.000Z',
        },
        actor1001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_TIME_RANGE' });

    await expect(
      upsertDelegation(
        harness.db,
        {
          delegate_user_id: '1002',
          delegate_name: 'role@example.org',
          scope: 'all',
          valid_from: '2026-12-10T00:00:00.000Z',
          valid_to: '2026-12-12T00:00:00.000Z',
        },
        actor1001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'PII_FORBIDDEN' });
  });

  it('enforces transactional FOR UPDATE lock, scope overlap conflict (409), CAS lock_version (409), and zero-PII audit', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_approval_delegations: [],
        rd_workbox_audit_logs: [],
        rolesUsers: [{ userId: '1001', roleName: 'rd_engineer' }],
      },
    });
    const actions = createWorkboxActions({ db: harness.db });

    // Create via action with email ONLY (empty nickname/username) to prove zero-PII audit fallback
    const createCtx = createActionCtx({
      user: { id: 1001, nickname: '', username: '', email: 'role@example.org' },
      body: {
        delegate_user_id: '1002',
        delegate_name: '结构工程师',
        scope: 'ipd_review',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-14T00:00:00.000Z',
        reason: '客户现场支持',
      },
    });
    await actions.workboxDelegationUpsert(createCtx, async () => {});
    expect(createCtx.status).toBe(201);
    const created = createCtx.body.data;
    expect(created.lock_version).toBe(1);
    expect(harness.lockHistory.some((h) => h.table === 'rd_approval_delegations' && h.lock === 'UPDATE')).toBe(
      true,
    );

    // Zero-PII check on audit log
    const logs = await listWorkboxAuditLogs(harness.db, created.id);
    expect(logs).toHaveLength(1);
    expect(logs[0].action).toBe('delegation_create');
    expect(logs[0].actor_name).not.toContain('@');
    expect(logs[0].actor_name).not.toContain('private.engineer');
    expect(logs[0].actor_name).toContain('研发工程师#1001');

    // Overlapping `all` scope must fail with 409
    await expect(
      upsertDelegation(
        harness.db,
        {
          delegate_user_id: '1003',
          delegate_name: '测试负责人',
          scope: 'all',
          valid_from: '2026-12-12T00:00:00.000Z',
          valid_to: '2026-12-16T00:00:00.000Z',
        },
        actor1001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'DELEGATION_SCOPE_OVERLAP' });

    // Distinct non-`all` scope (`plm_change`) in the same window succeeds
    const second = await upsertDelegation(
      harness.db,
      {
        delegate_user_id: '1003',
        delegate_name: '测试负责人',
        scope: 'plm_change',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-14T00:00:00.000Z',
      },
      actor1001,
      fixedNow,
    );
    expect(second.scope).toBe('plm_change');

    // CAS update with stale expected_lock_version -> 409
    await expect(
      upsertDelegation(
        harness.db,
        {
          id: created.id,
          expected_lock_version: 99,
          delegate_user_id: '1002',
          delegate_name: '结构工程师',
          scope: 'ipd_review',
          valid_from: '2026-12-10T00:00:00.000Z',
          valid_to: '2026-12-15T00:00:00.000Z',
        },
        actor1001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'OPTIMISTIC_LOCK_CONFLICT' });

    // Valid CAS update bumps lock_version 1 -> 2
    const updated = await upsertDelegation(
      harness.db,
      {
        id: created.id,
        expected_lock_version: 1,
        delegate_user_id: '1002',
        delegate_name: '结构工程师',
        scope: 'ipd_review',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-15T00:00:00.000Z',
      },
      actor1001,
      fixedNow,
    );
    expect(updated.lock_version).toBe(2);

    // Revoke with stale lock_version -> 409; valid lock_version -> revoked
    await expect(
      revokeDelegation(harness.db, { id: created.id, expected_lock_version: 1 }, actor1001, fixedNow),
    ).rejects.toMatchObject({ status: 409, code: 'OPTIMISTIC_LOCK_CONFLICT' });

    const revoked = await revokeDelegation(
      harness.db,
      { id: created.id, expected_lock_version: 2, reason: '提前结束出差' },
      actor1001,
      fixedNow,
    );
    expect(revoked.status).toBe('revoked');
    expect(revoked.lock_version).toBe(3);

    const allLogs = await listWorkboxAuditLogs(harness.db, created.id);
    expect(allLogs.map((l) => l.action)).toEqual([
      'delegation_revoke',
      'delegation_update',
      'delegation_create',
    ]);
  });
});

describe('Workbox Server — Aggregation, Isolation, Expiration & Graceful Degradation', () => {
  const fixedNow = new Date('2026-12-10T08:00:00.000Z');
  const actor1001: WorkboxActor = { userId: '1001', name: '硬件工程师', roles: ['rd_engineer'] };
  const actor1002: WorkboxActor = { userId: '1002', name: '结构工程师', roles: ['rd_engineer'] };

  it('aggregates tasks, delegated approvals, deliverables & KPI with strict isolation and auto-expiration', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_projects: [
          { work_item_id: 'P-5106', name: 'DEMO5106 测试设备', stage: '开发', planned_release_date: '2026-12-12' },
        ],
        rd_ipd_tasks: [
          {
            id: 1,
            task_code: 'T-001',
            project_id: 'P-5106',
            title: '主板 EMC 整改',
            priority: 'P0',
            status: 'in_progress',
            assignee_user_id: '1001',
            assignee_name: '硬件工程师',
            planned_end: '2026-12-08',
          },
          {
            id: 2,
            task_code: 'T-002',
            project_id: 'P-5106',
            title: '结构防水胶圈验证',
            priority: 'P1',
            status: 'todo',
            assignee_user_id: '1002',
            assignee_name: '结构工程师',
            planned_end: '2026-12-11',
          },
          {
            id: 3,
            task_code: 'T-003',
            project_id: 'P-5106',
            title: '已完成任务不应出现',
            priority: 'P1',
            status: 'done',
            assignee_user_id: '1001',
            assignee_name: '硬件工程师',
            planned_end: '2026-12-05',
          },
        ],
        rd_ipd_issues: [
          {
            id: 10,
            issue_code: 'ISS-01',
            project_id: 'P-5106',
            title: '高低温重启异常',
            severity: 'S1',
            status: 'fixing',
            owner_user_id: '1001',
            owner_name: '硬件工程师',
            due_date: '2026-12-12',
          },
        ],
        rd_workflow_nodes: [
          {
            project_work_item_id: 'P-5106',
            node_key: 'TR4A',
            node_type: 'gate',
            lane_key: 'gate',
            code: 'TR4A',
            name: 'TR4A 样机发布评审',
            stage_label: '验证阶段',
            status: 'doing',
            owner_user_id: '1001',
            owner_name: '硬件工程师',
            delay_days: 0,
            raw_json: { planned_end: '2026-12-12' },
          },
        ],
        rd_node_deliverables: [
          {
            id: 20,
            project_work_item_id: 'P-5106',
            node_key: 'TR4A',
            deliverable_name: 'DVT 可靠性验证报告',
            artifact_kind: 'dvt_report',
            artifact_ref_id: 'DVT-5106',
            is_required: true,
            last_verified_status: 'block',
            bound_by_user_id: '1001',
            bound_by_role: '硬件工程师',
          },
          {
            id: 21,
            project_work_item_id: 'P-5106',
            node_key: 'TR4A',
            deliverable_name: '其他工程师交付件',
            artifact_kind: 'document',
            artifact_ref_id: 'DOC-OTHER',
            is_required: true,
            last_verified_status: 'pending',
            bound_by_user_id: '1002',
            bound_by_role: '结构工程师',
          },
        ],
        rd_plm_drawing_packages: [
          {
            id: 300,
            package_code: 'PKG-2026-001',
            product_code: 'DEMO5106',
            product_name: 'DEMO5106 测试设备',
            package_name: '整机结构试产图纸包',
            status: 'in_signoff',
            signoff_round: 1,
            created_by_user_id: '1009',
            owner_user_id: '1009',
            submitted_by_user_id: '1009',
          },
        ],
        rd_plm_package_signoffs: [
          {
            id: 30,
            package_id: 'PKG-2026-001',
            round: 1,
            signer_role: '结构评审',
            signer_user_id: '1002',
            signer_name: '结构工程师',
            decision: 'pending',
          },
        ],
        rd_plm_ecrs: [
          {
            id: 40,
            ecr_no: 'ECR-2026-009',
            title: '壳体材质切换评估',
            status: 'evaluating',
            applicant_user_id: '1003',
            evaluator_user_id: '1002',
            evaluator: '结构工程师',
          },
          {
            id: 41,
            ecr_no: 'ECR-SELF-SOD',
            title: '本人发起不得自审',
            status: 'evaluating',
            applicant_user_id: '1001',
            evaluator_user_id: '1001',
            evaluator: '硬件工程师',
          },
        ],
        rd_plm_ecns: [],
        rd_approval_delegations: [
          {
            id: 50,
            delegator_user_id: 1002,
            delegator_name: '结构工程师',
            delegate_user_id: 1001,
            delegate_name: '硬件工程师',
            scope: 'drawing_signoff',
            valid_from: '2026-12-09T00:00:00.000Z',
            valid_to: '2026-12-12T00:00:00.000Z',
            reason: '供应商驻厂开模',
            status: 'active',
            lock_version: 1,
            created_at: '2026-12-09T00:00:00.000Z',
            updated_at: '2026-12-09T00:00:00.000Z',
          },
          {
            id: 51,
            delegator_user_id: 1002,
            delegator_name: '结构工程师',
            delegate_user_id: 1001,
            delegate_name: '硬件工程师',
            scope: 'plm_change',
            valid_from: '2026-12-01T00:00:00.000Z',
            valid_to: '2026-12-05T00:00:00.000Z', // Already expired!
            reason: '历史出差已过期',
            status: 'active',
            lock_version: 1,
            created_at: '2026-12-01T00:00:00.000Z',
            updated_at: '2026-12-01T00:00:00.000Z',
          },
        ],
        rd_workbox_audit_logs: [],
      },
    });

    const summary = await getWorkboxSummary(harness.db, actor1001, { now: fixedNow });

    // Strict isolation: only 1001's open task + issue (not 1002's task, not completed task)
    expect(summary.myTasks.map((t) => t.code)).toEqual(['T-001', 'ISS-01']);
    expect(summary.myTasks[0].urgency).toBe('overdue');
    expect(summary.myTasks[1].urgency).toBe('due_soon');

    // Approvals: own TR4A + delegated PKG-2026-001 (from 1002 via active drawing_signoff)
    // Expired plm_change delegation (id=51) must NOT route ECR-2026-009!
    // Self-initiated ECR-SELF-SOD blocked by SoD!
    expect(summary.myApprovals.map((a) => a.refCode)).toEqual(['TR4A', 'PKG-2026-001']);
    const delegatedPkg = summary.myApprovals.find((a) => a.refCode === 'PKG-2026-001')!;
    expect(delegatedPkg.isDelegated).toBe(true);
    expect(delegatedPkg.delegatedFromName).toBe('结构工程师');

    // Deliverables: only 1001's deliverable (not 1002's)
    expect(summary.dueDeliverables.map((d) => d.artifactRefId)).toEqual(['DVT-5106']);
    expect(summary.dueDeliverables[0].urgency).toBe('overdue');

    // KPI accuracy
    expect(summary.kpi).toEqual({
      overdueCount: 2, // T-001 + DVT-5106
      dueSoonCount: 2, // ISS-01 + TR4A
      pendingApprovals: 2,
      delegatedToMeCount: 1,
      totalOpen: 5,
    });

    // After valid_to (2026-12-13), drawing_signoff delegation auto-expires
    const afterExpiry = await getWorkboxSummary(harness.db, actor1001, {
      now: new Date('2026-12-13T00:00:00.000Z'),
    });
    expect(afterExpiry.myApprovals.some((a) => a.isDelegated)).toBe(false);
    expect(afterExpiry.kpi.delegatedToMeCount).toBe(0);

    // Expired delegation shows effective_status === 'expired' in delegator's list
    const list1002 = await listDelegations(harness.db, actor1002, {
      now: new Date('2026-12-13T00:00:00.000Z'),
    });
    expect(list1002.items.every((d) => d.effective_status === 'expired')).toBe(true);
  });

  it('gracefully degrades with empty arrays and degradedSources when tables are missing', async () => {
    const emptyHarness = createMockWorkboxDb({
      tables: { rd_approval_delegations: [] },
    });
    const summary = await getWorkboxSummary(emptyHarness.db, actor1001, { now: fixedNow });
    expect(summary.myTasks).toEqual([]);
    expect(summary.myApprovals).toEqual([]);
    expect(summary.dueDeliverables).toEqual([]);
    expect(summary.kpi.totalOpen).toBe(0);
    expect(summary.degradedSources).toContain('rd_tasks');
    expect(summary.degradedSources).toContain('rd_plm_ecrs');
    expect(summary.degradedSources).toContain('rd_node_deliverables');
  });

  it('satisfies backend file size (<600 lines) and IPD terminology guardrails', () => {
    const serverDir = path.resolve(__dirname, '../src/server/workbox');
    const files = fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
      const lines = content.split(/\r?\n/).length;
      expect(lines, `${file} exceeds 600 lines`).toBeLessThan(600);
      expect(content.includes(FORBIDDEN_TERM), `${file} contains forbidden term`).toBe(false);
    }
  });
});

describe('Workbox Server — PR #48 Review Fixes (3 P0 + 3 P1 Adversarial PoCs)', () => {
  const fixedNow = new Date('2026-12-10T08:00:00.000Z');

  it('[P0-1] matches real production ECR (evaluating + null evaluator) and ECN (camelCase signerUserId/signer + JSON string + dept routing + initiator SoD)', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_projects: [{ work_item_id: 'P-1', name: 'DEMO5106', stage: '开发' }],
        rd_plm_ecrs: [
          {
            id: 1,
            ecr_no: 'ECR-2026-101',
            title: '真实生产新建 ECR（evaluator 为 null）',
            status: 'evaluating',
            applicant_user_id: '2001',
            evaluator: null,
            evaluator_user_id: null,
          },
          {
            id: 2,
            ecr_no: 'ECR-2026-102',
            title: '申请人本人不得自审',
            status: 'evaluating',
            applicant_user_id: '1001',
            evaluator: null,
            evaluator_user_id: null,
          },
        ],
        rd_plm_ecns: [
          {
            id: 11,
            ecn_no: 'ECN-2026-201',
            title: '驼峰 signerUserId 预绑 + JSON 字符串兼容',
            status: '评审中',
            initiator_user_id: '2001',
            ccb_signoffs_json: JSON.stringify([
              { dept: '硬件', decision: 'pending', signer: '硬件工程师', signerUserId: '1001' },
              { dept: '结构', decision: 'approved', signer: '结构工程师', signerUserId: '1002' },
            ]),
          },
          {
            id: 12,
            ecn_no: 'ECN-2026-202',
            title: '默认四部门未绑个人 ID（按部门角色与代理路由）',
            status: '评审中',
            initiator_user_id: '2001',
            ccb_signoffs_json: [
              { dept: '硬件', decision: 'pending', signer: null, signerUserId: null },
              { dept: '结构', decision: 'pending', signer: null, signerUserId: null },
              { dept: '品质采购', decision: 'pending', signer: null, signerUserId: null },
            ],
          },
          {
            id: 13,
            ecn_no: 'ECN-2026-SELF-SOD',
            title: '发起人本人不得会签自己的 ECN',
            status: '评审中',
            initiator_user_id: '1001',
            ccb_signoffs_json: [
              { dept: '硬件', decision: 'pending', signer: '硬件工程师', signerUserId: '1001' },
            ],
          },
        ],
        rd_approval_delegations: [
          {
            id: 60,
            delegator_user_id: '1002',
            delegator_name: '结构工程师',
            delegate_user_id: '1001',
            delegate_name: '硬件工程师',
            scope: 'plm_change',
            valid_from: '2026-12-09T00:00:00.000Z',
            valid_to: '2026-12-14T00:00:00.000Z',
            reason: '出差代理',
            status: 'active',
            lock_version: 1,
            created_at: '2026-12-09T00:00:00.000Z',
            updated_at: '2026-12-09T00:00:00.000Z',
          },
        ],
        rd_workbox_audit_logs: [],
      },
    });

    const hwActor: WorkboxActor = {
      userId: '1001',
      name: '硬件工程师',
      roles: ['rd_engineer', 'rd_hardware'],
      dbRolesVerified: true,
    };
    const summary = await getWorkboxSummary(harness.db, hwActor, { now: fixedNow });
    const refs = summary.myApprovals.map((a) => `${a.refCode}:${a.isDelegated ? 'deleg' : 'self'}`);

    // Real null-evaluator ECR matched; applicant self ECR excluded
    expect(refs).toContain('ECR-2026-101:self');
    expect(summary.myApprovals.some((a) => a.refCode === 'ECR-2026-102')).toBe(false);

    // CamelCase signerUserId ECN (parsed from JSON string) matched
    expect(refs).toContain('ECN-2026-201:self');
    // Default dept-based ECN matched for 硬件 (self) and 结构 (delegated from 结构工程师), NOT 品质采购
    expect(summary.myApprovals.some((a) => a.id === 'plm_ecn:ECN-2026-202:硬件:1001')).toBe(true);
    expect(summary.myApprovals.some((a) => a.id === 'plm_ecn:ECN-2026-202:结构:1002' && a.isDelegated)).toBe(
      true,
    );
    expect(summary.myApprovals.some((a) => a.id.includes('品质采购'))).toBe(false);
    // Initiator SoD enforced on ECN
    expect(summary.myApprovals.some((a) => a.refCode === 'ECN-2026-SELF-SOD')).toBe(false);
  });

  it('[P0-2] filters drawing signoffs strictly by parent package in_signoff + current signoff_round + originator SoD', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_plm_drawing_packages: [
          {
            package_code: 'PKG-DRAFT-STALE',
            package_name: '驳回退回草稿包',
            status: 'draft',
            signoff_round: 1,
            created_by_user_id: '2001',
            owner_user_id: '2001',
            submitted_by_user_id: '2001',
          },
          {
            package_code: 'PKG-RELEASED-STALE',
            package_name: '已签发红章包',
            status: 'released',
            signoff_round: 2,
            created_by_user_id: '2001',
            owner_user_id: '2001',
            submitted_by_user_id: '2001',
          },
          {
            package_code: 'PKG-ACTIVE-R2',
            package_name: '第2轮活跃会签包',
            status: 'in_signoff',
            signoff_round: 2,
            created_by_user_id: '2001',
            owner_user_id: '2001',
            submitted_by_user_id: '2001',
          },
          {
            package_code: 'PKG-SOD-ORIGINATOR',
            package_name: '发包人本人不可经代理自签',
            status: 'in_signoff',
            signoff_round: 1,
            created_by_user_id: '1001',
            owner_user_id: '2001',
            submitted_by_user_id: '2001',
          },
        ],
        rd_plm_package_signoffs: [
          {
            id: 1,
            package_id: 'PKG-DRAFT-STALE',
            round: 1,
            signer_role: '硬件会签',
            signer_user_id: '1001',
            signer_name: '硬件工程师',
            decision: 'pending',
          },
          {
            id: 2,
            package_id: 'PKG-RELEASED-STALE',
            round: 1,
            signer_role: '硬件会签',
            signer_user_id: '1001',
            signer_name: '硬件工程师',
            decision: 'pending',
          },
          {
            id: 3,
            package_id: 'PKG-ACTIVE-R2',
            round: 1, // Historical rejected round 1 pending must NOT appear!
            signer_role: '硬件会签',
            signer_user_id: '1001',
            signer_name: '硬件工程师',
            decision: 'pending',
          },
          {
            id: 4,
            package_id: 'PKG-ACTIVE-R2',
            round: 2, // Current active round 2 MUST appear!
            signer_role: '硬件会签',
            signer_user_id: '1001',
            signer_name: '硬件工程师',
            decision: 'pending',
          },
          {
            id: 5,
            package_id: 'PKG-SOD-ORIGINATOR',
            round: 1,
            signer_role: '结构会签',
            signer_user_id: '1002', // Delegated to 1001, but 1001 created the package!
            signer_name: '结构工程师',
            decision: 'pending',
          },
        ],
        rd_approval_delegations: [
          {
            id: 61,
            delegator_user_id: '1002',
            delegator_name: '结构工程师',
            delegate_user_id: '1001',
            delegate_name: '硬件工程师',
            scope: 'drawing_signoff',
            valid_from: '2026-12-09T00:00:00.000Z',
            valid_to: '2026-12-14T00:00:00.000Z',
            status: 'active',
            lock_version: 1,
            created_at: '2026-12-09T00:00:00.000Z',
            updated_at: '2026-12-09T00:00:00.000Z',
          },
        ],
        rd_workbox_audit_logs: [],
      },
    });

    const actor1001: WorkboxActor = { userId: '1001', name: '硬件工程师', roles: ['rd_hardware'] };
    const summary = await getWorkboxSummary(harness.db, actor1001, { now: fixedNow });
    expect(summary.myApprovals).toHaveLength(1);
    expect(summary.myApprovals[0].refCode).toBe('PKG-ACTIVE-R2');
    expect(summary.myApprovals[0].stageLabel).toBe('第 2 轮会签');
  });

  it('[P0-3] preserves original delegator_user_id when admin edits another user delegation (blocks self-delegation 400, overlap 409, and delegator mutation 400)', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_approval_delegations: [],
        rd_workbox_audit_logs: [],
      },
    });
    const admin7001: WorkboxActor = { userId: '7001', name: '研发管理员', roles: ['rd_builder'] };

    // Create two non-overlapping scopes for user 1002
    const d1 = await upsertDelegation(
      harness.db,
      {
        delegator_user_id: '1002',
        delegator_name: '结构工程师',
        delegate_user_id: '1003',
        delegate_name: '测试负责人',
        scope: 'ipd_review',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-15T00:00:00.000Z',
      },
      admin7001,
      fixedNow,
    );
    const d2 = await upsertDelegation(
      harness.db,
      {
        delegator_user_id: '1002',
        delegator_name: '结构工程师',
        delegate_user_id: '1004',
        delegate_name: '品质工程师',
        scope: 'plm_change',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-15T00:00:00.000Z',
      },
      admin7001,
      fixedNow,
    );

    // 1. Admin omits delegator_user_id (exact DelegationDrawer payload) and tries to set delegate = 1002 -> MUST block 400 SELF_DELEGATION_FORBIDDEN
    await expect(
      upsertDelegation(
        harness.db,
        {
          id: d2.id,
          expected_lock_version: d2.lock_version,
          delegate_user_id: '1002',
          delegate_name: '结构工程师',
          scope: 'plm_change',
          valid_from: '2026-12-10T00:00:00.000Z',
          valid_to: '2026-12-15T00:00:00.000Z',
        },
        admin7001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'SELF_DELEGATION_FORBIDDEN' });

    // 2. Admin omits delegator_user_id and changes d2 scope to `all` overlapping d1 (1002's ipd_review) -> MUST block 409 DELEGATION_SCOPE_OVERLAP
    await expect(
      upsertDelegation(
        harness.db,
        {
          id: d2.id,
          expected_lock_version: d2.lock_version,
          delegate_user_id: '1004',
          delegate_name: '品质工程师',
          scope: 'all',
          valid_from: '2026-12-11T00:00:00.000Z',
          valid_to: '2026-12-16T00:00:00.000Z',
        },
        admin7001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'DELEGATION_SCOPE_OVERLAP' });

    // 3. Admin tries to mutate delegator_user_id of existing record -> MUST block 400 IMMUTABLE_DELEGATOR
    await expect(
      upsertDelegation(
        harness.db,
        {
          id: d1.id,
          expected_lock_version: d1.lock_version,
          delegator_user_id: '7001',
          delegate_user_id: '1003',
          delegate_name: '测试负责人',
          scope: 'ipd_review',
          valid_from: '2026-12-10T00:00:00.000Z',
          valid_to: '2026-12-15T00:00:00.000Z',
        },
        admin7001,
        fixedNow,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'IMMUTABLE_DELEGATOR' });
  });

  it('[P1-1] serializes concurrent 0-row creations via advisory lock/mutex and preserves >2^53-1 BIGINT IDs without rounding', async () => {
    const harness = createMockWorkboxDb({
      dialect: 'postgres',
      tables: { rd_approval_delegations: [], rd_workbox_audit_logs: [] },
    });

    const bigDelegator = '90071992547409931'; // > Number.MAX_SAFE_INTEGER (9007199254740991)
    const bigDelegate = '90071992547409937';
    const bigActor: WorkboxActor = { userId: bigDelegator, name: '硬件工程师', roles: ['rd_engineer'] };

    // Concurrent 0-row creation race: only 1 may succeed, the other MUST fail with 409
    const results = await Promise.allSettled([
      upsertDelegation(
        harness.db,
        {
          delegate_user_id: bigDelegate,
          delegate_name: '结构工程师',
          scope: 'all',
          valid_from: '2026-12-10T00:00:00.000Z',
          valid_to: '2026-12-15T00:00:00.000Z',
        },
        bigActor,
        fixedNow,
      ),
      upsertDelegation(
        harness.db,
        {
          delegate_user_id: '1003',
          delegate_name: '测试负责人',
          scope: 'ipd_review',
          valid_from: '2026-12-11T00:00:00.000Z',
          valid_to: '2026-12-14T00:00:00.000Z',
        },
        bigActor,
        fixedNow,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
      code: 'DELEGATION_SCOPE_OVERLAP',
    });

    // Postgres advisory xact lock SQL executed
    expect(
      harness.executedSql.some((s) => s.includes('pg_advisory_xact_lock(hashtext(:lockKey))')),
    ).toBe(true);

    // BIGINT ID preserved with exact string fidelity (no precision truncation)
    const saved = (fulfilled[0] as PromiseFulfilledResult<any>).value;
    expect(saved.delegator_user_id).toBe(bigDelegator);
    expect(saved.delegate_user_id).toBe(bigDelegate);

    const listed = await listDelegations(harness.db, bigActor, { now: fixedNow });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].delegator_user_id).toBe(bigDelegator);

    const logs = await listWorkboxAuditLogs(harness.db, saved.id);
    expect(logs[0].actor_user_id).toBe(bigDelegator);
  });

  it('[P1-2] fails closed when rolesUsers query throws, rejects isGuest sessions with 401, and respects ctx.db', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_approval_delegations: [],
        rd_workbox_audit_logs: [],
      },
    });
    // Simulate a DB table `rolesUsers` that exists but throws a transient connection error
    harness.registerTable('rolesUsers', []);
    harness.db.getCollection('rolesUsers').model.findAll = vi.fn(async () => {
      throw new Error('ECONNRESET: pool temporarily unavailable');
    });

    const actions = createWorkboxActions({ db: harness.db });

    // Spoofed currentUser.roles = ['root'] MUST fail-closed (403) when rolesUsers throws
    const failClosedCtx = createActionCtx({
      user: { id: 1001, nickname: '普通成员', roles: ['root'] },
      body: {
        delegator_user_id: '1002',
        delegate_user_id: '1003',
        delegate_name: '测试负责人',
        scope: 'all',
        valid_from: '2026-12-10T00:00:00.000Z',
        valid_to: '2026-12-12T00:00:00.000Z',
      },
    });
    await actions.workboxDelegationUpsert(failClosedCtx, async () => {});
    expect(failClosedCtx.status).toBe(403);
    expect(failClosedCtx.body.code).toBe('FORBIDDEN_DELEGATION_OWNER');

    // isGuest: true session MUST return 401
    const guestCtx = createActionCtx({
      user: { id: 9999, username: 'visitor', isGuest: true },
    });
    await actions.workboxSummary(guestCtx, async () => {});
    expect(guestCtx.status).toBe(401);
    expect(guestCtx.body.code).toBe('UNAUTHENTICATED');

    // username: 'guest' MUST return 401
    const anonCtx = createActionCtx({
      user: { id: 9998, username: 'guest' },
    });
    await actions.workboxSummary(anonCtx, async () => {});
    expect(anonCtx.status).toBe(401);

    // ctx.db override is respected
    const overrideHarness = createMockWorkboxDb({
      tables: {
        rd_approval_delegations: [],
        rd_workbox_audit_logs: [],
        rolesUsers: [{ userId: '7001', roleName: 'rd_builder' }],
      },
    });
    const ctxWithOverrideDb = createActionCtx({
      user: { id: 7001, nickname: '研发管理员' },
      query: { delegatorUserId: '1002' },
    });
    ctxWithOverrideDb.db = overrideHarness.db;
    await actions.workboxDelegationsList(ctxWithOverrideDb, async () => {});
    expect(ctxWithOverrideDb.status).toBe(200);
  });

  it('[P1-3] reads top-level planned_end, excludes is_tailored_out nodes, splits multi-owner tokens, falls back empty assignee_name to owner_role, and blocks nickname role spoofing', async () => {
    const harness = createMockWorkboxDb({
      tables: {
        rd_projects: [{ work_item_id: 'P-900', name: 'DEMO5108', stage: '开发' }],
        rd_ipd_tasks: [
          {
            id: 1,
            task_code: 'T-ROLE-FALLBACK',
            project_id: 'P-900',
            title: '空串 assignee_name 应回退 owner_role',
            priority: 'P1',
            status: 'todo',
            assignee_name: '',
            owner_role: '硬件工程师',
            planned_end: '2026-12-08',
          },
          {
            id: 2,
            task_code: 'T-PDT-ONLY',
            project_id: 'P-900',
            title: '仅 PDT经理 可见任务',
            priority: 'P0',
            status: 'todo',
            assignee_name: '',
            owner_role: 'PDT经理',
            planned_end: '2026-12-08',
          },
        ],
        rd_workflow_nodes: [
          {
            project_work_item_id: 'P-900',
            node_key: 'TR3',
            node_type: 'gate',
            lane_key: 'gate',
            code: 'TR3',
            name: 'TR3 多负责人顿号评审',
            stage_label: '开发阶段',
            status: 'doing',
            owner_name: 'PDT经理、硬件工程师',
            planned_end: '2026-12-09', // Top-level planned_end -> overdue!
            is_tailored_out: false,
          },
          {
            project_work_item_id: 'P-900',
            node_key: 'TR2-TAILORED',
            node_type: 'gate',
            lane_key: 'gate',
            code: 'TR2',
            name: '已裁剪节点不应出现',
            stage_label: '概念阶段',
            status: 'doing',
            owner_name: '硬件工程师',
            planned_end: '2026-12-01',
            is_tailored_out: true,
          },
        ],
        rd_node_deliverables: [
          {
            id: 1,
            project_work_item_id: 'P-900',
            node_key: 'TR3',
            deliverable_name: 'TR3 原理图评审包',
            artifact_kind: 'document',
            artifact_ref_id: 'SCH-900',
            is_required: true,
            last_verified_status: 'pending',
            bound_by_role: '硬件工程师',
          },
          {
            id: 2,
            project_work_item_id: 'P-900',
            node_key: 'TR2-TAILORED',
            deliverable_name: '已裁剪节点交付件不应出现',
            artifact_kind: 'document',
            artifact_ref_id: 'TAILORED-DOC',
            is_required: true,
            last_verified_status: 'pending',
            bound_by_role: '硬件工程师',
          },
        ],
        rd_approval_delegations: [],
        rd_workbox_audit_logs: [],
      },
    });

    // Real hardware engineer (even with empty nickname -> audit display '硬件工程师#1001') matches via verified DB role!
    const hwActor: WorkboxActor = {
      userId: '1001',
      name: '硬件工程师#1001',
      roles: ['rd_hardware'],
      dbRolesVerified: true,
    };
    const hwSummary = await getWorkboxSummary(harness.db, hwActor, { now: fixedNow });
    expect(hwSummary.myTasks.map((t) => t.code)).toEqual(['T-ROLE-FALLBACK']);
    expect(hwSummary.myApprovals.map((a) => a.refCode)).toEqual(['TR3']);
    expect(hwSummary.myApprovals[0].urgency).toBe('overdue');
    expect(hwSummary.myApprovals[0].dueDate).toBe('2026-12-09');
    expect(hwSummary.dueDeliverables.map((d) => d.artifactRefId)).toEqual(['SCH-900']);
    expect(hwSummary.dueDeliverables[0].urgency).toBe('overdue');

    // Low-privilege `member` spoofing nickname = 'PDT经理' MUST NOT see PDT经理's tasks or nodes!
    const spoofedMember: WorkboxActor = {
      userId: '5001',
      name: 'PDT经理',
      roles: ['member'],
      dbRolesVerified: true,
    };
    const spoofSummary = await getWorkboxSummary(harness.db, spoofedMember, { now: fixedNow });
    expect(spoofSummary.myTasks).toEqual([]);
    expect(spoofSummary.myApprovals).toEqual([]);
  });
});
