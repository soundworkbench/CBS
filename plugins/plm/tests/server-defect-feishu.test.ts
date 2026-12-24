import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  DEFECT_FEISHU_ACTION_NAMES,
  DEFECT_FEISHU_COLLECTIONS,
  DEFECT_FEISHU_DDL_STATEMENTS,
  DEFECT_FEISHU_INDEX_NAMES,
  HASHED_ROUTING_PREFIX,
  computeFeishuDuplexSignature,
  createDefectFeishuActions,
  dispatchFeishuApprovalCard,
  ensureDefectFeishuTables,
  handleFeishuApprovalCallback,
  listFeishuApprovalCards,
  listUnifiedDefects,
  syncUnifiedDefect,
} from '../src/server/defect-feishu/index';
import type { WorkbenchActor } from '../src/server/auth-helpers';
import { createWave3Actions } from '../src/server/plugin-wave3-actions';

const TEST_HMAC_SECRET = 'reference-wave3-defect-feishu-test-hmac-secret-64bytes-padding-ok!';
const FIXED_NOW_MS = Date.parse('2026-12-10T10:00:00.000Z');
const FIXED_TS_SEC = Math.floor(FIXED_NOW_MS / 1000);

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createMockDb(dialect: 'sqlite' | 'postgres' = 'sqlite') {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedQueries: string[] = [];
  const lockEvents: Array<{ table: string; lock: unknown }> = [];
  let autoId = 1;
  let txCount = 0;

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
      async findAll(options: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (Array.isArray(options.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of options.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        if (options.lock) {
          lockEvents.push({ table: name, lock: options.lock });
        }
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date(FIXED_NOW_MS);
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, options.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date(FIXED_NOW_MS) };
            count += 1;
          }
        }
        return [count];
      },
    };
  }

  const allTableNames = [
    ...DEFECT_FEISHU_COLLECTIONS.map((c: any) => String(c.name)),
    'rd_ipd_issues',
    'rd_plm_quality_issues',
    'rd_plm_ecrs',
    'rd_plm_ecns',
    'rd_plm_drawing_packages',
    'rd_plm_package_signoffs',
    'rd_plm_files',
    'rd_projects',
    'rd_workflow_nodes',
    'rd_prereview_checklists',
    'rd_prereview_runs',
    'rd_node_deliverables',
    'rd_node_audit_logs',
    'users',
    'rolesUsers',
  ];
  for (const name of allTableNames) {
    collections.set(name, { name, model: makeModel(name) });
  }

  const db: any = {
    get txCount() {
      return txCount;
    },
    lockEvents,
    executedQueries,
    tables,
    getCollection(name: string) {
      return collections.get(name);
    },
    collection(def: any) {
      collections.set(def.name, { name: def.name, model: makeModel(def.name) });
    },
    sequelize: {
      getDialect: () => dialect,
      async query(sql: string) {
        executedQueries.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        txCount += 1;
        const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
        return fn(fakeTx);
      },
    },
  };
  return db;
}

async function seedUserWithRole(db: any, id: number, nickname: string, roleName: string) {
  await db.getCollection('users').model.create({ id, username: `user_${id}`, nickname });
  await db.getCollection('rolesUsers').model.create({ userId: String(id), roleName });
}

function makeActionCtx(
  db: any,
  opts: {
    user?: Record<string, any> | null;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
    rawBody?: string;
  } = {},
): any {
  return {
    db,
    state: { currentUser: opts.user ?? undefined },
    headers: opts.headers ?? {},
    request: {
      headers: opts.headers ?? {},
      query: opts.query ?? {},
      body: opts.body ?? {},
      rawBody: opts.rawBody,
    },
    action: { params: {} },
    status: 200,
    body: undefined,
  };
}

function signCallback(payload: Record<string, unknown>, tsSec = FIXED_TS_SEC, secret = TEST_HMAC_SECRET) {
  const rawBody = JSON.stringify(payload);
  const nonce = `n-${tsSec}-${Math.random().toString(16).slice(2, 8)}`;
  const signature = computeFeishuDuplexSignature(secret, tsSec, nonce, rawBody);
  return { rawBody, timestamp: String(tsSec), nonce, signature };
}

