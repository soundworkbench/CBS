import { describe, expect, it, vi } from 'vitest';
import * as planningService from '../src/server/planning-service';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  CBB_TRL_SCORE_ACTION_NAMES,
  CBB_TRL_SCORE_COLLECTION_NAMES,
  CBB_TRL_SCORE_INDEX_NAMES,
  CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
  assertProjectTrlReadyForNpi,
  buildCbbTrlScoreDdlStatements,
  calculateBomReuseScore,
  createCbbTrlScoreActions,
  createTechTrlAssessment,
  deleteTechTrlAssessment,
  ensureCbbTrlScoreTables,
  getProjectTrlBottleneck,
  listBomReuseSnapshots,
  registerCbbTrlScoreCollections,
  saveBomReuseSnapshot,
  updateTechTrlAssessment,
  type CbbTrlScoreActor,
} from '../src/server/cbb-trl-score/index';

interface InMemoryTable {
  rows: Record<string, any>[];
  nextId: number;
  findAllSpy: ReturnType<typeof vi.fn>;
}

function matchesWhere(row: Record<string, any>, where: Record<string, any> | undefined): boolean {
  if (!where) return true;
  for (const [key, expected] of Object.entries(where)) {
    if (Array.isArray(expected)) {
      if (!expected.includes(row[key])) return false;
    } else if (row[key] !== expected) {
      return false;
    }
  }
  return true;
}

function createMockDb(
  seed: Record<string, Record<string, any>[]> = {},
  options: {
    dialect?: 'postgres' | 'sqlite';
    disableTransaction?: boolean;
    throwOnRoleLookup?: boolean;
    onBeforeUpdateFindOne?: () => Promise<void>;
  } = {},
) {
  const dialect = options.dialect ?? 'sqlite';
  const tables = new Map<string, InMemoryTable>();
  const registered = new Set<string>();
  const queries: string[] = [];

  const ensureTable = (name: string) => {
    if (!tables.has(name)) {
      const initial = (seed[name] ?? []).map((r, i) => ({ id: r.id ?? i + 1, ...r }));
      const maxId = initial.reduce((m, r) => Math.max(m, Number(r.id ?? 0)), 0);
      tables.set(name, { rows: initial, nextId: maxId + 1, findAllSpy: vi.fn() });
    }
    return tables.get(name)!;
  };

  for (const name of Object.keys(seed)) {
    ensureTable(name);
    registered.add(name);
  }

  const wrapRow = (row: Record<string, any>) => ({
    ...row,
    toJSON: () => ({ ...row }),
  });

  const makeModel = (name: string) => {
    const tbl = ensureTable(name);
    return {
      findAll: async (opts?: { where?: Record<string, any> }) => {
        if (options.throwOnRoleLookup && (name === 'rolesUsers' || name === 'users')) {
          throw new Error('DB_ROLE_LOOKUP_FAILED');
        }
        tbl.findAllSpy(opts);
        return tbl.rows.filter((r) => matchesWhere(r, opts?.where)).map((r) => wrapRow(r));
      },
      findOne: async (opts?: { where?: Record<string, any> }) => {
        if (options.throwOnRoleLookup && (name === 'rolesUsers' || name === 'users')) {
          throw new Error('DB_ROLE_LOOKUP_FAILED');
        }
        const found = tbl.rows.find((r) => matchesWhere(r, opts?.where));
        const snapshot = found ? wrapRow({ ...found }) : null;
        if (name === 'rd_tech_trl_assessments' && opts?.where?.id && options.onBeforeUpdateFindOne) {
          await options.onBeforeUpdateFindOne();
        }
        return snapshot;
      },
      create: async (payload: Record<string, any>) => {
        const record = { id: tbl.nextId++, ...payload };
        tbl.rows.push(record);
        return wrapRow(record);
      },
      update: async (patch: Record<string, any>, opts?: { where?: Record<string, any> }) => {
        let count = 0;
        for (const r of tbl.rows) {
          if (matchesWhere(r, opts?.where)) {
            Object.assign(r, patch);
            count += 1;
          }
        }
        return [count];
      },
      destroy: async (opts?: { where?: Record<string, any> }) => {
        const before = tbl.rows.length;
        tbl.rows = tbl.rows.filter((r) => !matchesWhere(r, opts?.where));
        return before - tbl.rows.length;
      },
    };
  };

  const sequelize: any = {
    getDialect: () => dialect,
    query: async (sql: string) => {
      queries.push(sql);
      return [[], {}];
    },
  };
  if (!options.disableTransaction) {
    sequelize.transaction = async <T>(cb: (tx: unknown) => Promise<T>) => cb({ id: 'mock-tx' });
  }

  const db: any = {
    sequelize,
    collection: (def: { name: string }) => {
      registered.add(def.name);
      ensureTable(def.name);
    },
    getCollection: (name: string) => {
      if (!registered.has(name) && !tables.has(name)) return undefined;
      return { name, model: makeModel(name) };
    },
    getRepository: (name: string) => {
      if (!registered.has(name) && !tables.has(name)) return undefined;
      const tbl = ensureTable(name);
      return {
        find: async (opts?: { filter?: Record<string, any> }) => {
          if (options.throwOnRoleLookup && (name === 'rolesUsers' || name === 'users')) {
            throw new Error('DB_ROLE_LOOKUP_FAILED');
          }
          return tbl.rows.filter((r) => matchesWhere(r, opts?.filter)).map((r) => wrapRow(r));
        },
        findOne: async (opts?: { filterByTk?: string | number }) => {
          if (options.throwOnRoleLookup && (name === 'rolesUsers' || name === 'users')) {
            throw new Error('DB_ROLE_LOOKUP_FAILED');
          }
          const found = tbl.rows.find((r) => String(r.id) === String(opts?.filterByTk));
          return found ? wrapRow(found) : null;
        },
      };
    },
    _tables: tables,
    _queries: queries,
  };

  registerCbbTrlScoreCollections(db);
  return db;
}

