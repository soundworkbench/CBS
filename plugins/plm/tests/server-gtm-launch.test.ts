import { describe, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { GTM_READ_ROLES, GTM_WRITE_ROLES } from '../src/shared/gtm';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  buildGtmDdlStatements,
  ensureGtmTables,
  getGtmActions,
  GTM_ACTION_NAMES,
  GTM_COLLECTION_NAMES,
  GTM_CONSTRAINT_NAMES,
  GTM_INDEX_NAMES,
  registerGtmCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/gtm/index';
import {
  createDefaultAppealsScores as sharedDefaultAppeals,
  createDefaultReadinessChecklist as sharedDefaultChecklist,
} from '../src/shared/gtm/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

export function createMockGtmDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    failRoleLookup?: boolean;
    omitRolesTable?: boolean;
  } = {},
) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const executedSql: string[] = [];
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
        if (options.failRoleLookup && (name === 'rolesUsers' || name === 'users')) {
          throw new Error('DB role lookup failure');
        }
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (options.failRoleLookup && (name === 'rolesUsers' || name === 'users')) {
          throw new Error('DB role lookup failure');
        }
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T08:00:00.000Z');
        const row = {
          id: autoId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        const rows = getRows();
        let affected = 0;
        for (const row of rows) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      query: async (sql: string) => {
        executedSql.push(sql);
        return [[], {}];
      },
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({ txId: Date.now() }),
    },
    hasCollection: (name: string) => collections.has(name),
    collection: (def: { name: string }) => {
      const col = { name: def.name, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection: (name: string) => {
      if (name === 'rolesUsers' && options.omitRolesTable) return undefined;
      if (!collections.has(name) && name === 'rolesUsers') {
        collections.set(name, { name, model: makeModel(name) });
      }
      return collections.get(name);
    },
    getRepository: options.omitRolesTable
      ? undefined
      : (name: string) => ({
          find: async ({ filter }: { filter?: Record<string, any> } = {}) => {
            if (options.failRoleLookup) throw new Error('repo lookup failed');
            const rows = tables.get(name) ?? [];
            return rows.filter((r) => matchesWhere(r, filter));
          },
          findOne: async () => {
            if (options.failRoleLookup) throw new Error('users repo lookup failed');
            return null;
          },
        }),
    seedRole: (userId: string | number, roleName: string) => {
      if (!tables.has('rolesUsers')) tables.set('rolesUsers', []);
      tables.get('rolesUsers')!.push({ userId: String(userId), roleName });
    },
    executedSql,
    tables,
  };

  registerGtmCollections(db);
  return db;
}

function makeCtx(
  db: any,
  opts: {
    user?: Record<string, any> | null;
    body?: Record<string, any>;
    query?: Record<string, any>;
    headers?: Record<string, string>;
  } = {},
) {
  const ctx: any = {
    db,
    status: 200,
    body: undefined,
    headers: opts.headers ?? {},
    state: {
      currentUser: opts.user === undefined ? { id: 'u-builder', username: 'builder' } : opts.user,
    },
    request: {
      headers: opts.headers ?? {},
      body: opts.body ?? {},
      query: opts.query ?? {},
    },
    action: {
      params: {
        ...(opts.query ?? {}),
        values: opts.body ?? {},
      },
    },
  };
  return ctx;
}

it('aligns GTM reads with the RD menu and permits a database-verified root to create and list plans', async () => {
  expect(new Set(GTM_READ_ROLES)).toEqual(new Set(RD_SHELL_DOMAIN.requiredRoles));
  expect(new Set(GTM_WRITE_ROLES)).toEqual(new Set(['root', 'admin', 'rd_builder', 'rd_pmo', 'plm_admin']));
  const db = createMockGtmDb();
  db.seedRole('u-root', 'root');
  const actions = getGtmActions(db);
  const user = { id: 'u-root' };
  const create = makeCtx(db, { user, body: {
    plan_code: 'GTM-ROOT-01', title: '示例发布计划', product_line: '示例产品线',
    launch_tier: 'tier1_flagship', ipd_gate_anchor: 'TR4A', readiness_items_json: sharedDefaultChecklist(),
  } });
  await actions.gtmLaunchUpsert(create, async () => {});
  expect(create.status).toBe(200);
  expect(create.body.data.created_by_user_id).toBe(user.id);
  const list = makeCtx(db, { user });
  await actions.gtmLaunchList(list, async () => {});
  expect(list.status).toBe(200);
  expect(list.body.data.items).toContainEqual(expect.objectContaining({ plan_code: 'GTM-ROOT-01' }));
});