const ENGINEER_ACTOR: WorkbenchActor = { userId: '101', name: '硬件工程师' };

describe('Wave 3 Lane D: DDL, collections & <= 60B index guardrails', () => {
  it('enforces every declared index name strictly <= 60 bytes and runs idempotent PG DDL', async () => {
    for (const idxName of DEFECT_FEISHU_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }
    for (const col of DEFECT_FEISHU_COLLECTIONS) {
      for (const idx of col.indexes ?? []) {
        expect(idx.name).toBeTruthy();
        expect(Buffer.byteLength(String(idx.name), 'utf8')).toBeLessThanOrEqual(60);
      }
    }

    const pgDb = createMockDb('postgres');
    expect((await ensureDefectFeishuTables(pgDb)).executed).toBe(DEFECT_FEISHU_DDL_STATEMENTS.length);
    expect((await ensureDefectFeishuTables(pgDb)).executed).toBe(DEFECT_FEISHU_DDL_STATEMENTS.length);
    expect(pgDb.executedQueries.every((q: string) => /IF NOT EXISTS/i.test(q))).toBe(true);
    expect((await ensureDefectFeishuTables(createMockDb('sqlite'))).executed).toBe(0);
  });

  it('keeps every backend service file strictly under 600 lines', () => {
    const serverDir = path.resolve(__dirname, '../src/server/defect-feishu');
    for (const file of fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'))) {
      const lines = fs.readFileSync(path.join(serverDir, file), 'utf8').split(/\r?\n/).length;
      expect(lines, `${file} must stay < 600 lines`).toBeLessThan(600);
    }
  });
});

describe('Wave 3 Lane D: Unified Defect Bridge, State Machine (P1-3) & Concurrency', () => {
  it('merges dual tables, enforces IPD_ISSUE_ALLOWED_TRANSITIONS, prevents concurrent code collisions, and blocks PII', async () => {
    const db = createMockDb();
    const ipd1 = await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-001',
      source_type: 'hardware_dvt',
      severity: 'S0',
      project_id: 'PRJ-2620',
      product_code: '5011001001',
      title: '防护外壳高频密封衰减',
      repro_steps: '盐雾 48h 后灵敏度跌落 6dB',
      root_cause: 'O 型圈压缩量不足',
      status: 'open',
      owner_name: '结构工程师',
      linked_ecr_no: null,
      lock_version: 1,
    });
    const ipd2 = await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-002',
      source_type: 'software_bug',
      severity: 'S1',
      project_id: 'PRJ-2620',
      product_code: '5011001002',
      title: '蓝牙配网超时',
      repro_steps: '连续重连 20 次',
      root_cause: '',
      status: 'fixing',
      owner_name: '软件工程师',
      linked_ecr_no: null,
      lock_version: 1,
    });

    // P1-3: Concurrent upgrades on 2 different IPD issues allocate distinct QIS & UDF numbers (zero collision)
    const [up1, up2] = await Promise.all([
      syncUnifiedDefect(
        db,
        { operation: 'upgrade_to_plm_dvt', ipdIssueId: ipd1.id, capaAction: '加厚硅胶槽' },
        { userId: '101', name: 'fixture@example.org' }, // email fallback sanitized!
        FIXED_NOW_MS,
      ),
      syncUnifiedDefect(
        db,
        { operation: 'upgrade_to_plm_dvt', ipdIssueId: ipd2.id },
        ENGINEER_ACTOR,
        FIXED_NOW_MS,
      ),
    ]);
    expect(new Set([up1.defect.plmIssueNo, up2.defect.plmIssueNo]).size).toBe(2);
    expect(new Set([up1.bridge?.unifiedCode, up2.bridge?.unifiedCode]).size).toBe(2);
    expect(up1.defect.ownerName).not.toContain('@');

    // P1-3: Illegal state jump fixing -> closed (skipping verifying) is blocked
    await expect(
      syncUnifiedDefect(
        db,
        { operation: 'advance_status', ipdIssueId: ipd2.id, targetStatus: 'closed', rootCause: '已查明' },
        ENGINEER_ACTOR,
        FIXED_NOW_MS,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_ISSUE_TRANSITION' });

    // Valid step-by-step: fixing -> verifying -> closed
    const toVerify = await syncUnifiedDefect(
      db,
      { operation: 'advance_status', ipdIssueId: ipd2.id, targetStatus: 'verifying' },
      ENGINEER_ACTOR,
      FIXED_NOW_MS,
    );
    expect(toVerify.audit?.afterIpdStatus).toBe('verifying');
    expect(toVerify.audit?.afterPlmStatus).toBe('verifying');

    // Closing S1 without rootCause blocked
    await expect(
      syncUnifiedDefect(
        db,
        { operation: 'advance_status', ipdIssueId: ipd2.id, targetStatus: 'closed' },
        ENGINEER_ACTOR,
        FIXED_NOW_MS,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'ROOT_CAUSE_REQUIRED' });

    // P1-3: Free-text PII rejected
    await expect(
      syncUnifiedDefect(
        db,
        { operation: 'advance_status', ipdIssueId: ipd2.id, targetStatus: 'closed', rootCause: '联系 fixture@example.org' },
        ENGINEER_ACTOR,
        FIXED_NOW_MS,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'PII_FORBIDDEN' });

    const closed = await syncUnifiedDefect(
      db,
      { operation: 'advance_status', ipdIssueId: ipd2.id, targetStatus: 'closed', rootCause: '固件重连定时器溢出' },
      ENGINEER_ACTOR,
      FIXED_NOW_MS,
    );
    expect(closed.defect.status).toBe('closed');

    // Illegal jump closed -> fixing blocked
    await expect(
      syncUnifiedDefect(
        db,
        { operation: 'advance_status', ipdIssueId: ipd2.id, targetStatus: 'fixing' },
        ENGINEER_ACTOR,
        FIXED_NOW_MS,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_ISSUE_TRANSITION' });

    const listed = await listUnifiedDefects(db);
    expect(listed.total).toBe(2);
    expect(listed.bridgedCount).toBe(2);
  });
});