function createActionCtx(opts: {
  db?: any;
  user?: Record<string, any> | null;
  currentRole?: string;
  headers?: Record<string, string>;
  query?: Record<string, any>;
  body?: Record<string, any>;
}) {
  return {
    db: opts.db,
    state: { currentUser: opts.user ?? undefined, currentRole: opts.currentRole },
    headers: opts.headers ?? {},
    request: {
      method: opts.body ? 'POST' : 'GET',
      headers: opts.headers ?? {},
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    action: { params: { ...(opts.query ?? {}), values: opts.body } },
    status: 200,
    body: undefined as any,
    withoutDataWrapping: false,
  } as any;
}

const ADMIN_ACTOR: CbbTrlScoreActor = {
  userId: '77',
  numericUserId: 77,
  name: '研发架构师',
  roles: ['rd_builder'],
  rolesVerifiedFromDb: true,
};

describe('P2-1 & DDL — Collections, Literal Alias & Idempotent DDL', () => {
  it('exports RESTRICTED_REST_COLLECTION_NAMES alias, <= 60B index names, and idempotent PG DDL', async () => {
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_tech_trl_assessments',
      'rd_bom_reuse_snapshots',
    ]);
    expect(CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES).toEqual(
      RESTRICTED_REST_COLLECTION_NAMES,
    );
    expect(CBB_TRL_SCORE_COLLECTION_NAMES).toEqual(RESTRICTED_REST_COLLECTION_NAMES);
    for (const idx of CBB_TRL_SCORE_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
    }
    expect(CBB_TRL_SCORE_ACTION_NAMES.length).toBe(9);

    const pgDb = createMockDb({}, { dialect: 'postgres' });
    const res = await ensureCbbTrlScoreTables(pgDb);
    expect(res.executed).toBe(buildCbbTrlScoreDdlStatements().length);
    expect(pgDb._queries.every((q: string) => q.includes('IF NOT EXISTS'))).toBe(true);

    const sqliteDb = createMockDb({}, { dialect: 'sqlite' });
    expect((await ensureCbbTrlScoreTables(sqliteDb)).executed).toBe(0);
  });
});