describe('GTM historical response projection', () => {
  it.each(['getCollection', 'getRepository'])('returns 503 when %s throws during role lookup', async (accessor) => {
    const db = createMockGtmDb({ omitRolesTable: true });
    db[accessor] = vi.fn(() => { throw new Error('private diagnostic'); });
    const ctx = makeCtx(db, { user: { id: 'u-builder' } });
    await getGtmActions(db).gtmSummary(ctx, async () => {});
    expect(ctx.status).toBe(503);
    expect(ctx.body.error.code).toBe('GTM_AUTH_ROLE_VERIFICATION_FAILED');
    expect(JSON.stringify(ctx.body)).not.toContain('private diagnostic');
  });

  it('projects historical launch and value proposition JSON and redacts permitted text fields', async () => {
    const db = createMockGtmDb();
    db.seedRole('u-reader', 'rd_viewer');
    const actions = getGtmActions(db);
    const contact = '联系人：测试甲乙';
    const phone = '+1 (202) 555-0100';
    const extra = { contact_name: '仅用于测试', unknown: { nested: '该字段不得输出' } };
    const launch = db.getCollection('rd_gtm_launch_plans').model;
    await launch.create({
      title: contact,
      product_line: '已脱敏产品线',
      readiness_items_json: JSON.stringify([{
        ...sharedDefaultChecklist()[0],
        ...extra,
        evidence_note: `已提交凭证，${phone}`,
      }]),
    });
    const value = db.getCollection('rd_gtm_value_propositions').model;
    const appeals = sharedDefaultAppeals();
    await value.create({
      title: '性能对比',
      appeals_scores_json: { ...appeals, ...extra, price: { ...appeals.price, ...extra, note: contact } },
      ffab_json: {
        ...extra, feature: '阵列处理', function: '定位', advantage: phone,
        benefit: '提高效率', proof_refs: [contact],
      },
      battlecard_json: {
        ...extra, competitor_brand: '品牌 A', competitor_claim: contact,
        reference_counter: '对比测试', evidence_refs: [phone],
      },
    });

    const launchCtx = makeCtx(db, { user: { id: 'u-reader' } });
    const valueCtx = makeCtx(db, { user: { id: 'u-reader' } });
    await actions.gtmLaunchList(launchCtx, async () => {});
    await actions.gtmValuePropList(valueCtx, async () => {});
    expect(launchCtx.status).toBe(200);
    expect(valueCtx.status).toBe(200);
    expect(launchCtx.body.data.items[0].readiness_items_json[0]).toMatchObject({
      title: sharedDefaultChecklist()[0].title,
      evidence_note: expect.stringContaining('已脱敏'),
    });
    const item = valueCtx.body.data.items[0];
    expect(item.appeals_scores_json.price.note).toContain('已脱敏');
    expect(item.ffab_json.proof_refs[0]).toContain('已脱敏');
    expect(item.battlecard_json.evidence_refs[0]).toContain('已脱敏');
    const output = JSON.stringify([launchCtx.body, valueCtx.body]);
    for (const raw of [contact, phone, 'contact_name', 'unknown', '仅用于测试', '该字段不得输出']) {
      expect(output).not.toContain(raw);
    }
  });
});