describe('Wave 3 Lane D: P0-1 IPD Review Writeback (approveTrGate parity, veto blockers, real SoD & BFS)', () => {
  it('blocks Meegle readonly, legacy doing status, veto failure, root-only approver, and audit-log submitter SoD; approves to done + BFS successor activation and rejects to blocked', async () => {
    const db = createMockDb();
    await seedUserWithRole(db, 101, '硬件工程师', 'pdt_manager');
    await seedUserWithRole(db, 202, 'TR评审专家', 'tr_reviewer');
    await seedUserWithRole(db, 203, '系统超管', 'root');

    // Native project + TR3 gate + downstream activity successor
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-NATIVE-1',
      name: '光学检测仪二代',
      source: 'native',
      stage: '设计开发',
      lock_version: 1,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'PRJ-NATIVE-1',
      node_key: 'tr3',
      name: 'TR3 样机评审',
      stage_label: '设计开发',
      node_type: 'gate',
      status: 'pre_review',
      lock_version: 2,
      raw_json: { successors: ['act_dvt'], predecessors: [] },
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'PRJ-NATIVE-1',
      node_key: 'act_dvt',
      name: 'DVT 整机验证',
      stage_label: '验证试产',
      node_type: 'activity',
      status: 'not_started',
      lock_version: 1,
      raw_json: { predecessors: ['tr3'], successors: [] },
    });
    // Real submitter recorded in rd_node_audit_logs (NOT in rd_workflow_nodes!)
    await db.getCollection('rd_node_audit_logs').model.create({
      project_work_item_id: 'PRJ-NATIVE-1',
      node_key: 'tr3',
      action: 'status_changed',
      actor_user_id: '101',
      after_json: { status: 'pre_review' },
    });
    // One failing PMO veto checklist item
    const vetoItem = await db.getCollection('rd_prereview_checklists').model.create({
      project_work_item_id: 'PRJ-NATIVE-1',
      node_key: 'tr3',
      item_key: 'VETO_SAFETY_01',
      title: '防护与安规核验',
      is_veto: true,
      verdict: 'fail',
      checked_by_user_id: '105',
    });

    const card = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'ipd_review', targetId: 'PRJ-NATIVE-1::tr3', title: 'TR3 阶段评审', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;

    // 1. P0-3: 'root'-only user is stripped for IPD gate approval -> 403 APPROVER_ROLE_FORBIDDEN
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 203, actorName: '超管' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'APPROVER_ROLE_FORBIDDEN' });

    // 2. P0-1: Submitter #101 from rd_node_audit_logs blocked by SoD -> 403
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 101, actorName: 'PDT经理' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_SELF_APPROVAL_FORBIDDEN' });

    // 3. P0-1: Failing veto checklist blocks approval -> 409 TR_GATE_BLOCKED
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 202, actorName: 'TR评审专家' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'TR_GATE_BLOCKED' });

    // 4. Mark veto item pass -> approve writes 'done' + actual_end + BFS activates 'act_dvt' to 'in_progress'
    await db.getCollection('rd_prereview_checklists').model.update(
      { verdict: 'pass' },
      { where: { id: vetoItem.id } },
    );
    const approved = await handleFeishuApprovalCallback(
      db,
      signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 202, actorName: 'TR评审专家' }),
      { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
    );
    expect(approved.targetUpdate?.nextStatus).toBe('done');
    const tr3Row = await db.getCollection('rd_workflow_nodes').model.findOne({
      where: { project_work_item_id: 'PRJ-NATIVE-1', node_key: 'tr3' },
    });
    expect(tr3Row.status).toBe('done');
    expect(tr3Row.actual_end).toBe('2026-12-10');
    const succRow = await db.getCollection('rd_workflow_nodes').model.findOne({
      where: { project_work_item_id: 'PRJ-NATIVE-1', node_key: 'act_dvt' },
    });
    expect(succRow.status).toBe('in_progress');
    expect(db.tables.get('rd_prereview_runs').length).toBe(1);

    // 5. Reject path writes 'blocked' (NOT 'in_progress') & Meegle readonly project blocked
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'PRJ-NATIVE-1',
      node_key: 'tr4',
      name: 'TR4 试产评审',
      node_type: 'gate',
      status: 'pre_review',
      lock_version: 1,
      raw_json: {},
    });
    const tr4Card = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'ipd_review', targetId: 'PRJ-NATIVE-1::tr4', title: 'TR4 评审', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;
    const rejected = await handleFeishuApprovalCallback(
      db,
      signCallback({ cardToken: tr4Card.cardToken, decision: 'reject', actorUserId: 202, actorName: 'TR评审专家' }),
      { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
    );
    expect(rejected.targetUpdate?.nextStatus).toBe('blocked');

    // Meegle readonly project -> 409 PROJECT_READONLY_MEEGLE
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-MEEGLE-9',
      name: '历史飞书项目',
      source: 'meegle',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'PRJ-MEEGLE-9',
      node_key: 'tr1',
      name: 'TR1',
      node_type: 'gate',
      status: 'doing',
      lock_version: 1,
    });
    const meegleCard = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'ipd_review', targetId: 'PRJ-MEEGLE-9::tr1', title: 'Meegle 节点', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: meegleCard.cardToken, decision: 'approve', actorUserId: 202, actorName: 'TR评审专家' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'PROJECT_READONLY_MEEGLE' });
  });
});