describe('P1-1 & P1-6 — Strictly DB-Only Fail-Closed RBAC & Zero-PII Canonical Roles', () => {
  it('enforces 401 anon/guest, 403 member/rd_member/root/missing-DB/DB-error, and 201 authorized roles with role-only audit names', async () => {
    const db = createMockDb({
      rolesUsers: [
        { userId: 10, roleName: 'member' },
        { userId: 11, roleName: 'rd_member' },
        { userId: 12, roleName: 'root' },
        { userId: 21, roleName: 'rd_builder' },
        { user_id: '22', role_name: 'admin' },
        { userId: 23, roleName: 'pmo' },
        { userId: 24, roleName: 'plm_admin' },
      ],
    });
    const actions = createCbbTrlScoreActions({ db });

    // Anonymous & guest => 401
    const anonCtx = createActionCtx({ db, user: null });
    await actions.techTrlList(anonCtx, async () => {});
    expect(anonCtx.status).toBe(401);

    const guestCtx = createActionCtx({ db, user: { id: 'guest', isGuest: true } });
    await actions.techTrlList(guestCtx, async () => {});
    expect(guestCtx.status).toBe(401);

    // Ordinary member & rd_member CAN read (200)
    const memberRead = createActionCtx({ db, user: { id: 11, nickname: '任意展示名' } });
    await actions.techTrlList(memberRead, async () => {});
    expect(memberRead.status).toBe(200);

    // member, rd_member, and root CANNOT write (403) even with forged X-Role / currentRole / user.roles
    for (const uid of [10, 11, 12]) {
      const writeCtx = createActionCtx({
        db,
        user: { id: uid, nickname: '伪造提权', roles: ['admin'] },
        currentRole: 'admin',
        headers: { 'X-Role': 'admin' },
        body: {
          techCode: `TECH-DENY-${uid}`,
          techName: '禁止写入测试',
          techDomain: 'safety',
          currentTrl: 4,
        },
      });
      await actions.techTrlCreate(writeCtx, async () => {});
      expect(writeCtx.status).toBe(403);
    }

    // DB role sources completely absent -> session roles MUST NOT allow write (403 fail-closed!)
    const noRoleDb = createMockDb({});
    const noRoleActions = createCbbTrlScoreActions({ db: noRoleDb });
    const noRoleCtx = createActionCtx({
      db: noRoleDb,
      user: { id: 99, nickname: '会话伪造管理员', roles: ['admin', 'rd_builder'] },
      currentRole: 'admin',
      headers: { 'X-Role': 'admin' },
      body: { techCode: 'TECH-NOROLE', techName: '无库角色表', techDomain: 'imaging', currentTrl: 4 },
    });
    await noRoleActions.techTrlCreate(noRoleCtx, async () => {});
    expect(noRoleCtx.status).toBe(403);

    // DB role query throws -> MUST fail closed with 403!
    const brokenRoleDb = createMockDb({ rolesUsers: [{ userId: 21, roleName: 'admin' }] }, { throwOnRoleLookup: true });
    const brokenActions = createCbbTrlScoreActions({ db: brokenRoleDb });
    const brokenCtx = createActionCtx({
      db: brokenRoleDb,
      user: { id: 21, roles: ['admin'] },
      body: { techCode: 'TECH-ERR', techName: '查库失败', techDomain: 'imaging', currentTrl: 4 },
    });
    await brokenActions.techTrlCreate(brokenCtx, async () => {});
    expect(brokenCtx.status).toBe(403);

    // Each authorized role succeeds (201) & derives audit name strictly from canonical DB role (ZERO nickname/username!)
    const expectedTitles: Array<[number | string, string]> = [
      [21, '研发架构师'],
      ['22', '研发系统管理员'],
      [23, 'PMO管理员'],
      [24, 'PLM管理员'],
    ];
    for (const [uid, expectedTitle] of expectedTitles) {
      const okCtx = createActionCtx({
        db,
        user: { id: uid, nickname: '虚构实名昵称', username: 'fake_realname_01', email: 'tester@example.org' },
        body: {
          techCode: `TECH-OK-${uid}`,
          techName: `授权角色写入 ${uid}`,
          techDomain: 'signal_processing',
          currentTrl: 4,
          ownerName: '算法负责人',
        },
      });
      await actions.techTrlCreate(okCtx, async () => {});
      expect(okCtx.status).toBe(201);
      expect(okCtx.body.data.updatedByName).toBe(expectedTitle);
      expect(okCtx.body.data.evaluatedByName).toBe(expectedTitle);
      expect(okCtx.body.data.updatedByUserId).toBe(Number(uid));
      expect(okCtx.body.data.updatedByName).not.toContain('虚构实名昵称');
      expect(okCtx.body.data.updatedByName).not.toContain('fake_realname_01');
    }

    // Free-text personal ownerName rejected with 400 INVALID_OWNER_ROLE
    const badOwnerCtx = createActionCtx({
      db,
      user: { id: 21, nickname: '虚构实名' },
      body: {
        techCode: 'TECH-BAD-OWNER',
        techName: '自由文本负责人拦截',
        techDomain: 'imaging',
        currentTrl: 4,
        ownerName: '某工程师个人姓名',
      },
    });
    await actions.techTrlCreate(badOwnerCtx, async () => {});
    expect(badOwnerCtx.status).toBe(400);
    expect(badOwnerCtx.body.code).toBe('INVALID_OWNER_ROLE');

    // Snapshot action also enforces strict RBAC (rd_member 403) & canonical DB role actor_name (zero nickname/username)
    const snapDeny = createActionCtx({
      db,
      user: { id: 11, nickname: '实名昵称', roles: ['admin'] },
      headers: { 'X-Role': 'admin' },
      body: { productSapCode: 'FERT-SNAP' },
    });
    await actions.bomReuseSnapshotSave(snapDeny, async () => {});
    expect(snapDeny.status).toBe(403);

    const snapOk = createActionCtx({
      db,
      user: { id: 23, nickname: '虚构实名昵称', username: 'fake_user_23' },
      body: { productSapCode: 'FERT-MISSING-MASTER' },
    });
    await actions.bomReuseSnapshotSave(snapOk, async () => {});
    expect(snapOk.status).toBe(201);
    expect(snapOk.body.data.snapshot.actorName).toBe('PMO管理员');
    expect(snapOk.body.data.snapshot.evaluatedByName).toBe('PMO管理员');
    expect(snapOk.body.data.snapshot.actorUserId).toBe(23);
    expect(snapOk.body.data.snapshot.auditStatus).toBe('source_unavailable');
    expect(snapOk.body.data.snapshot.gatePassRecommended).toBe(false);
  });
});