describe('GTM Hub Server — Collections, DDL, DB-Only RBAC, Launch Plans & Value Props', () => {
  it('registers all 4 native tables, exports RESTRICTED_REST_COLLECTION_NAMES, and enforces <= 63B PG identifiers', async () => {
    const db = createMockGtmDb({ dialect: 'postgres' });
    expect(GTM_COLLECTION_NAMES).toEqual([
      'rd_gtm_launch_plans',
      'rd_gtm_value_propositions',
      'rd_gtm_sales_kits',
      'rd_gtm_first_orders',
    ]);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(GTM_COLLECTION_NAMES);

    for (const id of [...GTM_COLLECTION_NAMES, ...GTM_INDEX_NAMES, ...GTM_CONSTRAINT_NAMES]) {
      expect(Buffer.byteLength(id, 'utf8'), `PG identifier too long: ${id}`).toBeLessThanOrEqual(63);
    }

    const ddlRes = await ensureGtmTables(db);
    expect(ddlRes.executed).toBe(buildGtmDdlStatements().length);
    expect(ddlRes.statements.every((s) => /IF NOT EXISTS/i.test(s))).toBe(true);
    expect(ddlRes.statements.join('\n')).toContain('chk_gtm_sk_internal_faq');

    const sqliteDb = createMockGtmDb({ dialect: 'sqlite' });
    const sqliteRes = await ensureGtmTables(sqliteDb);
    expect(sqliteRes.executed).toBe(0);
    expect(GTM_ACTION_NAMES.length).toBe(13);
  });

  it('enforces strict DB-only fail-closed RBAC (401 anonymous/guest, 503 DB failure, 403 read-only/unlisted, ignores spoofed X-Role)', async () => {
    const db = createMockGtmDb();
    db.seedRole('u-member', 'rd_member');
    db.seedRole('u-viewer', 'rd_viewer');
    db.seedRole('u-doc', 'doc_control');
    db.seedRole('u-builder', 'rd_builder');
    db.seedRole('u-outsider', 'external_partner');
    const actions = getGtmActions(db);

    // 1. Anonymous -> 401
    const anonCtx = makeCtx(db, { user: null });
    await actions.gtmLaunchList(anonCtx, async () => {});
    expect(anonCtx.status).toBe(401);

    // 2. Guest session with spoofed X-Role: admin -> still 401
    const guestCtx = makeCtx(db, {
      user: { id: 'guest', username: 'guest', roles: ['admin'] },
      headers: { 'x-role': 'admin' },
    });
    await actions.gtmSummary(guestCtx, async () => {});
    expect(guestCtx.status).toBe(401);

    // 3. DB role lookup throws -> 503 (never falls back to session roles or X-Role)
    const failingDb = createMockGtmDb({ failRoleLookup: true });
    const failingActions = getGtmActions(failingDb);
    const failCtx = makeCtx(failingDb, {
      user: { id: 'u-admin', username: 'admin', roles: ['admin'] },
      headers: { 'x-role': 'admin' },
    });
    await failingActions.gtmSummary(failCtx, async () => {});
    expect(failCtx.status).toBe(503);

    const secondaryLookup = vi.fn().mockResolvedValue({ roles: [{ name: 'admin' }] });
    failingDb.getRepository = vi.fn(() => ({ findOne: secondaryLookup }));
    await failingActions.gtmSummary(failCtx, async () => {});
    expect(failCtx.status).toBe(503);
    expect(failingDb.getRepository).not.toHaveBeenCalled();
    expect(secondaryLookup).not.toHaveBeenCalled();

    // 4. Missing DB roles lookup capability -> 403 fail closed
    const noRolesDb = createMockGtmDb({ omitRolesTable: true });
    const noRolesActions = getGtmActions(noRolesDb);
    const noRolesCtx = makeCtx(noRolesDb, {
      user: { id: 'u-builder', roles: ['rd_builder'] },
    });
    await noRolesActions.gtmLaunchList(noRolesCtx, async () => {});
    expect(noRolesCtx.status).toBe(403);

    // 5. rd_member / rd_viewer / doc_control can READ (200) but CANNOT WRITE (403)
    for (const uid of ['u-member', 'u-viewer', 'u-doc']) {
      const readCtx = makeCtx(db, { user: { id: uid } });
      await actions.gtmLaunchList(readCtx, async () => {});
      expect(readCtx.status).toBe(200);

      const writeCtx = makeCtx(db, {
        user: { id: uid, roles: ['admin'] },
        headers: { 'x-role': 'admin' },
        body: {
          plan_code: 'LP-DENIED',
          title: '越权测试',
          product_line: '示例光学设备',
          launch_tier: 'tier1_flagship',
          ipd_gate_anchor: 'PDCP',
          readiness_items_json: [],
        },
      });
      await actions.gtmLaunchUpsert(writeCtx, async () => {});
      expect(writeCtx.status).toBe(403);
    }

    // 6. Unlisted role -> 403 on read
    const outsiderCtx = makeCtx(db, { user: { id: 'u-outsider' } });
    await actions.gtmSummary(outsiderCtx, async () => {});
    expect(outsiderCtx.status).toBe(403);
  });

  it('auto-computes 6-domain launch readiness, blocks GA when blocking items exist, and enforces CAS 409', async () => {
    const db = createMockGtmDb();
    db.seedRole('u-pmo', 'rd_pmo');
    const actions = getGtmActions(db);
    const checklist = sharedDefaultChecklist();

    // Create launch plan with blocking items
    const createCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: {
        plan_code: 'GTM-LP-2027-01',
        title: 'GRID14 二代防护成像仪上市计划',
        product_line: '示例光学设备',
        launch_tier: 'tier1_flagship',
        target_ga_date: '2027-06-30',
        ipd_gate_anchor: 'TR4A',
        readiness_items_json: checklist,
      },
    });
    await actions.gtmLaunchUpsert(createCtx, async () => {});
    expect(createCtx.status).toBe(200);
    const created = createCtx.body.data;
    expect(created.readiness_score).toBe(8); // 1 in_progress (0.5) / 6 = 8%
    expect(created.blocking_count).toBe(4);
    expect(created.lock_version).toBe(1);
    expect(created.created_by_user_id).toBe('u-pmo');

    // Duplicate plan_code -> 409
    const dupCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: {
        plan_code: 'GTM-LP-2027-01',
        title: '重复编码计划',
        product_line: '示例光学设备',
        launch_tier: 'tier2_major',
        ipd_gate_anchor: 'CDCP',
        readiness_items_json: [],
      },
    });
    await actions.gtmLaunchUpsert(dupCtx, async () => {});
    expect(dupCtx.status).toBe(409);

    // Move draft -> active (succeeds, lock_version -> 2)
    const activeCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: { id: created.id, expected_lock_version: 1, status: 'active' },
    });
    await actions.gtmLaunchStatusUpdate(activeCtx, async () => {});
    expect(activeCtx.status).toBe(200);
    expect(activeCtx.body.data.lock_version).toBe(2);

    // Try moving active -> ready_for_ga while blocking_count > 0 -> 400
    const blockedGaCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: { id: created.id, expected_lock_version: 2, status: 'ready_for_ga' },
    });
    await actions.gtmLaunchStatusUpdate(blockedGaCtx, async () => {});
    expect(blockedGaCtx.status).toBe(400);
    expect(blockedGaCtx.body.error.code).toBe('LAUNCH_BLOCKING_ITEMS_UNRESOLVED');

    // Stale expected_lock_version (1 instead of 2) -> 409 CAS conflict
    const staleCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: {
        id: created.id,
        expected_lock_version: 1,
        plan_code: 'GTM-LP-2027-01',
        title: '并发过期更新',
        product_line: '示例光学设备',
        launch_tier: 'tier1_flagship',
        ipd_gate_anchor: 'TR5',
        readiness_items_json: checklist.map((i) => ({ ...i, status: 'ready' })),
      },
    });
    await actions.gtmLaunchUpsert(staleCtx, async () => {});
    expect(staleCtx.status).toBe(409);

    // Mark all 6 domains ready with valid lock_version = 2 -> readiness_score 100, blocking_count 0
    const allReadyCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: {
        id: created.id,
        expected_lock_version: 2,
        plan_code: 'GTM-LP-2027-01',
        title: 'GRID14 二代防护成像仪上市计划',
        product_line: '示例光学设备',
        launch_tier: 'tier1_flagship',
        ipd_gate_anchor: 'LDCP_GA',
        readiness_items_json: checklist.map((i) => ({ ...i, status: 'ready' })),
      },
    });
    await actions.gtmLaunchUpsert(allReadyCtx, async () => {});
    expect(allReadyCtx.status).toBe(200);
    expect(allReadyCtx.body.data.readiness_score).toBe(100);
    expect(allReadyCtx.body.data.blocking_count).toBe(0);
    expect(allReadyCtx.body.data.lock_version).toBe(3);

    // Now ready_for_ga succeeds!
    const gaCtx = makeCtx(db, {
      user: { id: 'u-pmo' },
      body: { id: created.id, expected_lock_version: 3, status: 'ready_for_ga' },
    });
    await actions.gtmLaunchStatusUpdate(gaCtx, async () => {});
    expect(gaCtx.status).toBe(200);
    expect(gaCtx.body.data.status).toBe('ready_for_ga');
  });

  it('validates $APPEALS 1-5 bounds, FFAB, Battlecard zero-PII, and CAS locking', async () => {
    const db = createMockGtmDb();
    db.seedRole('u-plm', 'plm_admin');
    const actions = getGtmActions(db);

    // Invalid $APPEALS score (> 5) -> 400
    const badAppeals = sharedDefaultAppeals();
    badAppeals.performance.reference = 6;
    const badCtx = makeCtx(db, {
      user: { id: 'u-plm' },
      body: {
        item_type: 'appeals_profile',
        title: '越界评分',
        target_segment: '电力电网',
        appeals_scores_json: badAppeals,
      },
    });
    await actions.gtmValuePropUpsert(badCtx, async () => {});
    expect(badCtx.status).toBe(400);

    // Valid $APPEALS -> 200
    const okAppealsCtx = makeCtx(db, {
      user: { id: 'u-plm' },
      body: {
        item_type: 'appeals_profile',
        title: 'GRID14 电网缺陷 $APPEALS 对标',
        target_segment: '高压示例巡检',
        appeals_scores_json: sharedDefaultAppeals(),
      },
    });
    await actions.gtmValuePropUpsert(okAppealsCtx, async () => {});
    expect(okAppealsCtx.status).toBe(200);
    const vpId = okAppealsCtx.body.data.id;

    // Battlecard with personal email / phone -> rejected 400 zero-PII
    const piiBattleCtx = makeCtx(db, {
      user: { id: 'u-plm' },
      body: {
        item_type: 'battlecard',
        title: '竞品攻防卡含 PII',
        target_segment: '石化炼化',
        battlecard_json: {
          competitor_brand: 'BrandX',
          competitor_claim: '联系 fixture@example.org ' + ['138', '0000', '8000'].join('') + '',
          reference_counter: '基准产品防护全覆盖',
          evidence_refs: ['LAB-2026-01'],
        },
      },
    });
    await actions.gtmValuePropUpsert(piiBattleCtx, async () => {});
    expect(piiBattleCtx.status).toBe(400);
    expect(piiBattleCtx.body.error.code).toBe('GTM_PII_VIOLATION');

    // Status update with stale lock_version -> 409, valid lock_version -> 200 verified
    const staleStatusCtx = makeCtx(db, {
      user: { id: 'u-plm' },
      body: { id: vpId, expected_lock_version: 99, status: 'verified' },
    });
    await actions.gtmValuePropStatusUpdate(staleStatusCtx, async () => {});
    expect(staleStatusCtx.status).toBe(409);

    const verifyCtx = makeCtx(db, {
      user: { id: 'u-plm' },
      body: { id: vpId, expected_lock_version: 1, status: 'verified' },
    });
    await actions.gtmValuePropStatusUpdate(verifyCtx, async () => {});
    expect(verifyCtx.status).toBe(200);
    expect(verifyCtx.body.data.status).toBe('verified');
    expect(verifyCtx.body.data.lock_version).toBe(2);
  });
});
