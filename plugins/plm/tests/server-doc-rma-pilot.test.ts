import fs from 'node:fs';
import { forProjectViewer } from '../src/server/project-scope';
import { hasRdAccount } from '../src/server/plm/signoff-access';
import { DEFAULT_PILOT_FIELD_POLICY } from '../src/shared/doc-rma-pilot/field-policy';
import { IPD_OPS_WAVE2A_DDL_STATEMENTS } from '../src/server/ipd-ops/wave2a-collections';
import { WRITE_INVALIDATION_NAMESPACES } from '../src/server/read-cache';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  allocateControlledDocNo,
  createDocRmaPilotActions,
  DOC_RMA_PILOT_ACTION_NAMES,
  DOC_RMA_PILOT_COLLECTION_NAMES,
  DOC_RMA_PILOT_COLLECTIONS,
  DOC_RMA_PILOT_DDL_STATEMENTS,
  DOC_RMA_PILOT_INDEX_NAMES,
  DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES,
  ensureDocRmaPilotTables,
  getDefaultDocTemplates,
  registerDocRmaPilotCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/doc-rma-pilot/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createMockDb(options: {
  dialect?: 'postgres' | 'sqlite';
  userRoles?: Array<{ userId?: number | string; user_id?: number | string; roleName?: string; role_name?: string }>;
  usersTable?: Array<{ id: number | string; roles: Array<{ name: string }> }>;
  rolesViaRepoOnly?: boolean;
  omitRolesCollection?: boolean;
  ecrs?: Array<Record<string, any>>;
  projects?: Array<Record<string, any>>;
  registerIpdIssues?: boolean;
  failOnceOnCreate?: Record<string, number>;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: Array<{ sql: string; bind?: unknown[] }> = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  let autoId = 1;
  let txCount = 0;
  let txMutex = Promise.resolve();

  if (options.userRoles) {
    tables.set(
      'rolesUsers',
      options.userRoles.map((r) => ({ ...r })),
    );
  }
  if (options.ecrs) {
    tables.set(
      'rd_plm_ecrs',
      options.ecrs.map((r) => ({ ...r })),
    );
  }
  if (options.projects) {
    tables.set(
      'rd_projects',
      options.projects.map((r) => ({ ...r })),
    );
  }
  const failCreateRemaining = { ...(options.failOnceOnCreate ?? {}) };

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
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av === undefined || av === null) return 1 * mult;
              if (bv === undefined || bv === null) return -1 * mult;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        if ((failCreateRemaining[name] ?? 0) > 0) {
          failCreateRemaining[name] -= 1;
          const err: any = new Error(`duplicate key value violates unique constraint on ${name}`);
          err.code = '23505';
          throw err;
        }
        const rows = getRows();
        if (name === 'rd_doc_number_sequences') {
          const dup = rows.find(
            (r) => r.prefix === values.prefix && Number(r.year_num) === Number(values.year_num),
          );
          if (dup) {
            const err: any = new Error('duplicate key value violates unique constraint uq_rd_doc_seq_prefix_yr');
            err.code = '23505';
            throw err;
          }
        }
        const now = new Date('2026-12-10T05:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        rows.push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string, opts?: { bind?: unknown[] }) {
        executedSql.push({ sql, bind: opts?.bind });
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        // Serialize advisory-locked transactions realistically to validate atomic sequencing under Promise.all
        let release!: () => void;
        const prev = txMutex;
        txMutex = new Promise<void>((res) => {
          release = res;
        });
        await prev;
        try {
          txCount += 1;
          const tx = { id: txCount, LOCK: { UPDATE: 'UPDATE' } };
          return await fn(tx);
        } finally {
          release();
        }
      },
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers' && options.rolesViaRepoOnly) return undefined;
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers' && options.rolesViaRepoOnly && options.userRoles) {
        return {
          async find(opts: any = {}) {
            return options.userRoles!.filter((r) => matchesWhere(r, opts.filter));
          },
        };
      }
      if (name === 'users' && options.usersTable) {
        return {
          async findOne(opts: any = {}) {
            return (
              options.usersTable!.find((u) => String(u.id) === String(opts.filterByTk)) ?? null
            );
          },
        };
      }
      const col = collections.get(name);
      if (!col) return undefined;
      return {
        async find(opts: any = {}) {
          return col.model.findAll({ where: opts.filter });
        },
      };
    },
  };

  registerDocRmaPilotCollections(db);
  if (!options.omitRolesCollection && !options.rolesViaRepoOnly) {
    db.collection({ name: 'rolesUsers' });
  }
  if (options.registerIpdIssues !== false) {
    db.collection({ name: 'rd_ipd_issues' });
  }
  if (options.ecrs) {
    db.collection({ name: 'rd_plm_ecrs' });
  }
  if (options.projects) {
    db.collection({ name: 'rd_projects' });
  }

  return { db, tables, executedSql, lockCalls };
}

async function runAction(
  actions: Record<string, any>,
  actionName: string,
  opts: {
    user?: Record<string, any> | null;
    query?: Record<string, any>;
    body?: Record<string, any>;
    headers?: Record<string, string>;
    currentRole?: string;
    db?: any;
  } = {},
) {
  const ctx: any = {
    db: opts.db,
    state: {
      currentUser: opts.user ?? null,
      currentRole: opts.currentRole,
    },
    headers: opts.headers ?? {},
    request: {
      query: opts.query ?? {},
      body: opts.body ?? {},
      headers: opts.headers ?? {},
    },
    query: opts.query ?? {},
    action: { params: { values: opts.body ?? {} } },
    status: 200,
    body: undefined,
  };
  await actions[actionName](ctx, async () => {});
  return { status: ctx.status as number, body: ctx.body as any };
}