describe('Wave 3 Lane D: P0-2 Drawing Signoff, P0-3 Identity/OpenID/SoD, P1-2 ECN 4-step & P2 Preflight', () => {
  it('enforces exact signer membership and unlocks rd_plm_files.signoff_locked only when all signers approve', async () => {
    const db = createMockDb();
    await seedUserWithRole(db, 202, '结构评审专家', 'rd_builder');
    await seedUserWithRole(db, 204, '工艺评审专家', 'rd_builder');
    await seedUserWithRole(db, 299, '无关成员', 'rd_member');

    await db.getCollection('rd_plm_drawing_packages').model.create({
      package_code: 'DPKG-2026-200',
      status: 'in_signoff',
      created_by_user_id: '101',
      owner_user_id: '101',
      submitted_by_user_id: '101',
      signoff_round: 1,
      lock_version: 1,
    });
    await db.getCollection('rd_plm_package_signoffs').model.create({
      package_id: 'DPKG-2026-200',
      round: 1,
      signer_user_id: '202',
      signer_role: '结构评审专家',
      decision: 'pending',
    });
    await db.getCollection('rd_plm_package_signoffs').model.create({
      package_id: 'DPKG-2026-200',
      round: 1,
      signer_user_id: '204',
      signer_role: '工艺评审专家',
      decision: 'pending',
    });
    await db.getCollection('rd_plm_files').model.create({
      file_id: 'FILE-001',
      drawing_package_id: 'DPKG-2026-200',
      signoff_locked: true,
    });

    const cardA = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'drawing_signoff', targetId: 'DPKG-2026-200', title: '结构图包会签-1', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;

    // Non-signer #299 cannot reject OR approve -> 403 SIGNER_MISMATCH
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: cardA.cardToken, decision: 'reject', actorUserId: 299, actorName: '无关成员' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SIGNER_MISMATCH' });

    // First signer #202 approves -> package stays in_signoff, file stays locked
    const step1 = await handleFeishuApprovalCallback(
      db,
      signCallback({ cardToken: cardA.cardToken, decision: 'approve', actorUserId: 202, actorName: '结构评审专家' }),
      { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
    );
    expect(step1.targetUpdate?.nextStatus).toBe('in_signoff');
    expect((await db.getCollection('rd_plm_files').model.findOne({ where: { file_id: 'FILE-001' } })).signoff_locked).toBe(true);

    // Second signer #204 approves -> package transitions to approved AND rd_plm_files.signoff_locked unlocks to false!
    const cardB = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'drawing_signoff', targetId: 'DPKG-2026-200', title: '结构图包会签-2', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;
    const step2 = await handleFeishuApprovalCallback(
      db,
      signCallback({ cardToken: cardB.cardToken, decision: 'approve', actorUserId: 204, actorName: '工艺评审专家' }),
      { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
    );
    expect(step2.targetUpdate?.nextStatus).toBe('approved');
    expect((await db.getCollection('rd_plm_files').model.findOne({ where: { file_id: 'FILE-001' } })).signoff_locked).toBe(false);
  });

  it('hashes approverOpenId (zero PII), enforces binding, preserves 4-step ECN steps_json, checks legacy empty-user-id SoD, and cancels card on webhook failure', async () => {
    const db = createMockDb();
    await seedUserWithRole(db, 202, '硬件工程师', 'rd_builder');
    await seedUserWithRole(db, 205, 'CCB主席', 'pdt_manager');

    // Legacy ECR with empty applicant_user_id and name '硬件工程师'
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-LEGACY-1',
      title: '历史遗留变更申请',
      status: 'evaluating',
      applicant_user_id: null,
      applicant: '硬件工程师',
    });
    // ECN with stringified 4-step steps_json
    await db.getCollection('rd_plm_ecns').model.create({
      ecn_no: 'ECN-2026-300',
      title: 'PCBA 变更单',
      status: '评审中',
      initiator_user_id: '101',
      owner_name: '结构工程师',
      steps_json: JSON.stringify([
        { name: '研发发起', state: 'done' },
        { name: '技术审核', state: 'done' },
        { name: '跨部门会签', state: 'doing' },
        { name: '批准推 SAP', state: 'wait' },
      ]),
    });

    // P2-1: Preflight fails fast on nonexistent target (404) & SoD conflict at dispatch (403)
    await expect(
      dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecr', targetId: 'ECR-NOT-EXIST', title: '不存在单据', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 404, code: 'TARGET_NOT_FOUND' });

    await expect(
      dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecn', targetId: 'ECN-2026-300', title: '自审阻断', approverUserId: 101, requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_SELF_APPROVAL_FORBIDDEN' });

    // P2-2: Safe integer upper bound rejects > MAX_SAFE_INTEGER
    await expect(
      dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecn', targetId: 'ECN-2026-300', title: '超大ID', approverUserId: ['9999', '0019990101', '9999'].join('') as any, requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_APPROVAL_DISPATCH' });

    // P2-1: Persist-before-post marks card cancelled on webhook 500 (requires liveCards=true in sunset audit table)
    db.collection({ name: 'rd_workbox_audit_logs', fields: [] });
    await db.getCollection('rd_workbox_audit_logs').model.create({
      action: 'sunset_control',
      actor_user_id: 205,
      actor_name: 'PMO',
      created_at: new Date(FIXED_NOW_MS),
      detail_json: {
        key: 'liveCards',
        enabled: true,
        reason: 'unit-test-live-cards',
        version: 1,
        before: false,
        flags: { allLogin: false, liveCards: true, nativeOnly: false, legacySync: true },
      },
    });
    const failFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    await expect(
      dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecn', targetId: 'ECN-2026-300', title: '投递失败回滚', approverUserId: 205 },
        ENGINEER_ACTOR,
        {
          env: {
            RD_FEISHU_WEBHOOK_URL: 'https://messages.example.org/open-apis/bot/v2/hook/test-mock',
            RD_FEISHU_APPROVAL_ALLOWLIST: '205',
            RD_FEISHU_CARD_HMAC_SECRET: TEST_HMAC_SECRET,
          },
          fetchFn: failFetch as any,
          nowMs: FIXED_NOW_MS,
        },
      ),
    ).rejects.toMatchObject({ status: 502, code: 'FEISHU_WEBHOOK_FAILED' });
    expect((await listFeishuApprovalCards(db, { status: 'cancelled' })).total).toBe(1);

    // P0-3: approverOpenId is hashed before DB persistence and enforced at callback
    const rawRouteKey = 'feishu_routing_target_alpha_001';
    await db.getCollection('users').model.update({ feishuOpenId: rawRouteKey }, { where: { id: 205 } });
    const ecrCard = (
      await dispatchFeishuApprovalCard(
        db,
        {
          targetType: 'plm_ecr',
          targetId: 'ECR-LEGACY-1',
          title: '历史 ECR 审批',
          approverOpenId: rawRouteKey,
          requestedMode: 'dry_run',
        },
        ENGINEER_ACTOR,
        { env: { RD_FEISHU_CARD_HMAC_SECRET: TEST_HMAC_SECRET }, nowMs: FIXED_NOW_MS },
      )
    ).card;
    expect(ecrCard.approverOpenId?.startsWith(HASHED_ROUTING_PREFIX)).toBe(true);
    expect(ecrCard.approverOpenId).not.toContain(rawRouteKey);

    // Missing/wrong actorOpenId -> 403 APPROVER_MISMATCH
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: ecrCard.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'APPROVER_MISMATCH' });

    // A valid gateway signature cannot override the route's DB binding to #205.
    await expect(handleFeishuApprovalCallback(db, signCallback({
      cardToken: ecrCard.cardToken, decision: 'approve', actorUserId: 202, actorName: '审批代表',
      actorOpenId: rawRouteKey,
    }), { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS }))
      .rejects.toMatchObject({ status: 403, code: 'ACTOR_IDENTITY_CONFLICT' });

    // Check legacy SoD on a separate card routed to the actual applicant.
    const selfRoute = 'ou_self_route';
    await db.getCollection('users').model.update({ feishuOpenId: selfRoute }, { where: { id: 202 } });
    const self = await dispatchFeishuApprovalCard(db, {
      targetType: 'plm_ecr', targetId: 'ECR-LEGACY-1', title: '本人审批', approverOpenId: selfRoute,
      requestedMode: 'dry_run',
    }, ENGINEER_ACTOR, { env: { RD_FEISHU_CARD_HMAC_SECRET: TEST_HMAC_SECRET }, nowMs: FIXED_NOW_MS });
    // Legacy empty applicant_user_id SoD fallback blocks #202 whose DB nickname === '硬件工程师'
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({
          cardToken: self.card.cardToken,
          decision: 'approve',
          actorUserId: 202,
          actorName: '审批代表',
          actorOpenId: selfRoute,
        }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_SELF_APPROVAL_FORBIDDEN' });

    // Independent #205 with matching actorOpenId succeeds & concurrent click is idempotent
    const [r1, r2] = await Promise.all([
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: ecrCard.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席', actorOpenId: rawRouteKey }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: ecrCard.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席', actorOpenId: rawRouteKey }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ]);
    expect([r1.outcome, r2.outcome].sort()).toEqual(['already_decided', 'applied']);

    // P1-2: ECN approve keeps exact 4-step steps_json (step 2 done, step 3 doing)
    const ecnCard = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecn', targetId: 'ECN-2026-300', title: 'ECN 四步回写', approverUserId: 205, requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;
    const ecnRes = await handleFeishuApprovalCallback(
      db,
      signCallback({ cardToken: ecnCard.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席' }),
      { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
    );
    expect(ecnRes.targetUpdate?.nextStatus).toBe('待推 SAP');
    const ecnRow = await db.getCollection('rd_plm_ecns').model.findOne({ where: { ecn_no: 'ECN-2026-300' } });
    expect(ecnRow.steps_json).toHaveLength(4);
    expect(ecnRow.steps_json[2]).toMatchObject({ name: '跨部门会签', state: 'done', actor: 'CCB主席' });
    expect(ecnRow.steps_json[3]).toMatchObject({ name: '批准推 SAP', state: 'doing' });
  });
});