describe('P1-2 — TRL Atomic CAS Concurrency & Transaction Fail-Closed', () => {
  it('rejects writes with 503 when DB transaction is unavailable', async () => {
    const dbNoTx = createMockDb({}, { disableTransaction: true });
    await expect(
      createTechTrlAssessment(
        dbNoTx,
        { techCode: 'TECH-NOTX', techName: '无事务写拒绝', techDomain: 'data_processing', currentTrl: 4 },
        ADMIN_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 503, code: 'TRANSACTION_UNAVAILABLE' });

    await expect(
      saveBomReuseSnapshot(dbNoTx, { productSapCode: '7211001' }, ADMIN_ACTOR),
    ).rejects.toMatchObject({ status: 503, code: 'TRANSACTION_UNAVAILABLE' });
  });

  it('guarantees one winner and one 409 CONFLICT on parallel updates reading the same lock_version, and verifies delete row count', async () => {
    // Synchronize two parallel updates so BOTH read lock_version=1 before either writes
    let arrived = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    let armed = false;

    const db = createMockDb(
      {
        rd_tech_trl_assessments: [
          {
            id: 1,
            tech_code: 'TECH-CAS-01',
            tech_name: '并发测试技术',
            tech_domain: 'signal_processing',
            current_trl: 4,
            target_trl_for_npi: 6,
            evidence_summary: '实验室样机测试报告 TR-001 已完成归档',
            linked_project_codes_json: ['PRJ-CAS'],
            risk_flag: 'blocked_low_trl',
            owner_name: '预研负责人',
            assessed_at: '2026-12-10T08:00:00.000Z',
            lock_version: 1,
            updated_by_name: '研发架构师',
            updated_by_user_id: 77,
            created_at: '2026-12-10T08:00:00.000Z',
            updated_at: '2026-12-10T08:00:00.000Z',
          },
        ],
      },
      {
        onBeforeUpdateFindOne: async () => {
          if (!armed) return;
          arrived += 1;
          if (arrived === 2) {
            armed = false;
            releaseBarrier();
          } else {
            await barrier;
          }
        },
      },
    );

    armed = true;
    const [r1, r2] = await Promise.allSettled([
      updateTechTrlAssessment(
        db,
        { id: 1, currentTrl: 5, expectedLockVersion: 1, evidenceSummary: '更新分支 A 模拟工况验证报告' },
        ADMIN_ACTOR,
      ),
      updateTechTrlAssessment(
        db,
        { id: 1, currentTrl: 5, expectedLockVersion: 1, evidenceSummary: '更新分支 B 模拟工况验证报告' },
        ADMIN_ACTOR,
      ),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((fulfilled[0] as PromiseFulfilledResult<any>).value.lockVersion).toBe(2);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
      code: 'LOCK_VERSION_CONFLICT',
    });
    expect(db._tables.get('rd_tech_trl_assessments').rows[0].lock_version).toBe(2);

    // Delete succeeds once, then fails 404 when record is gone
    const deleted = await deleteTechTrlAssessment(db, 1);
    expect(deleted.deleted).toBe(true);
    await expect(deleteTechTrlAssessment(db, 1)).rejects.toMatchObject({ status: 404 });

    // Explicit zero-row affected guard on update & delete (never fabricate success on 0 rows!)
    const zeroRowDb = createMockDb({
      rd_tech_trl_assessments: [
        {
          id: 9,
          tech_code: 'TECH-ZERO-09',
          tech_name: '零影响行保护',
          tech_domain: 'data_processing',
          current_trl: 4,
          target_trl_for_npi: 6,
          evidence_summary: '测试报告',
          linked_project_codes_json: [],
          risk_flag: 'blocked_low_trl',
          owner_name: '预研负责人',
          assessed_at: '2026-12-10T08:00:00.000Z',
          lock_version: 1,
          updated_by_name: '研发架构师',
          updated_by_user_id: 77,
          created_at: '2026-12-10T08:00:00.000Z',
          updated_at: '2026-12-10T08:00:00.000Z',
        },
      ],
    });
    const origGetCol = zeroRowDb.getCollection;
    zeroRowDb.getCollection = (name: string) => {
      const col = origGetCol(name);
      if (col && name === 'rd_tech_trl_assessments') {
        col.model.update = async () => [0];
        col.model.destroy = async () => 0;
      }
      return col;
    };
    await expect(
      updateTechTrlAssessment(zeroRowDb, { id: 9, currentTrl: 5, expectedLockVersion: 1 }, ADMIN_ACTOR),
    ).rejects.toMatchObject({ status: 409, code: 'LOCK_VERSION_CONFLICT' });
    await expect(deleteTechTrlAssessment(zeroRowDb, 9)).rejects.toMatchObject({
      status: 409,
      code: 'LOCK_VERSION_CONFLICT',
    });
  });
});