describe('Server Schema, RBAC, Doc Numbering, RMA & Pilot Batches', () => {
  it('registers 4 collections, keeps all index names <= 60 bytes, uses BIGINT FKs, and runs idempotent DDL', async () => {
    expect(DOC_RMA_PILOT_COLLECTION_NAMES).toEqual([
      'rd_doc_templates',
      'rd_doc_number_sequences',
      'rd_rma_feedbacks',
      'rd_pilot_batches',
    ]);
    expect(DOC_RMA_PILOT_COLLECTIONS).toHaveLength(4);
    expect(DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_doc_number_sequences',
      'rd_rma_feedbacks',
    ]);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES);

    for (const idx of DOC_RMA_PILOT_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8'), `index ${idx} must be <= 60 bytes`).toBeLessThanOrEqual(60);
    }

    const ddlJoined = DOC_RMA_PILOT_DDL_STATEMENTS.join('\n');
    expect(ddlJoined).toContain('"linked_issue_id" BIGINT');
    expect(ddlJoined).toContain('"linked_ecr_id" BIGINT');
    expect(ddlJoined).toContain('"project_id" BIGINT');
    expect(ddlJoined).toContain('ADD COLUMN IF NOT EXISTS "image_version" VARCHAR(64) NOT NULL DEFAULT \'\'');
    expect(ddlJoined).toContain('ADD COLUMN IF NOT EXISTS "mech_rev" VARCHAR(64) NOT NULL DEFAULT \'\'');
    expect(ddlJoined).toContain('ADD COLUMN IF NOT EXISTS "production_order_code" VARCHAR(80) NOT NULL DEFAULT \'\'');
    expect(ddlJoined).toContain('chk_rd_pilot_qty_bounds');
    expect(ddlJoined).toContain('chk_rd_pilot_yield_pct');
    expect(ddlJoined).toContain('fk_rd_rma_linked_issue');
    expect(ddlJoined).toContain('fk_rd_rma_linked_ecr');
    expect(ddlJoined).toContain('fk_rd_pilot_project_id');
    // P2-1: DDL must NEVER hardcode public schema, must scope pg_constraint by source OID, and protect audit FKs with ON DELETE RESTRICT
    expect(ddlJoined).not.toContain("'public.");
    expect(ddlJoined).toContain('current_schema()');
    expect(ddlJoined).toContain('WHERE conrelid = s AND conname =');
    expect(ddlJoined).toContain('fk_rd_rma_linked_issue" FOREIGN KEY ("linked_issue_id") REFERENCES %s ("id") ON DELETE RESTRICT');
    expect(ddlJoined).toContain('fk_rd_rma_linked_ecr" FOREIGN KEY ("linked_ecr_id") REFERENCES %s ("id") ON DELETE RESTRICT');
    for (const match of ddlJoined.matchAll(/CONSTRAINT "([^"]+)"/g)) {
      expect(Buffer.byteLength(match[1]!, 'utf8')).toBeLessThanOrEqual(60);
    }

    for (const match of ddlJoined.matchAll(/INDEX IF NOT EXISTS "([^"]+)"/g)) {
      expect(Buffer.byteLength(match[1]!, 'utf8')).toBeLessThanOrEqual(60);
    }

    const pg = createMockDb({ dialect: 'postgres' });
    const resPg = await ensureDocRmaPilotTables(pg.db);
    expect(resPg.executed).toBe(DOC_RMA_PILOT_DDL_STATEMENTS.length);
    expect(pg.executedSql.length).toBe(DOC_RMA_PILOT_DDL_STATEMENTS.length);

    const sq = createMockDb({ dialect: 'sqlite' });
    const resSq = await ensureDocRmaPilotTables(sq.db);
    expect(resSq.executed).toBe(0);
  });

  it('enforces fail-closed 401/403 RBAC, ignores X-Role spoofing, and supports rolesUsers + users fallback', async () => {
    const { db } = createMockDb({
      userRoles: [
        { userId: 10, roleName: 'rd_member' },
        { user_id: 20, role_name: 'rd_builder' },
      ],
    });
    const actions = createDocRmaPilotActions({ db });
    expect(DOC_RMA_PILOT_ACTION_NAMES.length).toBeGreaterThanOrEqual(10);

    // 1. Unauthenticated -> 401
    const unauth = await runAction(actions, 'docTemplateList', { db });
    expect(unauth.status).toBe(401);

    // 2. Guest session -> 401
    const guest = await runAction(actions, 'docTemplateList', {
      db,
      user: { id: 'guest', username: 'guest', isGuest: true },
    });
    expect(guest.status).toBe(401);

    // 3. Forged X-Role & user.roles with NO DB role -> 403
    const spoofed = await runAction(actions, 'docTemplateList', {
      db,
      user: { id: 999, nickname: '访客伪装', roles: ['admin', 'rd_builder'] },
      headers: { 'x-role': 'admin' },
      currentRole: 'admin',
    });
    expect(spoofed.status).toBe(403);

    // 4. rd_member with forged X-Role=admin still blocked (403) on admin-only template creation
    const memberCreateTpl = await runAction(actions, 'docTemplateUpsert', {
      db,
      user: { id: 10, nickname: '硬件工程师' },
      headers: { 'x-role': 'admin' },
      currentRole: 'admin',
      body: {
        template_code: 'TPL-TEST-01',
        doc_category: 'spec',
        name: '测试规格模板',
        prefix: 'LAB-SPEC',
        stage_code: 'PDCP',
      },
    });
    expect(memberCreateTpl.status).toBe(403);

    // 5. rd_builder resolved via snake_case `user_id`/`role_name` succeeds (201)
    const builderCreateTpl = await runAction(actions, 'docTemplateUpsert', {
      db,
      user: { id: 20, nickname: 'reviewer@example.org' },
      body: {
        template_code: 'TPL-LAB-EX-01',
        doc_category: 'spec',
        name: '防爆测量仪规格书模板',
        prefix: 'LAB-SPEC',
        stage_code: 'PDCP',
      },
    });
    expect(builderCreateTpl.status).toBe(201);
    // Email PII in nickname must be sanitized to role display name
    expect(builderCreateTpl.body.data.created_by_name).toBe('研发构建工程师');

    // 6. rolesUsers repository fallback
    const repoFallback = createMockDb({
      rolesViaRepoOnly: true,
      userRoles: [{ userId: 30, roleName: 'admin' }],
    });
    const repoActions = createDocRmaPilotActions({ db: repoFallback.db });
    const repoSeed = await runAction(repoActions, 'docTemplateSeedDefaults', {
      db: repoFallback.db,
      user: { id: 30, nickname: '系统管理员' },
    });
    expect(repoSeed.status).toBe(201);
    expect(repoSeed.body.data.inserted).toBe(6);

    // 7. users repository `appends: ['roles']` fallback
    const usersFallback = createMockDb({
      omitRolesCollection: true,
      usersTable: [{ id: 40, roles: [{ name: 'rd_member' }] }],
    });
    const usersActions = createDocRmaPilotActions({ db: usersFallback.db });
    const listOk = await runAction(usersActions, 'docTemplateList', {
      db: usersFallback.db,
      user: { id: 40, nickname: '测量工程师' },
    });
    expect(listOk.status).toBe(200);
    expect(listOk.body.data.defaultTemplates).toHaveLength(6);
  });

  it('seeds 6 default templates idempotently and allocates atomic unique doc numbers under concurrency', async () => {
    expect(getDefaultDocTemplates()).toHaveLength(6);
    const { db, executedSql, lockCalls } = createMockDb({
      dialect: 'postgres',
      userRoles: [
        { userId: 1, roleName: 'admin' },
        { userId: 2, roleName: 'rd_member' },
      ],
    });
    const actions = createDocRmaPilotActions({ db });

    // Seed twice -> second call is idempotent
    const firstSeed = await runAction(actions, 'docTemplateSeedDefaults', {
      db,
      user: { id: 1, nickname: '系统管理员' },
    });
    expect(firstSeed.status).toBe(201);
    expect(firstSeed.body.data.inserted).toBe(6);
    expect(firstSeed.body.data.skipped).toBe(0);

    const secondSeed = await runAction(actions, 'docTemplateSeedDefaults', {
      db,
      user: { id: 1, nickname: '系统管理员' },
    });
    expect(secondSeed.status).toBe(201);
    expect(secondSeed.body.data.inserted).toBe(0);
    expect(secondSeed.body.data.skipped).toBe(6);

    const listRes = await runAction(actions, 'docTemplateList', {
      db,
      user: { id: 2, nickname: '硬件工程师' },
    });
    const specTpl = listRes.body.data.rows.find((r: any) => r.template_code === 'TPL-LAB-SPEC-01');
    expect(specTpl).toBeDefined();

    // 12 concurrent allocations for LAB-SPEC in 2026 -> strictly 0001..0012 with zero duplicates
    const parallelResults = await Promise.all(
      Array.from({ length: 12 }, () =>
        allocateControlledDocNo(
          db,
          { template_id: specTpl.id, year_num: 2026 },
          { userId: '2', numericUserId: 2, name: '硬件工程师', roles: ['rd_member'] },
        ),
      ),
    );
    const allocatedNos = parallelResults.map((r) => r.doc_no).sort();
    expect(new Set(allocatedNos).size).toBe(12);
    expect(allocatedNos[0]).toBe('LAB-SPEC-2026-0001');
    expect(allocatedNos[11]).toBe('LAB-SPEC-2026-0012');

    // Verify pg_advisory_xact_lock and FOR UPDATE were used
    expect(executedSql.some((q) => q.sql.includes('pg_advisory_xact_lock'))).toBe(true);
    expect(lockCalls.some((c) => c.table === 'rd_doc_number_sequences' && c.lock === 'UPDATE')).toBe(true);

    // Different year starts cleanly from 0001
    const nextYearRes = await runAction(actions, 'docNoAllocate', {
      db,
      user: { id: 2, nickname: '硬件工程师' },
      body: { template_id: specTpl.id, year_num: 2027 },
    });
    expect(nextYearRes.status).toBe(201);
    expect(nextYearRes.body.data.doc_no).toBe('LAB-SPEC-2027-0001');

    // Update template to deprecated with CAS lock_version, verify stale CAS fails (409)
    const staleUpdate = await runAction(actions, 'docTemplateUpsert', {
      db,
      user: { id: 1, nickname: '系统管理员' },
      body: {
        id: specTpl.id,
        template_code: specTpl.template_code,
        doc_category: specTpl.doc_category,
        name: specTpl.name,
        prefix: specTpl.prefix,
        stage_code: specTpl.stage_code,
        status: 'deprecated',
        expected_lock_version: 99,
      },
    });
    expect(staleUpdate.status).toBe(409);

    const depRes = await runAction(actions, 'docTemplateUpsert', {
      db,
      user: { id: 1, nickname: '系统管理员' },
      body: {
        id: specTpl.id,
        template_code: specTpl.template_code,
        doc_category: specTpl.doc_category,
        name: specTpl.name,
        prefix: specTpl.prefix,
        stage_code: specTpl.stage_code,
        status: 'deprecated',
        expected_lock_version: specTpl.lock_version,
      },
    });
    expect(depRes.status).toBe(200);
    expect(depRes.body.data.lock_version).toBe(2);

    // Deprecated template cannot allocate numbers (409)
    const allocDep = await runAction(actions, 'docNoAllocate', {
      db,
      user: { id: 2, nickname: '硬件工程师' },
      body: { template_id: specTpl.id, year_num: 2026 },
    });
    expect(allocDep.status).toBe(409);
    expect(allocDep.body.error.code).toBe('TEMPLATE_DEPRECATED');
  });

  it('enforces Zero-PII on RMA feedbacks and converts RMA to rd_ipd_issues atomically without duplicates', async () => {
    const { db, tables, lockCalls } = createMockDb({
      userRoles: [{ userId: 5, roleName: 'rd_member' }],
      ecrs: [{ id: 88, ecr_no: 'ECR-2026-088', title: '拾音器阵列密封胶优化' }],
    });
    const actions = createDocRmaPilotActions({ db });
    const member = { id: 5, nickname: '质量工程师' };

    // Reject phone PII in failure_symptom
    const phonePii = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: member,
      body: {
        product_sap_code: '7019991500',
        product_model: 'LAB1500',
        failure_symptom: '客户反馈低温无法开机，联系电话 ' + '13'.padEnd(11, '0') + '',
        root_cause_category: 'hardware',
        severity: 'critical',
      },
    });
    expect(phonePii.status).toBe(400);
    expect(phonePii.body.error.code).toBe('PII_VIOLATION');

    // Reject email PII in owner_name
    const emailPii = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: member,
      body: {
        product_sap_code: '7019991500',
        product_model: 'LAB1500',
        failure_symptom: '低温环境下测量仪增益异常漂移',
        root_cause_category: 'hardware',
        severity: 'major',
        owner_name: 'customer@example.com',
      },
    });
    expect(emailPii.status).toBe(400);
    expect(emailPii.body.error.code).toBe('PII_VIOLATION');

    // Valid PII-free RMA creation
    const created = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: member,
      body: {
        product_sap_code: '7019991500',
        product_model: 'LAB1500-Ex',
        serial_no: 'SN-1500-0102',
        batch_code: 'PVT-1500-01',
        failure_symptom: '防爆腔体高湿环境下局部通道噪声底抬升 6dB',
        root_cause_category: 'design',
        severity: 'safety',
        owner_name: '结构工程师',
      },
    });
    expect(created.status).toBe(201);
    const rma = created.body.data;
    expect(rma.rma_code).toMatch(/^RMA-\d{4}-0001$/);
    expect(rma.lock_version).toBe(1);

    // Stale lock_version on convert -> 409
    const staleConvert = await runAction(actions, 'rmaConvertToIssue', {
      db,
      user: member,
      body: { id: rma.id, expected_lock_version: 99 },
    });
    expect(staleConvert.status).toBe(409);

    // Valid one-click convert to rd_ipd_issues
    const converted = await runAction(actions, 'rmaConvertToIssue', {
      db,
      user: member,
      body: { id: rma.id, expected_lock_version: 1, project_id: 'PRJ-LAB1500' },
    });
    expect(converted.status).toBe(201);
    expect(converted.body.data.issue.source_type).toBe('customer_complaint');
    expect(converted.body.data.issue.severity).toBe('S0');
    expect(converted.body.data.rma.linked_issue_id).toBe(converted.body.data.issue.id);
    expect(converted.body.data.rma.status).toBe('action_assigned');
    expect(converted.body.data.rma.lock_version).toBe(2);
    expect(tables.get('rd_ipd_issues')).toHaveLength(1);
    expect(lockCalls.some((c) => c.table === 'rd_rma_feedbacks' && c.lock === 'UPDATE')).toBe(true);

    // Duplicate conversion attempt -> 409 RMA_ALREADY_CONVERTED, still only 1 issue in DB
    const dupConvert = await runAction(actions, 'rmaConvertToIssue', {
      db,
      user: member,
      body: { id: rma.id, expected_lock_version: 2 },
    });
    expect(dupConvert.status).toBe(409);
    expect(dupConvert.body.error.code).toBe('RMA_ALREADY_CONVERTED');
    expect(tables.get('rd_ipd_issues')).toHaveLength(1);

    // Link existing ECR #88
    const linked = await runAction(actions, 'rmaLinkEcr', {
      db,
      user: member,
      body: { id: rma.id, ecr_id: 88, expected_lock_version: 2 },
    });
    expect(linked.status).toBe(200);
    expect(linked.body.data.linked_ecr_id).toBe(88);
    expect(linked.body.data.lock_version).toBe(3);

    // Prevent overwriting with a different ECR -> 409
    const overwriteEcr = await runAction(actions, 'rmaLinkEcr', {
      db,
      user: member,
      body: { id: rma.id, ecr_id: 99, expected_lock_version: 3 },
    });
    expect(overwriteEcr.status).toBe(409);
    expect(overwriteEcr.body.error.code).toBe('RMA_ECR_ALREADY_LINKED');
  });

  it('validates pilot batch quantities (passed > built / built > 2x planned), computes FPY, and builds yield trend', async () => {
    const { db } = createMockDb({
      userRoles: [{ userId: 7, roleName: 'rd_builder' }],
      projects: [{ id: 101, work_item_id: 'PRJ-LAB1500', name: 'LAB1500 研发项目' }],
    });
    const actions = createDocRmaPilotActions({ db });
    const member = { id: 7, nickname: '试产负责人' };

    // passed_qty > built_qty -> 400
    const badPassed = await runAction(actions, 'pilotBatchUpsert', {
      db,
      user: member,
      body: {
        batch_code: 'EVT-BAD-01',
        project_id: 101,
        product_sap_code: '7019991500',
        phase: 'EVT',
        planned_qty: 20,
        built_qty: 15,
        passed_qty: 16,
      },
    });
    expect(badPassed.status).toBe(400);
    expect(badPassed.body.error.code).toBe('INVALID_PILOT_QUANTITIES');

    // built_qty > planned_qty * 2 -> 400
    const badBuilt = await runAction(actions, 'pilotBatchUpsert', {
      db,
      user: member,
      body: {
        batch_code: 'EVT-BAD-02',
        project_id: 101,
        product_sap_code: '7019991500',
        phase: 'EVT',
        planned_qty: 10,
        built_qty: 21,
        passed_qty: 18,
      },
    });
    expect(badBuilt.status).toBe(400);
    expect(badBuilt.body.error.code).toBe('INVALID_PILOT_QUANTITIES');

    // Create EVT, DVT, PVT batches out of order to verify chronological phase ramp-up sort
    const pvt = await runAction(actions, 'pilotBatchUpsert', {
      db,
      user: member,
      body: {
        batch_code: 'PVT-1500-01',
        project_id: 101,
        product_sap_code: '7019991500',
        phase: 'PVT',
        planned_qty: 50,
        built_qty: 50,
        passed_qty: 49,
        hw_rev: 'V2.0',
        fw_version: 'v2.1.0',
        status: 'passed',
      },
    });
    expect(pvt.status).toBe(201);
    expect(pvt.body.data.first_pass_yield).toBe(98);

    const evt = await runAction(actions, 'pilotBatchUpsert', {
      db,
      user: member,
      body: {
        batch_code: 'EVT-1500-01',
        project_id: 101,
        product_sap_code: '7019991500',
        phase: 'EVT',
        planned_qty: 10,
        built_qty: 10,
        passed_qty: 8,
        hw_rev: 'V1.0',
        fw_version: 'v0.9.0',
        status: 'passed',
      },
    });
    expect(evt.status).toBe(201);
    expect(evt.body.data.first_pass_yield).toBe(80);

    // CAS update on EVT batch
    const stalePilot = await runAction(actions, 'pilotBatchUpsert', {
      db,
      user: member,
      body: {
        id: evt.body.data.id,
        batch_code: 'EVT-1500-01',
        project_id: 101,
        product_sap_code: '7019991500',
        phase: 'EVT',
        planned_qty: 10,
        built_qty: 10,
        passed_qty: 9,
        expected_lock_version: 5,
      },
    });
    expect(stalePilot.status).toBe(409);

    // Historical yield ramp-up trend sorted EVT -> PVT
    const trend = await runAction(actions, 'pilotYieldTrendGet', {
      db,
      user: member,
      query: { project_id: '101', product_sap_code: '7019991500' },
    });
    expect(trend.status).toBe(200);
    expect(trend.body.data.points.map((p: any) => p.phase)).toEqual(['EVT', 'PVT']);
    expect(trend.body.data.latestYield).toBe(98);
    expect(trend.body.data.deltaFromFirst).toBe(18);
  });

  describe('pilot batch editing', () => {
    const member = { id: 7, nickname: '试产负责人' };
    const batch = {
      batch_code: 'EVT-EDIT-01',
      project_id: 101,
      product_sap_code: '7019991500',
      phase: 'EVT',
      planned_qty: 20,
      built_qty: 10,
      passed_qty: 8,
      hw_rev: 'V1.0',
      fw_version: 'v1.0.0',
      status: 'testing',
      summary_notes: '首轮',
      owner_name: '试产负责人',
    };

    async function setup() {
      const { db, tables } = createMockDb({
        userRoles: [
          { userId: 7, roleName: 'rd_builder' },
          { userId: 8, roleName: 'rd_viewer' },
          { userId: 9, roleName: 'mcp_readonly' },
        ],
        projects: [{ id: 101 }],
      });
      db.collection({ name: 'rd_access_audit_logs' });
      const actions = createDocRmaPilotActions({ db });
      const save = (body: Record<string, unknown>, user = member) =>
        runAction(actions, 'pilotBatchUpsert', { db, user, body });
      const created = (await save(batch)).body.data;
      return {
        db, save, created,
        rows: () => tables.get('rd_pilot_batches')!,
        audits: () => tables.get('rd_access_audit_logs') ?? [],
      };
    }

    it('updates every business field, recomputes FPY and audits the change', async () => {
      const { save, created, audits } = await setup();
      expect(audits()).toHaveLength(0);
      const next = {
        batch_code: 'dvt-edit-02',
        project_id: null,
        product_sap_code: '7019991600',
        phase: 'DVT',
        planned_qty: 30,
        built_qty: 25,
        passed_qty: 24,
        hw_rev: 'V1.2',
        fw_version: 'v1.4.0',
        status: 'passed',
        summary_notes: '返修后复测通过',
        owner_name: '质量工程师',
      };
      const res = await save({ ...next, id: created.id, expected_lock_version: 1, first_pass_yield: 1 });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        ...next, batch_code: 'DVT-EDIT-02', id: created.id, first_pass_yield: 96, lock_version: 2,
      });
      expect(audits()).toHaveLength(1);
      expect(audits()[0]).toMatchObject({
        event_type: 'sensitive_action',
        actor_user_id: '7',
        target_identifier: 'pilotBatchUpsert',
        before_json: { id: created.id, batch_code: 'EVT-EDIT-01', built_qty: 10, first_pass_yield: 80, status: 'testing' },
        after_json: { id: created.id, batch_code: 'DVT-EDIT-02', built_qty: 25, first_pass_yield: 96, status: 'passed' },
      });
    });

    it('keeps stored optional values that an update omits', async () => {
      const { save, created } = await setup();
      const { hw_rev, fw_version, status, summary_notes, owner_name, project_id, ...required } = batch;
      const res = await save({ ...required, passed_qty: 9, id: created.id, expected_lock_version: 1 });
      expect(res.body.data).toMatchObject({
        hw_rev, fw_version, status, summary_notes, owner_name, project_id, first_pass_yield: 90,
      });
    });

    it.each([null, ''])('clears an existing pass count with %j and records the change', async passed_qty => {
      const { save, created, rows, audits } = await setup();
      const res = await save({ ...batch, id: created.id, expected_lock_version: 1, passed_qty });
      expect(res.status).toBe(200);
      expect(rows()[0]).toMatchObject({ passed_qty: 0, first_pass_yield: 0 });
      expect(audits()[0]).toMatchObject({ before_json: { passed_qty: 8 }, after_json: { passed_qty: 0 } });
    });

    it.each([
      ['passed above built', { passed_qty: 11 }],
      ['negative passed', { passed_qty: -1 }],
      ['fractional passed', { passed_qty: 1.5 }],
      ['boolean passed', { passed_qty: false }],
      ['negative built', { built_qty: -1 }],
      ['fraction', { built_qty: 9.5 }],
      ['blank', { built_qty: '' }],
      ['null built', { built_qty: null }],
      ['above twice the plan', { planned_qty: 4 }],
    ])('rejects %s without changing or auditing the batch', async (_name, patch) => {
      const { save, created, rows, audits } = await setup();
      const before = structuredClone(rows());
      const res = await save({ ...batch, ...patch, id: created.id, expected_lock_version: 1 });
      expect(res.status).toBe(400);
      expect(rows()).toEqual(before);
      expect(audits()).toHaveLength(0);
    });

    it.each([8, 9])('returns 403 for read-only user %s', async (id) => {
      const { save, created, rows, audits } = await setup();
      const before = structuredClone(rows());
      const res = await save({ ...batch, passed_qty: 9, id: created.id, expected_lock_version: 1 }, { ...member, id });
      expect(res.status).toBe(403);
      expect(rows()).toEqual(before);
      expect(audits()).toHaveLength(0);
    });

    it('rejects a batch code owned by another batch and a stale version', async () => {
      const { save, created, audits } = await setup();
      await save({ ...batch, batch_code: 'EVT-EDIT-99' });
      const dup = await save({ ...batch, batch_code: 'evt-edit-99', id: created.id, expected_lock_version: 1 });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('DUPLICATE_PILOT_BATCH_CODE');
      const stale = await save({ ...batch, id: created.id });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('OPTIMISTIC_LOCK_CONFLICT');
      expect(audits()).toHaveLength(0);
    });

    it('keeps contact data from legacy rows out of the audit ledger', async () => {
      const { save, created, rows, audits } = await setup();
      rows()[0]!.owner_name = 'legacy@example.com';
      const res = await save({ ...batch, id: created.id, expected_lock_version: 1 });
      expect(res.status).toBe(200);
      expect(audits()[0]!.before_json.owner_name).toBe('[已脱敏]');
    });

    it('persists image_version, mech_rev, production_order_code, supports MO search, returns project options & project_name, and enforces Zero-PII', async () => {
      const { db, tables } = createMockDb({
        userRoles: [{ userId: 7, roleName: 'rd_builder' }],
        projects: [
          { id: 101, work_item_id: 'PRJ-LAB1500', name: 'LAB1500 研发项目', status: 'open' },
          { id: 102, work_item_id: 'PRJ-DEL', name: '已删项目', status: 'archived', deleted_at: '2026-12-01T00:00:00.000Z' },
        ],
      });
      db.collection({ name: 'rd_access_audit_logs' });
      const actions = createDocRmaPilotActions({ db });

      // Zero-PII check on new fields
      const piiOrder = await runAction(actions, 'pilotBatchUpsert', {
        db,
        user: member,
        body: { ...batch, batch_code: 'EVT-PII-01', production_order_code: 'MO-' + '13'.padEnd(11, '0') },
      });
      expect(piiOrder.status).toBe(400);
      expect(piiOrder.body.error.code).toBe('PII_VIOLATION');

      const piiImg = await runAction(actions, 'pilotBatchUpsert', {
        db,
        user: member,
        body: { ...batch, batch_code: 'EVT-PII-02', image_version: 'owner@example.com' },
      });
      expect(piiImg.status).toBe(400);
      expect(piiImg.body.error.code).toBe('PII_VIOLATION');

      // Create with 3 new fields
      const createdRes = await runAction(actions, 'pilotBatchUpsert', {
        db,
        user: member,
        body: {
          ...batch,
          batch_code: 'DVT-ENH-01',
          project_id: 101,
          image_version: 'img-v1.2.0',
          mech_rev: 'MECH-V2.0',
          production_order_code: 'MO-202612-001',
        },
      });
      expect(createdRes.status).toBe(201);
      expect(createdRes.body.data).toMatchObject({
        project_id: 101,
        project_name: 'LAB1500 研发项目',
        image_version: 'img-v1.2.0',
        mech_rev: 'MECH-V2.0',
        production_order_code: 'MO-202612-001',
      });

      // List returns active projects only, resolves project_name, and matches production_order_code search
      const searchHit = await runAction(actions, 'pilotBatchList', {
        db,
        user: member,
        query: { q: 'mo-202612-001' },
      });
      expect(searchHit.status).toBe(200);
      expect(searchHit.body.data.rows).toHaveLength(1);
      expect(searchHit.body.data.rows[0]).toMatchObject({
        batch_code: 'DVT-ENH-01',
        project_name: 'LAB1500 研发项目',
        image_version: 'img-v1.2.0',
        mech_rev: 'MECH-V2.0',
        production_order_code: 'MO-202612-001',
      });
      expect(searchHit.body.data.projects).toEqual([
        { id: 101, work_item_id: 'PRJ-LAB1500', name: 'LAB1500 研发项目', status: 'open' },
      ]);

      const searchMiss = await runAction(actions, 'pilotBatchList', {
        db,
        user: member,
        query: { q: 'MO-999999' },
      });
      expect(searchMiss.body.data.rows).toHaveLength(0);

      // Update new fields and verify audit captures them
      const updatedRes = await runAction(actions, 'pilotBatchUpsert', {
        db,
        user: member,
        body: {
          ...batch,
          id: createdRes.body.data.id,
          batch_code: 'DVT-ENH-01',
          expected_lock_version: 1,
          image_version: 'img-v1.3.0',
          mech_rev: 'MECH-V2.1',
          production_order_code: 'MO-202612-002',
        },
      });
      expect(updatedRes.status).toBe(200);
      expect(updatedRes.body.data).toMatchObject({
        project_name: 'LAB1500 研发项目',
        image_version: 'img-v1.3.0',
        mech_rev: 'MECH-V2.1',
        production_order_code: 'MO-202612-002',
      });
      const audits = tables.get('rd_access_audit_logs') ?? [];
      expect(audits).toHaveLength(1);
      expect(audits[0]!.before_json).toMatchObject({
        image_version: 'img-v1.2.0',
        mech_rev: 'MECH-V2.0',
        production_order_code: 'MO-202612-001',
      });
      expect(audits[0]!.after_json).toMatchObject({
        image_version: 'img-v1.3.0',
        mech_rev: 'MECH-V2.1',
        production_order_code: 'MO-202612-002',
      });
    });
  });

  it('enforces file line budgets (<600 server, <550 client tsx) and zero antd imports', () => {
    const serverDir = path.resolve(__dirname, '../src/server/doc-rma-pilot');
    for (const file of fs.readdirSync(serverDir)) {
      if (!file.endsWith('.ts')) continue;
      const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
      const lines = content.split(/\r?\n/).length;
      expect(lines, `server/${file} must be < 600 lines`).toBeLessThan(600);
    }

    const clientDir = path.resolve(__dirname, '../src/client/doc-rma-pilot');
    for (const file of fs.readdirSync(clientDir)) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `client/${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      if (file.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `client/${file} must be < 550 lines`).toBeLessThan(550);
      }
    }
  });

  it('closes Codex PR #67 P1/P2 findings: PII on SAP/project_id, strict RBAC matrix, active-template prefix binding, FK fail-closed, bounded title & tx retry', async () => {
    const { db, lockCalls } = createMockDb({
      userRoles: [
        { userId: 1, roleName: 'admin' },
        { userId: 2, roleName: 'root' },
        { userId: 3, roleName: 'mcp_readonly' },
        { userId: 4, roleName: 'rd_viewer' },
        { userId: 5, roleName: 'rd_member' },
        { userId: 6, roleName: 'unknown_external_role' },
      ],
      projects: [{ id: 101, work_item_id: 'PRJ-101', name: '测量仪项目' }],
      failOnceOnCreate: { rd_doc_number_sequences: 1, rd_ipd_issues: 1 },
    });
    const actions = createDocRmaPilotActions({ db });

    // P1-2: `root` is NOT in DOC_TEMPLATE_ADMIN_ROLES (only rd_builder/admin)
    const rootSeed = await runAction(actions, 'docTemplateSeedDefaults', {
      db,
      user: { id: 2, nickname: '超管' },
    });
    expect(rootSeed.status).toBe(403);

    // P1-2: read-only roles can read, MUST be blocked (403) on ALL write actions
    const viewerList = await runAction(actions, 'docTemplateList', {
      db,
      user: { id: 4, nickname: '只读访客' },
    });
    expect(viewerList.status).toBe(200);

    const unknownRead = await runAction(actions, 'docTemplateList', {
      db,
      user: { id: 6, nickname: '外部角色' },
    });
    expect(unknownRead.status).toBe(403);

    const readonlyWriteRma = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: { id: 3, nickname: 'MCP只读' },
      body: {
        product_sap_code: '7019991500',
        product_model: 'LAB1500',
        failure_symptom: '声压校准异常漂移',
        root_cause_category: 'hardware',
        severity: 'major',
      },
    });
    expect(readonlyWriteRma.status).toBe(403);

    const viewerAlloc = await runAction(actions, 'docNoAllocate', {
      db,
      user: { id: 4, nickname: '只读角色' },
      body: { prefix: 'LAB-SPEC', year_num: 2026 },
    });
    expect(viewerAlloc.status).toBe(403);

    // Seed templates as admin
    expect(
      (await runAction(actions, 'docTemplateSeedDefaults', { db, user: { id: 1, nickname: '系统管理员' } }))
        .status,
    ).toBe(201);

    // P1-3: direct prefix without any registered template -> 404 DOC_TEMPLATE_NOT_FOUND
    const unboundPrefix = await runAction(actions, 'docNoAllocate', {
      db,
      user: { id: 5, nickname: '硬件工程师' },
      body: { prefix: 'LAB-ROGUE', year_num: 2026 },
    });
    expect(unboundPrefix.status).toBe(404);
    expect(unboundPrefix.body.error.code).toBe('DOC_TEMPLATE_NOT_FOUND');

    // P1-3 + P2-3: direct prefix with active template locks template row, retries fresh tx after first 23505, and binds template metadata
    const boundAlloc = await runAction(actions, 'docNoAllocate', {
      db,
      user: { id: 5, nickname: '硬件工程师' },
      body: { prefix: 'LAB-SPEC', year_num: 2026 },
    });
    expect(boundAlloc.status).toBe(201);
    expect(boundAlloc.body.data.doc_no).toBe('LAB-SPEC-2026-0001');
    expect(boundAlloc.body.data.template_code).toBe('TPL-LAB-SPEC-01');
    expect(lockCalls.some((c) => c.table === 'rd_doc_templates' && c.lock === 'UPDATE')).toBe(true);

    // Deprecate LAB-SPEC template -> direct prefix allocation MUST now be blocked (409)
    const specTpl = (
      await runAction(actions, 'docTemplateList', { db, user: { id: 1, nickname: '系统管理员' } })
    ).body.data.rows.find((r: any) => r.template_code === 'TPL-LAB-SPEC-01');
    await runAction(actions, 'docTemplateUpsert', {
      db,
      user: { id: 1, nickname: '系统管理员' },
      body: { ...specTpl, status: 'deprecated', expected_lock_version: specTpl.lock_version },
    });
    const deprecatedPrefixAlloc = await runAction(actions, 'docNoAllocate', {
      db,
      user: { id: 5, nickname: '硬件工程师' },
      body: { prefix: 'LAB-SPEC', year_num: 2026 },
    });
    expect(deprecatedPrefixAlloc.status).toBe(409);
    expect(deprecatedPrefixAlloc.body.error.code).toBe('TEMPLATE_DEPRECATED');

    // P1-1: PII & invalid format checks on product_sap_code and convert project_id
    const sapPhonePii = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: {
        product_sap_code: '' + '13'.padEnd(11, '0') + '',
        product_model: 'LAB1500',
        failure_symptom: '低温环境下设备偶发重启',
        root_cause_category: 'hardware',
        severity: 'major',
      },
    });
    expect(sapPhonePii.status).toBe(400);
    expect(sapPhonePii.body.error.code).toBe('PII_VIOLATION');

    const sapEmailPii = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: {
        product_sap_code: 'user@example.com',
        product_model: 'LAB1500',
        failure_symptom: '低温环境下设备偶发重启',
        root_cause_category: 'hardware',
        severity: 'major',
      },
    });
    expect(sapEmailPii.status).toBe(400);
    expect(sapEmailPii.body.error.code).toBe('PII_VIOLATION');

    // Create a large valid RMA (max-length code/model/symptom) to verify P2-2 title <= 240 & P2-3 ISS retry
    const longRma = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: {
        rma_code: `RMA-${'A'.repeat(70)}`,
        product_sap_code: '7019991500',
        product_model: `LAB1500-${'M'.repeat(110)}`,
        failure_symptom: `低温振动环境测试中出现周期性信号定位偏移现象：${'细节说明'.repeat(80)}`,
        root_cause_category: 'design',
        severity: 'critical',
      },
    });
    expect(longRma.status).toBe(201);

    // P1-1: project_id with email/phone PII -> 400 PII_VIOLATION
    const badProjectPii = await runAction(actions, 'rmaConvertToIssue', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: { id: longRma.body.data.id, expected_lock_version: 1, project_id: 'owner@example.com' },
    });
    expect(badProjectPii.status).toBe(400);
    expect(badProjectPii.body.error.code).toBe('PII_VIOLATION');

    // P2-2 + P2-3: valid conversion caps issue title <= 240 and succeeds after fresh-tx 23505 retry
    const convertedLong = await runAction(actions, 'rmaConvertToIssue', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: { id: longRma.body.data.id, expected_lock_version: 1, project_id: 'PRJ-LAB1500' },
    });
    expect(convertedLong.status).toBe(201);
    expect(convertedLong.body.data.issue.title.length).toBeLessThanOrEqual(240);

    // P2-1: rmaLinkEcr fails closed when rd_plm_ecrs is NOT registered (500 ECR_COLLECTION_MISSING)
    const missingEcrCol = await runAction(actions, 'rmaLinkEcr', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: { id: longRma.body.data.id, ecr_id: 88, expected_lock_version: 2 },
    });
    expect(missingEcrCol.status).toBe(500);
    expect(missingEcrCol.body.error.code).toBe('ECR_COLLECTION_MISSING');

    // P2-1: pilotBatchUpsert with non-existent project_id -> 404 PROJECT_NOT_FOUND
    const missingProj = await runAction(actions, 'pilotBatchUpsert', {
      db,
      user: { id: 1, nickname: '试产负责人' },
      body: {
        batch_code: 'EVT-NOPROJ-01',
        project_id: 99999,
        product_sap_code: '7019991500',
        phase: 'EVT',
        planned_qty: 10,
        built_qty: 10,
        passed_qty: 9,
      },
    });
    expect(missingProj.status).toBe(404);
    expect(missingProj.body.error.code).toBe('PROJECT_NOT_FOUND');

    // P1-1: HTML-tag-split PII evasion in product_model / serial_no / batch_code MUST be caught AFTER sanitizePlainText
    const htmlSplitModel = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: {
        product_sap_code: '7019991500',
        product_model: 'LAB1500 138<b>00138000</b>',
        failure_symptom: '测量仪低温环境启动异常',
        root_cause_category: 'hardware',
        severity: 'major',
      },
    });
    expect(htmlSplitModel.status).toBe(400);
    expect(htmlSplitModel.body.error.code).toBe('PII_VIOLATION');

    const htmlSplitSerial = await runAction(actions, 'rmaFeedbackUpsert', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: {
        product_sap_code: '7019991500',
        product_model: 'LAB1500',
        serial_no: 'SN-139<span>12345678</span>',
        batch_code: 'user<i>@example.com</i>',
        failure_symptom: '测量仪低温环境启动异常',
        root_cause_category: 'hardware',
        severity: 'major',
      },
    });
    expect(htmlSplitSerial.status).toBe(400);
    expect(htmlSplitSerial.body.error.code).toBe('PII_VIOLATION');

    // P1-1: legacy RMA row with PII in rma_code or owner_name MUST be blocked on rmaConvertToIssue
    const rmaCol = db.getCollection('rd_rma_feedbacks');
    const taintedLegacy = await rmaCol.model.create({
      rma_code: 'RMA-' + '13'.padEnd(11, '0') + '',
      product_sap_code: '7019991500',
      product_model: 'LAB1500',
      serial_no: 'SN-001',
      batch_code: 'EVT-01',
      failure_symptom: '低温启动偶发异常',
      root_cause_category: 'hardware',
      severity: 'major',
      status: 'open',
      linked_issue_id: null,
      linked_ecr_id: null,
      reported_at: '2026-12-10T01:00:00.000Z',
      owner_name: 'legacy@example.com',
      lock_version: 1,
      created_by_name: '质量工程师',
    });
    const blockedLegacyConvert = await runAction(actions, 'rmaConvertToIssue', {
      db,
      user: { id: 5, nickname: '质量工程师' },
      body: { id: taintedLegacy.id, expected_lock_version: 1 },
    });
    expect(blockedLegacyConvert.status).toBe(400);
    expect(blockedLegacyConvert.body.error.code).toBe('PII_VIOLATION');
  });
});

describe('pilot field access, voiding and issue linkage', () => {
  const seed = { batch_code: 'EVT-DEMO', phase: 'EVT', product_sap_code: 'DEMO', project_id: 42 };
  function setup() {
    const roles = ['rd_pm', 'rd_pmc', 'rd_production_mgr', 'hw_engineer', 'me_engineer', 'quality_engineer',
      'rd_eng_supervisor', 'rd_member', 'admin'];
    const { db, tables } = createMockDb({
      userRoles: roles.map((roleName, i) => ({ userId: i + 1, roleName })),
      projects: [{ id: 42, work_item_id: 'PRJ-42', name: '样机项目' }],
    });
    db.collection({ name: 'rd_access_audit_logs' });
    const call = (role: string, name: string, body = {}, query = {}, source = db) =>
      runAction(createDocRmaPilotActions(source), name, { db: source, user: { id: roles.indexOf(role) + 1 }, body, query });
    return { db, tables, call };
  }

  it.each([undefined, null, ''])('allows PM creation with %j passes and preserves later QA results', async passed_qty => {
    const { call, tables } = setup();
    const save = (role: string, body: object) => call(role, 'pilotBatchUpsert', { ...seed, ...body });
    const created = await save('rd_pm', { passed_qty });
    expect(created.status).toBe(201);
    expect(tables.get('rd_pilot_batches')![0]).toMatchObject({ passed_qty: 0, first_pass_yield: 0 });
    const id = created.body.data.id;
    expect((await save('rd_production_mgr', { id, expected_lock_version: 1, built_qty: 8 })).status).toBe(200);
    const edit = { id, expected_lock_version: 2, passed_qty: 6 };
    expect((await save('rd_pm', edit)).status).toBe(403);
    expect((await save('quality_engineer', edit)).body.data).toMatchObject({ passed_qty: 6, first_pass_yield: 75 });
    expect((await save('rd_pm', { id, expected_lock_version: 3, passed_qty: '' })).status).toBe(403);
    expect((await save('rd_pm', { id, expected_lock_version: 3, phase: 'DVT' })).body.data)
      .toMatchObject({ passed_qty: 6, first_pass_yield: 75 });
    const trend = (await call('rd_pm', 'pilotYieldTrendGet')).body.data;
    expect(trend.byPhase).toContainEqual(expect.objectContaining({ phase: 'DVT', totalPassed: 6, weightedYield: 75 }));
  });

  it('uses the current policy and compares only changed fields, including on creation', async () => {
    const { db, call } = setup();
    const save = (role: string, body: object) => call(role, 'pilotBatchUpsert', body);
    expect((await save('rd_member', seed)).status).toBe(403);
    expect((await save('rd_pm', { ...seed, planned_qty: 18 })).status).toBe(403);
    const created = (await save('rd_pm', seed)).body.data;
    expect(created).toMatchObject({ planned_qty: 10, built_qty: 0, project_work_item_id: 'PRJ-42' });
    const base = { ...seed, id: created.id, expected_lock_version: 1, planned_qty: 10, production_order_code: 'MO-1' };
    const denied = await save('hw_engineer', base);
    expect(denied.status).toBe(403);
    expect(denied.body.error.message).toContain('生产订单编码（由PMC维护）');
    expect((await save('rd_pmc', base)).status).toBe(200);
    expect((await save('hw_engineer', { ...base, expected_lock_version: 2, hw_rev: 'A1' })).status).toBe(200);
    expect((await save('me_engineer', { ...base, expected_lock_version: 3, mech_rev: 'B2' })).status).toBe(200);
    expect((await save('quality_engineer', { ...base, expected_lock_version: 4, fw_version: 'v3' })).status).toBe(200);
    const query = db.sequelize.query;
    db.sequelize.query = async (sql: string) => sql.includes('wb_platform_configs')
      ? [[{ payload: { ...DEFAULT_PILOT_FIELD_POLICY, planned_qty: [] } }]] : query(sql);
    expect((await save('rd_production_mgr', { ...base, expected_lock_version: 5, planned_qty: 15 })).status).toBe(403);
    expect((await save('rd_production_mgr', { ...base, expected_lock_version: 5, built_qty: 6 })).body.data)
      .toMatchObject({ built_qty: 6, hw_rev: 'A1', mech_rev: 'B2', fw_version: 'v3' });
    for (const id of [2, 3, 7]) {
      const ctx = { state: { currentUser: { id } } } as any;
      expect(await hasRdAccount(ctx, db, 'pilotBatchList')).toBe(true);
      expect(await hasRdAccount(ctx, db, 'docTemplateList')).toBe(false);
    }
  });

  it('keeps voided rows for history, rejects subsequent writes and excludes them from all aggregates', async () => {
    const { tables, call } = setup();
    const batch = { ...seed, planned_qty: 20, built_qty: 18, passed_qty: 15, status: 'passed' };
    const { id } = (await call('admin', 'pilotBatchUpsert', batch)).body.data;
    await call('rd_pm', 'pilotBatchUpsert', { ...seed, batch_code: 'EVT-NEXT' });
    const body = { id, expected_lock_version: 1, void_reason: '更换工艺方案' };
    const cancel = (patch = {}) => call('rd_eng_supervisor', 'pilotBatchVoid', { ...body, ...patch });
    expect((await call('rd_pmc', 'pilotBatchVoid', body)).status).toBe(403);
    expect((await cancel({ void_reason: ' ' })).status).toBe(400);
    expect((await cancel({ void_reason: 'demo@example.com' })).status).toBe(400);
    expect((await cancel({ expected_lock_version: 3 })).status).toBe(409);
    expect((await cancel()).body.data).toMatchObject({ lock_version: 2, voided_by_user_id: '7', void_reason: body.void_reason });
    expect((await cancel({ expected_lock_version: 2 })).status).toBe(409);
    expect(tables.get('rd_access_audit_logs')).toMatchObject([{ target_identifier: 'pilotBatchVoid', after_json: { id } }]);
    expect(tables.get('rd_pilot_batches')).toHaveLength(2);
    const list = async (query = {}) => (await call('rd_pmc', 'pilotBatchList', {}, query)).body.data;
    expect(await list()).toMatchObject({ total: 1, voidedCount: 1 });
    expect(await list({ include_voided: 'true' })).toMatchObject({
      total: 2, voidedCount: 1, summary: { totalPlanned: 10, totalBuilt: 0, totalPassed: 0, avgFirstPassYield: 0, passedBatchCount: 0 },
    });
    expect((await call('rd_pmc', 'pilotYieldTrendGet')).body.data.points).toMatchObject([{ batch_code: 'EVT-NEXT' }]);
    expect((await call('admin', 'pilotBatchUpsert', { ...batch, id, expected_lock_version: 2 })).status).toBe(409);
    const run = { id: 1, pilot_batch_id: id, expected_lock_version: 2 };
    expect((await call('rd_pmc', 'pilotBatchRunDelete', run)).status).toBe(409);
    expect((await call('rd_pmc', 'pilotBatchRunUpsert', { ...run, run_date: '2026-12-01', built_qty: 2, passed_qty: 2 })).status).toBe(409);
    expect((await call('rd_pmc', 'pilotBatchIssueCreate', { pilot_batch_id: id, title: '复测' })).status).toBe(409);
  });

  it('binds issues to scoped batches without granting the creator access to the parent project', async () => {
    const { db, tables, call } = setup();
    const { id } = (await call('rd_pm', 'pilotBatchUpsert', seed)).body.data;
    const reader = () => forProjectViewer(db, { userId: '2', roles: ['rd_pmc'] });
    const linked = { pilot_batch_id: id, title: '测试异常' };
    const create = (input: object) => call('rd_pmc', 'pilotBatchIssueCreate', input, {}, reader());
    expect((await call('rd_member', 'pilotBatchIssueCreate', linked)).status).toBe(403);
    expect((await create({ ...linked, projectId: 'OTHER' })).status).toBe(400);
    const saved = await create(linked);
    expect(saved.status).toBe(201);
    expect(saved.body.data).toMatchObject({ pilotBatchId: id, productCode: 'DEMO', projectId: 'PRJ-42',
      sourceType: 'hardware_dvt', stageName: 'EVT', status: 'open' });
    expect(tables.get('rd_ipd_issues')).toMatchObject([{ pilot_batch_id: id, source_system: 'native' }]);
    const other = (await call('rd_pm', 'pilotBatchUpsert', { ...seed, project_id: null, batch_code: 'DVT-NEXT' })).body.data;
    expect((await create({ ...linked, pilot_batch_id: other.id })).body.data.projectId).toBe('PILOT-BATCH');
    await db.getCollection('rd_ipd_issues').model.create({ project_id: 'PRJ-42', title: '独立项目问题' });
    const listed = await call('rd_pmc', 'pilotBatchIssuesList', {}, { pilot_batch_id: String(id) }, reader());
    expect(listed.body.data.rows).toMatchObject([{ pilotBatchId: id, title: '测试异常' }]);
    expect((await reader().getCollection('rd_ipd_issues')!.model.findAll()).length).toBe(2);
    expect(await reader().getCollection('rd_projects')!.model.findAll()).toHaveLength(0);
    expect((await call('rd_pmc', 'pilotBatchList', {}, {}, reader())).body.data.rows)
      .toContainEqual(expect.objectContaining({ id, project_work_item_id: 'PRJ-42' }));
    expect(WRITE_INVALIDATION_NAMESPACES.pilotBatchIssueCreate).toEqual(expect.arrayContaining(['ipd', 'plm']));
  });
});

describe('pilot batch runs', () => {
  it('enforces the existing write gate before validation for both run mutations', async () => {
    const { db } = createMockDb({ userRoles: [{ userId: 8, roleName: 'rd_viewer' }] });
    const actions = createDocRmaPilotActions(db);
    for (const action of ['pilotBatchRunUpsert', 'pilotBatchRunDelete']) {
      const denied = await runAction(actions, action, { db, user: { id: 8 }, currentRole: 'rd_member' });
      expect(denied.status).toBe(403);
    }
  });

  async function setupRunDb() {
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    const { db } = createMockDb({ userRoles: [
      { userId: 7, roleName: 'rd_builder' }, { userId: 8, roleName: 'rd_viewer' },
      { userId: 9, roleName: 'quality_engineer' }, { userId: 10, roleName: 'rd_production_mgr' },
    ] });
    const user = { id: 7, nickname: '试产负责人' };
    db.sequelize.transaction = (fn: (tx: import('@electric-sql/pglite').Transaction) => Promise<unknown>) =>
      pg.transaction(fn);
    db.sequelize.query = async (sql: string, opts: any = {}) =>
      [(await (opts.transaction ?? pg).query(sql, opts.bind)).rows, {}];
    const parent = db.getCollection('rd_pilot_batches').model;
    parent.findAll = async () => (await pg.query('SELECT * FROM rd_pilot_batches ORDER BY id')).rows;
    parent.findOne = async ({ where, transaction, lock }: any) =>
      (await (transaction ?? pg).query('SELECT * FROM rd_pilot_batches WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [where.id])).rows[0];
    parent.update = async (values: Record<string, unknown>, { where, transaction }: any) => {
      const fields = Object.keys(values).map((k, i) => `"${k}"=$${i + 3}`);
      const res = await transaction.query(
        `UPDATE rd_pilot_batches SET ${fields.join(',')} WHERE id=$1 AND lock_version=$2`,
        [where.id, where.lock_version, ...Object.values(values)],
      );
      return [res.affectedRows];
    };
    const audit = db.collection({ name: 'rd_access_audit_logs' }).model;
    audit.create = async (row: unknown, { transaction }: any) =>
      transaction.query('INSERT INTO test_audit (entry) VALUES ($1)', [JSON.stringify(row)]);
    const actions = createDocRmaPilotActions(db);
    const write = (body: Record<string, unknown>, name = 'pilotBatchRunUpsert') =>
      runAction(actions, name, { db, user, body });
    const list = async () => (await runAction(actions, 'pilotBatchList', { db, user })).body.data.rows;
    const runs = async () => (await runAction(actions, 'pilotBatchRunList', {
      db, user: { id: 8 }, query: { pilot_batch_id: '1' },
    })).body.data.rows;
    return { pg, db, actions, user, write, list, runs };
  }

  it('lets production record output before QA fills in passes and recomputes the parent yield', async () => {
    const { pg, db, actions, list, runs } = await setupRunDb();
    try {
      await ensureDocRmaPilotTables(db);
      await pg.exec(`CREATE TABLE test_audit (entry jsonb);
        CREATE TABLE wb_platform_configs (namespace text, module text, payload jsonb);
        INSERT INTO rd_pilot_batches(batch_code, product_sap_code, planned_qty) VALUES ('EVT-01','DEMO',100)`);
      await pg.query("INSERT INTO wb_platform_configs VALUES ('plm','pilot_field_policy',$1)", [
        JSON.stringify({ ...DEFAULT_PILOT_FIELD_POLICY, passed_qty_and_notes: ['test'] }),
      ]);
      const save = (id: number, body: object) => runAction(actions, 'pilotBatchRunUpsert', {
        db, user: { id }, body: { pilot_batch_id: 1, run_date: '2026-12-01', built_qty: 10, ...body },
      });
      const created = await save(10, { expected_lock_version: 1, passed_qty: '' });
      expect(created.status).toBe(201);
      expect(await runs()).toMatchObject([{ passed_qty: 0, run_fpy: 0 }]);
      expect((await list())[0]).toMatchObject({ built_qty: 10, passed_qty: 0, first_pass_yield: 0 });
      const edit = { id: created.body.data.run_id, expected_lock_version: 2 };
      expect((await save(10, { ...edit, passed_qty: 8 })).status).toBe(403);
      expect((await save(10, { ...edit, passed_qty: null, notes: '复测' })).status).toBe(403);
      for (const passed_qty of [-1, 0.5, 11, false]) {
        expect((await save(9, { ...edit, passed_qty })).status).toBe(400);
      }
      expect((await save(9, { ...edit, passed_qty: 8 })).status).toBe(200);
      expect(await runs()).toMatchObject([{ passed_qty: 8, run_fpy: 80 }]);
      expect((await list())[0]).toMatchObject({ passed_qty: 8, first_pass_yield: 80 });
      const resize = { ...edit, expected_lock_version: 3 };
      expect((await save(10, { ...resize, passed_qty: null })).status).toBe(403);
      expect((await save(10, { ...resize, built_qty: 7 })).status).toBe(400);
      expect((await save(10, { ...resize, built_qty: 16 })).body.data).toMatchObject({ passed_qty: 8, first_pass_yield: 50 });
      expect((await save(10, { expected_lock_version: 4, passed_qty: null, built_qty: 4 })).body.data)
        .toMatchObject({ run_count: 2, built_qty: 20, passed_qty: 8, first_pass_yield: 40 });
    } finally {
      await pg.close();
    }
  });

  it('persists three runs, isolates batches, rolls back failed totals and restores manual editing after deletion', async () => {
    const { pg, db, actions, user, write, list, runs } = await setupRunDb();
    const input = { pilot_batch_id: 1, run_date: '2026-12-01', built_qty: 20, passed_qty: 15, expected_lock_version: 1 };
    const edit = { id: 1, batch_code: 'EVT-01', product_sap_code: 'DEMO', phase: 'EVT', planned_qty: 100 };
    const remove = (id: number, expected_lock_version: number, pilot_batch_id = 1) =>
      write({ pilot_batch_id, id, expected_lock_version }, 'pilotBatchRunDelete');
    try {
      await ensureDocRmaPilotTables(db);
      await ensureDocRmaPilotTables(db);
      await pg.exec('CREATE TABLE rd_ipd_issues (id BIGSERIAL PRIMARY KEY)');
      const statements = IPD_OPS_WAVE2A_DDL_STATEMENTS.filter(sql => sql.includes('pilot_batch_id'));
      for (const sql of [...statements, ...statements]) await pg.exec(sql);
      const indexes = await pg.query("SELECT indexname FROM pg_indexes WHERE indexname IN ('idx_rd_pilot_voided_at','idx_rd_ipd_issues_pilot_batch_id')");
      expect(indexes.rows).toHaveLength(2);
      await pg.exec(`CREATE TABLE test_audit (entry jsonb);
        INSERT INTO rd_pilot_batches(batch_code, product_sap_code, planned_qty, built_qty, passed_qty)
        VALUES ('EVT-01','DEMO',100,10,8), ('EVT-02','DEMO',100,0,0)`);
      expect((await write({ ...input, passed_qty: 21 })).status).toBe(400);
      expect((await write({ ...input, run_date: '2026-02-30' })).status).toBe(400);
      expect((await write({ ...input, notes: 'demo@example.com' })).body.error.code).toBe('PII_VIOLATION');
      expect((await write({ ...input, pilot_batch_id: 999 })).status).toBe(404);
      expect((await write(input)).status).toBe(201);
      expect((await write(input)).status).toBe(409);
      expect((await write({ ...input, expected_lock_version: 2, built_qty: 30, passed_qty: 27 })).status).toBe(201);
      expect((await list())[0]).toMatchObject({ run_count: 2, built_qty: 50, passed_qty: 42, remaining_qty: 50 });
      expect((await write({ ...input, expected_lock_version: 3, built_qty: 50, passed_qty: 48 })).status).toBe(201);
      const totals = { run_count: 3, built_qty: 100, passed_qty: 90, first_pass_yield: 90, remaining_qty: 0, lock_version: 4 };
      expect(await list()).toMatchObject([totals, { run_count: 0, remaining_qty: 100 }]);
      const { plmTools } = await import('../src/server/mcp/tools/plm-tools');
      const tool = plmTools.find(t => t.name === 'plm_prototypes_list')!;
      expect(tool.actionKind).toBe('read');
      const mcp = await tool.execute(db, { q: 'EVT-01' }, {} as any, new AbortController().signal);
      expect(mcp.data).toMatchObject({ items: [totals] });
      const [first, second, third] = await runs();
      expect([first, second, third]).toMatchObject([
        { run_seq: 1, run_fpy: 75 }, { run_seq: 2, run_fpy: 90 }, { run_seq: 3, run_fpy: 96 },
      ]);
      expect((await remove(second.id, 1, 2)).status).toBe(404);
      expect((await write({ ...edit, expected_lock_version: 4, built_qty: 1, passed_qty: 1 },
        'pilotBatchUpsert')).body.error.code).toBe('PILOT_TOTALS_READ_ONLY');
      expect((await write({ ...input, expected_lock_version: 4, built_qty: 101 })).status).toBe(400);
      expect(await runs()).toHaveLength(3);
      expect((await write({ ...input, id: second.id, expected_lock_version: 4, built_qty: 22, passed_qty: 21 })).status).toBe(200);
      expect((await list())[0]).toMatchObject({ built_qty: 92, passed_qty: 84, first_pass_yield: 91.3, remaining_qty: 8 });
      expect((await write({ ...edit, expected_lock_version: 5, summary_notes: '已核对' }, 'pilotBatchUpsert')).body.data)
        .toMatchObject({ first_pass_yield: 91.3, run_count: 3 });
      expect((await remove(second.id, 6)).status).toBe(200);
      expect((await list())[0]).toMatchObject({ run_count: 2, built_qty: 70, passed_qty: 63, first_pass_yield: 90, remaining_qty: 30 });
      expect(await runs()).toMatchObject([{ run_seq: 1 }, { run_seq: 3 }]);
      const trend = await runAction(actions, 'pilotYieldTrendGet', { db, user });
      expect(trend.body.data.byPhase[0]).toMatchObject({ totalBuilt: 70, totalPassed: 63, weightedYield: 90 });
      expect((await remove(third.id, 7)).status).toBe(200);
      expect((await remove(first.id, 8)).body.data).toMatchObject({ run_count: 0, built_qty: 0, passed_qty: 0, remaining_qty: 100 });
      expect((await write({ ...edit, expected_lock_version: 9, built_qty: 12, passed_qty: 9 }, 'pilotBatchUpsert')).body.data)
        .toMatchObject({ run_count: 0, built_qty: 12, passed_qty: 9, first_pass_yield: 75 });
      const ledger = await pg.query("SELECT entry FROM test_audit WHERE entry->>'target_identifier'='pilotBatchRunDelete'");
      expect(ledger.rows).toHaveLength(3);
      expect(ledger.rows).toContainEqual(expect.objectContaining({ entry: expect.objectContaining({
        before_json: expect.objectContaining({ run: expect.objectContaining({ id: second.id }) }),
        after_json: expect.objectContaining({ built_qty: 70, run: null }),
      }) }));
      await write({ ...input, expected_lock_version: 10 });
      expect(await runs()).toHaveLength(1);
      const [last] = await runs();
      const qa = (patch: object, action = 'pilotBatchRunUpsert') =>
        runAction(actions, action, { db, user: { id: 9 }, body: patch });
      const target = { id: last.id, pilot_batch_id: 1, expected_lock_version: 11 };
      expect((await qa(target, 'pilotBatchRunDelete')).status).toBe(403);
      expect((await qa({ ...input, ...target, built_qty: 25 })).status).toBe(403);
      expect((await qa({ ...input, ...target, passed_qty: 19, notes: '复测' })).status).toBe(200);
      expect(await runs()).toMatchObject([{ built_qty: 20, passed_qty: 19, notes: '复测' }]);
      await pg.exec('DELETE FROM rd_pilot_batches WHERE id=1');
      expect((await pg.query('SELECT * FROM rd_pilot_batch_runs')).rows).toHaveLength(0);
    } finally {
      await pg.close();
    }
  });
});