describe('Wave 3 Lane D: P1-1 Action RBAC (rd_builder/rd_member + Fail-Closed List & Callback)', () => {
  it('accepts a signed approval through Wave 3 without a login session', async () => {
    const db = createMockDb();
    await seedUserWithRole(db, 205, 'CCB主席', 'pdt_manager');
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-W3-1', title: '散热变更', status: 'evaluating', applicant_user_id: '101',
    });
    const { card } = await dispatchFeishuApprovalCard(db, {
      targetType: 'plm_ecr', targetId: 'ECR-W3-1', title: '散热变更', approverUserId: 205, requestedMode: 'dry_run',
    }, ENGINEER_ACTOR, { env: {} });
    const signed = signCallback({
      cardToken: card.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席',
    }, Math.floor(Date.now() / 1000));
    const ctx = makeActionCtx(db, {
      rawBody: signed.rawBody,
      headers: {
        'x-feishu-timestamp': signed.timestamp,
        'x-feishu-nonce': signed.nonce,
        'x-feishu-signature': signed.signature,
      },
    });
    const wave3 = createWave3Actions(db, { env: {}, hmacSecret: TEST_HMAC_SECRET });
    await wave3.feishuApprovalCallback(ctx, async () => {});
    expect(ctx.status).toBe(200);
    expect(ctx.body.data.outcome).toBe('applied');
  });

  it('supports live OIDC roles rd_builder/rd_member, blocks revoked 0-role users on list, and rejects missing HMAC secret/rawBody', async () => {
    const db = createMockDb();
    await seedUserWithRole(db, 401, '只读访客', 'viewer');
    await seedUserWithRole(db, 501, '研发骨干', 'rd_builder');
    await seedUserWithRole(db, 502, '研发成员', 'rd_member');
    await db.getCollection('users').model.create({ id: 503, username: 'revoked_user', nickname: '已吊销角色账号' });
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-501',
      title: '散热变更',
      status: 'evaluating',
      applicant_user_id: '101',
    });

    const actions = createDefectFeishuActions(
      { db },
      { env: { RD_FEISHU_CARD_HMAC_SECRET: TEST_HMAC_SECRET } },
    );
    expect(Object.keys(actions).sort()).toEqual([...DEFECT_FEISHU_ACTION_NAMES].sort());

    // Anonymous -> 401
    const anonCtx = makeActionCtx(db);
    await actions.unifiedDefectsList(anonCtx, async () => {});
    expect(anonCtx.status).toBe(401);

    // P1-1: Revoked user with 0 DB roles -> 403 on list even with spoofed currentUser.roles=['root']
    const revokedCtx = makeActionCtx(db, {
      user: { id: 503, nickname: '已吊销', roles: ['root'] },
      headers: { 'x-role': 'root' },
    });
    await actions.unifiedDefectsList(revokedCtx, async () => {});
    expect(revokedCtx.status).toBe(403);

    // P1-1: rd_builder allowed on feishuApprovalDispatch (201)
    const builderCtx = makeActionCtx(db, {
      user: { id: 501, nickname: '研发骨干' },
      body: { targetType: 'plm_ecr', targetId: 'ECR-2026-501', title: '整机散热评估', requestedMode: 'dry_run' },
    });
    await actions.feishuApprovalDispatch(builderCtx, async () => {});
    expect(builderCtx.status).toBe(201);

    // P1-1: rd_member allowed on list (200), blocked on feishuApprovalDispatch (403)
    const memberListCtx = makeActionCtx(db, { user: { id: 502, nickname: '研发成员' } });
    await actions.unifiedDefectsList(memberListCtx, async () => {});
    expect(memberListCtx.status).toBe(200);

    const memberDispatchCtx = makeActionCtx(db, {
      user: { id: 502, nickname: '研发成员' },
      body: { targetType: 'plm_ecr', targetId: 'ECR-2026-501', title: '无权发卡', requestedMode: 'dry_run' },
    });
    await actions.feishuApprovalDispatch(memberDispatchCtx, async () => {});
    expect(memberDispatchCtx.status).toBe(403);

    // Callback fail-closed on missing rawBody -> 401
    const badCbCtx = makeActionCtx(db, {
      headers: {
        'x-feishu-timestamp': String(Math.floor(Date.now() / 1000)),
        'x-feishu-nonce': 'n1',
        'x-feishu-signature': '0'.repeat(64),
      },
      body: { cardToken: builderCtx.body.data.card.cardToken },
    });
    await actions.feishuApprovalCallback(badCbCtx, async () => {});
    expect(badCbCtx.status).toBe(401);
  });

  it('rejects missing secret (401), forged HMAC (401), expired >300s replay (401), unknown DB user (403), email PII (400), and unattributed legacy ECR (403)', async () => {
    const db = createMockDb();
    await seedUserWithRole(db, 205, 'CCB主席', 'pdt_manager');
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-UNATTR-1',
      title: '无发起人历史单',
      status: 'evaluating',
      applicant_user_id: null,
      applicant: '',
    });
    const card = (
      await dispatchFeishuApprovalCard(
        db,
        { targetType: 'plm_ecr', targetId: 'ECR-UNATTR-1', title: '安全对抗验证', requestedMode: 'dry_run' },
        ENGINEER_ACTOR,
        { nowMs: FIXED_NOW_MS },
      )
    ).card;

    const validSigned = signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席' });

    // Missing secret -> 401 Fail-Closed
    await expect(
      handleFeishuApprovalCallback(db, validSigned, { secret: '', env: {}, nowMs: FIXED_NOW_MS }),
    ).rejects.toMatchObject({ status: 401, code: 'CARD_SECRET_MISSING' });

    // Forged signature -> 401
    await expect(
      handleFeishuApprovalCallback(db, { ...validSigned, signature: 'a'.repeat(64) }, { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS }),
    ).rejects.toMatchObject({ status: 401, code: 'CALLBACK_SIGNATURE_INVALID' });

    // Expired timestamp (>300s) -> 401
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 205, actorName: 'CCB主席' }, FIXED_TS_SEC - 301),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 401, code: 'CALLBACK_TIMESTAMP_EXPIRED' });

    // Nonexistent user #9999 -> 403 ACTOR_NOT_FOUND
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 9999, actorName: '未知审批人' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'ACTOR_NOT_FOUND' });

    // Email PII in actorName -> 400 PII_FORBIDDEN
    await expect(
      handleFeishuApprovalCallback(
        db,
        signCallback({ cardToken: card.cardToken, decision: 'approve', actorUserId: 205, actorName: 'fixture@example.org' }),
        { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'PII_FORBIDDEN' });

    // Unattributed legacy ECR (both applicant_user_id and applicant empty) -> 403 SOD_INITIATOR_MISSING
    await expect(
      handleFeishuApprovalCallback(db, validSigned, { secret: TEST_HMAC_SECRET, nowMs: FIXED_NOW_MS }),
    ).rejects.toMatchObject({ status: 403, code: 'SOD_INITIATOR_MISSING' });
  });
});