describe('P1-3 — TRL Hard Baseline (>=6), Transition Evidence & Mandatory PDCP Assertion', () => {
  it('blocks lowering targetTrl to 3, blocks empty-evidence jumps (3->9 / >=6), and enforces assertProjectTrlReadyForNpi', async () => {
    const db = createMockDb({
      rd_projects: [{ id: 88, work_item_id: 'PRJ-PDCP-01', name: 'PDCP 样机项目' }],
    });

    // Empty evidence at TRL >= 6 rejected
    await expect(
      createTechTrlAssessment(
        db,
        { techCode: 'TECH-NOEV', techName: '无证据高TRL', techDomain: 'imaging', currentTrl: 6 },
        ADMIN_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TRL_EVIDENCE_REQUIRED' });

    // Create TRL 3 tech with target lowered to 3 -> STILL NPI-blocked by hard baseline 6!
    const lowTech = await createTechTrlAssessment(
      db,
      {
        techCode: 'TECH-LOW-03',
        techName: '低成熟度信号算法',
        techDomain: 'signal_processing',
        currentTrl: 3,
        targetTrlForNpi: 3,
        linkedProjectCodes: ['PRJ-PDCP-01'],
        ownerName: '算法负责人',
      },
      ADMIN_ACTOR,
    );
    expect(lowTech.effectiveNpiMinTrl).toBe(6);
    expect(lowTech.npiBlocked).toBe(true);

    // Empty-evidence multi-level jump TRL 3 -> 9 MUST be rejected
    await expect(
      updateTechTrlAssessment(
        db,
        { id: lowTech.id, currentTrl: 9, expectedLockVersion: 1 },
        ADMIN_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TRL_TRANSITION_EVIDENCE_REQUIRED' });

    // Bottleneck & mandatory PDCP assertion MUST block even though targetTrlForNpi was lowered to 3!
    const bn = await getProjectTrlBottleneck(db, 88);
    expect(bn.npiBlocked).toBe(true);
    expect(bn.overallStatus).toBe('blocked_low_trl');
    expect(bn.effectiveNpiBaseline).toBe(6);

    await expect(assertProjectTrlReadyForNpi(db, 88)).rejects.toMatchObject({
      status: 409,
      code: 'TRL_NPI_ADMISSION_BLOCKED',
    });

    // Unlinked project fails closed in PDCP assertion
    await expect(assertProjectTrlReadyForNpi(db, 'PRJ-NO-LINK')).rejects.toMatchObject({
      status: 409,
      code: 'TRL_REQUIRED_LINK_MISSING',
    });

    // Legal upgrade with structured evidence & reportRef unblocks PDCP assertion
    const upgraded = await updateTechTrlAssessment(
      db,
      {
        id: lowTech.id,
        currentTrl: 6,
        expectedLockVersion: 1,
        reportRef: 'RPT-EVT-2026-088',
        evidenceSummary: '完成工程样机在工业模拟工况下全项核验并通过评审',
      },
      ADMIN_ACTOR,
    );
    expect(upgraded.npiBlocked).toBe(false);
    expect(upgraded.riskFlag).toBe('ready_for_npi');

    const passed = await assertProjectTrlReadyForNpi(db, 88);
    expect(passed.npiBlocked).toBe(false);
    expect(passed.minTrl).toBe(6);

    // P1-3: Clearing evidence on an already TRL >= 6 record (same level update) MUST be rejected with 400!
    await expect(
      updateTechTrlAssessment(
        db,
        { id: lowTech.id, evidenceSummary: '', expectedLockVersion: 2 },
        ADMIN_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TRL_EVIDENCE_REQUIRED' });

    // P1-3: Pre-existing legacy TRL >= 6 DB record with empty evidence MUST be blocked by assertProjectTrlReadyForNpi!
    db._tables.get('rd_tech_trl_assessments').rows.push({
      id: 99,
      tech_code: 'TECH-LEGACY-NOEV',
      tech_name: '存量缺证据高TRL技术',
      tech_domain: 'data_processing',
      current_trl: 7,
      target_trl_for_npi: 6,
      evidence_summary: '',
      linked_project_codes_json: ['PRJ-LEGACY-01'],
      risk_flag: 'ready_for_npi',
      owner_name: '传感前端负责人',
      assessed_at: '2026-12-10T08:00:00.000Z',
      lock_version: 1,
      updated_by_name: '研发架构师',
      updated_by_user_id: 77,
      created_at: '2026-12-10T08:00:00.000Z',
      updated_at: '2026-12-10T08:00:00.000Z',
    });
    const legacyBn = await getProjectTrlBottleneck(db, 'PRJ-LEGACY-01');
    expect(legacyBn.npiBlocked).toBe(true);
    expect(legacyBn.technologies[0].hasValidEvidence).toBe(false);
    await expect(assertProjectTrlReadyForNpi(db, 'PRJ-LEGACY-01')).rejects.toMatchObject({
      status: 409,
      code: 'TRL_NPI_ADMISSION_BLOCKED',
      details: expect.objectContaining({ missingEvidenceTechCodes: ['TECH-LEGACY-NOEV'] }),
    });
  });
});

describe('P1-4, P1-5 & P2-2 — Unified SAP Scope, Planning CBB, Truncation Refusal & Strict Variant Selection', () => {
  it('excludes alternate BOMs, local seed rows, and missing-master prefixes from reverse reuse, and integrates Planning CBB shelf evidence', async () => {
    const db = createMockDb({
      rd_plm_bom_headers: [
        { bom_key: 'FERTA|1000|01', material: 'FERTA', plant: '1000', bom_no: '01', base_qty: 1, data_source: 'sap_live' },
        { bom_key: 'FERTB|1000|01', material: 'FERTB', plant: '1000', bom_no: '01', base_qty: 1, data_source: 'sap_live' },
        { bom_key: 'FERTB|1000|02', material: 'FERTB', plant: '1000', bom_no: '02', base_qty: 1, data_source: 'sap_live' },
        { bom_key: 'FERTC|1000|01', material: 'FERTC', plant: '1000', bom_no: '01', base_qty: 1, data_source: 'sap_live' },
      ],
      rd_plm_parts: [
        { sap_code: 'FERTA', name: '整机 A', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'FERTB', name: '整机 B', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'FERTC', name: '整机 C (FERT)', product_type: 'FERT', data_source: 'sap_live' },
        // Note: FERTGHOST intentionally missing from rd_plm_parts master!
        { sap_code: 'PART-ALT', name: '仅在B备选版出现的物料', product_type: 'ROH', reuse_grade: '专用件', data_source: 'sap_live' },
        { sap_code: 'PART-LOCAL', name: '仅在本地seed行出现的物料', product_type: 'ROH', reuse_grade: '专用件', data_source: 'sap_live' },
        { sap_code: 'PART-NOMASTER', name: '仅在无主档FERT前缀父件出现的物料', product_type: 'ROH', reuse_grade: '专用件', data_source: 'sap_live' },
        { sap_code: 'PART-REAL-SHARED', name: '真实跨FERT正本共用件', product_type: 'ROH', reuse_grade: '专用件', data_source: 'sap_live' },
        { sap_code: 'PART-PLAN-CBB', name: '规划中心已关联未认领CBB件', product_type: 'HALB', reuse_grade: '专用件', data_source: 'sap_live' },
        { sap_code: 'PART-CLAIMED', name: '仅认领审计打标CBB件', product_type: 'HALB', reuse_grade: '专用件', data_source: 'sap_live' },
      ],
      rd_plm_cbb_tag_audits: [
        { id: 1, sap_code: 'PART-CLAIMED', new_reuse_grade: 'CBB 复用', created_at: '2026-12-10T08:00:00.000Z' },
      ],
      rd_plm_bom_rows: [
        // FERTA controlled BOM has all 6 test parts
        { id: 1, parent_material: 'FERTA', child_material: 'PART-ALT', bom_key: 'FERTA|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 2, parent_material: 'FERTA', child_material: 'PART-LOCAL', bom_key: 'FERTA|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 3, parent_material: 'FERTA', child_material: 'PART-NOMASTER', bom_key: 'FERTA|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 4, parent_material: 'FERTA', child_material: 'PART-REAL-SHARED', bom_key: 'FERTA|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 5, parent_material: 'FERTA', child_material: 'PART-PLAN-CBB', bom_key: 'FERTA|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 6, parent_material: 'FERTA', child_material: 'PART-CLAIMED', bom_key: 'FERTA|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        // FERTB selected BOM (01) does NOT have PART-ALT; only alternate BOM (02) has PART-ALT!
        { id: 10, parent_material: 'FERTB', child_material: 'OTHER-X', bom_key: 'FERTB|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 11, parent_material: 'FERTB', child_material: 'PART-ALT', bom_key: 'FERTB|1000|02', plant: '1000', qty: 1, data_source: 'sap_live' },
        // Local non-SAP seed row under FERTB referencing PART-LOCAL (MUST BE IGNORED!)
        { id: 12, parent_material: 'FERTB', child_material: 'PART-LOCAL', bom_key: 'FERTB|1000|01', plant: '1000', qty: 1, data_source: 'seed' },
        // Missing-master FERTGHOST referencing PART-NOMASTER (MUST NOT be guessed as FERT!)
        { id: 13, parent_material: 'FERTGHOST', child_material: 'PART-NOMASTER', qty: 1, data_source: 'sap_live' },
        // FERTC (FERT) controlled BOM sharing PART-REAL-SHARED -> genuine cross-product reuse!
        { id: 14, parent_material: 'FERTC', child_material: 'PART-REAL-SHARED', bom_key: 'FERTC|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
      ],
    });

    // Pass existing Planning Center bundle format (same CBB-SAP-<sapCode> schema as cbb-shelf-service)
    const res = await calculateBomReuseScore(db, {
      productSapCode: 'FERTA',
      planningBundle: {
        cbbs: [{ id: 'CBB-SAP-PART-PLAN-CBB', name: '规划中心信号模组', status: '现有' }],
      } as any,
    });
    const byCode = new Map(res.parts.map((p) => [p.sapCode, p]));

    // 1. Alternate BOM counterexample squashed
    expect(byCode.get('PART-ALT')!.crossProductCount).toBe(1);
    expect(byCode.get('PART-ALT')!.isDeFactoReused).toBe(false);
    expect(byCode.get('PART-ALT')!.isNewCustom).toBe(true);

    // 2. Local seed row excluded
    expect(byCode.get('PART-LOCAL')!.crossProductCount).toBe(1);
    expect(byCode.get('PART-LOCAL')!.isNewCustom).toBe(true);

    // 3. Missing master FERT prefix NOT guessed as finished product
    expect(byCode.get('PART-NOMASTER')!.crossProductCount).toBe(1);
    expect(byCode.get('PART-NOMASTER')!.isNewCustom).toBe(true);

    // 4. Genuine controlled SAP cross-product reuse (FERT + FERT) counted
    expect(byCode.get('PART-REAL-SHARED')!.crossProductCount).toBe(2);
    expect(byCode.get('PART-REAL-SHARED')!.isDeFactoReused).toBe(true);

    // 5. Unclaimed Planning CBB from getPlanningBundle source counted with distinct semantics
    expect(byCode.get('PART-PLAN-CBB')!.inPlanningCatalog).toBe(true);
    expect(byCode.get('PART-PLAN-CBB')!.planningCbbId).toBe('CBB-SAP-PART-PLAN-CBB');
    expect(byCode.get('PART-PLAN-CBB')!.isCbbClaimed).toBe(false);
    expect(byCode.get('PART-PLAN-CBB')!.isCbbOrReused).toBe(true);

    // 6. Claim audit (rd_plm_cbb_tag_audits) counted separately from planning catalog link
    expect(byCode.get('PART-CLAIMED')!.isCbbClaimed).toBe(true);
    expect(byCode.get('PART-CLAIMED')!.inPlanningCatalog).toBe(false);
    expect(byCode.get('PART-CLAIMED')!.isCbbOrReused).toBe(true);
    expect(res.summary.planningCbbPartCount).toBe(1);

    // Total: 3 CBB/reused out of 6 = 50% => C_needs_review, gatePassRecommended = false
    expect(res.summary.cbbReuseRatePct).toBe(50);
    expect(res.summary.reuseGrade).toBe('C_needs_review');
    expect(res.summary.gatePassRecommended).toBe(false);
    expect(res.summary.isFinishedProduct).toBe(true);
    expect(res.summary.resolvedBomKey).toBe('FERTA|1000|01');
    expect(res.summary.resolvedPlant).toBe('1000');
  });

  it.each([true, false])('marks missing local BOMs incomplete even with headerless fallback (headers=%s)', async (headers) => {
    const db = createMockDb({
      rd_plm_bom_headers: headers ? [
        { material: 'F', plant: '1101', bom_key: 'F1', data_source: 'sap_live' },
        { material: 'J', plant: '1102', bom_key: 'J2', data_source: 'sap_live' },
      ] : [],
      rd_plm_bom_rows: [
        { parent_material: 'F', child_material: 'J', plant: '1101', bom_key: 'F1', data_source: 'sap_live', qty: 2 },
        { parent_material: 'J', child_material: 'S', plant: '1102', bom_key: 'J2', data_source: 'sap_live', qty: 17 },
        { parent_material: 'OTHER', child_material: 'J', plant: '1102', data_source: 'sap_live' },
      ],
      rd_plm_parts: [
        { sap_code: 'F', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'OTHER', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'J', product_type: 'HALB', reuse_grade: '优选标准件', data_source: 'sap_live' },
      ],
    });
    const score = await calculateBomReuseScore(db, { productSapCode: 'F', plant: '1101' });
    expect(score.parts).toMatchObject([{ sapCode: 'J', isAssembly: false, totalQtyPerUnit: 2, crossProductCount: 1 }]);
    expect(score.summary).toMatchObject({
      resolvedPlant: '1101', auditStatus: 'source_unavailable', gatePassRecommended: false,
      reviewRecommendation: expect.stringContaining('缺少'), depthTruncated: false,
    });
    const { snapshot } = await saveBomReuseSnapshot(db, { productSapCode: 'F' }, ADMIN_ACTOR);
    expect(snapshot).toMatchObject({ totalUniqueParts: 1, gatePassRecommended: false, auditStatus: 'source_unavailable' });
  });

  it('forbids passing recommendation on truncated preview/snapshot, propagates root plant downstream, and returns 404 on invalid bomKey/plant', async () => {
    // 2-level BOM counterexample from REVIEW.md P1-5 + multi-plant downstream propagation (P2-2)
    const db = createMockDb({
      rd_plm_bom_headers: [
        { bom_key: 'FERTT|2000|01', material: 'FERTT', plant: '2000', bom_no: '01', base_qty: 1, data_source: 'sap_live' },
        { bom_key: 'SUB-1|1000|01', material: 'SUB-1', plant: '1000', bom_no: '01', base_qty: 1, data_source: 'sap_live' },
        { bom_key: 'SUB-1|2000|01', material: 'SUB-1', plant: '2000', bom_no: '01', base_qty: 1, data_source: 'sap_live' },
      ],
      rd_plm_parts: [
        { sap_code: 'FERTT', name: '双层截断反例整机', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'SUB-1', name: '优选子装配', product_type: 'HALB', reuse_grade: '优选标准件', data_source: 'sap_live' },
        { sap_code: 'CHILD-P2000', name: '2000工厂专用子件', product_type: 'ROH', reuse_grade: '专用件', data_source: 'sap_live' },
        { sap_code: 'CHILD-P1000', name: '1000工厂优选子件', product_type: 'ROH', reuse_grade: '优选标准件', data_source: 'sap_live' },
      ],
      rd_plm_bom_rows: [
        { id: 1, parent_material: 'FERTT', child_material: 'SUB-1', bom_key: 'FERTT|2000|01', plant: '2000', qty: 1, data_source: 'sap_live' },
        { id: 2, parent_material: 'SUB-1', child_material: 'CHILD-P1000', bom_key: 'SUB-1|1000|01', plant: '1000', qty: 1, data_source: 'sap_live' },
        { id: 3, parent_material: 'SUB-1', child_material: 'CHILD-P2000', bom_key: 'SUB-1|2000|01', plant: '2000', qty: 1, data_source: 'sap_live' },
      ],
    });

    // P2-2: Invalid bomKey / plant strictly 404 (no silent fallback)
    await expect(
      calculateBomReuseScore(db, { productSapCode: 'FERTT', bomKey: 'NON-EXISTENT-KEY' }),
    ).rejects.toMatchObject({ status: 404, code: 'BOM_VARIANT_NOT_FOUND' });

    await expect(
      calculateBomReuseScore(db, { productSapCode: 'FERTT', plant: '9999' }),
    ).rejects.toMatchObject({ status: 404, code: 'BOM_PLANT_NOT_FOUND' });

    // P2-2: Root BOM is in plant 2000 -> downstream SUB-1 MUST pick plant 2000 (CHILD-P2000, NOT CHILD-P1000)!
    const full = await calculateBomReuseScore(db, { productSapCode: 'FERTT' });
    expect(full.summary.resolvedPlant).toBe('2000');
    expect(full.summary.resolvedBomKey).toBe('FERTT|2000|01');
    expect(full.parts.map((p) => p.sapCode).sort()).toEqual(['CHILD-P2000', 'SUB-1']);
    expect(full.summary.compositeReuseRatePct).toBe(50);
    expect(full.summary.reuseGrade).toBe('C_needs_review');
    expect(full.summary.gatePassRecommended).toBe(false);

    // P1-5: Preview with maxDepth=1 is truncated -> MUST force gatePassRecommended=false even though visible part is 100% preferred!
    const preview = await calculateBomReuseScore(db, { productSapCode: 'FERTT', maxDepth: 1 });
    expect(preview.summary.depthTruncated).toBe(true);
    expect(preview.summary.auditStatus).toBe('truncated');
    expect(preview.summary.gatePassRecommended).toBe(false);

    // P1-5: Formal snapshot ignores reduced client maxDepth=1 and evaluates full server depth -> C, gatePassRecommended=false!
    const snapRes = await saveBomReuseSnapshot(
      db,
      { productSapCode: 'FERTT', maxDepth: 1 },
      ADMIN_ACTOR,
    );
    expect(snapRes.snapshot.totalUniqueParts).toBe(2);
    expect(snapRes.snapshot.reuseGrade).toBe('C_needs_review');
    expect(snapRes.snapshot.gatePassRecommended).toBe(false);
    expect(snapRes.snapshot.resolvedPlant).toBe('2000');
    expect(snapRes.snapshot.actorName).toBe('研发架构师');
    expect(snapRes.snapshot.actorUserId).toBe(77);

    const listed = await listBomReuseSnapshots(db, { productSapCode: 'FERTT' });
    expect(listed.total).toBe(1);
    expect(listed.items[0].auditStatus).toBe('complete');

    // Direct 1-hop self-loop AND indirect 2-hop cycle MUST both yield auditStatus='cyclic', gatePassRecommended=false!
    const cycDb = createMockDb({
      rd_plm_parts: [
        { sap_code: 'FERTSELF', name: '自环整机', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'FERTCYC', name: '间接环整机', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'FERTOK', name: '正常整机', product_type: 'FERT', data_source: 'sap_live' },
        { sap_code: 'HALBSEMI', name: '结构半成品组件', product_type: 'HALB', data_source: 'sap_live' },
        { sap_code: 'PREF-1', name: '优选标准件', product_type: 'ROH', reuse_grade: '优选标准件', data_source: 'sap_live' },
        { sap_code: 'CYC-A', name: '环路件A', product_type: 'HALB', reuse_grade: 'CBB 复用', data_source: 'sap_live' },
        { sap_code: 'CYC-B', name: '环路件B', product_type: 'HALB', reuse_grade: 'CBB 复用', data_source: 'sap_live' },
      ],
      rd_plm_bom_rows: [
        // 1-hop direct self-loop + preferred part
        { id: 1, parent_material: 'FERTSELF', child_material: 'PREF-1', qty: 1, data_source: 'sap_live' },
        { id: 2, parent_material: 'FERTSELF', child_material: 'FERTSELF', qty: 1, data_source: 'sap_live' },
        // Indirect 2-hop cycle
        { id: 3, parent_material: 'FERTCYC', child_material: 'CYC-A', qty: 1, data_source: 'sap_live' },
        { id: 4, parent_material: 'CYC-A', child_material: 'CYC-B', qty: 1, data_source: 'sap_live' },
        { id: 5, parent_material: 'CYC-B', child_material: 'CYC-A', qty: 1, data_source: 'sap_live' },
        // Normal acyclic finished FERT BOM
        { id: 6, parent_material: 'FERTOK', child_material: 'PREF-1', qty: 1, data_source: 'sap_live' },
        // Semi-finished HALB with 100% preferred child (MUST NOT earn gatePassRecommended=true!)
        { id: 7, parent_material: 'HALBSEMI', child_material: 'PREF-1', qty: 1, data_source: 'sap_live' },
      ],
    });

    const selfSnap = await saveBomReuseSnapshot(cycDb, { productSapCode: 'FERTSELF' }, ADMIN_ACTOR);
    expect(selfSnap.score.summary.cycleDetected).toBe(true);
    expect(selfSnap.snapshot.cycleDetected).toBe(true);
    expect(selfSnap.snapshot.auditStatus).toBe('cyclic');
    expect(selfSnap.snapshot.gatePassRecommended).toBe(false);

    const cycSnap = await saveBomReuseSnapshot(cycDb, { productSapCode: 'FERTCYC' }, ADMIN_ACTOR);
    expect(cycSnap.score.summary.cycleDetected).toBe(true);
    expect(cycSnap.snapshot.auditStatus).toBe('cyclic');
    expect(cycSnap.snapshot.gatePassRecommended).toBe(false);

    const okSnap = await saveBomReuseSnapshot(cycDb, { productSapCode: 'FERTOK' }, ADMIN_ACTOR);
    expect(okSnap.score.summary.cycleDetected).toBe(false);
    expect(okSnap.snapshot.auditStatus).toBe('complete');
    expect(okSnap.snapshot.gatePassRecommended).toBe(true);

    // P1-4: HALB semi-finished assembly returns diagnostic preview, NEVER gatePassRecommended=true!
    const semiSnap = await saveBomReuseSnapshot(cycDb, { productSapCode: 'HALBSEMI' }, ADMIN_ACTOR);
    expect(semiSnap.score.summary.isFinishedProduct).toBe(false);
    expect(semiSnap.score.summary.preferredRatePct).toBe(100);
    expect(semiSnap.snapshot.auditStatus).toBe('non_finished_product');
    expect(semiSnap.snapshot.gatePassRecommended).toBe(false);

    // P1-1 default production path: calculateBomReuseScore reads getPlanningBundle automatically without planningBundle override
    const spy = vi.spyOn(planningService, 'getPlanningBundle').mockResolvedValueOnce({
      cbbs: [{ id: 'CBB-SAP-P-100', name: '规划中心已关联未认领物料', status: '现有' }],
    } as any);
    try {
      const planDb = createMockDb({
        rd_plm_parts: [
          { sap_code: 'FERTPLAN', name: '规划联动整机', product_type: 'FERT', data_source: 'sap_live' },
          { sap_code: 'P-100', name: '规划核心声阵', product_type: 'HALB', reuse_grade: '专用件', data_source: 'sap_live' },
        ],
        rd_plm_bom_rows: [
          { id: 1, parent_material: 'FERTPLAN', child_material: 'P-100', qty: 1, data_source: 'sap_live' },
        ],
      });
      const planRes = await calculateBomReuseScore(planDb, { productSapCode: 'FERTPLAN' });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(planRes.parts[0].inPlanningCatalog).toBe(true);
      expect(planRes.parts[0].planningCbbId).toBe('CBB-SAP-P-100');
      expect(planRes.parts[0].isCbbClaimed).toBe(false);
      expect(planRes.parts[0].isNewCustom).toBe(false);
      expect(planRes.summary.planningCbbPartCount).toBe(1);
      expect(planRes.summary.cbbReuseRatePct).toBe(100);
      expect(planRes.summary.gatePassRecommended).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});
